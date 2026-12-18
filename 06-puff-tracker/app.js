/* Puff Tracker: local-only, offline PWA. */
(function () {
  const KEY = 'puff-tracker.v2';
  const DAY = 86400000;
  const $ = id => document.getElementById(id);
  const { toast, download } = window.FP;

  /* ---------- state ---------- */
  const blank = () => ({ devices: [], puffs: [], budget: null, taper: { on: false, start: 150, goal: 50, step: 10, date: isoDay(Date.now()) }, notify: true });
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
  function budgetFor(dayStart) {
    if (S.taper.on) {
      const t0 = new Date(S.taper.date + 'T00:00:00').getTime();
      const weeks = Math.max(0, Math.floor((dayStart - t0) / (7 * DAY)));
      return Math.max(+S.taper.goal || 0, (+S.taper.start || 0) - weeks * (+S.taper.step || 0));
    }
    return S.budget ? +S.budget : null;
  }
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
    S.puffs.push(Date.now()); save();
    const btn = $('puff'); btn.classList.remove('pop'); void btn.offsetWidth; btn.classList.add('pop');
    if (navigator.vibrate) navigator.vibrate(15);
    render();
    maybeWarn();
  }
  function undo() {
    if (!S.puffs.length) return toast('Nothing to undo');
    S.puffs.pop(); save(); render(); toast('Removed last puff');
  }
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

    const a = avg7();
    $('avg7').textContent = $('avg-day').textContent = a.toFixed(a < 10 ? 1 : 0);
    $('streak').textContent = b ? streak() : '-';
    if (a > 0 && left > 0) {
      const days = left / a; const when = new Date(Date.now() + days * DAY);
      $('runout').textContent = days < 1 ? 'today' : Math.round(days) + ' days';
      $('runout-sub').textContent = when.toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) + ' at your pace';
    } else { $('runout').textContent = '-'; $('runout-sub').textContent = 'at your pace'; }
    const g = longestGapToday(); $('gap').textContent = g ? dur(g) : '-';

    renderChart(); renderHeat(); renderHistory();
  }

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
    $('heat').innerHTML = counts.map((c, h) => `<div title="${h}:00 to ${h}:59: ${c} puffs" style="background:${c ? `rgba(79,209,197,${0.12 + 0.88 * c / max})` : ''}"></div>`).join('');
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
    $('s-budget').value = S.budget || '';
    $('s-taper').checked = S.taper.on;
    $('s-tstart').value = S.taper.start; $('s-tgoal').value = S.taper.goal; $('s-tstep').value = S.taper.step; $('s-tdate').value = S.taper.date;
    $('s-notify').checked = S.notify;
    $('taper-box').style.opacity = S.taper.on ? 1 : .5;
    $('dlg-settings').showModal();
  }
  $('s-taper').onchange = e => { $('taper-box').style.opacity = e.target.checked ? 1 : .5; };
  $('s-save').onclick = () => {
    S.budget = +$('s-budget').value || null;
    S.taper = { on: $('s-taper').checked, start: +$('s-tstart').value || 0, goal: +$('s-tgoal').value || 0, step: +$('s-tstep').value || 0, date: $('s-tdate').value || isoDay(Date.now()) };
    S.notify = $('s-notify').checked;
    if (S.notify && 'Notification' in window && Notification.permission === 'default') Notification.requestPermission();
    save(); $('dlg-settings').close(); lastWarnLevel = 0; render();
  };
  $('s-cancel').onclick = () => $('dlg-settings').close();
  $('s-newdev').onclick = () => {
    const n = +$('s-newcount').value; if (!n) return toast('Enter the new device\'s starting puffs');
    S.devices.push({ start: Date.now(), count: n }); save(); $('dlg-settings').close(); render(); toast('New device started: ' + n.toLocaleString() + ' puffs');
  };
  $('s-export').onclick = () => download('puff-tracker-' + isoDay(Date.now()) + '.json', JSON.stringify(S, null, 2), 'application/json');
  $('s-import').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      if (!Array.isArray(data.puffs) || !Array.isArray(data.devices)) throw new Error('not a Puff Tracker export');
      S = Object.assign(blank(), data); S.puffs.sort((a, b) => a - b); save(); render(); $('dlg-settings').close(); toast('Imported ' + S.puffs.length + ' puffs');
    } catch (err) { toast('Import failed: ' + err.message); }
  };
  $('s-wipe').onclick = () => {
    if (!confirm('Erase all puffs, devices and settings on this device? This cannot be undone.')) return;
    S = blank(); save(); $('dlg-settings').close(); render();
  };

  /* ---------- wire up ---------- */
  $('setup-go').onclick = () => {
    const n = +$('setup-count').value; if (!n) return toast('Enter how many puffs the device starts with');
    S.devices.push({ start: Date.now(), count: n });
    const b = +$('setup-budget').value; if (b) S.budget = b;
    save(); render();
  };
  $('puff').onclick = logPuff;
  $('undo').onclick = undo;
  $('btn-settings').onclick = openSettings;
  document.addEventListener('keydown', e => {
    if (e.code === 'Space' && !e.target.closest('input,textarea,dialog')) { e.preventDefault(); logPuff(); }
  });
  setInterval(() => { if (device() && !document.hidden) render(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });

  // home-screen shortcut: index.html?action=puff
  const params = new URLSearchParams(location.search);
  const b0 = budgetFor(dayKeyOffset(0)); const u0 = countDay(dayKeyOffset(0));
  lastWarnLevel = b0 ? (u0 >= b0 ? 2 : u0 >= 0.8 * b0 ? 1 : 0) : 0;
  render();
  if (params.get('action') === 'puff' && device()) { logPuff(); history.replaceState(null, '', location.pathname); }

  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
})();
