/* Media Sorter: looks at every photo, plans folders, and moves files (Chrome / Edge) or makes a sorted zip copy (everywhere else, including inside Claude). */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc } = window.FP;
  const M = window.MediaMeta, V = window.MediaVision;
  const PHOTO = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp|tiff?)$/i, VIDEO = /\.(mp4|mov|m4v|avi|mkv|3gp|webm|wmv)$/i;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const LOG = '_media_sorter_log.json';
  const CAT_ORDER = V.CATS.concat(['Videos']);
  let rootDir = null, mode = 'folder', items = [], plan = null, groups = [], evs = [], busy = false, lastRun = null, stopAI = false, sourceEntries = null;
  const aiCache = new Map(), userCat = new Map();
  // Inside Claude the frame may not open the folder picker, so there it makes a sorted copy instead.
  const canMove = 'showDirectoryPicker' in window && !FP.inClaude;

  AI.mountSettings(refreshAiName);
  FP.help({ key: 'media-sorter', title: 'How Media Sorter works', steps: [
    'Pick a folder (or press "Try a demo folder"). Every photo is looked at on this device.',
    'Check the plan: where each file will go, which shots are duplicates. Click a photo to fix its category.',
    'Press "Sort now". Files are only moved, never deleted, and "Undo last run" puts everything back.'],
    note: 'Options (folder layout, duplicates, events) have good defaults. Open them only if you want something different.' });
  document.addEventListener('fp-ai-detected', refreshAiName);
  function refreshAiName() {
    $('ai-name').textContent = AI.enabled ? AI.providerLabel : 'off (turn AI on with the AI button)';
    $('privacy').textContent = $('ai').checked && AI.enabled ? (AI.config.provider === 'ollama' ? 'AI runs on this computer' : 'Small previews go to ' + (AI.config.provider === 'claude-app' ? 'your Claude' : 'Claude') + ' for "Look closer"') : 'Nothing leaves your device';
  }
  refreshAiName();

  if (!canMove) {
    $('unsupported').classList.remove('hidden');
    if (FP.inClaude) $('unsupported').innerHTML = 'Inside Claude, Media Sorter reads your photos here and gives you a <b>sorted copy as a zip</b>; the originals are not touched. To move files in place, open it on your computer in Chrome or Edge.';
    $('drop-note').textContent = 'Pick a folder or some photos. You get a sorted copy as a zip download; your originals stay as they are. The demo builds sample photos in this browser.';
  }
  // options are remembered in this browser, so a second visit sorts the same way
  const OPTS = 'media-sorter.options', OPT_IDS = ['layout', 'dups', 'thr', 'gap', 'recurse', 'review', 'rename', 'tidy'];
  try { const o = JSON.parse(localStorage.getItem(OPTS) || '{}'); OPT_IDS.forEach(id => { if (!(id in o)) return; const el = $(id); if (el.type === 'checkbox') el.checked = !!o[id]; else if (el.tagName !== 'SELECT' || [...el.options].some(x => x.value === String(o[id]))) el.value = o[id]; }); } catch { /* bad or blocked storage: defaults */ }
  const saveOpts = () => { const o = {}; OPT_IDS.forEach(id => { const el = $(id); o[id] = el.type === 'checkbox' ? el.checked : el.value; }); try { localStorage.setItem(OPTS, JSON.stringify(o)); } catch { /* storage blocked */ } };
  OPT_IDS.forEach(id => $(id).addEventListener('change', saveOpts));
  const hasSource = () => !!(rootDir || sourceEntries);
  // "every folder inside" changes which files are read, so it needs a new scan, not just a new plan
  $('recurse').onchange = () => { if (hasSource() && !busy) scan(); };
  $('thr').oninput = () => { const v = +$('thr').value; $('v-thr').textContent = v <= 4 ? 'nearly identical only' : v <= 8 ? 'normal' : 'loose'; if (items.length) buildPlan(); };
  $('thr').oninput();
  ['layout', 'gap', 'review', 'rename'].forEach(id => $(id).onchange = () => { if (items.length) buildPlan(); });
  // turning duplicates back on after a scan with them off: those files were never fingerprinted, so read them again
  // (quick: dates and pictures already read are remembered)
  $('dups').onchange = () => { if (!items.length) return; if ($('dups').value !== 'off' && items.some(i => !i.fp) && !busy) scan(); else buildPlan(); };

  /* ---------- progress ---------- */
  function progress(label, i, n) {
    $('progress').classList.remove('hidden');
    $('p-label').textContent = label; $('p-count').textContent = n ? `${i} / ${n}` : '';
    $('p-bar').style.width = n ? (i / n * 100) + '%' : '0';
  }
  const done = () => { $('progress').classList.add('hidden'); $('p-stop').hidden = true; };
  $('p-stop').onclick = () => { stopAI = true; };

  /* ---------- scan: the chosen folder and every folder inside it, at every level ---------- */
  // Only the sorter's own output folders and hidden or system folders are left out.
  const skipDir = name => name === '_duplicates' || name === '_review' || name.startsWith('.') || /^(\$recycle\.bin|system volume information|node_modules|@eadir|thumbs)$/i.test(name);
  let scanInfo = { folders: 0, unreadable: [] };
  async function walk(dir, path, recurse, out) {
    scanInfo.folders++;
    if (scanInfo.folders % 25 === 0) progress(`Listing files: ${scanInfo.folders} folders, ${out.length} photos and videos so far...`, 0, 0);
    try {
      for await (const [name, h] of dir.entries()) {
        if (h.kind === 'directory') { if (recurse && !skipDir(name)) await walk(h, path.concat(name), recurse, out); }
        else if (PHOTO.test(name) || VIDEO.test(name)) out.push({ name, path, parent: dir, handle: h });
      }
    } catch (e) { scanInfo.unreadable.push(path.join('/') || '.'); }
    return out;
  }
  const okDate = d => d instanceof Date && !isNaN(d) && d.getFullYear() >= 1995 && d <= new Date(Date.now() + 864e5);
  const fileOf = it => it.file ? Promise.resolve(it.file) : it.handle.getFile();
  const keyOf = it => it.size + '|' + (it.vis ? it.vis.dhash : it.name);

  // what was read from each file (dates, hashes, pixels), so the re-scan after "Sort now" or an option change
  // does not read and hash every photo again. Moved files keep their name, size and modified time.
  const seen = new Map(), SEEN_MAX = 20000;
  const SEEN_KEYS = ['date', 'dateSource', 'model', 'gps', 'fp', 'vis', 'h1', 'h2'];
  async function analyse(entry) {
    const file = entry.file || await entry.handle.getFile();
    const it = { id: Math.random().toString(36).slice(2), name: entry.name, path: entry.path, parent: entry.parent, handle: entry.handle, file: entry.file || null, size: file.size, kind: VIDEO.test(entry.name) ? 'video' : 'photo' };
    const sk = entry.name + '|' + file.size + '|' + file.lastModified, prior = seen.get(sk);
    if (prior) {
      SEEN_KEYS.forEach(k => { if (prior[k] !== undefined) it[k] = prior[k]; });
      if ($('dups').value !== 'off' && !it.fp) { it.fp = await M.fingerprint(file); prior.fp = it.fp; }
      look(it);
      const cached = aiCache.get(keyOf(it)); if (cached) it.ai = cached;
      return it;
    }
    let date = null, src = '';
    if (it.kind === 'photo') {
      let ex = /\.jpe?g$/i.test(entry.name) ? await M.jpegExif(file).catch(() => null) : null;
      if (!ex || !ex.date) ex = (await M.anyExif(file).catch(() => null)) || ex;
      if (ex) { it.model = ex.model; it.gps = ex.gps; if (okDate(ex.date)) { date = ex.date; src = 'EXIF'; } }
    }
    if (!date && /\.(mp4|mov|m4v|3gp)$/i.test(entry.name)) { const d = await M.mp4Date(file).catch(() => null); if (okDate(d)) { date = d; src = 'video header'; } }
    if (!date) { const d = M.nameDate(entry.name); if (okDate(d)) { date = d; src = 'file name'; } }
    if (!date) { date = new Date(file.lastModified); src = 'file date'; }
    it.date = date; it.dateSource = src;
    if ($('dups').value !== 'off') it.fp = await M.fingerprint(file);
    if (it.kind === 'photo') { it.vis = await M.visual(file).catch(() => null); if (it.vis) { it.h1 = parseInt(it.vis.dhash.slice(0, 8), 16) >>> 0; it.h2 = parseInt(it.vis.dhash.slice(8), 16) >>> 0; } }
    if (seen.size < SEEN_MAX) { const keep = {}; SEEN_KEYS.forEach(k => { keep[k] = it[k]; }); seen.set(sk, keep); }
    look(it);
    const cached = aiCache.get(keyOf(it)); if (cached) it.ai = cached;
    return it;
  }
  /** What is in it, from the pixels (vision.js), plus where it came from (camera, WhatsApp, screenshot). */
  function look(it) {
    if (it.kind === 'video') { Object.assign(it, { label: 'Videos', conf: 1, why: ['video'], flags: {} }); }
    else if (it.vis && it.vis.f) {
      const r = V.classify(it.vis.f, { name: it.name, width: it.vis.width, height: it.vis.height, camera: !!it.model, sharp: it.vis.sharp, faces: it.vis.faces });
      Object.assign(it, { label: r.label, conf: r.conf, why: r.why, flags: r.flags, colour: r.colour });
    } else {
      const shot = /screenshot|screen[ _-]?shot|scrn/i.test(it.name);
      Object.assign(it, { label: shot ? 'Screenshots' : 'Photos', conf: shot ? 0.9 : 0.2, why: [shot ? 'named like a screenshot' : 'this browser cannot open this picture to look at it'], flags: {} });
    }
    it.source = it.kind === 'video' ? 'Videos' : it.label === 'Screenshots' ? 'Screenshots' : /(^|[-_])WA\d{3,}|whatsapp/i.test(it.name) ? 'WhatsApp' : (it.model || /^(IMG|DSC|PXL|DCIM|P\d{7})/i.test(it.name)) ? 'Camera photos' : 'Other images';
  }
  const useAi = () => $('ai').checked && AI.enabled;
  function catOf(it) {
    const u = userCat.get(keyOf(it)); if (u) return u;
    if (useAi() && it.ai && it.ai.category) return it.ai.category;
    return it.label;
  }
  function reviewWhy(it) {
    if (userCat.has(keyOf(it))) return '';
    const q = useAi() && it.ai ? it.ai.quality : '';
    if ((it.flags && it.flags.blank) || q === 'accidental') return 'Blank';
    if ((it.flags && it.flags.blurry) || q === 'blurry') return 'Blurry';
    if ((it.flags && it.flags.dark && catOf(it) !== 'Night & low light') || q === 'dark') return 'Dark';
    return '';
  }

  /* ---------- AI: look closer (Claude inside Claude, else Ollama vision, else the AI settings choice) ---------- */
  function normAi(r) {
    if (!r || typeof r !== 'object') return null;
    const c = String(r.category || '').toLowerCase();
    const category = V.CATS.find(x => x.toLowerCase() === c) || V.CATS.find(x => c && (x.toLowerCase().includes(c) || c.includes(x.toLowerCase().split(' ')[0]))) || null;
    const tags = (Array.isArray(r.tags) ? r.tags : []).map(t => V.safe(t).slice(0, 24)).filter(Boolean).slice(0, 5);
    const quality = ['good', 'blurry', 'dark', 'accidental'].includes(String(r.quality).toLowerCase()) ? String(r.quality).toLowerCase() : 'good';
    const people = Math.max(0, Math.min(99, parseInt(r.people, 10) || 0));
    return { category, tags, caption: String(r.caption || '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, 60), people, quality };
  }
  const AI_SYS = 'You sort personal photos into folders. Look at each photo carefully and describe only what you can see.';
  const aiPrompt = n => `There ${n === 1 ? 'is 1 photo' : `are ${n} photos, in order 1 to ${n}`}. For each photo return:
- i: its number
- category: exactly one of ${V.CATS.filter(c => c !== 'Photos').join('; ')}; or Photos if none fits. People = people are the subject (selfies, groups, portraits). Documents & receipts = paper, bills, tickets, IDs, notes, whiteboards. Screenshots = a phone or computer screen captured digitally. Memes & graphics = edited images with overlaid text, cartoons, designs. Blank or dark = accidental shots of nothing.
- tags: up to 5 short lowercase words for what is visible (e.g. beach, dog, birthday cake, mountains, wedding)
- caption: what the photo shows, at most 7 words
- people: how many people are visible
- quality: good, blurry, dark or accidental
Reply as JSON: {"photos":[{"i":1,"category":"...","tags":["..."],"caption":"...","people":0,"quality":"good"}]}`;
  async function aiLook(list) {
    list.forEach(i => { const c = aiCache.get(keyOf(i)); if (c) i.ai = c; });
    const todo = list.filter(i => i.kind === 'photo' && i.vis && !i.ai);
    if (!todo.length) return;
    const claude = AI.config.provider === 'claude-app' || AI.config.provider === 'claude', per = claude ? 6 : 1;
    if (todo.length > 150 && !await FP.confirm(`Ask ${AI.providerLabel} to look at ${todo.length} photos? This takes a while${claude ? ' and uses your Claude usage' : ''}. You can stop it at any time.`, { ok: 'Look closer', title: 'Look closer with AI?' })) return;
    stopAI = false; $('p-stop').hidden = false; let got = 0;
    for (let k = 0; k < todo.length && !stopAI; k += per) {
      const batch = todo.slice(k, k + per);
      progress(`Looking closer with ${AI.providerLabel}...`, Math.min(k + per, todo.length), todo.length); $('p-stop').hidden = false;
      try {
        const images = []; for (const it of batch) images.push(await M.aiImage(await fileOf(it)));
        const res = await AI.json({ system: AI_SYS, prompt: aiPrompt(batch.length), images, maxTokens: 150 * batch.length + 80, temperature: 0 });
        const arr = Array.isArray(res) ? res : res && Array.isArray(res.photos) ? res.photos : [res];
        batch.forEach((it, j) => { const a = normAi(arr.find(x => x && +x.i === j + 1) || arr[j]); if (a) { it.ai = a; aiCache.set(keyOf(it), a); got++; } });
      } catch (e) { toast('AI stopped: ' + String(e.message || e).slice(0, 100), 6000); break; }
    }
    $('p-stop').hidden = true;
    if (got) toast(`AI looked at ${got} photo${got === 1 ? '' : 's'}.`);
  }
  $('ai').onchange = async () => {
    refreshAiName();
    if ($('ai').checked && !AI.enabled) { $('ai').checked = false; refreshAiName(); return toast('No AI found. Open this inside Claude, start Ollama with a vision model (ollama pull llama3.2-vision), or set one up with the AI button.', 7000); }
    if (!items.length || busy) return;
    if ($('ai').checked) { busy = true; try { await aiLook(items); } finally { busy = false; done(); } }
    buildPlan();
  };

  async function scan() {
    if (busy) return; busy = true;
    try {
      progress('Listing files...', 0, 0);
      scanInfo = { folders: 0, unreadable: [] };
      const entries = mode === 'folder' ? await walk(rootDir, [], $('recurse').checked, []) : sourceEntries.filter(e => $('recurse').checked || !e.path.length);
      if (mode !== 'folder') { const all = new Set(['']); entries.forEach(e => e.path.forEach((_, n) => all.add(e.path.slice(0, n + 1).join('/')))); scanInfo.folders = all.size; }
      if (scanInfo.unreadable.length) toast(`Could not open ${scanInfo.unreadable.length} folder${scanInfo.unreadable.length === 1 ? '' : 's'}: ${scanInfo.unreadable.slice(0, 3).join(', ')}`, 6000);
      items = [];
      const t0 = performance.now();
      for (let i = 0; i < entries.length; i++) {
        // after a few files there is a fair time estimate; show it for longer scans
        const el = performance.now() - t0, left = i >= 5 ? el / i * (entries.length - i) : 0;
        progress('Looking at each photo: dates, contents, duplicates...' + (left > 8000 ? ` About ${left > 90000 ? Math.round(left / 60000) + ' min' : Math.round(left / 1000) + ' s'} left.` : ''), i + 1, entries.length);
        try { items.push(await analyse(entries[i])); } catch (e) { console.warn(entries[i].name, e); }
      }
      if (useAi()) await aiLook(items);
      done(); buildPlan();
      if (!items.length) toast('No photos or videos found there.');
    } finally { busy = false; done(); }
  }

  /* ---------- plan ---------- */
  function folderFor(it) {
    const d = it.date, y = String(d.getFullYear()), ym = `${y}-${String(d.getMonth() + 1).padStart(2, '0')} ${MONTHS[d.getMonth()]}`;
    const r = $('review').checked && reviewWhy(it); if (r) return ['_review', r];
    const cat = catOf(it);
    switch ($('layout').value) {
      case 'ymc': return [y, ym, cat];
      case 'ye': return it.event && it.event.big ? [y, it.event.name] : [y, ym];
      case 'cy': return [cat, y];
      case 'c': return [cat];
      case 'yp': return [y, it.source];
      default: return [y, ym];
    }
  }
  const nameFor = it => $('rename').checked && it.kind === 'photo' ? V.smartName(Object.assign({}, it, { cat: catOf(it) })) : it.name;
  const best = list => list.slice().sort((a, b) => ((b.vis ? b.vis.width * b.vis.height : 0) - (a.vis ? a.vis.width * a.vis.height : 0)) || ((b.vis ? b.vis.sharp : 0) - (a.vis ? a.vis.sharp : 0)) || (b.size - a.size) || (a.date - b.date))[0];
  const pop = x => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };

  function findGroups() {
    const kind = $('dups').value; const out = [];
    if (kind === 'off') return out;
    const used = new Set();
    const byFp = {};
    items.forEach(i => { if (i.fp) (byFp[i.fp] = byFp[i.fp] || []).push(i); });
    Object.values(byFp).filter(g => g.length > 1).forEach(g => { g.forEach(i => used.add(i.id)); out.push({ kind: 'exact', items: g, keep: best(g).id }); });
    if (kind === 'both') {
      const thr = +$('thr').value;
      // blank shots all look alike: they are not "similar shots" of each other
      // plain pictures (a white page, an empty screen) carry too little detail to call them similar
      const ph = items.filter(i => i.vis && !used.has(i.id) && !(i.flags && i.flags.blank) && pop(i.h1) + pop(i.h2) >= 4);
      const ar = i => i.vis.width / i.vis.height;
      const parent = ph.map((_, k) => k); const find = k => (parent[k] === k ? k : (parent[k] = find(parent[k])));
      for (let a = 0; a < ph.length; a++) for (let b = a + 1; b < ph.length; b++) {
        if (Math.abs(ar(ph[a]) - ar(ph[b])) < 0.06 && pop(ph[a].h1 ^ ph[b].h1) + pop(ph[a].h2 ^ ph[b].h2) <= thr) parent[find(a)] = find(b);
      }
      const sets = {}; ph.forEach((it, k) => { (sets[find(k)] = sets[find(k)] || []).push(it); });
      Object.values(sets).filter(g => g.length > 1).forEach(g => out.push({ kind: 'similar', items: g, keep: best(g).id }));
    }
    const prevKeeps = new Set(groups.map(g => g.keep));
    out.forEach(g => { const k = g.items.find(i => prevKeeps.has(i.id)); if (k) g.keep = k.id; g.ignored = keepAll.has(groupSig(g)); });
    return out;
  }
  // groups the user marked "not duplicates": remembered by content, so they stay kept after a re-scan
  const keepAll = new Set();
  const groupSig = g => g.items.map(keyOf).sort().join(',');
  const liveGroups = () => groups.filter(g => !g.ignored);

  function buildPlan() {
    groups = findGroups();
    items.forEach(i => { i.cat = catOf(i); });
    evs = V.events(items, { gapHours: +$('gap').value, minSize: 5 });
    rebuildFromGroups();
  }

  const mb = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB';
  function renderPlan() {
    $('plan').classList.remove('hidden');
    $('step2').classList.add('on'); $('step3').classList.toggle('on', !!lastRun);
    const photos = items.filter(i => i.kind === 'photo').length, videos = items.length - photos;
    const exact = liveGroups().filter(g => g.kind === 'exact').reduce((a, g) => a + g.items.length - 1, 0);
    const similar = liveGroups().filter(g => g.kind === 'similar').reduce((a, g) => a + g.items.length - 1, 0);
    const srcs = {}; items.forEach(i => { srcs[i.dateSource] = (srcs[i.dateSource] || 0) + 1; });
    const dupBytes = plan.moves.filter(m => m.dup).reduce((a, m) => a + m.it.size, 0);
    const cats = {}; items.forEach(i => { cats[i.cat] = (cats[i.cat] || 0) + 1; });
    const topCats = CAT_ORDER.filter(c => cats[c]).sort((a, b) => cats[b] - cats[a]).slice(0, 5);
    const review = items.filter(i => reviewWhy(i)).length, bigEv = evs.filter(e => e.big).length;
    // one plain sentence first, then only the four numbers that matter before pressing Sort
    const n = (v, one, many) => v + ' ' + (v === 1 ? one : many);
    const summary = `Found ${n(photos, 'photo', 'photos')}${videos ? ' and ' + n(videos, 'video', 'videos') : ''} in ${n(scanInfo.folders, 'folder', 'folders')}` +
      `${bigEv ? ', from ' + n(bigEv, 'event', 'events') : ''}. Mostly ${topCats.slice(0, 3).map(c => esc(c).toLowerCase()).join(', ') || 'unsorted files'}.` +
      ` Nothing is deleted: duplicates go to a <span class="kbd">_duplicates</span> folder and you can undo the whole run.`;
    $('stats').innerHTML = `<p class="summary">${items.length ? summary : `No photos or videos found in ${n(scanInfo.folders, 'folder', 'folders')}.`}</p>` +
      [['Files to move', plan.moves.length], ['New folders', plan.folders.length], ['Duplicates', exact + similar ? `${exact + similar} <small class="muted">(${mb(dupBytes)})</small>` : 0], ['Blurry, blank or dark', review]]
      .concat(lastRun ? [['Folders created (last run)', lastRun.folders], ['Files moved (last run)', lastRun.moved]] : [])
      .map(([l, v]) => `<div class="card stat"><div class="muted">${l}</div><b>${v}</b></div>`).join('');
    $('stats').title = 'Dates taken from: ' + Object.entries(srcs).map(([k, v]) => `${k} ${v}`).join(', ');
    const sel = $('cat').value;
    $('cat').innerHTML = '<option value="">Everything</option>' + CAT_ORDER.filter(c => cats[c]).map(c => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
    renderMoves(); renderTimeline(); renderCats(); renderEvents(); renderFound();
    $('dup-count').textContent = liveGroups().length || '';
    $('ev-count').textContent = bigEv || '';
    const sizeTxt = b => b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB';
    $('groups').innerHTML = groups.length ? groups.map((g, gi) => `<div class="group${g.ignored ? ' ignored' : ''}"><div class="row"><b>${g.kind === 'exact' ? 'Exact copies' : 'Similar shots'}</b> <span class="muted">${g.items.length} files${g.ignored ? ', all kept' : `, frees ${sizeTxt(g.items.filter(i => i.id !== g.keep).reduce((a, i) => a + i.size, 0))}`}</span><span class="spacer"></span>` +
      `<button type="button" class="ghost small" data-keepall="${gi}">${g.ignored ? 'Treat as duplicates again' : 'Not duplicates: keep all'}</button></div><div class="items">` +
      g.items.map(i => `<button type="button" class="gi ${i.id === g.keep && !g.ignored ? 'keep' : ''}" data-g="${gi}" data-id="${i.id}" aria-pressed="${i.id === g.keep}" ${g.ignored ? 'disabled' : ''} title="${g.ignored ? 'All files in this group are kept' : 'Keep this one'}">${i.vis ? `<img src="${i.vis.thumb}" alt="">` : '<div style="height:110px;display:grid;place-items:center">video</div>'}
        ${i.id === g.keep && !g.ignored ? '<span class="k">KEEP</span> ' : ''}${esc(i.name)}<br><span class="muted">${esc(['.', ...i.path].join('/'))}</span><br>${i.vis ? i.vis.width + 'x' + i.vis.height + ', sharp ' + Math.round(i.vis.sharp) + ', ' : ''}${sizeTxt(i.size)}</button>`).join('') + '</div></div>').join('') : '<div class="empty">No duplicates found.</div>';
    $('folders').innerHTML = plan.folders.map(f => `<li>${esc(f)}/</li>`).join('') || '<li class="muted">None</li>';
    $('btn-apply').disabled = !plan.moves.length;
    $('btn-zip').disabled = !items.length;
  }
  const hay = m => [m.it.name, ['.', ...m.it.path].join('/') + '/', m.dir.join('/'), m.it.cat, m.it.ai ? m.it.ai.caption : '', m.it.ai ? m.it.ai.tags.join(' ') : '', m.it.colour || '', (m.it.why || []).join(' ')].join(' ').toLowerCase();
  function renderMoves() {
    const q = $('q').value.trim().toLowerCase(), kind = $('kind').value, cat = $('cat').value;
    const words = q.split(/\s+/).filter(Boolean);
    const list = plan.moves.filter(m => (!words.length || words.every(w => hay(m).includes(w))) && (!cat || m.it.cat === cat) &&
      (!kind || (kind === 'dup' ? !!m.dup : kind === 'review' ? !!reviewWhy(m.it) : m.it.kind === kind)));
    $('shown').textContent = list.length === plan.moves.length ? '' : `${list.length} of ${plan.moves.length}`;
    const what = it => `<span class="cat">${esc(it.cat)}</span>${it.ai && it.ai.caption && useAi() ? ' ' + esc(it.ai.caption) : ''}${reviewWhy(it) ? ` <span class="flag">${reviewWhy(it).toLowerCase()}</span>` : ''}`;
    $('moves').innerHTML = '<tr><th></th><th>File</th><th>Date</th><th>Moves to</th></tr>' + list.slice(0, 1500).map(m => `<tr><td class="th">${m.it.vis ? `<img src="${m.it.vis.thumb}" alt="" loading="lazy">` : `<span class="vid">${m.it.kind === 'video' ? '&#9654;' : ''}</span>`}</td><td>${esc(m.it.name)}<div class="src">${esc(['.', ...m.it.path].join('/'))} · ${mb(m.it.size)}</div><div class="src">${what(m.it)}</div></td>
      <td class="date">${m.it.date.toLocaleDateString()}<div class="src">${m.it.dateSource}</div></td><td class="to">${esc(m.dir.join('/') + '/' + m.name)}${m.dup ? ` <span class="pill">${m.dup.kind}</span>` : ''}</td></tr>`).join('') +
      (list.length > 1500 ? `<tr><td colspan="4" class="muted">...and ${list.length - 1500} more</td></tr>` : '') + (plan.moves.length ? (list.length ? '' : '<tr><td colspan="4" class="muted">Nothing matches the filter.</td></tr>') : `<tr><td colspan="4" class="muted">${items.length ? 'Everything is already sorted.' : 'No photos or videos were found here.' + ($('recurse').checked ? ' Pick another folder.' : ' Tick "Include every folder inside it" in Options to look in the folders inside it too.')}</td></tr>`);
  }
  $('q').oninput = () => plan && renderMoves();
  $('kind').onchange = () => plan && renderMoves();
  $('cat').onchange = () => plan && renderMoves();
  addEventListener('claude:export', e => { if (plan) e.detail.setRows('#moves', plan.moves.map(m => ({ File: m.it.name, From: ['.', ...m.it.path].join('/'), Date: m.it.date.toLocaleDateString(), "What's in it": m.it.cat + (m.it.ai && m.it.ai.caption ? ' - ' + m.it.ai.caption : ''), 'Moves to': m.dir.join('/') + '/' + m.name }))); });

  function thumb(it) {
    const r = reviewWhy(it);
    return `<button class="ct" data-id="${it.id}" title="${esc(it.name + ' - ' + (it.ai && it.ai.caption && useAi() ? it.ai.caption : (it.why || []).join(', ')))}">${it.vis ? `<img src="${it.vis.thumb}" alt="" loading="lazy">` : `<span class="vbox">${it.kind === 'video' ? '&#9654; video' : esc(it.name.slice(0, 14))}</span>`}${r ? `<span class="flag">${r.toLowerCase()}</span>` : ''}</button>`;
  }
  function renderCats() {
    const by = {}; items.forEach(i => { (by[i.cat] = by[i.cat] || []).push(i); });
    $('cats').innerHTML = CAT_ORDER.filter(c => by[c]).map(c => `<div class="group"><b>${esc(c)}</b> <span class="muted">${by[c].length}</span><div class="ctgrid">${by[c].slice(0, 80).map(thumb).join('')}${by[c].length > 80 ? `<span class="muted small">+${by[c].length - 80} more (use the search in Planned moves)</span>` : ''}</div></div>`).join('') || '<div class="empty">No photos.</div>';
  }
  function renderEvents() {
    const big = evs.filter(e => e.big).sort((a, b) => b.start - a.start), small = evs.length - big.length;
    $('events').innerHTML = (big.map(e => `<div class="group"><b>${esc(e.name)}</b> <span class="muted">${e.items.length} files${e.days > 1 ? ' over ' + e.days + ' days' : ', ' + e.start.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) + ' to ' + e.end.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span><div class="ctgrid">${e.items.slice(0, 12).map(thumb).join('')}</div></div>`).join('') || '<div class="empty">No events yet: an event needs 5 or more files taken close together.</div>') +
      (small ? `<p class="muted small">${small} short moment${small === 1 ? '' : 's'} with fewer than 5 files stay in their month folder.</p>` : '');
  }
  function renderFound() {
    const by = {}; items.forEach(i => { const k = i.path.join('/'); const r = by[k] = by[k] || { p: 0, v: 0, size: 0, cats: {} }; r[i.kind === 'video' ? 'v' : 'p']++; r.size += i.size; r.cats[i.cat] = (r.cats[i.cat] || 0) + 1; });
    const keys = Object.keys(by).sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    $('found-count').textContent = keys.length > 1 ? keys.length : '';
    $('found').innerHTML = '<tr><th>Folder</th><th>Photos</th><th>Videos</th><th>Size</th><th>Mostly</th></tr>' + keys.map(k => { const r = by[k], top = Object.entries(r.cats).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c, n]) => esc(c) + ' ' + n).join(', ');
      return `<tr><td><button class="link" data-folder="${esc(k)}">${esc(k ? './' + k : '. (the folder you chose)')}</button></td><td>${r.p}</td><td>${r.v}</td><td>${mb(r.size)}</td><td class="src">${top}</td></tr>`; }).join('') +
      (scanInfo.unreadable.length ? `<tr><td colspan="5" class="muted">Could not open: ${scanInfo.unreadable.map(esc).join(', ')}</td></tr>` : '');
  }
  $('found').onclick = e => { const b = e.target.closest('[data-folder]'); if (!b) return; $('q').value = b.dataset.folder ? './' + b.dataset.folder + '/' : ''; document.querySelector('#tabs [data-tab="moves"]').click(); renderMoves(); };
  function renderTimeline() {
    const by = {}; items.forEach(i => { const k = i.date.getFullYear() + '-' + String(i.date.getMonth() + 1).padStart(2, '0'); (by[k] = by[k] || { p: 0, v: 0 })[i.kind === 'video' ? 'v' : 'p']++; });
    const keys = Object.keys(by).sort();
    if (!keys.length) { $('timeline').innerHTML = '<div class="empty">No files.</div>'; return; }
    const all = []; let [y, m] = keys[0].split('-').map(Number); const [ey, em] = keys[keys.length - 1].split('-').map(Number);
    while ((y < ey || (y === ey && m <= em)) && all.length < 240) { all.push(y + '-' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } }
    const max = Math.max(...all.map(k => by[k] ? by[k].p + by[k].v : 0));
    const W = Math.max(560, all.length * 22), H = 200, bw = W / all.length;
    const bars = all.map((k, i) => {
      const d = by[k] || { p: 0, v: 0 }, hp = d.p / max * (H - 40), hv = d.v / max * (H - 40), x = i * bw + 2;
      const label = (k.endsWith('-01') || i === 0) ? `<text x="${x}" y="${H - 4}" class="yr">${k.slice(0, 4)}</text>` : '';
      return `<g><title>${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}: ${d.p} photos, ${d.v} videos</title><rect x="${x}" y="${H - 20 - hp}" width="${bw - 4}" height="${hp}" class="p"/><rect x="${x}" y="${H - 20 - hp - hv}" width="${bw - 4}" height="${hv}" class="v"/></g>${label}`;
    }).join('');
    const busiest = all.reduce((a, b) => ((by[b] ? by[b].p + by[b].v : 0) > (by[a] ? by[a].p + by[a].v : 0) ? b : a));
    $('timeline').innerHTML = `<div class="tl-scroll"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="tl">${bars}<line x1="0" x2="${W}" y1="${H - 20}" y2="${H - 20}" class="axis"/></svg></div><div class="legend"><span><i class="p"></i>photos</span><span><i class="v"></i>videos</span><span class="muted">busiest month: ${MONTHS[+busiest.slice(5) - 1]} ${busiest.slice(0, 4)} (${by[busiest].p + by[busiest].v})</span></div>`;
  }

  /* ---------- fix a category by hand ---------- */
  let recatItem = null;
  const openRecat = id => {
    const it = items.find(i => i.id === id); if (!it) return; recatItem = it;
    $('rc-img').src = it.vis ? it.vis.thumb : ''; $('rc-img').hidden = !it.vis;
    $('rc-name').textContent = it.name;
    $('rc-why').textContent = `Now: ${it.cat}. ${it.ai && useAi() && it.ai.caption ? 'AI: ' + it.ai.caption + (it.ai.tags.length ? ' (' + it.ai.tags.join(', ') + ')' : '') + '. ' : ''}Seen here: ${(it.why || []).join(', ')}${it.conf ? ` (${Math.round(it.conf * 100)}% sure)` : ''}.`;
    $('rc-cats').innerHTML = CAT_ORDER.map(c => `<button type="button" class="chip ${c === it.cat ? 'on' : ''}" data-c="${esc(c)}">${esc(c)}</button>`).join('');
    $('recat').showModal();
  };
  ['cats', 'events'].forEach(id => $(id).onclick = e => { const b = e.target.closest('.ct'); if (b) openRecat(b.dataset.id); });
  $('rc-cats').onclick = e => {
    const b = e.target.closest('[data-c]'); if (!b || !recatItem) return;
    userCat.set(keyOf(recatItem), b.dataset.c); $('recat').close(); buildPlan(); toast(`${recatItem.name}: ${b.dataset.c}`);
  };

  $('groups').onclick = e => {
    const ka = e.target.closest('[data-keepall]');
    if (ka) {
      const g = groups[+ka.dataset.keepall]; g.ignored = !g.ignored;
      if (g.ignored) keepAll.add(groupSig(g)); else keepAll.delete(groupSig(g));
      rebuildFromGroups(); toast(g.ignored ? `Keeping all ${g.items.length} files where they belong.` : 'Back to keeping one and setting the rest aside.');
      const again = document.querySelector(`#groups [data-keepall="${ka.dataset.keepall}"]`); if (again) again.focus();
      return;
    }
    const gi = e.target.closest('.gi'); if (!gi || gi.disabled) return;
    groups[+gi.dataset.g].keep = gi.dataset.id; rebuildFromGroups();
    const again = document.querySelector(`#groups .gi[data-id="${gi.dataset.id}"]`); if (again) again.focus();
  };
  /** Moves from the current groups and keep choices. Files already in their target folder are skipped. */
  function rebuildFromGroups() {
    const dupOf = new Map(); liveGroups().forEach(g => g.items.forEach(i => { if (i.id !== g.keep) dupOf.set(i.id, g); }));
    const taken = new Map(); const moves = [];
    items.forEach(it => {
      const dir = dupOf.has(it.id) ? ['_duplicates'] : folderFor(it);
      const want = dupOf.has(it.id) ? it.name : nameFor(it);
      if (dir.join('/') === it.path.join('/') && want === it.name) return;
      const key = dir.join('/'); const set = taken.get(key) || new Set(); taken.set(key, set);
      let name = want, n = 1; while (set.has(name.toLowerCase())) name = want.replace(/(\.[^.]+)?$/, m => ` (${n++})${m}`);
      set.add(name.toLowerCase()); moves.push({ it, dir, name, dup: dupOf.get(it.id) });
    });
    plan = { moves, folders: [...taken.keys()].sort() }; renderPlan();
  }

  /* ---------- sorted copy as a zip (stored, no compression: photos and videos are compressed already) ---------- */
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u8 => { let c = 0xffffffff; for (let i = 0; i < u8.length; i++) c = CRC[(c ^ u8[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  async function makeZip(list) {
    const enc = new TextEncoder(), parts = [], central = []; let offset = 0;
    for (let k = 0; k < list.length; k++) {
      const f = list[k]; progress('Packing the sorted copy...', k + 1, list.length);
      const crc = crc32(new Uint8Array(await f.blob.arrayBuffer())), size = f.blob.size, name = enc.encode(f.path);
      const d = f.date, dosT = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dosD = ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const lh = new DataView(new ArrayBuffer(30)); lh.setUint32(0, 0x04034b50, true); lh.setUint16(4, 20, true); lh.setUint16(6, 0x0800, true); lh.setUint16(10, dosT, true); lh.setUint16(12, dosD, true); lh.setUint32(14, crc, true); lh.setUint32(18, size, true); lh.setUint32(22, size, true); lh.setUint16(26, name.length, true);
      parts.push(lh.buffer, name, f.blob);
      const ch = new DataView(new ArrayBuffer(46)); ch.setUint32(0, 0x02014b50, true); ch.setUint16(4, 20, true); ch.setUint16(6, 20, true); ch.setUint16(8, 0x0800, true); ch.setUint16(12, dosT, true); ch.setUint16(14, dosD, true); ch.setUint32(16, crc, true); ch.setUint32(20, size, true); ch.setUint32(24, size, true); ch.setUint16(28, name.length, true); ch.setUint32(42, offset, true);
      central.push(ch.buffer, name); offset += 30 + name.length + size;
    }
    const csize = central.reduce((a, p) => a + (p.byteLength || p.length), 0);
    const end = new DataView(new ArrayBuffer(22)); end.setUint32(0, 0x06054b50, true); end.setUint16(8, list.length, true); end.setUint16(10, list.length, true); end.setUint32(12, csize, true); end.setUint32(16, offset, true);
    return new Blob([...parts, ...central, end.buffer], { type: 'application/zip' });
  }
  $('btn-zip').onclick = async () => {
    if (busy || !items.length) return;
    const byId = new Map(plan.moves.map(m => [m.it.id, m]));
    const total = items.reduce((a, i) => a + i.size, 0);
    if (total > 3.9 * 1073741824 || items.length > 65000) return toast(`That is ${mb(total)} in ${items.length} files: too big for one zip. Pick fewer folders at a time.`, 7000);
    busy = true;
    try {
      const list = [];
      for (const it of items) { const m = byId.get(it.id); list.push({ path: (m ? m.dir.concat(m.name) : it.path.concat(it.name)).join('/'), blob: await fileOf(it), date: it.date }); }
      const blob = await makeZip(list); done();
      const ok = await FP.download('sorted-photos.zip', blob, 'application/zip');
      if (ok) toast(`Sorted copy ready: ${list.length} files in ${plan.folders.length} folders (${mb(blob.size)}). Your originals were not changed.`, 6000);
    } catch (e) { toast('Could not make the zip: ' + e.message, 6000); } finally { busy = false; done(); }
  };
  // the More menu closes after a choice or a click anywhere else
  document.addEventListener('click', e => { const m = document.querySelector('details.more[open]'); if (m && !m.contains(e.target)) m.open = false; });
  $('btn-csv').onclick = () => {
    if (!plan) return;
    document.querySelector('details.more').open = false;
    const q = s => '"' + String(s == null ? '' : s).replace(/"/g, '""') + '"';
    const byId = new Map(plan.moves.map(m => [m.it.id, m]));
    const rows = [['file', 'from', 'to', 'date', 'date from', 'category', 'caption', 'tags', 'duplicate', 'review']].concat(items.map(it => { const m = byId.get(it.id); return [it.name, ['.', ...it.path].join('/'), m ? m.dir.concat(m.name).join('/') : '(stays)', it.date.toISOString(), it.dateSource, it.cat, it.ai ? it.ai.caption : '', it.ai ? it.ai.tags.join(' ') : '', m && m.dup ? m.dup.kind : '', reviewWhy(it)]; }));
    FP.download('media-sorter-plan.csv', '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
  };

  /* ---------- apply / undo (folders on disk) ---------- */
  let created = null;
  async function dirAt(path) {
    let d = rootDir;
    for (let i = 0; i < path.length; i++) {
      try { d = await d.getDirectoryHandle(path[i]); }
      catch { d = await d.getDirectoryHandle(path[i], { create: true }); if (created) created.add(path.slice(0, i + 1).join('/')); }
    }
    return d;
  }
  async function uniqueName(dir, name) {
    let n = 1, out = name;
    for (;;) { try { await dir.getFileHandle(out); out = name.replace(/(\.[^.]+)?$/, m => ` (${n++})${m}`); } catch { return out; } }
  }
  async function moveFile(fileHandle, fromDir, fromName, toDir, toName) {
    toName = await uniqueName(toDir, toName);
    if (typeof fileHandle.move === 'function') {
      try { await fileHandle.move(toDir, toName); return toName; } catch { /* fall back to copy + remove */ }
    }
    const file = await fileHandle.getFile();
    const dest = await toDir.getFileHandle(toName, { create: true });
    const w = await dest.createWritable(); await w.write(file); await w.close();
    const check = await dest.getFile();
    if (check.size !== file.size) throw new Error('Copy size mismatch for ' + fromName + '; original kept');
    await fromDir.removeEntry(fromName);
    return toName;
  }
  async function readLog() { try { const f = await (await rootDir.getFileHandle(LOG)).getFile(); return JSON.parse(await f.text()); } catch { return { runs: [] }; } }
  async function writeLog(log) { const h = await rootDir.getFileHandle(LOG, { create: true }); const w = await h.createWritable(); await w.write(JSON.stringify(log, null, 2)); await w.close(); }

  async function apply(movesList, quiet) {
    if (busy || !movesList.length) return 0; busy = true;
    const run = { at: new Date().toISOString(), moves: [] };
    let ok = 0, fail = 0; created = new Set();
    try {
      for (let k = 0; k < movesList.length; k++) {
        const m = movesList[k];
        if (!quiet) progress('Moving files...', k + 1, movesList.length);
        try {
          const to = await dirAt(m.dir);
          const finalName = await moveFile(m.it.handle, m.it.parent, m.it.name, to, m.name);
          run.moves.push({ from: m.it.path.concat(m.it.name).join('/'), to: m.dir.concat(finalName).join('/') });
          ok++;
        } catch (e) { fail++; console.warn(e); }
      }
      run.created = [...created];
      if ($('tidy').checked && !quiet) {
        const from = [...new Set(movesList.map(m => m.it.path.join('/')).filter(Boolean))]; const gone = new Set();
        for (const dir of from) { const parts = dir.split('/'); for (let n = parts.length; n > 0; n--) gone.add(parts.slice(0, n).join('/')); }
        run.emptied = [];
        for (const path of [...gone].sort((a, b) => b.split('/').length - a.split('/').length)) {
          if (created.has(path)) continue; const parts = path.split('/');
          try { let d = rootDir; for (const q of parts.slice(0, -1)) d = await d.getDirectoryHandle(q); await d.removeEntry(parts[parts.length - 1]); run.emptied.push(path); } catch { /* not empty: keep it */ }
        }
      }
      if (run.moves.length) { const log = await readLog(); log.runs.push(run); await writeLog(log); }
    } finally { busy = false; lastRun = { moved: ok, failed: fail, folders: created.size }; created = null; done(); }
    if (!quiet) toast(`Moved ${ok} file${ok === 1 ? '' : 's'} and created ${lastRun.folders} folder${lastRun.folders === 1 ? '' : 's'}${run.emptied && run.emptied.length ? `, removed ${run.emptied.length} empty folder${run.emptied.length === 1 ? '' : 's'}` : ''}${fail ? `, ${fail} failed (left in place)` : ''}. Undo is available.`, 5000);
    return ok;
  }
  $('btn-apply').onclick = async () => {
    if (mode !== 'folder') return $('btn-zip').click();
    if (!await FP.confirm(`Move ${plan.moves.length} files into ${plan.folders.length} folders inside "${rootDir.name}"? Nothing is deleted, and you can undo.`, { ok: 'Sort now', title: 'Sort this folder?' })) return;
    await apply(plan.moves); await scan();
  };
  $('btn-undo').onclick = async () => {
    if (mode !== 'folder') return;
    const log = await readLog(); const run = log.runs.pop();
    if (!run) return toast('Nothing to undo.');
    if (!await FP.confirm(`Undo the run from ${new Date(run.at).toLocaleString()} (${run.moves.length} files)? Files go back where they were.`, { ok: 'Undo run' })) return;
    busy = true; let ok = 0;
    try {
      for (let k = run.moves.length - 1; k >= 0; k--) {
        progress('Undoing...', run.moves.length - k, run.moves.length);
        const mv = run.moves[k]; const toParts = mv.to.split('/'), fromParts = mv.from.split('/');
        try {
          let d = rootDir; for (const p of toParts.slice(0, -1)) d = await d.getDirectoryHandle(p);
          const fh = await d.getFileHandle(toParts[toParts.length - 1]);
          await moveFile(fh, d, toParts[toParts.length - 1], await dirAt(fromParts.slice(0, -1)), fromParts[fromParts.length - 1]); ok++;
        } catch (e) { console.warn('undo', mv, e); }
      }
      for (const path of run.emptied || []) { try { await dirAt(path.split('/')); } catch { /* best effort */ } }
      let removed = 0;
      for (const path of (run.created || []).slice().sort((a, b) => b.split('/').length - a.split('/').length)) {
        const parts = path.split('/');
        try { let d = rootDir; for (const p of parts.slice(0, -1)) d = await d.getDirectoryHandle(p); await d.removeEntry(parts[parts.length - 1]); removed++; } catch { /* not empty or gone: leave it */ }
      }
      await writeLog(log);
      lastRun = null;
      toast(`Restored ${ok} of ${run.moves.length} files and removed ${removed} empty folder${removed === 1 ? '' : 's'} it had created.`, 5000);
    } finally { busy = false; done(); }
    await scan();
  };

  /* ---------- watch mode ---------- */
  // only files that arrive in the top folder after watching starts are sorted by it: the ones already there wait for "Sort now"
  let watchTimer = null, watchSeen = null;
  function stopWatch() { clearInterval(watchTimer); watchTimer = null; watchSeen = null; $('watch').checked = false; $('watch-status').textContent = ''; }
  $('watch').onchange = async e => {
    clearInterval(watchTimer);
    if (!e.target.checked || !rootDir) { stopWatch(); return; }
    const top = async () => { const keep = scanInfo; scanInfo = { folders: 0, unreadable: [] }; try { return await walk(rootDir, [], false, []); } finally { scanInfo = keep; } };
    watchSeen = new Set((await top()).map(en => en.name));
    $('watch-status').textContent = 'Watching for new files (checks every 30 s)';
    const tick = async () => {
      if (busy || !rootDir || !watchSeen) return;
      const entries = (await top()).filter(en => !watchSeen.has(en.name));
      entries.forEach(en => watchSeen.add(en.name)); // tried once: a file that could not be moved is not retried every 30 s
      if (!entries.length) { $('watch-status').textContent = 'Watching: nothing new at ' + new Date().toLocaleTimeString(); return; }
      const fresh = []; for (const en of entries) { try { fresh.push(await analyse(en)); } catch { /* skip */ } }
      fresh.forEach(i => { i.cat = catOf(i); });
      const moves = fresh.map(it => ({ it, dir: folderFor(it), name: nameFor(it) }));
      const n = await apply(moves, true);
      $('watch-status').textContent = `Watching: sorted ${n} new file${n === 1 ? '' : 's'} at ${new Date().toLocaleTimeString()}`;
      // refresh the plan and counts so they match the folder again (quick: files already looked at are remembered)
      if (n) await scan();
    };
    watchTimer = setInterval(tick, 30000);
  };

  /* ---------- tabs + open ---------- */
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll('#tabs button').forEach(x => { x.classList.toggle('active', x === b); x.setAttribute('aria-selected', x === b); }); document.querySelectorAll('#plan [data-view]').forEach(v => v.classList.toggle('hidden', v.dataset.view !== b.dataset.tab)); };
  function setMode(m) {
    mode = m;
    $('btn-apply').hidden = m !== 'folder'; $('btn-undo').hidden = m !== 'folder'; $('watch-wrap').hidden = m !== 'folder';
    $('btn-zip').classList.toggle('primary', m !== 'folder'); $('btn-zip').classList.toggle('big', m !== 'folder');
  }
  async function open(dir, label) {
    if (dir.queryPermission && (await dir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') return toast('Write permission is needed to sort.');
    stopWatch(); rootDir = dir; sourceEntries = null; setMode('folder');
    $('folder-name').textContent = label || 'Folder: ' + dir.name; $('drop').classList.add('compact');
    groups = []; lastRun = null; await scan();
  }
  async function openFiles(entries, label) {
    entries = entries.filter(e => PHOTO.test(e.name) || VIDEO.test(e.name));
    if (!entries.length) return toast('No photos or videos there.');
    stopWatch(); rootDir = null; sourceEntries = entries; setMode('files');
    $('folder-name').textContent = label + ' (sorted copy)'; $('drop').classList.add('compact');
    groups = []; lastRun = null; await scan();
  }
  const fromFileList = files => {
    const list = [...files]; let label = list.length + ' photos';
    const entries = list.map(f => {
      const rel = (f.webkitRelativePath || f.name).split('/'); if (rel.length > 1) label = 'Folder: ' + rel[0];
      return { name: f.name, path: rel.slice(1, -1), file: f };
    }).filter(e => !e.path.some(skipDir));
    return { entries, label };
  };
  $('btn-pick').onclick = async () => {
    if (!canMove) return $('in-folder').click();
    try { await open(await window.showDirectoryPicker({ mode: 'readwrite', id: 'media-sorter' })); }
    catch (e) { if (e.name === 'SecurityError') return $('in-folder').click(); if (e.name !== 'AbortError') toast(e.message); }
  };
  $('btn-files').onclick = () => $('in-files').click();
  ['in-folder', 'in-files'].forEach(id => $(id).onchange = e => { if (!e.target.files.length) return; const { entries, label } = fromFileList(e.target.files); e.target.value = ''; openFiles(entries, label); });

  /* ---------- drag and drop a folder or files ---------- */
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('over')));
  const readAll = r => new Promise((res, rej) => { const out = []; const next = () => r.readEntries(b => { if (!b.length) return res(out); out.push(...b); next(); }, rej); next(); });
  async function entryFiles(entry, path, out) {
    if (entry.isFile) { const f = await new Promise((res, rej) => entry.file(res, rej)); out.push({ name: f.name, path, file: f }); }
    else if (entry.isDirectory && !skipDir(entry.name)) for (const c of await readAll(entry.createReader())) await entryFiles(c, path.concat(c.isDirectory ? [c.name] : []), out);
    return out;
  }
  drop.addEventListener('drop', async e => {
    e.preventDefault();
    const dtItems = [...e.dataTransfer.items].filter(i => i.kind === 'file');
    if (!dtItems.length) return;
    try {
      if (canMove && dtItems[0].getAsFileSystemHandle) {
        const h = await dtItems[0].getAsFileSystemHandle();
        if (h && h.kind === 'directory') return open(h);
      }
      const roots = dtItems.map(i => i.webkitGetAsEntry && i.webkitGetAsEntry()).filter(Boolean);
      if (roots.length) {
        const out = []; for (const r of roots) { if (r.isDirectory) for (const c of await readAll(r.createReader())) await entryFiles(c, c.isDirectory ? [c.name] : [], out); else await entryFiles(r, [], out); }
        return openFiles(out, roots.length === 1 && roots[0].isDirectory ? 'Folder: ' + roots[0].name : out.length + ' photos');
      }
      const { entries, label } = fromFileList(e.dataTransfer.files); openFiles(entries, label);
    } catch (err) { toast(err.message); }
  });

  /* ---------- demo folder: drawn here, so nothing is downloaded ---------- */
  function rng(seed) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }
  function canvas(w, h) { if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h); const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  const toBlob = (c, type, q) => c.convertToBlob ? c.convertToBlob({ type, quality: q }) : new Promise(r => c.toBlob(r, type, q));
  /** camera sensor noise, so the drawn demo photos look like photos to the classifier (screens and graphics stay clean) */
  function grain(c, amt, seed) { const g = c.getContext('2d'), d = g.getImageData(0, 0, c.width, c.height), p = d.data, rnd = rng(seed || 3); for (let i = 0; i < p.length; i += 4) { const n = (rnd() - 0.5) * amt; p[i] += n; p[i + 1] += n + (rnd() - 0.5) * amt * 0.4; p[i + 2] += n; } g.putImageData(d, 0, 0); return c; }
  const photo = (c, q = 0.88, amt = 14, seed) => toBlob(grain(c, amt, seed), 'image/jpeg', q);
  function landscape(g, w, h, seed, tweak = 0, palette) {
    const rnd = rng(seed), hue = palette != null ? palette : Math.floor(rnd() * 360);
    const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, `hsl(${hue},70%,${62 + tweak}%)`); sky.addColorStop(1, `hsl(${(hue + 40) % 360},60%,${30 + tweak}%)`);
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    g.fillStyle = `hsl(${(hue + 180) % 360},60%,${55 + tweak}%)`; g.beginPath(); g.arc(w * (.2 + rnd() * .6), h * (.2 + rnd() * .3), h * .12, 0, 7); g.fill();
    for (let k = 0; k < 3; k++) { g.fillStyle = `hsla(${(hue + 90 + k * 30) % 360},45%,${22 + k * 8 + tweak}%,.95)`; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += w / 8) g.lineTo(x, h * (.55 + k * .12) + Math.sin(x / w * 6 + rnd() * 6) * h * .06); g.lineTo(w, h); g.fill(); }
    for (let k = 0; k < 900; k++) { g.fillStyle = `rgba(${rnd() > .5 ? 255 : 0},${rnd() > .5 ? 255 : 0},${rnd() > .5 ? 255 : 0},.06)`; g.fillRect(rnd() * w, rnd() * h, 2, 2); } // sensor grain
  }
  async function scene(seed, w, h, tweak = 0) { const c = canvas(w, h), g = c.getContext('2d'); landscape(g, w, h, seed, tweak); return photo(c, tweak ? .7 : .9, 14, seed); }
  async function meadow(seed) { const c = canvas(640, 480), g = c.getContext('2d'); landscape(g, 640, 480, seed, 0, 200); const rnd = rng(seed + 1); g.fillStyle = 'hsl(110,55%,35%)'; g.fillRect(0, 230, 640, 250); for (let k = 0; k < 2500; k++) { g.fillStyle = `hsl(${90 + rnd() * 40},${45 + rnd() * 30}%,${22 + rnd() * 30}%)`; g.fillRect(rnd() * 640, 230 + rnd() * 250, 2, 5 + rnd() * 6); } return photo(c, .88, 14, seed); }
  async function people(seed) {
    const c = canvas(480, 640), g = c.getContext('2d'), rnd = rng(seed); g.fillStyle = '#5b6b7d'; g.fillRect(0, 0, 480, 640);
    for (let x = 0; x < 480; x += 26 + rnd() * 30) { g.fillStyle = `hsl(${20 + rnd() * 30},${20 + rnd() * 25}%,${20 + rnd() * 35}%)`; g.fillRect(x, 0, 10 + rnd() * 14, 640); } // a bookshelf behind them
    (seed % 2 ? [[240, 250, 95], [120, 330, 60], [360, 330, 62]] : [[200, 270, 135], [385, 390, 85]]).forEach(([x, y, r], k) => {
      g.fillStyle = ['#e0ac8a', '#c68863', '#f1c9a5'][k]; g.beginPath(); g.ellipse(x, y, r * .8, r, 0, 0, 7); g.fill();
      g.fillStyle = '#2a1e16'; g.beginPath(); g.ellipse(x, y - r * .7, r * .85, r * .45, 0, Math.PI, 0); g.fill();
      g.fillStyle = '#222'; g.fillRect(x - r * .35, y - r * .15, r * .18, r * .1); g.fillRect(x + r * .17, y - r * .15, r * .18, r * .1);
      g.fillStyle = ['#c0392b', '#2e86c1', '#27ae60'][k]; g.fillRect(x - r, y + r, r * 2, 640);
    });
    for (let k = 0; k < 700; k++) { g.fillStyle = `rgba(${rnd() * 255},${rnd() * 255},${rnd() * 255},.07)`; g.fillRect(rnd() * 480, rnd() * 640, 2, 2); }
    return photo(c, .88, 14, seed);
  }
  async function paper(w, h, seed) {
    const c = canvas(w, h), g = c.getContext('2d'), rnd = rng(seed); g.fillStyle = '#f4f3ef'; g.fillRect(0, 0, w, h); g.fillStyle = '#26262a';
    const words = 'total amount paid card date thank you for your order item qty price tax subtotal store receipt invoice number please keep this copy'.split(' ');
    g.font = (w < 500 ? 15 : 18) + 'px Arial, sans-serif';
    for (let y = 50; y < h - 30; y += w < 500 ? 24 : 28) { let x = 30, line = ''; while (x < w - 80) { const wd = words[Math.floor(rnd() * words.length)]; line += wd + ' '; x += g.measureText(wd + ' ').width; } g.fillText(line, 30, y); if (rnd() < .12) y += 20; }
    return photo(c, .85, 10, seed);
  }
  async function meme(seed) {
    const c = canvas(600, 600), g = c.getContext('2d'); g.fillStyle = '#ffffff'; g.fillRect(0, 0, 600, 600); g.fillStyle = '#f5c518'; g.fillRect(60, 150, 480, 360);
    g.fillStyle = '#1d1d1d'; g.beginPath(); g.arc(230, 300, 30, 0, 7); g.arc(370, 300, 30, 0, 7); g.fill(); g.fillRect(220, 410, 160, 22);
    g.fillStyle = '#000'; g.font = 'bold 44px Impact, Arial'; g.textAlign = 'center'; g.fillText('WHEN THE CODE', 300, 70); g.fillText('WORKS FIRST TIME', 300, 125); g.fillText('SUSPICIOUS', 300, 575);
    return toBlob(c, 'image/jpeg', .92);
  }
  async function dark(seed, blank) {
    const c = canvas(640, 480), g = c.getContext('2d'), rnd = rng(seed);
    if (blank) { g.fillStyle = '#050505'; g.fillRect(0, 0, 640, 480); }
    else {
      const sky = g.createLinearGradient(0, 0, 0, 480); sky.addColorStop(0, '#141a3a'); sky.addColorStop(1, '#3a2a55'); g.fillStyle = sky; g.fillRect(0, 0, 640, 480);
      for (let x = 0; x < 640;) { const bw = 40 + rnd() * 70, bh = 120 + rnd() * 220; g.fillStyle = '#0c0e1a'; g.fillRect(x, 480 - bh, bw, bh); for (let wy = 480 - bh + 10; wy < 470; wy += 16) for (let wx = x + 6; wx < x + bw - 8; wx += 12) if (rnd() < .45) { g.fillStyle = `hsl(${35 + rnd() * 20},85%,${55 + rnd() * 25}%)`; g.fillRect(wx, wy, 6, 8); } x += bw + 4; }
    }
    return blank ? toBlob(c, 'image/jpeg', .85) : photo(c, .85, 12, seed);
  }
  async function blurry(seed) {
    const src = canvas(640, 480), sg = src.getContext('2d'); landscape(sg, 640, 480, seed);
    const c = canvas(640, 480), g = c.getContext('2d'); g.filter = 'blur(14px)'; g.drawImage(src, 0, 0); g.filter = 'none'; return photo(c, .85, 3, seed);
  }
  async function screenshot() {
    const c = canvas(1080, 2340), g = c.getContext('2d'); g.fillStyle = '#f2f2f2'; g.fillRect(0, 0, 1080, 2340); g.fillStyle = '#1a73e8'; g.fillRect(0, 0, 1080, 180);
    g.fillStyle = '#ffffff'; for (let y = 240; y < 2200; y += 200) g.fillRect(40, y, 1000, 170); g.fillStyle = '#5f6368'; for (let y = 280; y < 2200; y += 200) { g.fillRect(80, y, 520, 30); g.fillRect(80, y + 60, 760, 22); }
    return toBlob(c, 'image/png');
  }
  const demoFiles = async () => [
    ['IMG_20240512_093015.jpg', () => scene(11 * 7919, 640, 480)], ['IMG_20240512_093020.jpg', () => scene(11 * 7919, 640, 480, 4)],
    ['PXL_20240703_101200.jpg', () => scene(23 * 7919, 640, 480)], ['holiday copy.jpg', () => scene(23 * 7919, 640, 480)],
    ['PXL_20240703_113000.jpg', () => meadow(5)], ['PXL_20240703_124510.jpg', () => people(9)], ['PXL_20240703_150233.jpg', () => meadow(17)],
    ['PXL_20240703_181200.jpg', () => scene(37 * 7919, 640, 480)], ['PXL_20240703_212000.jpg', () => dark(3)],
    ['IMG_20231224_201500.jpg', () => people(42)], ['IMG-20231103-WA0007.jpg', () => meme(53)], ['DSC_20230815_120000.jpg', () => scene(61 * 7919, 640, 480)],
    ['IMG_20240301_101500.jpg', () => paper(900, 1200, 7)], ['IMG_20240302_190000.jpg', () => paper(420, 1100, 8)],
    ['IMG_20250101_000501.jpg', () => scene(71 * 7919, 640, 480)], ['IMG_20250214_190000.jpg', () => scene(83 * 7919, 640, 480)], ['IMG_20250214_190004.jpg', () => scene(83 * 7919, 640, 480, 5)],
    ['IMG_20250505_220102.jpg', () => dark(2, true)], ['IMG_20250506_101010.jpg', () => blurry(29 * 7919)],
    ['Screenshot_2024-09-02-10-11-12.png', screenshot],
  ];
  $('btn-demo').onclick = async () => {
    if (busy) return;
    progress('Drawing the demo photos...', 0, 0);
    try {
      const made = []; for (const [name, fn] of await demoFiles()) made.push([name, await fn()]);
      const sub = [['VID_20240703_181500.mp4', new Blob([new Uint8Array(4096)], { type: 'video/mp4' })], ['IMG_20220610_160000.jpg', await scene(97 * 7919, 640, 480)]];
      let root = null;
      if (canMove) { try { const opfs = await navigator.storage.getDirectory(); try { await opfs.removeEntry('media-sorter-demo', { recursive: true }); } catch { /* first run */ } root = await opfs.getDirectoryHandle('media-sorter-demo', { create: true }); } catch { root = null; } }
      if (root) {
        const put = async (dir, name, blob) => { const fh = await dir.getFileHandle(name, { create: true }); const wr = await fh.createWritable(); await wr.write(blob); await wr.close(); };
        for (const [n, b] of made) await put(root, n, b);
        const cam = await root.getDirectoryHandle('Camera', { create: true }); for (const [n, b] of sub) await put(cam, n, b);
        await open(root, 'Demo folder (browser storage)');
      } else {
        const now = Date.now(), F = (n, b) => new File([b], n, { type: b.type, lastModified: now });
        await openFiles(made.map(([n, b]) => ({ name: n, path: [], file: F(n, b) })).concat(sub.map(([n, b]) => ({ name: n, path: ['Camera'], file: F(n, b) }))), 'Demo folder');
      }
      toast(`Demo folder ready: ${made.length + sub.length} files with copies, bursts, people, documents, a meme, night and blurry shots. Open "What's in them".`, 6000);
    } catch (e) { done(); toast('Demo could not be built here: ' + e.message, 6000); }
  };
  if (new URLSearchParams(location.search).has('demo')) $('btn-demo').click();
})();
