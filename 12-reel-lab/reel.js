/*
 * Reel engine: draws a reel (a list of moments over clips and photos) on a 9:16 canvas,
 * plays it with its music and voice-over, records it to a real video file, cuts pauses out
 * of talking clips, makes royalty-free beats, auto-cuts clips onto a beat grid and writes
 * zip files. No network, no libraries.
 */
(function () {
  const W = 540, H = 960;

  /* ---------- looks and text styles ---------- */
  const LOOKS = {
    clean:   { name: 'Clean', filter: 'none', tint: null },
    warm:    { name: 'Warm and bright', filter: 'brightness(1.06) saturate(1.12) sepia(.12)', tint: 'rgba(255,170,90,.08)' },
    soft:    { name: 'Soft pastel', filter: 'brightness(1.1) saturate(.75) contrast(.92)', tint: 'rgba(255,220,235,.10)' },
    film:    { name: 'Film', filter: 'contrast(1.08) saturate(.86) sepia(.18)', tint: 'rgba(60,40,20,.08)' },
    moody:   { name: 'Moody', filter: 'brightness(.9) contrast(1.18) saturate(.8)', tint: 'rgba(10,20,40,.18)' },
    mono:    { name: 'Black and white', filter: 'grayscale(1) contrast(1.15)', tint: null },
    vivid:   { name: 'Vivid', filter: 'saturate(1.35) contrast(1.08)', tint: null },
    cool:    { name: 'Cool', filter: 'saturate(.95) hue-rotate(-8deg) brightness(1.03)', tint: 'rgba(80,140,255,.08)' },
  };
  const TEXT_STYLES = {
    bold:    { name: 'Bold white', font: '800 {s}px "Segoe UI", system-ui, sans-serif', fill: '#fff', stroke: 'rgba(0,0,0,.85)', box: null, upper: false },
    box:     { name: 'Black on white box', font: '700 {s}px "Segoe UI", system-ui, sans-serif', fill: '#111', stroke: null, box: '#fff', upper: false },
    lower:   { name: 'Cream lowercase', font: '800 {s}px "Segoe UI", system-ui, sans-serif', fill: '#fff4dc', stroke: 'rgba(40,20,0,.55)', box: null, lower: true },
    serif:   { name: 'Soft serif', font: 'italic 600 {s}px Georgia, "Times New Roman", serif', fill: '#fff', stroke: 'rgba(0,0,0,.45)', box: null },
    caps:    { name: 'Big capitals', font: '900 {s}px Impact, "Arial Black", sans-serif', fill: '#fff', stroke: '#000', box: null, upper: true },
    neon:    { name: 'Glow', font: '800 {s}px "Segoe UI", system-ui, sans-serif', fill: '#fff', stroke: null, box: null, glow: '#ff4f9a' },
    caption: { name: 'Subtitle bar', font: '600 {s}px "Segoe UI", system-ui, sans-serif', fill: '#fff', stroke: null, box: 'rgba(0,0,0,.62)' },
  };
  const MOVES = ['auto', 'still', 'zoom in', 'zoom out', 'pan', 'punch'];
  const canFilter = (() => { try { const c = document.createElement('canvas').getContext('2d'); c.filter = 'blur(1px)'; return c.filter === 'blur(1px)'; } catch { return false; } })();

  /* ---------- reel model helpers ---------- */
  function newReel() {
    return { moments: [], look: 'clean', textStyle: 'bold', textSize: 1, progress: false, stickers: [], music: null, voice: null, clipVol: 1, musicVol: 0.8, voiceVol: 1, bpm: 120, kind: 'broll', topic: '' };
  }
  function timeline(reel) {
    let t = 0;
    return reel.moments.map(m => { const d = Math.max(0.2, (m.to - m.from) / (m.speed || 1)); const r = { m, start: t, end: t + d }; t += d; return r; });
  }
  const duration = reel => { const tl = timeline(reel); return tl.length ? tl[tl.length - 1].end : 0; };

  /* ---------- drawing ---------- */
  function wrapLines(g, text, maxW) {
    const out = [];
    String(text).split('\n').forEach(par => {
      const words = par.split(' '); let line = '';
      words.forEach(w => { const tt = line ? line + ' ' + w : w; if (g.measureText(tt).width > maxW && line) { out.push(line); line = w; } else line = tt; });
      out.push(line);
    });
    return out.filter((l, i, a) => l || a.length === 1);
  }
  function roundRect(g, x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function drawText(g, text, styleKey, y, size, w = W, h = H) {
    if (!text) return null;
    const st = TEXT_STYLES[styleKey] || TEXT_STYLES.bold;
    let s = String(text); if (st.upper) s = s.toUpperCase(); if (st.lower) s = s.toLowerCase();
    const px = Math.round(34 * size * (w / W));
    g.save();
    g.font = st.font.replace('{s}', px); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round';
    const lines = wrapLines(g, s, w * 0.82), lh = px * 1.18, top = y * h - (lines.length - 1) * lh / 2;
    let box = null;
    if (st.box) {
      const bw = Math.max(...lines.map(l => g.measureText(l).width)) + px * 0.9;
      box = { x: w / 2 - bw / 2, y: top - lh / 2 - px * 0.25, w: bw, h: lines.length * lh + px * 0.5 };
      g.fillStyle = st.box; roundRect(g, box.x, box.y, box.w, box.h, px * 0.35); g.fill();
    }
    lines.forEach((ln, i) => {
      const yy = top + i * lh;
      if (st.glow) { g.shadowColor = st.glow; g.shadowBlur = px * 0.6; }
      if (st.stroke) { g.lineWidth = Math.max(3, px * 0.16); g.strokeStyle = st.stroke; g.strokeText(ln, w / 2, yy); }
      g.fillStyle = st.fill; g.fillText(ln, w / 2, yy); g.shadowBlur = 0;
    });
    g.restore();
    const bw = Math.max(...lines.map(l => (g.font = st.font.replace('{s}', px), g.measureText(l).width)));
    return box || { x: w / 2 - bw / 2 - 8, y: top - lh / 2, w: bw + 16, h: lines.length * lh };
  }
  function cover(g, el, z, panX, w = W, h = H) {
    const iw = el.videoWidth || el.naturalWidth || el.width, ih = el.videoHeight || el.naturalHeight || el.height;
    if (!iw || !ih) return;
    const sc = Math.max(w / iw, h / ih) * z;
    const dw = iw * sc, dh = ih * sc;
    g.drawImage(el, (w - dw) / 2 + panX * Math.max(0, dw - w) / 2, (h - dh) / 2, dw, dh);
  }
  /** Draw the reel at time t. els: mediaId -> HTMLImageElement|HTMLVideoElement. Returns the text box hit area. */
  function draw(g, reel, t, els, opts = {}) {
    const w = g.canvas.width, h = g.canvas.height;
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = '#0d0d10'; g.fillRect(0, 0, w, h);
    const tl = timeline(reel), total = tl.length ? tl[tl.length - 1].end : 0;
    const seg = tl.find(s => t >= s.start && t < s.end) || tl[tl.length - 1];
    let hit = null;
    if (seg) {
      const m = seg.m, el = els[m.mediaId];
      const p = Math.min(1, Math.max(0, (t - seg.start) / (seg.end - seg.start)));
      let move = m.move || 'auto';
      if (move === 'auto') move = el && el.tagName === 'VIDEO' ? 'still' : ['zoom in', 'pan', 'zoom out'][reel.moments.indexOf(m) % 3];
      let z = 1, pan = 0;
      if (move === 'zoom in') z = 1 + 0.12 * p; else if (move === 'zoom out') z = 1.12 - 0.12 * p; else if (move === 'pan') { z = 1.08; pan = p * 2 - 1; } else if (move === 'punch') z = p < 0.18 ? 1.18 - p : 1;
      const look = LOOKS[reel.look] || LOOKS.clean;
      if (el) {
        if (canFilter && look.filter !== 'none') g.filter = look.filter;
        cover(g, el, z, pan, w, h);
        g.filter = 'none';
        if (look.tint) { g.fillStyle = look.tint; g.fillRect(0, 0, w, h); }
        if (!canFilter && reel.look === 'mono') { g.globalCompositeOperation = 'saturation'; g.fillStyle = '#000'; g.fillRect(0, 0, w, h); g.globalCompositeOperation = 'source-over'; }
      } else {
        g.fillStyle = '#26262c'; g.fillRect(0, 0, w, h); g.fillStyle = '#888'; g.font = `600 ${Math.round(w / 22)}px system-ui`; g.textAlign = 'center'; g.fillText('clip missing: add it again', w / 2, h / 2);
      }
      // photo card over the reel, in the top third so it never covers a face in the middle
      if (m.card && els[m.card]) {
        const ce = els[m.card], cw = w * 0.62, iw = ce.naturalWidth || ce.videoWidth || 1, ih = ce.naturalHeight || ce.videoHeight || 1;
        const chh = Math.min(h * 0.3, cw * ih / iw), cww = chh * iw / ih, cx = (w - cww) / 2, cy = h * 0.1;
        g.save(); g.shadowColor = 'rgba(0,0,0,.4)'; g.shadowBlur = 24; roundRect(g, cx, cy, cww, chh, 18); g.fillStyle = '#fff'; g.fill(); g.shadowBlur = 0; g.clip(); g.drawImage(ce, cx, cy, cww, chh); g.restore();
      }
      if (m.time) {
        g.save(); const px = Math.round(w / 24); g.font = `700 ${px}px "Segoe UI", system-ui`; const tw = g.measureText(m.time).width;
        g.fillStyle = 'rgba(255,255,255,.92)'; roundRect(g, w * 0.07, h * 0.08, tw + px, px * 1.7, px * 0.85); g.fill();
        g.fillStyle = '#1a1a1a'; g.textBaseline = 'middle'; g.fillText(m.time, w * 0.07 + px / 2, h * 0.08 + px * 0.85); g.restore();
      }
      hit = drawText(g, m.text, m.textStyle || reel.textStyle, m.ty != null ? m.ty : (reel.moments.indexOf(m) === 0 ? 0.32 : 0.62), (m.size || 1) * (reel.textSize || 1), w, h);
    }
    (reel.stickers || []).forEach(s => {
      if (s.from != null && (t < s.from || t > s.to)) return;
      g.save(); const px = Math.round(w / 20 * (s.size || 1)); g.font = `800 ${px}px "Segoe UI", system-ui`; g.textAlign = 'center'; g.textBaseline = 'middle';
      const tw = g.measureText(s.text).width; g.translate(s.x * w, s.y * h); g.rotate((s.rot || -4) * Math.PI / 180);
      g.fillStyle = s.bg || '#ffd84d'; roundRect(g, -tw / 2 - px * 0.5, -px * 0.8, tw + px, px * 1.6, px * 0.4); g.fill();
      g.fillStyle = s.color || '#111'; g.fillText(s.text, 0, 0); g.restore();
    });
    if (reel.progress && total) { g.fillStyle = 'rgba(255,255,255,.28)'; g.fillRect(0, h - 6, w, 6); g.fillStyle = '#fff'; g.fillRect(0, h - 6, w * Math.min(1, t / total), 6); }
    if (opts.safe) {
      g.fillStyle = 'rgba(255,60,90,.16)'; g.fillRect(0, 0, w, h * 0.12); g.fillRect(0, h * 0.8, w, h * 0.2); g.fillRect(w * 0.86, h * 0.45, w * 0.14, h * 0.35);
      g.fillStyle = 'rgba(255,255,255,.85)'; g.font = `600 ${Math.round(w / 34)}px system-ui`; g.textAlign = 'center';
      g.fillText('top bar', w / 2, h * 0.07); g.fillText('caption and buttons', w / 2, h * 0.9);
    }
    g.restore();
    return hit;
  }

  /* ---------- player and recorder ---------- */
  class Player {
    constructor(canvas) {
      this.cv = canvas; this.g = canvas.getContext('2d');
      this.reel = null; this.els = {}; this.media = {}; this.t = 0; this.playing = false; this.raf = 0; this.loop = true;
      this.onTime = null; this.onEnd = null; this.safe = false; this.active = null; this.audioEls = {};
    }
    async setReel(reel, mediaMap) {
      this.reel = reel; this.media = mediaMap || this.media;
      const need = new Set(); reel.moments.forEach(m => { need.add(m.mediaId); if (m.card) need.add(m.card); });
      for (const id of need) {
        if (this.els[id] || !this.media[id]) continue;
        const md = this.media[id];
        let e;
        if (md.type === 'video') { e = document.createElement('video'); e.muted = true; e.playsInline = true; e.preload = 'auto'; e.src = md.url; await new Promise(r => { e.onloadeddata = r; e.onerror = r; setTimeout(r, 4000); }); }
        else { e = new Image(); e.src = md.url; await new Promise(r => { e.onload = r; e.onerror = r; }); }
        this.els[id] = e;
      }
      for (const k of ['music', 'voice']) {
        const src = reel[k] && this.media[reel[k].mediaId];
        const cur = this.audioEls[k];
        if (src && (!cur || cur.dataset.id !== src.id)) { const a = new Audio(src.url); a.preload = 'auto'; a.dataset.id = src.id; this.audioEls[k] = a; }
        if (!src) this.audioEls[k] = null;
      }
      this.render();
    }
    get duration() { return this.reel ? duration(this.reel) : 0; }
    render() { if (!this.reel) return; this.hit = draw(this.g, this.reel, this.t, this.els, { safe: this.safe && !this.recording }); }
    sync(force) {
      const tl = timeline(this.reel); const seg = tl.find(s => this.t >= s.start && this.t < s.end) || tl[tl.length - 1];
      if (!seg) return;
      const el = this.els[seg.m.mediaId];
      if (this.active && this.active !== el && this.active.pause) this.active.pause();
      if (el && el.tagName === 'VIDEO') {
        const want = seg.m.from + (this.t - seg.start) * (seg.m.speed || 1);
        el.playbackRate = seg.m.speed || 1;
        el.muted = !(this.reel.clipVol > 0) || !this.playing;
        el.volume = Math.min(1, this.reel.clipVol || 0);
        if (force || this.activeSeg !== seg.m.id || Math.abs(el.currentTime - want) > 0.35) el.currentTime = want;
        if (this.playing && el.paused) el.play().catch(() => {});
        if (!this.playing && !el.paused) el.pause();
      }
      this.active = el; this.activeSeg = seg.m.id;
    }
    syncAudio(force) {
      const r = this.reel;
      const a = this.audioEls.music, v = this.audioEls.voice;
      if (a) { a.volume = Math.min(1, r.musicVol ?? 0.8); const want = (r.music.start || 0) + this.t; if (force || Math.abs(a.currentTime - want) > 0.3) a.currentTime = want; if (this.playing && a.paused) a.play().catch(() => {}); if (!this.playing) a.pause(); }
      if (v) { v.volume = Math.min(1, r.voiceVol ?? 1); const want = this.t; if (force || Math.abs(v.currentTime - want) > 0.3) v.currentTime = want; if (this.playing && v.paused) v.play().catch(() => {}); if (!this.playing) v.pause(); }
    }
    seek(t) { this.t = Math.max(0, Math.min(this.duration - 0.001, t)); this.sync(true); this.syncAudio(true); const el = this.active; if (el && el.tagName === 'VIDEO') el.addEventListener('seeked', () => this.render(), { once: true }); this.render(); this.onTime && this.onTime(this.t); }
    play() {
      if (!this.reel || !this.reel.moments.length || this.playing) return;
      this.playing = true; const t0 = performance.now() - this.t * 1000; this.sync(true); this.syncAudio(true);
      const step = now => {
        if (!this.playing) return;
        let t = (now - t0) / 1000;
        const d = this.duration;
        if (t >= d) {
          if (!this.loop) { this.t = d - 0.001; this.render(); this.pause(); this.onEnd && this.onEnd(); return; }
          this.t = 0; this.pause(); this.play(); return;
        }
        this.t = t; this.sync(false); this.syncAudio(false); this.render(); this.onTime && this.onTime(t);
        this.raf = requestAnimationFrame(step);
      };
      this.raf = requestAnimationFrame(step);
    }
    pause() {
      this.playing = false; cancelAnimationFrame(this.raf);
      Object.values(this.els).forEach(e => e.pause && e.pause());
      Object.values(this.audioEls).forEach(a => a && a.pause());
    }
    toggle() { this.playing ? this.pause() : this.play(); return this.playing; }
    /** Record the whole reel in real time to a video Blob. onProgress(0..1). */
    async record(onProgress) {
      if (!this.cv.captureStream || !window.MediaRecorder) throw new Error('This browser cannot record video. Try Chrome or Edge.');
      this.pause();
      const types = ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/mp4', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm'];
      const mime = types.find(t => MediaRecorder.isTypeSupported(t)) || '';
      const vstream = this.cv.captureStream(30);
      const tracks = [...vstream.getVideoTracks()];
      let ac = null;
      try {
        ac = this._ac || (this._ac = new (window.AudioContext || window.webkitAudioContext)());
        await ac.resume();
        const dest = ac.createMediaStreamDestination();
        this._srcs = this._srcs || new Map();
        const route = el => { if (!el) return; let s = this._srcs.get(el); if (!s) { s = ac.createMediaElementSource(el); this._srcs.set(el, s); s.connect(ac.destination); } s.connect(dest); };
        Object.values(this.els).forEach(e => e.tagName === 'VIDEO' && route(e));
        Object.values(this.audioEls).forEach(route);
        tracks.push(...dest.stream.getAudioTracks());
        this._dest = dest;
      } catch (e) { console.warn('no audio in export', e); }
      const rec = new MediaRecorder(new MediaStream(tracks), mime ? { mimeType: mime, videoBitsPerSecond: 6e6 } : undefined);
      const chunks = []; rec.ondataavailable = e => e.data.size && chunks.push(e.data);
      const done = new Promise(res => { rec.onstop = res; });
      this.recording = true; this.loop = false; this.t = 0;
      const prevTime = this.onTime; const d = this.duration;
      this.onTime = t => { prevTime && prevTime(t); onProgress && onProgress(t / d); };
      rec.start(250);
      await new Promise(res => { this.onEnd = res; this.play(); });
      await new Promise(r => setTimeout(r, 200));
      rec.stop(); await done;
      this.recording = false; this.loop = true; this.onEnd = null; this.onTime = prevTime;
      if (this._dest && this._srcs) this._srcs.forEach(s => { try { s.disconnect(this._dest); } catch { /* ignore */ } });
      const type = (mime || 'video/webm').split(';')[0];
      return new Blob(chunks, { type });
    }
    thumb(t = 0.3, max = 360) {
      const c = document.createElement('canvas'); c.width = Math.round(max * 9 / 16); c.height = max;
      draw(c.getContext('2d'), this.reel, Math.min(t, Math.max(0, this.duration - 0.01)), this.els, {});
      return c.toDataURL('image/jpeg', 0.75);
    }
  }

  /* ---------- auto-cut onto the beat ---------- */
  const TEMPLATES = {
    broll:   { name: 'B-roll reel', text: ['', 'slow mornings', 'the little things', '', 'this part', 'and repeat'], loopBack: true },
    vlog:    { name: 'Day vlog', text: ['', 'coffee first', 'deep work', 'quick break', 'golden hour', 'wind down'], times: true },
    voice:   { name: 'B-roll and voice-over', text: [] },
    talking: { name: 'Talking video', text: [] },
    travel:  { name: 'Travel montage', text: ['', 'day 1', 'this view', '', 'golden hour', 'take me back'] },
    product: { name: 'Product showcase', text: ['', 'the problem', 'reason 1', 'reason 2', 'the best part', 'link in bio'] },
  };
  /** Cut clips and photos onto a beat grid. Returns moments. */
  function autoCut(mediaList, { kind = 'broll', length = 12, bpm = 120, pace = 2, hook = '' } = {}) {
    const items = mediaList.filter(m => m.type === 'video' || m.type === 'photo');
    if (!items.length) return [];
    const tpl = TEMPLATES[kind] || TEMPLATES.broll, beat = 60 / bpm;
    let pool = items.slice();
    if (kind === 'vlog') pool.sort((a, b) => (a.lastModified || 0) - (b.lastModified || 0));
    else { const best = pool.reduce((a, b) => (b.scores.hook > a.scores.hook ? b : a)); pool = [best].concat(pool.filter(x => x !== best)); }
    const moments = []; let t = 0, i = 0; const use = new Map();
    const hookBeats = Math.max(1, Math.round(1.2 / beat));
    while (t < length - beat * 0.5 && i < 40) {
      const m = pool[i % pool.length]; const n = use.get(m.id) || 0; use.set(m.id, n + 1);
      let beats = i === 0 ? hookBeats : pace; if (t + beats * beat > length) beats = Math.max(1, Math.round((length - t) / beat));
      const dur = beats * beat;
      let from = 0;
      if (m.type === 'video') { const room = Math.max(0, (m.duration || dur) - dur); from = Math.min(room, n === 0 ? Math.max(0, (m.bestT || 0) - dur / 2) : (room * (0.3 + 0.35 * n)) % Math.max(0.01, room)); }
      const to = m.type === 'video' ? Math.min(m.duration || from + dur, from + dur) : dur;
      const time = tpl.times ? clock(m.lastModified, i) : '';
      moments.push({ id: uid(), mediaId: m.id, from: round(from), to: round(to), speed: 1, text: i === 0 ? hook : (tpl.text[i % Math.max(1, tpl.text.length)] || ''), time, move: 'auto', card: null });
      t += (to - from); i++;
    }
    return moments;
  }
  const round = x => Math.round(x * 100) / 100;
  const uid = () => Math.random().toString(36).slice(2, 10);
  function clock(ms, i) { const d = new Date(ms || Date.now()); let h = d.getHours(), mi = d.getMinutes(); if (!ms) { h = 7 + i * 2; mi = 15; } const ap = h >= 12 ? 'pm' : 'am'; return `${((h + 11) % 12) + 1}:${String(mi).padStart(2, '0')} ${ap}`; }

  /* ---------- talking video: cut the pauses out ---------- */
  async function speechSegments(blob, { minSilence = 0.45, pad = 0.08 } = {}) {
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const buf = await new AC(1, 1, 22050).decodeAudioData(await blob.arrayBuffer());
    const ch = buf.getChannelData(0), sr = buf.sampleRate, win = Math.round(sr * 0.03);
    const rms = []; for (let i = 0; i + win <= ch.length; i += win) { let s = 0; for (let k = 0; k < win; k++) s += ch[i + k] * ch[i + k]; rms.push(Math.sqrt(s / win)); }
    const sorted = rms.slice().sort((a, b) => a - b), noise = sorted[Math.floor(sorted.length * 0.15)] || 0, loud = sorted[Math.floor(sorted.length * 0.9)] || 0;
    const thr = Math.max(0.008, noise + (loud - noise) * 0.18);
    const segs = []; let st = -1;
    rms.forEach((v, i) => { const t = i * win / sr; if (v > thr && st < 0) st = t; if (v <= thr && st >= 0) { segs.push([st, t]); st = -1; } });
    if (st >= 0) segs.push([st, buf.duration]);
    const merged = [];
    segs.forEach(s => { const last = merged[merged.length - 1]; if (last && s[0] - last[1] < minSilence) last[1] = s[1]; else merged.push(s.slice()); });
    const out = merged.filter(s => s[1] - s[0] > 0.25).map(s => [Math.max(0, round(s[0] - pad)), Math.min(buf.duration, round(s[1] + pad))]);
    const kept = out.reduce((a, s) => a + s[1] - s[0], 0);
    return { segments: out, duration: buf.duration, kept };
  }

  /* ---------- royalty-free beats made in the browser ---------- */
  const BEATS = {
    lofi:   { name: 'Lo-fi, calm', bpm: 84, chords: [[57, 60, 64], [53, 57, 60], [55, 59, 62], [52, 55, 59]], hat: 0.25, swing: 0.12 },
    pop:    { name: 'Upbeat pop', bpm: 118, chords: [[60, 64, 67], [55, 59, 62], [57, 60, 64], [53, 57, 60]], hat: 0.5, swing: 0 },
    house:  { name: 'Chill house', bpm: 122, chords: [[57, 60, 64, 67], [53, 57, 60, 64], [55, 59, 62, 65], [55, 59, 62, 66]], hat: 0.5, swing: 0, four: true },
    cinema: { name: 'Cinematic, slow', bpm: 90, chords: [[45, 52, 57, 60], [41, 48, 53, 57], [43, 50, 55, 59], [40, 47, 52, 55]], hat: 0, swing: 0, pad: true },
  };
  const hz = n => 440 * Math.pow(2, (n - 69) / 12);
  async function makeBeat(key, seconds = 30) {
    const b = BEATS[key] || BEATS.lofi, sr = 44100, AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    const ctx = new AC(2, Math.ceil(sr * seconds), sr), beat = 60 / b.bpm, out = ctx.createGain(); out.gain.value = 0.7; out.connect(ctx.destination);
    const noise = ctx.createBuffer(1, sr, sr); const nd = noise.getChannelData(0); for (let i = 0; i < sr; i++) nd[i] = Math.random() * 2 - 1;
    const kick = t => { const o = ctx.createOscillator(), g = ctx.createGain(); o.frequency.setValueAtTime(140, t); o.frequency.exponentialRampToValueAtTime(42, t + 0.18); g.gain.setValueAtTime(0.9, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35); o.connect(g).connect(out); o.start(t); o.stop(t + 0.4); };
    const snare = (t, v = 0.35) => { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noise; f.type = 'bandpass'; f.frequency.value = 1800; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.18); s.connect(f).connect(g).connect(out); s.start(t); s.stop(t + 0.2); };
    const hat = (t, v) => { const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain(); s.buffer = noise; f.type = 'highpass'; f.frequency.value = 7000; g.gain.setValueAtTime(v, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05); s.connect(f).connect(g).connect(out); s.start(t); s.stop(t + 0.06); };
    const chord = (t, notes, len) => notes.forEach(n => { const o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(); o.type = b.pad ? 'sawtooth' : 'triangle'; o.frequency.value = hz(n); f.type = 'lowpass'; f.frequency.value = b.pad ? 900 : 1600; g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(b.pad ? 0.05 : 0.07, t + (b.pad ? 0.8 : 0.03)); g.gain.setValueAtTime(b.pad ? 0.05 : 0.05, t + len - 0.2); g.gain.linearRampToValueAtTime(0, t + len); o.connect(f).connect(g).connect(out); o.start(t); o.stop(t + len + 0.05); });
    const bass = (t, n, len) => { const o = ctx.createOscillator(), g = ctx.createGain(); o.type = 'sine'; o.frequency.value = hz(n - 12); g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.01, t + len); o.connect(g).connect(out); o.start(t); o.stop(t + len); };
    const beats = Math.floor(seconds / beat);
    for (let i = 0; i < beats; i++) {
      const t = i * beat, bar = Math.floor(i / 4), inBar = i % 4;
      if (inBar === 0) { chord(t, b.chords[bar % 4], beat * 4); bass(t, b.chords[bar % 4][0], beat * 2); }
      if (b.pad) { if (inBar === 0 && bar % 2 === 0) kick(t); continue; }
      if (b.four || inBar === 0 || inBar === 2 && !b.four) kick(t + (inBar === 2 && b.swing ? beat * 0.5 : 0));
      if (inBar === 1 || inBar === 3) snare(t, b.four ? 0.25 : 0.35);
      if (b.hat) for (let k = 0; k < 1 / b.hat; k++) hat(t + k * beat * b.hat + (k % 2 ? b.swing * beat : 0), k % 2 ? 0.08 : 0.14);
    }
    const buf = await ctx.startRendering();
    return new File([wav(buf)], `${b.name.split(',')[0].toLowerCase().replace(/\W+/g, '-')}-${b.bpm}bpm.wav`, { type: 'audio/wav' });
  }
  function wav(buf) {
    const ch = buf.numberOfChannels, len = buf.length, sr = buf.sampleRate, bytes = 44 + len * ch * 2, ab = new ArrayBuffer(bytes), v = new DataView(ab);
    const ws = (o, s) => { for (let i = 0; i < s.length; i++) v.setUint8(o + i, s.charCodeAt(i)); };
    ws(0, 'RIFF'); v.setUint32(4, bytes - 8, true); ws(8, 'WAVE'); ws(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, ch, true);
    v.setUint32(24, sr, true); v.setUint32(28, sr * ch * 2, true); v.setUint16(32, ch * 2, true); v.setUint16(34, 16, true); ws(36, 'data'); v.setUint32(40, len * ch * 2, true);
    const chans = []; for (let c = 0; c < ch; c++) chans.push(buf.getChannelData(c));
    let o = 44; for (let i = 0; i < len; i++) for (let c = 0; c < ch; c++) { const s = Math.max(-1, Math.min(1, chans[c][i])); v.setInt16(o, s < 0 ? s * 0x8000 : s * 0x7fff, true); o += 2; }
    return ab;
  }

  /* ---------- zip (stored, no compression) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u8 => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  async function zip(files) {
    const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
    for (const f of files) {
      const data = new Uint8Array(f.data instanceof Blob ? await f.data.arrayBuffer() : typeof f.data === 'string' ? enc.encode(f.data) : f.data);
      const name = enc.encode(f.name), crc = crc32(data);
      const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(8, 0, true); lh.setUint32(14, crc, true); lh.setUint32(18, data.length, true); lh.setUint32(22, data.length, true); lh.setUint16(26, name.length, true);
      parts.push(lh.buffer, name, data);
      const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint32(16, crc, true); ch.setUint32(20, data.length, true); ch.setUint32(24, data.length, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(ch.buffer, name); offset += 30 + name.length + data.length;
    }
    const csize = central.reduce((a, p) => a + (p.byteLength || p.length), 0);
    const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true); end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  }

  /* ---------- sample footage drawn here, so nothing is downloaded ---------- */
  async function samplePhotos() {
    const scenes = [
      ['sunrise.jpg', ['#ff9a5a', '#ffd27a', '#3a6ea5'], 'sun'], ['beach.jpg', ['#7fd6ff', '#f5deb3', '#1b8fd1'], 'waves'],
      ['coffee.jpg', ['#5a3a2a', '#c58b5a', '#f2e3c9'], 'cup'], ['city-night.jpg', ['#0b1030', '#ff3d7f', '#ffd166'], 'lights'],
      ['hills.jpg', ['#9fd3a6', '#3b7a57', '#e9f5ff'], 'hills'], ['friends.jpg', ['#ffb3a7', '#f6e1c3', '#6b4f3a'], 'faces'],
    ];
    const out = [];
    for (const [name, [a, b, c], kind] of scenes) {
      const cv = document.createElement('canvas'); cv.width = 540; cv.height = 960; const x = cv.getContext('2d');
      const gr = x.createLinearGradient(0, 0, 0, 960); gr.addColorStop(0, a); gr.addColorStop(1, b); x.fillStyle = gr; x.fillRect(0, 0, 540, 960); x.fillStyle = c;
      if (kind === 'sun') { x.beginPath(); x.arc(270, 560, 120, 0, 7); x.fill(); x.fillStyle = '#2b3a55'; x.fillRect(0, 640, 540, 320); }
      if (kind === 'waves') for (let i = 0; i < 8; i++) { x.fillStyle = i % 2 ? c : '#ffffffaa'; x.beginPath(); for (let k = 0; k <= 540; k += 10) x.lineTo(k, 520 + i * 30 + Math.sin(k / 40 + i) * 12); x.lineTo(540, 960); x.lineTo(0, 960); x.fill(); }
      if (kind === 'cup') { x.beginPath(); x.ellipse(270, 520, 170, 60, 0, 0, 7); x.fill(); x.fillStyle = '#7a4a2a'; x.beginPath(); x.ellipse(270, 520, 140, 45, 0, 0, 7); x.fill(); x.fillStyle = '#fff8'; x.beginPath(); x.arc(270, 520, 30, 0, 7); x.fill(); }
      if (kind === 'lights') for (let i = 0; i < 60; i++) { x.fillStyle = i % 3 ? c : '#7cc6ff'; x.globalAlpha = 0.4 + (i % 5) / 8; x.beginPath(); x.arc((i * 97) % 540, 200 + (i * 53) % 700, 6 + (i % 7) * 4, 0, 7); x.fill(); }
      if (kind === 'hills') [[620, '#3b7a57'], [700, '#2f6146'], [780, '#244d38']].forEach(([y, col], i) => { x.fillStyle = col; x.beginPath(); x.moveTo(0, 960); for (let k = 0; k <= 540; k += 20) x.lineTo(k, y - Math.sin(k / (90 + i * 30) + i) * 90); x.lineTo(540, 960); x.fill(); });
      if (kind === 'faces') [[180, 430], [360, 470]].forEach(([fx, fy]) => { x.fillStyle = '#e0ac8a'; x.beginPath(); x.ellipse(fx, fy, 85, 105, 0, 0, 7); x.fill(); x.fillStyle = '#3a2a20'; x.beginPath(); x.arc(fx - 28, fy - 15, 9, 0, 7); x.arc(fx + 28, fy - 15, 9, 0, 7); x.fill(); x.lineWidth = 6; x.strokeStyle = '#8a4a3a'; x.beginPath(); x.arc(fx, fy + 25, 32, 0.2, Math.PI - 0.2); x.stroke(); });
      x.globalAlpha = 1;
      const blob = await new Promise(r => cv.toBlob(r, 'image/jpeg', 0.85));
      out.push(new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() - (6 - out.length) * 2 * 3600e3 }));
    }
    return out;
  }

  window.Reel = { W, H, LOOKS, TEXT_STYLES, MOVES, TEMPLATES, BEATS, newReel, timeline, duration, draw, drawText, Player, autoCut, speechSegments, makeBeat, zip, samplePhotos, uid, roundRect, cover, wrapLines };
})();
