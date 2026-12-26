/* TenderBridge page: renders the workspace and sends every change through TBCore. */
(() => {
  'use strict';
  const C = window.TBCore, SEED = window.TBSeed, E = FP.esc, $ = id => document.getElementById(id);
  const KEY = 'tenderbridge.v1';
  const money = C.money;
  let s = load();
  let route = { view: 'today' };
  let tenderFilter = 'live', auditQ = '';

  /* ---------- storage ---------- */
  function load() { try { const x = JSON.parse(localStorage.getItem(KEY) || 'null'); if (x && x.v === 1) return C.upgrade(x); } catch (e) { /* fall through */ } return null; }
  let warnedFull = false;
  function save() {
    try { localStorage.setItem(KEY, JSON.stringify(s)); }
    catch (e) { if (!warnedFull) { warnedFull = true; FP.toast('This browser will not keep more data. Save a backup from Settings.', 6000); } }
  }
  function fresh() { s = SEED.build(); save(); }
  // first visit: the sample sits underneath, and a welcome asks whether to set up your own company (?demo=1 skips it)
  const firstRun = !s, demo = /[?&]demo=1\b/.test(location.search);
  if (!s) fresh();
  if (firstRun && !demo) { try { localStorage.setItem('fp-help-seen-tenderbridge', '1'); } catch (e) { /* storage blocked */ } setTimeout(welcome, 250); }

  /** Run a change, then save and redraw. Errors become a message, never a crash. */
  function act(fn, ok) {
    try { const r = fn(); save(); render(); if (ok) FP.toast(typeof ok === 'function' ? ok(r) : ok); return r; }
    catch (e) { save(); render(); FP.toast(e.message || String(e), 6000); return null; }
  }
  const me = () => C.user(s);
  const can = a => C.can(s, a);
  const uname = id => C.user(s, id).name;

  /* ---------- small view helpers ---------- */
  const term = (word, label) => '<button type="button" class="term" data-act="term" data-term="' + E(word) + '">' + E(label || word) + '</button>';
  const confChip = r => ['confirmed', 'corrected', 'added'].includes(r.status) ? '<span class="tag verified" title="Checked by a person">Checked by ' + E(r.reviewedBy || 'a person') + '</span>'
    : '<span class="conf ' + (r.conf >= 0.85 ? 'ok' : r.conf >= s.policy.reviewConfidence ? 'mid' : 'low') + '" title="How sure the reader is">' + Math.round(r.conf * 100) + '% sure</span>';
  const stClass = st => 'st st-' + st.toLowerCase().replace(/ /g, '-');
  const riskPill = r => '<span class="risk ' + r.risk + '">' + ({ high: 'High risk', medium: 'Watch', low: 'On track' })[r.risk] + '</span>';
  const when = iso => { if (!iso) return ''; const d = new Date(iso); return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) + ', ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false }); };
  const dayText = iso => iso ? new Date(iso.slice(0, 10) + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  const deadlineText = t => {
    if (!t.deadline) return { big: 'Not read from the document', small: 'Deadline not set' };
    const left = C.daysBetween(C.today(), t.deadline);
    return { big: dayText(t.deadline) + (t.deadline.length > 10 ? ' ' + t.deadline.slice(11) : ''), small: left < 0 ? 'Closed ' + (-left) + ' days ago' : left === 0 ? 'Closes today' : left + ' day' + (left === 1 ? '' : 's') + ' left' };
  };
  const empty = (icon, text, btn) => '<div class="empty"><span class="big">' + icon + '</span>' + text + (btn ? '<div style="margin-top:.8rem">' + btn + '</div>' : '') + '</div>';
  const DISCLAIMER = '<p class="disclaimer">TenderBridge helps you prepare and keep records. It does not guarantee a win, it is not legal or tax advice, and it never submits, signs or sends anything. You submit on the official portal and stay responsible for every declaration.</p>';
  function readFile(file) { return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = () => rej(r.error); r.readAsText(file); }); }

  /* ---------- form dialog ---------- */
  function ask(title, fields, { ok = 'Save', danger = false, intro = '' } = {}) {
    const d = $('dlg-form'); d.onclick = null;
    d.innerHTML = '<form method="dialog" autocomplete="off"><h2>' + E(title) + '</h2>' + (intro ? '<p class="muted">' + intro + '</p>' : '') +
      fields.map(f => '<label for="f-' + f.id + '">' + E(f.label) + '</label>' + (f.type === 'checks'
        ? '<div id="f-' + f.id + '" class="checks">' + (f.options.length ? f.options.map(o => '<label class="check-opt"><input type="checkbox" value="' + E(o[0]) + '"' + ((f.value || []).includes(o[0]) ? ' checked' : '') + '> ' + E(o[1]) + '</label>').join('') : '<span class="muted small">' + E(f.none || 'Nothing to pick') + '</span>') + '</div>'
        : f.type === 'select'
        ? '<select id="f-' + f.id + '">' + f.options.map(o => '<option value="' + E(o[0]) + '"' + (String(o[0]) === String(f.value) ? ' selected' : '') + (o[2] ? ' disabled' : '') + '>' + E(o[1]) + '</option>').join('') + '</select>'
        : f.type === 'textarea' ? '<textarea id="f-' + f.id + '" rows="' + (f.rows || 3) + '" placeholder="' + E(f.placeholder || '') + '">' + E(f.value || '') + '</textarea>'
          : f.type === 'file' ? '<input id="f-' + f.id + '" type="file" accept="' + E(f.accept || '') + '">'
            : '<input id="f-' + f.id + '" type="' + (f.type || 'text') + '" value="' + E(f.value == null ? '' : f.value) + '" placeholder="' + E(f.placeholder || '') + '"' + (f.step ? ' step="' + f.step + '"' : '') + '>') + (f.help ? '<small class="muted">' + f.help + '</small>' : '')).join('') +
      '<div class="row end"><button value="" class="ghost" type="button" data-x>Cancel</button><button value="ok" class="' + (danger ? 'danger' : 'primary') + '">' + E(ok) + '</button></div></form>';
    return new Promise(resolve => {
      let result = null;
      d.querySelector('[data-x]').onclick = () => d.close();
      d.querySelector('form').onsubmit = ev => { ev.preventDefault(); result = Object.fromEntries(fields.map(f => [f.id, f.type === 'file' ? $('f-' + f.id).files[0] || null : f.type === 'checks' ? Array.from($('f-' + f.id).querySelectorAll('input:checked')).map(i => i.value) : $('f-' + f.id).value.trim()])); d.close(); };
      d.onclose = () => resolve(result);
      d.showModal(); const first = d.querySelector('input,select,textarea'); if (first) first.focus();
    });
  }

  /** Saved answers, best matches first, filled from the profile, each with a Copy button. Copying is all it does. */
  function showAnswers(context, title) {
    const list = context ? C.suggestAnswers(s, context, 3) : [];
    const rest = s.library.filter(a => !list.includes(a));
    const d = $('dlg-form');
    const item = a => { const txt = C.fillAnswer(s, a.text); return '<div class="answer"><div class="row"><b>' + E(a.title) + '</b><span class="spacer"></span><button type="button" class="small primary" data-copy="' + a.id + '">Copy</button></div><textarea readonly rows="' + Math.min(9, txt.split('\n').length + 2) + '" id="ans-' + a.id + '" aria-label="' + E(a.title) + '">' + E(txt) + '</textarea></div>'; };
    d.innerHTML = '<form method="dialog"><h2>' + E(title) + '</h2><p class="muted small">Text you keep under Company, Saved answers. Your profile fills the details; words in [brackets] are yours to fill. Read every word before you use it: you sign what you submit.</p>' +
      (list.length ? '<h3>Looks related</h3>' + list.map(item).join('') : context ? '<p class="small">No saved answer looks related to this one.</p>' : '') +
      (rest.length ? '<details' + (list.length ? '' : ' open') + '><summary>' + (list.length ? 'All other saved answers' : 'All saved answers') + ' (' + rest.length + ')</summary>' + rest.map(item).join('') + '</details>' : s.library.length ? '' : '<p class="small muted">No saved answers yet. Add them under Company.</p>') +
      '<div class="row end"><button value="" class="ghost">Close</button></div></form>';
    d.onclick = async e => {
      const b = e.target.closest('[data-copy]'); if (!b) return; e.preventDefault();
      const ta = $('ans-' + b.dataset.copy);
      try { await navigator.clipboard.writeText(ta.value); C.useAnswer(s, b.dataset.copy); save(); FP.toast('Copied. Paste it into your bid document.'); }
      catch (err) { ta.focus(); ta.select(); FP.toast('Selected: press Ctrl+C to copy'); }
    };
    d.onclose = null; d.showModal();
  }

  /* ---------- routing ---------- */
  function go(view, extra) { route = Object.assign({ view }, extra || {}); const h = '#' + [view, route.id, route.tab].filter(Boolean).join('/'); if (location.hash !== h) history.pushState(null, '', h); render(); window.scrollTo(0, 0); }
  // each screen is a history entry: the browser's Back button returns to the previous screen, and a typed #link opens it
  const onHash = () => { const r = fromHash(), h = '#' + [r.view, r.id, r.tab].filter(Boolean).join('/'); if (h === '#' + [route.view, route.id, route.tab].filter(Boolean).join('/')) return; route = r; render(); window.scrollTo(0, 0); };
  window.addEventListener('popstate', onHash); window.addEventListener('hashchange', onHash);
  function fromHash() {
    const [v, id, tab] = location.hash.slice(1).split('/');
    if (v === 'tender' && id && C.tender(s, id)) return { view: 'tender', id, tab: tab || 'overview' };
    if (v === 'contract' && id && C.contract(s, id)) return { view: 'contract', id };
    return { view: ['today', 'find', 'tenders', 'company', 'contracts', 'money', 'insights', 'team'].includes(v) ? v : 'today' };
  }
  $('nav').onclick = e => { const b = e.target.closest('button[data-v]'); if (b) go(b.dataset.v); };
  $('as-user').onchange = e => { s.userId = e.target.value; save(); if (route.view === 'tender' && !C.canSeeTender(s, route.id)) route = { view: 'tenders' }; render(); FP.toast('Now acting as ' + me().name + ' (' + C.ROLES[me().role] + ')'); };

  function renderHeader() {
    $('company').textContent = s.company.name + (s.company.city ? ', ' + s.company.city : '');
    // one person: no "Acting as" switch to puzzle over
    const many = s.users.filter(u => !u.revoked).length > 1 || me().revoked;
    $('as-user').classList.toggle('hidden', !many); document.querySelector('label.who').classList.toggle('hidden', !many); $('as-user-note').classList.toggle('hidden', !many);
    $('as-user').innerHTML = s.users.map(u => '<option value="' + u.id + '"' + (u.id === s.userId ? ' selected' : '') + (u.revoked ? ' disabled' : '') + '>' + E(u.name + ' · ' + C.ROLES[u.role] + (u.revoked ? ' (removed)' : '')) + '</option>').join('');
    const needs = C.needsYou(s);
    const live = s.tenders.filter(t => ['Reviewing', 'Bidding', 'Ready'].includes(t.stage) && C.canSeeTender(s, t.id));
    const vaultBad = s.vault.filter(d => ['expired', 'expiring'].includes(C.docStatus(s, d).code)).length;
    const overdue = C.aging(s).rows.filter(r => r.daysLate > 0).length;
    const freshLeads = me().role === 'consultant' ? 0 : C.leadRows(s, 'new').filter(r => r.match.level === 'strong' && (r.match.daysLeft == null || r.match.daysLeft >= 0)).length;
    const counts = { today: needs.filter(n => n.sev === 'high').length, find: freshLeads, tenders: live.length, company: me().role === 'consultant' ? 0 : vaultBad, contracts: 0, money: me().role === 'consultant' ? 0 : overdue };
    document.querySelectorAll('[data-count]').forEach(b => { const n = counts[b.dataset.count]; b.textContent = n || ''; b.className = n && ['today', 'company', 'money'].includes(b.dataset.count) ? 'hot' : ''; });
    const active = route.view === 'tender' ? 'tenders' : route.view === 'contract' ? 'contracts' : route.view;
    document.querySelectorAll('#nav button').forEach(b => { b.classList.toggle('active', b.dataset.v === active); b.classList.toggle('hidden', me().role === 'consultant' && ['find', 'company', 'contracts', 'money', 'insights', 'team'].includes(b.dataset.v)); });
    const on = document.querySelector('#nav button.active'), nav = $('nav');
    if (on && nav.scrollWidth > nav.clientWidth) nav.scrollLeft = Math.max(0, on.offsetLeft - nav.offsetLeft - 40);
  }
  function render() {
    if (me().role === 'consultant' && ['find', 'company', 'contracts', 'contract', 'money', 'insights', 'team'].includes(route.view)) route = { view: 'tenders' };
    renderHeader();
    const main = $('main');
    main.innerHTML = ({ today: viewToday, find: viewFind, tenders: viewTenders, tender: viewTender, company: viewCompany, contracts: viewContracts, contract: viewContract, money: viewMoney, insights: viewInsights, team: viewTeam })[route.view]();
    // on a phone the tab strip scrolls: keep the open tab in view
    const strip = main.querySelector('.tabs[role=tablist]'), on = strip && strip.querySelector('.active');
    if (on && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = Math.max(0, on.offsetLeft - strip.offsetLeft - 24);
  }

  /* ---------- Today ---------- */
  function viewToday() {
    const live = s.tenders.filter(t => ['Reviewing', 'Bidding', 'Ready'].includes(t.stage) && C.canSeeTender(s, t.id));
    const soon = live.filter(t => t.deadline && C.daysBetween(C.today(), t.deadline) <= 7 && C.daysBetween(C.today(), t.deadline) >= 0);
    const needs = C.needsYou(s), ag = C.aging(s);
    const vaultBad = s.vault.filter(d => C.docStatus(s, d).code === 'expired').length;
    const cons = me().role === 'consultant';
    return (s.company.sample ? '<div class="note row"><span>This is a made-up company with four months of history. Try it as different people with <b>Acting as</b> (top right).</span><span class="spacer"></span><button class="primary small" data-act="data" data-cmd="start-own">Set up my company</button></div>' : '') +
      (cons ? '' : setupCard() + backupNote()) +
      '<h2 class="page">Good to see you, ' + E(me().name.split(' ')[0]) + '</h2><p class="sub">' + (needs.length ? needs.length + ' thing' + (needs.length > 1 ? 's' : '') + ' need attention, most urgent first.' : 'Nothing needs you right now.') + '</p>' +
      '<div class="kpi-row">' +
      kpi(live.length, 'Live tenders', live.length ? live.filter(t => t.stage === 'Bidding').length + ' being prepared' : 'Add one from My tenders', 'tenders') +
      kpi(soon.length, 'Closing within 7 days', soon.map(t => t.title.split(' - ')[0]).join(', ').slice(0, 40), 'tenders', soon.length > 0) +
      (cons ? '' : kpi(vaultBad, 'Expired documents', vaultBad ? 'These block bids' : 'All in date', 'company', vaultBad > 0) +
        kpi(money(ag.total), 'Waiting to be paid', ag.rows.filter(r => r.daysLate > 0).length + ' invoice(s) overdue', 'money', ag.rows.some(r => r.daysLate > 60))) +
      '</div>' +
      '<div class="grid two-col"><section class="card"><div class="section-title"><h3>Needs you now</h3></div>' +
      (needs.length ? needs.slice(0, 9).map(needRow).join('') + (needs.length > 9 ? '<p class="muted small">' + (needs.length - 9) + ' more lower-priority items.</p>' : '') : empty('✓', 'Nothing waiting. New deadlines, expiring documents and overdue payments appear here.')) + '</section>' +
      '<div class="stack-col">' + timelineCard() + '<section class="card"><div class="section-title"><h3>Live tenders</h3><span class="spacer"></span>' + (can('tender.create') ? '<button class="primary" data-act="add-tender">Add a tender</button>' : '') + '</div>' +
      (live.length ? live.sort(byDeadline).map(tenderCard).join('') : empty('📄', 'No live tenders. Add one: paste the text, or upload the PDF the buyer sent.')) + '</section></div></div>' + DISCLAIMER;
  }
  /** Getting started, for a real company until every step is done (or hidden). */
  function setupCard() {
    if (s.company.sample || s.setupHidden) return '';
    const st = C.setupSteps(s); if (st.done === st.total) return '';
    const next = st.steps.find(x => !x.done);
    return '<section class="card setup"><div class="section-title"><h3>Getting started: ' + st.done + ' of ' + st.total + ' done</h3><span class="spacer"></span><button class="ghost small" data-act="setup-hide">Hide</button></div>' +
      '<div class="progress"><i style="width:' + Math.round(st.done / st.total * 100) + '%"></i></div>' +
      '<ol class="steps">' + st.steps.map(x => '<li class="' + (x.done ? 'done' : x === next ? 'next' : '') + '"><i aria-hidden="true">' + (x.done ? '✓' : '') + '</i><div><b>' + E(x.label) + '</b><small>' + E(x.detail) + '</small></div>' + (x.done ? '' : '<button class="' + (x === next ? 'primary' : '') + ' small" data-act="' + x.act + '">' + (x === next ? 'Do this now' : 'Do it') + '</button>') + '</li>').join('') + '</ol>' +
      '<p class="tiny muted">The checks are only as good as what you fill in here: eligibility reads your turnover, past work and documents.</p></section>';
  }
  /** Data lives in this browser only: nudge for a backup once there is something worth keeping. */
  function backupNote() {
    if (s.company.sample || !s.tenders.length || me().role !== 'owner') return '';
    const days = s.lastBackup ? C.daysBetween(s.lastBackup.slice(0, 10), C.today()) : null;
    if (days !== null && days < 14) return '';
    return '<div class="banner warn row"><span><b>' + (days === null ? 'No backup yet' : 'Last backup ' + days + ' days ago') + '</b>Your tenders live only in this browser. Clearing the browser, or a new computer, loses them.</span><span class="spacer"></span><button data-act="data" data-cmd="backup">Save a backup</button></div>';
  }
  const TL_KIND = { bid: 'Bid deadline', meeting: 'Pre-bid', expiry: 'Expiry', milestone: 'Contract', invoice: 'Invoice due', msme: 'MSME 45 days', deposit: 'Guarantee', lead: 'Shortlisted' };
  function timelineCard() {
    const list = C.timeline(s, 30);
    return '<section class="card"><div class="section-title"><h3>Next 30 days</h3><span class="spacer"></span><span class="muted tiny">' + list.length + ' date' + (list.length === 1 ? '' : 's') + '</span> <button class="ghost small" data-act="ics" title="Every date in the next 90 days, with a reminder the day before (two days before a bid deadline)">Add to my calendar</button></div>' +
      (list.length ? '<ol class="tl">' + list.map(e => '<li class="tl-' + e.kind + '"><button data-act="open-need" data-ref="' + E(e.ref) + '" data-tab="' + E(e.tab) + '"><span class="tl-date"><b>' + E(new Date(e.date + 'T12:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })) + '</b><small>' + (e.days === 0 ? 'today' : 'in ' + e.days + ' d') + '</small></span><span class="tl-body"><span class="tl-kind">' + E(TL_KIND[e.kind] || e.kind) + (e.time ? ' · ' + E(e.time) : '') + '</span><span class="tl-label">' + E(e.label) + '</span>' + (e.detail ? '<small class="muted">' + E(e.detail) + '</small>' : '') + '</span></button></li>').join('') + '</ol>'
        : '<p class="muted small">Nothing dated in the next 30 days.</p>') + '</section>';
  }
  const byDeadline = (a, b) => (a.deadline || '9999').localeCompare(b.deadline || '9999');
  function kpi(v, label, sub, to, hot) { return '<button class="kpi' + (hot ? ' hot' : '') + '" data-act="nav" data-to="' + to + '"><b>' + E(v) + '</b><span>' + E(label) + '</span>' + (sub ? '<small>' + E(sub) + '</small>' : '') + '</button>'; }
  function needRow(n) {
    return '<div class="need sev-' + n.sev + '"><div><b>' + E(n.title) + '</b><p>' + E(n.detail) + '</p>' + (n.why ? '<p class="why"><span>Why it matters:</span> ' + E(n.why) + '</p>' : '') + '</div><button data-act="open-need" data-ref="' + E(n.ref) + '" data-tab="' + E(n.tab) + '">Open</button></div>';
  }
  function tenderCard(t) {
    const na = C.nextAction(s, t), dl = deadlineText(t);
    const sc = ['Reviewing', 'Bidding', 'Ready'].includes(t.stage) && me().role !== 'consultant' ? C.bidScore(s, t.id) : null;
    return '<button class="tcard risk-' + na.risk + '" data-act="open-tender" data-id="' + t.id + '"><span><span class="t-title">' + E(t.title) + '</span>' + (sc ? ' <span class="score-chip ' + sc.band + '" title="Bid score: ' + E(sc.summary) + '">' + sc.score + '/100</span>' : '') + '<br><span class="t-meta">' + E(t.buyer || 'Buyer not set') + ' · ' + E(C.CHANNELS[t.source.channel]) + ' · owner ' + E(uname(t.ownerId)) + '</span></span>' +
      '<span class="t-right"><b>' + E(dl.small) + '</b><br><span class="muted">' + E(dl.big) + '</span></span>' +
      '<span class="t-next">Next: <b>' + E(na.text) + '</b> <span class="muted">(' + E(na.who) + ')</span> ' + riskPill(na) + (na.why ? ' <span class="muted small">' + E(na.why) + '</span>' : '') + '</span></button>';
  }

  /* ---------- Find tenders ---------- */
  let leadFilter = 'open';
  function viewFind() {
    const w = s.watch, edit = can('tender.create');
    const counts = { open: C.leadRows(s, 'open').length, shortlisted: C.leadRows(s, 'shortlisted').length, dismissed: C.leadRows(s, 'dismissed').length, tracked: C.leadRows(s, 'tracked').length, all: s.leads.length };
    const rows = C.leadRows(s, leadFilter);
    const chips = list => list.length ? list.map(x => '<span class="chip">' + E(x) + '</span>').join(' ') : '<span class="muted">none</span>';
    return '<h2 class="page">Find tenders</h2><p class="sub">Copy a list of tenders from GeM, the central portal (CPPP), your state portal or an alert email, and paste it here. Each tender is picked out and sorted by how well it matches the words you watch for. TenderBridge never visits the portals or logs in for you.</p>' +
      '<div class="grid two-col"><section class="card"><div class="section-title"><h3>Words you watch for</h3><span class="spacer"></span>' + (edit ? '<button data-act="watch-edit">Change</button>' : '') + '</div>' +
      '<p class="small"><b>Look for:</b> ' + chips(w.keywords) + (s.company.products.length ? ' <span class="muted">and your products:</span> ' + chips(s.company.products) : '') + '</p>' +
      '<p class="small"><b>Skip anything with:</b> ' + chips(w.exclude) + '</p><p class="small"><b>States:</b> ' + (w.states.length ? chips(w.states) : '<span class="muted">any</span>') +
      (w.minValue || w.maxValue ? ' · <b>Value:</b> ' + (w.minValue ? 'from ' + money(w.minValue) : '') + (w.maxValue ? ' up to ' + money(w.maxValue) : '') : '') + '</p></section>' +
      '<section class="card"><h3>Where to copy lists from</h3><ul class="feed small">' + C.PORTALS.map(p => '<li><a href="' + E(p.url) + '" target="_blank" rel="noopener noreferrer">' + E(p.name) + ' ↗</a> <span class="muted">' + E(p.how) + '</span></li>').join('') +
      '<li class="muted">Paid alert services (by email or WhatsApp) work too: paste the alert text. A CSV with a "title" column (and buyer, closing date, value, state, link) also works.</li></ul></section></div>' +
      '<div class="row toolbar" style="margin-top:1rem">' + (edit ? '<button class="primary" data-act="lead-paste">Paste a list of tenders</button>' : '') + '<span class="spacer"></span>' +
      '<div class="tabs" style="margin:0;border:0">' + [['open', 'To look at'], ['shortlisted', 'Shortlisted'], ['tracked', 'Added'], ['dismissed', 'Not for us'], ['all', 'All']].map(([k, l]) => '<button class="' + (leadFilter === k ? 'active' : '') + '" data-act="lfilter" data-f="' + k + '">' + l + ' (' + counts[k] + ')</button>').join('') + '</div></div>' +
      (rows.length ? rows.map(leadCard).join('') + (s.leads.length ? '<p class="tiny muted">Download the list from Settings (Leads .csv).</p>' : '') : empty('🔎', s.leads.length ? 'Nothing in this list.' : 'No tenders yet. Open a portal above, search for what you sell, copy the results and paste them here.', edit && !s.leads.length ? '<button class="primary" data-act="lead-paste">Paste a list of tenders</button>' : ''));
  }
  const MATCH = { strong: 'Good match', possible: 'Possible match', weak: 'Weak match' };
  function leadCard({ lead: l, match: m }) {
    const left = m.daysLeft, edit = can('tender.create');
    const close = l.closing ? (left < 0 ? 'Closed' : left === 0 ? 'Closes today' : left + ' day' + (left === 1 ? '' : 's') + ' left') : 'Closing date not found';
    return '<div class="lead card lv-' + m.level + (l.status === 'dismissed' ? ' dim' : '') + '"><div class="lead-main"><div class="lead-title"><b>' + E(l.title) + '</b> <span class="match ' + m.level + '" title="Match score ' + m.score + ' of 100">' + MATCH[m.level] + '</span>' + (l.status !== 'new' ? ' <span class="pill tiny">' + E(C.LEAD_STATUS[l.status]) + '</span>' : '') + '</div>' +
      '<div class="t-meta">' + E([l.buyer, l.state && !(l.buyer || '').includes(l.state) ? l.state : '', l.ref, l.qty ? 'qty ' + l.qty : '', l.value ? C.shortMoney(l.value) : ''].filter(Boolean).join(' · ') || 'No buyer read') + '</div>' +
      '<div class="small muted">' + E(m.reasons.join('. ')) + '.' + (l.reason ? ' Note: ' + E(l.reason) : '') + '</div></div>' +
      '<div class="lead-side"><b class="' + (left != null && left >= 0 && left <= 3 ? 'warn' : '') + '">' + E(close) + '</b><span class="muted small">' + E(l.closing ? dayText(l.closing) + (l.closing.length > 10 ? ' ' + l.closing.slice(11) : '') : '') + '</span></div>' +
      '<div class="row lead-acts">' + (l.status === 'tracked' ? '<button data-act="open-tender" data-id="' + E(l.tenderId) + '">Open the tender</button>'
        : edit ? (left == null || left >= 0 ? '<button class="' + (m.level === 'strong' ? 'primary' : '') + '" data-act="lead-track" data-l="' + l.id + '">Add as a tender</button>' : '') + (l.status !== 'shortlisted' ? '<button data-act="lead-short" data-l="' + l.id + '">Shortlist</button>' : '') + (l.status !== 'dismissed' ? '<button class="ghost" data-act="lead-skip" data-l="' + l.id + '">Not for us</button>' : '') : '') +
      (l.url ? '<a class="btn ghost" href="' + E(l.url) + '" target="_blank" rel="noopener noreferrer">Open on the portal ↗</a>' : '') + '</div></div>';
  }

  /* ---------- Tenders list ---------- */
  function viewTenders() {
    const vis = s.tenders.filter(t => C.canSeeTender(s, t.id));
    const groups = { live: t => ['Reviewing', 'Bidding', 'Ready'].includes(t.stage), submitted: t => t.stage === 'Submitted', closed: t => ['Won', 'Lost', 'Disqualified', 'No bid', 'Cancelled'].includes(t.stage), all: () => true };
    const list = vis.filter(groups[tenderFilter]).sort(byDeadline);
    const samples = SEED.sampleTenders();
    return '<h2 class="page">My tenders</h2><p class="sub">Every tender you are working on, with its deadline, owner, next step and risk. To find new ones, use ' + (me().role === 'consultant' ? 'the list the owner shares with you.' : '<button class="link" data-act="nav" data-to="find">Find tenders</button>.') + '</p>' +
      '<div class="row toolbar">' + (can('tender.create') ? '<button class="primary" data-act="add-tender">Add a tender</button><details class="menu left"><summary class="btn">Try a sample tender ▾</summary><div class="menu-list">' + samples.map((x, i) => '<button data-act="add-sample" data-i="' + i + '">' + E(x.name) + '</button>').join('') + '</div></details>' : '') +
      '<span class="spacer"></span><div class="tabs" style="margin:0;border:0">' + [['live', 'Live'], ['submitted', 'Submitted'], ['closed', 'Closed'], ['all', 'All']].map(([k, l]) => '<button class="' + (tenderFilter === k ? 'active' : '') + '" data-act="tfilter" data-f="' + k + '">' + l + ' (' + vis.filter(groups[k]).length + ')</button>').join('') + '</div></div>' +
      (me().role === 'consultant' ? '<div class="note">You are an external consultant: you see only the tenders shared with you, and you cannot see prices, contracts or money.</div>' : '') +
      (list.length ? list.map(t => tenderCard(t).replace('</button>', '<span class="t-next"><span class="stage pill">' + E(t.stage) + '</span>' + (t.outcome ? ' <span class="muted small">' + E(C.OUTCOMES[t.outcome.result]) + ': ' + E(t.outcome.reason) + '</span>' : '') + '</span></button>')).join('') : empty('📄', tenderFilter === 'live' ? 'No live tenders. Add one with the button above.' : 'Nothing here yet.'));
  }

  /* ---------- Tender detail ---------- */
  const TABS = [['overview', 'Overview'], ['requirements', 'Requirements'], ['eligibility', 'Eligibility & decision'], ['workspace', 'Tasks'], ['pricing', 'Pricing'], ['submit', 'Submit'], ['changes', 'Versions & changes']];
  function viewTender() {
    const t = C.tender(s, route.id); if (!t) return empty('?', 'That tender is gone.');
    const tabs = TABS.filter(([k]) => !(k === 'pricing' && me().role === 'consultant'));
    const tab = tabs.some(x => x[0] === route.tab) ? route.tab : 'overview';
    const na = C.nextAction(s, t), dl = deadlineText(t);
    const main = mainAction(t, na);
    const v = C.latest(t);
    return '<button class="link back" data-act="nav" data-to="tenders">← All tenders</button>' +
      '<div class="row title-row"><h2 class="page">' + E(t.title) + '</h2><span class="spacer"></span>' + (can('tender.create') && C.canSeeTender(s, t.id) ? '<button class="ghost small" data-act="tender-edit" data-id="' + t.id + '">Edit details</button>' : '') + '</div><p class="sub">' + E(t.buyer || 'Buyer not set') + (t.ref ? ' · Ref ' + E(t.ref) : '') + ' · came by ' + E(C.CHANNELS[t.source.channel]) + ' on ' + E(dayText(t.source.receivedAt)) + ' · version ' + v.v + (v.kind === 'corrigendum' ? ' (after ' + term('Corrigendum', 'corrigendum') + ')' : '') + ' · <span class="pill stage">' + E(t.stage) + '</span></p>' +
      '<div class="facts"><div class="fact' + (t.deadline ? '' : ' risk-medium') + '"><span>Deadline</span><b>' + E(dl.small) + '</b><small class="muted">' + E(dl.big) + (can('req.edit') && C.canSeeTender(s, t.id) && ['Reviewing', 'Bidding', 'Ready'].includes(t.stage) ? ' <button class="link small" data-act="set-deadline" data-id="' + t.id + '">' + (t.deadline ? 'Change' : 'Set it') + '</button>' : '') + '</small></div>' +
      '<div class="fact"><span>Owner</span><b>' + E(uname(t.ownerId)) + '</b><small class="muted">' + E(C.ROLES[C.user(s, t.ownerId).role]) + '</small></div>' +
      '<div class="fact next risk-' + na.risk + '"><div><span>Next step · ' + riskPill(na) + '</span><b>' + E(na.text) + '</b><small class="muted">' + E(na.who) + (na.why ? ' · ' + E(na.why) : '') + '</small></div>' + (main ? '<button class="primary" data-act="tab" data-tab="' + main + '">' + E({ requirements: 'Check requirements', eligibility: 'Decide', workspace: 'Open tasks', pricing: 'Open pricing', submit: 'Open submission', changes: 'See changes', overview: 'Open' }[main]) + '</button>' : '') + '</div></div>' +
      (t.flags.length ? '<div class="flag-bad"><b>Instruction-like text found in this document:</b> "' + E(t.flags[0].text) + '". TenderBridge reads documents as plain text, so it changed nothing. If it looks deliberate, ask the buyer.</div>' : '') +
      '<div class="tabs" role="tablist">' + tabs.map(([k, l]) => '<button role="tab" class="' + (k === tab ? 'active' : '') + '" data-act="tab" data-tab="' + k + '">' + E(l) + tabBadge(t, k) + '</button>').join('') + '</div>' +
      ({ overview: tabOverview, requirements: tabRequirements, eligibility: tabEligibility, workspace: tabTasks, pricing: tabPricing, submit: tabSubmit, changes: tabChanges })[tab](t);
  }
  function tabBadge(t, k) {
    let n = 0;
    if (k === 'requirements') n = C.activeReqs(t).filter(r => r.status === 'extracted' && r.mandatory).length;
    if (k === 'workspace') n = t.tasks.filter(x => !['Approved', 'Submitted', 'Complete'].includes(x.status)).length;
    if (k === 'changes') n = t.amendments.filter(a => !a.acknowledged && a.changes.length).length;
    return n ? ' <span class="pill tiny">' + n + '</span>' : '';
  }
  function mainAction(t, na) {
    const x = na.text;
    if (/corrigendum/.test(x)) return 'changes';
    if (/^Check \d+ requirement/.test(x)) return 'requirements';
    if (/^Decide/.test(x)) return 'eligibility';
    if (/supplier prices|price approved/.test(x)) return me().role === 'consultant' ? 'workspace' : 'pricing';
    if (/^Finish/.test(x)) return 'workspace';
    if (/readiness|Submit|Portal|result/.test(x)) return 'submit';
    return null;
  }

  function tabOverview(t) {
    const el = C.eligibility(s, t.id), reqs = C.activeReqs(t).filter(r => r.status !== 'removed');
    const get = k => C.reqByKey(t, k);
    const key = [['bid_due', 'Deadline'], ['emd', 'EMD'], ['turnover_min', 'Turnover needed'], ['experience_min', 'Experience needed'], ['delivery_period', 'Delivery'], ['payment_terms', 'Payment'], ['penalty_ld', 'Late penalty']].map(([k, l]) => { const r = get(k); return r ? '<span>' + (k === 'emd' ? term('EMD') : k === 'penalty_ld' ? 'Late penalty (' + term('LD') + ')' : E(l)) + '</span><span>' + E(r.display) + '</span>' : ''; }).join('');
    const live = ['Reviewing', 'Bidding', 'Ready'].includes(t.stage);
    const decision = t.decision ? '<p class="small" style="margin-top:.7rem"><b>Decision:</b> ' + (t.decision.choice === 'bid' ? 'Bid' : 'No bid') + ' · ' + E(t.decision.rationale) + ' <span class="muted">(' + E(t.decision.by) + ', ' + E(dayText(t.decision.at)) + ')</span></p>' : '<p class="muted small" style="margin-top:.7rem">No bid / no-bid decision yet.</p>';
    const ld = me().role !== 'consultant' && t.pricing.lines.length ? C.ldRisk(t) : null;
    return '<div class="grid two-col"><section class="card"><h3>At a glance</h3><div class="kv">' + (key || '<span class="muted">No key terms read yet.</span><span></span>') + '</div>' +
      '<p class="small muted" style="margin-top:.7rem">' + reqs.length + ' requirements read from the tender, ' + reqs.filter(r => ['confirmed', 'corrected', 'added'].includes(r.status)).length + ' checked by a person.</p>' +
      (el.risks.length || (ld && ld.worst) ? '<h3 style="margin-top:.9rem">Commercial risks</h3><ul class="feed">' + el.risks.map(r => '<li><b>' + E(r.label) + ':</b> ' + E(r.risk) + '</li>').join('') +
        (ld && ld.worst ? '<li><b>Worst-case late penalty:</b> ' + money(ld.worst) + ' (' + ld.capPct + '% of the quote)' + (ld.marginLeft < 0 ? ' is more than your margin of ' + money(ld.marginAmt) + ': a long delay turns this bid into a loss.' : ', leaving ' + money(ld.marginLeft) + ' of margin.') + '</li>' : '') + '</ul>' : '') +
      '</section>' + (live ? readinessCard(t, decision) : '<section class="card"><h3>Where it stands</h3><div class="banner ' + el.level + '"><b>Eligibility: ' + E(el.verdict) + '</b>' + E(C.eligibilitySummary(el).text) + '</div>' + decision + taskBars(t) + '</section>') +
      '</div>' + (t.outcome ? '<div class="card"><h3>Result: ' + E(C.OUTCOMES[t.outcome.result]) + '</h3><p>' + E(t.outcome.reason) + (t.outcome.ourRank ? ' · our rank ' + E(t.outcome.ourRank) : '') + (t.outcome.l1Price ? ' · ' + term('L1') + ' price ' + money(t.outcome.l1Price) : '') + '</p></div>' : '');
  }

  /** Tasks: done (work finished) and approved (second person agreed), shown as two layers of one bar. */
  function taskBars(t) {
    const n = t.tasks.length; if (!n) return '';
    const done = t.tasks.filter(k => ['Review required', 'Approved', 'Submitted', 'Complete'].includes(k.status)).length, ok = t.tasks.filter(k => ['Approved', 'Submitted', 'Complete'].includes(k.status)).length;
    return '<p class="small" style="margin:.7rem 0 .2rem">Tasks: <b>' + done + '</b> of ' + n + ' done · <b>' + ok + '</b> approved</p><div class="progress two" role="img" aria-label="' + done + ' of ' + n + ' tasks done, ' + ok + ' approved"><i class="ap" style="width:' + (ok / n * 100) + '%"></i><i class="dn" style="width:' + ((done - ok) / n * 100) + '%"></i></div>' +
      '<p class="legend tiny" style="margin:.1rem 0 0"><span><span class="sw ap"></span>approved</span><span><span class="sw dn"></span>done, waiting for review</span><span><span class="sw"></span>still open</span></p>';
  }
  function readinessCard(t, decision) {
    const r = C.readinessChecklist(s, t.id), cons = me().role === 'consultant';
    const icon = { ok: '✓', warn: '!', bad: '✕' };
    return '<section class="card"><h3>Ready to submit?</h3>' +
      '<div class="ready-sum rs-' + (r.left ? (r.items.some(i => i.state === 'bad') ? 'bad' : 'warn') : 'ok') + '"><b>' + E(r.summary) + '</b></div>' +
      r.items.map(i => {
        const hidden = cons && ['prices', 'approval'].includes(i.key);
        const tab = cons && i.tab === 'pricing' ? null : i.tab;
        return '<div class="rc rc-' + i.state + '"><i aria-hidden="true">' + icon[i.state] + '</i><div><b>' + E(i.label) + '</b><small>' + E(hidden ? 'The owner and finance handle prices.' : i.detail) + '</small>' +
          (i.next && !hidden ? (tab ? '<button class="link small" data-act="tab" data-tab="' + tab + '">' + E(i.next) + ' →</button>' : '<small class="muted">' + E(i.next) + '</small>') : '') + '</div></div>';
      }).join('') + taskBars(t) + decision + '</section>';
  }

  const CAT = { deadline: 'Dates', eligibility: 'Who can bid (eligibility)', emd: 'Money to put up', scope: 'What to supply', payment: 'Payment', penalty: 'Penalties', form: 'Forms to fill', submission: 'Submission rules' };
  function tabRequirements(t) {
    const reqs = C.activeReqs(t);
    const edit = can('req.edit') && C.canSeeTender(s, t.id);
    const unchecked = reqs.filter(r => r.status === 'extracted' && r.conf >= 0.85 && !r.ambiguous).length;
    const order = ['deadline', 'eligibility', 'emd', 'scope', 'form', 'payment', 'penalty', 'submission'];
    const groups = order.map(c => [c, reqs.filter(r => (r.cat || 'submission') === c)]).filter(([, l]) => l.length);
    const v = C.latest(t);
    const unclear = C.prebidRows(s, t.id).length;
    return (unclear ? '<div class="banner warn noprint"><b>' + unclear + ' unclear clause' + (unclear > 1 ? 's' : '') + ' to ask the buyer</b>Most tenders take written questions before the pre-bid meeting, in a table with the clause, page and the clarification sought. ' +
        'Download the drafted table, edit it, send it, then record the reply on each clause ("Resolve").<div class="row" style="margin-top:.4rem"><button data-act="csv-prebid" data-id="' + t.id + '">Pre-bid query table .csv</button></div></div>' : '') +
      '<div class="row toolbar">' + (edit && unchecked ? '<button class="primary" data-act="confirm-high" data-id="' + t.id + '">Confirm ' + unchecked + ' clear, high-confidence items</button>' : '') +
      (edit ? '<button data-act="add-req" data-id="' + t.id + '">Add a missed requirement</button>' : '') + (edit && AI.enabled ? '<button data-act="ai-read" data-id="' + t.id + '">Read again with AI</button>' : '') + '</div>' +
      '<div class="legend"><span><span class="tag verified">Checked</span> a person confirmed it</span><span><span class="conf ok">92% sure</span> read by rules, not yet checked</span><span><span class="tag ai">AI draft</span> suggested by AI, check it</span><span><span class="tag assumed">Unclear</span> needs a person or the buyer</span></div>' +
      (reqs.length ? groups.map(([c, list]) => '<div class="group-title">' + E(CAT[c] || c) + '</div>' + list.map(r => reqRow(t, r, edit)).join('')).join('') : empty('🔎', 'No requirements found. The text may be a scan. Add the key ones by hand with the clause they come from.')) +
      '<details class="card" style="margin-top:1rem"><summary>Original text of version ' + v.v + ' · ' + E(v.fileName) + ' · checksum ' + E(v.checksum) + '</summary><p class="small muted">This text is stored as received and never changed. Corrections are kept beside it.</p><pre class="doctext">' + E(v.text) + '</pre></details>';
  }
  function reqRow(t, r, edit) {
    const tags = (r.aiOnly ? '<span class="tag ai">AI draft</span>' : '') + (r.ambiguous && !r.ambiguousNote ? '<span class="tag assumed">Unclear</span>' : '') + (r.mandatory ? '' : '<span class="tag plain">Info</span>') + (r.status === 'removed' ? '<span class="tag plain">Not a requirement</span>' : '') + (r.risk ? '<span class="tag unverified">' + E(r.risk) + '</span>' : '');
    return '<div class="req' + (r.status === 'removed' ? ' removed' : '') + '"><div><div class="r-head"><span class="r-label">' + labelWithTerms(r.label) + '</span>' + confChip(r) + tags + '</div>' +
      '<div class="r-value">' + E(r.display) + '</div>' +
      (r.original ? '<div class="small muted">Read as "' + E(r.original.display) + '", corrected by ' + E(r.reviewedBy) + (r.note ? ': ' + E(r.note) : '') + '</div>' : '') +
      (r.note && !r.original ? '<div class="small muted">' + E(r.note) + '</div>' : '') +
      (r.ambiguous ? '<div class="amb' + (r.ambiguousNote ? ' done' : '') + '">' + (r.ambiguousNote ? 'Was unclear. ' + E(r.ambiguousBy) + ' noted: ' + E(r.ambiguousNote) : '⚠ ' + E(r.ambiguous) + ' Ask at the ' + term('Pre-bid meeting', 'pre-bid meeting') + ' or get legal advice if it decides eligibility.') + '</div>' : '') +
      (r.method !== 'rules' && r.method !== 'person' ? '<div class="tiny muted">' + E(r.method) + '</div>' : '') +
      (edit && r.status !== 'removed' ? '<div class="row r-acts">' + (r.status === 'extracted' ? '<button data-act="req-confirm" data-id="' + t.id + '" data-r="' + r.id + '">Looks right</button>' : '') + '<button data-act="req-correct" data-id="' + t.id + '" data-r="' + r.id + '">Correct it</button>' + (r.ambiguous && !r.ambiguousNote ? '<button data-act="req-amb" data-id="' + t.id + '" data-r="' + r.id + '">Record our reading</button>' : '') + '<button class="ghost" data-act="req-remove" data-id="' + t.id + '" data-r="' + r.id + '">Not a requirement</button></div>' : '') +
      '</div><blockquote class="src"><cite>Source · page ' + E(r.page || '?') + (r.section ? ' · ' + E(r.section) : '') + ' · v' + E(r.version) + '</cite>' + E(r.clause) + '</blockquote></div>';
  }
  const labelWithTerms = l => E(l).replace(/\bEMD\b/, term('EMD')).replace(/\(LD\)/, '(' + term('LD') + ')').replace(/\(PBG\)/, '(' + term('PBG') + ')');

  function tabEligibility(t) {
    const el = C.eligibility(s, t.id);
    const canDecide = can('decision.make') && C.canSeeTender(s, t.id) && ['Reviewing', 'Bidding'].includes(t.stage);
    const sum = C.eligibilitySummary(el);
    const blockNote = i => {
      if (i.result !== 'expired' || !i.docId) return '';
      const all = C.tendersBlockedByDoc(s, i.docId), others = all.filter(x => x.id !== t.id);
      return '<div class="small bad">' + (others.length ? 'The same document also blocks ' + others.length + ' other live tender' + (others.length > 1 ? 's' : '') + ': ' + E(others.map(x => x.title.split(' - ')[0]).join(', ')) + '. One renewal fixes ' + all.length + '.' : 'Only this live tender needs it right now.') + '</div>';
    };
    return '<div class="banner ' + el.level + '"><b>' + E(el.verdict) + '</b>' + (sum.text ? '<span class="elig-sum">' + E(sum.text) + '.</span> ' : '') + 'Checked against your company profile and the document vault on ' + dayText(C.today()) + '. ' + (el.level === 'ok' ? 'This is a checklist, not a guarantee: read the tender yourself before bidding.' : 'Fix what is red or amber, or decide not to bid.') + '</div>' +
      '<div class="grid two-col"><section class="card"><h3>Each rule</h3>' + (el.items.length ? el.items.map(i => '<div class="elig"><span class="res ' + i.result + '">' + E(C.RESULT[i.result]) + '</span><div><b>' + labelWithTerms(i.label) + '</b><div class="small">' + E(i.why) + '</div>' + blockNote(i) +
        (i.docId && me().role !== 'consultant' ? '<button class="link small" data-act="nav" data-to="company">Open ' + E((C.vdoc(s, i.docId) || {}).title || 'document') + '</button> ' : '') +
        '<details class="small"><summary>Clause, page ' + E(i.page || '?') + '</summary><blockquote class="src">' + E(i.clause) + '</blockquote></details></div></div>').join('') : '<p class="muted">No eligibility clauses were read. Check the Requirements tab.</p>') + '</section>' +
      '<section class="card"><h3>Bid or no bid?</h3>' + (me().role !== 'consultant' ? scoreBlock(t) : '') + (t.decision ? decisionView(t) + (canDecide && t.stage === 'Reviewing' ? '' : '') : canDecide ? decisionForm(t, el) : '<p class="muted">The owner or the bid manager decides.</p>') +
      (el.risks.length ? '<h3 style="margin-top:1rem">Risks to weigh</h3><ul class="feed">' + el.risks.map(r => '<li><b>' + E(r.label) + ':</b> ' + E(r.risk) + '</li>').join('') + '</ul>' : '') + '</section></div>';
  }
  /** Six weighted checks in one number, each with its reason. A decision aid: it never predicts a win. */
  function scoreBlock(t) {
    const sc = C.bidScore(s, t.id);
    return '<div class="score ' + sc.band + '"><div class="score-head"><b class="score-num">' + sc.score + '<small>/100</small></b><span><b>' + E(sc.label) + '</b><br><span class="tiny muted">Bid score from eligibility, fit, time, margin, the buyer\'s payment record and the money tied up. It helps decide; it does not predict a win.</span></span></div>' +
      '<ul class="score-rows">' + sc.factors.map(f => '<li><span>' + E(f.label) + '</span><span class="track"><i class="' + (f.points / f.max >= 0.7 ? 'ok' : f.points / f.max >= 0.5 ? 'mid' : 'low') + '" style="width:' + Math.round(f.points / f.max * 100) + '%"></i></span><b>' + f.points + '/' + f.max + '</b><small class="muted">' + E(f.note) + '</small></li>').join('') + '</ul></div>';
  }
  function decisionView(t) {
    const d = t.decision;
    return '<div class="banner ' + (d.choice === 'bid' ? 'ok' : 'warn') + '"><b>' + (d.choice === 'bid' ? 'Decided to bid' : 'Decided not to bid') + '</b>' + E(d.rationale) + '</div><p class="small muted">By ' + E(d.by) + ' (' + E(C.ROLES[d.role] || d.role) + ') on ' + E(dayText(d.at)) + '. Eligibility at that time: ' + E(d.eligibility.verdict) + '. Effort estimate ' + E(d.effortHours) + ' hours.' + (d.override ? ' Override: ' + E(d.override) : '') + '</p>';
  }
  function decisionForm(t, el) {
    return '<form data-form="decide" data-id="' + t.id + '"><div class="choice"><label><input type="radio" name="choice" value="bid" checked> Bid</label><label><input type="radio" name="choice" value="no_bid"> No bid</label></div>' +
      '<label for="d-why">Why, in one line</label><input id="d-why" name="rationale" placeholder="Core product, eligible, buyer pays on time">' +
      '<label for="d-hours">Effort estimate (hours, optional)</label><input id="d-hours" name="effortHours" type="number" min="0">' +
      (el.hard ? '<div class="banner bad" style="margin-top:.8rem"><b>A hard rule is not met</b>' + E(el.items.filter(i => i.hard).map(i => i.label + ': ' + i.why).join(' ')) + (can('decision.override') ? ' To bid anyway, say why (for example, a consortium partner covers it).' : ' Only the owner can decide to bid anyway.') + '</div>' + (can('decision.override') ? '<label for="d-ov">Reason to bid anyway</label><input id="d-ov" name="override">' : '') : '') +
      '<div class="row end"><button class="primary">Record decision</button></div><p class="tiny muted">Choosing Bid creates a task for every document, form and the EMD, owned by ' + E(uname(t.ownerId)) + '.</p></form>';
  }

  function tabTasks(t) {
    if (!t.decision || t.decision.choice !== 'bid') return empty('🗂', t.decision ? 'This tender is marked No bid.' : 'Tasks appear once you decide to bid.', t.decision ? '' : '<button class="primary" data-act="tab" data-tab="eligibility">Go to the decision</button>');
    const done = t.tasks.filter(k => ['Approved', 'Submitted', 'Complete'].includes(k.status)).length;
    const mineOnly = me().role === 'consultant';
    return '<p class="small">' + done + ' of ' + t.tasks.length + ' tasks approved. A task goes <span class="' + stClass('In progress') + '">In progress</span> → <span class="' + stClass('Review required') + '">Review required</span> → <span class="' + stClass('Approved') + '">Approved</span> (by someone else). Expired documents cannot be attached.</p><div class="progress"><i style="width:' + Math.round(done / Math.max(1, t.tasks.length) * 100) + '%"></i></div>' +
      t.tasks.slice().sort((a, b) => TASK_ORDER.indexOf(a.status) - TASK_ORDER.indexOf(b.status) || (a.due || '9').localeCompare(b.due || '9')).map(k => taskRow(t, k, mineOnly)).join('');
  }
  const TASK_ORDER = ['Review required', 'Needs evidence', 'In progress', 'Not started', 'Approved', 'Submitted', 'Complete'];
  const NEXT_LABEL = { 'In progress': 'Start', 'Needs evidence': 'Mark: needs a document', 'Review required': 'Send for review', 'Approved': 'Approve', 'Submitted': 'Mark submitted', 'Complete': 'Complete' };
  function taskRow(t, k, mineOnly) {
    const ev = k.evidence.map(e => { const d = C.vdoc(s, e.docId); const st = d ? C.docStatus(s, d) : { code: 'missing', label: '' }; return '<span class="tag ' + (st.code === 'expired' ? 'unverified' : 'verified') + '">' + E((d || {}).title || '?') + ' v' + e.v + (st.code === 'expired' ? ' · now expired: renew it' : '') + '</span>'; }).join(' ');
    const nexts = (C.FLOW[k.status] || []).filter(x => !(x === 'Approved' && !can('task.approve')) && x !== 'Submitted');
    const people = s.users.filter(u => !u.revoked);
    const editable = can('task.edit') && C.canSeeTender(s, t.id);
    const r = t.requirements.find(x => x.id === k.reqId);
    const sug = editable && !k.needsEvidence && !['Approved', 'Submitted', 'Complete'].includes(k.status) ? C.suggestAnswers(s, k.title + ' ' + (r ? r.label + ' ' + r.clause : ''), 3).length : 0;
    return '<div class="task"><div class="k-head"><span class="k-title">' + labelWithTerms(k.title) + '</span><span class="' + stClass(k.status) + '">' + E(k.status) + '</span></div>' +
      '<div class="k-meta"><span>Owner ' + (editable && !mineOnly ? '<select data-act-change="task-owner" data-id="' + t.id + '" data-k="' + k.id + '" aria-label="Owner">' + people.map(u => '<option value="' + u.id + '"' + (u.id === k.ownerId ? ' selected' : '') + '>' + E(u.name) + '</option>').join('') + '</select>' : '<b>' + E(uname(k.ownerId)) + '</b>') + '</span>' +
      (k.due ? '<span>Due ' + E(dayText(k.due)) + '</span>' : '') + (k.needsEvidence ? '<span>Needs: ' + E(C.DOC_TYPES[k.docType] || 'a document') + '</span>' : '') + '</div>' +
      (ev ? '<div class="k-meta">Evidence: ' + ev + '</div>' : '') +
      (k.history.length && k.history[k.history.length - 1].note ? '<div class="tiny muted">' + E(k.history[k.history.length - 1].by) + ': ' + E(k.history[k.history.length - 1].note) + '</div>' : '') +
      (editable ? '<div class="row k-acts">' + (k.needsEvidence && !['Approved', 'Submitted', 'Complete'].includes(k.status) ? '<button data-act="task-evidence" data-id="' + t.id + '" data-k="' + k.id + '">Attach document</button>' : '') +
        nexts.map(x => '<button class="' + (x === 'Approved' || x === 'Review required' ? 'primary' : '') + '" data-act="task-move" data-id="' + t.id + '" data-k="' + k.id + '" data-to="' + E(x) + '">' + E(NEXT_LABEL[x] || x) + '</button>').join('') + (sug ? '<button class="ghost" data-act="answers" data-id="' + t.id + '" data-k="' + k.id + '">Saved answers (' + sug + ')</button>' : '') + '</div>' : '') + '</div>';
  }

  function tabPricing(t) {
    const p = t.pricing, sh = C.priceSheet(p), edit = can('pricing.edit');
    const needs = C.approvalNeeds(s, t);
    const basisTag = l => l.basis === 'written' || l.basis === 'past' ? '<span class="tag verified">' + E(C.BASIS[l.basis]) + '</span>' : l.basis === 'verbal' ? '<span class="tag unverified">Verbal: unverified</span>' : '<span class="tag assumed">Our estimate</span>';
    const rk = C.pricingRisks(s, t), ap = rk.approval, bench = C.priceBenchmark(s, t.id);
    return '<p class="legend"><span><span class="tag verified">Written</span> backed by a document</span><span><span class="tag assumed">Our estimate</span> your assumption</span><span><span class="tag unverified">Verbal</span> said on a call: get it in writing</span></p>' +
      (ap.stale ? '<div class="banner bad"><b>The approval covers an older amount</b>' + E(ap.text) + ' Get ' + money(ap.quote) + ' approved again before you submit.</div>' : p.stale ? '<div class="banner warn"><b>Approve again</b>' + E(p.stale) + '</div>' : '') +
      '<div class="grid two-col"><section class="card"><div class="section-title"><h3>Costs</h3><span class="spacer"></span>' + (edit ? '<button data-act="price-line" data-id="' + t.id + '">Add cost line</button>' : '') + '</div>' +
      (p.lines.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Unit cost</th><th class="num">Amount</th></tr></thead><tbody>' +
        p.lines.map(l => '<tr><td>' + E(l.item) + (l.gstPct != null ? ' <span class="tiny muted">GST ' + E(l.gstPct) + '%</span>' : '') + '<br>' + basisTag(l) + (l.supplier ? ' <span class="tiny muted">' + E(l.supplier) + '</span>' : '') + (l.basis === 'verbal' && edit ? '<br><button class="link small" data-act="price-confirm" data-id="' + t.id + '" data-l="' + l.id + '">Supplier sent it in writing</button>' : '') +
          (edit ? '<br><button class="link small" data-act="price-edit" data-id="' + t.id + '" data-l="' + l.id + '">Change</button> · <button class="link small" data-act="price-remove" data-id="' + t.id + '" data-l="' + l.id + '">Remove</button>' : '') + '</td><td class="num">' + E(l.qty) + (l.unit ? ' <span class="tiny muted">' + E(l.unit) + '</span>' : '') + '</td><td class="num">' + money(l.unitCost) + '</td><td class="num">' + money(l.qty * l.unitCost) + '</td></tr>').join('') +
        '</tbody></table></div>' : empty('₹', 'No costs yet. Add what each item costs you, and say where the number comes from.')) +
      '<details class="fold" ' + (p.lines.length ? '' : 'open') + '><summary>Assumptions <span class="muted">freight, GST, margin, EMD cost</span></summary>' +
      '<form data-form="pricing" data-id="' + t.id + '"><div class="fields">' +
      [['freight', 'Freight ₹'], ['otherCosts', 'Other costs ₹ (installation, overheads)'], ['gstPct', 'GST % (assumed)'], ['marginPct', 'Margin % on cost'], ['emdAmount', 'EMD amount ₹'], ['bgCommissionPct', 'Bank guarantee fee % a year'], ['interestPct', 'Interest on locked money % a year'], ['emdMonths', 'EMD held for (months)']].map(([k, l]) => '<div><label for="p-' + k + '">' + E(l) + '</label><input id="p-' + k + '" name="' + k + '" type="number" step="any" min="0" value="' + E(p[k]) + '"' + (edit ? '' : ' disabled') + '></div>').join('') +
      '<div><label for="p-emdMode">EMD paid by</label><select id="p-emdMode" name="emdMode"' + (edit ? '' : ' disabled') + '>' + [['bg', 'Bank guarantee'], ['online', 'Online payment / DD'], ['exempt', 'Exempt (MSE)']].map(([v, l]) => '<option value="' + v + '"' + (p.emdMode === v ? ' selected' : '') + '>' + l + '</option>').join('') + '</select></div></div>' +
      (edit ? '<div class="row end"><button>Save assumptions</button></div>' : '') + '<p class="tiny muted">GST is your assumption: confirm the rate with your accountant. TenderBridge never looks up or invents market prices.</p></form></details></section>' +
      '<section class="card"><h3>Price</h3><div class="calc"><span>Materials</span><span>' + money(sh.material) + '</span><span>Freight</span><span>' + money(sh.freight) + '</span><span>Other costs</span><span>' + money(sh.otherCosts) + '</span><span>Cost of the ' + term('EMD') + ' (' + E(p.emdMode === 'bg' ? 'bank guarantee fee' : p.emdMode === 'online' ? 'money locked' : 'exempt') + ')</span><span>' + money(sh.emdCost) + '</span>' +
      '<span class="sum">Total cost</span><span class="sum">' + money(sh.cost) + '</span><span>Margin ' + E(p.marginPct) + '%</span><span>' + money(sh.marginAmt) + '</span><span>Price before GST</span><span>' + money(sh.priceEx) + '</span><span>' + (sh.mixedGst ? 'GST by item (about ' + E(sh.gstRatePct) + '% overall, assumed)' : 'GST ' + E(p.gstPct) + '% (assumed)') + '</span><span>' + money(sh.gst) + '</span></div>' +
      '<p style="margin-top:.6rem">Quote <span class="quote">' + money(sh.quote) + '</span></p>' +
      (p.lines.length ? '<details class="fold" open><summary>What if? <span class="muted">sensitivity</span></summary>' + (rk.sensitivity ? '<p class="small">' + E(rk.sensitivity) + '</p>' : '') + (bench.text ? '<p class="small"><b>Your past results:</b> ' + E(bench.text) + ' <button class="link small" data-act="nav" data-to="insights">See them</button></p>' : '') + '<table class="tbl"><tbody>' + sh.scenarios.map(x => '<tr><td>' + E(x.label) + '</td><td class="num">' + money(x.quote) + '</td><td class="num ' + (x.marginPct < 5 ? 'bad' : '') + '">' + x.marginPct + '% margin</td></tr>').join('') + '</tbody></table><p class="tiny muted">Margin here is the share of the price before GST that you keep: ' + E(p.marginPct) + '% on cost is ' + sh.scenarios[0].marginPct + '% of the price.</p></details>' : '') +
      (p.lines.length ? boqBlock(t) + riskBlock(rk) : '') +
      '<h3 style="margin-top:1rem">Approval</h3>' + approvalBlock(t, sh, needs) + '</section></div>';
  }
  /** The rate per unit to type into the portal's price schedule (BOQ). */
  function boqBlock(t) {
    const rows = C.boqRows(t.pricing);
    return '<details class="fold"><summary>Price schedule (BOQ) <span class="muted">rate per unit for the portal</span></summary><div class="table-wrap"><table class="tbl"><thead><tr><th>Item</th><th class="num">Qty</th><th class="num">Rate before GST</th><th class="num">GST</th><th class="num">Total with GST</th></tr></thead><tbody>' +
      rows.map(r => '<tr><td>' + E(r.Item) + '</td><td class="num nowrap">' + E(r.Qty) + ' ' + E(r.Unit) + '</td><td class="num">₹' + E(r['Rate per unit before GST'].toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })) + '</td><td class="num">' + E(r['GST %']) + '%</td><td class="num">' + money(r['Total with GST']) + '</td></tr>').join('') +
      '</tbody></table></div><p class="tiny muted">Freight, other costs, the EMD cost and your margin are spread over the items in proportion to their cost. Rates are rounded to the paisa, so the total can differ from the quote by a rupee or two. Check the portal\'s own BOQ format before you upload.</p><div class="row"><button class="ghost small" data-act="csv-boq" data-id="' + t.id + '">Price schedule .csv</button></div></details>';
  }
  function riskBlock(rk) {
    const ld = rk.ld, e = rk.emd, rows = [];
    if (ld && ld.worst) rows.push('<li class="' + (ld.marginLeft < 0 ? 'bad-row' : '') + '"><b>Late delivery, worst case:</b> the penalty (' + term('LD') + ') is ' + ld.ratePct + '% per ' + E(ld.per) + ' up to ' + ld.capPct + '% = <b>' + money(ld.worst) + '</b> on this quote. ' +
      (ld.marginLeft < 0 ? 'That is more than the ' + money(ld.marginAmt) + ' margin: you would lose <b>' + money(-ld.marginLeft) + '</b>.' : 'You would still keep ' + money(ld.marginLeft) + '.') + (ld.weeksToWipe != null ? ' About ' + ld.weeksToWipe + ' weeks late wipes out the margin; plan the delivery with slack.' : '') + '</li>');
    else if (ld && !ld.capPct) rows.push('<li><b>Late delivery:</b> the penalty has no cap in the clause we read. Check it: an uncapped penalty can exceed the margin.</li>');
    rows.push('<li><b>' + term('EMD') + ' cost:</b> ' + (e.mode === 'exempt' ? 'none (exempt)' : money(e.cost) + ' (' + (e.mode === 'bg' ? 'bank guarantee fee' : 'interest on money locked') + ' on ' + money(e.amount) + ')') + (e.note ? '. <span class="warn">' + E(e.note) + '</span>' : '') + '</li>');
    if (rk.pbg) rows.push('<li><b>Performance guarantee (' + term('PBG') + '):</b> ' + rk.pbg.pct + '% = ' + money(rk.pbg.amount) + ' held about ' + rk.pbg.months + ' months (delivery plus warranty). The bank fee is roughly ' + money(rk.pbg.fee) + ', not in the cost lines yet.</li>');
    return '<h3 style="margin-top:1rem">Risks in this price</h3><ul class="feed risks">' + rows.join('') + '</ul>';
  }
  function approvalBlock(t, sh, needs) {
    const p = t.pricing, rows = t.approvals.slice().reverse();
    const head = p.approval ? '<div class="banner ok"><b>Approved: ' + money(p.approval.quote) + '</b>by ' + E(p.approval.by) + ' in the app, ' + E(dayText(p.approval.at)) + '</div>'
      : '<p class="small">Quotes above ' + money(s.policy.ownerApprovalAbove) + ' need the <b>owner</b>; below that the bid manager can approve. This one needs: <b>' + (needs === 'owner' ? 'the owner' : 'the bid manager or owner') + '</b>.</p>';
    const canApprove = can(needs === 'owner' ? 'pricing.approve_high' : 'pricing.approve');
    // nothing to approve until there is a cost line (the button used to offer "Approve ₹0")
    if (!p.lines.length && !p.approval) return head + '<p class="small muted">Add the cost lines first; the approval buttons appear once there is a price.</p>';
    return head + (!p.approval && can('pricing.edit') ? '<div class="row">' + (sh.unverified.length ? '<span class="small warn">Get the verbal price in writing first, then approve.</span>' : canApprove ? '<button class="primary" data-act="price-approve" data-id="' + t.id + '">Approve ' + money(sh.quote) + '</button>' : '<span class="muted small">Switch to ' + (needs === 'owner' ? 'the owner' : 'the bid manager') + ' to approve.</span>') + '<button class="ghost" data-act="price-phone" data-id="' + t.id + '">Record a phone / in-person approval</button></div>' : '') +
      (rows.length ? '<ul class="feed" style="margin-top:.6rem">' + rows.map(a => '<li>' + (a.formal ? '<span class="tag verified">Formal</span> ' : '<span class="tag unverified">Informal: not a signature</span> ') + money(a.quote) + (Math.abs(a.quote - sh.quote) > 1 ? ' <span class="tag unverified" title="The quote has changed since">older amount: now ' + money(sh.quote) + '</span>' : '') + ' by ' + E(a.by) + ' via ' + E(a.channel.replace('_', ' ')) + (a.recordedBy ? ', noted by ' + E(a.recordedBy) : '') + ' · ' + E(dayText(a.at)) + (a.note ? ' · ' + E(a.note) : '') + '</li>').join('') + '</ul>' : '');
  }

  function tabSubmit(t) {
    const r = C.readiness(s, t.id);
    const canRec = can('submission.record') && C.canSeeTender(s, t.id);
    const subs = t.submissions.slice().reverse();
    const signed = t.signoff && t.signoff.version === C.latest(t).v;
    const live = ['Bidding', 'Ready'].includes(t.stage);
    return '<div class="banner ' + (r.ready ? 'ok' : 'warn') + '"><b>' + (r.ready ? 'Ready to submit' : r.blocking + ' thing' + (r.blocking > 1 ? 's' : '') + ' to fix before submitting') + '</b>Checked just now. Submission happens on the official portal, by you.</div>' +
      '<div class="grid two-col"><section class="card"><div class="section-title"><h3>Readiness review</h3><span class="spacer"></span><button class="ghost noprint" data-act="print">Print</button><button class="ghost noprint" data-act="csv-check" data-id="' + t.id + '">Checklist .csv</button></div>' +
      r.items.map(i => '<div class="check ' + (i.ok ? 'ok' : i.blocking ? 'no' : 'soft') + '"><i>' + (i.ok ? '✓' : i.blocking ? '✕' : '!') + '</i><div><b>' + E(i.label) + '</b><small class="muted">' + E(i.detail) + '</small></div></div>').join('') +
      (live && !signed && can('signoff') ? '<form data-form="signoff" data-id="' + t.id + '" class="noprint" style="margin-top:.8rem"><label for="so">Sign-off: type "I confirm the declarations are true"</label><input id="so" name="statement" placeholder="I confirm the declarations are true"><div class="row end"><button class="primary"' + (r.items.filter(i => !i.ok && i.blocking && i.label !== 'Declarations signed off by a person').length ? ' disabled title="Fix the items above first"' : '') + '>Sign off</button></div></form>' : '') +
      '</section><section class="card noprint"><h3>Submission log</h3>' +
      (live && canRec ? '<p class="small">After you upload on the portal, record what happened. A failed upload is logged as failed: it never counts as submitted.</p><div class="row"><button class="primary" data-act="sub-ok" data-id="' + t.id + '"' + (r.ready ? '' : ' disabled title="Finish the readiness review first"') + '>It went through: add the reference</button><button class="danger" data-act="sub-fail" data-id="' + t.id + '">The upload failed</button></div>' : '') +
      (subs.length ? '<ul class="feed" style="margin-top:.7rem">' + subs.map(x => '<li>' + (x.status === 'success' ? '<span class="tag verified">Submitted</span> ref <b>' + E(x.portalRef) + '</b>' : '<span class="tag unverified">Failed</span> ' + E(x.error)) + ' · ' + E(x.by) + ', ' + E(when(x.at)) + ' · v' + x.version + '</li>').join('') + '</ul>' : '<p class="muted small" style="margin-top:.6rem">No attempts recorded.</p>') +
      (['Submitted', 'Won', 'Lost', 'Disqualified'].includes(t.stage) && can('decision.make') ? '<h3 style="margin-top:1rem">Result</h3>' + (t.outcome ? '<p>' + E(C.OUTCOMES[t.outcome.result]) + ': ' + E(t.outcome.reason) + '</p>' : '') + '<button data-act="outcome" data-id="' + t.id + '">' + (t.outcome ? 'Change the result' : 'Record the result') + '</button>' : '') +
      '</section></div>' + DISCLAIMER;
  }

  function tabChanges(t) {
    const canAdd = can('tender.create') && C.canSeeTender(s, t.id) && ['Reviewing', 'Bidding', 'Ready'].includes(t.stage);
    return '<div class="row toolbar">' + (canAdd ? '<button class="primary" data-act="add-version" data-id="' + t.id + '">Add a corrigendum (new version)</button>' : '') + '<span class="muted small">A ' + term('Corrigendum', 'corrigendum') + ' is compared clause by clause. Changed items reopen their tasks.</span></div>' +
      t.amendments.slice().reverse().map(a => '<section class="card"><div class="section-title"><h3>Version ' + a.v + ': ' + a.changes.length + ' change' + (a.changes.length === 1 ? '' : 's') + '</h3><span class="spacer"></span>' + (a.acknowledged ? '<span class="tag verified">Read by ' + E(a.acknowledged.by) + '</span>' : a.changes.length && can('req.edit') ? '<button class="primary" data-act="ack" data-id="' + t.id + '" data-v="' + a.v + '">I have read these changes</button>' : '') + '</div>' +
        (a.reopened.length ? '<p class="small warn">Reopened ' + a.reopened.length + ' task(s): ' + E(a.reopened.map(id => (t.tasks.find(k => k.id === id) || {}).title).join(', ')) + '</p>' : '') +
        (a.changes.length ? a.changes.map(c => '<div><b>' + E(c.label) + '</b> <span class="pill tiny">' + E(c.type) + '</span>' + (c.type === 'changed' ? ' <del>' + E(c.old) + '</del> → <ins>' + E(c.new) + '</ins>' : c.type === 'added' ? ' <ins>' + E(c.new) + '</ins>' : ' <del>' + E(c.old) + '</del>') + (c.hadCorrection ? ' <span class="tag assumed">You had corrected the old value</span>' : '') +
          '<div class="diff"><blockquote class="src old"><cite>Before</cite>' + E(c.oldClause || '(not in the earlier version)') + '</blockquote><blockquote class="src new"><cite>Now · page ' + E(c.page || '?') + '</cite>' + E(c.newClause || '(removed)') + '</blockquote></div></div>').join('') : '<p class="muted">No requirement changed. The new file is kept as version ' + a.v + '.</p>') + '</section>').join('') +
      '<section class="card"><h3>Versions</h3><ul class="feed">' + t.versions.slice().reverse().map(v => '<li><b>v' + v.v + '</b> ' + E(v.kind) + ' · ' + E(v.fileName) + ' · added by ' + E(v.by) + ', ' + E(when(v.at)) + ' · <span class="mono">checksum ' + E(v.checksum) + '</span></li>').join('') + '</ul><p class="tiny muted">Every version is kept exactly as received; nothing is overwritten.</p></section>';
  }

  /* ---------- Company & documents ---------- */
  function viewCompany() {
    const c = s.company, edit = can('profile.edit'), vedit = can('vault.edit');
    const tv = C.avgTurnover(s, 3);
    const docs = s.vault.slice().sort((a, b) => ({ expired: 0, expiring: 1, valid: 2, missing: 3 })[C.docStatus(s, a).code] - ({ expired: 0, expiring: 1, valid: 2, missing: 3 })[C.docStatus(s, b).code]);
    return '<h2 class="page">Company</h2><p class="sub">What TenderBridge checks every tender against. Keep it current: an expired certificate blocks every bid that needs it.</p>' +
      '<section class="card"><div class="section-title"><h3>Document vault</h3><span class="spacer"></span>' + (vedit ? (s.vault.length < 3 ? '<button data-act="vault-quick">Add the usual ones</button> ' : '') + '<button class="primary" data-act="vault-add">Add a document</button>' : '') + '</div>' +
      (docs.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Document</th><th>Status</th><th>Version</th><th></th></tr></thead><tbody>' + docs.map(d => { const st = C.docStatus(s, d), v = C.current(d); return '<tr><td><b>' + E(d.title) + '</b><br><span class="tiny muted">' + E(C.DOC_TYPES[d.type]) + ' · ' + E(v.file) + '</span> ' + (d.verified ? '<span class="tag verified">Checked against original</span>' : '<span class="tag assumed">Not checked yet</span>') + '</td><td><span class="' + (st.code === 'expired' ? 'bad' : st.code === 'expiring' ? 'warn' : 'good') + '">' + E(st.label) + '</span></td><td>v' + v.v + (d.versions.length > 1 ? ' <span class="tiny muted">(' + d.versions.length + ' kept)</span>' : '') + '</td><td class="nowrap">' + (vedit ? '<button data-act="vault-renew" data-d="' + d.id + '"' + (st.code === 'expired' || st.code === 'expiring' ? ' class="primary"' : '') + '>Upload new version</button>' + (d.verified ? '' : ' <button class="ghost" data-act="vault-verify" data-d="' + d.id + '">Mark checked</button>') : '') + '</td></tr>'; }).join('') + '</tbody></table></div>' : empty('🗄', 'No documents yet. Start with GST, PAN, Udyam and your turnover certificate.')) + '</section>' +
      '<div class="grid two-col"><section class="card"><div class="section-title"><h3>Profile</h3><span class="spacer"></span>' + (edit ? '<button data-act="profile-edit">Edit</button>' : '') + '</div><div class="calc"><span>Name</span><span>' + E(c.name) + '</span><span>City</span><span>' + E(c.city) + '</span><span>GSTIN</span><span class="mono">' + E(c.gstin || '-') + '</span><span>' + term('MSE', 'Udyam (MSE)') + '</span><span>' + E(c.udyam || '-') + '</span></div>' +
      '<p class="small" style="margin-top:.6rem"><b>Products:</b> ' + E(c.products.join(', ') || '-') + '<br><b>Sectors:</b> ' + E(c.sectors.join(', ') || '-') + '<br><b>States served:</b> ' + E(c.states.join(', ') || '-') + '</p></section>' +
      '<section class="card"><div class="section-title"><h3>Turnover</h3><span class="spacer"></span>' + (edit ? '<button data-act="turnover-add">Add a year</button>' : '') + '</div>' + (c.turnover.length ? '<table class="tbl"><tbody>' + c.turnover.map(x => '<tr><td>' + E(x.fy) + '</td><td class="num">' + money(x.amount) + '</td><td>' + (x.docId ? '<span class="tag verified">' + term('CA certificate', 'CA certificate') + '</span>' : '<span class="tag assumed">No proof linked</span>') + '</td></tr>').join('') + '<tr class="total"><td>Average of last ' + tv.n + '</td><td class="num">' + money(tv.avg) + '</td><td></td></tr></tbody></table>' : '<p class="muted">Add your last three years: most tenders ask for them.</p>') + '</section></div>' +
      libraryCard() +
      '<section class="card"><div class="section-title"><h3>Past work (experience)</h3><span class="spacer"></span>' + (edit ? '<button data-act="exp-add">Add past work</button>' : '') + '</div>' + (c.experience.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Work</th><th class="num">Order value</th><th>Completed</th><th>Proof</th></tr></thead><tbody>' + c.experience.map(x => '<tr><td>' + E(x.title) + '<br><span class="tiny muted">' + E(x.buyer) + '</span></td><td class="num">' + money(x.value) + '</td><td>' + E(x.completed || '-') + '</td><td>' + (x.docId ? '<span class="tag verified">' + E((C.vdoc(s, x.docId) || {}).title || 'linked') + '</span>' : '<span class="tag unverified">No proof: cannot be used</span>') + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="muted">List completed orders with their value and the work order or completion certificate.</p>') + '</section>';
  }

  function libraryCard() {
    const edit = can('profile.edit') || can('vault.edit');
    return '<section class="card"><div class="section-title"><h3>Saved answers</h3><span class="spacer"></span>' + (s.library.length ? '<button class="ghost" data-act="library">Read and copy</button> ' : '') + (edit ? '<button data-act="ans-add">Add an answer</button>' : '') + '</div>' +
      '<p class="small muted">Text you write once and reuse in every bid: company introduction, service undertaking, delivery schedule. Your profile fills in the details. Tasks show the ones that look related.</p>' +
      (s.library.length ? '<div class="table-wrap"><table class="tbl"><tbody>' + s.library.map(a => '<tr><td><b>' + E(a.title) + '</b><br><span class="tiny muted">' + E(a.tags || 'no topics') + ' · used ' + (a.uses || 0) + ' time' + (a.uses === 1 ? '' : 's') + ' · changed ' + E(dayText(a.updated)) + '</span></td><td class="nowrap">' + (edit ? '<button class="ghost small" data-act="ans-edit" data-a="' + a.id + '">Edit</button> <button class="ghost small" data-act="ans-remove" data-a="' + a.id + '">Remove</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' : empty('✎', 'No saved answers yet.')) + '</section>';
  }

  /* ---------- Contracts ---------- */
  function viewContracts() {
    const won = s.tenders.filter(t => t.stage === 'Won' && !s.contracts.some(c => c.tenderId === t.id));
    return '<h2 class="page">Contracts</h2><p class="sub">After a win: what was promised, what was shipped, what the buyer accepted.</p>' +
      (won.length && can('contract.edit') ? '<div class="note">' + won.map(t => E(t.title) + ' was won. <button class="link" data-act="contract-new" data-t="' + t.id + '">Set up the contract</button>').join('<br>') + '</div>' : '') +
      (s.contracts.length ? s.contracts.map(c => { const del = c.deliveries.reduce((a, d) => a + d.qty, 0); const late = c.milestones.filter(m => ['Overdue', 'At risk'].includes(C.milestoneState(m))).length; return '<button class="tcard risk-' + (c.differences.length && !c.diffAck ? 'high' : late ? 'medium' : 'low') + '" data-act="open-contract" data-id="' + c.id + '"><span><span class="t-title">' + E(c.number) + ' · ' + E(c.title) + '</span><br><span class="t-meta">' + E(c.buyer) + '</span></span><span class="t-right"><b>' + money(c.value) + '</b><br><span class="muted">' + del + ' delivered in ' + c.deliveries.length + ' shipment(s)</span></span><span class="t-next">' + (late ? late + ' milestone(s) late or at risk' : 'Milestones on track') + (c.deliveries.some(d => d.acceptance === 'verbal') ? ' · acceptance only verbal on some shipments' : '') + '</span></button>'; }).join('') : empty('📑', 'No contracts yet. When you record a win, set up the contract here.'));
  }
  function viewContract() {
    const c = C.contract(s, route.id); if (!c) return empty('?', 'That contract is gone.');
    const edit = can('contract.edit'), boss = can('contract.approve_change');
    const sm = C.contractSummary(s, c);
    const head = '<div class="facts cfacts">' +
      '<div class="fact"><span>Contract value</span><b>' + money(sm.value) + '</b><small class="muted">' + (sm.value !== sm.baseValue ? 'signed at ' + money(sm.baseValue) : 'as signed') + '</small></div>' +
      '<div class="fact"><span>Delivered</span><b>' + (sm.deliveredPct == null ? sm.delivered + ' units' : sm.deliveredPct + '%') + '</b><small class="muted">' + (sm.ordered ? sm.delivered + ' of ' + sm.ordered + ', ' + sm.accepted + ' accepted in writing' : 'order quantity not recorded' + (edit ? ' <button class="link small" data-act="po-qty" data-c="' + c.id + '">Record it</button>' : '')) + '</small></div>' +
      '<div class="fact"><span>Invoiced</span><b>' + money(sm.invoiced) + '</b><small class="muted">' + (sm.notInvoiced ? money(sm.notInvoiced) + ' not invoiced yet' : 'all of it') + '</small></div>' +
      '<div class="fact"><span>Received</span><b>' + money(sm.received) + '</b><small class="muted">' + sm.collectedPct + '% of value' + (sm.deducted ? ' · ' + money(sm.deducted) + ' deducted (TDS etc.)' : '') + '</small></div>' +
      '<div class="fact ' + (sm.outstanding ? 'risk-medium' : '') + '"><span>Outstanding</span><b>' + money(sm.outstanding) + '</b><small class="muted">' + (sm.shortfall ? money(sm.shortfall) + ' closed short' : 'still to collect') + '</small></div></div>' +
      (sm.pending ? '<div class="banner warn"><b>A change request would move the value</b>If approved, the contract goes from ' + money(sm.value) + ' to ' + money(sm.valueIfApproved) + ' (' + (sm.pendingValue >= 0 ? '+' : '-') + money(Math.abs(sm.pendingValue)) + ', ' + (sm.pendingValue >= 0 ? '+' : '') + sm.pendingPct + '%)' + (sm.pendingDays ? ' and ' + sm.pendingDays + ' days are added to the end date' : '') + '. Until the owner approves it as a change order, do not supply or invoice the extra.</div>' : '');
    return '<button class="link back" data-act="nav" data-to="contracts">← All contracts</button><h2 class="page">' + E(c.number) + ' · ' + E(c.title) + '</h2><p class="sub">' + E(c.buyer) + ' · ' + E(dayText(c.start)) + ' to ' + E(dayText(c.end) || 'open') + (c.value !== c.baseValue ? ' · value changed by approved change orders' : '') + '</p>' + head +
      (c.differences.length ? '<div class="banner ' + (c.diffAck ? 'ok' : 'bad') + '"><b>' + (c.diffAck ? 'Difference reviewed' : 'The order differs from the tender') + '</b>' + E(c.differences.join(' ')) + (c.diffAck ? ' Noted by ' + E(c.diffAck.by) + ': ' + E(c.diffAck.note) : boss ? ' <button class="link" data-act="diff-ack" data-c="' + c.id + '">Record what was agreed</button>' : ' The owner reviews this.') + '</div>' : '') +
      '<div class="grid two-col"><section class="card"><div class="section-title"><h3>Milestones and obligations</h3><span class="spacer"></span>' + (edit ? '<button data-act="ms-add" data-c="' + c.id + '">Add</button>' : '') + '</div>' + (c.milestones.length ? c.milestones.map(m => { const st = C.milestoneState(m); return '<div class="check ' + (st === 'Done' ? 'ok' : st === 'Pending' ? 'soft' : 'no') + '"><i>' + (st === 'Done' ? '✓' : st === 'Pending' ? '·' : '!') + '</i><div><b>' + E(m.title) + '</b><small class="muted">' + E(st) + ' · due ' + E(dayText(m.due)) + (m.note ? ' · ' + E(m.note) : '') + '</small></div>' + (edit && st !== 'Done' ? '<button data-act="ms-done" data-c="' + c.id + '" data-m="' + m.id + '">Done</button>' : '') + '</div>'; }).join('') : '<p class="muted">Add delivery dates, inspections and the warranty end.</p>') + '</section>' +
      '<section class="card"><div class="section-title"><h3>Change requests</h3><span class="spacer"></span>' + (edit ? '<button data-act="cr-add" data-c="' + c.id + '">Record a change</button>' : '') + '</div><p class="tiny muted">A change asked for on a call is recorded with who was there. Only an approved change order moves the contract value or dates.</p>' + (c.changes.length ? c.changes.map(x => '<div class="check ' + (x.status === 'Approved' ? 'ok' : x.status === 'Rejected' ? 'no' : 'soft') + '"><i>' + (x.status === 'Approved' ? '✓' : x.status === 'Rejected' ? '✕' : '?') + '</i><div><b>' + E(x.description) + '</b><small class="muted">' + E(x.status) + ' · via ' + E(x.via) + (x.participants ? ' (' + E(x.participants) + ')' : '') + ' · ' + (x.valueChange ? money(x.valueChange) : 'no value change') + (x.daysChange ? ', +' + x.daysChange + ' days' : '') + '</small></div>' + (boss && x.status === 'Pending approval' ? '<button class="primary" data-act="cr-yes" data-c="' + c.id + '" data-x="' + x.id + '">Approve</button><button class="ghost" data-act="cr-no" data-c="' + c.id + '" data-x="' + x.id + '">Reject</button>' : '') + '</div>').join('') : '<p class="muted small">None.</p>') + '</section></div>' +
      '<section class="card"><div class="section-title"><h3>Shipments</h3><span class="spacer"></span>' + (edit ? '<button class="primary" data-act="del-add" data-c="' + c.id + '">Record a dispatch</button>' : '') + '</div>' + (c.deliveries.length ? '<div class="table-wrap"><table class="tbl stack"><thead><tr><th>#</th><th class="num">Qty</th><th>Dispatched</th><th>Received</th><th>Acceptance</th><th></th></tr></thead><tbody>' + c.deliveries.map(d => '<tr><td><b class="mobile-only">Shipment </b>' + d.shipment + '</td><td class="num" data-l="Qty">' + d.qty + '</td><td data-l="Dispatched">' + E(dayText(d.dispatched)) + '<br><span class="tiny muted">' + E(d.transportDoc) + '</span></td><td data-l="Received">' + (d.received ? E(dayText(d.received)) + '<br><span class="tiny muted">' + E(d.receivedBy) + '</span>' : '<span class="muted">Not yet</span>') + '</td><td class="full">' + (d.acceptance === 'certified' ? '<span class="tag verified">In writing · ' + E(d.certificate) + '</span>' : d.acceptance === 'verbal' ? '<span class="tag unverified">Verbal: unverified</span><br><span class="tiny muted">' + E(d.followUp) + '</span>' : '<span class="tag plain">' + E(C.ACCEPT[d.acceptance]) + '</span>') + '</td><td class="nowrap">' + (edit ? (!d.received ? '<button data-act="del-recv" data-c="' + c.id + '" data-d="' + d.id + '">Received</button>' : '') + (d.acceptance !== 'certified' ? ' <button data-act="del-accept" data-c="' + c.id + '" data-d="' + d.id + '">Acceptance</button>' : '') : '') + '</td></tr>').join('') + '</tbody></table></div>' : '<p class="muted">Record each dispatch with its LR or e-way bill number.</p>') + '</section>' +
      '<section class="card"><div class="section-title"><h3>Invoices for this contract</h3><span class="spacer"></span>' + (can('money.edit') ? '<button data-act="inv-add" data-c="' + c.id + '">Add an invoice</button>' : '') + '</div>' + invoiceTable(c.invoices.map(i => ({ c, i }))) + '</section>';
  }

  /* ---------- Money ---------- */
  function invoiceTable(rows) {
    if (!rows.length) return '<p class="muted">No invoices yet.</p>';
    const edit = can('money.edit');
    return '<div class="table-wrap"><table class="tbl stack"><thead><tr><th>Invoice</th><th class="num">Amount</th><th class="num">Received</th><th class="num">Balance</th><th>Status</th><th></th></tr></thead><tbody>' + rows.map(({ c, i }) => { const st = C.invoiceState(i); return '<tr><td><b>' + E(i.number) + '</b> <span class="tiny muted">' + E(c.number) + '</span><br><span class="tiny muted">' + E(dayText(i.date)) + ' · sent by ' + E(C.INV_CHANNELS[i.channel]) + (i.channelRef ? ' (' + E(i.channelRef) + ')' : '') + ' · due ' + E(dayText(i.due)) + '</span><br><span class="tiny ' + (/verbal|pending/i.test(i.evidence) ? 'warn' : 'muted') + '">' + E(i.evidence) + ((i.deliveryIds || []).length ? ' · for shipment ' + E(i.deliveryIds.map(id => (c.deliveries.find(d => d.id === id) || {}).shipment).join(', ')) : '') + '</span>' +
      (i.payments.length ? '<details class="tiny"><summary>' + i.payments.length + ' payment(s)</summary><ul class="feed">' + i.payments.map(p => '<li>' + E(dayText(p.date)) + ' · ' + money(p.amount) + ' ' + E(p.mode) + (p.utr ? ' · ' + term('UTR') + ' ' + E(p.utr) : '') + (p.tds ? ' · ' + term('TDS') + ' ' + money(p.tds) : '') + (p.other ? ' · other deduction ' + money(p.other) : '') + (p.note ? ' · ' + E(p.note) : '') + '</li>').join('') + '</ul></details>' : '') +
      '</td><td class="num" data-l="Amount">' + money(i.amount) + '</td><td class="num" data-l="Received">' + money(st.paid + st.deducted) + '</td><td class="num" data-l="Balance"><b>' + money(st.balance) + '</b></td><td data-l="Status" class="' + (/overdue|Short/.test(st.status) ? 'bad' : st.status === 'Paid' ? 'good' : '') + '">' + E(st.status) + (st.overdueDays ? '<br><span class="tiny">' + st.overdueDays + ' days late</span>' : '') + '</td><td class="nowrap">' + (edit && st.balance > 0 && !i.closed ? '<button class="primary" data-act="pay-add" data-c="' + c.id + '" data-i="' + i.id + '">Record payment</button> <button class="ghost" data-act="inv-short" data-c="' + c.id + '" data-i="' + i.id + '">Close short</button>' : '') + '</td></tr>'; }).join('') + '</tbody></table></div>';
  }
  /** EMD and performance guarantees still with buyers: what is locked, what to ask back. */
  function depositsCard() {
    const dp = C.deposits(s); if (!dp.rows.length) return '';
    const edit = can('money.edit');
    return '<section class="card"><div class="section-title"><h3>Deposits with buyers</h3><span class="spacer"></span><span class="muted tiny">' + term('EMD') + ' and ' + term('PBG', 'guarantees') + '</span></div>' +
      '<p class="owed"><b>' + money(dp.locked) + '</b> still with buyers' + (dp.refundDue ? ' · <span class="bad">' + money(dp.refundDue) + ' refund due</span>' : '') + '</p>' +
      '<div class="table-wrap"><table class="tbl stack"><thead><tr><th>For</th><th>What</th><th class="num">Amount</th><th>Where it stands</th><th></th></tr></thead><tbody>' +
      dp.rows.map(r => '<tr><td><button class="link" data-act="' + (r.kind === 'emd' ? 'open-tender' : 'open-contract') + '" data-id="' + E(r.ref) + '">' + E(r.title.split(' - ')[0]) + '</button><br><span class="tiny muted">' + E(r.buyer) + '</span></td><td data-l="What" class="small">' + E(r.label) + '</td><td class="num" data-l="Amount">' + money(r.amount) + '</td><td data-l="Where it stands" class="small ' + (r.overdue ? 'bad' : r.returned ? 'good' : '') + '">' + E(r.state) + (r.action ? '<br><span class="tiny muted">' + E(r.action) + '</span>' : '') + '</td><td class="nowrap">' + (edit && !r.returned && (r.action || r.kind === 'pbg') ? '<button data-act="dep-return" data-kind="' + r.kind + '" data-ref="' + E(r.ref) + '">Mark returned</button>' : '') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<p class="tiny muted">EMD comes from each submitted bid\'s pricing; the guarantee is the tender\'s performance-guarantee % of the contract value, released about 60 days after the warranty ends. Check the release clause in your contract.</p></section>';
  }
  function viewMoney() {
    const st = C.agingStrip(s), all = s.contracts.flatMap(c => c.invoices.map(i => ({ c, i })));
    const bl = C.biggestBlocker(s), ms = C.msmeStatus(s);
    const segClass = l => l === 'Not yet due' ? 'a0' : l === '1-30 days' ? 'a1' : l === '31-60 days' ? 'a2' : l === '61-90 days' ? 'a3' : 'a4';
    const strip = '<section class="card"><div class="section-title"><h3>Who owes you</h3></div>' +
      (st.total ? '<p class="owed"><b>' + money(st.total) + '</b> outstanding on ' + st.count + ' invoice' + (st.count === 1 ? '' : 's') + (st.overdue ? ' · <span class="bad">' + money(st.overdue) + ' past due</span>' : ' · nothing past due') + '</p>' +
        '<div class="aging" role="img" aria-label="Outstanding by age">' + st.segs.map(g => '<span class="aging-seg ' + segClass(g.label) + '" style="flex-grow:' + Math.max(g.pct, 3) + '" title="' + E(g.label) + ': ' + money(g.amount) + '"></span>').join('') + '</div>' +
        '<ul class="aging-legend">' + st.segs.map(g => '<li><span class="sw ' + segClass(g.label) + '"></span>' + E(g.label === 'Not yet due' ? 'Not yet due' : g.label + ' late') + ' <b>' + money(g.amount) + '</b> <span class="muted">' + g.pct + '% · ' + g.count + ' invoice' + (g.count === 1 ? '' : 's') + '</span></li>').join('') + '</ul>'
        : '<p class="muted">Nothing outstanding. Every recorded invoice is paid or closed.</p>') + '</section>';
    const blocker = bl ? '<section class="card insight"><h3>Biggest blocker</h3><p><b>' + E(bl.title) + '.</b></p><p class="small">' + E(bl.action) + '</p><button data-act="open-contract" data-id="' + E(bl.contractId) + '">Open the contract</button></section>' : '';
    const msme = ms.applies && ms.rows.length ? '<section class="card"><h3>' + term('MSE', 'MSME') + ' payment rule: 45 days</h3>' +
      '<p class="small">Under the MSMED Act 2006 (sections 15-16), a buyer must pay a registered micro or small supplier by the agreed date, and never later than 45 days from accepting the goods (or deemed acceptance). Paying later means owing compound interest at three times the bank rate notified by the RBI. Your Udyam registration is valid, so this can apply to you.</p>' +
      '<div class="table-wrap"><table class="tbl stack"><thead><tr><th>Invoice</th><th class="num">Balance</th><th>Clock starts</th><th>45 days end</th><th></th><th class="num">Interest owed (est.)</th></tr></thead><tbody>' +
      ms.rows.map(r => '<tr><td>' + E(r.invoice) + '<br><span class="tiny muted">' + E(r.buyer) + '</span></td><td class="num" data-l="Balance">' + money(r.balance) + '</td><td class="small" data-l="Clock starts">' + E(dayText(r.start)) + '<br><span class="tiny muted">' + E(r.basis.replace(/ on \d{4}-\d{2}-\d{2}$/, '')) + '</span></td><td class="small" data-l="45 days end">' + E(dayText(r.limit)) + '</td><td class="small ' + (r.past ? 'bad' : r.daysTo <= 7 ? 'warn' : 'muted') + '">' + (r.past ? r.daysPast + ' days past the limit' : r.daysTo + ' days left') + '</td><td class="num" data-l="Interest owed (est.)">' + (r.interest ? '<b>' + money(r.interest) + '</b>' : '<span class="muted">none yet</span>') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<p class="small">' + (ms.interest ? 'Interest the buyers owe by law so far: <b>' + money(ms.interest) + '</b>, counted from the 45-day limit at three times a bank rate of ' + ms.bankRatePct + '%, compounded monthly. ' : 'No interest has built up yet. ') + 'Bank rate ' + ms.bankRatePct + '% is your setting' + (can('settings') ? ' <button class="link small" data-act="bank-rate">Change</button>' : '') + '; check the current rate on the RBI website.</p>' +
      (ms.past.length ? '<p class="small">For invoices past the limit you can remind the buyer of the rule (and the interest) in writing, or file a delayed-payment case on the government\'s MSME online dispute resolution portal.</p>' : '') +
      '<p class="tiny muted">Information, not legal advice. The clock uses the written acceptance date, or the receipt date when no written objection is recorded within 15 days. Check the dates and your contract with an adviser before you rely on it.</p></section>' : '';
    return '<h2 class="page">Money</h2><p class="sub">Invoices, payments and who still owes you. A payment counts when it has a bank reference; deductions such as ' + term('TDS') + ' are recorded separately.</p>' +
      '<div class="grid two-col">' + strip + blocker + '</div>' + depositsCard() + msme +
      '<section class="card"><div class="section-title"><h3>All invoices</h3><span class="spacer"></span>' + (can('money.edit') && s.contracts.length ? '<button data-act="inv-add">Add an invoice</button>' : '') + '</div>' + (all.length ? invoiceTable(all) : empty('₹', 'No invoices yet. Add one from a contract once you have delivered.')) + '</section>';
  }

  /* ---------- Insights ---------- */
  function viewInsights() {
    const x = C.insights(s), max = x.scale, v = x.values;
    // every count bar shares one scale (tenders reviewed), so a single item never looks like a full bar
    const bars = (obj, of) => { const rows = C.barRows(obj, max); return rows.length ? '<div class="bars">' + rows.map(r => '<div class="bar"><span>' + E(r.label) + '</span><span class="track"><i style="width:' + r.width + '%"></i></span><b>' + r.n + ' <small>' + r.pct + '% of ' + E(of) + '</small></b></div>').join('') + '</div>' : '<p class="muted small">Nothing yet.</p>'; };
    const vbar = (label, n, cls) => '<div class="bar"><span>' + E(label) + '</span><span class="track"><i class="' + (cls || '') + '" style="width:' + (v.bid || v.live ? Math.round(n / Math.max(v.bid, v.live) * 100) : 0) + '%"></i></span><b>' + E(C.shortMoney(n)) + '</b></div>';
    return '<h2 class="page">Results</h2><p class="sub">Learn from past bids: wins, losses, L1 prices and who you meet. One result is not a rule: look for patterns over many tenders.</p>' +
      (x.sample.note ? '<div class="banner warn"><b>Small sample</b>' + E(x.sample.note) + '</div>' : '') +
      '<div class="kpi-row"><div class="kpi"><b>' + (x.winRate == null ? '-' : x.winRate + '%') + '</b><span>Win rate of submitted bids' + (x.sample.enough || !x.sample.submitted ? '' : ' (' + x.funnel[3].n + ' of ' + x.sample.submitted + ')') + '</span></div><div class="kpi"><b>' + (x.avgDaysToDecision == null ? '-' : x.avgDaysToDecision + ' d') + '</b><span>Tender received to decision</span></div><div class="kpi"><b>' + (x.avgDaysToSubmit == null ? '-' : x.avgDaysToSubmit + ' d') + '</b><span>Received to submitted</span></div><div class="kpi"><b>' + x.effortHours + ' h</b><span>Effort estimated on decided tenders</span></div></div>' +
      '<div class="grid two-col"><section class="card"><h3>Pipeline</h3><div class="bars">' + x.funnel.map(f => '<div class="bar"><span>' + E(f.label) + '</span><span class="track"><i style="width:' + Math.round(f.n / max * 100) + '%"></i></span><b>' + f.n + (f.pct != null ? ' <small>' + f.pct + '% of the step above</small>' : '') + '</b></div>').join('') + '</div>' +
      '<p class="tiny muted">Each percentage is how many made it from the step above. The biggest drop shows where effort is lost.</p></section>' +
      '<section class="card"><h3>Value: bid against won</h3>' + (v.bid || v.live ? '<div class="bars">' + vbar('Quoted on submitted bids', v.bid) + vbar('Won', v.won, 'good') + (v.lost ? vbar('Lost or disqualified', v.lost, 'bad') : '') + (v.pending ? vbar('Waiting for the result', v.pending) : '') + (v.live ? vbar('Being prepared now', v.live, 'muted') : '') + '</div>' +
        '<p class="small">' + (v.bid ? 'You won ' + E(C.shortMoney(v.won)) + ' of ' + E(C.shortMoney(v.bid)) + ' quoted (' + v.wonPct + '% by value). ' : '') + (v.live ? E(C.shortMoney(v.live)) + ' is in bids being prepared.' : '') + '</p>' : '<p class="muted small">Nothing priced yet.</p>') + '</section>' +
      '<section class="card"><h3>Why we lost</h3>' + bars(x.reasons, 'losses') + '<p class="tiny muted">"Unknown" is allowed: record the reason when the buyer publishes it, not a guess.</p></section>' +
      '<section class="card"><h3>Disqualification and not-eligible causes</h3>' + bars(x.disq, 'these') + '</section>' +
      '<section class="card"><h3>Why we did not bid</h3>' + bars(x.noBid, 'no-bids') + '</section></div>' + l1Card() +
      '<p class="tiny muted">Bar lengths share one scale: the ' + max + ' tender' + (max === 1 ? '' : 's') + ' reviewed.</p>';
  }

  /** Our quote against L1, and the competitors you have met, from the results you recorded. */
  function l1Card() {
    const h = C.resultsHistory(s), comp = C.competitorStats(s);
    const pct = v => v == null ? '-' : (v > 0 ? '+' : '') + v + '%';
    return '<div class="grid two-col" style="margin-top:1rem"><section class="card"><h3>Our quote against ' + term('L1') + '</h3>' +
      (h.length ? '<div class="table-wrap"><table class="tbl stack"><thead><tr><th>Tender</th><th>Result</th><th class="num">Our quote</th><th class="num">L1</th><th class="num">Gap</th></tr></thead><tbody>' + h.map(r => '<tr><td><button class="link" data-act="open-tender" data-id="' + E(r.tenderId) + '">' + E(r.title.split(' - ')[0]) + '</button><br><span class="tiny muted">' + E(r.buyer) + ' · ' + E(dayText(r.date)) + '</span></td><td data-l="Result">' + E(C.OUTCOMES[r.result]) + (r.ourRank ? ' · ' + E(r.ourRank) : '') + '</td><td class="num" data-l="Our quote">' + (r.ourQuote ? money(r.ourQuote) : '-') + '</td><td class="num" data-l="L1">' + (r.l1Price ? money(r.l1Price) : '-') + (r.l1Name ? '<br><span class="tiny muted">' + E(r.l1Name) + '</span>' : '') + '</td><td class="num ' + (r.gapPct > 0 ? 'bad' : 'good') + '" data-l="Gap">' + pct(r.gapPct) + '</td></tr>').join('') + '</tbody></table></div><p class="tiny muted">Gap: how far our quote was above L1. Compare like with like: most portals rank prices with GST.</p>'
        : '<p class="muted small">Record a result with the L1 price (Submit tab, "Record the result") and it shows here.</p>') + '</section>' +
      '<section class="card"><h3>Who you meet in tenders</h3>' + (comp.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Bidder</th><th class="num">Met</th><th class="num">Was L1</th><th class="num">Lowest price seen</th></tr></thead><tbody>' + comp.map(c => '<tr><td>' + E(c.name) + '</td><td class="num">' + c.met + '</td><td class="num">' + c.l1 + '</td><td class="num">' + (c.prices.length ? money(Math.min.apply(null, c.prices.map(p => p.price))) : '-') + '</td></tr>').join('') + '</tbody></table></div><p class="tiny muted">Only from the results you typed in. Nothing is looked up.</p>'
        : '<p class="muted small">When you record a result, add the other bidders and their prices.</p>') + '</section></div>';
  }

  /* ---------- Team & history ---------- */
  function viewTeam() {
    const boss = can('users.manage');
    const rows = s.audit.filter(a => !auditQ || [a.user, a.role, a.action, a.id, a.detail].join(' ').toLowerCase().includes(auditQ)).slice().reverse();
    const owner = can('settings'), last = s.lastBackup ? dayText(s.lastBackup) : 'never';
    const dataCard = '<section class="card"><div class="section-title"><h3>Your data</h3><span class="spacer"></span><span class="muted tiny">Last backup: ' + E(last) + '</span></div>' +
      '<p class="small">Everything is kept in this browser on this device, and nothing is sent anywhere. Save a backup now and then, and to move to another computer.</p>' +
      '<div class="row wrap-btns"><button class="primary" data-act="data" data-cmd="backup">Save a backup (.json)</button><button data-act="data" data-cmd="restore">Restore a backup</button>' +
      '<button class="ghost" data-act="data" data-cmd="csv-tenders">Tenders .csv</button><button class="ghost" data-act="data" data-cmd="csv-leads">Leads .csv</button><button class="ghost" data-act="data" data-cmd="csv-audit">History .csv</button></div>' +
      (owner || s.company.sample ? '<h3 style="margin-top:1rem">Start again</h3><div class="row wrap-btns"><button data-act="data" data-cmd="start-own">Set up my company (empty)</button><button class="ghost" data-act="data" data-cmd="sample">Load the sample company</button><button class="danger" data-act="data" data-cmd="erase">Erase everything</button></div><p class="tiny muted">Each of these replaces what is in this browser. Save a backup first.</p>' : '') + '</section>';
    const rules = '<section class="card"><div class="section-title"><h3>Rules</h3><span class="spacer"></span>' + (owner ? '<button data-act="policy-edit">Change</button>' : '') + '</div><div class="calc"><span>Prices above this need the owner</span><span>' + money(s.policy.ownerApprovalAbove) + '</span><span>Warn before a document expires</span><span>' + s.policy.expiringDays + ' days</span><span>Warn before a bid deadline</span><span>' + s.policy.deadlineWarnDays + ' days</span><span>RBI bank rate (MSME interest)</span><span>' + (s.policy.bankRatePct || 5.5) + '%' + (owner ? ' <button class="link small" data-act="bank-rate">Change</button>' : '') + '</span></div><p class="tiny muted">AI reading is optional and off unless you turn it on (bottom right). Tenders are then sent to the AI service you choose.</p></section>';
    return '<h2 class="page">Settings</h2><p class="sub">Your data, your team, the rules, and the history of everything done.</p>' + dataCard + '<div class="grid two-col" style="margin-top:1rem">' + rules + '<section class="card"><h3>Help</h3><ul class="feed small"><li>Tap any dotted word, such as ' + term('EMD') + ', for a plain explanation.</li><li>The <b>?</b> button (top right) shows how TenderBridge works.</li><li>TenderBridge helps you prepare and keep records. It is not legal or tax advice and never submits anything.</li></ul></section></div>' +
      '<section class="card"><div class="section-title"><h3>People</h3><span class="spacer"></span>' + (boss ? '<button data-act="user-add">Add a person</button>' : '') + '</div><div class="table-wrap"><table class="tbl"><thead><tr><th>Name</th><th>Role</th><th>Access</th><th></th></tr></thead><tbody>' +
      s.users.map(u => '<tr><td>' + E(u.name) + '</td><td>' + E(C.ROLES[u.role]) + '</td><td class="small">' + (u.revoked ? '<span class="bad">Removed ' + E(dayText(u.revokedAt)) + (u.revokedReason ? ': ' + E(u.revokedReason) : '') + '</span>' : u.role === 'consultant' ? (u.access.length ? 'Only: ' + E(u.access.map(id => (C.tender(s, id) || {}).title).join(', ')) : 'No tenders shared') : 'Everything their role allows') + '</td><td class="nowrap">' + (boss && !u.revoked ? (u.role === 'consultant' ? '<button data-act="user-share" data-u="' + u.id + '">Share a tender</button> ' : '') + (u.id !== s.userId ? '<button class="danger" data-act="user-revoke" data-u="' + u.id + '">Remove access</button>' : '') : '') + '</td></tr>').join('') + '</tbody></table></div>' +
      '<details class="fold"><summary>What each role can do</summary><ul class="feed small"><li><b>Owner:</b> everything, including large price approvals, overrides and people.</li><li><b>Bid manager:</b> tenders, decisions, tasks, approvals below the limit, submission log.</li><li><b>Finance:</b> pricing, the vault, invoices and payments.</li><li><b>Operations:</b> contracts, shipments, acceptance, change requests.</li><li><b>External consultant:</b> only shared tenders; requirements and tasks; no prices, contracts or money. Removing them works at once; their past entries stay in the history.</li></ul></details></section>' +
      '<section class="card"><div class="section-title"><h3>History</h3><span class="spacer"></span><input id="a-search" type="search" placeholder="Filter by person, action or text" value="' + E(auditQ) + '" style="max-width:300px"></div><p class="tiny muted">' + rows.length + ' of ' + s.audit.length + ' entries. Entries cannot be edited or deleted.</p><div class="table-wrap"><table class="tbl"><thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead><tbody>' + rows.slice(0, 300).map(a => '<tr><td class="nowrap small">' + E(when(a.ts)) + '</td><td class="small">' + E(a.user) + '<br><span class="tiny muted">' + E(C.ROLES[a.role] || a.role) + '</span></td><td class="small"><span class="mono tiny muted">' + E(a.action) + ' ' + E(a.id) + '</span><br>' + E(a.detail) + '</td></tr>').join('') + '</tbody></table></div></section>';
  }

  /* ---------- actions ---------- */
  const T = id => C.tender(s, id);
  const A = {
    term: d => FP.toast(d.term + ': ' + C.GLOSSARY[d.term], 9000),
    nav: d => go(d.to),
    tab: d => go('tender', { id: route.id, tab: d.tab }),
    tfilter: d => { tenderFilter = d.f; render(); },
    'open-tender': d => go('tender', { id: d.id, tab: 'overview' }),
    'open-contract': d => go('contract', { id: d.id }),
    'open-need': d => {
      if (d.tab === 'vault') return go('company');
      if (d.tab === 'contract') return go('contract', { id: d.ref });
      if (d.tab === 'money') return go('money');
      if (d.tab === 'find') return go('find');
      go('tender', { id: d.ref, tab: d.tab });
    },
    'add-tender': () => addTenderDialog(),
    'add-sample': d => { const x = SEED.sampleTenders()[+d.i]; document.querySelectorAll('details.menu').forEach(m => { m.open = false; }); const t = act(() => C.createTender(s, x), 'Read ' + x.title); if (t) go('tender', { id: t.id, tab: 'requirements' }); },
    'confirm-high': d => act(() => { const t = T(d.id); const list = C.activeReqs(t).filter(r => r.status === 'extracted' && r.conf >= 0.85 && !r.ambiguous); list.forEach(r => C.reviewRequirement(s, t.id, r.id, { action: 'confirm' })); return list.length; }, n => n + ' confirmed. Check the remaining ones one by one.'),
    'req-confirm': d => act(() => C.reviewRequirement(s, d.id, d.r, { action: 'confirm' }), 'Confirmed'),
    'req-correct': async d => {
      const r = T(d.id).requirements.find(x => x.id === d.r);
      const f = [{ id: 'display', label: 'Correct value, in plain words', value: r.display }, { id: 'note', label: 'Why (optional)', placeholder: 'Clause 4.1 says crore, the reader missed it' }];
      if (r.key === 'bid_due') f.splice(1, 0, { id: 'date', label: 'Deadline date', type: 'date', value: String(r.value || '').slice(0, 10) }, { id: 'time', label: 'Time', type: 'time', value: String(r.value || '').slice(11, 16) });
      if (r.key === 'turnover_min' || r.key === 'emd') f.splice(1, 0, { id: 'amount', label: 'Amount ₹ (used for the eligibility check)', type: 'number', value: r.key === 'emd' ? r.value : r.value && r.value.amount });
      const x = await ask('Correct: ' + r.label, f, { intro: 'The original reading is kept next to your correction.' });
      if (!x) return;
      let value;
      if (r.key === 'bid_due' && x.date) value = x.date + (x.time ? 'T' + x.time : '');
      if (r.key === 'emd' && x.amount) value = +x.amount;
      if (r.key === 'turnover_min' && x.amount) value = Object.assign({}, r.value, { amount: +x.amount });
      act(() => C.reviewRequirement(s, d.id, d.r, { action: 'correct', display: x.display, value, note: x.note }), 'Corrected');
    },
    'req-amb': async d => { const r = T(d.id).requirements.find(x => x.id === d.r); const x = await ask('How should this be read?', [{ id: 'note', label: 'Our reading, and who confirmed it', type: 'textarea', placeholder: 'Buyer clarified at pre-bid: average of three years' }], { intro: E(r.ambiguous) + ' If it decides eligibility, get it in writing from the buyer or ask a lawyer.' }); if (x && x.note) act(() => C.reviewRequirement(s, d.id, d.r, { action: 'confirm', ambiguousResolved: x.note }), 'Reading recorded'); },
    'req-remove': async d => { const x = await ask('Not a requirement?', [{ id: 'note', label: 'Why', placeholder: 'Applies only to works contracts' }], { ok: 'Remove', danger: true }); if (x) act(() => C.reviewRequirement(s, d.id, d.r, { action: 'remove', note: x.note }), 'Removed (kept in history)'); },
    'add-req': async d => { const x = await ask('Add a requirement the reader missed', [{ id: 'label', label: 'Requirement', placeholder: 'Local service centre within 100 km' }, { id: 'cat', label: 'Kind', type: 'select', value: 'eligibility', options: Object.entries(CAT) }, { id: 'display', label: 'Value in plain words' }, { id: 'clause', label: 'Paste the clause (required)', type: 'textarea' }, { id: 'page', label: 'Page', type: 'number' }, { id: 'docType', label: 'Proof from the vault (optional)', type: 'select', value: '', options: [['', 'None']].concat(Object.entries(C.DOC_TYPES)) }]); if (x) act(() => C.addRequirement(s, d.id, x), 'Added'); },
    'ai-read': d => readWithAi(d.id),
    'task-move': async d => { let note = ''; if (d.to === 'Needs evidence') { const x = await ask('What is missing?', [{ id: 'note', label: 'Note', placeholder: 'Renewal applied, expected next week' }]); if (!x) return; note = x.note; } act(() => C.moveTask(s, d.id, d.k, d.to, note), k => k.title + ': ' + k.status); },
    'task-evidence': async d => {
      const k = T(d.id).tasks.find(x => x.id === d.k);
      const docs = s.vault.filter(v => !k.docType || v.type === k.docType || v.type === 'other');
      if (!docs.length) { FP.toast('No ' + (C.DOC_TYPES[k.docType] || 'document') + ' in the vault yet. Add it under Company.', 6000); return; }
      const x = await ask('Attach: ' + k.title, [{ id: 'doc', label: 'Document from the vault', type: 'select', options: docs.map(v => { const st = C.docStatus(s, v); return [v.id, v.title + ' · ' + st.label, st.code === 'expired']; }) }], { ok: 'Attach', intro: 'Expired documents are greyed out: upload the renewed version first.' });
      if (x && x.doc) act(() => C.attachEvidence(s, d.id, d.k, x.doc), 'Attached');
    },
    'price-line': async d => { const x = await ask('Add a cost line', [{ id: 'item', label: 'Item' }, { id: 'qty', label: 'Quantity', type: 'number', step: 'any' }, { id: 'unit', label: 'Unit (optional)', placeholder: 'Nos, m, set' }, { id: 'unitCost', label: 'Your cost per unit ₹ (before GST)', type: 'number', step: 'any' }, { id: 'gstPct', label: 'GST % for this item (optional)', type: 'number', step: 'any', help: 'Leave blank to use the rate under Assumptions. Confirm rates with your accountant.' }, { id: 'basis', label: 'Where does this number come from?', type: 'select', value: 'written', options: Object.entries(C.BASIS) }, { id: 'supplier', label: 'Supplier' }, { id: 'quoteDate', label: 'Quote date', type: 'date' }], { intro: 'A price heard on the phone is fine to note, but it must be in writing before the price is approved.' }); if (x) act(() => C.addPriceLine(s, d.id, x), l => l.basis === 'verbal' ? 'Added as unverified. Ask ' + (l.supplier || 'the supplier') + ' for it in writing.' : 'Added'); },
    'price-confirm': async d => { const l = T(d.id).pricing.lines.find(x => x.id === d.l); const x = await ask('Written quote for ' + l.item, [{ id: 'unitCost', label: 'Unit cost in the written quote ₹', type: 'number', value: l.unitCost }, { id: 'ref', label: 'Quote number or email date', placeholder: 'Email 23 Dec, quote Q-114' }]); if (x) act(() => C.confirmQuote(s, d.id, d.l, x), 'Now a written quote'); },
    'price-approve': d => act(() => C.approvePricing(s, d.id, { channel: 'in_app' }), a => 'Approved ' + money(a.quote)),
    'price-phone': async d => { const x = await ask('Record an approval given by phone or in person', [{ id: 'approverName', label: 'Who approved', placeholder: 'Anita Rao (owner)' }, { id: 'channel', label: 'How', type: 'select', value: 'phone', options: [['phone', 'Phone call'], ['in_person', 'In person']] }, { id: 'note', label: 'What was said' }], { intro: 'This is a note, not a signature. The price counts as approved only when the approver confirms in the app.' }); if (x) act(() => C.approvePricing(s, d.id, x), 'Noted as informal. Ask the approver to confirm in the app.'); },
    'sub-ok': async d => { const x = await ask('Record the submission', [{ id: 'portalRef', label: 'Acknowledgement / bid number from the portal' }, { id: 'files', label: 'Files uploaded (optional)', placeholder: 'technical.zip, price.pdf' }], { ok: 'Record as submitted', intro: 'Only record this after the portal confirms. Keep the acknowledgement PDF.' }); if (x) act(() => C.recordSubmission(s, d.id, { status: 'success', portalRef: x.portalRef, files: x.files ? x.files.split(',').map(f => f.trim()) : [] }), 'Recorded as submitted'); },
    'sub-fail': async d => { const x = await ask('Record a failed upload', [{ id: 'error', label: 'What went wrong', type: 'textarea', placeholder: 'DSC not detected at 14:40; portal timed out' }], { ok: 'Record failure', danger: true, intro: 'It stays "not submitted" and appears at the top of Today until a successful attempt is recorded.' }); if (x) act(() => C.recordSubmission(s, d.id, { status: 'failed', error: x.error }), 'Recorded as failed. Not submitted.'); },
    outcome: async d => { const x = await ask('Record the result', [{ id: 'result', label: 'Result', type: 'select', value: 'won', options: Object.entries(C.OUTCOMES) }, { id: 'reason', label: 'Reason (leave blank if not known)', placeholder: 'L1 lower by 4%' }, { id: 'ourRank', label: 'Our rank (optional)', placeholder: 'L2' }, { id: 'l1Price', label: 'L1 price ₹ (optional)', type: 'number' }, { id: 'l1Name', label: 'Who was L1 (optional)' }, { id: 'bidders', label: 'Other bidders and prices (optional, one per line)', type: 'textarea', placeholder: 'Sample Traders - 12,40,000 L2\nOther Co - 13 lakh L3', help: 'From the result the portal publishes. It builds your L1 and competitor history under Results.' }], { intro: 'Write only what the buyer published. "Unknown" is a fine reason.' }); if (x) act(() => C.recordOutcome(s, d.id, x), 'Result recorded'); },
    print: () => FP.print(),
    // CSVs start with a byte-order mark so Excel on Windows reads ₹ and other characters correctly
    'csv-check': d => FP.download('checklist-' + (T(d.id).ref || d.id).replace(/[^\w-]+/g, '_') + '.csv', '\ufeff' + C.toCsv(C.checklistRows(s, d.id)), 'text/csv'),
    'csv-prebid': d => FP.download('prebid-queries-' + (T(d.id).ref || d.id).replace(/[^\w-]+/g, '_') + '.csv', '\ufeff' + C.toCsv(C.prebidRows(s, d.id)), 'text/csv'),
    ack: d => act(() => C.acknowledgeAmendment(s, d.id, +d.v), 'Marked as read'),
    'add-version': async d => { const x = await ask('Add a corrigendum or new version', [{ id: 'file', label: 'Text file or PDF', type: 'file', accept: '.txt,.pdf,text/plain,application/pdf' }, { id: 'text', label: 'Or paste the full new text', type: 'textarea', rows: 8 }], { ok: 'Compare', intro: 'Use the complete updated tender text if the buyer published one. The earlier version is kept unchanged.' }); if (!x) return; const text = x.file ? await fileText(x.file) : x.text; if (text) { const v = act(() => C.addVersion(s, d.id, { fileName: x.file ? x.file.name : 'Pasted corrigendum', text, kind: 'corrigendum' })); if (v) { go('tender', { id: d.id, tab: 'changes' }); FP.toast('Version ' + v.v + ' compared'); } } },
    'vault-add': async () => { const x = await ask('Add a document', [{ id: 'type', label: 'Kind', type: 'select', value: 'gst', options: Object.entries(C.DOC_TYPES) }, { id: 'title', label: 'Name' }, { id: 'file', label: 'File name', placeholder: 'iso-certificate-2026.pdf' }, { id: 'issued', label: 'Issued on', type: 'date' }, { id: 'expires', label: 'Expires on (leave blank if never)', type: 'date' }], { intro: 'In this prototype only the details are stored, not the file itself.' }); if (x) act(() => C.addVaultDoc(s, x), 'Added'); },
    'vault-renew': async d => { const v = C.vdoc(s, d.d); const x = await ask('New version of ' + v.title, [{ id: 'file', label: 'File name', value: '' }, { id: 'issued', label: 'Issued on', type: 'date' }, { id: 'expires', label: 'Expires on', type: 'date' }], { intro: 'The old version is kept, so earlier bids still show what was used.' }); if (x) act(() => C.renewVaultDoc(s, d.d, x), 'New version saved'); },
    'vault-verify': d => act(() => C.verifyVaultDoc(s, d.d), 'Marked as checked'),
    'profile-edit': async () => { const c = s.company; const x = await ask('Edit profile', [{ id: 'name', label: 'Company name', value: c.name }, { id: 'city', label: 'City', value: c.city }, { id: 'gstin', label: 'GSTIN', value: c.gstin }, { id: 'udyam', label: 'Udyam number', value: c.udyam }, { id: 'products', label: 'Products and services (comma separated)', value: c.products.join(', ') }, { id: 'sectors', label: 'Sectors', value: c.sectors.join(', ') }, { id: 'states', label: 'States served', value: c.states.join(', ') }]); if (x) act(() => C.updateProfile(s, Object.assign(x, { products: split(x.products), sectors: split(x.sectors), states: split(x.states) })), 'Saved'); },
    'turnover-add': async () => { const x = await ask('Turnover for a year', [{ id: 'fy', label: 'Financial year', placeholder: '2025-26' }, { id: 'amount', label: 'Turnover ₹', type: 'number' }, { id: 'docId', label: 'Proof', type: 'select', value: '', options: [['', 'None yet']].concat(s.vault.filter(v => v.type === 'turnover_cert').map(v => [v.id, v.title])) }]); if (x) act(() => C.addTurnover(s, x), 'Saved'); },
    'exp-add': async () => { const x = await ask('Past work', [{ id: 'title', label: 'What was supplied or done' }, { id: 'buyer', label: 'Buyer' }, { id: 'value', label: 'Order value ₹', type: 'number' }, { id: 'completed', label: 'Completed on', type: 'date' }, { id: 'docId', label: 'Work order or completion certificate', type: 'select', value: '', options: [['', 'None yet (cannot be used as proof)']].concat(s.vault.filter(v => v.type === 'experience').map(v => [v.id, v.title])) }]); if (x) act(() => C.addExperience(s, x), 'Saved'); },
    'contract-new': async d => { const t = T(d.t); const q = t.pricing.approval ? t.pricing.approval.quote : C.priceSheet(t.pricing).quote; const x = await ask('Set up the contract', [{ id: 'number', label: 'PO / contract number' }, { id: 'value', label: 'Order value ₹', type: 'number', value: q }, { id: 'poQty', label: 'Quantity on the order', type: 'number' }, { id: 'start', label: 'Start', type: 'date', value: C.today() }, { id: 'end', label: 'End', type: 'date' }], { intro: 'If the order differs from what you bid, the owner is asked to review it.' }); if (x) { const c = act(() => C.createContract(s, Object.assign(x, { tenderId: t.id })), 'Contract created'); if (c) go('contract', { id: c.id }); } },
    'diff-ack': async d => { const x = await ask('What was agreed about the difference?', [{ id: 'note', label: 'Note', type: 'textarea' }]); if (x) act(() => C.ackDifferences(s, d.c, x.note), 'Saved'); },
    'ms-add': async d => { const x = await ask('Add a milestone or obligation', [{ id: 'title', label: 'What' }, { id: 'due', label: 'By when', type: 'date' }, { id: 'kind', label: 'Kind', type: 'select', value: 'milestone', options: [['milestone', 'Milestone'], ['obligation', 'Obligation (warranty, report, renewal)']] }]); if (x) act(() => C.addMilestone(s, d.c, x), 'Added'); },
    'ms-done': async d => { const x = await ask('Mark done', [{ id: 'note', label: 'Proof or note', placeholder: 'Inspection certificate number' }]); if (x) act(() => C.completeMilestone(s, d.c, d.m, x.note), 'Done'); },
    'del-add': async d => { const c = C.contract(s, d.c); const x = await ask('Record a dispatch', [{ id: 'qty', label: 'Quantity', type: 'number' }, { id: 'dispatched', label: 'Dispatched on', type: 'date', value: C.today() }, { id: 'transportDoc', label: 'LR, e-way bill or courier number' }, { id: 'milestoneId', label: 'For milestone', type: 'select', value: '', options: [['', 'None']].concat(c.milestones.map(m => [m.id, m.title])) }]); if (x) act(() => C.addDelivery(s, d.c, x), 'Dispatch recorded'); },
    'del-recv': async d => { const x = await ask('Received by the buyer', [{ id: 'received', label: 'Received on', type: 'date', value: C.today() }, { id: 'receivedBy', label: 'Received by' }]); if (x) act(() => C.recordReceipt(s, d.c, d.d, x), 'Saved'); },
    'del-accept': async d => { const x = await ask('Acceptance', [{ id: 'status', label: 'What happened', type: 'select', value: 'certified', options: [['certified', 'Accepted in writing (certificate)'], ['verbal', 'Told verbally (unverified)'], ['rejected', 'Rejected'], ['pending', 'Still waiting']] }, { id: 'certificate', label: 'Certificate number (if in writing)' }, { id: 'who', label: 'Who said it (if verbal)' }, { id: 'note', label: 'Note' }], { intro: 'Verbal acceptance is logged as unverified with a follow-up until the certificate arrives.' }); if (x) act(() => C.setAcceptance(s, d.c, d.d, x), 'Saved'); },
    'cr-add': async d => { const x = await ask('Record a change request', [{ id: 'description', label: 'What changed' }, { id: 'via', label: 'How it came', type: 'select', value: 'phone', options: [['phone', 'Phone call'], ['meeting', 'Meeting'], ['email', 'Email'], ['letter', 'Letter']] }, { id: 'participants', label: 'Who was there' }, { id: 'date', label: 'When', type: 'date', value: C.today() }, { id: 'valueChange', label: 'Value change ₹ (+ or -)', type: 'number' }, { id: 'daysChange', label: 'Extra days', type: 'number' }], { intro: 'The contract stays as signed until the owner approves this as a change order.' }); if (x) act(() => C.raiseChange(s, d.c, x), 'Recorded, waiting for approval'); },
    'cr-yes': d => act(() => C.decideChange(s, d.c, d.x, true), 'Approved: contract updated'),
    'cr-no': d => act(() => C.decideChange(s, d.c, d.x, false), 'Rejected'),
    'inv-add': async d => { const cs = d.c ? [C.contract(s, d.c)] : s.contracts; const c0 = cs[0]; const x = await ask('Add an invoice', [{ id: 'c', label: 'Contract', type: 'select', value: c0.id, options: cs.map(c => [c.id, c.number + ' · ' + c.buyer]) }, { id: 'number', label: 'Invoice number' }, { id: 'date', label: 'Invoice date', type: 'date', value: C.today() }, { id: 'amount', label: 'Amount incl. GST ₹', type: 'number' }, { id: 'channel', label: 'Sent by', type: 'select', value: 'portal', options: Object.entries(C.INV_CHANNELS) }, { id: 'channelRef', label: 'Portal number / email date / receipt stamp' }, { id: 'creditDays', label: 'Payment due in (days)', type: 'number', value: 30 }, shipmentField(cs)]); if (x) act(() => C.addInvoice(s, x.c, x), i => 'Invoice added' + (i.deliveryIds.length ? ' for shipment ' + i.deliveryIds.map(id => C.contract(s, x.c).deliveries.find(d => d.id === id).shipment).join(', ') : ': no shipment linked, so the 45-day clock runs from the invoice date')); },
    'po-qty': async d => { const c = C.contract(s, d.c); const x = await ask('Quantity on the purchase order', [{ id: 'qty', label: 'Quantity', type: 'number', value: c.poQty || '' }, { id: 'note', label: 'Where it says so (optional)', placeholder: 'PO page 1, schedule of quantities' }], { intro: 'Used for "% delivered". If it differs from the tender quantity, the owner is asked to review it.' }); if (x) act(() => C.setOrderQty(s, d.c, x), c2 => c2.differences.some(t => /^Order quantity/.test(t)) ? 'Saved. It differs from the tender: the owner reviews it.' : 'Saved'); },
    'dep-return': async d => { const x = await ask(d.kind === 'emd' ? 'EMD returned' : 'Performance guarantee returned', [{ id: 'date', label: 'Returned on', type: 'date', value: C.today() }, { id: 'note', label: d.kind === 'emd' ? 'UTR or letter reference' : 'Release letter or bank reference' }]); if (x) act(() => C.recordDepositReturn(s, { kind: d.kind, ref: d.ref, date: x.date, note: x.note }), 'Recorded as returned'); },
    'bank-rate': async () => { const x = await ask('RBI bank rate for the MSME interest estimate', [{ id: 'pct', label: 'Bank rate %', type: 'number', step: 'any', value: s.policy.bankRatePct || 5.5 }], { intro: 'Check the current bank rate on the RBI website. The interest owed is three times this rate, compounded monthly.' }); if (x) act(() => C.setBankRate(s, x.pct), v => 'Bank rate set to ' + v + '%'); },
    'ics': () => FP.download('tenderbridge-dates-' + C.today() + '.ics', C.toIcs(C.timeline(s, 90), s.company.name + ' (TenderBridge)'), 'text/calendar'),
    'pay-add': async d => { const c = C.contract(s, d.c), i = c.invoices.find(x => x.id === d.i), st = C.invoiceState(i); const x = await ask('Payment against ' + i.number, [{ id: 'amount', label: 'Amount received in the bank ₹', type: 'number', value: st.balance }, { id: 'mode', label: 'Mode', type: 'select', value: 'NEFT', options: C.PAY_MODES.map(m => [m, m]) }, { id: 'utr', label: 'UTR / cheque number' }, { id: 'date', label: 'Date', type: 'date', value: C.today() }, { id: 'tds', label: 'TDS deducted ₹', type: 'number' }, { id: 'other', label: 'Other deduction ₹ (penalty, retention)', type: 'number' }, { id: 'note', label: 'Note' }], { intro: 'Balance now ' + money(st.balance) + '. A part payment is fine: the rest stays outstanding.' }); if (x) act(() => C.addPayment(s, d.c, d.i, x), p => 'Recorded. Balance ' + money(C.invoiceState(i).balance)); },
    'inv-short': async d => { const x = await ask('Close as short paid', [{ id: 'reason', label: 'Why', placeholder: 'Buyer deducted LD for 2 weeks' }], { ok: 'Close short', danger: true, intro: 'The shortfall stays visible as disputed.' }); if (x) act(() => C.closeShort(s, d.c, d.i, x.reason), 'Closed as short'); },
    'user-add': async () => { const x = await ask('Add a person', [{ id: 'name', label: 'Name' }, { id: 'role', label: 'Role', type: 'select', value: 'bid_manager', options: Object.entries(C.ROLES).filter(([k]) => k !== 'auto') }]); if (x) act(() => C.addUser(s, x), u => u.name + ' added'); },
    'user-share': async d => { const x = await ask('Share a tender', [{ id: 't', label: 'Tender', type: 'select', options: s.tenders.filter(t => ['Reviewing', 'Bidding', 'Ready'].includes(t.stage)).map(t => [t.id, t.title]) }]); if (x && x.t) act(() => C.shareTender(s, d.u, x.t), 'Shared'); },
    'user-revoke': async d => { const u = s.users.find(x => x.id === d.u); const x = await ask('Remove ' + u.name + '\'s access', [{ id: 'reason', label: 'Reason (kept in the history)', placeholder: 'Engagement ended' }], { ok: 'Remove now', danger: true, intro: 'Takes effect immediately. Their tasks go back to each tender\'s owner. Everything they did stays in the history.' }); if (x) act(() => C.revokeUser(s, d.u, x.reason), 'Access removed'); },
    data: d => DATA[d.cmd] && DATA[d.cmd](),
    'setup-hide': () => act(() => { s.setupHidden = true; }, 'Hidden. Company and Settings still have everything.'),
    lfilter: d => { leadFilter = d.f; render(); },
    'watch-edit': async () => { const w = s.watch; const x = await ask('Words to watch for', [{ id: 'keywords', label: 'Look for (comma separated)', value: w.keywords.join(', '), placeholder: 'submersible pump, control panel', help: 'Your products from the company profile are always looked for too.' }, { id: 'exclude', label: 'Skip tenders that mention', value: w.exclude.join(', '), placeholder: 'solar, civil works' }, { id: 'states', label: 'Only these states (blank for any)', value: w.states.join(', ') }, { id: 'minValue', label: 'Smallest tender value worth it ₹ (optional)', type: 'number', value: w.minValue || '' }, { id: 'maxValue', label: 'Largest you can handle ₹ (optional)', type: 'number', value: w.maxValue || '' }], { intro: 'Used to sort the lists you paste. Nothing is searched online.' }); if (x) act(() => C.setWatch(s, x), 'Saved'); },
    'lead-paste': async () => { const x = await ask('Paste a list of tenders', [{ id: 'text', label: 'The list, as copied', type: 'textarea', rows: 10, placeholder: 'BID NO: GEM/2026/B/...\nItems: ...\nEnd Date: ...\n\n(or rows copied from a portal table, or a CSV)' }, { id: 'file', label: 'Or a .csv / .txt file', type: 'file', accept: '.csv,.txt,text/csv,text/plain' }, { id: 'source', label: 'Where it came from (optional)', placeholder: 'GeM search for "pump", 25 Dec' }], { ok: 'Read the list', intro: 'One tender per block or per line. Tenders already in the list are skipped.' }); if (!x) return; const text = x.file ? await readFile(x.file) : x.text; if (!text) { FP.toast('Paste the list or choose a file.'); return; } leadFilter = 'open'; act(() => C.addLeads(s, text, x.source || (x.file ? x.file.name : '')), r => r.added.length + ' new tender' + (r.added.length === 1 ? '' : 's') + ' found' + (r.duplicates ? ', ' + r.duplicates + ' already listed' : '') + '. Best matches first.'); },
    'lead-short': d => act(() => C.setLeadStatus(s, d.l, 'shortlisted'), 'Shortlisted. Its closing date is on Today and in the calendar.'),
    'lead-skip': async d => { const x = await ask('Not for us', [{ id: 'reason', label: 'Why, in a few words', placeholder: 'Not our product / too far / too big' }], { ok: 'Mark not for us' }); if (x) act(() => C.setLeadStatus(s, d.l, 'dismissed', x.reason), 'Marked not for us'); },
    'lead-track': async d => {
      const l = s.leads.find(x => x.id === d.l);
      const x = await ask('Add as a tender', [{ id: 'file', label: 'Tender document (PDF with text, or .txt)', type: 'file', accept: '.txt,.pdf,text/plain,application/pdf' }, { id: 'text', label: 'Or paste the tender text', type: 'textarea', rows: 6 }, { id: 'title', label: 'Short name', value: l.title }, { id: 'buyer', label: 'Buyer', value: l.buyer }, { id: 'ref', label: 'Reference', value: l.ref }],
        { ok: 'Read it', intro: 'Download the full document from the portal (you log in there yourself), then upload it here. ' + (l.closing ? 'If the document has no closing date, ' + E(dayText(l.closing)) + ' from the list is used.' : '') });
      if (!x) return;
      const text = x.file ? await fileText(x.file) : x.text; if (!text) { if (!x.file) FP.toast('The tender needs its document: upload it or paste the text.'); return; }
      const t = act(() => C.trackLead(s, d.l, { text, fileName: x.file ? x.file.name : 'Pasted text', title: x.title, buyer: x.buyer, ref: x.ref }), t => C.activeReqs(t).length + ' requirements read. Check them against the source.');
      if (t) { go('tender', { id: t.id, tab: 'requirements' }); if (AI.enabled) readWithAi(t.id); }
    },
    'vault-quick': async () => {
      const have = new Set(s.vault.map(v => v.type));
      const kinds = ['gst', 'pan', 'udyam', 'iso_9001', 'bis', 'turnover_cert', 'epf', 'oem_auth'].filter(k => !have.has(k));
      if (!kinds.length) return A['vault-add']();
      const x = await ask('Add your key documents', [{ id: 'kinds', label: 'Which do you have?', type: 'checks', options: kinds.map(k => [k, C.DOC_TYPES[k]]) }].concat(kinds.filter(k => ['iso_9001', 'bis', 'oem_auth'].includes(k)).map(k => ({ id: 'exp_' + k, label: C.DOC_TYPES[k] + ': valid until (if you have it)', type: 'date' }))),
        { ok: 'Add them', intro: 'Only the details are kept, not the files. Mark each one checked once you have compared it with the original.' });
      if (!x || !x.kinds.length) return;
      act(() => x.kinds.forEach(k => C.addVaultDoc(s, { type: k, title: C.DOC_TYPES[k], expires: x['exp_' + k] || '' })), () => x.kinds.length + ' added. Expiry dates can be changed with "Upload new version".');
    },
    'tender-edit': async d => { const t = T(d.id); const x = await ask('Tender details', [{ id: 'title', label: 'Short name', value: t.title }, { id: 'buyer', label: 'Buyer', value: t.buyer }, { id: 'ref', label: 'Tender reference', value: t.ref }, { id: 'url', label: 'Link', value: t.source.url }, { id: 'ownerId', label: 'Owner', type: 'select', value: t.ownerId, options: s.users.filter(u => !u.revoked && u.role !== 'consultant').map(u => [u.id, u.name + ' · ' + C.ROLES[u.role]]) }], { intro: 'The tender document itself never changes. For a corrigendum, add a new version.' }); if (x) act(() => C.updateTender(s, d.id, x), 'Saved'); },
    'set-deadline': async d => { const t = T(d.id); const x = await ask('Bid deadline', [{ id: 'date', label: 'Closing date', type: 'date', value: (t.deadline || '').slice(0, 10) }, { id: 'time', label: 'Time (optional)', type: 'time', value: (t.deadline || '').slice(11, 16) }, { id: 'note', label: 'Where it says so', placeholder: 'Portal page, bid end date' }], { intro: 'Use the date on the portal or in the document. It drives the reminders and the readiness check.' }); if (x) act(() => C.setDeadline(s, d.id, x), 'Deadline saved'); },
    'price-edit': async d => { const l = T(d.id).pricing.lines.find(x => x.id === d.l); const x = await ask('Change: ' + l.item, [{ id: 'item', label: 'Item', value: l.item }, { id: 'qty', label: 'Quantity', type: 'number', step: 'any', value: l.qty }, { id: 'unit', label: 'Unit', value: l.unit || '', placeholder: 'Nos, m, set' }, { id: 'unitCost', label: 'Your cost per unit ₹', type: 'number', step: 'any', value: l.unitCost }, { id: 'gstPct', label: 'GST % for this item (blank: the sheet rate)', type: 'number', step: 'any', value: l.gstPct == null ? '' : l.gstPct }, { id: 'supplier', label: 'Supplier', value: l.supplier }], { intro: l.basis === 'verbal' ? 'Still a verbal price: use "Supplier sent it in writing" once you have it.' : 'A change after approval needs a fresh approval.' }); if (x) act(() => C.updatePriceLine(s, d.id, d.l, x), 'Saved'); },
    'price-remove': async d => { const l = T(d.id).pricing.lines.find(x => x.id === d.l); if (await FP.confirm('Remove "' + l.item + '" from the costs?', { ok: 'Remove', danger: true })) act(() => C.removePriceLine(s, d.id, d.l), 'Removed'); },
    'csv-boq': d => FP.download('price-schedule-' + (T(d.id).ref || d.id).replace(/[^\w-]+/g, '_') + '.csv', '\ufeff' + C.toCsv(C.boqRows(T(d.id).pricing)), 'text/csv'),
    answers: d => { const t = T(d.id), k = t.tasks.find(x => x.id === d.k), r = t.requirements.find(x => x.id === k.reqId); showAnswers(k.title + ' ' + (r ? r.label + ' ' + r.clause : ''), k.title); },
    library: () => showAnswers('', 'Saved answers'),
    'ans-add': async () => { const x = await ask('Add a saved answer', [{ id: 'title', label: 'Name', placeholder: 'Bank details for refunds' }, { id: 'tags', label: 'Topics (comma separated)', placeholder: 'bank, refund, emd' }, { id: 'text', label: 'Text', type: 'textarea', rows: 7, help: 'Use {company}, {city}, {gstin}, {udyam}, {products}, {turnover_avg} or {experience} to fill from your profile; put what changes per tender in [brackets].' }]); if (x) act(() => C.addAnswer(s, x), 'Saved'); },
    'ans-edit': async d => { const a = s.library.find(x => x.id === d.a); const x = await ask('Edit: ' + a.title, [{ id: 'title', label: 'Name', value: a.title }, { id: 'tags', label: 'Topics', value: a.tags }, { id: 'text', label: 'Text', type: 'textarea', rows: 8, value: a.text }]); if (x) act(() => C.updateAnswer(s, d.a, x), 'Saved'); },
    'ans-remove': async d => { const a = s.library.find(x => x.id === d.a); if (await FP.confirm('Remove the saved answer "' + a.title + '"?', { ok: 'Remove', danger: true })) act(() => C.removeAnswer(s, d.a), 'Removed'); },
    'policy-edit': async () => { const p = s.policy; const x = await ask('Rules', [{ id: 'ownerApprovalAbove', label: 'Prices above this need the owner ₹', type: 'number', value: p.ownerApprovalAbove }, { id: 'expiringDays', label: 'Warn this many days before a document expires', type: 'number', value: p.expiringDays }, { id: 'deadlineWarnDays', label: 'Warn this many days before a bid deadline', type: 'number', value: p.deadlineWarnDays }]); if (x) act(() => C.setPolicy(s, x), 'Saved'); },
  };
  const split = v => String(v || '').split(',').map(x => x.trim()).filter(Boolean);
  /** Which shipments the invoice is for: received ones not yet invoiced are ticked. The MSME clock and "biggest blocker" use this link. */
  function shipmentField(cs) {
    const billed = new Set(cs.flatMap(c => c.invoices.flatMap(i => i.deliveryIds || [])));
    const opts = cs.flatMap(c => c.deliveries.map(d => [d.id, (cs.length > 1 ? c.number + ' · ' : '') + 'Shipment ' + d.shipment + ': ' + d.qty + ' dispatched ' + dayText(d.dispatched) + ' · ' + C.ACCEPT[d.acceptance] + (billed.has(d.id) ? ' · already invoiced' : '')]));
    return { id: 'deliveryIds', label: 'For which shipments', type: 'checks', options: opts, value: cs.length === 1 ? cs[0].deliveries.filter(d => d.received && !billed.has(d.id)).map(d => d.id) : [], none: 'No shipment recorded yet', help: 'The 45-day MSME clock starts from the acceptance of these shipments.' };
  }

  $('main').addEventListener('click', e => { const b = e.target.closest('[data-act]'); if (!b || b.disabled) return; e.preventDefault(); const fn = A[b.dataset.act]; if (fn) fn(b.dataset, b); });
  $('main').addEventListener('change', e => { const el = e.target.closest('[data-act-change]'); if (el && el.dataset.actChange === 'task-owner') act(() => C.assignTask(s, el.dataset.id, el.dataset.k, { ownerId: el.value }), k => 'Now owned by ' + uname(k.ownerId)); });
  $('main').addEventListener('input', e => { if (e.target.id === 'a-search') { auditQ = e.target.value.trim().toLowerCase(); const pos = e.target.selectionStart; render(); const el = $('a-search'); el.focus(); el.setSelectionRange(pos, pos); } });
  $('main').addEventListener('submit', e => {
    const f = e.target.closest('form[data-form]'); if (!f) return; e.preventDefault();
    const data = Object.fromEntries(new FormData(f).entries()); const id = f.dataset.id;
    if (f.dataset.form === 'decide') { const d = act(() => C.decide(s, id, data), d => d.choice === 'bid' ? 'Decided to bid. Tasks created.' : 'Marked No bid.'); if (d && d.choice === 'bid') go('tender', { id, tab: 'workspace' }); }
    if (f.dataset.form === 'pricing') act(() => C.setPricing(s, id, data), 'Assumptions saved');
    if (f.dataset.form === 'signoff') act(() => C.signOff(s, id, data.statement), 'Signed off. Submit on the portal, then record the reference.');
  });

  /* ---------- adding tenders ---------- */
  async function fileText(f) { if (/\.pdf$/i.test(f.name) || f.type === 'application/pdf') return pdfText(f); return readFile(f); }
  let pdfLib = null;
  async function pdfText(f) {
    try {
      if (!pdfLib) {
        await new Promise((res, rej) => { const sc = document.createElement('script'); sc.src = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js'; sc.onload = res; sc.onerror = () => rej(new Error('the PDF reader did not load (offline?). Copy the text and paste it instead')); document.head.appendChild(sc); });
        pdfLib = window.pdfjsLib; pdfLib.GlobalWorkerOptions.workerSrc = 'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';
      }
      const pdf = await pdfLib.getDocument({ data: new Uint8Array(await f.arrayBuffer()) }).promise; const out = [];
      for (let p = 1; p <= Math.min(pdf.numPages, 60); p++) {
        out.push('--- Page ' + p + ' ---');
        const items = (await (await pdf.getPage(p)).getTextContent()).items; let lastY = null, line = '';
        for (const it of items) { const y = Math.round(it.transform[5]); if (lastY !== null && Math.abs(y - lastY) > 3) { out.push(line); line = ''; } line += (line ? ' ' : '') + it.str; lastY = y; }
        out.push(line);
      }
      const text = out.join('\n');
      if (!text.replace(/--- Page \d+ ---/g, '').trim()) throw new Error('this PDF is a scan with no text inside. TenderBridge cannot read scans (no OCR here): paste the text, or type the key clauses');
      return text;
    } catch (e) { FP.toast('Could not read ' + f.name + ': ' + e.message, 8000); return ''; }
  }
  async function addTenderDialog() {
    const x = await ask('Add a tender', [
      { id: 'title', label: 'Short name', placeholder: 'Pump sets - Water Board' },
      { id: 'buyer', label: 'Buyer' },
      { id: 'file', label: 'Tender file (PDF with text, or .txt)', type: 'file', accept: '.txt,.pdf,text/plain,application/pdf' },
      { id: 'text', label: 'Or paste the tender text', type: 'textarea', rows: 6 },
      { id: 'channel', label: 'Where did it come from?', type: 'select', value: 'portal', options: Object.entries(C.CHANNELS) },
      { id: 'ref', label: 'Tender reference (optional)' },
      { id: 'url', label: 'Link (optional)' },
    ], { ok: 'Read it', intro: 'The file is kept exactly as received with a checksum. Scanned PDFs need the text pasted (there is no OCR in this prototype).' });
    if (!x) return;
    const text = x.file ? await fileText(x.file) : x.text;
    if (!text) { if (!x.file) FP.toast('Paste the text or choose a file.'); return; }
    const t = act(() => C.createTender(s, { title: x.title || (x.file ? x.file.name.replace(/\.\w+$/, '') : ''), buyer: x.buyer, ref: x.ref, url: x.url, channel: x.channel, fileName: x.file ? x.file.name : 'Pasted text', text }), t => C.activeReqs(t).length + ' requirements read. Check them against the source.');
    if (t) { go('tender', { id: t.id, tab: 'requirements' }); if (AI.enabled) readWithAi(t.id); }
  }
  let aiBusy = false;
  async function readWithAi(id) {
    if (aiBusy) return; aiBusy = true; FP.toast('Reading with ' + AI.providerLabel + '...');
    try {
      const t = T(id), p = C.aiPrompt(C.latest(t).text, { requirements: C.activeReqs(t) });
      const ai = await AI.json({ system: p.system, prompt: p.prompt, temperature: 0, maxTokens: 3000 });
      act(() => C.applyAi(s, id, ai, AI.providerLabel), r => 'AI read it: ' + r.changed + ' confidence change(s), ' + r.added + ' AI draft(s) to check');
    } catch (e) { FP.toast('AI did not read it (' + e.message + '). The rules reading stays.', 6000); }
    aiBusy = false;
  }

  /* ---------- your data: backup, restore, start your own, erase ---------- */
  const fileName = n => 'tenderbridge-' + n + '-' + C.today() + '.' + (n === 'backup' ? 'json' : 'csv');
  const DATA = {
    backup: () => { s.lastBackup = C.now(); save(); FP.download(fileName('backup'), JSON.stringify(s, null, 1), 'application/json'); render(); },
    restore: () => $('in-backup').click(),
    'csv-tenders': () => FP.download(fileName('tenders'), '﻿' + C.toCsv(s.tenders.map(t => { const na = C.nextAction(s, t); return { id: t.id, title: t.title, buyer: t.buyer, ref: t.ref, source: t.source.channel, stage: t.stage, deadline: t.deadline, owner: uname(t.ownerId), next_action: na.text, risk: na.risk, decision: t.decision ? t.decision.choice : '', outcome: t.outcome ? t.outcome.result : '', outcome_reason: t.outcome ? t.outcome.reason : '', l1_price: t.outcome ? t.outcome.l1Price || '' : '', l1_bidder: t.outcome ? t.outcome.l1Name || '' : '' }; })), 'text/csv'),
    'csv-audit': () => FP.download(fileName('audit'), '﻿' + C.toCsv(s.audit.map(a => Object.assign({}, a))), 'text/csv'),
    'csv-leads': () => FP.download(fileName('leads'), '﻿' + C.toCsv(C.leadRows(s, 'all').map(({ lead: l, match: m }) => ({ title: l.title, buyer: l.buyer, ref: l.ref, closing: l.closing, value: l.value || '', state: l.state, status: C.LEAD_STATUS[l.status], match: m.score, why: m.reasons.join('; '), link: l.url, source: l.source }))), 'text/csv'),
    sample: async () => { if (await FP.confirm('Replace everything in this browser with the made-up sample company?', { ok: 'Load the sample', danger: true })) { fresh(); go('today'); FP.toast('Sample company loaded'); } },
    'start-own': () => startOwn(),
    erase: async () => { if (await FP.confirm('Erase everything TenderBridge keeps in this browser? Save a backup first if you need it. This cannot be undone.', { ok: 'Erase everything', danger: true })) { try { localStorage.removeItem(KEY); } catch (e) { /* ignore */ } fresh(); go('today'); welcome(); } },
  };
  /** Set up a real company: one short form, then the getting-started list on Today. */
  async function startOwn() {
    const mine = !s.company.sample && (s.tenders.length || s.vault.length);
    const r = await ask('Set up your company', [
      { id: 'name', label: 'Company name' },
      { id: 'owner', label: 'Your name' },
      { id: 'city', label: 'City' },
      { id: 'products', label: 'What you sell (comma separated)', placeholder: 'Submersible pumps, control panels' },
      { id: 'states', label: 'States you supply to (optional)', placeholder: 'Madhya Pradesh, Maharashtra' },
      { id: 'keywords', label: 'Words to look for in tender lists (optional)', placeholder: 'pump, motor, panel', help: 'Your products are always looked for too.' },
      { id: 'gstin', label: 'GSTIN (optional)' },
      { id: 'udyam', label: 'Udyam number, if you are a micro or small enterprise (optional)' },
    ], { ok: 'Start', danger: !!mine, intro: mine ? 'This replaces the company now in this browser. Save a backup first (Settings) if you want to keep it.' : 'Takes a minute; change any of it later under Company. Everything stays in this browser.' });
    if (!r) return;
    const x = act(() => { const n = C.startCompany(r); s = n; return n; });
    if (x) { go('today'); FP.toast('Welcome, ' + C.user(s).name.split(' ')[0] + '. Work down the getting-started list.', 6000); }
  }
  function welcome() {
    let d = $('dlg-welcome');
    if (!d) { d = document.createElement('dialog'); d.id = 'dlg-welcome'; document.body.appendChild(d); }
    d.innerHTML = '<div class="welcome"><h2><span class="logo" aria-hidden="true">⬡</span> Welcome to TenderBridge</h2>' +
      '<p>One place for your government tenders: find the ones that fit, check you qualify, prepare the bid with your team, then track the order and the payment.</p>' +
      '<p class="small muted">Everything stays in this browser. TenderBridge never submits, signs or sends anything: you do that on the portal.</p>' +
      '<div class="welcome-acts"><button class="primary big" data-w="own"><b>Set up my company</b><small>Start empty with your own details</small></button>' +
      '<button class="big" data-w="sample"><b>Look around first</b><small>A made-up pump maker with four months of history</small></button>' +
      '<button class="big ghost" data-w="restore"><b>Restore a backup</b><small>A .json file saved from TenderBridge</small></button></div></div>';
    d.onclick = e => {
      const b = e.target.closest('[data-w]'); if (!b) return; d.close();
      if (b.dataset.w === 'own') startOwn();
      if (b.dataset.w === 'sample') FP.toast('This is the sample company. Settings, then "Set up my company", starts your own.', 6000);
      if (b.dataset.w === 'restore') $('in-backup').click();
    };
    if (!d.open) d.showModal();
  }
  $('in-backup').onchange = async e => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const x = JSON.parse(await readFile(f));
      if (!x || x.v !== 1 || !Array.isArray(x.tenders) || !Array.isArray(x.vault) || !x.company || !Array.isArray(x.users)) throw new Error('not a TenderBridge backup');
      if (!await FP.confirm('Replace everything here with ' + f.name + '?', { ok: 'Restore', danger: true })) return;
      s = C.upgrade(x); save(); go('today'); FP.toast('Backup restored');
    } catch (err) { FP.toast('Could not restore: ' + err.message, 5000); }
  };

  AI.mountSettings(() => render());
  FP.help({ key: 'tenderbridge', title: 'How TenderBridge works', steps: [
    'Find tenders: paste a list copied from GeM, CPPP or your state portal. The ones that match what you sell come first.',
    'Add a tender (upload the PDF or paste it). It is read into a checklist, each line next to the clause and page it came from. Tick the ones that look right.',
    'Eligibility checks them against your company and documents; expired certificates block. The bid score helps you decide: bid or no bid.',
    'Bidding creates tasks with owners. Price it (with the rate per unit for the portal), get it approved, run the readiness review, submit on the portal yourself, and record the reference here.',
    'After a win: the order, shipments, invoices, payments and deposits to get back. Today always shows what needs you first.'],
    note: 'Everything stays in this browser: save a backup from Settings. Tap any dotted word, such as EMD, for a plain explanation.' });
  window.__tb = { get state() { return s; }, go };
  route = fromHash();
  render();
})();
