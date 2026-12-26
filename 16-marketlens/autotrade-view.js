/*
 * MarketLens "Auto trader" screen: a SIMULATED day-trading account (₹50,000 by default) that trades by itself on Yahoo's 5-minute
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
    if (!acc) {                                     // first visit: the default cash from five sessions back, so there is something to see at once
      acc = ctx.s.autoTrader = A.newAccount(days[0]);
      st.note = 'New account: ' + inr(acc.startCash) + ' of pretend money, started ' + ctx.niceDate(days[0]) + ' and caught up to now from ' + (st.sample ? 'the SAMPLE' : 'Yahoo\'s') + ' 5-minute bars. Use Reset to start from the next session instead.';
    }
    if ((acc.v || 1) < A.VERSION) {                // the algos changed: restart the account on the new defaults, keep the rest of the settings
      const c = acc.cfg || {};
      acc = ctx.s.autoTrader = A.newAccount(days[0], { universe: c.universe, riskPct: c.riskPct, maxOpen: c.maxOpen, maxTradesDay: c.maxTradesDay, dailyLossPct: c.dailyLossPct, leverage: c.leverage, shorts: c.shorts });
      st.note = 'The strategy was updated, so the account restarted with ' + inr(acc.startCash) + ' on ' + ctx.niceDate(days[0]) + ' (₹5,000 was too small to buy pricier stocks). Your settings were kept.';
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
    return '<div class="table-wrap"><table class="tbl at-trades"><thead><tr><th>Stock</th><th class="num">Qty</th><th class="num">Entry</th><th class="num hide-m"><abbr title="Price where it gives up (stop) / takes profit (target)">Stop / target</abbr></th><th class="num">Exit / now</th><th>How it ended</th><th class="num hide-m">Before charges ₹</th><th class="num hide-m">Charges ₹</th><th class="num">Net ₹</th><th class="num hide-m"><abbr title="Gain compared with the amount risked: 1 = made what it risked, -1 = lost it">Gain vs risk</abbr></th></tr></thead><tbody>' +
      rows.map(t => { const key = t.symbol + '|' + (t.day || '') + '|' + (t.entryT || t.signalT || ''), open = !!(st.whyOpen && st.whyOpen[key]);
        return '<tr class="at-row" tabindex="0" data-at-chart-sym="' + E(t.symbol) + '" title="Open this trade in the chart"><td><b>' + E(t.symbol) + '</b> ' + (t.side === 'SELL' ? '<span class="at-act sell" title="Short sale: sold first, bought back later; pays if the price falls">SELL FIRST ↓</span>' : '<span class="at-act buy" title="Bought; pays if the price rises">BUY ↑</span>') +
        ' <button type="button" class="small-btn at-why" data-at-why="' + E(key) + '" aria-expanded="' + open + '" aria-label="Why ' + E(t.symbol) + ' was traded">Why ' + (open ? '▴' : '▾') + '</button></td><td class="num">' + t.qty + '</td>' +
        '<td class="num">' + (t.entry != null ? t.entry.toFixed(2) : '-') + '</td><td class="num hide-m"><small>' + t.stop.toFixed(2) + (t.target != null ? ' / ' + t.target.toFixed(2) : '') + '</small></td><td class="num">' + (t.exit != null ? t.exit.toFixed(2) : t.mark != null ? t.mark.toFixed(2) : '-') + '</td>' +
        '<td><small>' + E(({ flat: 'closed at 15:10', stop: 'hit the stop', target: 'hit the target', expired: 'never filled' })[t.exitType] || (t.state === 'open' ? 'still open' : t.state === 'pending' ? 'waiting to fill' : t.exitType || t.state)) + '</small></td><td class="num hide-m">' + (t.entry != null && t.gross != null ? sign(ctx, t.gross) : '-') + '</td><td class="num hide-m">' + (t.entry != null && t.charges != null ? t.charges.toFixed(2) : '-') + '</td><td class="num">' + (t.entry != null ? sign(ctx, t.net) : '-') + '</td><td class="num hide-m">' + (t.rMultiple != null ? t.rMultiple.toFixed(2) : '-') + '</td></tr>' +
        (open ? '<tr class="at-why-row"><td colspan="10"><p class="small">' + E(t.why || 'No reason was recorded for this trade.') + '</p>' + ((t.events || []).length ? '<ul class="small">' + t.events.map(x => '<li>' + E(x) + '</li>').join('') + '</ul>' : '') + '</td></tr>' : ''); }).join('') + '</tbody></table></div>';
  }

  function render(ctx, el) {
    st.ctx = ctx; schedule(ctx);
    const { E } = ctx, acc = account(ctx);
    if (!st.data && !st.loading && !st.error) load(ctx, '5d');
    const live = st.live, booked = acc ? acc.days : [];
    const startCash = acc ? acc.startCash : A.DEFAULTS.startCash;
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
      '<p class="view-sub">A pretend <b>' + E(inr(startCash)) + '</b> account that trades the ' + E(cfg.universe === 'niftynext50' ? 'NIFTY Next 50' : cfg.universe === 'mine' ? 'stocks you follow' : 'NIFTY 50') + ' by itself. On days the whole market clearly rises (or falls) by 10:20, it <b>buys</b> the strongest 3 stocks (or <b>short-sells</b> the weakest 3: sells first, buys back later) and closes everything by 15:10. On other days it sits out. Prices are Yahoo\'s, about 15 minutes late. <b>No real money, no broker, no orders.</b> Past results do not promise future profits.</p>' +
      (st.note ? '<div class="insight row" style="display:flex;align-items:center;gap:.5rem"><span>' + E(st.note) + '</span><span class="spacer"></span><button class="small-btn" id="at-note-x" aria-label="Dismiss this note">×</button></div>' : '') +
      '<div class="kpi-row k5 at-kpis">' +
        '<div class="kpi"><span>Account value</span><b id="at-equity">' + (st.loading && !acc ? '…' : ctx.money(equity)) + '</b><small>started ' + ctx.money(startCash) + (acc ? ' on ' + E(ctx.niceDate(acc.startDay)) : '') + '</small></div>' +
        '<div class="kpi"><span>Total P&amp;L</span>' + sign(ctx, Math.round((equity - startCash) * 100) / 100) + '<small>' + ((equity - startCash) / startCash * 100).toFixed(2) + '% after charges</small></div>' +
        '<div class="kpi"><span>' + (live ? 'Today' : 'Last session') + '</span>' + sign(ctx, Math.round(todayPnl * 100) / 100) + '<small>' + (todayRow ? E(ctx.niceDate(todayRow.day)) : '-') + (live && live.open.length ? ' · ' + live.open.length + ' open' : '') + '</small></div>' +
        '<div class="kpi"><span>Trades</span><b>' + S.n + '</b><small>' + (S.n ? S.wins + ' of ' + S.n + ' won · ' + (S.pf === Infinity ? 'no losing trade yet' : '₹' + S.pf + ' won per ₹1 lost') : 'none yet') + '</small></div>' +
        '<div class="kpi"><span>Charges paid</span><b>' + ctx.money(S.charges) + '</b><small>brokerage, STT, exchange, SEBI, stamp, GST</small></div></div>' +
      '<div class="card"><div class="row"><span class="pill ' + (open ? 'live' : '') + '">' + (open ? 'NSE OPEN' : 'NSE CLOSED') + '</span><small class="muted" id="at-status" aria-live="polite">' + E(status) + '</small><span class="spacer"></span><button class="small-btn" id="at-refresh"' + (st.loading ? ' disabled' : '') + '>Refresh now</button></div>' +
        (st.error ? '<div class="empty err-box">' + E(st.error) + ' <button class="small-btn" id="at-retry">Try again</button></div>' : '') +
        '<p class="small muted src">' + (st.sample ? '<span class="tag-sample">SAMPLE</span> ' : '<span class="tag-live">LIVE</span> ') + E(st.source || '') + '</p></div>' + chartCard(ctx, pts, todayRow) +
      '<div class="card"><h3>' + (live ? 'Today\'s trades' : 'Trades on ' + (todayRow ? E(ctx.niceDate(todayRow.day)) : 'the last session')) + '</h3>' + (tradesShown.length ? '<p class="small muted">Click a row to see it on the chart. Green BUY pays if the price rises; red SELL FIRST (a short sale) pays if it falls.</p>' : '') +
        (tradesShown.length ? tradeRows(ctx, tradesShown) : '<div class="empty">' + (st.loading ? 'Working…' : 'No trades ' + (live ? 'yet today. The algos wait for the opening range (09:30) and only take setups that pass the risk rules.' : 'that day: no setup passed the rules.')) + '</div>') +
        (logShown.length ? '<details class="fold"' + (live ? ' open' : '') + '><summary>What it did and why <span class="muted">(' + logShown.length + ' entries, newest first)</span></summary><ul class="lines at-log">' + logShown.map(l => '<li class="at-' + E(l.kind) + '"><b>' + E(l.time) + '</b> ' + E(l.text) + '</li>').join('') + '</ul></details>' : '') + '</div>' +
      decisionCard(ctx, todayRow) + '<div class="card"><h3>Sessions</h3>' + (booked.length ? '<div class="table-wrap"><table class="tbl" id="at-days"><thead><tr><th>Day</th><th class="num">Start</th><th class="num">End</th><th class="num">P&amp;L</th><th class="num">Trades</th><th></th></tr></thead><tbody>' +
        booked.slice().reverse().map(d => '<tr><td>' + E(ctx.niceDate(d.day)) + '</td><td class="num">' + ctx.money(d.startCash) + '</td><td class="num">' + ctx.money(d.endCash) + '</td><td class="num">' + sign(ctx, Math.round((d.endCash - d.startCash) * 100) / 100) + '</td><td class="num">' + d.trades.length + '</td><td><small class="muted">' + (d.dayLossHit ? 'loss limit hit' : !d.trades.length && d.decision && d.decision.market && d.decision.market.failed && d.decision.market.failed.length ? E(d.decision.market.failed[0]) : '') + '</small></td></tr>').join('') + '</tbody></table></div>' : '<div class="empty">No finished sessions yet.</div>') + '</div>' + (acc ? '' : '') + '<div class="card"><details class="fold"><summary>Rules and reset <span class="muted">(risk ' + cfg.riskPct + '% a trade, up to ' + cfg.maxOpen + ' open, ' + (cfg.leverage > 1 ? cfg.leverage + 'x leverage' : 'no leverage') + ')</span></summary>' +
        '<div class="form-grid">' + num('riskPct', 'Risk per trade (% of the day\'s start)', 0.25, 0.25, 5) + num('maxOpen', 'Most trades open at once', 1, 1, 10) + num('maxTradesDay', 'Most new trades a day', 1, 1, 30) + num('dailyLossPct', 'Daily loss limit %', 0.5, 0.5, 20) +
        '<div><label for="at-leverage">Leverage</label><select id="at-leverage" data-at-cfg="leverage"><option value="1"' + (cfg.leverage == 1 ? ' selected' : '') + '>None (1x)</option><option value="5"' + (cfg.leverage == 5 ? ' selected' : '') + '>5x intraday margin (riskier)</option></select></div>' +
        '<div><label for="at-universe">Stocks</label><select id="at-universe" data-at-cfg="universe">' + [['nifty50', 'NIFTY 50'], ['niftynext50', 'NIFTY Next 50'], ['mine', 'My watchlist and holdings']].map(o => '<option value="' + o[0] + '"' + ((cfg.universe || 'nifty50') === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
        '<div><label class="inline"><input type="checkbox" id="at-shorts"' + (cfg.shorts ? ' checked' : '') + '> Allow short trades (intraday)</label><label class="inline"><input type="checkbox" id="at-adaptive"' + (cfg.adaptive ? ' checked' : '') + '> Adaptive risk</label><label class="inline"><input type="checkbox" id="at-affordable"' + (cfg.trend && cfg.trend.affordable ? ' checked' : '') + '> If a pick costs more than one trade\'s cash, take the next mover</label></div>' +
        '<div><label for="at-startcash">Starting cash (used on reset)</label><select id="at-startcash">' + [5000, 50000, 500000].map(v => '<option value="' + v + '"' + ((st.resetCash || startCash) === v ? ' selected' : '') + '>' + inr(v) + (v === 5000 ? ' (small: skips pricey stocks)' : '') + '</option>').join('') + '</select></div></div>' +
        '<p class="small muted">Changes apply to sessions not booked yet; finished days stay as they were traded. Entries from 09:30 to 14:45, flat by ' + E(cfg.flatBy) + ', one trade per stock at a time, entries fill at the next bar\'s open plus one tick.</p>' +
        '<p class="small">Starting fresh erases the current pretend account (you can undo right after).</p><div class="row"><button id="at-reset-next">Start fresh with ' + inr(st.resetCash || startCash) + ' from the next session</button><button id="at-reset-back">Start fresh and replay the last 5 sessions</button></div></details></div>' +
      '<details class="fold card" id="at-more-fold"' + (st.moreOpen ? ' open' : '') + '><summary><b>Under the hood</b> <span class="muted">(scorecard, research, backtest, news radar)</span></summary>' + statusCard(ctx, acc, all) +
      '<div class="card"><h3>The algo</h3><div class="table-wrap"><table class="tbl" id="at-algos"><thead><tr><th>On</th><th>Algo</th><th class="num">Trades</th><th class="num">Won</th><th class="num">Net ₹</th><th class="num">Avg R</th><th class="num">Risk</th></tr></thead><tbody>' +
        algoStats.map(a => '<tr><td><input type="checkbox" data-at-algo="' + a.k + '"' + (cfg.algos[a.k] ? ' checked' : '') + ' aria-label="' + E(A.ALGOS[a.k].name) + '"></td><td><b>' + E(A.ALGOS[a.k].name) + '</b><br><small class="muted">' + E(A.ALGOS[a.k].about) + '</small></td><td class="num">' + a.st.n + '</td><td class="num">' + (a.st.n ? a.st.winRate + '%' : '-') + '</td><td class="num">' + (a.st.n ? sign(ctx, a.st.net) : '-') + '</td><td class="num">' + (a.st.avgR != null ? a.st.avgR.toFixed(2) : '-') + '</td><td class="num">x' + a.mult + '</td></tr>').join('') + '</tbody></table></div>' +
        '<p class="small muted">Adaptive risk ' + (cfg.adaptive ? 'on' : 'off') + ': after 8 trades, an algo losing over its last 20 gets half the risk and a clear winner 1.5x, judged only on earlier days.</p></div>' +
      btCard(ctx, cfg) + researchCard(ctx) + radarCard(ctx) + '</details>';
    wire(ctx, el);
  }

  /** The 60-session backtest of the current settings: same engine, fills and charges as the live account. */
  function btCard(ctx, cfg) {
    const E = ctx.E, b = st.bt || {}, r = b.result;
    const pct = x => (x >= 0 ? '+' : '') + x.toFixed(2) + '%';
    const row = (label, x) => x ? '<tr><td>' + label + '<br><small class="muted">' + E(ctx.niceDate(x.from || (r.daily[0] || {}).day)) + ' to ' + E(ctx.niceDate(x.to || (r.daily[r.daily.length - 1] || {}).day)) + '</small></td><td class="num">' + x.days + ' / ' + x.daysTraded + '</td><td class="num">' + x.n + '</td><td class="num">' + (x.n ? x.winRate + '%' : '-') + '</td><td class="num">' + (x.pf == null ? '-' : x.pf === Infinity ? '∞' : x.pf) + '</td><td class="num">' + sign(ctx, x.net) + '<br><small class="muted">' + pct(x.retPct) + '</small></td><td class="num">' + x.maxDDPct.toFixed(2) + '%</td><td class="num">' + (x.sharpe == null ? '-' : x.sharpe) + '</td></tr>' : '';
    return '<div class="card" id="at-bt"><h3>Backtest these settings</h3>' +
      '<p class="small muted">Runs the current settings over the last ' + (st.sample ? 'SAMPLE sessions (made-up bars, so the numbers mean nothing)' :'60 sessions of Yahoo 5-minute bars (the most Yahoo serves)') + ' with the same engine, fills and charges as the account, starting from ' + inr(account(ctx) ? account(ctx).startCash : A.DEFAULTS.startCash) + '. The two halves are scored apart: settings that only work in one half are probably luck. A backtest describes the past; it does not promise future profits.</p>' +
      (r ? '<div class="table-wrap"><table class="tbl" id="at-bt-table"><thead><tr><th>Period</th><th class="num">Days / traded</th><th class="num">Trades</th><th class="num">Won</th><th class="num">Profit factor</th><th class="num">Net</th><th class="num">Worst drop</th><th class="num">Sharpe</th></tr></thead><tbody>' +
        row('All', r.score) + row('First half', r.first) + row('Second half', r.second) + '</tbody></table></div>' +
        '<p class="small muted">By algo: ' + Object.entries(r.byAlgo).filter(([, x]) => x.n).map(([k, x]) => E(A.ALGOS[k].short) + ' ' + x.n + ' trades, ' + x.winRate + '% won, net ₹' + x.net.toFixed(2)).join(' · ') + (Object.values(r.byAlgo).some(x => x.n) ? '' : 'no trades') + '. Long ' + r.bySide.BUY.n + ' trades, ' + (r.bySide.BUY.n ? r.bySide.BUY.winRate + '% won, ' : '') + 'net ₹' + r.bySide.BUY.net.toFixed(2) + ' · short ' + r.bySide.SELL.n + ' trades, ' + (r.bySide.SELL.n ? r.bySide.SELL.winRate + '% won, ' : '') + 'net ₹' + r.bySide.SELL.net.toFixed(2) + '. Charges ₹' + r.score.charges.toFixed(2) + '.' + (r.priceSkips ? ' <b>' + r.priceSkips + ' pick' + (r.priceSkips > 1 ? 's were' : ' was') + ' skipped because one share cost more than the cash for one trade:</b> a bigger account or the take-the-next-mover option fixes that.' : '') + (r.score.n < 30 ? ' <b>Fewer than 30 trades: treat this as a hint, not proof.</b>' : '') + ' ' + E(b.source || '') + '</p>' : '') +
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
      const result = A.backtest(A.byDay(out), acc.cfg, acc.startCash);
      st.bt = { result, source, at: Date.now() };
      ctx.log('autotrade.backtest', result.score.retPct + '% over ' + result.score.days + ' days, ' + result.score.n + ' trades');
    } catch (e) { st.bt = { error: 'Backtest failed: ' + (e.message || e) }; }
    if (ctx.view === 'autotrade') ctx.softRender();
  }


  /* ---------------- charts (SVG, drawn from the bars already loaded for the account) ---------------- */
  const IST_OPEN = 555;                                           // 09:15 in minutes
  const istMin = t => { const d = new Date((t + 19800) * 1000); return d.getUTCHours() * 60 + d.getUTCMinutes(); };
  function dayBars(day) {
    const by = st.data ? A.byDay(st.data) : {};
    return by[day] || null;
  }
  /** The market through the day: average move since the open and the share above VWAP, with the rider's thresholds. */
  function marketSvg(ctx, byS, m) {
    const per = {}; Object.values(byS || {}).forEach(bars => { const P = A.prepare(bars); if (P.slot[0] !== 0) return;
      P.bars.forEach((q, i) => { const k = P.slot[i]; (per[k] ||= { s: 0, a: 0, n: 0 }); per[k].s += q.c / P.bars[0].o - 1; per[k].a += q.c > P.vwap[i] ? 1 : 0; per[k].n++; }); });
    const ks = Object.keys(per).map(Number).sort((a, z) => a - z).filter(k => per[k].n >= 5); if (ks.length < 3) return '';
    const mv = ks.map(k => per[k].s / per[k].n * 100), br = ks.map(k => per[k].a / per[k].n * 100);
    const W = 640, H = 200, L = 46, R = 40, T = 10, B = 22, xm = k => L + k / 74 * (W - L - R);
    const lim = Math.max(0.6, ...mv.map(Math.abs), (m && m.minMove || 0.3) * 1.5), ym = v => T + (lim - v) / (2 * lim) * (H - T - B), yb = v => T + (100 - v) / 100 * (H - T - B);
    const thr = m ? m.minMove : 0.3, bt = m ? m.minBreadth : 65;
    let g = '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + ym(0) + '" y2="' + ym(0) + '" stroke="currentColor" opacity="0.3"/>';
    [thr, -thr].forEach(v => { g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + ym(v).toFixed(1) + '" y2="' + ym(v).toFixed(1) + '" stroke="var(--accent)" stroke-dasharray="4 3" opacity="0.6"><title>move threshold ' + (v > 0 ? '+' : '') + v + '%</title></line>'; });
    [bt, 100 - bt].forEach(v => { g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + yb(v).toFixed(1) + '" y2="' + yb(v).toFixed(1) + '" stroke="var(--sample)" stroke-dasharray="2 4" opacity="0.6"><title>breadth threshold ' + v + '%</title></line>'; });
    g += '<line x1="' + xm(12.5).toFixed(1) + '" x2="' + xm(12.5).toFixed(1) + '" y1="' + T + '" y2="' + (H - B) + '" stroke="currentColor" opacity="0.4"><title>10:20 decision</title></line>';
    g += '<polyline fill="none" stroke="var(--accent)" stroke-width="2" points="' + ks.map((k, i) => xm(k).toFixed(1) + ',' + ym(mv[i]).toFixed(1)).join(' ') + '"><title>average move since 09:15</title></polyline>';
    g += '<polyline fill="none" stroke="var(--sample)" stroke-width="1.5" points="' + ks.map((k, i) => xm(k).toFixed(1) + ',' + yb(br[i]).toFixed(1)).join(' ') + '"><title>share of stocks above VWAP</title></polyline>';
    g += [lim, 0, -lim].map(v => '<text x="' + (L - 4) + '" y="' + (ym(v) + 3).toFixed(1) + '" text-anchor="end" font-size="10" fill="var(--accent)">' + (v > 0 ? '+' : '') + v.toFixed(1) + '%</text>').join('');
    g += [100, 50, 0].map(v => '<text x="' + (W - R + 4) + '" y="' + (yb(v) + 3).toFixed(1) + '" font-size="10" fill="var(--sample)">' + v + '%</text>').join('');
    g += [[0, '09:15'], [12, '10:15'], [36, '12:15'], [60, '14:15']].map(([k, l]) => '<text x="' + xm(k).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="10" fill="currentColor" opacity="0.7">' + l + '</text>').join('');
    return '<svg class="at-market" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="Market move and breadth through the day">' + g + '</svg>' +
      '<p class="small muted"><span style="color:var(--accent)">━</span> average move of the stocks since 09:15 (left axis, dashed: ±' + thr + '%) · <span style="color:var(--sample)">━</span> share above VWAP (right axis, dotted: ' + bt + '% / ' + (100 - bt) + '%) · vertical line: the 10:20 decision</p>';
  }
  /* ---------------- the one chart: price + every buy/sell, the account value, or the market ---------------- */
  const hhmm = t => { const m = istMin(t); return ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2); };
  function rowFor(day) {
    const acc = st.ctx && account(st.ctx);
    if (st.live && st.live.day === day) return st.live;
    return acc ? acc.days.find(d => d.day === day) || null : null;
  }
  /** Plain-words actions for one trade: what to press, at what price, and why. */
  function actionsFor(ctx, t) {
    const short = t.side === 'SELL', open = t.exit == null, E = ctx.E, out = [];
    const exitWords = { flat: 'end-of-day exit at 15:10', stop: 'the stop was hit', target: 'the target was hit', closed: 'closed', expired: 'never filled' };
    out.push('<li><span class="at-act ' + (short ? 'sell' : 'buy') + '">' + (short ? 'SELL' : 'BUY') + '</span> <b>' + (t.entryT ? hhmm(t.entryT) : '') + '</b> ' + t.qty + ' × ' + E(t.symbol) + ' at ₹' + t.entry.toFixed(2) +
      (short ? ' <small class="muted">(a short sale: you sell first and buy back later, so it pays if the price falls)</small>' : ' <small class="muted">(it pays if the price rises)</small>') + '</li>');
    out.push('<li><span class="at-act stop">STOP</span> ₹' + t.stop.toFixed(2) + ' <small class="muted">' + (short ? 'buy back at once if the price rises to it' : 'sell at once if the price falls to it') + '; the most this trade can lose before charges is about ₹' + Math.abs((t.stop - t.entry) * t.qty).toFixed(0) + '</small></li>');
    if (open) out.push('<li><span class="at-act">OPEN</span> now ₹' + (t.mark != null ? t.mark.toFixed(2) : '-') + ' · ' + (short ? 'BUY back' : 'SELL') + ' by 15:10 at the latest</li>');
    else out.push('<li><span class="at-act ' + (short ? 'buy' : 'sell') + '">' + (short ? 'BUY back' : 'SELL') + '</span> <b>' + (t.exitT ? hhmm(t.exitT) : '') + '</b> ' + t.qty + ' at ₹' + t.exit.toFixed(2) + ' <small class="muted">(' + E(exitWords[t.exitType] || t.exitType || 'closed') + ')</small></li>');
    if (!open) out.push('<li><span class="at-act">RESULT</span> ' + sign(ctx, Math.round((t.gross || 0) * 100) / 100) + ' before charges − ₹' + (t.charges || 0).toFixed(2) + ' charges = <b>' + sign(ctx, Math.round(t.net * 100) / 100) + '</b></li>');
    return '<ul class="lines at-actions">' + out.join('') + '</ul>';
  }
  /** Candles, volume, VWAP, the 09:15-09:45 range, the 10:20 decision, stops and a labelled marker for every buy and sell. */
  function priceSvg(ctx, bars, trades) {
    const P = A.prepare(bars), b = P.bars; if (b.length < 3) return '<div class="empty">Too few bars for this stock that day.</div>';
    const W = 900, H = 380, L = 54, R = 10, T = 22, VH = 56, B = 24, n = b.length, cw = (W - L - R) / n, PH = H - T - B - VH - 8;
    let lo = Math.min(...b.map(x => x.l)), hi = Math.max(...b.map(x => x.h));
    trades.forEach(t => { if (t.stop) { lo = Math.min(lo, t.stop); hi = Math.max(hi, t.stop); } });
    const pad = (hi - lo) * 0.1 || 1; lo -= pad; hi += pad;
    const y = v => T + (hi - v) / (hi - lo) * PH, x = i => L + i * cw + cw / 2, vmax = Math.max(1, ...b.map(q => q.v || 0)), vy0 = H - B;
    const ix = tt => { let k = 0; b.forEach((q, i) => { if (q.t <= tt) k = i; }); return k; };
    let g = '';
    [0.25, 0.5, 0.75].forEach(f => { const v = lo + (hi - lo) * f; g += '<line x1="' + L + '" x2="' + (W - R) + '" y1="' + y(v).toFixed(1) + '" y2="' + y(v).toFixed(1) + '" stroke="currentColor" opacity="0.07"/><text x="' + (L - 6) + '" y="' + (y(v) + 3).toFixed(1) + '" text-anchor="end" font-size="11" fill="currentColor" opacity="0.7">' + v.toFixed(v > 1000 ? 0 : 1) + '</text>'; });
    if (P.or30) g += '<rect x="' + L + '" y="' + y(P.or30.high).toFixed(1) + '" width="' + (6 * cw).toFixed(1) + '" height="' + (y(P.or30.low) - y(P.or30.high)).toFixed(1) + '" fill="currentColor" opacity="0.08"><title>09:15-09:45 range ' + P.or30.low.toFixed(2) + ' to ' + P.or30.high.toFixed(2) + '</title></rect>';
    b.forEach((q, i) => { const up = q.c >= q.o, col = up ? 'var(--up)' : 'var(--down)';
      g += '<rect x="' + (x(i) - cw * 0.35).toFixed(1) + '" y="' + (vy0 - (q.v || 0) / vmax * VH).toFixed(1) + '" width="' + Math.max(1, cw * 0.7).toFixed(1) + '" height="' + ((q.v || 0) / vmax * VH).toFixed(1) + '" fill="' + col + '" opacity="0.35"/>' +
        '<line x1="' + x(i).toFixed(1) + '" x2="' + x(i).toFixed(1) + '" y1="' + y(q.h).toFixed(1) + '" y2="' + y(q.l).toFixed(1) + '" stroke="' + col + '"/>' +
        '<rect x="' + (x(i) - cw * 0.35).toFixed(1) + '" y="' + y(Math.max(q.o, q.c)).toFixed(1) + '" width="' + Math.max(1, cw * 0.7).toFixed(1) + '" height="' + Math.max(1, Math.abs(y(q.o) - y(q.c))).toFixed(1) + '" fill="' + col + '"/>'; });
    g += '<polyline fill="none" stroke="#8b6cff" stroke-width="1.6" points="' + P.vwap.map((v, i) => x(i).toFixed(1) + ',' + y(v).toFixed(1)).join(' ') + '"/>';
    const i1015 = P.slot.indexOf(12); if (i1015 >= 0) g += '<line x1="' + (x(i1015) + cw / 2).toFixed(1) + '" x2="' + (x(i1015) + cw / 2).toFixed(1) + '" y1="' + T + '" y2="' + vy0 + '" stroke="currentColor" opacity="0.35" stroke-dasharray="2 3"/><text x="' + (x(i1015) + cw / 2 + 3).toFixed(1) + '" y="' + (T - 8) + '" font-size="11" fill="currentColor" opacity="0.7">10:20 decision</text>';
    trades.forEach(t => {
      const short = t.side === 'SELL', ie = t.entryT ? ix(t.entryT) : null, ox = t.exitT ? ix(t.exitT) : null;
      if (t.stop) g += '<line x1="' + (ie != null ? x(ie) : L).toFixed(1) + '" x2="' + (ox != null ? x(ox) : W - R).toFixed(1) + '" y1="' + y(t.stop).toFixed(1) + '" y2="' + y(t.stop).toFixed(1) + '" stroke="var(--down)" stroke-dasharray="5 3"/><text x="' + ((ox != null ? x(ox) : W - R) - 2).toFixed(1) + '" y="' + (y(t.stop) - 4).toFixed(1) + '" text-anchor="end" font-size="11" fill="var(--down)">stop ' + t.stop.toFixed(2) + '</text>';
      if (ie != null && ox != null) g += '<line x1="' + x(ie).toFixed(1) + '" y1="' + y(t.entry).toFixed(1) + '" x2="' + x(ox).toFixed(1) + '" y2="' + y(t.exit).toFixed(1) + '" stroke="' + (t.net >= 0 ? 'var(--up)' : 'var(--down)') + '" stroke-width="2" stroke-dasharray="6 4"/>';
      const mark = (i, px, buy, label) => { const cx = x(i), cy = buy ? y(Math.min(px, b[i].l)) + 12 : y(Math.max(px, b[i].h)) - 12, s = 8;
        const pts = buy ? [cx, cy - s, cx - s, cy + s, cx + s, cy + s] : [cx, cy + s, cx - s, cy - s, cx + s, cy - s];
        return '<polygon points="' + pts.map(v => v.toFixed(1)).join(' ') + '" fill="' + (buy ? 'var(--up)' : 'var(--down)') + '" stroke="var(--panel)" stroke-width="1.5"><title>' + label + '</title></polygon>' +
          '<text x="' + cx.toFixed(1) + '" y="' + (buy ? cy + s + 13 : cy - s - 5).toFixed(1) + '" text-anchor="middle" font-size="11" font-weight="700" fill="' + (buy ? 'var(--up)' : 'var(--down)') + '">' + label.split(' @')[0] + '</text>'; };
      if (ie != null) g += mark(ie, t.entry, !short, (short ? 'SELL ' : 'BUY ') + t.qty + ' @ ' + t.entry.toFixed(2));
      if (ox != null && t.exit != null) g += mark(ox, t.exit, short, (short ? 'BUY back ' : 'SELL ') + t.qty + ' @ ' + t.exit.toFixed(2));
    });
    const times = [0, 12, 24, 36, 48, 60, 72].filter(k => P.slot.indexOf(k) >= 0).map(k => { const i = P.slot.indexOf(k), m = IST_OPEN + k * 5; return '<text x="' + x(i).toFixed(1) + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="currentColor" opacity="0.7">' + ('0' + Math.floor(m / 60)).slice(-2) + ':' + ('0' + m % 60).slice(-2) + '</text>'; }).join('');
    st.chartBars = { L, cw, n, bars: b.map((q, i) => ({ t: hhmm(q.t), o: q.o, h: q.h, l: q.l, c: q.c, v: q.v || 0, vwap: P.vwap[i] })) };
    return '<svg id="at-chart-svg" class="at-chart" viewBox="0 0 ' + W + ' ' + H + '" width="100%" role="img" aria-label="5-minute candles with every buy and sell">' + g + times +
      '<line id="at-xhair" x1="0" x2="0" y1="' + T + '" y2="' + vy0 + '" stroke="currentColor" opacity="0" stroke-width="1"/></svg>';
  }
  function chartCard(ctx, pts, todayRow) {
    const E = ctx.E, by = st.data ? A.byDay(st.data) : {}, days = Object.keys(by).sort(), c = st.chart || (st.chart = {});
    if (!c.view) c.view = 'price';
    if (!c.day || !by[c.day]) c.day = todayRow && by[todayRow.day] ? todayRow.day : days[days.length - 1];
    const row = c.day ? rowFor(c.day) : null, dayBars = c.day ? by[c.day] || {} : {};
    const trades = ((row && (row.trades || []).concat(row.pending || [])) || []).filter(t => t.entry != null);
    const traded = [...new Set(trades.map(t => t.symbol))], considered = ((row && row.decision && row.decision.considered) || []).map(x => x.symbol);
    const syms = Object.keys(dayBars).sort();
    if (!c.sym || !dayBars[c.sym] || (c.autoSym && traded.length && !traded.includes(c.sym))) { c.sym = traded[0] || considered.find(s => dayBars[s]) || syms[0]; c.autoSym = true; }
    const tab = (k, label) => '<button type="button" data-at-chart-view="' + k + '" class="' + (c.view === k ? 'on' : '') + '" aria-pressed="' + (c.view === k) + '">' + label + '</button>';
    let h = '<div class="card" id="at-chart"><div class="row"><h3 style="margin:0">Chart</h3><span class="spacer"></span><div class="at-chips at-chart-tabs" role="group" aria-label="What the chart shows">' + tab('price', 'Price & trades') + tab('account', 'Account value') + tab('market', 'Market') + '</div></div>';
    if (c.view === 'account') return h + curveSvg(ctx, pts) + '<p class="small muted">The account value after every 5-minute bar, across the booked sessions. Dashed: the starting cash.</p></div>';
    if (!days.length) return h + '<div class="empty">' + (st.loading ? 'Loading bars…' : 'No bars yet.') + '</div></div>';
    h += '<div class="at-chips" role="group" aria-label="Session">' + days.map(d => { const r = rowFor(d), n = r ? (r.trades || []).filter(t => t.entry != null).length : 0; return '<button type="button" class="chip" data-at-chart-day="' + d + '" aria-pressed="' + (d === c.day) + '">' + E(ctx.niceDate(d)) + (n ? ' · ' + n + ' trade' + (n > 1 ? 's' : '') : '') + '</button>'; }).join('') + '</div>';
    if (c.view === 'market') return h + (marketSvg(ctx, dayBars, row && ((row.decision && row.decision.market) || row.market)) || '<div class="empty">Not enough bars for the market line.</div>') + '</div>';
    h += '<div class="at-chips" role="group" aria-label="Stock">' + traded.map(s => { const net = trades.filter(t => t.symbol === s).reduce((a, t) => a + (t.net || 0), 0); return '<button type="button" class="chip" data-at-chart-sym="' + E(s) + '" aria-pressed="' + (s === c.sym) + '">' + E(s) + ' <span class="' + (net >= 0 ? 'up' : 'down') + '">' + (net >= 0 ? '+' : '') + net.toFixed(0) + '</span></button>'; }).join('') +
      '<label class="sr-only" for="at-chart-pick">Any stock</label><select id="at-chart-pick"><option value="">' + (traded.length ? 'Other stocks…' : 'Pick a stock…') + '</option>' + syms.map(s => '<option value="' + E(s) + '"' + (s === c.sym && !traded.includes(s) ? ' selected' : '') + '>' + E(s) + (considered.includes(s) ? ' (looked at)' : '') + '</option>').join('') + '</select></div>';
    const mine = trades.filter(t => t.symbol === c.sym);
    h += '<p class="small" id="at-chart-info" aria-live="polite">' + E(c.sym || '') + ' · ' + E(ctx.niceDate(c.day)) + ' · hover the chart for prices</p>' + (c.sym && dayBars[c.sym] ? priceSvg(ctx, dayBars[c.sym], mine) : '') +
      '<p class="small muted at-legend"><span class="at-act buy">▲ BUY</span> <span class="at-act sell">▼ SELL</span> · purple line: VWAP (the day\'s average price weighted by volume) · shaded band: the 09:15-09:45 range · red dashes: the stop · bars at the bottom: volume</p>';
    h += mine.length ? mine.map(t => actionsFor(ctx, t)).join('') : '<p class="small muted">' + (traded.length ? 'No trade in ' + E(c.sym) + ' that day. Pick a traded stock above.' : 'No trades that day' + (row && row.decision && row.decision.market && !row.decision.market.side ? ': not a trend day, so the rider sat out.' : '.')) + '</p>';
    return h + '</div>';
  }
  function wireChart(ctx, el) {
    const c = st.chart || (st.chart = {}), soft = () => ctx.softRender();
    el.querySelectorAll('[data-at-chart-view]').forEach(b => b.onclick = () => { c.view = b.dataset.atChartView; soft(); });
    el.querySelectorAll('[data-at-chart-day]').forEach(b => b.onclick = () => { c.day = b.dataset.atChartDay; c.autoSym = true; c.sym = null; soft(); });
    el.querySelectorAll('[data-at-chart-sym]').forEach(b => b.onclick = () => { c.sym = b.dataset.atChartSym; c.autoSym = false; c.view = 'price'; soft(); if (b.tagName === 'TR') { const card = el.querySelector('#at-chart'); if (card && card.scrollIntoView) card.scrollIntoView({ behavior: 'smooth', block: 'start' }); } });
    const pick = el.querySelector('#at-chart-pick'); if (pick) pick.onchange = () => { if (pick.value) { c.sym = pick.value; c.autoSym = false; soft(); } };
    const svg = el.querySelector('#at-chart-svg'), info = el.querySelector('#at-chart-info'), xh = el.querySelector('#at-xhair');
    if (svg && info && st.chartBars) {
      const cb = st.chartBars, base = info.textContent;
      const show = ev => { const r = svg.getBoundingClientRect(), pt = ev.touches ? ev.touches[0] : ev, vx = (pt.clientX - r.left) / r.width * 900, i = Math.floor((vx - cb.L) / cb.cw);
        if (i < 0 || i >= cb.n) { info.textContent = base; if (xh) xh.setAttribute('opacity', '0'); return; }
        const q = cb.bars[i]; info.textContent = c.sym + ' ' + q.t + ' · open ' + q.o.toFixed(2) + ' · high ' + q.h.toFixed(2) + ' · low ' + q.l.toFixed(2) + ' · close ' + q.c.toFixed(2) + ' · VWAP ' + q.vwap.toFixed(2) + ' · volume ' + q.v.toLocaleString('en-IN');
        if (xh) { const xx = cb.L + i * cb.cw + cb.cw / 2; xh.setAttribute('x1', xx); xh.setAttribute('x2', xx); xh.setAttribute('opacity', '0.35'); } };
      svg.addEventListener('mousemove', show); svg.addEventListener('touchstart', show, { passive: true }); svg.addEventListener('touchmove', show, { passive: true });
      svg.addEventListener('mouseleave', () => { info.textContent = base; if (xh) xh.setAttribute('opacity', '0'); });
    }
  }
  /* ---------------- why today was (not) a trade day, and what happened to each stock ---------------- */
  function decisionCard(ctx, row) {
    const E = ctx.E; if (!row) return '';
    const d = row.decision, m = (d && d.market) || row.market, byS = dayBars(row.day);
    let h = '<div class="card" id="at-decision"><h3>Why ' + E(ctx.niceDate(row.day)) + (m && m.side ? ' was a trade day' : ' was not a trade day') + '</h3>';
    if (!m) h += '<p class="small muted">' + (row.complete === false ? 'The rider decides at 10:20 on the 10:15 bar; nothing to judge yet.' : 'No decision was recorded for this session (no 10:15 bar, or booked before explanations were kept).') + '</p>';
    else {
      const okMove = Math.abs(m.move) > (m.minMove != null ? m.minMove : 0.3), thrB = m.minBreadth != null ? m.minBreadth : 65, okBr = m.move >= 0 ? m.breadth >= thrB : m.breadth <= 100 - thrB;
      h += '<div class="table-wrap"><table class="tbl" id="at-conditions"><thead><tr><th>Condition at 10:20</th><th class="num">Needed</th><th class="num">Actual</th><th>Result</th></tr></thead><tbody>' +
        '<tr><td>Average move of the ' + m.stocks + ' stocks since 09:15</td><td class="num">beyond ±' + (m.minMove != null ? m.minMove : 0.3) + '%</td><td class="num">' + (m.move >= 0 ? '+' : '') + m.move + '%</td><td>' + (okMove ? '✓ passed' : '✗ failed') + '</td></tr>' +
        '<tr><td>Stocks on the trend side of VWAP</td><td class="num">' + thrB + '% or more</td><td class="num">' + (m.move >= 0 ? m.breadth : 100 - m.breadth) + '%</td><td>' + (okBr ? '✓ passed' : '✗ failed') + '</td></tr>' +
        '</tbody></table></div>' +
        '<p class="small">' + (m.side ? '<b>Eligible: trend day ' + (m.side === 'BUY' ? 'up' : 'down') + '.</b>' : '<b>Not eligible:</b> ' + E((m.failed || []).join('; ') || 'a condition failed')) + '</p>';
      if (d && d.considered && d.considered.length) h += '<h4>Stocks the rider looked at</h4><div class="table-wrap"><table class="tbl" id="at-considered"><thead><tr><th>Stock</th><th class="num">Move at 10:15</th><th><abbr title="Average price today, weighted by volume">VWAP</abbr></th><th>Decision</th></tr></thead><tbody>' +
        d.considered.map(c => '<tr><td><b>' + E(c.symbol) + '</b></td><td class="num">' + (c.move >= 0 ? '+' : '') + c.move + '%</td><td><small>' + (c.above ? 'above' : 'below') + '</small></td><td>' + (c.taken ? (d.market && d.market.side === 'SELL' ? '<span class="at-act sell">SOLD FIRST ↓</span>' : '<span class="at-act buy">BOUGHT ↑</span>') : '<small>' + E(c.reason || 'not taken') + '</small>') + '</td></tr>').join('') + '</tbody></table></div>' +
        (d.market && d.market.side === 'SELL' ? '<p class="small"><b>Falling day: the rider does not buy these stocks, it short-sells them.</b> It sells first at the entry price and buys back by 15:10, so it makes money if they keep falling and loses if they bounce back above the stop.</p>' : '');
    }
    if (byS && m) h += '<p class="small muted">The Chart card above shows this day\'s market line (Market) and every buy and sell on the candles (Price &amp; trades).</p>';
    if (!byS && m) h += '<p class="small muted">Charts need this session\'s bars, which are kept for the last 5 sessions only.</p>';
    return h + '</div>';
  }
  /* ---------------- strategy status and scorecard ---------------- */
  function inr(x) { return '₹' + Number(x).toLocaleString('en-IN'); }
  const STATUS = ['Experimental', 'Under validation', 'Forward paper-tested', 'Validated for its universe'];
  function statusCard(ctx, acc, all) {
    const E = ctx.E, X = A.RESEARCH, cur = 1;   // under validation: the history was used to build it; forward paper data is still thin
    const done = (all || []).filter(t => t.entry != null && t.exit != null && t.net != null && t.qty);
    const fwdNet = done.reduce((a, t) => a + t.net, 0), fwdPct = done.length ? done.reduce((a, t) => a + t.net / (t.entry * t.qty) * 100, 0) / done.length : null;
    const days = acc ? acc.days : [], sc = days.length ? A.scorecard(days.map(d => ({ start: d.startCash, end: d.endCash, pnl: d.endCash - d.startCash, n: d.trades.length })), all, acc.startCash) : null;
    return '<div class="card" id="at-status-card"><h3>Strategy scorecard <small class="muted">(research figures, Dec 2026)</small></h3>' +
      '<p class="small at-steps">' + STATUS.map((x, i) => i === cur ? '<b aria-current="step">' + x + '</b>' : '<span class="muted">' + x + '</span>').join(' › ') + '</p>' +
      '<p class="small"><b>Status: ' + STATUS[cur] + '.</b> ' + E(X.status) + '</p>' +
      '<div class="table-wrap"><table class="tbl" id="at-scorecard"><thead><tr><th></th><th class="num">Trades</th><th class="num">Won</th><th class="num"><abbr title="Average gain per trade after charges, as a share of the money in the trade">Avg per trade</abbr></th><th class="num">Net after charges</th><th class="num"><abbr title="Rupees won for every rupee lost">₹ won per ₹1 lost</abbr></th><th class="num"><abbr title="Biggest fall from a previous high">Biggest dip</abbr></th></tr></thead><tbody>' +
      '<tr><td>History, NIFTY 50, ₹50,000 (used to build it)</td><td class="num">44</td><td class="num">64%</td><td class="num" title="95% range +0.04% to +0.69% by trade; by day the range includes a loss">+0.37%</td><td class="num">+₹2,490 <small>(+5.0%)</small></td><td class="num">2.26</td><td class="num">1.3%</td></tr>' +
      '<tr><td><small>NIFTY 50 by thirds: Sep-Oct, Nov, Dec</small></td><td class="num">23 / 13 / 8</td><td></td><td></td><td class="num">₹1,494 / ₹1,346 / -₹350</td><td></td><td></td></tr>' +
      '<tr><td><small>NIFTY 50 long vs short</small></td><td class="num">24 / 20</td><td class="num">67% / 60%</td><td></td><td class="num">₹1,696 / ₹794</td><td></td><td></td></tr>' +
      '<tr><td>Same history, NIFTY Next 50, ₹50,000</td><td class="num">31</td><td class="num">65%</td><td class="num" title="95% range -0.24% to +0.70%">+0.23%</td><td class="num">+₹1,005 <small>(+2.0%)</small></td><td class="num">1.48</td><td class="num">1.9%</td></tr>' +
      '<tr><td><small>NIFTY Next 50 long vs short</small></td><td class="num">15 / 16</td><td class="num">73% / 56%</td><td></td><td class="num">₹948 / ₹57</td><td></td><td></td></tr>' +
      '<tr><td>Two years, hourly bars, NIFTY 50 (rule fixed in advance)</td><td class="num">462</td><td class="num">52%</td><td class="num">+0.08% <small>(halves +0.04% / +0.12%)</small></td><td class="num">+12.5%</td><td></td><td class="num">9.0%</td></tr>' +
      '<tr><td>Two years, hourly bars, NIFTY Next 50</td><td class="num">459</td><td class="num">47%</td><td class="num">-0.06%</td><td class="num">-9.8%</td><td></td><td class="num">19.3%</td></tr>' +
      '<tr><td>This paper account (forward)</td><td class="num">' + (sc ? sc.n : 0) + '</td><td class="num">' + (sc && sc.winRate != null ? sc.winRate + '%' : '-') + '</td><td class="num">' + (fwdPct != null ? (fwdPct >= 0 ? '+' : '') + fwdPct.toFixed(2) + '%' : '-') + '</td><td class="num">' + (sc && sc.n ? sign(ctx, fwdNet) : '-') + '</td><td class="num">' + (sc && sc.pf != null ? (sc.pf === Infinity ? 'no loss yet' : sc.pf) : '-') + '</td><td class="num">' + (sc ? sc.maxDDPct + '%' : '-') + '</td></tr>' +
      '</tbody></table></div><p class="small">' + E(X.twoYear) + '</p><p class="small">' + E(X.ml) + '</p><p class="small muted">' + E(X.promote) + ' A positive history does not promise future profits.</p></div>';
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
    const E = ctx.E, R = st.radar || {}, rows = (R.rows || []).slice(0, 25), setups = (R.rows || []).filter(r => r.setup).length;
    const verdict = r => r.setup ? '<span class="pill live">ROCKET SETUP</span>' : r.state === 'waiting' ? '<span class="pill">waits for 10:15</span>' : r.neg && !r.pos ? '<span class="pill">bad news</span>' : '<small class="muted">news only</small>';
    const pc = x => x == null ? '-' : (x >= 0 ? '+' : '') + x.toFixed(2) + '%';
    return '<div class="card" id="at-radar"><h3>Rocket radar: news across the whole market</h3>' +
      '<p class="small muted">Every NIFTY 500 stock with an NSE announcement since the last close, checked on the 10:15 bar: above its 30-minute high, above VWAP, on at least 2x its usual volume. In the research that setup rose more than 3% by 15:10 in 13.2% of cases (53 cases), against 2.7% for any stock. As a trade it lost money in the second half of the test, so the account does not buy these: this is a watchlist with reasons, not a buy signal.</p>' +
      (R.error ? '<div class="empty err-box">' + E(R.error) + '</div>' : '') +
      (R.rows ? (rows.length ? (setups ? '<p class="small"><b>' + setups + ' rocket setup' + (setups > 1 ? 's' : '') + ' today.</b></p><div' : '<details class="more" id="at-radar-list"' + (st.radarListOpen ? ' open' : '') + '><summary>No rocket setup ' + (R.rows.some(r => r.state === 'waiting') ? 'yet (news waits for the 10:15 bar)' : 'today') + ': show the ' + R.rows.length + ' stocks with news</summary><div') + ' class="table-wrap"><table class="tbl" id="at-radar-table"><thead><tr><th>Stock</th><th>News since the last close</th><th class="num">Move now</th><th class="num">Volume vs usual</th><th>At 10:15</th><th>Verdict</th></tr></thead><tbody>' +
        rows.map(r => '<tr><td><b>' + E(r.symbol) + '</b></td><td><small>' + r.news.map(n => '<b>' + E(n.category) + '</b> ' + E(String(n.subject || '').slice(0, 90))).join('<br>') + '</small></td><td class="num">' + pc(r.move) + '</td><td class="num">' + (r.rvol == null ? '-' : r.rvol.toFixed(1) + 'x') + '</td><td><small>' + (r.move1015 == null ? '-' : (r.breakout ? 'breakout' : 'no breakout') + ', ' + (r.aboveVwap ? 'above' : 'below') + ' VWAP') + '</small></td><td>' + verdict(r) + '</td></tr>').join('') + '</tbody></table></div>' + (setups ? '' : '</details>')
        : '<div class="empty">No NIFTY 500 stock has results, orders, deals, buybacks, dividends or bad news since the last close.</div>') +
        '<p class="small muted">' + R.stocks + ' stocks with news out of ' + R.universe + ' scanned, from ' + R.announcements + ' announcements · bars of ' + E(ctx.niceDate(R.day)) + ' · ' + E(R.source) + '</p>' : '') +
      '<div class="row"><button id="at-radar-run"' + (R.loading ? ' disabled' : '') + '>' + (R.loading ? 'Scanning… ' + E(R.progress || '') : R.rows ? 'Scan again' : 'Scan the market') + '</button></div></div>';
  }
  function researchCard(ctx) {
    const E = ctx.E, X = A.RESEARCH, sg = x => (x > 0 ? '+' : '') + x;
    return '<div class="card" id="at-research"><details class="fold" id="at-research-fold"' + (st.researchOpen ? ' open' : '') + '><summary><b>How the one algo was chosen</b> <span class="muted">(every rule tested, both halves)</span></summary>' +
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
    const nx = $('#at-note-x'); if (nx) nx.onclick = () => { st.note = ''; ctx.softRender(); };
    wireChart(ctx, el);
    el.querySelectorAll('tr.at-row').forEach(tr => tr.onkeydown = e => { if (e.target === tr && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); tr.click(); } });
    el.querySelectorAll('[data-at-why]').forEach(b => b.onclick = e => { e.stopPropagation(); const w = st.whyOpen || (st.whyOpen = {}); w[b.dataset.atWhy] = !w[b.dataset.atWhy]; ctx.softRender(); });
    const mf = $('#at-more-fold'); if (mf) mf.ontoggle = () => { st.moreOpen = mf.open; if (mf.open && ctx.LIVE && !st.radar) runRadar(ctx); };
    const rf = $('#at-research-fold'); if (rf) rf.ontoggle = () => { st.researchOpen = rf.open; };
    const rl = $('#at-radar-list'); if (rl) rl.ontoggle = () => { st.radarListOpen = rl.open; };
    if (!acc) { el.querySelectorAll('[data-at-cfg], #at-shorts, #at-adaptive, #at-affordable, #at-startcash, #at-reset-next, #at-reset-back').forEach(i => { i.disabled = true; i.title = 'Available once the first bars load'; }); return; }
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
    $('#at-affordable').onchange = e => { acc.cfg.trend = Object.assign({}, A.DEFAULTS.trend, acc.cfg.trend, { affordable: e.target.checked }); ctx.save(); rerun(); };
    $('#at-startcash').onchange = e => { st.resetCash = Number(e.target.value); ctx.softRender(); };
    const reset = back => ctx.act(() => {
      const days = st.data ? Object.keys(A.byDay(st.data)).sort() : [];
      const T = ctx.T, today = todayIst(ctx), ms = T.marketStatus(new Date(), { extraHolidays: ctx.L.holidays });
      const next = ms.state === 'before-open' || ms.state === 'pre-open' ? today : (ms.nextOpen || '').slice(0, 10) || T.nextTradingDay(today);
      const keep = { universe: acc.cfg.universe, riskPct: acc.cfg.riskPct, maxOpen: acc.cfg.maxOpen, maxTradesDay: acc.cfg.maxTradesDay, dailyLossPct: acc.cfg.dailyLossPct, leverage: acc.cfg.leverage, shorts: acc.cfg.shorts, adaptive: acc.cfg.adaptive, algos: acc.cfg.algos, trend: acc.cfg.trend, startCash: st.resetCash || acc.startCash };
      ctx.s.autoTrader = A.newAccount(back && days.length ? days[0] : next, keep);
      st.live = null; const amt = inr(keep.startCash);
      st.note = back ? 'Reset: ' + amt + ' from ' + ctx.niceDate(days[0]) + ', caught up to now.' : 'Reset: ' + amt + ' and no positions. Trading starts ' + ctx.niceDate(next) + ' at 09:15 while this page is open.';
      if (st.data) run(ctx);
      ctx.log('autotrade.reset', back ? 'back' : 'next');
    }, 'Account reset');
    $('#at-reset-next').onclick = () => reset(false);
    $('#at-reset-back').onclick = () => reset(true);
    const bt = $('#at-bt-run'); if (bt) bt.onclick = () => runBacktest(ctx);
    const rr = $('#at-radar-run'); if (rr) rr.onclick = () => runRadar(ctx);
    // the radar scans the first time "Under the hood" is opened (ontoggle above), not on every visit
  }

  window.MLViews = window.MLViews || {};
  window.MLViews.autotrade = render;
  window.MLAuto = { state: st, run, load };
})();
