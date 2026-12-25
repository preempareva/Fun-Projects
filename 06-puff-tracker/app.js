/* Puff Tracker: local-only, offline PWA. */
(function () {
  const KEY = 'puff-tracker.v2';
  const DAY = 86400000;
  const $ = id => document.getElementById(id);
  const { toast, download, esc } = window.FP;
  window.FP.help({ key: 'puff-tracker', title: 'How Puff Tracker works', steps: [
    'Tell it how many puffs your vape has and, if you like, a daily budget.',
    'Tap the big circle (or press Space) every time you take a puff. "Resisted a craving" counts the ones you skipped.',
    'The numbers below show your pace, money spent and streaks. Settings has the taper plan that lowers your budget step by step.'],
    note: 'Everything stays on this device and works offline.' });
  const ST = window.PuffStats;

  /* ---------- state ---------- */
  const blank = () => ({ devices: [], puffs: [], budget: null, taper: { on: false, start: 150, goal: 50, step: 10, date: isoDay(Date.now()) }, notify: true, tags: {}, resisted: [], price: null, dayEnd: 23 });
  let S = load();

  function load() {
    try {
      const raw = JSON.parse(localStorage.getItem(KEY));
      if (raw && Array.isArray(raw.puffs)) return Object.assign(blank(), raw);
    } catch { /* ignore */ }
    // migrate v1 shape {start, puffs:[ts]} if present
    try {
      const old = JSON.parse(localStorage.getItem('puff-tracker'));
      if (old && old.start) return Object.assign(blank(), { devices: [{ start: old.created || Date.now(), count: old.start }], puffs: old.puffs || [] });
    } catch { /* ignore */ }
    return blank();
  }
  function save() { localStorage.setItem(KEY, JSON.stringify(S)); }

  /* ---------- date helpers (local time) ---------- */
  function startOfDay(t) { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); }
  function isoDay(t) { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); }
  function dayKeyOffset(n) { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); }
  function ago(ms) {
    if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + 's ago';
    if (ms < 3600000) return Math.round(ms / 60000) + 'm ago';
    if (ms < DAY) return (ms / 3600000).toFixed(1).replace('.0', '') + 'h ago';
    return Math.round(ms / DAY) + 'd ago';
  }
  function dur(ms) {
    if (ms < 3600000) return Math.round(ms / 60000) + 'm';
    return Math.floor(ms / 3600000) + 'h ' + Math.round((ms % 3600000) / 60000) + 'm';
  }

  /* ---------- derived numbers ---------- */
  const device = () => S.devices[S.devices.length - 1];
  function countBetween(a, b) { let n = 0; for (const t of S.puffs) if (t >= a && t < b) n++; return n; }
  function countDay(dayStart) { const end = new Date(dayStart); end.setDate(end.getDate() + 1); return countBetween(dayStart, end.getTime()); }
  const budgetFor = ds => ST.budgetFor(S, ds);
  function leftOnDevice() { const d = device(); return d ? d.count - countBetween(d.start, Infinity) : 0; }
  function avg7() {
    // average over the last 7 completed days, but only days since first use
    const first = S.puffs.length ? startOfDay(S.puffs[0]) : Date.now();
    let total = 0, days = 0;
    for (let i = 1; i <= 7; i++) { const ds = dayKeyOffset(i); if (ds < first) continue; total += countDay(ds); days++; }
    if (!days) return countDay(dayKeyOffset(0));
    return total / days;
  }
  function streak() {
    let n = 0;
    const first = S.puffs.length ? startOfDay(S.puffs[0]) : Date.now();
    for (let i = 1; i < 3650; i++) {
      const ds = dayKeyOffset(i); if (ds < first) break;
      const b = budgetFor(ds); if (b == null) return 0;
      if (countDay(ds) <= b) n++; else break;
    }
    return n;
  }
  function longestGapToday() {
    const today = S.puffs.filter(t => t >= dayKeyOffset(0));
    if (today.length < 2) return null;
    let g = 0; for (let i = 1; i < today.length; i++) g = Math.max(g, today[i] - today[i - 1]);
    return g;
  }

  /* ---------- actions ---------- */
  let lastWarnLevel = 0;
  function logPuff() {
    if (!device()) return;
    const t = Date.now();
    S.puffs.push(t); save();
    const btn = $('puff'); btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
    if (navigator.vibrate) navigator.vibrate(15);
    render();
    maybeWarn();
    askTag({ kind: 'puff', t });
  }
  // Undo removes whichever came last: a puff or a resisted craving (both are one tap away from a mis-tap).
  function undo() {
    const lp = S.puffs.length ? S.puffs[S.puffs.length - 1] : -Infinity;
    const lr = S.resisted.length ? S.resisted[S.resisted.length - 1].t : -Infinity;
    if (lp === -Infinity && lr === -Infinity) return toast('Nothing to undo');
    hideTags();
    if (lr > lp) { S.resisted.pop(); save(); render(); return toast('Removed last resisted craving'); }
    const t = S.puffs.pop(); delete S.tags[t]; save(); render(); toast('Removed last puff');
  }

  /* ---------- triggers and cravings ---------- */
  // After a puff (or a resisted craving) the trigger chips show for a few seconds; one tap tags it.
  let tagFor = null, tagTimer = 0;
  $('tags').innerHTML = ST.TAGS.map(t => `<button type="button" data-tag="${t}">${t}</button>`).join('');
  function askTag(what) {
    tagFor = what; clearTimeout(tagTimer);
    $('tag-q').textContent = what.kind === 'puff' ? 'What set it off? (optional)' : 'Nice. What was the craving about? (optional)';
    $('tagbar').classList.add('show');
    tagTimer = setTimeout(hideTags, 6000);
  }
  function hideTags() { $('tagbar').classList.remove('show'); tagFor = null; }
  $('tags').onclick = e => {
    const b = e.target.closest('[data-tag]'); if (!b || !tagFor) return;
    if (tagFor.kind === 'puff') S.tags[tagFor.t] = b.dataset.tag;
    else { const r = S.resisted.find(x => x.t === tagFor.t); if (r) r.tag = b.dataset.tag; }
    save(); hideTags(); render(); toast('Tagged: ' + b.dataset.tag);
  };
  function logResisted() {
    const t = Date.now(); S.resisted.push({ t }); save();
    if (navigator.vibrate) navigator.vibrate([10, 40, 10]);
    render(); askTag({ kind: 'resist', t });
    const n = ST.resisted(S).today;
    toast(n === 1 ? 'Craving resisted. That counts.' : `${n} cravings resisted today.`);
  }
  $('resist').onclick = logResisted;

  /* ---------- craving timer: 3 minutes of box breathing ---------- */
  const SOS_SECS = 180; let sosTimer = 0, sosStart = 0;
  function sosTick() {
    const el = (Date.now() - sosStart) / 1000, left = Math.max(0, SOS_SECS - el);
    $('sos-time').textContent = Math.floor(Math.ceil(left) / 60) + ':' + String(Math.ceil(left) % 60).padStart(2, '0');
    if (left <= 0) {
      clearInterval(sosTimer); sosTimer = 0;
      $('sos-phase').textContent = 'Done'; $('sos-circle').style.transform = 'scale(.8)'; $('sos-done').classList.remove('hidden');
      if (navigator.vibrate) navigator.vibrate([60, 80, 60]);
      return;
    }
    const ph = ST.breathPhase(el);
    if ($('sos-phase').textContent !== ph.label) $('sos-phase').textContent = ph.label;
    $('sos-circle').style.transform = `scale(${(0.45 + 0.55 * ph.size).toFixed(3)})`;
  }
  $('sos').onclick = () => {
    sosStart = Date.now(); $('sos-done').classList.add('hidden'); clearInterval(sosTimer);
    $('dlg-sos').showModal(); sosTick(); sosTimer = setInterval(sosTick, 250);
  };
  $('dlg-sos').addEventListener('close', () => { clearInterval(sosTimer); sosTimer = 0; });
  $('sos-close').onclick = () => $('dlg-sos').close();
  $('sos-resist').onclick = () => { $('dlg-sos').close(); logResisted(); };
  function maybeWarn() {
    if (!S.notify) return;
    const b = budgetFor(dayKeyOffset(0)); if (!b) return;
    const used = countDay(dayKeyOffset(0));
    const level = used >= b ? 2 : used >= 0.8 * b ? 1 : 0;
    if (level > lastWarnLevel) {
      const msg = level === 2 ? 'Daily budget reached (' + b + ').' : '80% of today\'s budget used.';
      toast(msg, 4000);
      if (navigator.vibrate) navigator.vibrate(level === 2 ? [80, 60, 80] : 60);
      if ('Notification' in window && Notification.permission === 'granted' && document.hidden) new Notification('Puff Tracker', { body: msg });
    }
    lastWarnLevel = level;
  }

  /* ---------- render ---------- */
  function render() {
    const hasDevice = !!device();
    $('setup').classList.toggle('hidden', hasDevice);
    $('main').classList.toggle('hidden', !hasDevice);
    if (!hasDevice) return;
    $('sample-note').classList.toggle('hidden', !S.sample);

    const d = device(), left = leftOnDevice();
    $('left').textContent = left.toLocaleString();
    $('left-bar').style.width = Math.max(0, Math.min(100, left / d.count * 100)) + '%';
    const today = countDay(dayKeyOffset(0));
    $('today').textContent = today;
    const b = budgetFor(dayKeyOffset(0));
    $('budget-wrap').classList.toggle('hidden', !b);
    if (b) $('budget-left').textContent = Math.max(0, b - today);
    const last = S.puffs[S.puffs.length - 1];
    $('since').textContent = last ? ago(Date.now() - last) : '-';

    const warn = $('warn');
    if (b && today >= 0.8 * b) {
      warn.classList.remove('hidden'); warn.classList.toggle('over', today >= b);
      warn.textContent = today > b ? 'Over budget by ' + (today - b) + ' today.' : today === b ? 'Budget reached for today.' : 'Close to your limit: ' + (b - today) + ' left.';
    } else warn.classList.add('hidden');
    renderPace();

    const a = avg7();
    $('avg7').textContent = $('avg-day').textContent = a.toFixed(a < 10 ? 1 : 0);
    $('streak').textContent = b ? streak() : '-';
    if (a > 0 && left > 0) {
      const days = left / a; const when = new Date(Date.now() + days * DAY);
      $('runout').textContent = days < 1 ? 'today' : Math.round(days) + ' days';
      $('runout-sub').textContent = when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' at your pace';
    } else { $('runout').textContent = '-'; $('runout-sub').textContent = 'at your pace'; }
    const g = longestGapToday(); $('gap').textContent = g ? dur(g) : '-';

    renderChart(); renderHeat(); renderHistory(); renderMoney(); renderTrend(); renderTriggers(); renderBadges(); tickSince();
  }

  const hhmm = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  /** "stay on pace" line: spacing that spreads the rest of today's budget until the day ends */
  function renderPace() {
    const p = ST.pace(S), el = $('pace');
    if (!p || !p.left) { el.classList.add('hidden'); return; }
    const every = p.interval >= 3600000 ? dur(p.interval) : Math.max(1, Math.round(p.interval / 60000)) + ' min';
    const until = 'until ' + hhmm(p.end);
    el.innerHTML = p.left === 1
      ? `One puff left in today's budget${p.wait > 30000 ? `: on pace, save it for after <b>${hhmm(p.nextAt)}</b>` : ''}.`
      : p.wait > 30000
        ? `To stay on pace, wait until <b>${hhmm(p.nextAt)}</b> for the next one (about 1 every ${every} ${until}).`
        : `On pace: about <b>1 puff every ${every}</b> keeps you under budget ${until}.`;
    el.classList.remove('hidden');
  }

  // a currency sign from the browser's region, so "22.5" reads as money; no sign when the region is unknown
  const CUR = (() => { const r = ((Intl.DateTimeFormat().resolvedOptions().locale || navigator.language || '').split('-')[1] || '').toUpperCase();
    return { IN: '₹', US: '$', CA: '$', AU: '$', NZ: '$', SG: '$', GB: '£', JP: '¥', CN: '¥', DE: '€', FR: '€', ES: '€', IT: '€', NL: '€', IE: '€', PT: '€', BE: '€', AT: '€', FI: '€' }[r] || ''; })();
  const fmtMoney = v => v == null ? '-' : CUR + (v >= 100 ? Math.round(v).toLocaleString() : v.toFixed(v >= 10 ? 1 : 2));
  function renderMoney() {
    const m = ST.money(S);
    $('money').hidden = !m; if (!m) return;
    $('m-today').textContent = fmtMoney(m.today);
    $('m-per').textContent = fmtMoney(m.cpp) + ' per puff';
    $('m-month').textContent = fmtMoney(m.month);
    $('m-saved').textContent = m.saved == null ? '-' : fmtMoney(m.saved);
    $('m-saved-sub').textContent = m.saved == null ? 'shown after your first week' : `vs your first week (${m.baseline.toFixed(0)}/day)`;
  }
  function renderTrend() {
    const t = ST.trend(S), W = 700, H = 180, pad = 22, bw = W / t.length;
    const max = Math.max(5, ...t.map(x => Math.max(x.n, x.budget || 0))) * 1.12;
    const y = v => H - pad - v / max * (H - pad - 10);
    let svg = t.map((x, i) => x.tracked ? `<rect x="${i * bw + 2}" y="${y(x.n)}" width="${bw - 4}" height="${H - pad - y(x.n)}" rx="3" class="${x.budget && x.n > x.budget ? 'over' : ''}"><title>${new Date(x.ds).toLocaleDateString()}: ${x.n}</title></rect>` : '').join('');
    const pts = t.map((x, i) => x.tracked ? `${i * bw + bw / 2},${y(x.avg)}` : null).filter(Boolean);
    if (pts.length > 1) svg += `<polyline points="${pts.join(' ')}" class="avg"/>`;
    [0, 7, 14, 21, 29].forEach(i => { svg += `<text x="${i ? i === 29 ? W - 2 : i * bw + bw / 2 : 2}" y="${H - 4}" text-anchor="${i ? i === 29 ? 'end' : 'middle' : 'start'}">${new Date(t[i].ds).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}</text>`; });
    $('trend').innerHTML = svg;
    const tracked = t.filter(x => x.tracked);
    if (tracked.length >= 8) {
      const now = tracked[tracked.length - 1].avg, then = tracked[Math.max(0, tracked.length - 8)].avg;
      const ch = then ? (now - then) / then * 100 : 0;
      $('trend-note').textContent = `line = 7-day average · ${ch <= 0 ? 'down' : 'up'} ${Math.abs(ch).toFixed(0)}% on last week`;
    } else $('trend-note').textContent = 'line = 7-day average';
  }
  function renderTriggers() {
    const tr = ST.triggers(S), max = Math.max(1, ...tr.list.map(x => x[1]));
    $('triggers').innerHTML = tr.list.length ? tr.list.map(([tag, n]) => `<div class="trig"><span>${esc(tag)}</span><div class="b"><div style="width:${n / max * 100}%"></div></div><b>${n}</b></div>`).join('') +
      `<small class="muted">${tr.tagged} of ${tr.total} puffs tagged.</small>` : '<div class="empty small">No tags yet. Tap a reason right after logging a puff.</div>';
    const r = ST.resisted(S);
    $('res-today').textContent = r.today; $('res-week').textContent = r.week; $('res-all').textContent = r.all;
    $('res-note').textContent = r.all ? 'Every craving you ride out makes the next one a little easier.' : 'Felt a craving and let it pass? Log it with the button under +1.';
  }
  function renderBadges() {
    $('badges').innerHTML = ST.badges(S).map(b => `<div class="badge ${b.done ? 'done' : ''}" title="${esc(b.desc)}"><div class="ring" style="--p:${b.progress}"><span>${b.done ? '&#10003;' : Math.round(b.progress * 100) + '%'}</span></div><b>${esc(b.label)}</b><small>${esc(b.desc)}</small></div>`).join('');
  }
  function tickSince() {
    const last = S.puffs[S.puffs.length - 1];
    $('since-live').textContent = last ? clockSince(Date.now() - last) + ' since last' : '';
  }
  const clockSince = ms => { const s = Math.floor(ms / 1000), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60; return h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}m ${String(s % 60).padStart(2, '0')}s`; };
  setInterval(() => { if (device() && !document.hidden) tickSince(); }, 1000);

  function renderChart() {
    const days = []; for (let i = 6; i >= 0; i--) { const ds = dayKeyOffset(i); days.push({ ds, n: countDay(ds), b: budgetFor(ds) }); }
    const max = Math.max(5, ...days.map(x => Math.max(x.n, x.b || 0))) * 1.15;
    const W = 700, H = 220, pad = 28, bw = (W - 20) / 7;
    let svg = '';
    days.forEach((x, i) => {
      const h = (x.n / max) * (H - pad - 20), xpos = 10 + i * bw + bw * 0.18, w = bw * 0.64;
      const over = x.b && x.n > x.b;
      svg += `<rect x="${xpos}" y="${H - pad - h}" width="${w}" height="${Math.max(1, h)}" rx="6" fill="${over ? 'var(--bad)' : 'var(--accent)'}" opacity="${i === 6 ? 1 : .75}"/>`;
      svg += `<text x="${xpos + w / 2}" y="${H - pad - h - 6}" text-anchor="middle">${x.n}</text>`;
      svg += `<text x="${xpos + w / 2}" y="${H - 8}" text-anchor="middle">${i === 6 ? 'Today' : new Date(x.ds).toLocaleDateString(undefined, { weekday: 'short' })}</text>`;
      if (x.b) { const y = H - pad - (x.b / max) * (H - pad - 20); svg += `<line x1="${10 + i * bw}" x2="${10 + (i + 1) * bw}" y1="${y}" y2="${y}" stroke="var(--warn)" stroke-dasharray="5 4" stroke-width="2"/>`; }
    });
    $('chart7').innerHTML = svg;
    $('budget-legend').textContent = days.some(x => x.b) ? 'dashed line = budget' : '';
  }

  function renderHeat() {
    const counts = new Array(24).fill(0), from = dayKeyOffset(13);
    for (const t of S.puffs) if (t >= from) counts[new Date(t).getHours()]++;
    const max = Math.max(1, ...counts);
    $('heat').innerHTML = counts.map((c, h) => `<div title="${h}:00 to ${h}:59: ${c} puffs" style="background:${c ? `color-mix(in srgb, var(--accent) ${Math.round(12 + 88 * c / max)}%, transparent)` : ''}"></div>`).join('');
  }

  function renderHistory() {
    const first = S.puffs.length ? startOfDay(S.puffs[0]) : Date.now();
    const rows = [];
    for (let i = 0; i < 30; i++) {
      const ds = dayKeyOffset(i); if (ds < first && i > 0) break;
      rows.push({ ds, n: countDay(ds), b: budgetFor(ds) });
    }
    const max = Math.max(1, ...rows.map(r => r.n));
    $('history').innerHTML = rows.length ? rows.map(r => `<div class="hist-row"><span class="d">${i18nDay(r.ds)}</span>
      <span class="b"><div class="${r.b && r.n > r.b ? 'over' : ''}" style="width:${r.n / max * 100}%"></div></span>
      <span class="n">${r.n}${r.b ? '<small class="muted">/' + r.b + '</small>' : ''}</span></div>`).join('') : '<div class="empty">No puffs logged yet.</div>';
  }
  function i18nDay(ds) {
    if (ds === dayKeyOffset(0)) return 'Today';
    if (ds === dayKeyOffset(1)) return 'Yesterday';
    return new Date(ds).toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
  }

  /* ---------- settings ---------- */
  function openSettings() {
    $('s-budget').value = S.budget || ''; $('s-price').value = S.price || '';
    $('s-taper').checked = S.taper.on;
    $('s-tstart').value = S.taper.start; $('s-tgoal').value = S.taper.goal; $('s-tstep').value = S.taper.step; $('s-tdate').value = S.taper.date;
    $('s-notify').checked = S.notify;
    $('s-dayend').value = String(S.dayEnd || 23);
    $('taper-box').style.opacity = S.taper.on ? 1 : .5;
    $('dlg-settings').showModal();
  }
  $('s-taper').onchange = e => { $('taper-box').style.opacity = e.target.checked ? 1 : .5; };
  $('s-dayend').innerHTML = [18, 19, 20, 21, 22, 23, 24].map(h => `<option value="${h}">${h === 24 ? 'midnight' : hhmm(new Date(2026, 0, 1, h).getTime())}</option>`).join('');
  const posNum = id => { const v = +$(id).value; return Number.isFinite(v) && v > 0 ? v : null; };
  $('s-save').onclick = () => {
    const taperOn = $('s-taper').checked, tStart = posNum('s-tstart') || 0, tGoal = Math.max(0, +$('s-tgoal').value || 0);
    if (taperOn && !tStart) return toast('Taper mode needs a start budget above 0.');
    if (taperOn && tGoal > tStart) return toast('The goal budget should be lower than the start budget.');
    S.budget = posNum('s-budget') ? Math.round(posNum('s-budget')) : null; S.price = posNum('s-price');
    S.taper = { on: taperOn, start: tStart, goal: tGoal, step: posNum('s-tstep') || 0, date: $('s-tdate').value || isoDay(Date.now()) };
    S.notify = $('s-notify').checked; S.dayEnd = +$('s-dayend').value || 23;
    if (S.notify && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    save(); $('dlg-settings').close(); lastWarnLevel = 0; render();
  };
  $('s-cancel').onclick = () => $('dlg-settings').close();
  $('s-newdev').onclick = () => {
    const n = Math.round(posNum('s-newcount') || 0); if (!n) return toast('Enter the new device\'s starting puffs');
    S.devices.push({ start: Date.now(), count: n }); save(); $('dlg-settings').close(); render(); toast('New device started: ' + n.toLocaleString() + ' puffs');
  };
  $('s-export').onclick = () => download('puff-tracker-' + isoDay(Date.now()) + '.json', JSON.stringify(S, null, 2), 'application/json');
  $('s-import').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!data || !Array.isArray(data.puffs) || !Array.isArray(data.devices)) throw new Error('not a Puff Tracker export');
      S = Object.assign(blank(), data);
      S.puffs = S.puffs.filter(Number.isFinite).sort((a, b) => a - b);
      S.devices = S.devices.filter(d => d && Number.isFinite(d.start) && d.count > 0);
      S.resisted = (Array.isArray(S.resisted) ? S.resisted : []).filter(r => r && Number.isFinite(r.t)).sort((a, b) => a.t - b.t);
      if (!S.tags || typeof S.tags !== 'object') S.tags = {};
      delete S.sample; save(); render(); $('dlg-settings').close(); toast('Imported ' + S.puffs.length + ' puffs');
    } catch (err) { toast('Import failed: ' + err.message); }
    finally { e.target.value = ''; } // the same file can be picked again
  };
  $('s-wipe').onclick = async () => {
    if (!await FP.confirm('Erase all puffs, devices and settings on this device? This cannot be undone. Export first if you might want them back.', { ok: 'Erase everything', danger: true, title: 'Erase all data?' })) return;
    S = blank(); save(); $('dlg-settings').close(); render();
  };

  /* ---------- wire up ---------- */
  $('setup-go').onclick = () => {
    const n = Math.round(posNum('setup-count') || 0); if (!n) return toast('Enter how many puffs the device starts with');
    S.devices.push({ start: Date.now(), count: n });
    const b = posNum('setup-budget'); if (b) S.budget = Math.round(b);
    const p = posNum('setup-price'); if (p) S.price = p;
    save(); render();
  };
  $('presets').onclick = e => { const b = e.target.closest('[data-n]'); if (!b) return; $('setup-count').value = b.dataset.n; document.querySelectorAll('#presets button').forEach(x => x.classList.toggle('on', x === b)); };
  $('puff').onclick = logPuff;
  $('undo').onclick = undo;
  $('btn-settings').onclick = openSettings;
  document.addEventListener('keydown', e => {
    // Space on a focused button presses that button (the browser does it), so a focused +1 button never logs twice;
    // holding Space down logs one puff, not a stream of them.
    if (e.code !== 'Space' || e.target.closest('input,textarea,select,dialog,button,a,summary,label')) return;
    e.preventDefault(); if (!e.repeat) logPuff();
  });
  setInterval(() => { if (device() && !document.hidden) render(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

  // home-screen shortcut: index.html?action=puff
  const params = new URLSearchParams(location.search);
  // First run (or ?demo=1) on an empty tracker: three weeks of sample data that taper down, for a first look.
  // The flag stops it coming back once cleared; "Clear sample data" starts the tracker fresh.
  const SEEDED = KEY + '.sampleSeeded', first = !localStorage.getItem(SEEDED);
  if (first) localStorage.setItem(SEEDED, '1');
  $('btn-clear-sample').onclick = () => { S = blank(); save(); render(); toast('Sample data cleared. Set up your own device to start.'); };
  if (!S.puffs.length && (params.has('demo') || (first && !S.devices.length))) {
    const now = Date.now(); let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const S2 = blank(); S2.devices = [{ start: dayKeyOffset(21), count: 6000 }]; S2.budget = 120; S2.price = 1500;
    for (let d = 21; d >= 0; d--) {
      const ds = dayKeyOffset(d), n = Math.round(150 - (21 - d) * 2.6 + rnd() * 30 - 15);
      for (let i = 0; i < n; i++) {
        const t = ds + (8 + rnd() * 15) * 3600000; if (t > now) continue;
        S2.puffs.push(Math.floor(t)); if (rnd() < .25) S2.tags[Math.floor(t)] = ST.TAGS[Math.floor(rnd() * 5)];
      }
      for (let i = 0; i < 2; i++) if (rnd() < .6) { const t = ds + (9 + rnd() * 12) * 3600000; if (t < now) S2.resisted.push({ t: Math.floor(t) }); }
    }
    S2.puffs.sort((a, b) => a - b); S2.resisted.sort((a, b) => a.t - b.t);
    S2.sample = true; S = S2; save();
  }
  const b0 = budgetFor(dayKeyOffset(0)); const u0 = countDay(dayKeyOffset(0));
  lastWarnLevel = b0 ? (u0 >= b0 ? 2 : u0 >= 0.8 * b0 ? 1 : 0) : 0;
  render();
  if (params.get('action') === 'puff' && device()) { logPuff(); history.replaceState(null, '', location.pathname); }

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
})();
