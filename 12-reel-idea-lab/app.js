/* Reel Idea Lab: media scoring, beat-synced cut plan, live preview, shot list. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const MAX = 12;
  let media = [], plan = null;
  const setLabel = () => { $('ai-label').textContent = AI.providerLabel; };
  AI.mountSettings(setLabel); setLabel();

  /* ---------- templates ---------- */
  const T = {
    dayinlife: { name: 'Day in the life', order: 'time', hooks: ['POV: a {t} day in my life', 'Come with me: {t} edition', 'The most underrated part of {t}'], roles: ['hook', 'setup', 'build', 'build', 'build', 'peak', 'payoff', 'loop'],
      text: { setup: '6:00am, here we go', build: ['then this happened', 'the best part', 'quick detour', 'not me doing this again'], peak: 'and THEN', payoff: 'worth it', loop: 'same time tomorrow?' }, audio: 'Upbeat lo-fi or a trending vlog sound around 100-120 BPM.' },
    beforeafter: { name: 'Before and after', order: 'reverse-hook', hooks: ['Wait for the end', 'You will not believe this is the same {t}', '{t}: before vs after'], roles: ['hook', 'setup', 'build', 'build', 'peak', 'payoff', 'loop'],
      text: { setup: 'before', build: ['the process', 'halfway there', 'trust the process'], peak: 'almost...', payoff: 'AFTER', loop: 'watch it again' }, audio: 'A sound with a big drop: put the reveal exactly on the drop.' },
    travel: { name: 'Travel montage', order: 'score', hooks: ['{t} in {n} seconds', 'Save this for your {t} trip', 'I did not expect {t} to look like this'], roles: ['hook', 'build', 'build', 'build', 'build', 'peak', 'build', 'payoff', 'loop'],
      text: { setup: 'day 1', build: ['', '', 'this view', '', 'golden hour'], peak: 'the moment', payoff: 'take me back', loop: '' }, audio: 'Cinematic or summer pop with a clear beat; cut on every beat in the chorus.' },
    glowup: { name: 'Transformation / glow-up', order: 'reverse-hook', hooks: ['From this...', 'POV: you finally did the {t}', '{t} glow-up'], roles: ['hook', 'setup', 'build', 'peak', 'payoff', 'loop'],
      text: { setup: 'where it started', build: ['small changes'], peak: '3, 2, 1', payoff: 'where it is now', loop: '' }, audio: 'Slow build into a beat drop. Freeze-frame on the drop.' },
    recipe: { name: 'Recipe / how-to', order: 'time', hooks: ['{t} in {n} seconds', 'The easiest {t} you will make', 'Stop scrolling: {t}'], roles: ['hook', 'setup', 'build', 'build', 'build', 'build', 'payoff', 'loop'],
      text: { setup: 'you need:', build: ['step 1', 'step 2', 'step 3', 'step 4'], payoff: 'done!', loop: 'save it for later' }, audio: 'Light acoustic or a cooking-trend sound. Satisfying sounds at full volume.' },
    product: { name: 'Product showcase', order: 'score', hooks: ['The {t} I cannot stop using', '3 reasons I love this {t}', 'Is this {t} worth it?'], roles: ['hook', 'setup', 'build', 'build', 'peak', 'payoff', 'loop'],
      text: { setup: 'the problem', build: ['reason 1', 'reason 2'], peak: 'the best part', payoff: 'link in bio', loop: '' }, audio: 'Clean minimal beat. Each feature lands on a snare.' },
  };
  $('tpl').innerHTML = Object.entries(T).map(([k, v]) => `<option value="${k}">${v.name}</option>`).join('');

  /* ---------- ingest ---------- */
  async function addFiles(list) {
    const files = [...list].filter(f => /^(image|video)\//.test(f.type)).slice(0, MAX - media.length);
    if (!files.length) return toast(media.length >= MAX ? 'Up to 12 files.' : 'Only photos and videos.');
    $('status').textContent = `Analysing ${files.length} file${files.length > 1 ? 's' : ''}...`;
    for (const f of files) {
      try { const m = await window.ReelAnalyse.analyse(f); m.order = media.length; m.lastModified = f.lastModified; media.push(m); renderMedia(); }
      catch (e) { toast(e.message); }
    }
    $('status').textContent = '';
    $('btn-plan').disabled = !media.length; $('btn-ai').disabled = !media.length;
  }
  function renderMedia() {
    const best = media.length ? media.reduce((a, b) => (b.scores.hook > a.scores.hook ? b : a)) : null;
    $('media').innerHTML = media.map(m => `<div class="m" title="sharp ${m.scores.sharp}, exposure ${m.scores.exposure}, colour ${m.scores.color}, motion ${m.scores.motion}, people ${m.scores.people}">
      <img src="${m.thumb}" alt=""><span class="sc">${m.scores.hook}</span>${m === best ? '<span class="tag">best hook</span>' : m.type === 'video' ? '<span class="tag" style="background:#333">' + m.duration.toFixed(1) + 's</span>' : ''}
      <button data-rm="${m.id}" title="Remove">&times;</button>
      <div class="meta">${esc(m.name.slice(0, 18))}<br>${m.vertical ? 'vertical' : 'horizontal (crop)'}${m.scores.people ? ', people' : ''}</div></div>`).join('');
  }
  $('media').onclick = e => { const id = e.target.dataset.rm; if (!id) return; const m = media.find(x => x.id === id); URL.revokeObjectURL(m.url); media = media.filter(x => x.id !== id); renderMedia(); };
  const drop = $('drop');
  $('files').onchange = e => { addFiles(e.target.files); e.target.value = ''; };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => addFiles(e.dataTransfer.files));

  /* ---------- planning ---------- */
  function makePlan() {
    const tpl = T[$('tpl').value], L = +$('len').value, bpm = Math.max(60, Math.min(180, +$('bpm').value || 120));
    const beat = 60 / bpm, per = { fast: 1, med: 2, slow: 4 }[$('pace').value];
    const topic = $('topic').value.trim() || 'this';
    // slot timings on the beat grid: hook ~1s, cuts speed up into the peak
    const hookBeats = Math.max(1, Math.round(1 / beat));
    const slots = [{ role: 'hook', beats: hookBeats }];
    let used = hookBeats, ri = 1;
    const totalBeats = Math.floor(L / beat);
    while (used < totalBeats) {
      const role = tpl.roles[Math.min(ri, tpl.roles.length - 2)] || 'build';
      let b = role === 'peak' ? Math.max(1, per / 2) : role === 'payoff' ? per * 2 : per;
      if (used + b > totalBeats - per && role !== 'loop') { b = totalBeats - used; slots.push({ role: 'loop', beats: b }); used += b; break; }
      slots.push({ role, beats: b }); used += b; ri++;
      if (ri >= tpl.roles.length - 1) ri = 2; // cycle the build section for longer reels
    }
    // make sure there is exactly one payoff right before the loop
    if (slots.length > 3 && !slots.some(s => s.role === 'payoff')) slots[slots.length - 2].role = 'payoff';

    // order media according to the template
    let pool = media.slice();
    if (tpl.order === 'time') pool.sort((a, b) => a.lastModified - b.lastModified || a.order - b.order);
    if (tpl.order === 'score') pool.sort((a, b) => b.scores.hook - a.scores.hook);
    const hookMedia = tpl.order === 'reverse-hook' ? pool[pool.length - 1] : pool.reduce((a, b) => (b.scores.hook > a.scores.hook ? b : a));
    const rest = pool.filter(m => m !== hookMedia);
    if (tpl.order === 'reverse-hook') rest.sort((a, b) => a.order - b.order);
    // loop shot: closest colour to the hook so the replay feels seamless
    const hueDist = (a, b) => Math.min(Math.abs(a.hue - b.hue), 1 - Math.abs(a.hue - b.hue));
    const loopMedia = rest.length ? rest.slice().sort((a, b) => hueDist(a, hookMedia) - hueDist(b, hookMedia))[0] : hookMedia;
    const payoffMedia = tpl.order === 'reverse-hook' ? hookMedia : (rest.filter(m => m !== loopMedia).sort((a, b) => (b.scores.color + b.scores.motion) - (a.scores.color + a.scores.motion))[0] || loopMedia);
    const middle = rest.filter(m => m !== loopMedia && m !== payoffMedia);
    let mi = 0, buildIdx = 0;
    const useCount = new Map();
    let t = 0;
    const shots = slots.map((s, i) => {
      let m;
      if (s.role === 'hook') m = hookMedia;
      else if (s.role === 'loop') m = loopMedia;
      else if (s.role === 'payoff') m = payoffMedia;
      else m = middle.length ? middle[mi++ % middle.length] : rest[i % Math.max(1, rest.length)] || hookMedia;
      const n = useCount.get(m.id) || 0; useCount.set(m.id, n + 1);
      const dur = s.beats * beat;
      // reuse a clip from a different in-point; reuse a photo with a different move
      const inPoint = m.type === 'video' ? Math.max(0, Math.min(m.duration - dur, (n === 0 ? m.bestT : (m.duration * (0.2 + 0.3 * n)) % Math.max(0.1, m.duration - dur)))) : 0;
      const moves = m.type === 'video' ? (m.scores.motion > 40 ? ['speed ramp 1x to 2x', 'keep original speed'] : ['speed 1.5x', 'slow zoom in']) : ['slow zoom in', 'pan left to right', 'zoom out', 'quick zoom punch on the beat'];
      let text = '';
      if (s.role === 'hook') text = tpl.hooks[0].replace('{t}', topic).replace('{n}', L);
      else if (s.role === 'build') { const arr = tpl.text.build || ['']; text = arr[buildIdx++ % arr.length]; }
      else text = tpl.text[s.role] || '';
      const sh = { i, role: s.role, start: t, end: t + dur, beats: s.beats, mediaId: m.id, inPoint, move: moves[n % moves.length], text };
      t += dur; return sh;
    });
    plan = {
      template: $('tpl').value, topic, length: L, bpm, beat, shots,
      hooks: tpl.hooks.map(h => h.replace('{t}', topic).replace('{n}', L)),
      audio: tpl.audio + ` Your plan is timed for ${bpm} BPM: pick a sound at that tempo, or change the BPM to match yours.`,
      caption: `${tpl.hooks[1].replace('{t}', topic).replace('{n}', L)}\n\nWhich part was your favourite? 👇\n\n#${topic.replace(/[^\w]/g, '').toLowerCase() || 'reels'} #reels #${tpl.name.replace(/[^\w]/g, '').toLowerCase()} #fyp`,
    };
    renderPlan();
  }

  function renderPlan() {
    $('out').classList.remove('hidden');
    $('btn-print').disabled = $('btn-json').disabled = false;
    const byId = Object.fromEntries(media.map(m => [m.id, m]));
    $('plan-meta').textContent = `${T[plan.template].name}, ${plan.length}s at ${plan.bpm} BPM, ${plan.shots.length} cuts. Every cut lands on a beat.`;
    $('hooks').innerHTML = plan.hooks.map(h => `<li>${esc(h)}</li>`).join('');
    $('audio').textContent = plan.audio;
    $('caption').textContent = plan.caption;
    $('shots').innerHTML = '<tr><th>#</th><th>Time</th><th>Shot</th><th>Role</th><th>On-screen text</th><th>Move</th></tr>' + plan.shots.map(s => {
      const m = byId[s.mediaId];
      return `<tr><td>${s.i + 1}</td><td>${s.start.toFixed(2)}s<br><small class="muted">${s.beats} beat${s.beats > 1 ? 's' : ''}</small></td>
        <td><img src="${m ? m.thumb : ''}" alt=""><br><small class="muted">${esc(m ? m.name.slice(0, 16) : '')}${m && m.type === 'video' ? ' @' + s.inPoint.toFixed(1) + 's' : ''}</small></td>
        <td><span class="role">${s.role}</span></td><td><input data-text="${s.i}" value="${esc(s.text)}"></td><td><small>${esc(s.move)}</small></td></tr>`;
    }).join('');
    $('steps').innerHTML = capcutSteps().map(x => `<li>${esc(x)}</li>`).join('');
    drawFrame(0);
  }
  $('shots').addEventListener('input', e => { const i = e.target.dataset.text; if (i != null) { plan.shots[+i].text = e.target.value; drawFrame(playT); } });

  function capcutSteps() {
    const byId = Object.fromEntries(media.map(m => [m.id, m]));
    return [
      'New project. Set the ratio to 9:16.',
      `Import your clips in this order: ${plan.shots.map(s => (byId[s.mediaId] || {}).name).filter((v, i, a) => a.indexOf(v) === i).join(', ')}.`,
      `Add your audio, then tap Beats > Auto-generate (or tap a marker on each beat at ${plan.bpm} BPM).`,
      `Trim each clip to the shot list: ${plan.shots.map(s => (s.end - s.start).toFixed(2) + 's').join(', ')}. Snap every cut to a beat marker.`,
      'For video shots, slide the clip so it starts at the in-point in the shot list.',
      'Apply the moves: Animation > In > Zoom for zooms, Speed > Curve > Montage for speed ramps.',
      `Add the hook text "${plan.shots[0].text}" for the first ${(plan.shots[0].end).toFixed(1)}s. Big, centred, inside the safe zone (away from the bottom 20%).`,
      'Add the rest of the on-screen text from the shot list. Keep each one on screen for the whole shot.',
      'Text > Auto captions if there is speech, so it works with the sound off.',
      'Check the loop: the last frame should flow back into the first.',
      'Export 1080p, 30fps. Post with the caption pack.',
    ];
  }

  /* ---------- AI punch-up ---------- */
  $('btn-ai').onclick = async () => {
    if (!AI.enabled) return toast('AI is off. Turn it on with the gear button.');
    if (!plan) makePlan();
    $('btn-ai').disabled = true; $('status').textContent = 'Asking ' + AI.providerLabel + ' (sends up to 6 small preview frames)...';
    try {
      const byId = Object.fromEntries(media.map(m => [m.id, m]));
      const uniq = [...new Set(plan.shots.map(s => s.mediaId))].slice(0, 6);
      const images = uniq.map(id => ({ mediaType: 'image/jpeg', data: byId[id].thumb.split(',')[1] }));
      const data = await AI.json({
        system: 'You are a short-form video strategist who writes scroll-stopping hooks and tight on-screen text for Instagram Reels.',
        prompt: `Template: ${T[plan.template].name}. Topic: ${plan.topic}. Length ${plan.length}s, ${plan.shots.length} cuts.
The images are preview frames of the clips in order of first use. Shots (role and current text):
${plan.shots.map(s => `${s.i + 1}. ${s.role} (${(s.end - s.start).toFixed(1)}s, image ${uniq.indexOf(s.mediaId) + 1}): "${s.text}"`).join('\n')}
Write: 3 hook lines under 8 words that match what is actually in image 1; on-screen text for every shot (max 6 words each, can be empty); an Instagram caption under 200 characters with a question; 8 relevant hashtags; one audio suggestion (mood, tempo, type of sound, no specific copyrighted track needed).
Return JSON {"hooks":[string],"texts":[string],"caption":string,"hashtags":[string],"audio":string}`,
        images, maxTokens: 1200, temperature: 0.8,
      });
      if (Array.isArray(data.hooks) && data.hooks.length) plan.hooks = data.hooks.map(String);
      if (Array.isArray(data.texts)) data.texts.forEach((t, i) => { if (plan.shots[i] && typeof t === 'string') plan.shots[i].text = t; });
      if (data.caption) plan.caption = String(data.caption) + (Array.isArray(data.hashtags) ? '\n\n' + data.hashtags.map(h => '#' + String(h).replace(/^#/, '')).join(' ') : '');
      if (data.audio) plan.audio = String(data.audio) + ` Timed for ${plan.bpm} BPM.`;
      if (plan.hooks[0]) plan.shots[0].text = plan.hooks[0];
      renderPlan(); $('status').textContent = 'Punched up by ' + AI.providerLabel + '.';
    } catch (e) {
      $('status').textContent = ''; toast('AI failed: ' + e.message.slice(0, 120) + (AI.config.provider === 'ollama' ? ' (vision needs a model like llama3.2-vision)' : ''), 6000);
    } finally { $('btn-ai').disabled = false; }
  };

  /* ---------- preview player ---------- */
  const cv = $('preview'), g = cv.getContext('2d');
  const els = {}; // mediaId -> HTMLImageElement | HTMLVideoElement
  function el(m) {
    if (els[m.id]) return els[m.id];
    let e;
    if (m.type === 'video') { e = document.createElement('video'); e.muted = true; e.playsInline = true; e.src = m.url; e.preload = 'auto'; }
    else { e = new Image(); e.src = m.url; }
    return (els[m.id] = e);
  }
  let playing = false, playT = 0, t0 = 0, raf = 0, lastBeat = -1, actx = null, curShot = -1;
  function drawFrame(t) {
    if (!plan) return;
    const s = plan.shots.find(x => t >= x.start && t < x.end) || plan.shots[plan.shots.length - 1];
    const m = media.find(x => x.id === s.mediaId); if (!m) return;
    const e = el(m);
    if (m.type === 'video' && s.i !== curShot) { e.currentTime = s.inPoint; if (playing) e.play().catch(() => {}); }
    curShot = s.i;
    const W = cv.width, H = cv.height;
    g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
    const iw = e.videoWidth || e.naturalWidth, ih = e.videoHeight || e.naturalHeight;
    if (iw && ih) {
      const p = (t - s.start) / (s.end - s.start);
      let z = 1;
      if (/zoom in/.test(s.move)) z = 1 + 0.12 * p; else if (/zoom out/.test(s.move)) z = 1.12 - 0.12 * p; else if (/punch/.test(s.move)) z = p < 0.15 ? 1.15 - p : 1;
      const sc = Math.max(W / iw, H / ih) * z;
      let dx = (W - iw * sc) / 2; const dy = (H - ih * sc) / 2;
      if (/pan/.test(s.move)) dx += (p - 0.5) * Math.min(80, iw * sc - W);
      g.drawImage(e, dx, dy, iw * sc, ih * sc);
    }
    if (s.text) {
      g.font = `800 ${s.role === 'hook' ? 30 : 24}px Segoe UI, sans-serif`; g.textAlign = 'center'; g.lineJoin = 'round';
      const lines = wrap(s.text, W - 50); const y0 = s.role === 'hook' ? H * 0.3 : H * 0.62;
      lines.forEach((ln, i) => { g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,.85)'; g.strokeText(ln, W / 2, y0 + i * 36); g.fillStyle = '#fff'; g.fillText(ln, W / 2, y0 + i * 36); });
    }
    // beat flash + progress
    const bi = Math.floor(t / plan.beat);
    if (playing && bi !== lastBeat) { lastBeat = bi; if ($('click').checked) click(bi % 4 === 0); }
    const bp = (t % plan.beat) / plan.beat;
    if (bp < 0.12) { g.fillStyle = 'rgba(255,255,255,.06)'; g.fillRect(0, 0, W, H); }
    g.fillStyle = 'rgba(255,255,255,.25)'; g.fillRect(0, H - 4, W, 4);
    g.fillStyle = '#ff7f50'; g.fillRect(0, H - 4, W * t / plan.length, 4);
  }
  function wrap(text, maxW) { const words = text.split(' '); const out = []; let line = ''; words.forEach(w => { const tt = line ? line + ' ' + w : w; if (g.measureText(tt).width > maxW && line) { out.push(line); line = w; } else line = tt; }); if (line) out.push(line); return out; }
  function click(accent) {
    try {
      actx = actx || new AudioContext();
      const o = actx.createOscillator(), gn = actx.createGain();
      o.frequency.value = accent ? 1400 : 900; gn.gain.setValueAtTime(0.15, actx.currentTime); gn.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + 0.05);
      o.connect(gn).connect(actx.destination); o.start(); o.stop(actx.currentTime + 0.06);
    } catch { /* audio not allowed */ }
  }
  function loop(now) {
    playT = ((now - t0) / 1000) % plan.length;
    drawFrame(playT); raf = requestAnimationFrame(loop);
  }
  $('btn-play').onclick = () => {
    if (!plan) return;
    playing = !playing; $('btn-play').textContent = playing ? 'Pause' : 'Play';
    Object.values(els).forEach(e => { if (e.pause) e.pause(); });
    if (playing) { curShot = -1; t0 = performance.now() - playT * 1000; raf = requestAnimationFrame(loop); }
    else cancelAnimationFrame(raf);
  };

  /* ---------- export ---------- */
  $('btn-plan').onclick = () => { if (playing) $('btn-play').click(); makePlan(); };
  $('btn-print').onclick = () => window.print();
  $('btn-json').onclick = () => download('reel-plan.json', JSON.stringify(Object.assign({}, plan, { media: media.map(m => ({ id: m.id, name: m.name, type: m.type, scores: m.scores })) }), null, 2), 'application/json');
  $('btn-copy-cap').onclick = async () => { await navigator.clipboard.writeText(plan.caption); toast('Caption copied'); };
  $('btn-copy-steps').onclick = async () => { await navigator.clipboard.writeText(capcutSteps().map((s, i) => (i + 1) + '. ' + s).join('\n')); toast('Steps copied'); };
  ['tpl', 'len', 'bpm', 'pace'].forEach(id => $(id).addEventListener('change', () => { if (plan) makePlan(); }));
})();
