/*
 * MarketLens "Auto trader" screen: a SIMULATED ₹5,000 day-trading account that trades by itself on Yahoo's 5-minute
 * bars (about 15 minutes late, treated as live). The engine is autotrader.js; this file loads the bars, keeps the
 * account in this browser, refreshes every minute while NSE is open, and draws the result.
 * No real money, no broker, no orders: it is a simulator.
 * app.js draws it through window.MLViews.autotrade(ctx, element).
 */
(function () {
  'use strict';
  const A = window.AutoTrader;
  const st = { data: null, loading: false, error: '', fetchedAt: 0, source: '', sample: false, live: null, timer: 0, ctx: null, list: null, listNote: '', note: '' };
  const POLL_MS = 60000;

  function account(ctx) { return ctx.s.autoTrader || null; }
  function todayIst(ctx) { return ctx.T.ist(new Date()).day; }
  function sessionOpen(ctx) { const ms = ctx.T.marketStatus(new Date(), { extraHolidays: ctx.L.holidays }); return ['open', 'closing-auction', 'pre-open'].includes(ms.state); }
  /** A day is finished once its last bar has arrived: Yahoo is ~15 minutes late, so 15:50 IST for today. */
  function isComplete(ctx) {
    const today = todayIst(ctx), min = ctx.T.ist(new Date()).minutes;
    return d => d < today || (d === today && !sessionOpen(ctx) && min >= 950);
  }
  async function universe(ctx) {
    const acc = account(ctx), pick = (acc && acc.cfg.universe) || 'nifty50';
    if (pick === 'mine') { const l = [...new Set(ctx.s.watchlist.concat(ctx.holdingsSyms()))].filter(x => x !== ctx.C.INDEX.symbol); if (l.length) return { list: l, note: 'your watchlist and holdings' }; }
    if (!ctx.LIVE) return { list: ctx.C.UNIVERSE.map(u => u.symbol), note: 'the 15 SAMPLE stocks' };
    const ix = await ctx.L.indexList(pick === 'niftynext50' ? 'niftynext50' : 'nifty50');
    return { list: ix.items.map(x => x.symbol), note: ix.source };
  }
  async function load(ctx, range) {
    if (st.loading) return;
    st.loading = true; st.error = '';
    if (ctx.view === 'autotrade') ctx.softRender();
    try {
      if (!st.list || range === '5d') { const u = await universe(ctx); st.list = u.list; st.listNote = u.note; }
      const r = await ctx.L.intradayMany(st.list, { interval: '5m', range });
      if (!st.data || range === '5d') st.data = r.results;
      else Object.entries(r.results).forEach(([k, x]) => {            // a 1-day refresh replaces today's bars only
        if (!x || !x.ok) return;
        const old = st.data[k] && st.data[k].ok ? st.data[k].bars : [];
        const days = new Set(x.bars.map(b => ctx.T.ist(b.t * 1000).day));
        st.data[k] = Object.assign({}, x, { bars: old.filter(b => !days.has(ctx.T.ist(b.t * 1000).day)).concat(x.bars) });
      });
      st.source = r.source; st.sample = !!r.sample; st.fetchedAt = Date.now();
      run(ctx);
    } catch (e) { st.error = e.message || String(e); }
    st.loading = false;
    if (ctx.view === 'autotrade') ctx.softRender();
  }
  /** Book every finished day since the start and run today so far. Creates the account on the first run. */
  function run(ctx) {
    const byDay = A.byDay(st.data), days = Object.keys(byDay).sort();
    if (!days.length) { st.error = 'No 5-minute bars came back.'; return; }
    let acc = account(ctx);
    if (!acc) {                                     // first visit: ₹5,000 from five sessions back, so there is something to see at once
      acc = ctx.s.autoTrader = A.newAccount(days[0]);
      st.note = 'New account: ₹5,000 of pretend money, started ' + ctx.niceDate(days[0]) + ' and caught up to now from ' + (st.sample ? 'the SAMPLE' : 'Yahoo\'s') + ' 5-minute bars. Use Reset to start from the next session instead.';
    }
    if ((acc.v || 1) < A.VERSION) {                // the algos changed: restart the account on the new defaults, keep the rest of the settings
      const c = acc.cfg || {};
      acc = ctx.s.autoTrader = A.newAccount(days[0], { universe: c.universe, riskPct: c.riskPct, maxOpen: c.maxOpen, maxTradesDay: c.maxTradesDay, dailyLossPct: c.dailyLossPct, leverage: c.leverage, shorts: c.shorts, adaptive: c.adaptive });
      st.note = 'The Auto trader now runs one algo, the trend-day rider: the three older algos were removed after they lost money on 60 days of real bars, and a whole-market news radar was added. The account restarted with ₹5,000 from ' + ctx.niceDate(days[0]) + '.';
    }
    const out = A.advance(acc, byDay, isComplete(ctx));
    st.live = out.live;
    if (out.booked.length) { ctx.log('autotrade.book', out.booked.map(d => d.day + ' ' + d.endCash).join('; ')); }
    ctx.save();
  }
  function schedule(ctx) {
    if (st.timer) return;
    st.timer = setInterval(() => { const c = st.ctx || ctx; if (sessionOpen(c) || (st.live && !st.live.complete)) load(c, '1d'); }, POLL_MS);
  }

  /* ---------------- drawing ---------------- */
  const sign = (ctx, v) => '<b class="' + (v > 0 ? 'up' : v < 0 ? 'down' : '') + '">' + (v > 0 ? '+' : '') + ctx.money(v) + '</b>';
  function curveSvg(ctx, pts) {
    if (pts.length < 2) return '<div class="empty">The equity line appears after the first session.</div>';
    const W = 760, H = 180, P = 46, vals = pts.map(p => p.equity).concat([pts[0].base]);
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 1) { hi += 5; lo -= 5; }
    const X = i => P + i / (pts.length - 1) * (W - P - 6), Y = v => 8 + (hi - v) / (hi - lo) * (H - 26);
    const d = pts.map((p, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(p.equity).toFixed(1)).join(' ');
    const end = pts[pts.length - 1].equity, up = end >= pts[0].base;
    let s = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ls-chart" role="img" aria-label="Account value over time">';
    [hi, lo].forEach(v => { s += '<text x="2" y="' + (Y(v) + 4) + '" font-size="10" fill="currentColor" opacity=".6">' + Math.round(v) + '</text>'; });
    s += '<line x1="' + P + '" x2="' + (W - 6) + '" y1="' + Y(pts[0].base) + '" y2="' + Y(pts[0].base) + '" stroke="currentColor" opacity=".3" stroke-dasharray="4 3"/>';
    let lastDay = null; pts.forEach((p, i) => { if (p.day !== lastDay) { lastDay = p.day; s += '<line x1="' + X(i) + '" x2="' + X(i) + '" y1="8" y2="' + (H - 18) + '" stroke="currentColor" opacity=".12"/><text x="' + (X(i) + 2) + '" y="' + (H - 4) + '" font-size="10" fill="currentColor" opacity=".6">' + p.day.slice(5) + '</text>'; } });
    s += '<path d="' + d + '" fill="none" stroke="' + (up ? 'var(--up, #3fb950)' : 'var(--down, #e5534b)') + '" stroke-width="2"/>';
    return s + '</svg>';
  }
  function tradeRows(ctx, rows) {
    const E = ctx.E;
    return '<div class="table-wrap"><table class="tbl at-trades"><thead><tr><th>Stock</th><th>Algo</th><th class="num">Qty</th><th class="num">Entry</th><th class="num">Stop / target</th><th class="num">Exit / now</th><th>How</th><th class="num">Net ₹</th><th class="num">R</th></tr></thead><tbody>' +
      rows.map(t => '<tr title="' + E((t.why || '') + '\n' + (t.events || []).join('\n')) + '"><td><b>' + E(t.symbol) + '</b> <small class="muted">' + (t.side === 'SELL' ? 'short' : 'long') + '</small></td><td>' + E(A.ALGOS[t.algo] ? A.ALGOS[t.algo].short : t.algo) + '</td><td class="num">' + t.qty + '</td>' +
        '<td class="num">' + (t.entry != null ? t.entry.toFixed(2) : '-') + '</td><td class="num"><small>' + t.stop.toFixed(2) + ' / ' + (t.target != null ? t.target.toFixed(2) : 'ride') + '</small></td><td class="num">' + (t.exit != null ? t.exit.toFixed(2) : t.mark != null ? t.mark.toFixed(2) : '-') + '</td>' +
        '<td><small>' + E(t.exitType || (t.state === 'open' ? 'open' : t.state)) + '</small></td><td class="num">' + (t.entry != null ? sign(ctx, t.net) : '-') + '</td><td class="num">' + (t.rMultiple != null ? t.rMultiple.toFixed(2) : '-') + '</td></tr>').join('') + '</tbody></table></div>';
  }

  function render(ctx, el) {
    st.ctx = ctx; schedule(ctx);
    const { E } = ctx, acc = account(ctx);
    if (!st.data && !st.loading && !st.error) load(ctx, '5d');
    const live = st.live, booked = acc ? acc.days : [];
    const startCash = acc ? acc.startCash : 5000;
    const equity = live ? live.equity : acc ? A.cashOf(acc) : startCash;
    const all = (acc ? A.allTrades(acc) : []).concat(live ? live.trades.filter(t => t.state === 'closed').map(t => Object.assign({ day: live.day }, t)) : []);
    const S = A.stats(all), todayRow = live || booked[booked.length - 1] || null;
    const todayPnl = todayRow ? (live ? live.equity : todayRow.endCash) - todayRow.startCash : 0;
    const open = sessionOpen(ctx);
    const pts = []; booked.forEach(d => d.curve.forEach(p => pts.push({ day: d.day, equity: p.equity, base: startCash })));
    if (live) live.curve.forEach(p => pts.push({ day: live.day, equity: p.equity, base: startCash }));
    if (pts.length && booked.length) pts.unshift({ day: booked[0].day, equity: startCash, base: startCash });
    const ago = st.fetchedAt ? Math.round((Date.now() - st.fetchedAt) / 1000) : null;
    const status = st.loading ? 'Loading 5-minute bars for ' + (st.list ? st.list.length + ' stocks' : 'the stock list') + '…'
      : st.error ? '' : live ? 'Trading today on bars up to ' + live.lastBarTime + ' IST (Yahoo, ~15 min late, treated as live) · checked ' + (ago != null ? ago + ' s ago' : '-') + ' · refreshes every minute while NSE is open'
      : 'Market closed. Booked through ' + (booked.length ? ctx.niceDate(booked[booked.length - 1].day) : '-') + '. It picks up again at the next session while this page is open, and catches up on any days you missed (up to 5 sessions back).';
    const cfg = acc ? acc.cfg : A.DEFAULTS;
    const algoStats = Object.keys(A.ALGOS).map(k => ({ k, st: A.stats(all.filter(t => t.algo === k)), mult: A.riskMult(k, acc ? A.allTrades(acc) : [], cfg) }));
    const tradesShown = live ? live.trades.concat(live.pending || []) : todayRow ? todayRow.trades : [];
    const logShown = todayRow ? todayRow.log.slice().reverse().slice(0, 40) : [];
    const num = (k, label, step, min, max) => '<div><label for="at-' + k + '">' + E(label) + '</label><input id="at-' + k + '" data-at-cfg="' + k + '" type="number" step="' + step + '" min="' + min + '" max="' + max + '" value="' + E(cfg[k]) + '"></div>';

    el.innerHTML = '<h2 class="view-title">Auto trader ' + ctx.SIM + '</h2>' +
      '<p class="view-sub">A pretend day-trading account that trades by itself. It started with <b>₹' + E(startCash.toLocaleString('en-IN')) + '</b> of fake money and no positions. The algos read 5-minute bars of ' + E(st.listNote || 'the NIFTY 50') + ' (the trend-day rider is on; it trades only on days the whole market moves one way and sits out the rest), the risk rules size every trade, and each trade is played bar by bar with real fill rules and intraday charges. Yahoo\'s prices are about 15 minutes late; here they count as live. <b>No real money, no broker, no orders.</b> Past results do not promise future profits.</p>' +
      (st.note ? '<div class="insight">' + E(st.note) + '</div>' : '') +
      '<div class="kpi-row k5 at-kpis">' +
        '<div class="kpi"><span>Account value</span><b id="at-equity">' + ctx.money(equity) + '</b><small>started ' + ctx.money(startCash) + (acc ? ' on ' + E(ctx.niceDate(acc.startDay)) : '') + '</small></div>' +
        '<div class="kpi"><span>Total P&amp;L</span>' + sign(ctx, Math.round((equity - startCash) * 100) / 100) + '<small>' + ((equity - startCash) / startCash * 100).toFixed(2) + '% after charges</small></div>' +
        '<div class="kpi"><span>' + (live ? 'Today' : 'Last session') + '</span>' + sign(ctx, Math.round(todayPnl * 100) / 100) + '<small>' + (todayRow ? E(ctx.niceDate(todayRow.day)) : '-') + (live && live.open.length ? ' · ' + live.open.length + ' open' : '') + '</small></div>' +
        '<div class="kpi"><span>Trades</span><b>' + S.n + '</b><small>' + (S.n ? S.winRate + '% won · profit factor ' + (S.pf === Infinity ? '∞' : S.pf) : 'none yet') + '</small></div>' +
        '<div class="kpi"><span>Charges paid</span><b>' + ctx.money(S.charges) + '</b><small>brokerage, STT, exchange, SEBI, stamp, GST</small></div></div>' +
      '<div class="card"><div class="row"><span class="pill ' + (open ? 'live' : '') + '">' + (open ? 'NSE OPEN' : 'NSE CLOSED') + '</span><small class="muted" id="at-status">' + E(status) + '</small><span class="spacer"></span><button class="small-btn" id="at-refresh"' + (st.loading ? ' disabled' : '') + '>Refresh now</button></div>' +
        (st.error ? '<div class="empty err-box">' + E(st.error) + ' <button class="small-btn" id="at-retry">Try again</button></div>' : '') +
        '<p class="small muted src">' + (st.sample ? '<span class="tag-sample">SAMPLE</span> ' : '<span class="tag-live">LIVE</span> ') + E(st.source || '') + '</p>' + curveSvg(ctx, pts) + '</div>' +
      '<div class="card"><h3>' + (live ? 'Today\'s trades' : 'Trades on ' + (todayRow ? E(ctx.niceDate(todayRow.day)) : 'the last session')) + '</h3>' +
        (tradesShown.length ? tradeRows(ctx, tradesShown) : '<div class="empty">' + (st.loading ? 'Working…' : 'No trades ' + (live ? 'yet today. The algos wait for the opening range (09:30) and only take setups that pass the risk rules.' : 'that day: no setup passed the rules.')) + '</div>') +
        (logShown.length ? '<details class="fold"' + (live ? ' open' : '') + '><summary>What it did and why <span class="muted">(' + logShown.length + ' entries, newest first)</span></summary><ul class="lines at-log">' + logShown.map(l => '<li class="at-' + E(l.kind) + '"><b>' + E(l.time) + '</b> ' + E(l.text) + '</li>').join('') + '</ul></details>' : '') + '</div>' +
      '<div class="card"><h3>The algos</h3><div class="table-wrap"><table class="tbl" id="at-algos"><thead><tr><th>On</th><th>Algo</th><th class="num">Trades</th><th class="num">Won</th><th class="num">Net ₹</th><th class="num">Avg R</th><th class="num">Risk</th></tr></thead><tbody>' +
        algoStats.map(a => '<tr><td><input type="checkbox" data-at-algo="' + a.k + '"' + (cfg.algos[a.k] ? ' checked' : '') + ' aria-label="' + E(A.ALGOS[a.k].name) + '"></td><td><b>' + E(A.ALGOS[a.k].name) + '</b><br><small class="muted">' + E(A.ALGOS[a.k].about) + '</small></td><td class="num">' + a.st.n + '</td><td class="num">' + (a.st.n ? a.st.winRate + '%' : '-') + '</td><td class="num">' + (a.st.n ? sign(ctx, a.st.net) : '-') + '</td><td class="num">' + (a.st.avgR != null ? a.st.avgR.toFixed(2) : '-') + '</td><td class="num">x' + a.mult + '</td></tr>').join('') + '</tbody></table></div>' +
        '<p class="small muted">Adaptive risk ' + (cfg.adaptive ? 'on' : 'off') + ': after 8 trades, an algo losing over its last 20 gets half the risk and a clear winner 1.5x, judged only on earlier days.</p></div>' +
      '<div class="card"><h3>Sessions</h3>' + (booked.length ? '<div class="table-wrap"><table class="tbl" id="at-days"><thead><tr><th>Day</th><th class="num">Start ₹</th><th class="num">End ₹</th><th class="num">P&amp;L</th><th class="num">Trades</th><th></th></tr></thead><tbody>' +
        booked.slice().reverse().map(d => '<tr><td>' + E(ctx.niceDate(d.day)) + '</td><td class="num">' + d.startCash.toFixed(2) + '</td><td class="num">' + d.endCash.toFixed(2) + '</td><td class="num">' + sign(ctx, Math.round((d.endCash - d.startCash) * 100) / 100) + '</td><td class="num">' + d.trades.length + '</td><td><small class="muted">' + (d.dayLossHit ? 'loss limit hit' : '') + '</small></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">No finished sessions yet.</div>') + '</div>' +
      radarCard(ctx) + btCard(ctx, cfg) + researchCard(ctx) +
      '<div class="card"><details class="fold"><summary>Rules and reset <span class="muted">(risk ' + cfg.riskPct + '% a trade, up to ' + cfg.maxOpen + ' open, ' + (cfg.leverage > 1 ? cfg.leverage + 'x leverage' : 'no leverage') + ')</span></summary>' +
        '<div class="form-grid">' + num('riskPct', 'Risk per trade (% of the day\'s start)', 0.25, 0.25, 5) + num('maxOpen', 'Most trades open at once', 1, 1, 10) + num('maxTradesDay', 'Most new trades a day', 1, 1, 30) + num('dailyLossPct', 'Daily loss limit %', 0.5, 0.5, 20) +
        '<div><label for="at-leverage">Leverage</label><select id="at-leverage" data-at-cfg="leverage"><option value="1"' + (cfg.leverage == 1 ? ' selected' : '') + '>None (1x)</option><option value="5"' + (cfg.leverage == 5 ? ' selected' : '') + '>5x intraday margin (riskier)</option></select></div>' +
        '<div><label for="at-universe">Stocks</label><select id="at-universe" data-at-cfg="universe">' + [['nifty50', 'NIFTY 50'], ['niftynext50', 'NIFTY Next 50'], ['mine', 'My watchlist and holdings']].map(o => '<option value="' + o[0] + '"' + ((cfg.universe || 'nifty50') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
        '<div><label class="inline"><input type="checkbox" id="at-shorts"' + (cfg.shorts ? ' checked' : '') + '> Allow short trades (intraday)</label><label class="inline"><input type="checkbox" id="at-adaptive"' + (cfg.adaptive ? ' checked' : '') + '> Adaptive risk</label></div></div>' +
        '<p class="small muted">Changes apply to sessions not booked yet; finished days stay as they were traded. Entries from 09:30 to 14:45, flat by ' + E(cfg.flatBy) + ', one trade per stock at a time, entries fill at the next bar\'s open plus one tick.</p>' +
        '<div class="row"><button id="at-reset-next">Reset: ₹5,000 from the next session</button><button id="at-reset-back">Reset: ₹5,000 from 5 sessions back</button></div></details></div>';
    wire(ctx, el);
  }

  /** The 60-session backtest of the current settings: same engine, fills and charges as the live account. */
  function btCard(ctx, cfg) {
    const E = ctx.E, b = st.bt || {}, r = b.result;
    const pct = x => (x >= 0 ? '+' : '') + x.toFixed(2) + '%';
    const row = (label, x) => x ? '<tr><td>' + label + '<br><small class="muted">' + E(ctx.niceDate(x.from || (r.daily[0] || {}).day)) + ' to ' + E(ctx.niceDate(x.to || (r.daily[r.daily.length - 1] || {}).day)) + '</small></td><td class="num">' + x.days + ' / ' + x.daysTraded + '</td><td class="num">' + x.n + '</td><td class="num">' + (x.n ? x.winRate + '%' : '-') + '</td><td class="num">' + (x.pf == null ? '-' : x.pf === Infinity ? '∞' : x.pf) + '</td><td class="num">' + sign(ctx, x.net) + '<br><small class="muted">' + pct(x.retPct) + '</small></td><td class="num">' + x.maxDDPct.toFixed(2) + '%</td><td class="num">' + (x.sharpe == null ? '-' : x.sharpe) + '</td></tr>' : '';
    return '<div class="card" id="at-bt"><h3>Backtest these settings</h3>' +
      '<p class="small muted">Runs the current settings over the last ' + (st.sample ? 'SAMPLE sessions (made-up bars, so the numbers mean nothing)' :'60 sessions of Yahoo 5-minute bars (the most Yahoo serves)') + ' with the same engine, fills and charges as the account, starting from ₹5,000. The two halves are scored apart: settings that only work in one half are probably luck. A backtest describes the past; it does not promise future profits.</p>' +
      (r ? '<div class="table-wrap"><table class="tbl" id="at-bt-table"><thead><tr><th>Period</th><th class="num">Days / traded</th><th class="num">Trades</th><th class="num">Won</th><th class="num">Profit factor</th><th class="num">Net</th><th class="num">Worst drop</th><th class="num">Sharpe</th></tr></thead><tbody>' +
        row('All', r.score) + row('First half', r.first) + row('Second half', r.second) + '</tbody></table></div>' +
        '<p class="small muted">By algo: ' + Object.entries(r.byAlgo).filter(([, x]) => x.n).map(([k, x]) => E(A.ALGOS[k].short) + ' ' + x.n + ' trades, ' + x.winRate + '% won, net ₹' + x.net.toFixed(2)).join(' · ') + (Object.values(r.byAlgo).some(x => x.n) ? '' : 'no trades') + '. Charges ₹' + r.score.charges.toFixed(2) + '.' + (r.score.n < 30 ? ' <b>Fewer than 30 trades: treat this as a hint, not proof.</b>' : '') + ' ' + E(b.source || '') + '</p>' : '') +
      (b.error ? '<div class="empty err-box">' + E(b.error) + '</div>' : '') +
      '<div class="row"><button id="at-bt-run"' + (b.loading ? ' disabled' : '') + '>' + (b.loading ? 'Running… ' + E(b.progress || '') : r ? 'Run again' : 'Run the backtest') + '</button></div></div>';
  }
  async function runBacktest(ctx) {
    const acc = account(ctx); if (!acc || (st.bt && st.bt.loading)) return;
    st.bt = { loading: true, progress: 'loading bars' }; ctx.softRender();
    try {
      if (!st.list) { const u = await universe(ctx); st.list = u.list; st.listNote = u.note; }
      const out = {}; let source = '';
      for (let i = 0; i < st.list.length; i += 10) {                  // 10 stocks a call keeps each answer small
        st.bt.progress = Math.min(i + 10, st.list.length) + ' of ' + st.list.length + ' stocks'; ctx.softRender();
        const r = await ctx.L.intradayMany(st.list.slice(i, i + 10), { interval: '5m', range: '60d' });
        Object.assign(out, r.results); source = r.source;
      }
      await new Promise(res => setTimeout(res, 0));
      const result = A.backtest(A.byDay(out), acc.cfg, 5000);
      st.bt = { result, source, at: Date.now() };
      ctx.log('autotrade.backtest', result.score.retPct + '% over ' + result.score.days + ' days, ' + result.score.n + ' trades');
    } catch (e) { st.bt = { error: 'Backtest failed: ' + (e.message || e) }; }
    if (ctx.view === 'autotrade') ctx.softRender();
  }

  /* ---------------- Rocket radar: the whole market (NIFTY 500), NSE news since the last close + the 10:15 setup ---------------- */
  async function runRadar(ctx) {
    if (st.radar && st.radar.loading) return;
    if (!ctx.LIVE) { st.radar = { error: 'The radar needs live NSE announcements; SAMPLE mode has none.' }; ctx.softRender(); return; }
    st.radar = { loading: true, progress: 'reading NSE announcements' }; ctx.softRender();
    try {
      const [annR, ix] = await Promise.all([ctx.L.api('nse', { kind: 'announcements', recent: '1' }, 30000), ctx.L.indexList('nifty500')]);
      const items = ((annR && (annR.data || annR)) || {}).items || [];
      const in500 = new Set((ix.items || []).map(x => x.symbol)), news = {};
      items.forEach(it => { if (it.symbol && in500.has(it.symbol)) (news[it.symbol] ||= []).push(it); });
      const cands = Object.keys(news).filter(k => news[k].some(x => A.POS_NEWS.includes(x.category) || A.NEG_NEWS.includes(x.category)))
        .sort((a, z) => String(news[z][0].time).localeCompare(String(news[a][0].time))).slice(0, 80);
      const out = {};
      for (let i = 0; i < cands.length; i += 10) {
        st.radar.progress = 'bars for ' + Math.min(i + 10, cands.length) + ' of ' + cands.length + ' stocks with news'; ctx.softRender();
        Object.assign(out, (await ctx.L.intradayMany(cands.slice(i, i + 10), { interval: '5m', range: '1mo' })).results);
      }
      const bars = {}; Object.entries(out).forEach(([k, v]) => { if (v && v.ok) bars[k] = v.bars; });
      const day = ctx.T.ist(new Date()).day;   // today; before the session or on a holiday, news since the last close waits for the next 10:15
      const pick = {}; cands.forEach(k => { pick[k] = news[k]; });
      st.radar = { rows: A.radar(bars, pick, day), day, at: Date.now(), announcements: items.length, stocks: cands.length, universe: in500.size, source: (annR && annR.source) || 'NSE corporate announcements' };
      ctx.log('autotrade.radar', st.radar.rows.filter(r => r.setup).length + ' setups among ' + cands.length + ' stocks with news');
    } catch (e) { st.radar = { error: 'Radar failed: ' + (e.message || e) }; }
    if (ctx.view === 'autotrade') ctx.softRender();
  }
  function radarCard(ctx) {
    const E = ctx.E, R = st.radar || {}, rows = (R.rows || []).slice(0, 25);
    const verdict = r => r.setup ? '<span class="pill live">ROCKET SETUP</span>' : r.state === 'waiting' ? '<span class="pill">waits for 10:15</span>' : r.neg && !r.pos ? '<span class="pill">bad news</span>' : '<small class="muted">news only</small>';
    const pc = x => x == null ? '-' : (x >= 0 ? '+' : '') + x.toFixed(2) + '%';
    return '<div class="card" id="at-radar"><h3>Rocket radar: news across the whole market</h3>' +
      '<p class="small muted">Every NIFTY 500 stock with an NSE announcement since the last close, checked on the 10:15 bar: above its 30-minute high, above VWAP, on at least 2x its usual volume. In the research that setup rose more than 3% by 15:10 in 13.2% of cases (53 cases), against 2.7% for any stock. As a trade it lost money in the second half of the test, so the account does not buy these: this is a watchlist with reasons, not a buy signal.</p>' +
      (R.error ? '<div class="empty err-box">' + E(R.error) + '</div>' : '') +
      (R.rows ? (rows.length ? '<div class="table-wrap"><table class="tbl" id="at-radar-table"><thead><tr><th>Stock</th><th>News since the last close</th><th class="num">Move now</th><th class="num">Volume vs usual</th><th>At 10:15</th><th>Verdict</th></tr></thead><tbody>' +
        rows.map(r => '<tr><td><b>' + E(r.symbol) + '</b></td><td><small>' + r.news.map(n => '<b>' + E(n.category) + '</b> ' + E(String(n.subject || '').slice(0, 90))).join('<br>') + '</small></td><td class="num">' + pc(r.move) + '</td><td class="num">' + (r.rvol == null ? '-' : r.rvol.toFixed(1) + 'x') + '</td><td><small>' + (r.move1015 == null ? '-' : (r.breakout ? 'breakout' : 'no breakout') + ', ' + (r.aboveVwap ? 'above' : 'below') + ' VWAP') + '</small></td><td>' + verdict(r) + '</td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">No NIFTY 500 stock has results, orders, deals, buybacks, dividends or bad news since the last close.</div>') +
        '<p class="small muted">' + R.stocks + ' stocks with news out of ' + R.universe + ' scanned, from ' + R.announcements + ' announcements · bars of ' + E(ctx.niceDate(R.day)) + ' · ' + E(R.source) + '</p>' : '') +
      '<div class="row"><button id="at-radar-run"' + (R.loading ? ' disabled' : '') + '>' + (R.loading ? 'Scanning… ' + E(R.progress || '') : R.rows ? 'Scan again' : 'Scan the market') + '</button></div></div>';
  }
  function researchCard(ctx) {
    const E = ctx.E, X = A.RESEARCH, sg = x => (x > 0 ? '+' : '') + x;
    return '<div class="card" id="at-research"><details class="fold"><summary><b>How the one algo was chosen</b> <span class="muted">(every rule tested, both halves)</span></summary>' +
      '<p class="small">' + E(X.period) + '. ' + E(X.method) + '</p>' +
      '<div class="table-wrap"><table class="tbl" id="at-research-table"><thead><tr><th>Rule</th><th class="num">1st half trades</th><th class="num">Avg bps</th><th class="num">Won</th><th class="num">2nd half trades</th><th class="num">Avg bps</th><th class="num">Won</th></tr></thead><tbody>' +
      X.rules.map(r => '<tr' + (r[7] ? ' class="row-hi"' : '') + '><td>' + (r[7] ? '<b>' + E(r[0]) + '</b>' : E(r[0])) + '</td><td class="num">' + r[1] + '</td><td class="num">' + sg(r[2]) + '</td><td class="num">' + r[3] + '%</td><td class="num">' + r[4] + '</td><td class="num">' + sg(r[5]) + '</td><td class="num">' + r[6] + '%</td></tr>').join('') + '</tbody></table></div>' +
      '<h4>What comes before a big afternoon</h4><div class="table-wrap"><table class="tbl"><thead><tr><th>Seen at 10:15</th><th class="num">Rose > 3% by 15:10</th><th class="num">Cases</th><th class="num">Avg move, bps</th></tr></thead><tbody>' +
      X.odds.map(o => '<tr><td>' + E(o[0]) + '</td><td class="num">' + o[1] + '%</td><td class="num">' + o[2].toLocaleString('en-IN') + '</td><td class="num">' + sg(o[3]) + '</td></tr>').join('') + '</tbody></table></div>' +
      '<p class="small">' + E(X.engine) + '</p><p class="small"><b>' + E(X.verdict) + '</b></p><p class="small muted">Past results only; few trades. Nothing here promises a profit.</p></details></div>';
  }
  function wire(ctx, el) {
    const $ = s => el.querySelector(s), acc = account(ctx);
    const rerun = () => { st.bt = null; if (st.data) run(ctx); ctx.render(); };   // a changed setting makes an old backtest stale
    const r = $('#at-refresh'); if (r) r.onclick = () => load(ctx, st.data ? '1d' : '5d');
    const rt = $('#at-retry'); if (rt) rt.onclick = () => load(ctx, '5d');
    if (!acc) return;
    // a setting change re-runs only the days not booked yet
    el.querySelectorAll('[data-at-cfg]').forEach(i => i.onchange = () => {
      const k = i.dataset.atCfg, v = k === 'universe' ? i.value : +i.value;
      if (k !== 'universe' && !(v > 0)) return;
      acc.cfg[k] = v; ctx.save();
      if (k === 'universe') { st.list = null; st.data = null; load(ctx, '5d'); } else rerun();
    });
    el.querySelectorAll('[data-at-algo]').forEach(i => i.onchange = () => { acc.cfg.algos[i.dataset.atAlgo] = i.checked; ctx.save(); rerun(); });
    $('#at-shorts').onchange = e => { acc.cfg.shorts = e.target.checked; ctx.save(); rerun(); };
    $('#at-adaptive').onchange = e => { acc.cfg.adaptive = e.target.checked; ctx.save(); rerun(); };
    const reset = back => ctx.act(() => {
      const days = st.data ? Object.keys(A.byDay(st.data)).sort() : [];
      const T = ctx.T, today = todayIst(ctx), ms = T.marketStatus(new Date(), { extraHolidays: ctx.L.holidays });
      const next = ms.state === 'before-open' || ms.state === 'pre-open' ? today : (ms.nextOpen || '').slice(0, 10) || T.nextTradingDay(today);
      const keep = { universe: acc.cfg.universe, riskPct: acc.cfg.riskPct, maxOpen: acc.cfg.maxOpen, maxTradesDay: acc.cfg.maxTradesDay, dailyLossPct: acc.cfg.dailyLossPct, leverage: acc.cfg.leverage, shorts: acc.cfg.shorts, adaptive: acc.cfg.adaptive, algos: acc.cfg.algos };
      ctx.s.autoTrader = A.newAccount(back && days.length ? days[0] : next, keep);
      st.live = null; st.note = back ? 'Reset: ₹5,000 from ' + ctx.niceDate(days[0]) + ', caught up to now.' : 'Reset: ₹5,000 and no positions. Trading starts ' + ctx.niceDate(next) + ' at 09:15 while this page is open.';
      if (st.data) run(ctx);
      ctx.log('autotrade.reset', back ? 'back' : 'next');
    }, 'Account reset to ₹5,000');
    $('#at-reset-next').onclick = () => reset(false);
    $('#at-reset-back').onclick = () => reset(true);
    const bt = $('#at-bt-run'); if (bt) bt.onclick = () => runBacktest(ctx);
    const rr = $('#at-radar-run'); if (rr) rr.onclick = () => runRadar(ctx);
    if (ctx.LIVE && !st.radar) runRadar(ctx);                       // scan once when the screen first opens
  }

  window.MLViews = window.MLViews || {};
  window.MLViews.autotrade = render;
  window.MLAuto = { state: st, run, load };
})();
