/*
 * MarketLens day-trade practice and news screens, built on MarketTrade (trading.js, the port of the
 * india-* skills) and MarketLive (live.js). app.js calls window.MLViews[view](ctx, element) to draw one;
 * ctx carries the app's state and helpers. Nothing here places a real order: the only order path is the
 * app's SIMULATED paper engine, and only after the risk check passes.
 */
(function () {
  'use strict';
  const st = {
    clock: { mode: 'auto', time: '09:50' },
    scan: { list: 'nifty50', custom: '', result: null, running: false, error: '', pick: null },
    entry: { setup: 'orb', level: '', interval: '5m', orMinutes: 15, minVolX: 0 },
    trade: { stopMode: 'mid', stopValue: '', targetR: 2 },
    tm: { seed: 19, result: null, running: false, error: '' },
    news: {}, insiders: { scope: 'mine' },
  };
  const cache = {};
  /** Fetch once per key per `ttl` ms; redraw the current screen when it lands. */
  function load(ctx, key, fn, ttl = 60000) {
    const c = cache[key];
    if (c && (c.loading || Date.now() - c.at < ttl)) return c;
    const x = cache[key] = { key, loading: true, at: Date.now(), data: c && c.data, error: '' };
    const view = ctx.view;
    Promise.resolve().then(fn).then(d => { x.data = d; x.error = ''; }).catch(e => { x.error = e.message || String(e); })
      .then(() => { x.loading = false; x.at = Date.now(); if (ctx.view === view) ctx.softRender(); });
    return x;
  }
  let lastCtx = null;
  // "Try again" on any card that failed: forget that one fetch and redraw, which fetches it again
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-dt-retry]'); if (!b || !lastCtx) return;
    delete cache[b.dataset.dtRetry]; lastCtx.render();
  });
  const pad = n => String(n).padStart(2, '0');

  /* ---------- the clock: live now, or a replay of the last session at a chosen time ---------- */
  function clockOf(ctx) {
    const { T, L } = ctx, real = new Date(), ms = T.marketStatus(real, { extraHolidays: L.holidays });
    const open = ['open', 'closing-auction'].includes(ms.state);
    const replay = st.clock.mode === 'replay' || (st.clock.mode === 'auto' && !open) || !ctx.LIVE;
    if (!replay) return { now: real, replay: false, ms, day: ms.day, label: 'Live clock · ' + T.ist(real).hhmm + ' IST' };
    const day = ms.state === 'open' || ms.state === 'closing-auction' ? ms.day : ms.lastSession;
    const time = st.clock.mode === 'replay' ? st.clock.time : '15:30';
    return { now: new Date(T.istToMs(day, time)), replay: true, ms, day, time, label: 'REPLAY · ' + ctx.niceDate(day) + ' at ' + time + ' IST' };
  }
  function clockBar(ctx, ck, note) {
    const E = ctx.E;
    return '<div class="card clockbar"><div class="row"><b>' + E(ck.ms.label) + '</b><span class="spacer"></span><span class="pill' + (ck.replay ? ' replay' : ' live') + '">' + E(ck.label) + '</span></div>' +
      '<div class="row" style="margin-top:.4rem"><label class="inline"><input type="radio" name="ck" value="auto"' + (st.clock.mode === 'auto' ? ' checked' : '') + '> Live when NSE is open, else the last session</label>' +
      '<label class="inline"><input type="radio" name="ck" value="replay"' + (st.clock.mode === 'replay' ? ' checked' : '') + '> Replay the last session at</label><input type="time" id="ck-time" aria-label="Replay time (IST)" value="' + E(st.clock.time) + '" min="09:15" max="15:30" step="300" style="width:auto"></div>' +
      (note ? '<p class="small muted" style="margin:.3rem 0 0">' + note + '</p>' : '') + '</div>';
  }
  function wireClock(ctx, el) {
    el.querySelectorAll('input[name=ck]').forEach(r => r.onchange = () => { st.clock.mode = r.value; ctx.render(); });
    const t = el.querySelector('#ck-time'); if (t) t.onchange = () => { if (/^\d\d:\d\d$/.test(t.value)) { st.clock.time = t.value; st.clock.mode = 'replay'; ctx.render(); } };
  }

  /* ---------- shared pieces ---------- */
  /** A stock box that takes ANY NSE symbol (suggestions: your stocks, recents and NIFTY 50; Ctrl+K searches all of NSE). */
  function symField(ctx, id, value) {
    const seen = new Set(), list = ctx.knownList().filter(x => !seen.has(x.symbol) && seen.add(x.symbol)).slice(0, 400);
    return '<input id="' + id + '" list="' + id + '-l" value="' + ctx.E(value || '') + '" autocomplete="off" spellcheck="false" placeholder="any NSE symbol" style="text-transform:uppercase"><datalist id="' + id + '-l">' + list.map(x => '<option value="' + ctx.E(x.symbol) + '"' + (x.name && x.name !== x.symbol ? ' label="' + ctx.E(x.name) + '"' : '') + '>').join('') + '</datalist>';
  }
  /** Switch every step to a stock: load it (live bars, or SAMPLE ones offline), make it current, redraw. */
  async function chooseSym(ctx, v, after) {
    let sym;
    try { sym = await ctx.ensureSymbol(v); } catch (e) { ctx.act(() => { throw e; }); return null; }
    ctx.setSymbol(sym); if (after) after(sym); ctx.save(); ctx.render();
    return sym;
  }
  /** Is this an F&O (closing-auction) stock? Sets the flat-by (15:00 vs 15:10) and the MIS square-off. SAMPLE: yes. */
  function casOf(ctx, sym) {
    if (!ctx.LIVE) return true;
    const c = load(ctx, 'fo', () => ctx.L.api('nse', { kind: 'fo' }).then(b => new Set(b.symbols || [])), 864e5);
    return c.data ? c.data.has(sym) : true;
  }
  const defaultSym = ctx => ctx.day.symbol && ctx.day.symbol !== ctx.C.INDEX.symbol ? ctx.day.symbol : (ctx.s.watchlist[0] || 'RELIANCE');
  function intraday(ctx, sym, range = '5d', interval = '5m') {
    return load(ctx, 'i:' + sym + ':' + interval + ':' + range, () => ctx.L.intraday(sym, { interval, range }), ctx.LIVE ? 60000 : 1e12);
  }
  const groupDays = bars => { const m = new Map(); bars.forEach(b => { if (!m.has(b.d)) m.set(b.d, []); m.get(b.d).push(b); }); return m; };
  /** The session to look at: the clock's day if the bars have it, else the latest day in the bars. */
  function sessionOf(bars, day) { const g = groupDays(bars); const d = g.has(day) ? day : [...g.keys()].pop(); return { day: d, bars: g.get(d) || [] }; }
  function srcLine(ctx, text, sample) { return '<p class="small muted src">' + (sample ? '<span class="tag-sample">SAMPLE</span> ' : '<span class="tag-live">LIVE</span> ') + ctx.E(text) + '</p>'; }
  const busy = (c, what) => c.loading && !c.data ? '<div class="empty">Loading ' + what + '…</div>' : '';
  const errBox = (ctx, c) => c.error ? '<div class="empty err-box">' + ctx.E(c.error) + (c.key ? ' <button class="small-btn" data-dt-retry="' + ctx.E(c.key) + '">Try again</button>' : '') + '</div>' : '';

  /** A small intraday price line with the opening range shaded and the trigger marked. */
  function dayChart(ctx, bars, o = {}) {
    if (bars.length < 2) return '<div class="empty">Not enough bars to draw.</div>';
    const W = 760, H = 200, P = { l: 58, r: 10, t: 8, b: 22 }, E = ctx.E;
    const vals = bars.flatMap(b => [b.h, b.l]).concat(o.lines ? o.lines.map(x => x.v).filter(isFinite) : []);
    let lo = Math.min(...vals), hi = Math.max(...vals); const pd = (hi - lo) * 0.08 || 1; lo -= pd; hi += pd;
    const sx = i => P.l + i * (W - P.l - P.r) / (bars.length - 1), sy = v => P.t + (hi - v) * (H - P.t - P.b) / (hi - lo);
    let g = '';
    for (let k = 0; k <= 3; k++) { const v = lo + (hi - lo) * k / 3; g += '<line class="gl" x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + sy(v) + '" y2="' + sy(v) + '"/><text class="ax" x="' + (P.l - 6) + '" y="' + (sy(v) + 4) + '" text-anchor="end">' + E(ctx.num(v, 0)) + '</text>'; }
    [0, Math.floor(bars.length / 2), bars.length - 1].forEach((i, k) => { g += '<text class="ax" x="' + sx(i) + '" y="' + (H - 5) + '" text-anchor="' + (k === 0 ? 'start' : k === 2 ? 'end' : 'middle') + '">' + E(bars[i].time || '') + '</text>'; });
    if (o.or) { const n = Math.max(1, o.or.bars || 3); g += '<rect x="' + sx(0) + '" y="' + sy(o.or.high) + '" width="' + Math.max(2, sx(Math.min(n, bars.length - 1)) - sx(0)) + '" height="' + Math.max(1, sy(o.or.low) - sy(o.or.high)) + '" fill="var(--s2)" opacity=".18"/>'; }
    (o.lines || []).forEach(x => { if (isFinite(x.v)) g += '<line x1="' + P.l + '" x2="' + (W - P.r) + '" y1="' + sy(x.v) + '" y2="' + sy(x.v) + '" stroke="' + x.color + '" stroke-dasharray="5 4" stroke-width="1.3"/><text class="ax" x="' + (W - P.r - 4) + '" y="' + (sy(x.v) - 4) + '" text-anchor="end" fill="' + x.color + '">' + E(x.label) + '</text>'; });
    const d = bars.map((b, i) => (i ? 'L' : 'M') + sx(i).toFixed(1) + ' ' + sy(b.c).toFixed(1)).join('');
    let mark = '';
    if (o.trigger) { const i = bars.findIndex(b => b.time === o.trigger.barStart); if (i >= 0) mark = '<circle cx="' + sx(i) + '" cy="' + sy(bars[i].c) + '" r="5" fill="var(--up)" stroke="var(--bg)" stroke-width="2"/>'; }
    if (o.cut) { const i = bars.findIndex(b => b.time >= o.cut); if (i > 0) mark += '<line x1="' + sx(i) + '" x2="' + sx(i) + '" y1="' + P.t + '" y2="' + (H - P.b) + '" stroke="var(--muted)" stroke-width="1"/>'; }
    return '<div class="chart daychart"><svg viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + E(o.label || 'Intraday price') + '">' + g + '<path d="' + d + '" fill="none" stroke="var(--s1)" stroke-width="1.8" stroke-linejoin="round"/>' + mark + '</svg></div>';
  }
  /**
   * The setup carried from step to step (scan -> entry -> exit/size/risk -> time machine): one strip that shows
   * what each step handed on, so nothing is typed twice. `m` is the trade model when the plan is for this stock.
   */
  const planAlertsOn = (ctx, sym) => { const today = ctx.T.ist(new Date()).day; return (ctx.s.priceAlerts || []).some(r => r.fromPlan && r.symbol === sym && r.active !== false && !r.rang && (!r.date || r.date >= today)); };
  function setupStrip(ctx, sym, m) {
    const E = ctx.E, mo = ctx.money, pk = st.scan.pick && st.scan.pick.symbol === sym ? st.scan.pick : null, p = ctx.day.plan && ctx.day.plan.symbol === sym ? ctx.day.plan : null;
    const alertsOn = planAlertsOn(ctx, sym);
    const cell = (k, v, sub, cls) => '<div class="ss-cell"><span>' + E(k) + '</span><b class="' + (cls || '') + '">' + v + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
    return '<div class="card setup-strip" id="dt-setup"><div class="ss-row">' +
      cell('Stock', E(sym), E(ctx.nameOf(sym) !== sym ? ctx.nameOf(sym) : '')) +
      cell('1 · Scanner', pk ? E(pk.label) : '-', pk && pk.level ? 'level ' + mo(pk.level) : '') +
      cell('2 · Entry', p && p.entry ? mo(p.entry) : '-', p && p.entry ? E((p.triggered ? 'triggered ' : 'what-if ') + (p.entryTime || '')) : 'not timed yet') +
      cell('Stop', m && m.ex && m.ex.ok ? mo(m.ex.stop) : '-', m && m.ex && m.ex.ok ? E(m.ex.stopLabel) : '', 'down') +
      cell('Target', m && m.ex && m.ex.ok ? mo(m.ex.target) : '-', m && m.ex && m.ex.ok ? m.ex.targetR + 'R' : '', 'up') +
      cell('3 · Shares', m && m.size && m.size.ok ? String(m.size.qty) : '-', m && m.risk ? (m.risk.pass ? 'risk check PASS' : 'risk check BLOCKED') : '') +
      cell('Alerts', alertsOn ? 'set' : '-', alertsOn ? 'stop, target, flat-by' : '') +
      '</div></div>';
  }
  const statusPill = (ctx, status) => '<span class="stp stp-' + ctx.E(status) + '">' + ctx.E(String(status).toUpperCase()) + '</span>';

  /* ========================================================= Chart scanner (india-scanner) */
  async function runScan(ctx) {
    const { L, T, C } = ctx, sc = st.scan;
    sc.running = true; sc.error = ''; ctx.render();
    try {
      let list, listNote = '';
      if (sc.list === 'custom') {
        const raw = String(sc.custom || '').split(/[\s,;]+/).filter(Boolean);
        list = [...new Set(raw.map(x => ctx.I.normSymbol(x)).filter(Boolean))].slice(0, 100);
        if (!list.length) throw new Error('Type the symbols to scan, like IRCTC, TATAPOWER, ETERNAL.');
        if (!ctx.LIVE) for (const x of list) await ctx.ensureSymbol(x);
      } else if (sc.list === 'mine') {
        list = [...new Set(ctx.s.watchlist.concat(ctx.holdingsSyms()))].filter(x => x !== C.INDEX.symbol);
        if (!list.length) throw new Error('Your watchlist and holdings are empty. Pick another list or type your own.');
      } else if (!ctx.LIVE) list = C.UNIVERSE.map(u => u.symbol);
      else { const ix = await L.indexList(sc.list); list = ix.items.map(x => x.symbol); listNote = ix.source; }
      const ck = clockOf(ctx);
      const [daily, intra] = await Promise.all([L.dailyMany(list, '6mo'), L.intradayMany(list, { interval: '5m', range: '5d' })]);
      const rows = list.map(sym => {
        const d = daily.results[sym], i = intra.results[sym];
        const row = { symbol: sym, ok: !!(d && d.ok), error: d && !d.ok ? d.error : (d ? '' : 'no prices'), hits: [], orb: null, price: null };
        if (d && d.ok) { row.price = d.bars[d.bars.length - 1].c; row.close = d.bars[d.bars.length - 1].d; try { row.hits = T.scanDaily(d.bars, { now: ck.now }); row.skipped = row.hits.skipped; } catch (e) { row.error = e.message; } }
        if (i && i.ok && i.bars.length) { const ses = sessionOf(i.bars, ck.day); try { row.orb = T.scanOrb(ses.bars, { now: ck.now, day: ses.day, cas: casOf(ctx, sym) }); row.orbDay = ses.day; } catch (e) { row.orbErr = e.message; } }
        return row;
      });
      sc.result = { rows, at: new Date(), clock: ck.label, source: daily.sample ? 'SAMPLE daily and 5-minute bars (generated)' : 'Yahoo daily (6 months) and 5-minute bars (5 days), unofficial, delayed ~15 min', sample: !!daily.sample, list: sc.list, listNote };
    } catch (e) { sc.error = e.message; }
    sc.running = false; if (ctx.view === 'scan') ctx.render();
  }
  function renderScan(ctx, el) {
    const { E, T, C } = ctx, sc = st.scan, r = sc.result, ck = clockOf(ctx);
    const hitRows = r ? r.rows.filter(x => x.hits.length || (x.orb && x.orb.hit)) : [];
    el.innerHTML = '<h2 class="view-title">Chart scanner</h2><p class="view-sub">Finds stocks whose charts match a setup worth studying: 20-day closing-high breakout, bull flag, reclaimed the 20-day average, oversold and oversold bounce on daily closes, and the opening-range breakout (09:15 to 09:30) on 5-minute bars. Rules from india-scanner. A match is a pattern, not a recommendation.</p>' +
      clockBar(ctx, ck, 'The opening-range check uses this clock: a bar counts only once it has closed.') +
      '<div class="card"><div class="row"><label for="sc-list" style="margin:0">Scan</label><select id="sc-list" style="width:auto">' +
        [['nifty50', ctx.LIVE ? 'NIFTY 50 (NSE’s current list)' : 'the 15 SAMPLE stocks']].concat(ctx.LIVE ? [['niftynext50', 'NIFTY Next 50']] : [], [['mine', 'My watchlist and holdings'], ['custom', 'Stocks I type']])
          .map(o => '<option value="' + o[0] + '"' + (sc.list === o[0] ? ' selected' : '') + '>' + E(o[1]) + '</option>').join('') + '</select>' +
        (sc.list === 'custom' ? '<input id="sc-custom" aria-label="Your own symbols, comma separated" value="' + E(sc.custom) + '" placeholder="IRCTC, TATAPOWER, ETERNAL" style="flex:1;min-width:12rem;text-transform:uppercase" spellcheck="false">' : '') +
      '<button class="primary" id="sc-run"' + (sc.running ? ' disabled' : '') + '>' + (sc.running ? 'Scanning…' : 'Run scan') + '</button><span class="spacer"></span>' + (ctx.LIVE ? '' : '<span class="tag-sample">SAMPLE</span>') + '</div>' +
      (r && r.listNote ? '<p class="small muted">List: ' + E(r.listNote) + '</p>' : '') +
      (sc.error ? '<div class="empty err-box">' + E(sc.error) + '</div>' : '') +
      (r ? srcLine(ctx, r.source + ' · scanned ' + T.ist(r.at).hhmm + ' IST · ' + r.clock, r.sample) +
        '<p class="insight" id="sc-summary">' + hitRows.length + ' of ' + r.rows.length + ' stocks matched at least one setup.' + (r.rows.some(x => !x.ok) ? ' No prices for ' + r.rows.filter(x => !x.ok).map(x => x.symbol).join(', ') + '.' : '') + '</p>' +
        '<div class="table-wrap"><table class="tbl" id="sc-table"><thead><tr><th>Stock</th><th class="num">Close ₹</th><th>Daily setups</th><th>Opening range (' + E(r.rows.find(x => x.orbDay) ? ctx.niceDate(r.rows.find(x => x.orbDay).orbDay) : 'last session') + ')</th><th></th></tr></thead><tbody>' +
        r.rows.slice().sort((a, b) => (b.hits.length + (b.orb && b.orb.hit ? 1 : 0)) - (a.hits.length + (a.orb && a.orb.hit ? 1 : 0)) || a.symbol.localeCompare(b.symbol)).map(x =>
          '<tr><td><b>' + E(x.symbol) + '</b></td><td class="num">' + (x.price != null ? ctx.money(x.price) : '-') + '</td><td>' +
          (x.hits.length ? x.hits.map(h => '<span class="chip" title="' + E(h.detail) + '">' + E(h.label) + '</span>').join(' ') : '<small class="muted">' + E(x.error || (x.skipped ? 'skipped: ' + x.skipped : 'none')) + '</small>') + '</td><td>' +
          (x.orb ? (x.orb.hit ? '<span class="up">broke out ' + E(x.orb.hit.time) + ' at ' + ctx.money(x.orb.hit.price) + '</span>' : '<small class="muted">' + E(x.orb.check ? x.orb.check.status : x.orb.reason) + '</small>') : '<small class="muted">' + E(x.orbErr || 'no 5-minute bars') + '</small>') + '</td>' +
          '<td class="nowrap"><button data-scan-use="' + E(x.symbol) + '"' + (x.ok ? '' : ' disabled') + '>Time the entry →</button></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">Press Run scan. ' + (ctx.LIVE ? 'It reads about 100 charts from Yahoo through this site, so it takes a few seconds.' : 'SAMPLE mode scans the 15 generated stocks.') + '</div>') + '</div>';
    wireClock(ctx, el);
    el.querySelector('#sc-list').onchange = e => { sc.list = e.target.value; sc.result = null; ctx.render(); };
    const cu = el.querySelector('#sc-custom'); if (cu) { cu.onchange = () => { sc.custom = cu.value.toUpperCase(); }; cu.onkeydown = e => { if (e.key === 'Enter') { sc.custom = cu.value.toUpperCase(); runScan(ctx); } }; }
    el.querySelector('#sc-run').onclick = () => { if (cu) sc.custom = cu.value.toUpperCase(); runScan(ctx); };
    // hand the hit to step 2: the stock, and the setup to time (a 20-day breakout passes its level)
    el.querySelectorAll('[data-scan-use]').forEach(b => b.onclick = () => {
      const row = r.rows.find(x => x.symbol === b.dataset.scanUse); if (!row) return;
      const brk = row.hits.find(h => h.level != null && h.setup === 'breakout_20d') || row.hits.find(h => h.level != null);
      const orbHit = row.orb && row.orb.hit;
      sc.pick = { symbol: row.symbol, label: orbHit ? 'opening-range breakout ' + orbHit.time : brk ? brk.label : (row.hits[0] ? row.hits[0].label : 'no setup'), level: !orbHit && brk ? brk.level : null };
      chooseSym(ctx, row.symbol, sym => { const en = st.entry; en.symbol = sym; if (sc.pick.level) { en.setup = 'level'; en.level = String(sc.pick.level); } else en.setup = 'orb'; ctx.go('entry'); });
    });
  }

  /* ========================================================= Entry timer (india-entry) */
  function entryState(ctx) {
    const en = st.entry, sym = en.symbol || defaultSym(ctx); en.symbol = sym;
    const ck = clockOf(ctx), c = intraday(ctx, sym, '5d', en.interval);
    if (!c.data) return { sym, ck, c };
    const ses = sessionOf(c.data.bars, ck.day);
    let ec = null, err = '';
    try { ec = ctx.T.entryCheck(ses.bars, { setup: en.setup, level: en.setup === 'level' ? +en.level : undefined, orMinutes: +en.orMinutes, intervalMin: en.interval === '1m' ? 1 : 5, minVolumeX: +en.minVolX || 0, now: ses.day === ck.day ? ck.now : new Date(ctx.T.istToMs(ses.day, '15:30')), day: ses.day }); }
    catch (e) { err = e.message; }
    return { sym, ck, c, ses, ec, err };
  }
  function renderEntry(ctx, el) {
    const { E, T } = ctx, en = st.entry, x = entryState(ctx), ec = x.ec;
    const cut = x.ck.replay && x.ses && x.ses.day === x.ck.day ? x.ck.time : null;
    const shown = x.ses ? (cut ? x.ses.bars.filter(b => b.time < cut) : x.ses.bars) : [];
    el.innerHTML = '<h2 class="view-title">Entry timer</h2><p class="view-sub">Watches a setup bar by bar and names the moment it confirms: the first completed bar that CLOSES above the opening-range high (or your level). A wick above is not an entry. Rules from india-entry. It never places an order.</p>' +
      setupStrip(ctx, x.sym, ctx.day.plan && ctx.day.plan.symbol === x.sym ? tradeModel(ctx) : null) +
      clockBar(ctx, x.ck, x.ck.replay ? 'Replaying: bars after the clock time are hidden and do not count.' : 'Live: bars from Yahoo arrive about 15 minutes late, so a trigger here is late too.') +
      '<div class="card"><div class="form-grid">' +
      '<div><label for="en-sym">Stock (NSE)</label>' + symField(ctx, 'en-sym', x.sym) + '</div>' +
      '<div><label for="en-setup">Setup</label><select id="en-setup"><option value="orb"' + (en.setup === 'orb' ? ' selected' : '') + '>Opening-range breakout</option><option value="level"' + (en.setup === 'level' ? ' selected' : '') + '>Close above my level</option></select></div>' +
      '<div><label for="en-level">My level ₹</label><input id="en-level" type="number" step="any" value="' + E(en.level) + '" placeholder="for the level setup"' + (en.setup === 'level' ? '' : ' disabled') + '></div>' +
      '<div><label for="en-or">Opening range (minutes)</label><select id="en-or">' + [15, 30].map(n => '<option' + (+en.orMinutes === n ? ' selected' : '') + '>' + n + '</option>').join('') + '</select></div>' +
      '<div><label for="en-int">Bars</label><select id="en-int"><option value="5m"' + (en.interval === '5m' ? ' selected' : '') + '>5-minute</option><option value="1m"' + (en.interval === '1m' ? ' selected' : '') + '>1-minute</option></select></div>' +
      '<div><label for="en-vol">Volume check (x range average, 0 = off)</label><input id="en-vol" type="number" step="0.1" min="0" value="' + E(en.minVolX) + '"></div></div></div>' +
      '<div class="card" id="en-out">' + busy(x.c, 'bars for ' + x.sym) + errBox(ctx, x.c) +
      (x.c.data ? srcLine(ctx, x.c.data.source + (x.ses && x.ses.day !== x.ck.day ? ' · showing ' + ctx.niceDate(x.ses.day) + ', the latest session in the data' : ''), x.c.data.sample) : '') +
      (x.err ? '<div class="empty err-box">' + E(x.err) + '</div>' : '') +
      (ec ? '<div class="row"><h3 style="margin:0">' + E(x.sym) + ' · ' + E(ctx.niceDate(ec.day || x.ses.day)) + '</h3><span class="spacer"></span>' + statusPill(ctx, ec.status) + '</div>' +
        '<ul class="lines">' + (ec.lines || [ec.text]).map(l => '<li>' + E(l) + '</li>').join('') + '</ul>' +
        (ec.or ? '<div class="facts"><div class="fact"><span>Range high</span><b>' + ctx.money(ec.or.high) + '</b><small>' + E(ec.or.from + '-' + ec.or.to) + '</small></div><div class="fact"><span>Range low</span><b>' + ctx.money(ec.or.low) + '</b><small>' + ec.or.bars + ' of ' + ec.or.expected + ' bars</small></div><div class="fact"><span>Midpoint</span><b>' + ctx.money(ec.or.mid) + '</b><small>default stop</small></div>' +
          (ec.trigger ? '<div class="fact"><span>Trigger</span><b class="up">' + ctx.money(ec.trigger.price) + '</b><small>' + E(ec.trigger.timeLabel || ec.trigger.time) + (ec.trigger.volX ? ' · ' + ctx.num(ec.trigger.volX, 2) + 'x volume' : '') + '</small></div>' : ec.last ? '<div class="fact"><span>Last closed bar</span><b>' + ctx.money(ec.last.close) + '</b><small>' + E(ec.last.barStart) + ' bar' + (ec.gapPct != null ? ' · ' + ctx.num(ec.gapPct, 2) + '% from the level' : '') + '</small></div>' : '') + '</div>' : '') +
        dayChart(ctx, shown, { or: ec.or, trigger: ec.trigger, lines: ec.level && ec.setup === 'level' ? [{ v: ec.level, color: 'var(--s3)', label: 'level' }] : [], label: x.sym + ' intraday' }) +
        '<div class="row" style="margin-top:.6rem"><button class="primary" id="en-plan"' + (ec.or || ec.level ? '' : ' disabled') + '>Plan the exit, size and risk</button><button data-goto="news" data-sym="' + E(x.sym) + '">Check the news first</button></div>' +
        '<p class="small muted">' + (ec.trigger ? 'Next: set the stop and target BEFORE buying.' : 'Not triggered: a plan from here uses the level as a "what if it breaks out" entry, one tick above.') + ' Nothing was placed.</p>' : '') + '</div>';
    wireClock(ctx, el);
    const re = () => ctx.render();
    el.querySelector('#en-sym').onchange = e => chooseSym(ctx, e.target.value, s => { en.symbol = s; });
    el.querySelector('#en-setup').onchange = e => { en.setup = e.target.value; re(); };
    el.querySelector('#en-level').onchange = e => { en.level = e.target.value; re(); };
    el.querySelector('#en-or').onchange = e => { en.orMinutes = +e.target.value; re(); };
    el.querySelector('#en-int').onchange = e => { en.interval = e.target.value; re(); };
    el.querySelector('#en-vol').onchange = e => { en.minVolX = Math.max(0, +e.target.value || 0); re(); };
    const pl = el.querySelector('#en-plan');
    if (pl) pl.onclick = () => {
      const tick = T.tickSize(ec.level || ec.or.high);
      const entry = ec.trigger ? ec.trigger.price : T.roundUpTick((ec.level || ec.or.high) + tick, tick);
      ctx.day.plan = { symbol: x.sym, entry, or: ec.or ? { high: ec.or.high, low: ec.or.low } : null, entryTime: ec.trigger ? ec.trigger.time : (x.ck.replay ? x.ck.time : T.ist(new Date()).hhmm), day: x.ses.day, triggered: !!ec.trigger, source: x.c.data.source, sample: x.c.data.sample };
      ctx.go('trade');
    };
  }

  /* ========================================================= Exit, size and risk (india-exit, india-budget, india-risk) */
  function bandOf(ctx, sym) {
    if (!ctx.LIVE) return null;
    return load(ctx, 'band:' + sym, () => ctx.L.api('nse', { kind: 'bands', symbols: sym }).then(b => (b.bands || {})[sym] || null), 864e5);
  }
  function tradeModel(ctx) {
    const { T } = ctx, s = ctx.s, cfg = s.dayRisk, tr = st.trade, ck = clockOf(ctx);
    const p = ctx.day.plan || { symbol: defaultSym(ctx) };
    // opened straight on this step: take the opening range (and a what-if entry one tick over it) from the session's 5-minute bars
    if (!p.or && !p.entry && !tr.orHigh) {
      const c = intraday(ctx, p.symbol, '5d', '5m');
      if (c.data && c.data.bars.length) {
        try {
          const ses = sessionOf(c.data.bars, ck.day), ec = T.entryCheck(ses.bars, { setup: 'orb', orMinutes: 15, intervalMin: 5, now: new Date(T.istToMs(ses.day, '15:30')), day: ses.day });
          if (ec.or) { const tick = T.tickSize(ec.or.high); Object.assign(p, { or: { high: ec.or.high, low: ec.or.low }, entry: ec.trigger ? ec.trigger.price : T.roundUpTick(ec.or.high + tick, tick), entryTime: ec.trigger ? ec.trigger.time : '09:30', day: ses.day, triggered: !!ec.trigger, source: 'Opening range of ' + ctx.niceDate(ses.day) + ' from ' + c.data.source + ' (filled in for you)', sample: c.data.sample }); ctx.day.plan = p; }
        } catch (e) { /* leave the plan empty: the form says what is missing */ }
      }
    }
    const sym = p.symbol, last = ctx.lastBar(sym), fresh = last ? last.c : p.entry;
    const entry = +(tr.entry != null && tr.entrySym === sym ? tr.entry : p.entry || fresh || 0);
    const or = p.or || (tr.orHigh ? { high: +tr.orHigh, low: +tr.orLow } : null);
    const daily = ctx.barsOf(sym), cas = casOf(ctx, sym);
    const atr = daily && daily.length > 15 ? T.atrOf(daily.map(b => ({ h: b.h, l: b.l, c: b.c })), 14) : null;
    const ex = T.exitPlan({ entry, or, stopMode: tr.stopMode, stopValue: tr.stopValue === '' ? undefined : +tr.stopValue, atr: atr && atr.atr, targetR: +tr.targetR, day: p.day || ck.day, entryTime: p.entryTime, cas });
    const bc = bandOf(ctx, sym), band = bc && bc.data;
    let size = null, risk = null;
    // a replay checks the rules at the plan's own entry time on that session (else at the replay clock)
    const at = ck.replay && p.day && p.entryTime && /^\d\d:\d\d$/.test(p.entryTime) ? new Date(T.istToMs(p.day, p.entryTime)) : ck.now;
    if (ex.ok) {
      size = T.sizePosition({ entry, stop: ex.stop, target: ex.target, budget: cfg.budget, cash: cfg.budget, maxLossPerTrade: cfg.max_loss_per_trade_inr, maxPositionPct: cfg.max_position_pct, maxOrder: cfg.max_order_inr, cashBufferPct: cfg.cash_buffer_pct, minRewardRisk: cfg.min_reward_risk, product: 'MIS', symbol: sym, series: band ? band.series : undefined });
      const today = T.ist(at).day, logs = (s.dayLog || []).filter(d => d.day === today);
      risk = T.riskCheck({ symbol: sym, side: 'BUY', qty: size.qty, entry, stop: ex.stop, target: ex.target, product: 'MIS', freshPrice: ck.replay ? entry : fresh, series: band ? band.series : 'EQ', band: band && /^\d/.test(band.band) ? +band.band : undefined, prevClose: band && /^\d/.test(band.band) && daily && daily.length > 1 ? daily[daily.length - 2].c : undefined, now: at, cas },
        Object.assign({}, cfg), { trades: logs.length, riskUsed: logs.reduce((a, d) => a + (d.maxLoss || 0), 0), placedSymbols: logs.map(d => d.symbol), cash: cfg.budget });
    }
    return { p, sym, entry, or, ex, size, risk, ck, atr, band, fresh, at, cas };
  }
  function renderTrade(ctx, el) {
    const { E, T } = ctx, s = ctx.s, cfg = s.dayRisk, tr = st.trade, m = tradeModel(ctx), mo = ctx.money;
    const realClock = !m.ck.replay, mkt = ['open', 'closing-auction'].includes(m.ck.ms.state);
    const canPaper = !!(m.risk && m.risk.pass && realClock && mkt && ctx.LIVE);
    const why = !m.risk ? 'Fix the plan first.' : !m.risk.pass ? 'Blocked by the risk check: ' + m.risk.blocked.join('; ') : !ctx.LIVE ? 'SAMPLE mode: practise the plan here; paper fills need live prices.' : !realClock || !mkt ? 'Paper fills happen only at a live price while NSE is open. This is a replay.' : '';
    const ticket = m.ex.ok && m.size && m.size.ok ? ctx.AL.paperTicket({ symbol: m.sym, qty: m.size.qty, entry: m.entry, stop: m.ex.stop, target: m.ex.target, flatBy: m.ex.flatBy, product: 'MIS' }) : null;
    const planDay = m.p.day || m.ck.day;
    const alertsOn = planAlertsOn(ctx, m.sym);
    const cfgField = (k, label, step) => '<div><label for="cf-' + k + '">' + E(label) + '</label><input id="cf-' + k + '" data-cf="' + k + '" type="number" step="' + (step || 'any') + '" value="' + E(cfg[k]) + '"></div>';
    el.innerHTML = '<h2 class="view-title">Exit, size &amp; risk ' + ctx.SIM + '</h2><p class="view-sub">Three steps before any practice buy, as the india-exit, india-budget and india-risk skills do them: set the stop and target, size the position inside your four limits with Zerodha charges, then check every rule. A failed rule blocks the trade and says why.</p>' +
      setupStrip(ctx, m.sym, m) +
      clockBar(ctx, m.ck, 'The risk check tests the entry-time window and the flat-by time against this clock.') +
      '<div class="card"><h3>The plan</h3>' + (m.p.source ? srcLine(ctx, 'From the entry timer: ' + m.p.source + (m.p.triggered ? '' : ' · not triggered: a what-if entry'), m.p.sample) : '') +
      '<div class="form-grid"><div><label for="tr-sym">Stock</label>' + symField(ctx, 'tr-sym', m.sym) + '</div>' +
      '<div><label for="tr-entry">Entry ₹</label><input id="tr-entry" type="number" step="any" value="' + E(m.entry || '') + '"></div>' +
      '<div><label for="tr-orh">Opening range high ₹</label><input id="tr-orh" type="number" step="any" value="' + E(m.or ? m.or.high : '') + '"></div>' +
      '<div><label for="tr-orl">Opening range low ₹</label><input id="tr-orl" type="number" step="any" value="' + E(m.or ? m.or.low : '') + '"></div>' +
      '<div><label for="tr-stopmode">Stop</label><select id="tr-stopmode">' + [['mid', 'Range midpoint (default)'], ['low', 'Range low'], ['pct', '% below entry'], ['atr', 'ATR multiple'], ['price', 'My price']].map(o => '<option value="' + o[0] + '"' + (tr.stopMode === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
      '<div><label for="tr-stopval">Stop value</label><input id="tr-stopval" type="number" step="any" value="' + E(tr.stopValue) + '" placeholder="% / ATR x / ₹"' + (/pct|atr|price/.test(tr.stopMode) ? '' : ' disabled') + '></div>' +
      '<div><label for="tr-r">Target</label><select id="tr-r">' + [1, 1.5, 2, 3].map(r => '<option value="' + r + '"' + (+tr.targetR === r ? ' selected' : '') + '>' + r + 'R</option>').join('') + '</select></div></div></div>' +
      '<div class="grid two-col"><div class="card" id="tr-exit"><div class="row"><h3 style="margin:0">1. Exit plan</h3><span class="spacer"></span>' + (m.ex.ok ? '<span class="stp stp-ok">OK</span>' : '<span class="stp stp-blocked">REFUSED</span>') + '</div>' +
      (m.ex.ok ? '<div class="facts"><div class="fact"><span>Stop</span><b class="down">' + mo(m.ex.stop) + '</b><small>' + E(m.ex.stopLabel) + '</small></div><div class="fact"><span>Target</span><b class="up">' + mo(m.ex.target) + '</b><small>' + E(m.ex.targetLabel) + '</small></div><div class="fact"><span>Risk a share</span><b>' + mo(m.ex.risk) + '</b><small>' + ctx.num(m.ex.riskPct, 2) + '% · tick ₹' + ctx.num(m.ex.tick, 2) + '</small></div><div class="fact"><span>Flat by</span><b>' + E(m.ex.flatBy) + '</b><small>MIS square-off ' + E(m.ex.squareOff) + '</small></div></div>' : '') +
      '<pre class="plain">' + E(m.ex.text) + '</pre>' + (m.ex.warnings.length ? '<ul class="checks">' + m.ex.warnings.map(w => '<li class="warn">' + E(w) + '</li>').join('') + '</ul>' : '') + '</div>' +
      '<div class="card" id="tr-size"><div class="row"><h3 style="margin:0">2. Position size</h3><span class="spacer"></span>' + (m.size ? (m.size.ok ? '<span class="stp stp-ok">' + m.size.qty + ' SHARES</span>' : '<span class="stp stp-blocked">NONE</span>') : '') + '</div>' +
      (m.size ? '<p class="insight">' + E(m.size.text) + '</p>' + (m.size.limits.length ? '<table class="tbl"><thead><tr><th>Limit</th><th class="num">Max shares</th><th>How</th></tr></thead><tbody>' + m.size.limits.map(l => '<tr class="' + (l.binds ? 'binds' : '') + '"><td>' + E(l.label) + (l.binds ? ' <b>decides</b>' : '') + '</td><td class="num">' + l.maxQty + '</td><td><small>' + E(l.text) + '</small></td></tr>').join('') + '</tbody></table>' : '') +
        (m.size.ok ? '<p class="small">Charges in and out at the stop (Zerodha MIS): ' + mo(m.size.charges.total) + ' · loss at the stop ' + mo(m.size.lossAtStop) + ' · gain at the target after charges ' + mo(m.size.gainAtTarget) + '</p>' : '') : '<div class="empty">Needs a valid exit plan.</div>') + '</div></div>' +
      '<div class="card" id="tr-risk"><div class="row"><h3 style="margin:0">3. Risk check</h3><span class="spacer"></span>' + (m.risk ? (m.risk.pass ? '<span class="stp stp-ok">PASS</span>' : '<span class="stp stp-blocked">BLOCKED</span>') : '') + '</div>' +
      '<p class="small muted">Checked as of ' + E(ctx.niceDate(T.ist(m.at).day) + ' ' + T.ist(m.at).hhmm) + ' IST' + (m.ck.replay ? ' (replay' + (m.at !== m.ck.now ? ': the plan’s entry time' : '') + ')' : '') + (m.band ? ' · NSE series ' + E(m.band.series) + ', price band ' + E(m.band.band) : '') + '.</p>' +
      (m.risk ? '<ul class="checks">' + m.risk.checks.map(c => '<li class="' + (c.ok ? 'ok' : 'bad') + '"><b>' + E(c.rule) + '</b> ' + E(c.text) + '</li>').join('') + '</ul>' + (m.risk.warnings.length ? '<ul class="checks">' + m.risk.warnings.map(w => '<li class="warn">' + E(w) + '</li>').join('') + '</ul>' : '') : '<div class="empty">Needs a valid exit plan.</div>') +
      (ticket ? '<div class="ticket" id="tr-ticket"><div class="row"><b>The ticket</b><span class="spacer"></span>' + ctx.SIM + '</div>' + (ticket.ok ? '<ul class="lines">' + ticket.lines.map(l => '<li>' + E(l) + '</li>').join('') + '</ul>' : '<p class="small">' + E(ticket.text) + '</p>') + '</div>' : '') +
      '<div class="row" style="margin-top:.6rem"><button class="primary" id="tr-paper"' + (canPaper ? '' : ' disabled') + '>Paper trade it (SIMULATED)</button>' +
      '<button id="tr-alerts"' + (m.ex.ok ? '' : ' disabled') + ' title="india-alerts: the stop, the target and flat-by, each rings once">' + (alertsOn ? 'Alerts set ✓ (update)' : 'Add stop, target and flat-by alerts') + '</button>' +
      '<button data-goto="timemachine">Run the time machine on this plan</button></div>' +
      (why ? '<p class="small muted" id="tr-why">' + E(why) + '</p>' : '') + '<p class="small muted">MarketLens never sends an order to a broker. A paper trade fills at the live delayed price plus slippage and charges, in the Paper trading account.</p></div>' +
      '<div class="card"><details class="fold"><summary>Your limits <span class="muted">(india-budget and india-risk defaults)</span></summary><div class="form-grid">' +
      cfgField('budget', 'Day-trading budget ₹') + cfgField('max_loss_per_trade_inr', 'Max loss per trade ₹') + cfgField('max_daily_loss_inr', 'Daily loss limit ₹') + cfgField('max_position_pct', 'Position cap % of budget', 1) +
      cfgField('max_order_inr', 'Max order ₹') + cfgField('cash_buffer_pct', 'Cash buffer %', 1) + cfgField('max_trades_per_day', 'Trades per day', 1) + cfgField('min_reward_risk', 'Min reward:risk', 0.1) +
      '</div><div class="row" style="margin-top:.6rem"><button id="cf-save">Save limits</button><button class="ghost" id="cf-reset">Reset to the skill defaults</button></div></details></div>';
    wireClock(ctx, el);
    const plan = () => (ctx.day.plan = ctx.day.plan || { symbol: m.sym });
    el.querySelector('#tr-sym').onchange = e => chooseSym(ctx, e.target.value, x => { ctx.day.plan = { symbol: x }; tr.entry = null; });
    el.querySelector('#tr-entry').onchange = e => { tr.entry = +e.target.value; tr.entrySym = m.sym; plan().entry = +e.target.value; ctx.render(); };
    const orSet = () => { const h = +el.querySelector('#tr-orh').value, l = +el.querySelector('#tr-orl').value; plan().or = h > 0 && l > 0 ? { high: h, low: l } : null; ctx.render(); };
    el.querySelector('#tr-orh').onchange = orSet; el.querySelector('#tr-orl').onchange = orSet;
    el.querySelector('#tr-stopmode').onchange = e => { tr.stopMode = e.target.value; tr.stopValue = ''; ctx.render(); };
    el.querySelector('#tr-stopval').onchange = e => { tr.stopValue = e.target.value; ctx.render(); };
    el.querySelector('#tr-r').onchange = e => { tr.targetR = +e.target.value; ctx.render(); };
    el.querySelector('#cf-save').onclick = () => ctx.act(() => { el.querySelectorAll('[data-cf]').forEach(i => { const v = +i.value; if (!(v >= 0)) throw new Error('Limits cannot be negative'); cfg[i.dataset.cf] = v; }); ctx.log('daytrade.limits', JSON.stringify(cfg)); }, 'Limits saved');
    el.querySelector('#cf-reset').onclick = () => ctx.act(() => { s.dayRisk = Object.assign({}, T.DEFAULT_RISK_CONFIG, { blocked: [] }); }, 'Back to the skill defaults');
    el.querySelector('#tr-alerts').onclick = () => ctx.act(() => {
      if (!m.ex.ok) throw new Error('Fix the plan first');
      // a replayed plan is for a past session: its alerts would never ring, so they go on the next session instead
      const ms = m.ck.ms, day = !m.ck.replay ? planDay : ['open', 'closing-auction', 'pre-open', 'before-open'].includes(ms.state) ? ms.day : (ms.nextOpen || '').slice(0, 10) || planDay;
      ctx.addPlanAlerts({ symbol: m.sym, stop: m.ex.stop, target: m.ex.target, flatBy: m.ex.flatBy, day, cas: m.cas, stopLabel: m.ex.stopLabel });
    }, 'Three alerts added for ' + m.sym + ': stop ' + mo(m.ex.stop) + ', target ' + mo(m.ex.target) + ', flat by ' + m.ex.flatBy + ' IST. See Alerts.');
    el.querySelector('#tr-paper').onclick = async () => {
      if (!canPaper) return;
      if (!ctx.lastBar(m.sym)) await addLive(ctx, m.sym);
      const r = ctx.placeOrder({ clientOrderId: 'day-' + m.sym + '-' + Date.now().toString(36), symbol: m.sym, side: 'buy', qty: m.size.qty, type: 'market', source: 'daytrade', note: 'Day-trade practice: stop ' + mo(m.ex.stop) + ', target ' + mo(m.ex.target) + ', flat by ' + m.ex.flatBy + ' IST' });
      if (r && r.order && r.order.status === 'filled') ctx.act(() => { s.dayLog.push({ day: T.ist(new Date()).day, symbol: m.sym, qty: m.size.qty, maxLoss: m.risk.maxLoss, stop: m.ex.stop, target: m.ex.target, flatBy: m.ex.flatBy, cas: m.cas, orderId: r.order.id }); ctx.addPlanAlerts({ symbol: m.sym, stop: m.ex.stop, target: m.ex.target, flatBy: m.ex.flatBy, day: T.ist(new Date()).day, cas: m.cas, stopLabel: m.ex.stopLabel }); });
    };
  }
  async function addLive(ctx, sym) {
    try { await ctx.ensureSymbol(sym); ctx.save(); } catch (e) { ctx.act(() => { throw e; }); }
  }

  /* ========================================================= Time machine (india-timemachine) */
  function renderTM(ctx, el) {
    const { E, T } = ctx, tm = st.tm, m = tradeModel(ctx), sym = m.sym;
    const c = intraday(ctx, sym, '60d', '5m');
    const key = [sym, m.entry, m.ex.stop, m.ex.target, m.p.entryTime || '09:50', tm.seed].join('|');
    const res = tm.result && tm.result.key === key ? tm.result : null;
    const bar = (v, cls, label) => '<span class="' + cls + '" style="width:' + (v * 100).toFixed(1) + '%" title="' + E(label) + '"></span>';
    el.innerHTML = '<h2 class="view-title">Time machine</h2><p class="view-sub">Replays the rest of the session 10,000 times from the stock\'s own 5-minute bars over its last 60 sessions, and re-runs the same opening-range rule on every past session. The odds describe the past, not a promise. Method from india-timemachine.</p>' +
      setupStrip(ctx, sym, m) + '<div class="card"><h3>Plan being tested</h3>' + (m.ex.ok ? '<p class="insight">' + E(sym) + ': entry ' + ctx.money(m.entry) + ' at ' + E(m.p.entryTime || '09:50') + ' IST, stop ' + ctx.money(m.ex.stop) + ', target ' + ctx.money(m.ex.target) + ' (' + m.ex.targetR + 'R), flat by ' + E(m.ex.flatBy) + '.</p>' : '<div class="empty">' + E(m.ex.text || 'Set a plan in Exit, size & risk first.') + '</div>') +
      '<div class="row"><button data-goto="trade">Change the plan</button><label class="inline" for="tm-seed">Seed</label><input id="tm-seed" type="number" step="1" value="' + E(tm.seed) + '" style="width:6rem"><button class="primary" id="tm-run"' + (m.ex.ok && c.data && !tm.running ? '' : ' disabled') + '>' + (tm.running ? 'Running 10,000 replays…' : 'Run 10,000 replays') + '</button></div>' +
      busy(c, '60 sessions of 5-minute bars') + errBox(ctx, c) + (c.data ? srcLine(ctx, c.data.source + ' · ' + groupDays(c.data.bars).size + ' sessions', c.data.sample) : '') + (tm.error ? '<div class="empty err-box">' + E(tm.error) + '</div>' : '') + '</div>' +
      (res ? '<div class="card" id="tm-out"><div class="row"><h3 style="margin:0">10,000 replays</h3><span class="spacer"></span><small class="muted">seed ' + res.mc.seed + ' · ' + res.ms + ' ms</small></div>' +
        '<div class="oddsbar">' + bar(res.mc.pTarget, 'o-t', 'target first') + bar(res.mc.pFlat, 'o-f', 'neither by the flat-by time') + bar(res.mc.pStop, 'o-s', 'stop first') + '</div>' +
        '<div class="facts"><div class="fact"><span>Target first</span><b class="up">' + ctx.num(res.mc.pTarget * 100, 1) + '%</b></div><div class="fact"><span>Stop first</span><b class="down">' + ctx.num(res.mc.pStop * 100, 1) + '%</b></div><div class="fact"><span>Flat at ' + E(res.mc.until) + '</span><b>' + ctx.num(res.mc.pFlat * 100, 1) + '%</b></div><div class="fact"><span>Average R</span><b>' + ctx.num(res.mc.avgR, 3) + '</b><small>' + ctx.num(res.mc.avgRNet, 3) + ' after charges</small></div></div>' +
        '<p class="insight">' + E(res.mc.verdict) + '</p><pre class="plain">' + E(res.mc.text) + '</pre><p class="small muted">' + E(res.mc.method) + '</p></div>' +
        '<div class="card" id="tm-replay"><h3>Every past session the rule fired</h3><p class="insight">' + E(res.rp.text) + '</p>' +
        (res.rp.trades.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Day</th><th>In</th><th class="num">Entry</th><th class="num">Stop</th><th class="num">Target</th><th>Outcome</th><th class="num">R</th></tr></thead><tbody>' +
          res.rp.trades.slice().reverse().map(t => '<tr><td class="nowrap">' + E(ctx.niceDate(t.day)) + '</td><td>' + E(t.entryTime) + '</td><td class="num">' + ctx.money(t.entry) + '</td><td class="num">' + ctx.money(t.stop) + '</td><td class="num">' + ctx.money(t.target) + '</td><td class="' + (t.outcome === 'target' ? 'up' : t.outcome === 'stop' ? 'down' : '') + '">' + E(t.outcome) + ' ' + E(t.exitTime || '') + '</td><td class="num">' + ctx.num(t.r, 2) + '</td></tr>').join('') + '</tbody></table></div>' : '') + '</div>' : '');
    el.querySelector('#tm-seed').onchange = e => { tm.seed = Math.floor(+e.target.value) || 19; ctx.render(); };
    el.querySelector('#tm-run').onclick = () => {
      tm.running = true; tm.error = ''; ctx.render();
      setTimeout(() => {
        try {
          const sessions = [...groupDays(c.data.bars).values()], t0 = performance.now();
          const mc = T.monteCarlo({ sessions, entry: m.entry, stop: m.ex.stop, target: m.ex.target, entryTime: m.p.entryTime || '09:50', n: 10000, seed: tm.seed, day: m.p.day, cas: m.cas, qty: m.size && m.size.ok ? m.size.qty : undefined });
          const rp = T.replay({ sessions, setup: 'orb', orMinutes: 15, stopMode: st.trade.stopMode === 'low' ? 'low' : 'mid', targetR: m.ex.targetR, cas: m.cas });
          tm.result = { key, mc, rp, ms: Math.round(performance.now() - t0) };
        } catch (e) { tm.error = e.message; }
        tm.running = false; ctx.render();
      }, 30);
    };
  }

  /* ========================================================= News (india-news) */
  function renderNews(ctx, el) {
    const { E, T, L, C } = ctx, n = st.news, sym = n.symbol = (ctx.day.symbol && ctx.day.symbol !== C.INDEX.symbol ? ctx.day.symbol : n.symbol) || defaultSym(ctx);
    const name = ctx.nameOf(sym).replace(/ Limited$| Ltd\.?$/i, '');
    const ann = ctx.LIVE ? load(ctx, 'ann:' + sym, () => L.api('nse', { kind: 'announcements', symbol: sym }), 300000) : { data: { items: L.sampleFilings([sym]).ann, source: 'SAMPLE announcements (made up)' } };
    const hl = ctx.LIVE ? load(ctx, 'hl:' + sym, () => L.api('news', { q: name && name !== sym ? '"' + name + '"' : '"' + sym + '" NSE share', symbol: sym, days: 7 }), 600000) : { data: null };
    const last = ctx.lastBar(sym), bars = ctx.barsOf(sym), prev = bars && bars.length > 1 ? bars[bars.length - 2].c : null;
    const move = last && prev ? last.c / prev - 1 : null;
    const tagged = (text, kind, subject) => { try { return T.tagNews(text, { kind, subject }); } catch (e) { return { tags: [], important: false }; } };
    const tagChips = t => t.tags.map(x => '<span class="chip' + (t.important ? ' hot' : '') + '">' + E(x) + '</span>').join(' ');
    el.innerHTML = '<h2 class="view-title">News</h2><p class="view-sub">What a stock\'s company filed with NSE and what the headlines say, newest first, each tagged by type the way india-news tags them (results, board meeting, dividend, deal, rating, resignation, SEBI order...). Tags describe; they do not predict.</p>' +
      '<div class="card"><div class="row"><label for="nw-sym" style="margin:0">Stock</label>' + symField(ctx, 'nw-sym', sym) + '<span class="spacer"></span>' +
      (move != null ? '<span>' + E(sym) + ' ' + ctx.money(last.c) + ' ' + ctx.sigPct(move, 2) + ' from the previous close' + (Math.abs(move * 100) >= T.MOVE_PCT ? ' <span class="chip hot">moved ' + T.MOVE_PCT + '%+</span>' : '') + '</span>' : '') + '</div></div>' +
      '<div class="grid two-col"><div class="card" id="nw-ann"><div class="row"><h3 style="margin:0">NSE announcements</h3><span class="spacer"></span>' + (ctx.LIVE ? '<span class="tag-live">NSE</span>' : '<span class="tag-sample">SAMPLE</span>') + '</div>' +
      busy(ann, 'NSE filings') + errBox(ctx, ann) + (ann.data ? srcLine(ctx, ann.data.source + (ann.data.fetchedAt ? ' · ' + L.istHHMM(ann.data.fetchedAt) : '') + (ann.data.note ? ' · ' + ann.data.note : ''), !ctx.LIVE) +
        (ann.data.items.length ? '<ul class="newslist">' + ann.data.items.slice(0, 25).map(a => { const t = tagged(a.subject + ' ' + (a.detail || ''), 'filing', a.subject); return '<li class="' + (t.important ? 'imp' : '') + '"><small class="muted">' + E(a.time ? L.istHHMM(a.time) : '') + '</small> <b>' + E(a.subject) + '</b> ' + tagChips(t) + '<p class="small">' + E((a.detail || '').slice(0, 260)) + '</p>' + (a.attachment ? '<a class="small" href="' + E(a.attachment) + '" target="_blank" rel="noopener noreferrer">Filing (PDF)</a>' : '') + '</li>'; }).join('') + '</ul>' : '<div class="empty">No announcements in the last 30 days.</div>') : '') + '</div>' +
      '<div class="card" id="nw-hl"><div class="row"><h3 style="margin:0">Headlines</h3><span class="spacer"></span>' + (ctx.LIVE ? '<span class="tag-live">Google News</span>' : '') + '</div>' +
      (!ctx.LIVE ? '<div class="empty">Headlines need live data. SAMPLE mode does not make up news.</div>' : busy(hl, 'headlines') + errBox(ctx, hl) + (hl.data ? srcLine(ctx, hl.data.source + ' · query "' + (hl.data.q || name) + '" · last 7 days · ' + L.istHHMM(hl.data.fetchedAt), false) +
        (hl.data.items.length ? '<ul class="newslist">' + hl.data.items.slice(0, 20).map(h => { const t = tagged(h.title, 'headline'); return '<li class="' + (t.important ? 'imp' : '') + '"><small class="muted">' + E(L.istHHMM(h.published)) + ' · ' + E(h.publisher || '') + '</small><br><a href="' + E(h.link) + '" target="_blank" rel="noopener noreferrer">' + E(h.title) + '</a> ' + tagChips(t) + '</li>'; }).join('') + '</ul>' : '<div class="empty">No headlines this week.</div>') : '')) + '</div></div>' +
      '<p class="small muted">MarketLens shows news to read, not signals to trade. A headline can be late, wrong or already in the price.</p>';
    el.querySelector('#nw-sym').onchange = e => chooseSym(ctx, e.target.value, x => { n.symbol = x; });
  }

  /* ========================================================= Insiders and big deals (india-insiders) */
  function renderInsiders(ctx, el) {
    const { E, L, C } = ctx, ins = st.insiders, sym = (ctx.day.symbol && ctx.day.symbol !== C.INDEX.symbol ? ctx.day.symbol : ins.symbol) || defaultSym(ctx); ins.symbol = sym;
    const mine = new Set(ctx.s.watchlist.concat(ctx.holdingsSyms()));
    const sample = !ctx.LIVE && L.sampleFilings(C.UNIVERSE.map(u => u.symbol));
    const deals = ctx.LIVE ? load(ctx, 'deals', () => L.api('nse', { kind: 'deals' }), 900000) : { data: { items: sample.deals, source: 'SAMPLE deals (made up)' } };
    const pit = ctx.LIVE ? load(ctx, 'pit:' + sym, () => L.api('nse', { kind: 'pit', symbol: sym }), 900000) : { data: { items: sample.pit.filter(p => p.symbol === sym).concat(sample.pit).slice(0, 6), source: 'SAMPLE disclosures (made up)' } };
    const dl = deals.data ? deals.data.items.filter(d => ins.scope === 'all' || mine.has(d.symbol)) : [];
    el.innerHTML = '<h2 class="view-title">Insiders &amp; big deals</h2><p class="view-sub">The two public records India has: NSE bulk and block deals (big investors buying or selling a large slice in one session) and SEBI PIT disclosures (promoters, directors and their relatives trading their own company\'s shares). From india-insiders. Who traded is a fact; why is not known.</p>' +
      '<div class="card" id="in-deals"><div class="row"><h3 style="margin:0">Bulk and block deals' + (deals.data && deals.data.session ? ', ' + E(ctx.niceDate(deals.data.session)) : '') + '</h3><span class="spacer"></span><select id="in-scope" aria-label="Which stocks" style="width:auto"><option value="mine"' + (ins.scope === 'mine' ? ' selected' : '') + '>My watchlist and holdings</option><option value="all"' + (ins.scope === 'all' ? ' selected' : '') + '>All stocks</option></select></div>' +
      busy(deals, 'deals') + errBox(ctx, deals) + (deals.data ? srcLine(ctx, deals.data.source + (deals.data.fetchedAt ? ' · ' + L.istHHMM(deals.data.fetchedAt) : ''), !ctx.LIVE) +
        (dl.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Stock</th><th>Who</th><th>Side</th><th class="num">Shares</th><th class="num">Price ₹</th><th class="num">Value</th><th>Type</th></tr></thead><tbody>' +
          dl.slice(0, 120).map(d => '<tr><td><b>' + E(d.symbol) + '</b><br><small class="muted">' + E(d.company || '') + '</small></td><td>' + E(d.client) + '</td><td class="' + (d.side === 'BUY' ? 'up' : 'down') + '">' + E(d.side) + '</td><td class="num">' + ctx.num(d.qty, 0) + '</td><td class="num">' + ctx.num(d.price, 2) + '</td><td class="num">₹' + ctx.num(d.qty * d.price / 1e7, 2) + ' cr</td><td>' + E(d.kind) + '</td></tr>').join('') + '</tbody></table></div>'
          : '<div class="empty">' + (ins.scope === 'mine' ? 'None of your stocks had a bulk or block deal in this session (' + (deals.data.items.length) + ' deals across the market). Pick All stocks to see them.' : 'No deals in this session.') + '</div>') : '') + '</div>' +
      '<div class="card" id="in-pit"><div class="row"><h3 style="margin:0">Insider trades (SEBI PIT)</h3><span class="spacer"></span><label for="in-sym" style="margin:0">Stock</label>' + symField(ctx, 'in-sym', sym) + '</div>' +
      busy(pit, 'disclosures') + errBox(ctx, pit) + (pit.data ? srcLine(ctx, pit.data.source + (pit.data.from ? ' · ' + pit.data.from + ' to ' + pit.data.to : '') + (pit.data.note ? ' · ' + pit.data.note : ''), !ctx.LIVE) +
        (pit.data.items.length ? '<div class="table-wrap"><table class="tbl"><thead><tr><th>Person</th><th>Who they are</th><th>Did</th><th class="num">Shares</th><th class="num">Value</th><th>Traded</th><th>How</th></tr></thead><tbody>' +
          pit.data.items.slice(0, 80).map(p => '<tr' + (/promoter/i.test(p.category) ? ' class="binds"' : '') + '><td>' + E(p.person) + (p.symbol !== sym ? ' <small class="muted">(' + E(p.symbol) + ')</small>' : '') + '</td><td>' + E(p.category) + '</td><td class="' + (/buy/i.test(p.type) ? 'up' : /sell/i.test(p.type) ? 'down' : '') + '">' + E(p.type) + '</td><td class="num">' + ctx.num(p.qty, 0) + '</td><td class="num">' + (p.value ? '₹' + ctx.num(p.value / 1e5, 1) + ' lakh' : '-') + '</td><td class="nowrap">' + E(p.from ? ctx.niceDate(p.from) : '') + '</td><td><small>' + E(p.mode || '') + '</small></td></tr>').join('') + '</tbody></table></div>'
          : '<div class="empty">No insider trades disclosed for ' + E(sym) + ' in this window.</div>') : '') + '</div>';
    el.querySelector('#in-scope').onchange = e => { ins.scope = e.target.value; ctx.render(); };
    el.querySelector('#in-sym').onchange = e => chooseSym(ctx, e.target.value, x => { ins.symbol = x; });
  }

  const views = { scan: renderScan, entry: renderEntry, trade: renderTrade, timemachine: renderTM, news: renderNews, insiders: renderInsiders };
  window.MLViews = Object.fromEntries(Object.entries(views).map(([k, f]) => [k, (ctx, el) => { lastCtx = ctx; return f(ctx, el); }]));
  /** Headlines and NSE announcements already loaded on the News screen (no new fetch), for the Ask snapshot. */
  function recentNews(max = 3) {
    const out = [];
    Object.values(cache).forEach(c => {
      const kind = c.key.startsWith('hl:') ? 'headline' : c.key.startsWith('ann:') ? 'announcement' : null;
      const items = kind && c.data && Array.isArray(c.data.items) ? c.data.items : [];
      items.slice(0, max).forEach(x => { const t = x.title || x.subject || x.desc; if (t) out.push({ symbol: c.key.slice(kind === 'headline' ? 3 : 4), kind, text: String(t).slice(0, 200), date: x.date || x.pubDate || x.dt || '' }); });
    });
    return out.slice(0, 20);
  }
  window.MLDay = { state: st, runScan, clockOf, recentNews };
})();
