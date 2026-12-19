/* Media Sorter: real folder sorting in the browser (Chrome / Edge File System Access API). */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc } = window.FP;
  const M = window.MediaMeta;
  AI.mountSettings();
  const PHOTO = /\.(jpe?g|png|webp|gif|heic|heif|avif|bmp|tiff?)$/i, VIDEO = /\.(mp4|mov|m4v|avi|mkv|3gp|webm|wmv)$/i;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const AI_CATS = ['People', 'Food', 'Nature', 'Travel', 'Pets', 'Documents', 'Screenshots', 'Memes', 'Events', 'Other'];
  const LOG = '_media_sorter_log.json';
  let rootDir = null, items = [], plan = null, groups = [], busy = false, lastRun = null;

  if (!('showDirectoryPicker' in window)) { $('unsupported').classList.remove('hidden'); $('btn-pick').disabled = true; }
  $('thr').oninput = () => { $('v-thr').textContent = $('thr').value + ' bits'; if (items.length) buildPlan(); };
  $('thr').oninput();
  ['layout', 'dups'].forEach(id => $(id).onchange = () => { if (items.length) buildPlan(); });

  /* ---------- progress ---------- */
  function progress(label, i, n) {
    $('progress').classList.remove('hidden');
    $('p-label').textContent = label; $('p-count').textContent = n ? `${i} / ${n}` : '';
    $('p-bar').style.width = n ? (i / n * 100) + '%' : '0';
  }
  const done = () => $('progress').classList.add('hidden');

  /* ---------- scan ---------- */
  async function walk(dir, path, recurse, out) {
    for await (const [name, h] of dir.entries()) {
      if (h.kind === 'directory') { if (recurse && !name.startsWith('_') && !name.startsWith('.')) await walk(h, path.concat(name), recurse, out); }
      else if (PHOTO.test(name) || VIDEO.test(name)) out.push({ name, path, parent: dir, handle: h });
    }
    return out;
  }
  async function analyse(entry) {
    const file = await entry.handle.getFile();
    const it = { id: Math.random().toString(36).slice(2), name: entry.name, path: entry.path, parent: entry.parent, handle: entry.handle, size: file.size, kind: VIDEO.test(entry.name) ? 'video' : 'photo' };
    let date = null, src = '';
    if (/\.jpe?g$/i.test(entry.name)) { const ex = await M.jpegExif(file).catch(() => null); if (ex) { it.model = ex.model; it.gps = ex.gps; if (ex.date) { date = ex.date; src = 'EXIF'; } } }
    if (!date && /\.(mp4|mov|m4v|3gp)$/i.test(entry.name)) { const d = await M.mp4Date(file).catch(() => null); if (d) { date = d; src = 'video header'; } }
    if (!date) { const d = M.nameDate(entry.name); if (d) { date = d; src = 'file name'; } }
    if (!date) { date = new Date(file.lastModified); src = 'file date'; }
    it.date = date; it.dateSource = src;
    if ($('dups').value !== 'off') it.fp = await M.fingerprint(file);
    if (it.kind === 'photo') { it.vis = await M.visual(file).catch(() => null); if (it.vis) { it.h1 = parseInt(it.vis.dhash.slice(0, 8), 16) >>> 0; it.h2 = parseInt(it.vis.dhash.slice(8), 16) >>> 0; } }
    it.category = baseCategory(it);
    return it;
  }
  function baseCategory(it) {
    if (it.kind === 'video') return 'Videos';
    if (/screenshot|screen[ _-]?shot|scrn|screen_recording/i.test(it.name)) return 'Screenshots';
    if (/(^|[-_])WA\d{3,}|whatsapp/i.test(it.name)) return 'WhatsApp';
    if (/\.png$/i.test(it.name) && !it.model) return 'Screenshots';
    if (it.model || /^(IMG|DSC|PXL|DCIM|P\d{7})/i.test(it.name)) return 'Camera photos';
    return 'Other images';
  }
  async function aiCategories(list) {
    const photos = list.filter(i => i.kind === 'photo' && i.vis);
    for (let k = 0; k < photos.length; k++) {
      progress('Asking local AI for content categories...', k + 1, photos.length);
      try {
        const ans = await AI.chat({ prompt: `Classify this photo into exactly one category from: ${AI_CATS.join(', ')}. Reply with the category word only.`, images: [{ mediaType: 'image/jpeg', data: photos[k].vis.thumb.split(',')[1] }], maxTokens: 8, temperature: 0 });
        const hit = AI_CATS.find(c => ans.toLowerCase().includes(c.toLowerCase()));
        if (hit) photos[k].aiCategory = hit;
      } catch (e) { toast('AI categories stopped: ' + e.message.slice(0, 80), 5000); break; }
    }
  }

  async function scan() {
    if (busy) return; busy = true;
    try {
      progress('Listing files...', 0, 0);
      const entries = await walk(rootDir, [], $('recurse').checked, []);
      items = [];
      for (let i = 0; i < entries.length; i++) {
        progress('Reading dates, hashes and similarity...', i + 1, entries.length);
        try { items.push(await analyse(entries[i])); } catch (e) { console.warn(entries[i].name, e); }
      }
      if ($('ai').checked && AI.enabled) await aiCategories(items);
      done(); buildPlan();
      if (!items.length) toast('No photos or videos found in that folder.');
    } finally { busy = false; }
  }

  /* ---------- plan ---------- */
  function folderFor(it) {
    const d = it.date, y = String(d.getFullYear()), ym = `${y}-${String(d.getMonth() + 1).padStart(2, '0')} ${MONTHS[d.getMonth()]}`;
    const cat = it.aiCategory || it.category;
    switch ($('layout').value) {
      case 'ymc': return [y, ym, cat];
      case 'cy': return [cat, y];
      case 'yp': return [y, it.category];
      default: return [y, ym];
    }
  }
  const best = list => list.slice().sort((a, b) => ((b.vis ? b.vis.width * b.vis.height : 0) - (a.vis ? a.vis.width * a.vis.height : 0)) || ((b.vis ? b.vis.sharp : 0) - (a.vis ? a.vis.sharp : 0)) || (b.size - a.size) || (a.date - b.date))[0];
  const pop = x => { x -= (x >>> 1) & 0x55555555; x = (x & 0x33333333) + ((x >>> 2) & 0x33333333); return (((x + (x >>> 4)) & 0x0F0F0F0F) * 0x01010101) >>> 24; };

  function findGroups() {
    const mode = $('dups').value; const out = [];
    if (mode === 'off') return out;
    const used = new Set();
    const byFp = {};
    items.forEach(i => { if (i.fp) (byFp[i.fp] = byFp[i.fp] || []).push(i); });
    Object.values(byFp).filter(g => g.length > 1).forEach(g => { g.forEach(i => used.add(i.id)); out.push({ kind: 'exact', items: g, keep: best(g).id }); });
    if (mode === 'both') {
      const thr = +$('thr').value;
      const ph = items.filter(i => i.vis && !used.has(i.id));
      const parent = ph.map((_, k) => k); const find = k => (parent[k] === k ? k : (parent[k] = find(parent[k])));
      for (let a = 0; a < ph.length; a++) for (let b = a + 1; b < ph.length; b++) {
        if (pop(ph[a].h1 ^ ph[b].h1) + pop(ph[a].h2 ^ ph[b].h2) <= thr) parent[find(a)] = find(b);
      }
      const sets = {}; ph.forEach((it, k) => { (sets[find(k)] = sets[find(k)] || []).push(it); });
      Object.values(sets).filter(g => g.length > 1).forEach(g => out.push({ kind: 'similar', items: g, keep: best(g).id }));
    }
    // keep the user's earlier choice when a regrouped set still contains it
    const prevKeeps = new Set(groups.map(g => g.keep));
    out.forEach(g => { const k = g.items.find(i => prevKeeps.has(i.id)); if (k) g.keep = k.id; });
    return out;
  }

  function buildPlan() { groups = findGroups(); rebuildFromGroups(); }

  function renderPlan() {
    $('plan').classList.remove('hidden');
    const photos = items.filter(i => i.kind === 'photo').length, videos = items.length - photos;
    const exact = groups.filter(g => g.kind === 'exact').reduce((a, g) => a + g.items.length - 1, 0);
    const similar = groups.filter(g => g.kind === 'similar').reduce((a, g) => a + g.items.length - 1, 0);
    const srcs = {}; items.forEach(i => { srcs[i.dateSource] = (srcs[i.dateSource] || 0) + 1; });
    const dupBytes = plan.moves.filter(m => m.dup).reduce((a, m) => a + m.it.size, 0);
    $('stats').innerHTML = [['Total files', items.length], ['Photos', photos], ['Videos', videos], ['Folders to create', plan.folders.length], ['Exact duplicates', exact], ['Similar shots', similar], ['Files to move', plan.moves.length], ['Space in duplicates', mb(dupBytes)]]
      .concat(lastRun ? [['Folders created (last run)', lastRun.folders], ['Files moved (last run)', lastRun.moved]] : [])
      .map(([l, v]) => `<div class="card stat"><div class="muted">${l}</div><b>${v}</b></div>`).join('') +
      `<div class="card stat"><div class="muted">Dates from</div><small>${Object.entries(srcs).map(([k, v]) => `${k}: ${v}`).join('<br>')}</small></div>`;
    renderMoves(); renderTimeline();
    $('dup-count').textContent = groups.length || '';
    $('groups').innerHTML = groups.length ? groups.map((g, gi) => `<div class="group"><b>${g.kind === 'exact' ? 'Exact copies' : 'Similar shots'}</b> <span class="muted">${g.items.length} files</span><div class="items">` +
      g.items.map(i => `<div class="gi ${i.id === g.keep ? 'keep' : ''}" data-g="${gi}" data-id="${i.id}">${i.vis ? `<img src="${i.vis.thumb}" alt="">` : '<div style="height:110px;display:grid;place-items:center">video</div>'}
        ${i.id === g.keep ? '<span class="k">KEEP</span> ' : ''}${esc(i.name)}<br>${i.vis ? i.vis.width + 'x' + i.vis.height + ', sharp ' + Math.round(i.vis.sharp) : ''} ${(i.size / 1048576).toFixed(1)} MB</div>`).join('') + '</div></div>').join('') : '<div class="empty">No duplicates found.</div>';
    $('folders').innerHTML = plan.folders.map(f => `<li>${esc(f)}/</li>`).join('') || '<li class="muted">None</li>';
    $('btn-apply').disabled = !plan.moves.length;
  }
  const mb = b => b >= 1073741824 ? (b / 1073741824).toFixed(2) + ' GB' : b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.round(b / 1024) + ' KB';
  function renderMoves() {
    const q = $('q').value.trim().toLowerCase(), kind = $('kind').value;
    const list = plan.moves.filter(m => (!q || (m.it.name + ' ' + m.dir.join('/')).toLowerCase().includes(q)) && (!kind || (kind === 'dup' ? !!m.dup : m.it.kind === kind)));
    $('shown').textContent = list.length === plan.moves.length ? '' : `${list.length} of ${plan.moves.length}`;
    $('moves').innerHTML = '<tr><th></th><th>File</th><th>Date</th><th>Moves to</th></tr>' + list.slice(0, 1500).map(m => `<tr><td class="th">${m.it.vis ? `<img src="${m.it.vis.thumb}" alt="" loading="lazy">` : `<span class="vid">${m.it.kind === 'video' ? '&#9654;' : ''}</span>`}</td><td>${esc(m.it.name)}<div class="src">${esc(['.', ...m.it.path].join('/'))} · ${mb(m.it.size)}</div></td>
      <td>${m.it.date.toLocaleDateString()}<div class="src">${m.it.dateSource}</div></td><td class="to">${esc(m.dir.join('/') + '/' + m.name)}${m.dup ? ` <span class="pill">${m.dup.kind}</span>` : ''}</td></tr>`).join('') +
      (list.length > 1500 ? `<tr><td colspan="4" class="muted">...and ${list.length - 1500} more</td></tr>` : '') + (plan.moves.length ? (list.length ? '' : '<tr><td colspan="4" class="muted">Nothing matches the filter.</td></tr>') : '<tr><td colspan="4" class="muted">Everything is already sorted.</td></tr>');
  }
  $('q').oninput = () => plan && renderMoves();
  $('kind').onchange = () => plan && renderMoves();
  function renderTimeline() {
    const by = {}; items.forEach(i => { const k = i.date.getFullYear() + '-' + String(i.date.getMonth() + 1).padStart(2, '0'); (by[k] = by[k] || { p: 0, v: 0 })[i.kind === 'video' ? 'v' : 'p']++; });
    const keys = Object.keys(by).sort();
    if (!keys.length) { $('timeline').innerHTML = '<div class="empty">No files.</div>'; return; }
    // fill gaps so empty months show as empty
    const all = []; let [y, m] = keys[0].split('-').map(Number); const [ey, em] = keys[keys.length - 1].split('-').map(Number);
    while ((y < ey || (y === ey && m <= em)) && all.length < 240) { all.push(y + '-' + String(m).padStart(2, '0')); m++; if (m > 12) { m = 1; y++; } }
    const max = Math.max(...all.map(k => by[k] ? by[k].p + by[k].v : 0));
    const W = Math.max(560, all.length * 22), H = 200, bw = W / all.length;
    const bars = all.map((k, i) => {
      const d = by[k] || { p: 0, v: 0 }, hp = d.p / max * (H - 40), hv = d.v / max * (H - 40), x = i * bw + 2;
      const label = (k.endsWith('-01') || i === 0) ? `<text x="${x}" y="${H - 4}" class="yr">${k.slice(0, 4)}</text>` : '';
      return `<g><title>${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}: ${d.p} photos, ${d.v} videos</title><rect x="${x}" y="${H - 20 - hp}" width="${bw - 4}" height="${hp}" class="p"/><rect x="${x}" y="${H - 20 - hp - hv}" width="${bw - 4}" height="${hv}" class="v"/></g>${label}`;
    }).join('');
    $('timeline').innerHTML = `<div class="tl-scroll"><svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" class="tl">${bars}<line x1="0" x2="${W}" y1="${H - 20}" y2="${H - 20}" class="axis"/></svg></div><div class="legend"><span><i class="p"></i>photos</span><span><i class="v"></i>videos</span><span class="muted">busiest month: ${(() => { const k = all.reduce((a, b) => ((by[b] ? by[b].p + by[b].v : 0) > (by[a] ? by[a].p + by[a].v : 0) ? b : a)); return MONTHS[+k.slice(5) - 1] + ' ' + k.slice(0, 4) + ' (' + (by[k].p + by[k].v) + ')'; })()}</span></div>`;
  }
  $('groups').onclick = e => { const gi = e.target.closest('.gi'); if (!gi) return; groups[+gi.dataset.g].keep = gi.dataset.id; rebuildFromGroups(); };
  /** Moves from the current groups and keep choices. Files already in their target folder are skipped. */
  function rebuildFromGroups() {
    const dupOf = new Map(); groups.forEach(g => g.items.forEach(i => { if (i.id !== g.keep) dupOf.set(i.id, g); }));
    const taken = new Map(); const moves = [];
    items.forEach(it => {
      const dir = dupOf.has(it.id) ? ['_duplicates'] : folderFor(it);
      if (dir.join('/') === it.path.join('/')) return;
      const key = dir.join('/'); const set = taken.get(key) || new Set(); taken.set(key, set);
      let name = it.name, n = 1; while (set.has(name.toLowerCase())) name = it.name.replace(/(\.[^.]+)?$/, m => ` (${n++})${m}`);
      set.add(name.toLowerCase()); moves.push({ it, dir, name, dup: dupOf.get(it.id) });
    });
    plan = { moves, folders: [...taken.keys()].sort() }; renderPlan();
  }

  /* ---------- apply / undo ---------- */
  let created = null; // folder paths made during the current run, for the "Folders created" stat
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
      if (run.moves.length) { const log = await readLog(); log.runs.push(run); await writeLog(log); }
    } finally { busy = false; lastRun = { moved: ok, failed: fail, folders: created.size }; created = null; done(); }
    if (!quiet) toast(`Moved ${ok} file${ok === 1 ? '' : 's'} and created ${lastRun.folders} folder${lastRun.folders === 1 ? '' : 's'}${fail ? `, ${fail} failed (left in place)` : ''}. Undo is available.`, 5000);
    return ok;
  }
  $('btn-apply').onclick = async () => {
    if (!await FP.confirm(`Move ${plan.moves.length} files into ${plan.folders.length} folders inside "${rootDir.name}"? Nothing is deleted, and you can undo.`, { ok: 'Sort now', title: 'Sort this folder?' })) return;
    await apply(plan.moves); await scan();
  };
  $('btn-undo').onclick = async () => {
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
      // remove the folders this run created, deepest first, but only if they are empty now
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
  let watchTimer = null;
  $('watch').onchange = e => {
    clearInterval(watchTimer);
    if (!e.target.checked) { $('watch-status').textContent = ''; return; }
    const tick = async () => {
      if (busy || !rootDir) return;
      const entries = await walk(rootDir, [], false, []);
      if (!entries.length) { $('watch-status').textContent = 'Watching: nothing new at ' + new Date().toLocaleTimeString(); return; }
      const fresh = []; for (const en of entries) { try { fresh.push(await analyse(en)); } catch { /* skip */ } }
      const keepAll = items; items = fresh;
      const moves = fresh.map(it => ({ it, dir: folderFor(it), name: it.name }));
      items = keepAll;
      const n = await apply(moves, true);
      $('watch-status').textContent = `Watching: sorted ${n} new file${n === 1 ? '' : 's'} at ${new Date().toLocaleTimeString()}`;
    };
    tick(); watchTimer = setInterval(tick, 30000);
  };

  /* ---------- tabs + pick ---------- */
  $('tabs').onclick = e => { const b = e.target.closest('button'); if (!b) return; document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b)); document.querySelectorAll('#plan [data-view]').forEach(v => v.classList.toggle('hidden', v.dataset.view !== b.dataset.tab)); };
  async function open(dir, label) {
    if (dir.queryPermission && (await dir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await dir.requestPermission({ mode: 'readwrite' })) !== 'granted') return toast('Write permission is needed to sort.');
    rootDir = dir; $('folder-name').textContent = label || 'Folder: ' + dir.name; $('drop').classList.add('compact');
    groups = []; lastRun = null; await scan();
  }
  $('btn-pick').onclick = async () => {
    try { await open(await window.showDirectoryPicker({ mode: 'readwrite', id: 'media-sorter' })); }
    catch (e) { if (e.name !== 'AbortError') toast(e.message); }
  };

  /* ---------- drag and drop a folder (Chrome / Edge) ---------- */
  const drop = $('drop');
  ['dragenter', 'dragover'].forEach(t => drop.addEventListener(t, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(t => drop.addEventListener(t, () => drop.classList.remove('over')));
  drop.addEventListener('drop', async e => {
    e.preventDefault();
    const it = [...e.dataTransfer.items].find(i => i.kind === 'file');
    if (!it || !it.getAsFileSystemHandle) return toast('Dropping folders needs Chrome or Edge. Use Choose a folder instead.');
    try {
      const h = await it.getAsFileSystemHandle();
      if (h.kind !== 'directory') return toast('Drop a folder, not a single file.');
      await open(h);
    } catch (err) { toast(err.message); }
  });

  /* ---------- demo folder in the browser's private storage (OPFS) ---------- */
  // Real files, real sort, real undo: only the location is sandboxed.
  async function scene(seed, w, h, tweak = 0) {
    const c = new OffscreenCanvas(w, h), g = c.getContext('2d');
    let s = seed; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
    const hue = Math.floor(rnd() * 360);
    const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, `hsl(${hue},70%,${62 + tweak}%)`); sky.addColorStop(1, `hsl(${(hue + 40) % 360},60%,${30 + tweak}%)`);
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    g.fillStyle = `hsl(${(hue + 180) % 360},60%,${55 + tweak}%)`; g.beginPath(); g.arc(w * (.2 + rnd() * .6), h * (.2 + rnd() * .3), h * .12, 0, 7); g.fill();
    for (let k = 0; k < 3; k++) { g.fillStyle = `hsla(${(hue + 90 + k * 30) % 360},45%,${22 + k * 8 + tweak}%,.95)`; g.beginPath(); g.moveTo(0, h); for (let x = 0; x <= w; x += w / 8) g.lineTo(x, h * (.55 + k * .12) + Math.sin(x / w * 6 + rnd() * 6) * h * .06); g.lineTo(w, h); g.fill(); }
    return c.convertToBlob({ type: 'image/jpeg', quality: tweak ? .7 : .9 });
  }
  $('btn-demo').onclick = async () => {
    if (busy) return;
    try {
      const opfs = await navigator.storage.getDirectory();
      try { await opfs.removeEntry('media-sorter-demo', { recursive: true }); } catch { /* first run */ }
      const root = await opfs.getDirectoryHandle('media-sorter-demo', { create: true });
      const put = async (dir, name, blob) => { const fh = await dir.getFileHandle(name, { create: true }); const wr = await fh.createWritable(); await wr.write(blob); await wr.close(); };
      progress('Building the demo folder...', 0, 0);
      const files = [
        ['IMG_20240512_093015.jpg', 11], ['IMG_20240512_093020.jpg', 11, 4], ['PXL_20240703_181200.jpg', 23], ['PXL_20240704_070102.jpg', 37],
        ['IMG_20231224_201500.jpg', 41], ['IMG-20231103-WA0007.jpg', 53], ['DSC_20230815_120000.jpg', 61], ['holiday copy.jpg', 23],
        ['IMG_20250101_000501.jpg', 71], ['IMG_20250214_190000.jpg', 83], ['IMG_20250214_190004.jpg', 83, 5],
      ];
      for (const [name, seed, tweak] of files) await put(root, name, await scene(seed * 7919, 640, 480, tweak || 0));
      const shot = new OffscreenCanvas(360, 720), sg = shot.getContext('2d'); sg.fillStyle = '#f2f2f2'; sg.fillRect(0, 0, 360, 720); sg.fillStyle = '#1a73e8'; sg.fillRect(0, 0, 360, 60); sg.fillStyle = '#999'; for (let y = 90; y < 700; y += 40) sg.fillRect(20, y, 200 + (y % 120), 14);
      await put(root, 'Screenshot_2024-09-02-10-11-12.png', await shot.convertToBlob({ type: 'image/png' }));
      const sub = await root.getDirectoryHandle('Camera', { create: true });
      await put(sub, 'VID_20240703_181500.mp4', new Blob([new Uint8Array(4096)], { type: 'video/mp4' }));
      await put(sub, 'IMG_20220610_160000.jpg', await scene(97 * 7919, 640, 480));
      await open(root, 'Demo folder (browser storage)');
      toast('Demo folder ready: 14 files with exact copies and burst shots. Sort it, then undo.', 5000);
    } catch (e) { done(); toast('Demo needs a browser with private file storage (Chrome, Edge, Firefox, Safari 15.2+): ' + e.message, 6000); }
  };
  if (new URLSearchParams(location.search).has('demo')) $('btn-demo').click();
})();
