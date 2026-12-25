/* Reel Lab making pages: Create, Editor, Versions, Trial reels, Footage sorter, Carousel builder. */
(function () {
  const { toast, esc, confirm } = window.FP;
  const S = () => Store.state;
  const V = App.views;
  const q = (root, sel) => root.querySelector(sel);
  const clone = o => JSON.parse(JSON.stringify(o));
  const lib = () => (S().library = S().library || []);
  const fmt = s => (Math.round(s * 10) / 10).toFixed(1) + 's';

  /* ---------- projects ---------- */
  function newProject(type, name) {
    const p = { id: Store.uid(), type, name: name || (type === 'reel' ? 'Reel ' : 'Carousel ') + new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short' }), created: Date.now(), updated: Date.now(), thumb: '', data: type === 'reel' ? Object.assign(Reel.newReel(), { library: [] }) : newCarousel() };
    S().projects.unshift(p); Store.save(); return p;
  }
  function project(type) {
    const id = type === 'reel' ? App.current.projectId : App.current.carouselId;
    return S().projects.find(p => p.id === id && p.type === type) || null;
  }
  // opening the editor or builder with nothing picked resumes your latest project of that type,
  // so visiting a page never piles up empty projects
  function projectOrLatest(type) {
    const p = project(type) || S().projects.filter(x => x.type === type).sort((a, b) => b.updated - a.updated)[0] || newProject(type);
    if (type === 'reel') App.current.projectId = p.id; else App.current.carouselId = p.id;
    return p;
  }
  App.newProject = newProject;
  async function mediaMap(ids) { const out = {}; for (const id of ids) { const m = await Store.loadMedia(id); if (m) out[id] = m; } return out; }
  const reelIds = r => [...new Set([...(r.library || []), ...r.moments.map(m => m.mediaId), ...r.moments.map(m => m.card).filter(Boolean), r.music && r.music.mediaId, r.voice && r.voice.mediaId].filter(Boolean))];

  /* ---------- the "what should change" parser, used when AI is off ---------- */
  function applyChangeText(reel, text) {
    const t = text.toLowerCase(), did = [];
    const set = (k, v, label) => { reel[k] = v; did.push(label); };
    if (/warm/.test(t)) set('look', 'warm', 'warmer look'); else if (/cool|blue/.test(t)) set('look', 'cool', 'cooler look');
    if (/pastel|soft(er)? colou?r|aesthetic/.test(t)) set('look', 'soft', 'softer colours');
    if (/black and white|b&w|mono/.test(t)) set('look', 'mono', 'black and white'); if (/moody|dark/.test(t)) set('look', 'moody', 'moodier look');
    if (/vivid|pop|bright/.test(t)) set('look', /bright/.test(t) ? 'warm' : 'vivid', 'brighter look'); if (/film|vintage/.test(t)) set('look', 'film', 'film look');
    if (/bigger|bolder|larger/.test(t)) { reel.textSize = Math.min(1.8, (reel.textSize || 1) + 0.25); if (/bold/.test(t)) reel.textStyle = 'caps'; did.push('bigger title'); }
    if (/smaller/.test(t)) { reel.textSize = Math.max(0.6, (reel.textSize || 1) - 0.2); did.push('smaller text'); }
    if (/lower ?case/.test(t)) set('textStyle', 'lower', 'lowercase text'); if (/serif|elegant/.test(t)) set('textStyle', 'serif', 'serif text'); if (/box|subtitle/.test(t)) set('textStyle', /subtitle/.test(t) ? 'caption' : 'box', 'boxed text');
    if (/zoom/.test(t)) { reel.moments.forEach(m => { m.move = /out/.test(t) ? 'zoom out' : 'zoom in'; }); did.push('zoom moves'); }
    const later = t.match(/(half a|\d+(?:\.\d+)?) ?(second|sec|s)\b.*later|start (half a|\d+(?:\.\d+)?) ?(second|sec|s) later/);
    if (later) { const n = /half/.test(later[0]) ? 0.5 : parseFloat(later[0].match(/\d+(\.\d+)?/)[0]); reel.moments.forEach(m => { m.from = +(m.from + n).toFixed(2); m.to = +(m.to + n).toFixed(2); }); did.push(`starts ${n}s later`); }
    if (/faster|quicker|speed up/.test(t)) { reel.moments.forEach(m => { m.speed = Math.min(2, (m.speed || 1) * 1.25); }); did.push('faster'); }
    if (/slower|slow down/.test(t)) { reel.moments.forEach(m => { m.speed = Math.max(0.5, (m.speed || 1) * 0.8); }); did.push('slower'); }
    if (/progress/.test(t)) set('progress', true, 'progress bar');
    if (/shorter|cut down/.test(t) && reel.moments.length > 3) { reel.moments = reel.moments.slice(0, Math.max(3, Math.round(reel.moments.length * 0.7))); did.push('shorter'); }
    return did;
  }
  async function aiChange(reel, text, images) {
    const r = await App.ask(`My reel: ${reel.moments.length} moments, look "${reel.look}", text style "${reel.textStyle}", text size ${reel.textSize}. On-screen texts: ${reel.moments.map((m, i) => `${i + 1}:"${m.text || ''}"`).join(' ')}.
Change request: "${text}". ${images ? 'The image is a screenshot of a reel I like: match its text style and colours.' : ''}
Choose only from these values. look: ${Object.keys(Reel.LOOKS).join(', ')}. textStyle: ${Object.keys(Reel.TEXT_STYLES).join(', ')}. move: ${Reel.MOVES.join(', ')}.
Return JSON {"look":string?,"textStyle":string?,"textSize":number?(0.6-1.8),"move":string?,"texts":[string]?(one per moment, keep my meaning),"shiftStart":number?(seconds),"speed":number?(0.5-2),"progress":boolean?,"summary":string}`, () => null, { images });
    const d = r.data;
    if (!d || typeof d !== 'object') return { did: applyChangeText(reel, text), ai: false };
    const did = [];
    if (Reel.LOOKS[d.look]) { reel.look = d.look; did.push('look: ' + Reel.LOOKS[d.look].name); }
    if (Reel.TEXT_STYLES[d.textStyle]) { reel.textStyle = d.textStyle; did.push('text: ' + Reel.TEXT_STYLES[d.textStyle].name); }
    if (typeof d.textSize === 'number') { reel.textSize = Math.max(0.6, Math.min(1.8, d.textSize)); did.push('text size'); }
    if (Reel.MOVES.includes(d.move)) { reel.moments.forEach(m => { m.move = d.move; }); did.push('moves: ' + d.move); }
    if (Array.isArray(d.texts)) d.texts.forEach((x, i) => { if (reel.moments[i] && typeof x === 'string') reel.moments[i].text = x; });
    if (typeof d.shiftStart === 'number' && d.shiftStart) reel.moments.forEach(m => { m.from = Math.max(0, +(m.from + d.shiftStart).toFixed(2)); m.to = Math.max(m.from + 0.3, +(m.to + d.shiftStart).toFixed(2)); });
    if (typeof d.speed === 'number') reel.moments.forEach(m => { m.speed = Math.max(0.5, Math.min(2, d.speed)); });
    if (typeof d.progress === 'boolean') reel.progress = d.progress;
    return { did: did.length ? did : [String(d.summary || 'updated')], ai: true };
  }
  App.applyChangeText = applyChangeText; App.aiChange = aiChange;

  /* ================= Create: pick a type ================= */
  const TYPES = [
    ['talking', 'Talking video', 'You talking to the camera. Pauses cut out, captions, titles, cards in your look, b-roll in between.'],
    ['broll', 'B-roll reel', 'Your b-roll clips cut together on the beat, calm, with your own text on screen.'],
    ['voice', 'B-roll + voice-over', 'Your voice over your own clips, cut to your words, with captions.'],
    ['vlog', 'Day vlog', 'A day in your life with timestamps, moment by moment, from your clips.'],
    ['carousel', 'Carousel', 'Photo carousels from your own pictures or from a reel, with text on every slide.'],
    ['trial', 'Trial reels', 'Test versions of a reel in a daily queue, max 20 a day, posted only after your approval.'],
  ];
  V.create = {
    title: 'Create',
    render(root) {
      root.innerHTML = `<div style="text-align:center"><h1 class="title">What do you want to make?</h1><p class="lede" style="margin:0 auto">Pick a type. After you pick, the editor opens: inspo first, then clips, look, text and photos. Everything stays adjustable by you.</p></div>
        <div class="type-grid">${TYPES.map(t => `<button class="type" data-t="${t[0]}"><b>${t[1]}</b><small>${t[2]}</small></button>`).join('')}</div>
        ${S().projects.length ? `<p class="tiny" style="text-align:center">Or carry on with <a href="#projects">one of your ${S().projects.length} projects</a>.</p>` : ''}`;
      root.onclick = e => {
        const b = e.target.closest('[data-t]'); if (!b) return; const t = b.dataset.t;
        if (t === 'carousel') { App.current.carouselId = newProject('carousel').id; return App.go('carousel'); }
        if (t === 'trial') return App.go(App.current.projectId ? 'versions' : 'trial');
        const p = newProject('reel'); p.data.kind = t; Store.save(); App.current.projectId = p.id; App.go('editor');
      };
    },
  };

  /* ================= Editor ================= */
  const KINDS = [['vlog', 'Day in the life (timestamps)'], ['broll', 'Aesthetic b-roll'], ['own', 'Make my own'], ['voice', 'With my voice-over'], ['talking', 'Talking video'], ['auto', 'Let AI decide']];
  V.editor = {
    title: 'Video editor',
    render(root) {
      const p = projectOrLatest('reel');
      const R = p.data; R.library = R.library || [];
      if (App.current.hook) { if (R.moments[0]) R.moments[0].text = App.current.hook; else R.pendingHook = App.current.hook; App.current.hook = null; }
      let tab = R.moments.length ? 'clip' : 'clips', sel = 0, media = {}, busy = false;
      const player = new Reel.Player(document.createElement('canvas'));
      const touch = () => { p.updated = Date.now(); Store.save(); };

      root.innerHTML = `
        <div class="row"><a href="#create" class="tiny">&larr; Choose another type</a><span class="spacer"></span><span class="tiny" id="e-save-state"></span></div>
        <div class="row headrow"><div><h1 class="title">Editor</h1><p class="lede">Start with inspo, pick a look, add your clips, text and photos, then save the video under your preview.</p></div>
          <div><label for="e-name">Project name</label><input id="e-name" value="${esc(p.name)}"></div></div>
        <div class="tabs2" id="e-tabs">${[['inspo', 'Inspo'], ['clips', 'Clips'], ['clip', 'Moments'], ['look', 'Look'], ['text', 'Text'], ['photos', 'Photos'], ['elements', 'Elements'], ['music', 'Music'], ['tools', 'Tools']].map(t => `<button data-tab="${t[0]}">${t[1]}</button>`).join('')}</div>
        <div class="editor">
          <div class="stage">
            <div id="e-canvas-wrap"></div>
            <div class="timebar"><button class="primary" id="e-play">Play</button><input type="range" id="e-scrub" min="0" max="1000" value="0" aria-label="Position"><span class="tiny" id="e-time">0.0s</span></div>
            <div class="row" style="margin-top:.3rem"><label><input type="checkbox" id="e-safe"> Safe zones</label><span class="spacer"></span><span class="tiny" id="e-count"></span></div>
            <div class="strip" id="e-strip"></div>
            <div class="row"><button class="primary" id="e-export">Save video</button><button id="e-proj">Save project</button><button id="e-sched">Schedule</button></div>
            <button class="primary" id="e-trial" style="width:100%;margin-top:.5rem">Send to trial reels &rarr;</button>
            <p class="tiny" id="e-msg"></p>
          </div>
          <div class="card" id="e-panel"></div>
        </div>`;
      const cv = player.cv; cv.width = Reel.W; cv.height = Reel.H; q(root, '#e-canvas-wrap').appendChild(cv);
      const msg = t => { q(root, '#e-msg').textContent = t; };
      q(root, '#e-name').onchange = e => { p.name = e.target.value.trim() || p.name; touch(); };

      async function refresh(keepTime) {
        media = await mediaMap(reelIds(R));
        await player.setReel(R, media);
        const d = player.duration; q(root, '#e-count').textContent = `${R.moments.length} moments · ${fmt(d)}`;
        if (!keepTime) player.seek(0); else player.seek(Math.min(player.t, d));
        drawStrip(); drawPanel();
        const missing = reelIds(R).filter(id => !media[id]).length;
        q(root, '#e-save-state').textContent = missing ? `${missing} file(s) missing from this browser` : (Store.persistent ? 'Saved in this browser' : 'Not saved between visits here');
      }
      function drawStrip() {
        const tl = Reel.timeline(R);
        q(root, '#e-strip').innerHTML = tl.map((s, i) => `<button class="clip ${i === sel ? 'on' : ''}" data-m="${i}" aria-label="Moment ${i + 1}"><img src="${media[s.m.mediaId] ? media[s.m.mediaId].thumb : ''}" alt=""><span>${fmt(s.end - s.start)}</span></button>`).join('') || '<span class="tiny">Add clips to start.</span>';
      }
      q(root, '#e-strip').onclick = e => { const b = e.target.closest('[data-m]'); if (!b) return; selectMoment(+b.dataset.m); };
      function selectMoment(i) { sel = i; const s = Reel.timeline(R)[i]; if (s) player.seek(s.start + 0.01); drawStrip(); if (tab === 'clip' || tab === 'text') drawPanel(); const el = q(root, `.moment[data-i="${i}"]`); if (el) el.scrollIntoView({ block: 'nearest' }); }
      player.onTime = t => {
        const d = player.duration || 1; q(root, '#e-scrub').value = Math.round(t / d * 1000); q(root, '#e-time').textContent = fmt(t);
        const tl = Reel.timeline(R); const i = tl.findIndex(s => t >= s.start && t < s.end); if (i >= 0 && i !== sel && player.playing) { sel = i; drawStrip(); }
      };
      q(root, '#e-scrub').oninput = e => player.seek(e.target.value / 1000 * player.duration);
      q(root, '#e-play').onclick = () => { if (!R.moments.length) return toast('Add clips first.'); q(root, '#e-play').textContent = player.toggle() ? 'Pause' : 'Play'; };
      q(root, '#e-safe').onchange = e => { player.safe = e.target.checked; player.render(); };

      // drag the text up or down on the preview
      let drag = null;
      cv.addEventListener('pointerdown', e => {
        const r = cv.getBoundingClientRect(), x = (e.clientX - r.left) / r.width * cv.width, y = (e.clientY - r.top) / r.height * cv.height, h = player.hit;
        if (h && x >= h.x && x <= h.x + h.w && y >= h.y - 10 && y <= h.y + h.h + 10) { const seg = Reel.timeline(R).find(s => player.t >= s.start && player.t < s.end); if (seg) { drag = { m: seg.m, dy: y - (seg.m.ty ?? (R.moments.indexOf(seg.m) === 0 ? 0.32 : 0.62)) * cv.height }; cv.setPointerCapture(e.pointerId); } }
      });
      cv.addEventListener('pointermove', e => { if (!drag) return; const r = cv.getBoundingClientRect(); const y = (e.clientY - r.top) / r.height * cv.height; drag.m.ty = Math.max(0.08, Math.min(0.92, (y - drag.dy) / cv.height)); player.render(); });
      cv.addEventListener('pointerup', () => { if (drag) { drag = null; touch(); } });

      q(root, '#e-tabs').onclick = e => { const b = e.target.closest('[data-tab]'); if (!b) return; tab = b.dataset.tab; drawPanel(); };

      /* ----- panels ----- */
      function drawPanel() {
        [...q(root, '#e-tabs').children].forEach(b => b.classList.toggle('on', b.dataset.tab === tab));
        const P = q(root, '#e-panel'); const m = R.moments[sel];
        const libItems = R.library.map(id => media[id]).filter(Boolean);
        const clipOpts = cur => libItems.filter(x => x.type !== 'audio').map(x => `<option value="${x.id}" ${x.id === cur ? 'selected' : ''}>${esc(x.name.slice(0, 28))}</option>`).join('');
        if (tab === 'inspo') P.innerHTML = `<h2>Inspo first</h2><p class="tiny">Add a reel you love as inspo, say what you want, and the look, text and moves change to match. It is an approximation, not a copy.</p>
          <label for="e-inspo">Inspo reel link</label><input id="e-inspo" value="${esc(R.inspo || '')}" placeholder="Paste an Instagram reel link here">
          <div class="row" style="margin:.5rem 0"><button id="e-shot">Add screenshot</button><span class="tiny">${R.inspoShot && media[R.inspoShot] ? 'Screenshot added' : 'No screenshot yet'}</span></div>
          <label for="e-change">What should change?</label><textarea id="e-change" placeholder="e.g. make it softer and more aesthetic, bigger title, pastel colours"></textarea>
          <div class="chips" style="margin:.5rem 0">${['Make it more aesthetic', 'Bigger, bolder title', 'Softer colours', 'Like my inspo'].map(c => `<button class="chip" data-chip="${c}">${c}</button>`).join('')}</div>
          <button class="primary" id="e-apply" style="width:100%">Edit my reel</button>
          <button id="e-copystyle" style="width:100%;margin-top:.4rem">Copy the text style from my inspo</button>
          <button id="e-copytext" style="width:100%;margin-top:.4rem">Copy the exact text from my inspo</button>`;
        if (tab === 'clips') P.innerHTML = `<h2>Your clips</h2>
          <label class="drop" id="e-drop"><b>+ Add clips</b><br><span class="tiny">up to 20, or drop them here. Videos and photos stay in this browser.</span></label>
          <p class="tiny" id="e-read"></p>
          <div class="mgrid" style="margin:.5rem 0">${libItems.filter(x => x.type !== 'audio').map(x => `<div class="mtile"><img src="${x.thumb}" alt=""><span class="dur">${x.type === 'video' ? fmt(x.duration) : 'photo'}</span><span class="cap">${esc(x.name.slice(0, 16))}</span><button class="x" data-unlib="${x.id}" aria-label="Remove ${esc(x.name)}">&times;</button></div>`).join('')}</div>
          ${!libItems.length ? '<button id="e-sample" style="width:100%">No clips handy? Use 6 sample shots</button>' : ''}
          <h3 style="margin-top:1rem">What kind of reel?</h3><div class="chips">${KINDS.map(k => `<button class="chip ${R.kind === k[0] ? 'on' : ''}" data-kind="${k[0]}">${k[1]}</button>`).join('')}</div>
          <label for="e-topic">What is it about? (optional)</label><textarea id="e-topic" style="min-height:3em" placeholder="slow morning, building my business, hook: I don't edit my videos anymore">${esc(R.topic || '')}</textarea>
          <div class="mini"><div><label for="e-len">Length</label><select id="e-len">${[7, 12, 15, 20, 30].map(n => `<option ${n === (R.length || 12) ? 'selected' : ''}>${n}</option>`).join('')}</select></div>
            <div><label for="e-bpm">Beat (BPM)</label><input id="e-bpm" type="number" min="60" max="180" value="${R.bpm || 120}"></div>
            <div><label for="e-pace">Cuts</label><select id="e-pace"><option value="1">Every beat</option><option value="2" selected>Every 2 beats</option><option value="4">Every 4 beats</option></select></div></div>
          <button class="primary" id="e-make" style="width:100%;margin-top:.7rem">Make my reel</button>
          <p class="tiny">This is how your reel plays: clip after clip, with the text on screen. Not happy? Change the moments, or press Make my reel again for a new version.</p>`;
        if (tab === 'clip') P.innerHTML = `<div class="row"><h2 style="margin:0">Moments</h2><span class="spacer"></span><button id="e-addm">+ Moment</button></div>
          <p class="tiny">${R.moments.length} moments · ${fmt(player.duration)}. Tap a moment to preview it.</p>
          ${R.moments.map((x, i) => { const md = media[x.mediaId]; return `<div class="moment ${i === sel ? 'on' : ''}" data-i="${i}"><img src="${md ? md.thumb : ''}" alt="">
            <div><div class="row"><b>${i + 1}</b><select data-f="mediaId" data-i="${i}" style="flex:1">${clipOpts(x.mediaId)}</select><button class="ghost icon" data-up="${i}" aria-label="Earlier">&uarr;</button><button class="ghost icon" data-down="${i}" aria-label="Later">&darr;</button><button class="ghost icon" data-rm="${i}" aria-label="Remove moment">&times;</button></div>
            <div class="mini"><div><label>From (s)</label><input type="number" step="0.1" min="0" data-f="from" data-i="${i}" value="${x.from}"></div><div><label>To (s)</label><input type="number" step="0.1" min="0.2" data-f="to" data-i="${i}" value="${x.to}"></div>
              <div><label>Speed</label><select data-f="speed" data-i="${i}">${[0.5, 0.75, 1, 1.25, 1.5, 2].map(s => `<option value="${s}" ${+x.speed === s ? 'selected' : ''}>${s}x</option>`).join('')}</select></div>
              <div><label>Move</label><select data-f="move" data-i="${i}">${Reel.MOVES.map(s => `<option ${x.move === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div></div>
            <div class="mini"><div><label>Time (optional)</label><input data-f="time" data-i="${i}" value="${esc(x.time || '')}" placeholder="7:15 am"></div><div style="grid-column:span 2"><label>Text on screen</label><input data-f="text" data-i="${i}" value="${esc(x.text || '')}"></div></div>
            ${md && md.type === 'video' ? `<small class="tiny">${esc(md.name)}: ${fmt(md.duration)} long${x.to > md.duration ? ' · "To" is past the end' : ''}</small>` : ''}</div></div>`; }).join('') || '<div class="empty">No moments yet. Add clips and press Make my reel.</div>'}`;
        if (tab === 'look') { P.innerHTML = `<h2>Pick a look</h2><p class="tiny">Colour and light for the whole reel. Tap to try it on the preview.</p><div class="look-grid" id="e-looks">${Object.entries(Reel.LOOKS).map(([k, v]) => `<button data-look="${k}" class="${R.look === k ? 'on' : ''}"><canvas width="90" height="120"></canvas><span class="tiny">${v.name}</span></button>`).join('')}</div>`; lookThumbs(); }
        if (tab === 'text') P.innerHTML = `<h2>Text</h2><div class="look-grid">${Object.entries(Reel.TEXT_STYLES).map(([k, v]) => `<button data-ts="${k}" class="${R.textStyle === k ? 'on' : ''}"><span style="padding:.5rem 0">${v.name}</span></button>`).join('')}</div>
          <label for="e-tsize">Text size</label><input type="range" id="e-tsize" min="0.6" max="1.8" step="0.05" value="${R.textSize || 1}">
          <p class="tiny">Drag the text up or down on the preview to place it. Keep it out of the safe zones.</p>
          <h3>Hook on the first moment</h3><div class="row"><input id="e-hook" value="${esc(R.moments[0] ? R.moments[0].text : '')}" style="flex:1"><button id="e-hookset">Set</button></div>
          <div class="chips" style="margin:.5rem 0">${S().hooks.slice(0, 6).map(h => `<button class="chip" data-hk="${esc(h.text)}">${esc(h.text)}</button>`).join('')}</div>
          <h3>Captions from a script</h3><div class="row"><select id="e-script" style="flex:1"><option value="">Pick a saved script</option>${S().scripts.map(s => `<option value="${s.id}" ${App.current.script && App.current.script.id === s.id ? 'selected' : ''}>${esc(s.title)}</option>`).join('')}</select><button id="e-capfill">Put lines on moments</button></div>
          <h3>All text</h3>${R.moments.map((x, i) => `<label>Moment ${i + 1}</label><input data-f="text" data-i="${i}" value="${esc(x.text || '')}">`).join('')}`;
        if (tab === 'photos') P.innerHTML = `<h2>Add your photos</h2><p class="tiny">Placed as cards over your reel, in the top third, never over your face.</p>
          <button id="e-addph" style="width:100%">+ Add photos</button>
          <div class="mgrid" style="margin:.6rem 0">${libItems.filter(x => x.type === 'photo').map(x => `<button class="mtile ${m && m.card === x.id ? 'sel' : ''}" data-card="${x.id}"><img src="${x.thumb}" alt=""><span class="cap">${m && m.card === x.id ? 'on this moment' : 'tap: put on moment ' + (sel + 1)}</span></button>`).join('') || '<span class="tiny">No photos yet.</span>'}</div>
          ${m && m.card ? '<button id="e-uncard">Remove the card from this moment</button>' : ''}`;
        if (tab === 'elements') P.innerHTML = `<h2>Elements and stickers</h2>
          <label><input type="checkbox" id="e-prog" ${R.progress ? 'checked' : ''}> Progress bar along the bottom</label>
          <label for="e-st">Sticker text</label><div class="row"><input id="e-st" placeholder="NEW" style="flex:1"><select id="e-stpos" style="width:auto"><option value="0.75,0.2">Top right</option><option value="0.25,0.2">Top left</option><option value="0.5,0.75">Bottom</option><option value="0.5,0.5">Middle</option></select><button id="e-stadd">Add</button></div>
          <label><input type="checkbox" id="e-stall" checked> Show for the whole reel (untick: only on moment ${sel + 1})</label>
          ${(R.stickers || []).map((s, i) => `<div class="list-item row"><b style="flex:1">${esc(s.text)}</b><small>${s.from != null ? 'moment only' : 'whole reel'}</small><button class="ghost" data-strm="${i}">Remove</button></div>`).join('')}
          <h3>Timestamps</h3><button id="e-times">Add day-vlog times to every moment</button> <button id="e-notimes" class="ghost">Clear times</button>`;
        if (tab === 'music') {
          const mu = R.music && media[R.music.mediaId], vo = R.voice && media[R.voice.mediaId];
          P.innerHTML = `<h2>Music</h2><p class="tiny">${mu ? `Playing <b>${esc(mu.name)}</b>${R.bpm ? ` at about ${R.bpm} BPM` : ''}.` : 'No music yet. Pick a free beat made right here, or your own audio file (only music you have the rights to).'}</p>
            <h3>Free beats, made in your browser</h3><div class="chips">${Object.entries(Reel.BEATS).map(([k, b]) => `<button class="chip" data-beat="${k}">${b.name} · ${b.bpm} BPM</button>`).join('')}</div>
            <div class="row" style="margin-top:.6rem"><button id="e-mfile">Add my own audio file</button>${mu ? '<button class="ghost" id="e-mrm">Remove music</button>' : ''}</div>
            ${mu ? `<label for="e-mstart">Start the song at (s)</label><input type="number" id="e-mstart" min="0" step="0.1" value="${R.music.start || 0}">
              <button id="e-snap" style="margin-top:.5rem">Match cuts to the beat</button>` : ''}
            <label for="e-mvol">Music volume</label><input type="range" id="e-mvol" min="0" max="1" step="0.05" value="${R.musicVol ?? 0.8}">
            <label for="e-cvol">Clip sound volume</label><input type="range" id="e-cvol" min="0" max="1" step="0.05" value="${R.clipVol ?? 1}">
            <h3 style="margin-top:1rem">Voice-over</h3><p class="tiny">${vo ? `Voice-over: <b>${esc(vo.name)}</b>` : 'Add a recording of your voice. It plays from the start of the reel.'}</p>
            <div class="row"><button id="e-vfile">Add voice-over file</button><button id="e-vrec">${'Record my voice'}</button>${vo ? '<button class="ghost" id="e-vrm">Remove</button>' : ''}</div>
            <label for="e-vvol">Voice volume</label><input type="range" id="e-vvol" min="0" max="1" step="0.05" value="${R.voiceVol ?? 1}">`;
        }
        if (tab === 'tools') P.innerHTML = `<h2>Tools</h2>
          <div class="list-item"><b>Cut the pauses (talking video)</b><small>Pick your talking clip. The silent gaps come out and each spoken part becomes a moment.</small><div class="row" style="margin-top:.4rem"><select id="e-tclip" style="flex:1">${libItems.filter(x => x.type === 'video').map(x => `<option value="${x.id}">${esc(x.name)} (${fmt(x.duration)})</option>`).join('') || '<option value="">Add a video clip first</option>'}</select><button id="e-cut">Cut pauses</button></div></div>
          <div class="list-item"><b>B-roll between talking parts</b><small>Puts a short b-roll moment after every second talking moment, using your other clips.</small><button id="e-broll" style="margin-top:.4rem">Add b-roll</button></div>
          <div class="list-item"><b>Order</b><div class="row" style="margin-top:.4rem"><button id="e-rev">Reverse</button><button id="e-shuf">Shuffle (keep the hook first)</button><button id="e-dup">Duplicate selected moment</button></div></div>
          <div class="list-item"><b>Plan to film</b><small>Copy the moments as a shot list.</small><button id="e-shotlist" style="margin-top:.4rem">Copy shot list</button></div>
          <div class="list-item"><b>Project</b><div class="row" style="margin-top:.4rem"><button id="e-dupproj">Duplicate project</button><button class="danger" id="e-del">Delete project</button></div></div>`;
        bindPanel();
      }
      function lookThumbs() {
        const seg = Reel.timeline(R).find(s => player.t >= s.start && player.t < s.end) || Reel.timeline(R)[0];
        root.querySelectorAll('#e-looks canvas').forEach(c => {
          const key = c.parentElement.dataset.look, g = c.getContext('2d');
          if (!seg) { g.fillStyle = '#333'; g.fillRect(0, 0, c.width, c.height); return; }
          Reel.draw(g, Object.assign({}, R, { look: key, moments: [Object.assign({}, seg.m, { text: '' })], stickers: [], progress: false }), 0.01, player.els);
        });
      }
      const setM = (i, f, v) => {
        const m = R.moments[i]; if (!m) return;
        if (f === 'from' || f === 'to' || f === 'speed') v = Math.max(0, parseFloat(v) || 0);
        m[f] = v;
        if (f === 'mediaId') { const md = media[v]; m.from = 0; m.to = md && md.type === 'video' ? Math.min(md.duration, 2) : 2; }
        if (m.to <= m.from) m.to = +(m.from + 0.3).toFixed(2);
        touch();
      };
      function bindPanel() {
        const P = q(root, '#e-panel'), on = (sel2, fn, ev = 'click') => { const el = P.querySelector(sel2); if (el) el.addEventListener(ev, fn); };
        P.oninput = e => { const f = e.target.dataset.f; if (f && (f === 'text' || f === 'time')) { setM(+e.target.dataset.i, f, e.target.value); player.render(); } };
        P.onchange = async e => { const f = e.target.dataset.f; if (f && f !== 'text' && f !== 'time') { setM(+e.target.dataset.i, f, e.target.value); await refresh(true); } };
        P.onclick = async e => {
          const b = e.target.closest('button'); if (!b) return; const d = b.dataset;
          if (d.up != null || d.down != null) { const i = +(d.up ?? d.down), j = d.up != null ? i - 1 : i + 1; if (j < 0 || j >= R.moments.length) return; [R.moments[i], R.moments[j]] = [R.moments[j], R.moments[i]]; sel = j; touch(); await refresh(true); }
          if (d.rm != null) { R.moments.splice(+d.rm, 1); sel = Math.max(0, Math.min(sel, R.moments.length - 1)); touch(); await refresh(true); }
          if (d.kind) { R.kind = d.kind; touch(); drawPanel(); }
          if (d.unlib) { R.library = R.library.filter(id => id !== d.unlib); R.moments = R.moments.filter(m => m.mediaId !== d.unlib); touch(); await refresh(); }
          if (d.look) { R.look = d.look; touch(); player.render(); drawPanel(); }
          if (d.ts) { R.textStyle = d.ts; touch(); player.render(); drawPanel(); }
          if (d.hk) { q(root, '#e-hook').value = d.hk; }
          if (d.chip) { q(root, '#e-change').value = d.chip.toLowerCase() === 'like my inspo' ? 'match my inspo screenshot: same text style and colours' : d.chip.toLowerCase(); }
          if (d.card) { const m = R.moments[sel]; if (!m) return toast('Make a moment first.'); m.card = m.card === d.card ? null : d.card; touch(); await refresh(true); }
          if (d.beat) { msg('Making the beat...'); try { const f = await Reel.makeBeat(d.beat, Math.max(30, player.duration + 2)); const md = await Store.addMedia(f); R.library.push(md.id); R.music = { mediaId: md.id, start: 0 }; R.bpm = Reel.BEATS[d.beat].bpm; touch(); await refresh(true); msg(`Added "${f.name}". Royalty-free, made on this device.`); } catch (err) { msg('Could not make the beat: ' + err.message); } }
          if (d.strm != null) { R.stickers.splice(+d.strm, 1); touch(); player.render(); drawPanel(); }
        };
        on('#e-inspo', e => { R.inspo = e.target.value.trim(); touch(); }, 'change');
        on('#e-shot', async () => { const [f] = await App.pickFiles({ accept: 'image/*', multiple: false }); if (!f) return; const md = await Store.addMedia(f); R.inspoShot = md.id; touch(); await refresh(true); toast('Screenshot added. Press "Copy the text style from my inspo".'); });
        on('#e-apply', async () => {
          const t = q(root, '#e-change').value.trim(); if (!t) return toast('Say what should change first.'); if (!R.moments.length) return toast('Make your reel first (Clips tab).');
          msg('Editing...'); const imgs = R.inspoShot && media[R.inspoShot] && /match|inspo/.test(t) ? [{ mediaType: 'image/jpeg', data: media[R.inspoShot].thumb.split(',')[1] }] : undefined;
          const r = AI.enabled ? await aiChange(R, t, imgs) : { did: applyChangeText(R, t), ai: false };
          touch(); await refresh(true); msg(r.did.length ? 'Changed: ' + r.did.join(', ') + '. ' + (r.ai ? 'By ' + AI.providerLabel + '.' : '') : 'Nothing matched. Try words like warmer, softer colours, bigger title, zoom in, half a second later, faster.');
        });
        on('#e-copystyle', async () => {
          const shot = R.inspoShot && media[R.inspoShot]; if (!shot) return toast('Add a screenshot of your inspo first.');
          if (AI.enabled) { msg('Reading your inspo...'); const r = await aiChange(R, 'copy the text style, text size and colour look of the screenshot', [{ mediaType: 'image/jpeg', data: shot.thumb.split(',')[1] }]); touch(); await refresh(true); return msg('Changed: ' + r.did.join(', ') + '.'); }
          const s = shot.scores || {}; R.look = s.color < 30 ? 'mono' : (shot.hue > 0.02 && shot.hue < 0.16) ? 'warm' : (shot.hue > 0.5 && shot.hue < 0.75) ? 'cool' : s.exposure > 70 ? 'soft' : 'film';
          R.textStyle = s.contrast > 60 ? 'caps' : 'lower'; touch(); await refresh(true); msg(`Matched the colours of your screenshot: ${Reel.LOOKS[R.look].name}, ${Reel.TEXT_STYLES[R.textStyle].name}. Turn on AI for a closer match.`);
        });
        on('#e-copytext', async () => {
          if (!R.moments.length) return toast('Make your reel first.');
          const shot = R.inspoShot && media[R.inspoShot];
          const putTexts = lines => { lines = lines.map(x => String(x || '').trim()).filter(Boolean); if (!lines.length) return false; R.moments.forEach((m, i) => { m.text = i < lines.length ? lines[i] : ''; }); return true; };
          if (shot && AI.enabled) {
            msg('Reading the text in your inspo...');
            const r = await App.ask(`The image is a screenshot of a reel. Write out the exact on-screen text you can read in it, word for word, split into at most ${R.moments.length} short lines in reading order. Do not invent text. Return JSON {"lines":[string]}`, () => null, { images: [{ mediaType: 'image/jpeg', data: shot.thumb.split(',')[1] }] });
            const d = r && r.data;
            if (d && Array.isArray(d.lines) && putTexts(d.lines)) { touch(); await refresh(true); return msg('Copied the text from your inspo onto your moments. Check it on the preview.'); }
            return msg('Could not read text in that screenshot. Type it in "What should change?", one line per moment, and press this again.');
          }
          const typed = (q(root, '#e-change').value || '').split(/\n+/);
          if (putTexts(typed)) { touch(); await refresh(true); return msg('Put your typed lines on the moments, one per moment.'); }
          msg(shot ? 'Turn on AI to read the text from your screenshot, or type the inspo text in "What should change?", one line per moment, and press this again.' : 'Add a screenshot of your inspo (AI reads the text), or type the inspo text in "What should change?", one line per moment.');
        });
        const addClips = async files => { const st = q(root, '#e-read'); const room = 20 - R.library.length; const recs = await App.addFiles(files.slice(0, Math.max(0, room)), st); recs.forEach(x => { R.library.push(x.id); lib().push(x.id); }); touch(); await refresh(true); if (files.length > room) toast('Up to 20 clips per reel.'); };
        on('#e-drop', async e => { e.preventDefault(); addClips(await App.pickFiles({ accept: 'image/*,video/*' })); });
        const dz = P.querySelector('#e-drop'); if (dz) App.dropZone(dz, addClips);
        on('#e-sample', async () => { msg('Drawing sample shots...'); await addClips(await Reel.samplePhotos()); if (!R.topic) R.topic = 'slow morning, building my business'; drawPanel(); msg('Sample shots added. Press Make my reel.'); });
        on('#e-topic', e => { R.topic = e.target.value; touch(); }, 'change');
        on('#e-make', makeReel);
        on('#e-addm', async () => { const first = R.library.map(id => media[id]).find(x => x && x.type !== 'audio'); if (!first) return toast('Add clips first.'); R.moments.push({ id: Reel.uid(), mediaId: first.id, from: 0, to: first.type === 'video' ? Math.min(2, first.duration) : 2, speed: 1, text: '', time: '', move: 'auto', card: null }); sel = R.moments.length - 1; touch(); await refresh(true); });
        on('#e-tsize', e => { R.textSize = +e.target.value; touch(); player.render(); }, 'input');
        on('#e-hookset', () => { if (!R.moments[0]) return toast('Make your reel first.'); R.moments[0].text = q(root, '#e-hook').value.trim(); touch(); player.seek(0.01); drawPanel(); });
        on('#e-capfill', () => {
          const s = S().scripts.find(x => x.id === q(root, '#e-script').value); if (!s) return toast('Pick a saved script.'); if (!R.moments.length) return toast('Make your reel first.');
          const lines = s.beats; R.moments.forEach((m, i) => { m.text = lines[Math.min(lines.length - 1, Math.floor(i * lines.length / R.moments.length))] || ''; });
          R.moments.forEach((m, i) => { if (i > 0 && m.text === R.moments[i - 1].text) m.text = ''; }); touch(); player.seek(0.01); drawPanel(); toast('Script lines are on your moments.');
        });
        on('#e-addph', async () => { const recs = await App.addFiles(await App.pickFiles({ accept: 'image/*' }), q(root, '#e-msg')); recs.forEach(x => { R.library.push(x.id); lib().push(x.id); }); touch(); await refresh(true); });
        on('#e-uncard', async () => { R.moments[sel].card = null; touch(); await refresh(true); });
        on('#e-prog', e => { R.progress = e.target.checked; touch(); player.render(); }, 'change');
        on('#e-stadd', () => {
          const t = q(root, '#e-st').value.trim(); if (!t) return toast('Type the sticker text.'); const [x, y] = q(root, '#e-stpos').value.split(',').map(Number);
          const s = { text: t, x, y }; if (!q(root, '#e-stall').checked) { const seg = Reel.timeline(R)[sel]; if (seg) { s.from = seg.start; s.to = seg.end; } }
          R.stickers = R.stickers || []; R.stickers.push(s); touch(); player.render(); drawPanel();
        });
        on('#e-times', () => { let h = 7, mi = 15; R.moments.forEach((m, i) => { m.time = `${((h + 11) % 12) + 1}:${String(mi).padStart(2, '0')} ${h >= 12 ? 'pm' : 'am'}`; h += i % 2 ? 2 : 1; mi = (mi + 25) % 60; }); touch(); player.render(); toast('Times added. Edit any of them in Moments.'); });
        on('#e-notimes', () => { R.moments.forEach(m => { m.time = ''; }); touch(); player.render(); });
        on('#e-mfile', async () => {
          const [f] = await App.pickFiles({ accept: 'audio/*', multiple: false }); if (!f) return; msg(`Listening to ${f.name}...`);
          const md = await Store.addMedia(f); R.library.push(md.id); R.music = { mediaId: md.id, start: 0 };
          try {
            const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext; const buf = await new AC(1, 1, 22050).decodeAudioData(await f.arrayBuffer());
            const step = Math.max(1, Math.floor(buf.sampleRate / 11025)), len = Math.floor(buf.length / step), mono = new Float32Array(len);
            for (let c = 0; c < buf.numberOfChannels; c++) { const dd = buf.getChannelData(c); for (let i = 0; i < len; i++) mono[i] += dd[i * step] / buf.numberOfChannels; }
            const r = window.ReelPacks.detectBPM(mono, buf.sampleRate / step, Math.max(7, player.duration));
            if (r) { R.bpm = Math.round(r.bpm); R.music.start = +r.loudest.toFixed(2); msg(`About ${R.bpm} BPM. Starts at its loudest part (${R.music.start}s).`); } else msg('Added. No clear beat found, so it starts at the beginning.');
          } catch { msg('Added. This file could not be analysed for its beat.'); }
          touch(); await refresh(true);
        });
        on('#e-mrm', async () => { R.music = null; touch(); await refresh(true); });
        on('#e-mstart', e => { R.music.start = Math.max(0, +e.target.value || 0); touch(); }, 'change');
        on('#e-snap', async () => {
          const beat = 60 / (R.bpm || 120); let changed = 0;
          R.moments.forEach(m => { const len = (m.to - m.from) / (m.speed || 1); const beats = Math.max(1, Math.round(len / beat)); const want = beats * beat * (m.speed || 1); if (Math.abs(want - (m.to - m.from)) > 0.01) { m.to = +(m.from + want).toFixed(3); changed++; } });
          touch(); await refresh(true); toast(`${changed} moments now end on the beat (${R.bpm} BPM).`);
        });
        on('#e-mvol', e => { R.musicVol = +e.target.value; touch(); player.syncAudio(); }, 'input');
        on('#e-cvol', e => { R.clipVol = +e.target.value; touch(); }, 'input');
        on('#e-vvol', e => { R.voiceVol = +e.target.value; touch(); player.syncAudio(); }, 'input');
        on('#e-vfile', async () => { const [f] = await App.pickFiles({ accept: 'audio/*', multiple: false }); if (!f) return; const md = await Store.addMedia(f); R.library.push(md.id); R.voice = { mediaId: md.id }; touch(); await refresh(true); toast('Voice-over added.'); });
        on('#e-vrm', async () => { R.voice = null; touch(); await refresh(true); });
        on('#e-vrec', recordVoice);
        on('#e-cut', cutPauses);
        on('#e-broll', async () => {
          const talk = new Set(R.moments.map(m => m.mediaId)); const others = R.library.map(id => media[id]).filter(x => x && x.type !== 'audio' && !talk.has(x.id));
          if (!others.length) return toast('Add some b-roll clips in the Clips tab first.');
          const out = []; let k = 0; R.moments.forEach((m, i) => { out.push(m); if (i % 2 === 1) { const b = others[k++ % others.length]; out.push({ id: Reel.uid(), mediaId: b.id, from: b.type === 'video' ? Math.min(b.bestT || 0, Math.max(0, b.duration - 1.5)) : 0, to: b.type === 'video' ? Math.min(b.duration, (b.bestT || 0) + 1.5) : 1.5, speed: 1, text: '', time: '', move: 'auto', card: null }); } });
          R.moments = out; touch(); await refresh(true); toast('B-roll added between talking parts.');
        });
        on('#e-rev', async () => { R.moments.reverse(); touch(); await refresh(true); });
        on('#e-shuf', async () => { const [h, ...rest] = R.moments; rest.sort(() => Math.random() - 0.5); R.moments = h ? [h, ...rest] : []; touch(); await refresh(true); });
        on('#e-dup', async () => { const m = R.moments[sel]; if (!m) return; R.moments.splice(sel + 1, 0, Object.assign(clone(m), { id: Reel.uid() })); touch(); await refresh(true); });
        on('#e-shotlist', () => App.copy(Reel.timeline(R).map((s, i) => `${i + 1}. ${fmt(s.start)}-${fmt(s.end)} ${media[s.m.mediaId] ? media[s.m.mediaId].name : '?'}${s.m.time ? ' [' + s.m.time + ']' : ''}${s.m.text ? ' text: "' + s.m.text + '"' : ''}`).join('\n'), 'Shot list copied.'));
        on('#e-dupproj', () => { const c = newProject('reel', p.name + ' copy'); c.data = clone(R); c.thumb = p.thumb; Store.save(); App.current.projectId = c.id; App.route(); toast('Duplicated. You are now editing the copy.'); });
        on('#e-del', async () => { if (!(await confirm(`Delete "${p.name}"? Your clips stay in the library.`, { ok: 'Delete', danger: true }))) return; S().projects = S().projects.filter(x => x !== p); delete S().versions[p.id]; Store.save(); App.current.projectId = null; App.go('projects'); });
      }

      async function makeReel() {
        const items = R.library.map(id => media[id]).filter(x => x && x.type !== 'audio');
        if (!items.length) return toast('Add clips first.');
        let kind = R.kind || 'broll';
        if (kind === 'auto') kind = items.some(x => x.type === 'video' && x.duration >= 20 && x.scores.people) ? 'talking' : items.every(x => x.type === 'photo') ? 'broll' : items.length >= 5 ? 'vlog' : 'broll';
        if (kind === 'talking') { const v = items.filter(x => x.type === 'video').sort((a, b) => b.duration - a.duration)[0]; if (v) return cutPauses(v.id); }
        R.length = +q(root, '#e-len').value; R.bpm = Math.max(60, Math.min(180, +q(root, '#e-bpm').value || 120));
        const topic = (q(root, '#e-topic').value || '').trim(); R.topic = topic;
        const hookMatch = topic.match(/hook:\s*(.+)$/i);
        let hook = R.pendingHook || (hookMatch ? hookMatch[1].trim() : '') || (S().hooks[0] && S().hooks[0].text) || topic.split(',')[0] || '';
        R.moments = Reel.autoCut(items, { kind: kind === 'own' ? 'broll' : kind, length: R.length, bpm: R.bpm, pace: +q(root, '#e-pace').value, hook });
        delete R.pendingHook;
        if (kind === 'own') R.moments.forEach((m, i) => { if (i) m.text = ''; });
        if (AI.enabled && topic) {
          msg('Writing on-screen text...');
          const r = await App.ask(`Reel about: "${topic}". Type: ${kind}. ${R.moments.length} moments, first is the hook (${fmt(R.moments[0].to - R.moments[0].from)}). Write on-screen text: the hook under 8 words, then short texts (max 5 words, can be empty) for the other moments.${kind === 'vlog' ? ' Also a time of day for each (like 7:15 am).' : ''} Return JSON {"texts":[string],"times":[string]}`, () => null);
          if (r.data && Array.isArray(r.data.texts)) r.data.texts.forEach((t, i) => { if (R.moments[i] && typeof t === 'string') R.moments[i].text = t; });
          if (r.data && Array.isArray(r.data.times) && kind === 'vlog') r.data.times.forEach((t, i) => { if (R.moments[i] && typeof t === 'string') R.moments[i].time = t; });
        }
        sel = 0; tab = 'clip'; touch(); await refresh(); msg(`${R.moments.length} moments on a ${R.bpm} BPM grid. Press Play.`);
      }
      async function cutPauses(id) {
        id = typeof id === 'string' ? id : q(root, '#e-tclip') && q(root, '#e-tclip').value;
        const md = media[id]; if (!md || md.type !== 'video') return toast('Pick a video clip.');
        msg('Listening for pauses...');
        try {
          const r = await Reel.speechSegments(md.blob);
          if (!r.segments.length) return msg('No speech found in that clip.');
          const hook = R.pendingHook || (S().hooks[0] && S().hooks[0].text) || '';
          R.moments = r.segments.map(([a, b], i) => ({ id: Reel.uid(), mediaId: id, from: a, to: b, speed: 1, text: i === 0 ? hook : '', time: '', move: i % 3 === 2 ? 'punch' : 'still', card: null, ty: 0.75, textStyle: i === 0 ? undefined : 'caption' }));
          delete R.pendingHook; R.clipVol = 1; sel = 0; tab = 'clip'; touch(); await refresh();
          msg(`Cut ${r.segments.length} spoken parts. ${fmt(r.duration - r.kept)} of pauses removed (${fmt(r.duration)} to ${fmt(r.kept)}). Type captions per moment.`);
        } catch (e) { msg('Could not read the sound of this clip (' + e.message + '). Try an MP4 or WebM file.'); }
      }
      async function recordVoice() {
        if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia || !window.MediaRecorder) return toast('Recording is not available here. Add a voice-over file instead.');
        let stream; try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); } catch { return toast('The microphone is blocked here. Add a voice-over file instead.'); }
        const rec = new MediaRecorder(stream), chunks = []; rec.ondataavailable = e => chunks.push(e.data);
        const b = q(root, '#e-vrec'); b.textContent = 'Stop recording'; player.seek(0); player.loop = false;
        const stop = () => { if (rec.state !== 'inactive') rec.stop(); };
        b.onclick = stop; player.onEnd = stop;
        rec.onstop = async () => {
          stream.getTracks().forEach(t => t.stop()); player.pause(); player.loop = true; player.onEnd = null;
          const f = new File(chunks, 'voice-over.webm', { type: rec.mimeType || 'audio/webm' });
          const md = await Store.addMedia(f); R.library.push(md.id); R.voice = { mediaId: md.id }; touch(); await refresh(true); toast('Voice-over recorded.');
        };
        rec.start(); player.play(); toast('Recording while the reel plays. Talk now.');
      }

      /* ----- save, export, schedule ----- */
      const saveProject = () => { p.thumb = player.thumb(0.4); p.updated = Date.now(); Store.save(); };
      q(root, '#e-proj').onclick = () => { if (!R.moments.length) return toast('Nothing to save yet.'); saveProject(); toast('Saved to My projects.'); };
      q(root, '#e-export').onclick = async () => {
        if (busy) return; if (!R.moments.length) return toast('Make your reel first.');
        busy = true; const b = q(root, '#e-export'); b.disabled = true; saveProject();
        try {
          const blob = await player.record(f => { b.textContent = `Recording ${Math.round(f * 100)}%`; });
          const ext = blob.type.includes('mp4') ? 'mp4' : 'webm';
          await App.saveFile(`${p.name.replace(/[^\w -]+/g, '').trim() || 'reel'}.${ext}`, blob, blob.type);
          msg(`Saved a ${fmt(player.duration)} ${ext.toUpperCase()} video (${(blob.size / 1e6).toFixed(1)} MB).${ext === 'webm' ? ' Instagram takes WebM from a computer; on a phone, CapCut or your gallery can convert it.' : ''}`);
        } catch (e) { msg('Could not save the video: ' + e.message); }
        b.textContent = 'Save video'; b.disabled = false; busy = false; q(root, '#e-play').textContent = 'Play';
      };
      q(root, '#e-sched').onclick = () => { if (!R.moments.length) return toast('Make your reel first.'); saveProject(); App.current.scheduleProject = p.id; App.go('schedule'); };
      q(root, '#e-trial').onclick = () => { if (!R.moments.length) return toast('Make your reel first.'); saveProject(); App.go('versions'); };

      refresh().then(() => { if (App.current.script && !R.moments.length) { tab = 'clips'; R.topic = R.topic || App.current.script.title + ', hook: ' + (App.current.script.hooks[0] || App.current.script.beats[0]); drawPanel(); msg('Script loaded. Add clips and press Make my reel, then put its lines on the moments in the Text tab.'); } });
      return () => player.pause();
    },
  };

  /* ================= Versions ================= */
  function applyVersion(base, v) {
    const r = clone(base);
    r.look = v.look; r.textStyle = v.textStyle; r.textSize = v.textSize || r.textSize;
    if (r.moments[0] && v.hook) r.moments[0].text = v.hook;
    if (v.order === 'swap' && r.moments.length > 2) [r.moments[0].mediaId, r.moments[1].mediaId] = [r.moments[1].mediaId, r.moments[0].mediaId];
    if (v.speed && v.speed !== 1) r.moments.forEach(m => { m.speed = v.speed; });
    if (v.tweaks) Object.assign(r, v.tweaks.reel || {}), (v.tweaks.moments || []).forEach((t, i) => r.moments[i] && Object.assign(r.moments[i], t));
    return r;
  }
  App.applyVersion = applyVersion;
  function makeVersions(base, n) {
    const hooks = [...new Set([base.moments[0] && base.moments[0].text, ...S().hooks.map(h => h.text), ...window.ReelPacks.hookPack(base.topic || S().brain.niche || 'this', 12, 3).flatMap(g => g.lines)].filter(Boolean))];
    const looks = Object.keys(Reel.LOOKS), styles = Object.keys(Reel.TEXT_STYLES);
    const out = [];
    for (let i = 0; i < n; i++) {
      const look = looks[(i + 1) % looks.length], textStyle = styles[(i * 3 + 1) % styles.length];
      out.push({ id: Store.uid(), name: 'Version ' + (i + 1), look, textStyle, textSize: [1, 1.15, 0.9, 1.3][i % 4], hook: hooks[i % hooks.length] || '', order: i % 3 === 2 ? 'swap' : 'same', speed: i % 5 === 4 ? 1.25 : 1, change: '', selected: false, desc: `${Reel.LOOKS[look].name.toLowerCase()}, ${Reel.TEXT_STYLES[textStyle].name.toLowerCase()}${i % 3 === 2 ? ', different opener' : ''}${i % 5 === 4 ? ', faster' : ''}` });
    }
    return out;
  }
  V.versions = {
    title: 'Versions',
    render(root) {
      const reels = S().projects.filter(x => x.type === 'reel' && x.data.moments.length);
      let p = project('reel'); if (!p || !p.data.moments.length) p = reels[0];
      if (!p) { root.innerHTML = `${App.head('Versions', 'the same reel in different looks, for trial reels', 'Make a reel in the Editor first.')}<div class="empty">No reel to make versions of yet. <a href="#create">Make one</a>.</div>`; return; }
      App.current.projectId = p.id;
      const list = S().versions[p.id] = S().versions[p.id] || [];
      let cur = 0, media = {};
      const player = new Reel.Player(document.createElement('canvas')); player.cv.width = Reel.W; player.cv.height = Reel.H;
      root.innerHTML = `${App.head('Versions', 'the same reel in different looks, for trial reels')}
        <p class="lede">Preview each one, tick the versions you want to test, save them, then schedule them. Nothing posts without your approval.</p>
        <div class="card" style="margin:.8rem 0"><h2>Inspo first</h2><p class="tiny">Paste a trial reel you love. It is kept with your reel, so hooks can follow its style when versions are written or scored.</p>
          <div class="row"><input id="v-inspo" value="${esc(p.data.inspo || '')}" placeholder="Paste an Instagram reel link here" style="flex:1"><button class="primary" id="v-inspo-save">Use this inspo</button></div></div>
        <div class="cols-3">${[['1 · Preview', 'Tap a version below. It plays big on the left; ask for a change there.'], ['2 · Select', 'Tap the circle on every version you want to test as a trial reel (max 20 a day).'], ['3 · Save', '"Save selected versions" records them as video files.'], ['4 · Schedule', '"Schedule selected" puts them in your queue: pick times and approve.']].map(s => `<div class="list-item"><b>${s[0]}</b><small>${s[1]}</small></div>`).join('')}</div>
        <div class="row" style="margin:.8rem 0"><label for="v-proj" style="margin:0">Your reel</label><select id="v-proj" style="width:auto">${reels.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><span class="tiny" id="v-meta"></span><span class="spacer"></span>
          <label for="v-n" style="margin:0">How many</label><select id="v-n" style="width:auto">${[3, 6, 10, 20].map(n => `<option ${n === 6 ? 'selected' : ''}>${n}</option>`).join('')}</select><button class="primary" id="v-make">${list.length ? 'Make new versions' : 'Make versions'}</button><button id="v-ai">Write hooks with AI</button></div>
        <div class="editor">
          <div class="stage"><div id="v-cv"></div><div class="timebar"><button class="primary" id="v-play">Play</button><span class="tiny" id="v-time"></span></div></div>
          <div class="card" id="v-detail"></div>
        </div>
        <div class="row" style="margin-top:1rem"><b>Versions</b><span class="tiny" id="v-selc"></span><span class="spacer"></span><button id="v-save">Save selected versions</button><button class="primary" id="v-sched">Schedule selected &rarr;</button></div>
        <div class="vers" id="v-strip"></div><p class="tiny" id="v-msg"></p>`;
      q(root, '#v-cv').appendChild(player.cv);
      const msg = t => { q(root, '#v-msg').textContent = t; };
      const thumbs = {};
      async function load() {
        media = await mediaMap(reelIds(p.data));
        q(root, '#v-meta').textContent = `${p.data.moments.length} moments · ${fmt(Reel.duration(p.data))}. Each version plays your whole reel with its own look.`;
        if (!list.length) { list.push(...makeVersions(p.data, 6)); Store.save(); }
        for (const v of list) { await player.setReel(applyVersion(p.data, v), media); thumbs[v.id] = player.thumb(0.5, 240); }
        show(0);
      }
      async function show(i) {
        cur = Math.max(0, Math.min(i, list.length - 1)); const v = list[cur]; if (!v) return;
        player.pause(); q(root, '#v-play').textContent = 'Play';
        await player.setReel(applyVersion(p.data, v), media); player.seek(0.3);
        q(root, '#v-detail').innerHTML = `<h2>${esc(v.name)}</h2><p class="tiny">${esc(v.desc || '')}${v.score != null ? ` · score <b>${v.score}</b>` : ''}</p>
          <label for="v-hook">Hook</label><input id="v-hook" value="${esc(v.hook || '')}">
          <div class="mini"><div><label for="v-look">Look</label><select id="v-look">${Object.entries(Reel.LOOKS).map(([k, x]) => `<option value="${k}" ${v.look === k ? 'selected' : ''}>${x.name}</option>`).join('')}</select></div>
            <div><label for="v-ts">Text</label><select id="v-ts">${Object.entries(Reel.TEXT_STYLES).map(([k, x]) => `<option value="${k}" ${v.textStyle === k ? 'selected' : ''}>${x.name}</option>`).join('')}</select></div></div>
          <label for="v-change">What should change in this version?</label><textarea id="v-change" placeholder="e.g. zoom in a bit, make it warmer, start half a second later">${esc(v.change || '')}</textarea>
          <div class="row"><button class="primary" id="v-edit">Edit this version</button><button id="v-pick">${v.selected ? 'Selected ✓' : 'Select to schedule'}</button><button class="ghost" id="v-del">Remove</button></div>
          <p class="tiny">The change applies to this version only. To change the words for every version, go to the Editor.</p>`;
        const D = q(root, '#v-detail');
        const upd = async () => { Store.save(); await player.setReel(applyVersion(p.data, v), media); player.seek(0.3); thumbs[v.id] = player.thumb(0.5, 240); strip(); };
        D.querySelector('#v-hook').onchange = e => { v.hook = e.target.value.trim(); upd(); };
        D.querySelector('#v-look').onchange = e => { v.look = e.target.value; upd(); };
        D.querySelector('#v-ts').onchange = e => { v.textStyle = e.target.value; upd(); };
        D.querySelector('#v-edit').onclick = async () => {
          const t = D.querySelector('#v-change').value.trim(); if (!t) return toast('Say what should change.');
          v.change = t; const r = applyVersion(p.data, v); const before = clone(r);
          const res = AI.enabled ? await aiChange(r, t) : { did: applyChangeText(r, t) };
          v.look = r.look; v.textStyle = r.textStyle; v.textSize = r.textSize; if (r.moments[0]) v.hook = r.moments[0].text;
          v.tweaks = { reel: { progress: r.progress }, moments: r.moments.map((m, i) => { const b = before.moments[i] || {}; const o = {}; ['from', 'to', 'speed', 'move', 'text'].forEach(k => { if (m[k] !== b[k] && !(k === 'text' && i === 0)) o[k] = m[k]; }); return o; }) };
          await upd(); show(cur); msg(res.did.length ? 'Changed: ' + res.did.join(', ') : 'Nothing matched. Try: warmer, zoom in, half a second later, bigger title.');
        };
        D.querySelector('#v-pick').onclick = () => toggleSel(v);
        D.querySelector('#v-del').onclick = () => { list.splice(cur, 1); Store.save(); strip(); show(cur); };
        strip();
      }
      function toggleSel(v) {
        const n = list.filter(x => x.selected).length;
        if (!v.selected && n >= 20) return toast('Max 20 a day. Unselect one first.');
        v.selected = !v.selected; Store.save(); strip(); if (list[cur] === v) q(root, '#v-pick').textContent = v.selected ? 'Selected ✓' : 'Select to schedule';
      }
      function strip() {
        q(root, '#v-strip').innerHTML = list.map((v, i) => `<button class="ver ${i === cur ? 'on' : ''} ${v.selected ? 'sel' : ''}" data-v="${i}"><img src="${thumbs[v.id] || ''}" alt=""><div class="b"><span class="tick" data-tick="${i}" role="checkbox" aria-checked="${v.selected}" aria-label="Select ${esc(v.name)}"></span><b>${esc(v.name)}</b><br>${v.score != null ? `score ${v.score}` : esc((v.hook || '').slice(0, 34))}</div></button>`).join('');
        q(root, '#v-selc').textContent = `${list.filter(x => x.selected).length} selected · tap a card to preview it above, tap its circle to select it for trial`;
      }
      q(root, '#v-strip').onclick = e => { const t = e.target.closest('[data-tick]'); if (t) { e.stopPropagation(); return toggleSel(list[+t.dataset.tick]); } const b = e.target.closest('[data-v]'); if (b) show(+b.dataset.v); };
      q(root, '#v-play').onclick = () => { q(root, '#v-play').textContent = player.toggle() ? 'Pause' : 'Play'; };
      player.onTime = t => { q(root, '#v-time').textContent = fmt(t); };
      q(root, '#v-proj').onchange = e => { App.current.projectId = e.target.value; App.route(); };
      q(root, '#v-inspo-save').onclick = () => { p.data.inspo = q(root, '#v-inspo').value.trim(); Store.save(); toast('Inspo kept with this reel.'); };
      q(root, '#v-make').onclick = async () => { if (list.length && !(await confirm('Replace the current versions with new ones?', { ok: 'Make new versions' }))) return; list.splice(0, list.length, ...makeVersions(p.data, +q(root, '#v-n').value)); Store.save(); await load(); msg(`${list.length} versions made.`); };
      q(root, '#v-ai').onclick = async () => {
        msg('Writing hooks...');
        const r = await App.ask(`Write ${list.length} different hooks (under 8 words each) for trial versions of one reel about "${p.data.topic || (p.data.moments[0] && p.data.moments[0].text) || S().brain.niche || 'my day'}". Mix styles: confession, number, POV, question, contrast. ${p.data.inspo ? 'Follow the style of the inspo reel the creator likes.' : ''} Return JSON {"hooks":[string]}`, () => null);
        if (!r.data || !Array.isArray(r.data.hooks)) return msg(AI.enabled ? 'No hooks came back. Try again.' : 'Turn on AI (gear button) to write hooks, or edit each hook yourself.');
        list.forEach((v, i) => { if (r.data.hooks[i]) v.hook = String(r.data.hooks[i]); }); Store.save(); await load(); msg('New hooks on every version. ' + App.who(r));
      };
      q(root, '#v-save').onclick = async () => {
        const chosen = list.filter(v => v.selected); if (!chosen.length) return toast('Select versions first (tap the circles).');
        const files = []; const b = q(root, '#v-save'); b.disabled = true;
        try {
          for (let i = 0; i < chosen.length; i++) {
            await player.setReel(applyVersion(p.data, chosen[i]), media);
            const blob = await player.record(f => { b.textContent = `Recording ${i + 1} of ${chosen.length}: ${Math.round(f * 100)}%`; });
            files.push({ name: `${p.name} - ${chosen[i].name}.${blob.type.includes('mp4') ? 'mp4' : 'webm'}`.replace(/[^\w .-]+/g, ''), data: blob });
          }
          if (files.length === 1) await App.saveFile(files[0].name, files[0].data, files[0].data.type);
          else await App.saveFile(`${p.name.replace(/[^\w -]+/g, '')} versions.zip`, await Reel.zip(files), 'application/zip');
          msg(`Saved ${files.length} version${files.length > 1 ? 's' : ''}.`);
        } catch (e) { msg('Could not save: ' + e.message); }
        b.disabled = false; b.textContent = 'Save selected versions'; show(cur);
      };
      q(root, '#v-sched').onclick = () => {
        const chosen = list.filter(v => v.selected); if (!chosen.length) return toast('Select versions first (tap the circles).');
        const d = new Date(); d.setDate(d.getDate() + 1); let day = App.iso(d), added = 0;
        chosen.forEach((v, i) => {
          while (App.trialCount(day) >= 20) { d.setDate(d.getDate() + 1); day = App.iso(d); }
          App.addPost({ title: `Trial reel: ${v.hook || v.name}`, kind: 'reel', trial: true, status: 'ready', date: day, time: `${String(9 + (i % 12)).padStart(2, '0')}:00`, caption: v.hook || '', projectId: p.id, versionId: v.id }); added++;
        });
        toast(`${added} trial reels added to your queue. Approve each one before it goes out.`); App.go('trial');
      };
      load();
      return () => player.pause();
    },
  };

  /* ================= Trial reels ================= */
  V.trial = {
    title: 'Trial reels',
    render(root) {
      const draw = () => {
        const trials = S().posts.filter(p => p.trial).sort((a, b) => ((a.date || '9') + a.time) < ((b.date || '9') + b.time) ? -1 : 1);
        const days = [...new Set(trials.map(p => p.date || ''))];
        root.innerHTML = `${App.head('Trial reels', 'test versions with people who do not follow you yet', trials.some(p => !p.approved && p.status !== 'posted') ? 'Approve the trial reels you are happy with. Nothing goes out without your yes.' : 'Make versions of a reel, then schedule the best ones here.')}
          <p class="lede">Instagram shows trial reels to non-followers first. Test hooks and looks on them, then move only the winner to your feed. Max 20 a day.</p>
          <div class="row" style="margin:.6rem 0"><a class="btn primary" href="#versions">Make versions</a><a class="btn" href="#results">Score them</a></div>
          ${days.map(d => { const ps = trials.filter(p => (p.date || '') === d); const n = ps.filter(p => p.status !== 'idea').length; return `<div class="card" style="margin-top:.8rem"><div class="row"><h2 style="margin:0">${d ? App.fmtDay(d) : 'No day yet'}</h2><span class="badge ${n > 20 ? 'trial' : ''}">${n} / 20</span></div>
            ${ps.map(p => `<div class="list-item"><div class="row"><b style="flex:1">${esc(p.title)}</b><span class="badge">${p.status}</span>${p.approved ? '<span class="badge good">approved</span>' : ''}</div>
              <div class="mini"><div><label>Day</label><input type="date" data-date="${p.id}" value="${p.date}"></div><div><label>Time</label><input type="time" data-time="${p.id}" value="${p.time}"></div>
                <div><label>Move to my feed</label><select data-feed="${p.id}"><option value="ask" ${p.feed !== 'auto' ? 'selected' : ''}>Only when I say so</option><option value="auto" ${p.feed === 'auto' ? 'selected' : ''}>If it beats my average</option></select></div></div>
              <div class="row" style="margin-top:.4rem"><label><input type="checkbox" data-ok="${p.id}" ${p.approved ? 'checked' : ''}> I approve this trial reel</label><span class="spacer"></span>${p.projectId ? `<button class="ghost" data-open="${p.projectId}">Open reel</button>` : ''}<button class="ghost" data-posted="${p.id}">Mark posted</button><button class="ghost" data-del="${p.id}">Remove</button></div></div>`).join('')}</div>`; }).join('') || '<div class="empty">No trial reels yet. Make versions of a reel and press Schedule selected.</div>'}`;
      };
      root.addEventListener('change', e => {
        const t = e.target, id = t.dataset.date || t.dataset.time || t.dataset.feed || t.dataset.ok, p = S().posts.find(x => x.id === id); if (!p) return;
        if (t.dataset.date) { if (App.trialCount(t.value, p.id) >= 20) { toast('That day already has 20 trial reels.'); t.value = p.date; return; } p.date = t.value; }
        if (t.dataset.time) p.time = t.value;
        if (t.dataset.feed) p.feed = t.value;
        if (t.dataset.ok) { p.approved = t.checked; p.approvedSig = t.checked ? App.sig(p) : ''; if (t.checked && p.status === 'ready') p.status = 'scheduled'; }
        else if (p.approved && App.sig(p) !== p.approvedSig) { p.approved = false; p.approvedSig = ''; toast('Changed after your yes, so it needs your approval again.'); }
        Store.save(); draw();
      });
      root.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.open) { App.current.projectId = b.dataset.open; App.go('editor'); }
        if (b.dataset.posted) { const p = S().posts.find(x => x.id === b.dataset.posted); if (!p.approved) return toast('Approve it first.'); p.status = 'posted'; Store.save(); draw(); }
        if (b.dataset.del) { S().posts = S().posts.filter(x => x.id !== b.dataset.del); Store.save(); draw(); }
      });
      draw();
    },
  };

  /* ================= Footage sorter ================= */
  const BINS = [['talking', 'Talking head', 'you talking to camera, 20s or longer'], ['broll', 'B-roll', 'short clips and silent moments'], ['remakes', 'Remakes', 'trial versions and remakes'], ['screens', 'Screenshots', 'screen recordings and captures'], ['photos', 'Photos', 'pictures for carousels and covers'], ['check', 'To check', 'not sure yet, you decide']];
  function autoBin(m) {
    const n = (m.name || '').toLowerCase();
    if (/(remake|v\d\b|_v\d|version|trial|final|copy|\(\d\))/.test(n)) return 'remakes';
    if (/(screen|capture|rpreplay|screenshot|recording)/.test(n)) return 'screens';
    if (m.type === 'photo') return (/\.png$/.test(n) && m.aspect && m.aspect < 0.6) ? 'screens' : 'photos';
    if (m.type === 'video') { if (m.duration >= 20) return m.scores && m.scores.people ? 'talking' : 'check'; return 'broll'; }
    return 'check';
  }
  V.footage = {
    title: 'Sort my clips',
    render(root) {
      let filter = 'all', items = [], picked = null;
      const bin = m => S().sorter[m.id] || autoBin(m);
      const draw = () => {
        const counts = Object.fromEntries(BINS.map(b => [b[0], items.filter(m => bin(m) === b[0]).length]));
        root.innerHTML = `${App.head('Footage sorter', 'every clip in its place, with a preview', items.length ? 'Drag a tile onto another card to move it, then send a bin to the Editor.' : 'Drop clips or a folder in the box below. Sorted footage makes every edit twice as fast.')}
          <div class="card"><h2>Add your clips and photos</h2><p class="tiny">Choose files or a folder. Everything is sorted below. Files stay on this device.</p>
            <label class="drop" id="f-drop" style="margin-bottom:.6rem">Drop clips or photos here</label>
            <div class="cols-3"><button class="primary" id="f-files">Choose files</button><button id="f-folder">Choose a folder</button><button id="f-photos">Add photos</button></div>
            <p class="tiny" id="f-msg">${items.length ? `${items.length} files sorted.` : 'Nothing chosen yet.'}</p></div>
          ${items.length ? `<div class="chips" style="margin:1rem 0"><button class="chip ${filter === 'all' ? 'on' : ''}" data-f="all">All ${items.length}</button>${BINS.map(b => `<button class="chip ${filter === b[0] ? 'on' : ''}" data-f="${b[0]}">${b[1]} ${counts[b[0]]}</button>`).join('')}</div>
            <p><b>${items.length} clips and photos</b> · ${Math.round((items.length - counts.check) / items.length * 100)}% sorted into a place · drag a tile onto another card to move it${picked ? ` · <b>tap a card title to move "${esc(items.find(m => m.id === picked).name)}"</b>` : ''}</p>
            <div class="bins">${BINS.filter(b => filter === 'all' || filter === b[0]).map(b => `<div class="bin" data-bin="${b[0]}"><div class="row"><button class="ghost" data-move="${b[0]}" style="padding:.2em .4em;font-weight:700">${b[1]}</button><span class="spacer"></span><span class="tiny">${counts[b[0]]}</span></div><p class="tiny" style="margin:0 0 .4rem">${b[2]}</p>
              <div class="mgrid">${items.filter(m => bin(m) === b[0]).map(m => `<button class="mtile ${picked === m.id ? 'sel' : ''}" draggable="true" data-m="${m.id}" title="${esc(m.name)}"><img src="${m.thumb}" alt="" draggable="false"><span class="dur">${m.type === 'video' ? Math.round(m.duration) + 's' : 'photo'}</span><span class="cap">${esc(m.name.slice(0, 14))}</span></button>`).join('') || '<span class="tiny">Nothing here yet. Drag a tile here.</span>'}</div>
              ${counts[b[0]] ? `<div class="row" style="margin-top:.5rem"><button data-edit="${b[0]}">${b[0] === 'photos' ? 'Make a carousel' : 'Edit these'}</button></div>` : ''}</div>`).join('')}</div>
            <div class="row" style="margin-top:1rem"><button id="f-copy">Copy into folders on this computer</button><button id="f-csv">Download the sort list</button><button class="danger" id="f-clear">Forget all files</button></div>` : ''}`;
        bind();
      };
      const add = async files => { const recs = await App.addFiles(files, q(root, '#f-msg'), 200); recs.forEach(r => lib().push(r.id)); Store.save(); items.push(...recs); draw(); };
      function bind() {
        q(root, '#f-files').onclick = async () => add(await App.pickFiles({ accept: 'image/*,video/*' }));
        q(root, '#f-folder').onclick = async () => add(await App.pickFiles({ folder: true }));
        q(root, '#f-photos').onclick = async () => add(await App.pickFiles({ accept: 'image/*' }));
        App.dropZone(q(root, '#f-drop'), add);
        root.querySelectorAll('.bin').forEach(el => {
          el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('over'); });
          el.addEventListener('dragleave', () => el.classList.remove('over'));
          el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('over'); const id = e.dataTransfer.getData('text/plain'); if (id) { S().sorter[id] = el.dataset.bin; Store.save(); draw(); } });
        });
        root.querySelectorAll('[draggable=true]').forEach(t => t.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', t.dataset.m)));
        const c = q(root, '#f-copy'); if (c) c.onclick = copyToFolders;
        const v = q(root, '#f-csv'); if (v) v.onclick = () => App.saveFile('footage-sorted.csv', 'file,folder,type,seconds\n' + items.map(m => [m.path || m.name, BINS.find(b => b[0] === bin(m))[1], m.type, m.type === 'video' ? m.duration.toFixed(1) : ''].map(x => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv');
        const k = q(root, '#f-clear'); if (k) k.onclick = async () => { if (!(await confirm('Forget every file in the sorter? Projects that use them lose those clips.', { ok: 'Forget', danger: true }))) return; for (const m of items) await Store.delFile(m.id); S().library = []; S().sorter = {}; Store.save(); items = []; draw(); };
      }
      async function copyToFolders() {
        if (!window.showDirectoryPicker) return toast('This browser cannot write folders. Use Chrome or Edge on a computer, or download the sort list.');
        let dir; try { dir = await window.showDirectoryPicker({ mode: 'readwrite' }); } catch { return; }
        let n = 0; q(root, '#f-msg').textContent = 'Copying...';
        for (const b of BINS) {
          const files = items.filter(m => bin(m) === b[0]); if (!files.length) continue;
          const sub = await dir.getDirectoryHandle(b[1], { create: true });
          for (const m of files) { const f = await Store.loadMedia(m.id); if (!f || !f.blob) continue; const h = await sub.getFileHandle(m.name, { create: true }); const w = await h.createWritable(); await w.write(f.blob); await w.close(); n++; }
        }
        q(root, '#f-msg').textContent = `Copied ${n} files into ${BINS.length} folders.`;
      }
      root.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.f) { filter = b.dataset.f; draw(); }
        if (b.dataset.m) { picked = picked === b.dataset.m ? null : b.dataset.m; draw(); }
        if (b.dataset.move && picked) { S().sorter[picked] = b.dataset.move; picked = null; Store.save(); draw(); }
        if (b.dataset.edit) {
          const ids = items.filter(m => bin(m) === b.dataset.edit).map(m => m.id).slice(0, 20);
          if (b.dataset.edit === 'photos') { const c = newProject('carousel'); c.data.slides = ids.slice(0, 10).map(id => newSlide(id)); c.data.library = ids; Store.save(); App.current.carouselId = c.id; return App.go('carousel'); }
          const p = newProject('reel'); p.data.library = ids; p.data.kind = b.dataset.edit === 'talking' ? 'talking' : 'broll'; Store.save(); App.current.projectId = p.id; App.go('editor');
        }
      });
      (async () => { items = await Store.loadAll(lib()); items = items.filter(m => m.type !== 'audio'); draw(); })();
      draw();
    },
  };

  /* ================= Carousel builder ================= */
  const CLOOKS = {
    cream: { name: 'Cream bold lowercase', font: '800 {s}px "Segoe UI", system-ui', color: '#fff4dc', lower: true, y: 0.22, shadow: true },
    story: { name: 'Experience / story (split)', font: '700 {s}px "Segoe UI", system-ui', color: '#1d1d1d', band: '#fffaf2', bandAt: 'bottom', y: 0.84 },
    split: { name: 'Split story', font: '700 {s}px Georgia, serif', color: '#fff', band: 'rgba(0,0,0,.45)', bandAt: 'top', y: 0.14 },
    journey: { name: 'Creator journey', font: '900 {s}px Impact, "Arial Black", sans-serif', color: '#fff', upper: true, y: 0.5, shadow: true },
    daylight: { name: 'Day in my life, light', font: '600 {s}px "Segoe UI", system-ui', color: '#2b2b2b', box: 'rgba(255,255,255,.88)', y: 0.86 },
    dump: { name: 'Randoms dump', font: '700 {s}px "Segoe UI", system-ui', color: '#fff', y: 0.9, small: true, shadow: true },
    hours: { name: 'Day in my life, hours', font: '800 {s}px "Segoe UI", system-ui', color: '#111', box: '#ffd84d', y: 0.12 },
    simple: { name: 'Simple photo slides', font: '600 {s}px "Segoe UI", system-ui', color: '#fff', y: 0.88, small: true, shadow: true },
  };
  const RATIOS = { '4:5': [1080, 1350], '3:4': [1080, 1440], '1:1': [1080, 1080] };
  function newCarousel() { return { ratio: '4:5', look: 'cream', slides: [], library: [], inspo: '', refs: [] }; }
  function newSlide(mediaId, text = '') { return { id: Store.uid(), mediaId, text, x: 0.5, y: null, size: 1, zoom: 1, ox: 0, oy: 0, dim: 0.15, color: '', align: 'center' }; }
  function drawSlide(g, C, s, els, w, h) {
    const L = CLOOKS[C.look] || CLOOKS.cream;
    g.fillStyle = '#e9e1d6'; g.fillRect(0, 0, w, h);
    const el = s && els[s.mediaId];
    if (el) {
      const iw = el.naturalWidth || el.videoWidth, ih = el.naturalHeight || el.videoHeight; const sc = Math.max(w / iw, h / ih) * (s.zoom || 1);
      const dw = iw * sc, dh = ih * sc; g.drawImage(el, (w - dw) / 2 + (s.ox || 0) * (dw - w) / 2, (h - dh) / 2 + (s.oy || 0) * (dh - h) / 2, dw, dh);
    }
    if (s && s.dim) { g.fillStyle = `rgba(0,0,0,${s.dim})`; g.fillRect(0, 0, w, h); }
    if (!s || !s.text) return null;
    if (L.band) { g.fillStyle = L.band; if (L.bandAt === 'bottom') g.fillRect(0, h * 0.72, w, h * 0.28); else g.fillRect(0, 0, w, h * 0.28); }
    let t = s.text; if (L.lower) t = t.toLowerCase(); if (L.upper) t = t.toUpperCase();
    const px = Math.round(w / (L.small ? 20 : 12) * (s.size || 1));
    g.save(); g.font = L.font.replace('{s}', px); g.textBaseline = 'middle'; g.textAlign = s.align || 'center';
    const lines = Reel.wrapLines(g, t, w * 0.84), lh = px * 1.16, y0 = (s.y ?? L.y) * h - (lines.length - 1) * lh / 2;
    const x = s.align === 'left' ? w * 0.08 : s.align === 'right' ? w * 0.92 : (s.x ?? 0.5) * w;
    const bw = Math.max(...lines.map(l => g.measureText(l).width));
    const bx = s.align === 'left' ? x : s.align === 'right' ? x - bw : x - bw / 2;
    if (L.box) { g.fillStyle = L.box; Reel.roundRect(g, bx - px * 0.4, y0 - lh / 2 - px * 0.2, bw + px * 0.8, lines.length * lh + px * 0.4, px * 0.3); g.fill(); }
    if (L.shadow) { g.shadowColor = 'rgba(0,0,0,.55)'; g.shadowBlur = px * 0.35; }
    g.fillStyle = s.color || L.color; lines.forEach((l, i) => g.fillText(l, x, y0 + i * lh));
    g.restore();
    return { x: bx - 20, y: y0 - lh, w: bw + 40, h: lines.length * lh + lh };
  }
  V.carousel = {
    title: 'Carousel',
    render(root) {
      const p = projectOrLatest('carousel');
      const C = p.data; C.library = C.library || []; C.refs = C.refs || [];
      let cur = 0, tab = 'create', els = {}, media = {};
      const touch = () => { p.updated = Date.now(); Store.save(); };
      root.innerHTML = `<div class="row headrow"><div><h1 class="title">Carousel</h1><p class="lede">Make slides from your photos or from a reel script. Add text, drag it where you want it, then save the slides.</p></div><div><label for="c-name">Project name</label><input id="c-name" value="${esc(p.name)}"></div></div>
        <div class="car">
          <div>
            <canvas id="c-cv"></canvas>
            <div class="row" style="justify-content:center;margin:.5rem 0"><button class="ghost icon" id="c-prev" aria-label="Previous slide">&larr;</button><span class="tiny" id="c-pos"></span><button class="ghost icon" id="c-next" aria-label="Next slide">&rarr;</button>
              <span class="seg row" id="c-ratio">${Object.keys(RATIOS).map(r => `<button data-r="${r}" class="${C.ratio === r ? 'on' : ''}">${r}</button>`).join('')}</span></div>
            <p class="tiny">Tap a photo below to put it on this slide. Drag the text to move it; drag the photo to move it inside the slide.</p>
            <div class="thumbs" id="c-photos"></div>
            <div class="row"><button id="c-addph">+ Add photos</button><button id="c-addsl">+ Slide</button>${C.library.length ? '' : '<button class="ghost" id="c-sample">No photos handy? Use samples</button>'}</div>
          </div>
          <div>
            <div class="row" style="margin-bottom:.6rem"><button id="c-fromscript">From a reel script</button><a class="btn" href="#create">Choose another type</a></div>
            <div class="tabs2" id="c-tabs"><button data-t="create">Create</button><button data-t="edit">Edit</button><button data-t="save">Save</button></div>
            <div class="card" id="c-panel"></div>
          </div>
        </div>`;
      const cv = q(root, '#c-cv'), g = cv.getContext('2d');
      q(root, '#c-name').onchange = e => { p.name = e.target.value.trim() || p.name; touch(); };
      async function load() {
        media = await mediaMap([...new Set([...C.library, ...C.slides.map(s => s.mediaId), ...C.refs].filter(Boolean))]);
        for (const id of Object.keys(media)) if (!els[id] && media[id].type === 'photo') { const im = new Image(); im.src = media[id].url; await new Promise(r => { im.onload = r; im.onerror = r; }); els[id] = im; }
        for (const id of Object.keys(media)) if (!els[id] && media[id].type === 'video') { const im = new Image(); im.src = media[id].thumb; await new Promise(r => { im.onload = r; im.onerror = r; }); els[id] = im; }
        render(); photos(); panel();
      }
      let hit = null;
      function render() {
        const [w, h] = RATIOS[C.ratio]; cv.width = w / 2; cv.height = h / 2;
        g.setTransform(0.5, 0, 0, 0.5, 0, 0);
        const s = C.slides[cur];
        hit = drawSlide(g, C, s, els, w, h);
        if (!s) { g.setTransform(1, 0, 0, 1, 0, 0); g.fillStyle = '#7a6a60'; g.font = '600 20px system-ui'; g.textAlign = 'center'; g.fillText('Add photos to start', cv.width / 2, cv.height / 2); }
        q(root, '#c-pos').textContent = C.slides.length ? `Your slide ${cur + 1} of ${C.slides.length}` : 'No slides yet';
      }
      function photos() {
        const ph = C.library.map(id => media[id]).filter(m => m && m.type !== 'audio');
        q(root, '#c-photos').innerHTML = ph.map(m => `<button data-ph="${m.id}" class="${C.slides[cur] && C.slides[cur].mediaId === m.id ? 'on' : ''}"><img src="${m.thumb}" alt=""></button>`).join('') || '<span class="tiny">No photos yet.</span>';
      }
      q(root, '#c-photos').onclick = e => { const b = e.target.closest('[data-ph]'); if (!b) return; if (!C.slides[cur]) { C.slides.push(newSlide(b.dataset.ph)); cur = C.slides.length - 1; } else C.slides[cur].mediaId = b.dataset.ph; touch(); render(); photos(); panel(); };
      q(root, '#c-prev').onclick = () => { if (cur > 0) { cur--; render(); photos(); panel(); } };
      q(root, '#c-next').onclick = () => { if (cur < C.slides.length - 1) { cur++; render(); photos(); panel(); } };
      root.addEventListener('keydown', e => { if (e.target.closest('input,textarea,select')) return; if (e.key === 'ArrowLeft') q(root, '#c-prev').click(); if (e.key === 'ArrowRight') q(root, '#c-next').click(); });
      q(root, '#c-ratio').onclick = e => { const b = e.target.closest('[data-r]'); if (!b) return; C.ratio = b.dataset.r; [...e.currentTarget.children].forEach(x => x.classList.toggle('on', x === b)); touch(); render(); };
      const addPhotos = async () => { const recs = await App.addFiles(await App.pickFiles({ accept: 'image/*' }), null, 20); recs.forEach(r => { C.library.push(r.id); lib().push(r.id); if (C.slides.length < 20) C.slides.push(newSlide(r.id)); }); touch(); await load(); };
      q(root, '#c-addph').onclick = addPhotos;
      const sampleBtn = q(root, '#c-sample');
      if (sampleBtn) sampleBtn.onclick = async () => {
        sampleBtn.disabled = true; sampleBtn.textContent = 'Drawing sample photos...';
        const recs = await App.addFiles(await Reel.samplePhotos(), null, 10);
        recs.forEach(r => { C.library.push(r.id); lib().push(r.id); if (C.slides.length < 20) C.slides.push(newSlide(r.id)); });
        sampleBtn.remove(); touch(); await load();
      };
      q(root, '#c-addsl').onclick = () => { if (C.slides.length >= 20) return toast('Instagram allows 20 slides.'); C.slides.splice(cur + 1, 0, newSlide(C.slides[cur] ? C.slides[cur].mediaId : C.library[0] || null)); cur++; touch(); render(); photos(); panel(); };
      // drag text or photo
      let drag = null;
      cv.addEventListener('pointerdown', e => {
        const s = C.slides[cur]; if (!s) return; const r = cv.getBoundingClientRect(); const [w, h] = RATIOS[C.ratio];
        const x = (e.clientX - r.left) / r.width * w, y = (e.clientY - r.top) / r.height * h;
        drag = hit && x >= hit.x && x <= hit.x + hit.w && y >= hit.y && y <= hit.y + hit.h ? { kind: 'text', sx: x, sy: y, ox: s.x ?? 0.5, oy: s.y ?? (CLOOKS[C.look] || CLOOKS.cream).y } : { kind: 'photo', sx: x, sy: y, ox: s.ox || 0, oy: s.oy || 0 };
        cv.setPointerCapture(e.pointerId);
      });
      cv.addEventListener('pointermove', e => {
        if (!drag) return; const s = C.slides[cur]; const r = cv.getBoundingClientRect(); const [w, h] = RATIOS[C.ratio];
        const dx = ((e.clientX - r.left) / r.width * w - drag.sx), dy = ((e.clientY - r.top) / r.height * h - drag.sy);
        if (drag.kind === 'text') { s.x = Math.max(0.1, Math.min(0.9, drag.ox + dx / w)); s.y = Math.max(0.06, Math.min(0.94, drag.oy + dy / h)); s.align = 'center'; }
        else { s.ox = Math.max(-1, Math.min(1, drag.ox - dx / w * 2)); s.oy = Math.max(-1, Math.min(1, drag.oy - dy / h * 2)); }
        render();
      });
      cv.addEventListener('pointerup', () => { if (drag) { drag = null; touch(); } });
      q(root, '#c-tabs').onclick = e => { const b = e.target.closest('[data-t]'); if (!b) return; tab = b.dataset.t; panel(); };
      q(root, '#c-fromscript').onclick = () => { tab = 'create'; panel(); const s = q(root, '#c-script'); if (s) s.focus(); };

      function lookPreview(key) {
        const c = document.createElement('canvas'); c.width = 120; c.height = 150; const x = c.getContext('2d'); x.setTransform(120 / 1080, 0, 0, 150 / 1350, 0, 0);
        drawSlide(x, Object.assign({}, C, { look: key }), Object.assign({}, C.slides[cur] || newSlide(null), { text: (C.slides[cur] && C.slides[cur].text) || 'your title in a few lines' }), els, 1080, 1350);
        return c.toDataURL('image/jpeg', 0.7);
      }
      function panel() {
        [...q(root, '#c-tabs').children].forEach(b => b.classList.toggle('on', b.dataset.t === tab));
        const P = q(root, '#c-panel'), s = C.slides[cur];
        if (tab === 'create') P.innerHTML = `<h2>Inspo first</h2><p class="tiny">Paste an inspo carousel link or add screenshots, then press Copy this look. Inspo slides are reference only, never your slides.</p>
          <div class="row"><input id="c-inspo" value="${esc(C.inspo || '')}" placeholder="Paste an Instagram carousel link" style="flex:1"><button id="c-refs">Add screenshots</button></div>
          <div class="thumbs">${C.refs.map(id => media[id] ? `<button disabled><img src="${media[id].thumb}" alt=""></button>` : '').join('')}</div>
          <button class="primary" id="c-copylook" style="margin:.4rem 0 1rem">Copy this carousel's look</button>
          <div class="row"><input id="c-topic" placeholder="e.g. things I learned as a creator" style="flex:1"><button class="primary" id="c-write">Write my text</button></div>
          <div class="row" style="margin-top:.5rem"><select id="c-script" style="flex:1"><option value="">From a saved reel script...</option>${S().scripts.map(x => `<option value="${x.id}" ${App.current.script && App.current.script.id === x.id ? 'selected' : ''}>${esc(x.title)}</option>`).join('')}</select><button id="c-usescript">Use script</button></div>
          <p class="tiny" id="c-msg"></p>
          <h3 style="margin-top:1rem">Pick a look</h3><div class="look-grid">${Object.entries(CLOOKS).map(([k, L]) => `<button data-cl="${k}" class="${C.look === k ? 'on' : ''}"><img src="${lookPreview(k)}" alt=""><span class="tiny">${L.name}</span><span class="tiny">Use this look</span></button>`).join('')}</div>`;
        if (tab === 'edit') P.innerHTML = s ? `<h2>Slide ${cur + 1}</h2>
          <label for="c-text">Text</label><textarea id="c-text">${esc(s.text)}</textarea>
          <div class="mini"><div><label for="c-size">Text size</label><input type="range" id="c-size" min="0.5" max="2" step="0.05" value="${s.size || 1}"></div>
            <div><label for="c-align">Align</label><select id="c-align">${['left', 'center', 'right'].map(a => `<option ${s.align === a ? 'selected' : ''}>${a}</option>`).join('')}</select></div>
            <div><label for="c-color">Text colour</label><input type="color" id="c-color" value="${s.color || '#ffffff'}"></div>
            <div><label for="c-dim">Darken photo</label><input type="range" id="c-dim" min="0" max="0.7" step="0.05" value="${s.dim || 0}"></div>
            <div><label for="c-zoom">Zoom photo</label><input type="range" id="c-zoom" min="1" max="2.5" step="0.05" value="${s.zoom || 1}"></div></div>
          <div class="row" style="margin-top:.6rem"><button id="c-left">Move left</button><button id="c-right">Move right</button><button id="c-dupsl">Duplicate</button><button class="danger" id="c-delsl">Delete slide</button><button class="ghost" id="c-resetc">Reset colour</button></div>
          <h3 style="margin-top:1rem">All slides</h3>${C.slides.map((x, i) => `<label>Slide ${i + 1}</label><input data-st="${i}" value="${esc(x.text)}">`).join('')}` : '<div class="empty">Add photos first.</div>';
        if (tab === 'save') P.innerHTML = `<h2>Save</h2><p class="tiny">PNG slides at ${RATIOS[C.ratio].join(' x ')}, the size Instagram uses for ${C.ratio}.</p>
          <div class="row"><button class="primary" id="c-zip">Save all slides (.zip)</button><button id="c-one">Save this slide (PNG)</button><button id="c-saveproj">Save to My projects</button></div>
          <h3 style="margin-top:1rem">Caption</h3><textarea id="c-cap" placeholder="Your caption">${esc(C.caption || '')}</textarea>
          <div class="row"><button id="c-capw">Write caption</button><button id="c-capc">Copy caption</button><button id="c-plan">Put on calendar</button></div>`;
        bindPanel();
      }
      function bindPanel() {
        const P = q(root, '#c-panel'), on = (sel, fn, ev = 'click') => { const el = P.querySelector(sel); if (el) el.addEventListener(ev, fn); };
        const s = C.slides[cur];
        P.onclick = e => { const b = e.target.closest('[data-cl]'); if (b) { C.look = b.dataset.cl; C.slides.forEach(x => { x.y = null; x.color = ''; }); touch(); render(); panel(); } };
        P.oninput = e => { const i = e.target.dataset.st; if (i != null) { C.slides[+i].text = e.target.value; touch(); if (+i === cur) render(); } };
        on('#c-inspo', e => { C.inspo = e.target.value.trim(); touch(); }, 'change');
        on('#c-refs', async () => { const recs = await App.addFiles(await App.pickFiles({ accept: 'image/*' }), null, 10); C.refs.push(...recs.map(r => r.id)); touch(); await load(); });
        on('#c-copylook', async () => {
          const refs = C.refs.map(id => media[id]).filter(Boolean); if (!refs.length) return toast('Add screenshots of the carousel you like first.');
          const m = q(root, '#c-msg'); m.textContent = 'Reading the look...';
          const fb = () => { const r = refs[0], sc = r.scores || {}; return { look: sc.exposure > 75 && sc.color < 40 ? 'daylight' : sc.color < 25 ? 'split' : sc.contrast > 65 ? 'journey' : 'cream' }; };
          const res = await App.ask(`The images are screenshots of a carousel I like. Pick the closest look from: ${Object.entries(CLOOKS).map(([k, L]) => `${k} (${L.name})`).join(', ')}. Also say where the text sits (0 top to 1 bottom) and a hex text colour. Return JSON {"look":string,"y":number,"color":string}`, fb, { images: refs.slice(0, 3).map(r => ({ mediaType: 'image/jpeg', data: r.thumb.split(',')[1] })) });
          const d = res.data && CLOOKS[res.data.look] ? res.data : fb();
          C.look = d.look; C.slides.forEach(x => { x.y = typeof d.y === 'number' ? Math.max(0.06, Math.min(0.94, d.y)) : null; x.color = /^#[0-9a-f]{6}$/i.test(d.color || '') ? d.color : ''; });
          touch(); render(); panel(); q(root, '#c-msg').textContent = `Copied the look: ${CLOOKS[C.look].name}. ${App.who(res)}`;
        });
        on('#c-write', async () => {
          const topic = q(root, '#c-topic').value.trim(); if (!topic) return toast('Type what the carousel is about.');
          const m = q(root, '#c-msg'); m.textContent = 'Writing...'; const n = Math.max(5, Math.min(10, C.slides.length || 7));
          const cta = S().brain.cta;
          const fb = () => ({ slides: [topic.charAt(0).toUpperCase() + topic.slice(1), ...['Start before you feel ready.', 'Batch it. Never do it daily.', 'Steal the skeleton, not the words.', 'Post less. Test more versions.', 'Your first second is the whole video.', 'Numbers beat feelings. Check them weekly.', 'Rest is part of the system.', 'Done beats perfect.'].slice(0, n - 2), cta ? `Comment ${cta} and I will send you my template.` : 'Save this for later.'] });
          const r = await App.ask(`Write a ${n}-slide Instagram carousel about "${topic}". Slide 1 is the title (under 8 words). Middle slides: one idea each, under 14 words. Last slide: a call to action${cta ? ` with the comment word ${cta}` : ''}. Return JSON {"slides":[string]}`, fb);
          const texts = (r.data && Array.isArray(r.data.slides) ? r.data.slides : fb().slides).map(String).slice(0, 20);
          while (C.slides.length < texts.length) C.slides.push(newSlide(C.library[C.slides.length % Math.max(1, C.library.length)] || null));
          texts.forEach((t, i) => { C.slides[i].text = t; });
          cur = 0; touch(); render(); photos(); m.textContent = `${texts.length} slides written. ${App.who(r)}`;
        });
        on('#c-usescript', () => {
          const sc = S().scripts.find(x => x.id === q(root, '#c-script').value); if (!sc) return toast('Pick a saved script.');
          const texts = [sc.hooks[0] || sc.title, ...sc.beats];
          while (C.slides.length < texts.length) C.slides.push(newSlide(C.library[C.slides.length % Math.max(1, C.library.length)] || null));
          texts.forEach((t, i) => { C.slides[i].text = t; }); cur = 0; touch(); render(); photos(); toast('Script lines are on your slides.');
        });
        if (!s) return;
        on('#c-text', e => { s.text = e.target.value; touch(); render(); }, 'input');
        on('#c-size', e => { s.size = +e.target.value; touch(); render(); }, 'input');
        on('#c-align', e => { s.align = e.target.value; touch(); render(); }, 'change');
        on('#c-color', e => { s.color = e.target.value; touch(); render(); }, 'input');
        on('#c-resetc', () => { s.color = ''; touch(); render(); panel(); });
        on('#c-dim', e => { s.dim = +e.target.value; touch(); render(); }, 'input');
        on('#c-zoom', e => { s.zoom = +e.target.value; touch(); render(); }, 'input');
        on('#c-left', () => { if (cur === 0) return; [C.slides[cur - 1], C.slides[cur]] = [C.slides[cur], C.slides[cur - 1]]; cur--; touch(); render(); panel(); });
        on('#c-right', () => { if (cur >= C.slides.length - 1) return; [C.slides[cur + 1], C.slides[cur]] = [C.slides[cur], C.slides[cur + 1]]; cur++; touch(); render(); panel(); });
        on('#c-dupsl', () => { C.slides.splice(cur + 1, 0, Object.assign(clone(s), { id: Store.uid() })); cur++; touch(); render(); panel(); });
        on('#c-delsl', () => { C.slides.splice(cur, 1); cur = Math.max(0, cur - 1); touch(); render(); photos(); panel(); });
        const exportSlide = async i => { const [w, h] = RATIOS[C.ratio]; const c = document.createElement('canvas'); c.width = w; c.height = h; drawSlide(c.getContext('2d'), C, C.slides[i], els, w, h); return new Promise(r => c.toBlob(r, 'image/png')); };
        const saveThumb = async () => { const [w, h] = RATIOS[C.ratio]; const c = document.createElement('canvas'); c.width = 320; c.height = Math.round(320 * h / w); const x = c.getContext('2d'); x.setTransform(320 / w, 0, 0, 320 / w, 0, 0); drawSlide(x, C, C.slides[0], els, w, h); p.thumb = c.toDataURL('image/jpeg', 0.75); touch(); };
        on('#c-zip', async () => { if (!C.slides.length) return toast('Add a slide first.'); const files = []; for (let i = 0; i < C.slides.length; i++) files.push({ name: `${String(i + 1).padStart(2, '0')}.png`, data: await exportSlide(i) }); await saveThumb(); await App.saveFile(`${p.name.replace(/[^\w -]+/g, '')}.zip`, await Reel.zip(files), 'application/zip'); });
        on('#c-one', async () => App.saveFile(`${p.name.replace(/[^\w -]+/g, '')} ${cur + 1}.png`, await exportSlide(cur), 'image/png'));
        on('#c-saveproj', async () => { await saveThumb(); toast('Saved to My projects.'); });
        on('#c-cap', e => { C.caption = e.target.value; touch(); }, 'input');
        on('#c-capw', async () => {
          const fb = () => `${C.slides[0] ? C.slides[0].text : ''}\n\nWhich one hit home? Tell me below.${S().brain.cta ? `\nComment ${S().brain.cta} for the template.` : ''}`;
          const r = await App.ask(`Write an Instagram caption (under 300 characters, one question, comment word ${S().brain.cta || 'none'}) for a carousel with these slides: ${C.slides.map(x => x.text).filter(Boolean).join(' | ')}. Return JSON {"caption":string}`, () => ({ caption: fb() }));
          C.caption = String((r.data && r.data.caption) || fb()); touch(); panel();
        });
        on('#c-capc', () => App.copy(C.caption || ''));
        on('#c-plan', async () => {
          if (!C.slides.length) return toast('Add a slide first.');
          await saveThumb(); const title = 'Carousel: ' + (C.slides[0] && C.slides[0].text || p.name);
          const had = S().posts.find(x => x.projectId === p.id && x.status !== 'posted');
          if (had) { had.title = title; had.caption = C.caption || had.caption; Store.save(); return toast(had.date ? `Already planned for ${App.fmtDay(had.date)}. Title and caption updated.` : 'Already in your ideas. Title and caption updated. Drag it onto a day in Calendar.'); }
          App.addPost({ title, kind: 'carousel', status: 'ready', caption: C.caption || '', projectId: p.id }); toast('Added to your ideas. Drag it onto a day in Calendar.');
        });
      }
      load().then(() => { if (App.current.script && !C.slides.some(x => x.text)) { const sel = q(root, '#c-script'); if (sel) { sel.value = App.current.script.id; } } });
    },
  };
  App.drawSlide = drawSlide;
})();
