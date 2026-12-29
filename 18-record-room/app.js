/* Record Room page: polls the local bridge for what is playing, or plays a made-up demo song. */
(function () {
  'use strict';
  const RR = window.RecordRoom;
  const $ = id => document.getElementById(id);
  const room = $('room'), trackEl = $('track'), lyricsEl = $('lyrics');
  const qs = new URLSearchParams(location.search);
  const local = /^(127\.0\.0\.1|localhost)$/.test(location.hostname);
  const BRIDGE = !qs.has('demo') && (local && location.port === '4518' || qs.has('bridge'));
  const WALL = qs.has('wall');   // desktop wallpaper: no controls, no banners

  // The 3D room (scene3d.js) registers here; the flat room in the page is the fallback.
  const views = [];
  const tell = (fn, ...a) => { for (const v of views) try { v[fn] && v[fn](...a); } catch (e) { console.error(e); } };
  const isDay = () => document.documentElement.getAttribute('data-theme') === 'light';

  const st = {
    mode: BRIDGE ? 'bridge' : 'demo',
    np: null,            // last reading from the bridge
    meta: null,          // cleaned song info
    key: '',
    lyrics: { kind: 'none', lines: [] },
    idx: -2,
    offset: 0,           // ms, + shows lyrics later
    bridgeDown: false,
    ownClock: null,      // for players that give no position: { base, at, playing }
    clock: null,         // smoothed position for players that report one (RR.smoothClock)
    demo: { t: 0, at: performance.now(), playing: true },
  };
  try { st.offset = +localStorage.getItem('recordroom.offset') || 0; } catch { /* private mode */ }

  /* ---------- helpers ---------- */
  function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }
  function banner(html) { const b = $('banner'); b.hidden = !html; b.innerHTML = html || ''; }
  function note(text) { const n = $('wall-note'); n.hidden = !text; n.textContent = text || ''; tell('setNote', text || ''); }

  function demoCover() {
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><defs><radialGradient id="g" cx="30%" cy="25%" r="90%"><stop offset="0" stop-color="#f6c27a"/><stop offset=".55" stop-color="#c0583a"/><stop offset="1" stop-color="#2b1a2e"/></radialGradient></defs><rect width="400" height="400" fill="url(#g)"/><g fill="none" stroke="#fff3df" stroke-opacity=".75" stroke-width="3"><rect x="150" y="110" width="100" height="140" rx="40"/><path d="M200 60v50M170 250l-10 40h80l-10-40"/></g><text x="28" y="368" font-family="Georgia,serif" font-size="34" fill="#fff3df">Paper Lanterns</text></svg>`;
    return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
  }

  function setCover(src) {
    st.cover = src;
    tell('setCover', src);
    for (const img of [$('cover'), $('label-art')]) { if (img.getAttribute('src') !== src) img.src = src; }
    const img = new Image();
    img.onload = () => {
      try {
        const c = document.createElement('canvas'); c.width = c.height = 48;
        const g = c.getContext('2d'); g.drawImage(img, 0, 0, 48, 48);
        const [r, gg, b] = RR.accentFrom(g.getImageData(0, 0, 48, 48).data);
        document.documentElement.style.setProperty('--accent', `${r} ${gg} ${b}`);
        st.accent = [r, gg, b]; tell('setAccent', r, gg, b);
      } catch { /* a cover we may not read: keep the warm default */ }
    };
    img.src = src;
  }

  /* ---------- lyrics on the wall ---------- */
  function renderLyrics() {
    const m = st.meta || {};
    const L = st.lyrics;
    lyricsEl.classList.toggle('plain', L.kind === 'plain');
    lyricsEl.classList.toggle('solo', !L.lines.length);
    const head = `<p class="ln head" data-i="-1">${esc(m.title || 'Nothing playing')}<small>${esc(m.artist || '')}</small></p>`;
    trackEl.innerHTML = head + L.lines.map((l, i) => l.text
      ? `<p class="ln" data-i="${i}">${esc(l.text)}</p>`
      : `<p class="ln rest" data-i="${i}">♪</p>`).join('');
    st.idx = -2;
    tell('setLyrics', L.lines, { title: m.title || 'Nothing playing', artist: m.artist || '' }, L.kind === 'plain');
    $('print-title').textContent = m.title || 'Record Room';
    $('print-artist').textContent = m.artist || '';
  }

  function placeLyrics(idx) {
    const els = trackEl.children;
    if (idx === st.idx || !els.length) return;
    st.idx = idx;
    tell('setIndex', idx);
    let target = null;
    for (const el of els) {
      const i = +el.dataset.i;
      el.classList.toggle('now', i === idx);
      el.classList.toggle('near', i === idx + 1 || i === idx - 1);
      el.classList.toggle('past', i < idx);
      if (i === idx) target = el;
    }
    if (!target) target = els[0];
    trackEl.style.transform = `translateY(${-target.offsetTop}px)`;
  }

  /* ---------- song changes ---------- */
  async function onSong(meta, artSrc) {
    st.meta = meta; st.key = RR.trackKey(meta);
    st.lyrics = { kind: 'none', lines: [] };
    $('np-title').textContent = meta.title || '—';
    $('np-artist').textContent = meta.artist || '';
    $('src').textContent = meta.app || 'Music';
    document.title = meta.title ? `${meta.title} · Record Room` : 'Record Room';
    setCover(artSrc || demoCover());
    renderLyrics();
    note('');
    if (st.mode === 'demo') { st.lyrics = { kind: 'synced', lines: RR.parseLrc(RR.DEMO.lrc) }; renderLyrics(); return; }
    note('Looking for the lyrics…');
    const key = st.key;
    try {
      const q = new URLSearchParams({ title: meta.title, artist: meta.artist, album: meta.album, durMs: meta.durMs || 0 });
      const res = await fetch('/api/lyrics?' + q, { cache: 'no-store' });
      const j = await res.json();
      if (key !== st.key) return;   // the song changed while we waited
      st.lyrics = { kind: j.kind || 'none', lines: j.lines || [] };
      renderLyrics();
      note(j.ok === false ? j.error
        : j.kind === 'none' ? 'No lyrics found for this song.'
        : j.kind === 'instrumental' ? 'Instrumental.'
        : j.kind === 'plain' ? 'Only plain lyrics for this song, so they move through the song evenly, not in time.' : '');
    } catch {
      if (key === st.key) note('Lyrics could not be fetched. Check the internet connection.');
    }
  }

  /* ---------- clock ---------- */
  function position() {
    if (st.mode === 'demo') {
      const d = st.demo;
      const t = d.playing ? d.t + (performance.now() - d.at) : d.t;
      return t % RR.DEMO.durMs;
    }
    const np = st.np;
    if (!np || np.none) return 0;
    if ((np.endMs || 0) > 0) { const dur = np.endMs - (np.startMs || 0); return Math.min(dur, RR.clockAt(st.clock, Date.now()) + RR.playerLag(st.meta && st.meta.app)); }
    const c = st.ownClock;   // the player gives no position: count from when the song started
    return c ? c.base + (c.playing ? Date.now() - c.at : 0) : 0;
  }
  function playing() { return st.mode === 'demo' ? st.demo.playing : !!(st.np && st.np.status === 'Playing'); }
  function duration() { return st.mode === 'demo' ? RR.DEMO.durMs : st.meta ? st.meta.durMs : 0; }

  const LEAD = 150;   // start the line a touch early: the eye needs the glide to finish as the word is sung
  function frame() {
    const t = position() + st.offset + (st.mode === 'demo' ? 0 : LEAD);
    const L = st.lyrics, dur = duration();
    let idx = -1;
    if (L.kind === 'synced') idx = RR.currentIndex(L.lines, t);
    else if (L.kind === 'plain') idx = RR.plainIndex(L.lines.length, t, dur);
    placeLyrics(idx);
    room.classList.toggle('paused', !playing());
    if (views.length && st.lastPlaying !== playing()) { st.lastPlaying = playing(); tell('setPlaying', st.lastPlaying); }
    $('t-now').textContent = RR.fmtTime(Math.min(position(), dur || Infinity));
    $('t-dur').textContent = dur ? RR.fmtTime(dur) : '—';
    $('bar').style.width = dur ? Math.min(100, (position() / dur) * 100).toFixed(2) + '%' : '0';
    requestAnimationFrame(frame);
  }

  /* ---------- bridge polling ---------- */
  async function poll() {
    try {
      const res = await fetch('/api/now', { cache: 'no-store' });
      const np = await res.json();
      st.bridgeDown = false;
      if (np.settings) {   // set from the tray icon (wallpaper mode has no on-screen controls)
        if (typeof np.settings.offset === 'number' && np.settings.offset !== st.serverOffset) { st.serverOffset = np.settings.offset; st.offset = np.settings.offset; nudge(0); }
        const th = np.settings.theme;
        if ((th === 'light' || th === 'dark') && document.documentElement.getAttribute('data-theme') !== th) document.documentElement.setAttribute('data-theme', th);
      }
      if (!np.ok) {
        banner(np.starting ? 'Starting…' : esc(np.error || 'The bridge could not read what is playing.'));
      } else if (np.none) {
        st.np = np;
        if (st.key !== 'none') { st.key = 'none'; st.meta = { title: 'Nothing playing', artist: 'Play a song in Spotify or Apple Music' }; st.lyrics = { kind: 'none', lines: [] }; renderLyrics(); setCover(demoCover()); $('np-title').textContent = 'Nothing playing'; $('np-artist').textContent = ''; $('src').textContent = 'Waiting'; note(''); }
        banner('');
      } else {
        const meta = RR.cleanMeta(np);
        const key = RR.trackKey(meta);
        const prev = st.np;
        st.np = np;
        if (np.endMs > 0) { const now = Date.now(); st.clock = RR.smoothClock(st.clock, RR.livePosition(np, now), now, np.status === 'Playing', key); }
        if (!(np.endMs > 0)) {   // own clock for players without a timeline
          if (key !== st.key || !st.ownClock) st.ownClock = { base: 0, at: Date.now(), playing: np.status === 'Playing' };
          else if ((np.status === 'Playing') !== st.ownClock.playing) {
            st.ownClock = { base: st.ownClock.base + (st.ownClock.playing ? Date.now() - st.ownClock.at : 0), at: Date.now(), playing: np.status === 'Playing' };
          }
        }
        if (key !== st.key) onSong(meta, np.artId ? '/api/art/' + np.artId : '');
        else if (np.artId && (!prev || prev.artId !== np.artId)) setCover('/api/art/' + np.artId);
        banner(np.endMs > 0 || WALL ? '' : esc(meta.app) + ' does not share the song position, so the lyrics are timed from when the song started. Use [ and ] to nudge them.');
      }
    } catch {
      if (!st.bridgeDown && !WALL) banner('Record Room’s bridge is not running. Double-click <b>run.cmd</b> in the 18-record-room folder.');
      st.bridgeDown = true;
    }
    setTimeout(poll, 700);
  }

  /* ---------- controls ---------- */
  async function control(cmd) {
    if (st.mode === 'demo') {
      const d = st.demo;
      if (cmd === 'toggle') { d.t = position(); d.at = performance.now(); d.playing = !d.playing; }
      if (cmd === 'prev' || cmd === 'next') { d.t = 0; d.at = performance.now(); }
      return;
    }
    try { await fetch('/api/control/' + cmd, { method: 'POST' }); } catch { /* bridge down: the banner says so */ }
  }
  function nudge(ms) {
    st.offset = Math.max(-10000, Math.min(10000, st.offset + ms));
    try { localStorage.setItem('recordroom.offset', String(st.offset)); } catch { /* fine */ }
    if (ms && st.mode === 'bridge') fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ offset: st.offset }) }).then(() => { st.serverOffset = st.offset; }).catch(() => {});
    $('offset').textContent = (st.offset >= 0 ? '+' : '') + (st.offset / 1000).toFixed(2).replace(/0$/, '') + 's';
    st.idx = -2;
  }
  function fullscreen() {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen && document.documentElement.requestFullscreen().catch(() => {});
  }

  $('b-play').onclick = () => control('toggle');
  $('b-prev').onclick = () => control('prev');
  $('b-next').onclick = () => control('next');
  $('b-early').onclick = () => nudge(-250);
  $('b-late').onclick = () => nudge(250);
  $('b-full').onclick = fullscreen;
  $('b-help').onclick = () => $('help').showModal();
  document.addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey || $('help').open) return;
    if (e.key === ' ') { e.preventDefault(); control('toggle'); }
    else if (e.key === 'ArrowRight') control('next');
    else if (e.key === 'ArrowLeft') control('prev');
    else if (e.key === '[') nudge(-250);
    else if (e.key === ']') nudge(250);
    else if (e.key === 'f' || e.key === 'F') fullscreen();
    else if (e.key === '?') $('help').showModal();
    wake();
  });

  // hide the controls and the cursor when the mouse rests
  let idleT = 0;
  function wake() { document.body.classList.remove('idle'); clearTimeout(idleT); idleT = setTimeout(() => { if (!document.querySelector('dialog[open]') && !$('hud').matches(':hover')) document.body.classList.add('idle'); }, 3000); }
  ['mousemove', 'pointerdown', 'touchstart'].forEach(ev => document.addEventListener(ev, wake, { passive: true }));
  window.addEventListener('resize', () => { st.idx = -2; });

  /* ---------- the 3D room joins in ---------- */
  window.RecordRoomViews = {
    add(v) {
      views.push(v);
      document.body.classList.add('three');
      if (st.cover) v.setCover(st.cover);
      if (st.accent) v.setAccent(...st.accent);
      const m = st.meta || {};
      v.setLyrics(st.lyrics.lines, { title: m.title || 'Nothing playing', artist: m.artist || '' }, st.lyrics.kind === 'plain');
      v.setIndex(st.idx < -1 ? -1 : st.idx);
      v.setPlaying(playing()); st.lastPlaying = playing();
      v.setDay(isDay());
      v.setNote($('wall-note').hidden ? '' : $('wall-note').textContent);
      st.idx = -2;   // re-send the current line on the next frame
    },
  };
  window.addEventListener('themechange', () => tell('setDay', isDay()));
  new MutationObserver(() => tell('setDay', isDay())).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  if (document.fonts) document.fonts.ready.then(() => tell('relayout'));

  /* ---------- start ---------- */
  if (WALL) document.body.classList.add('wall-mode');
  nudge(0);
  if (st.mode === 'demo') {
    const D = RR.DEMO;
    onSong({ title: D.title, artist: D.artist, album: D.album, app: 'Demo', durMs: D.durMs }, demoCover());
    banner(local ? 'Demo song. To show your own music, run <b>run.cmd</b> in the 18-record-room folder.'
      : 'Demo song (made up). On your Windows PC, Record Room shows what Spotify or Apple Music is playing: download the folder and run <b>run.cmd</b>. <a href="#" id="how">How</a>');
    const how = $('how'); if (how) how.onclick = e => { e.preventDefault(); $('help').showModal(); };
    $('b-prev').title = $('b-next').title = 'Back to the start of the demo';
  } else {
    poll();
  }
  wake();
  requestAnimationFrame(frame);

  // for the smoke test
  window.__rr = {
    st,
    setDemoTime(ms) { st.demo.t = ms; st.demo.at = performance.now(); },
    pause() { if (st.demo.playing) control('toggle'); },
    play() { if (!st.demo.playing) control('toggle'); },
  };
})();
