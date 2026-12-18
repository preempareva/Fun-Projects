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
    $('stats').innerHTML = [['Total files', items.length], ['Photos', photos], ['Videos', videos], ['Folders to create', plan.folders.length], ['Exact duplicates', exact], ['Similar shots', similar], ['Files to move', plan.moves.length]]
      .concat(lastRun ? [['Folders created (last run)', lastRun.folders], ['Files moved (last run)', lastRun.moved]] : [])
      .map(([l, v]) => `<div class="card stat"><div class="muted">${l}</div><b>${v}</b></div>`).join('') +
      `<div class="card stat"><div class="muted">Dates from</div><small>${Object.entries(srcs).map(([k, v]) => `${k}: ${v}`).join('<br>')}</small></div>`;
    $('moves').innerHTML = '<tr><th>File</th><th>Date</th><th>Moves to</th></tr>' + plan.moves.slice(0, 1500).map(m => `<tr><td>${esc(m.it.name)}<div class="src">${esc(['.', ...m.it.path].join('/'))}</div></td>
      <td>${m.it.date.toLocaleDateString()}<div class="src">${m.it.dateSource}</div></td><td class="to">${esc(m.dir.join('/') + '/' + m.name)}${m.dup ? ` <span class="pill">${m.dup.kind}</span>` : ''}</td></tr>`).join('') +
      (plan.moves.length > 1500 ? `<tr><td colspan="3" class="muted">...and ${plan.moves.length - 1500} more</td></tr>` : '') + (plan.moves.length ? '' : '<tr><td colspan="3" class="muted">Everything is already sorted.</td></tr>');
    $('groups').innerHTML = groups.length ? groups.map((g, gi) => `<div class="group"><b>${g.kind === 'exact' ? 'Exact copies' : 'Similar shots'}</b> <span class="muted">${g.items.length} files</span><div class="items">` +
      g.items.map(i => `<div class="gi ${i.id === g.keep ? 'keep' : ''}" data-g="${gi}" data-id="${i.id}">${i.vis ? `<img src="${i.vis.thumb}" alt="">` : '<div style="height:110px;display:grid;place-items:center">video</div>'}
        ${i.id === g.keep ? '<span class="k">KEEP</span> ' : ''}${esc(i.name)}<br>${i.vis ? i.vis.width + 'x' + i.vis.height + ', sharp ' + Math.round(i.vis.sharp) : ''} ${(i.size / 1048576).toFixed(1)} MB</div>`).join('') + '</div></div>').join('') : '<div class="empty">No duplicates found.</div>';
    $('folders').innerHTML = plan.folders.map(f => `<li>${esc(f)}/</li>`).join('') || '<li class="muted">None</li>';
    $('btn-apply').disabled = !plan.moves.length;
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
    if (!confirm(`Move ${plan.moves.length} files into ${plan.folders.length} folders inside "${rootDir.name}"? Nothing is deleted, and you can undo.`)) return;
    await apply(plan.moves); await scan();
  };
  $('btn-undo').onclick = async () => {
    const log = await readLog(); const run = log.runs.pop();
    if (!run) return toast('Nothing to undo.');
    if (!confirm(`Undo the run from ${new Date(run.at).toLocaleString()} (${run.moves.length} files)?`)) return;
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
  $('btn-pick').onclick = async () => {
    try {
      rootDir = await window.showDirectoryPicker({ mode: 'readwrite', id: 'media-sorter' });
      if ((await rootDir.queryPermission({ mode: 'readwrite' })) !== 'granted' && (await rootDir.requestPermission({ mode: 'readwrite' })) !== 'granted') return toast('Write permission is needed to sort.');
      $('folder-name').textContent = 'Folder: ' + rootDir.name;
      groups = []; await scan();
    } catch (e) { if (e.name !== 'AbortError') toast(e.message); }
  };
})();
