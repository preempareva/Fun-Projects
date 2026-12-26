/*
 * MarketLens auto trader: a SIMULATED day-trading account that runs by itself.
 * Algos read 5-minute bars (Yahoo's, about 15 minutes late, treated as live), pick trades, size them inside the risk
 * rules and play them bar by bar through the live simulator (livesim.js): entries fill at the next bar's open,
 * stops and targets fill inside the bar, everything is flat by the flat-by time, and every trade pays intraday charges.
 * No real money and no broker: nothing here can place an order.
 *
 * Deterministic and causal: a decision at a bar uses only that bar and the bars before it, so re-running a day gives
 * the same trades, and a reload in the middle of the session catches up to the same state.
 * Loaded by the page (window.AutoTrader) and by the unit tests (require).
 */
(function (root, factory) {
  const S = root && root.LiveSim ? root.LiveSim : (typeof require === 'function' ? require('./livesim.js') : null);
  const m = factory(S);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.AutoTrader = m;
})(typeof self !== 'undefined' ? self : this, function (S) {
  'use strict';
  const OPEN = 555, STEP = 5;                     // 09:15 IST in minutes, 5-minute bars
  const r2 = x => Math.round((x + (x >= 0 ? 1e-9 : -1e-9)) * 100) / 100;
  const hm = s => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? +m[1] * 60 + +m[2] : null; };
  const mm = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');

  const ALGOS = {
    trend: { name: 'Trend-day rider', short: 'Trend', about: 'Trades only on days the whole market is moving one way. At 10:20 (when the 10:15 bar closes), if the stocks watched are up on average more than 0.3% since the open and at least 65% of them are above VWAP, it buys up to 3 of the strongest that have broken their 30-minute high and stay above VWAP (mirror for a falling market). Stop at the 30-minute low, no target: it rides to the flat-by time. On other days it does nothing.' },
  };
  const VERSION = 4;                              // 2: trend-day rider on, older algos off; 3: the older algos removed; 4: ₹50,000 account, adaptive risk off
  const DEFAULTS = {
    startCash: 50000, riskPct: 1, maxOpen: 3, maxTradesDay: 6, dailyLossPct: 3, leverage: 1, flatBy: '15:10', noEntryAfter: '14:45',
    firstEntry: '09:30', slipTicks: 1, shorts: true, adaptive: false, splitCash: true, algos: { trend: true },
    trend: { slot: 12, minMove: 0.3, minBreadth: 65, picks: 3, maxRiskPct: 2.5, rank: 'movers', affordable: false },
    costs: 'dhan',                                 // a livesim cost schedule name or object (see LiveSim.SCHEDULES)
  };

  /* ---------------- indicators, each value uses only bars up to its index ---------------- */
  function prepare(bars) {
    const b = (bars || []).filter(x => x && x.c != null && isFinite(x.c) && x.h != null && x.l != null).slice().sort((a, z) => a.t - z.t);
    const n = b.length, ema9 = [], ema21 = [], vwap = [], atr = [], volAvg = [], slot = [];
    let pv = 0, vv = 0, tpSum = 0, e9 = null, e21 = null, trs = [];
    for (let i = 0; i < n; i++) {
      const x = b[i], z = S.ist(x.t);
      slot[i] = Math.floor((z.min - OPEN) / STEP);
      e9 = e9 == null ? x.c : e9 + (x.c - e9) * 2 / 10; e21 = e21 == null ? x.c : e21 + (x.c - e21) * 2 / 22;
      ema9[i] = e9; ema21[i] = e21;
      const tp = (x.h + x.l + x.c) / 3; pv += tp * (x.v || 0); vv += x.v || 0; tpSum += tp;
      vwap[i] = vv > 0 ? pv / vv : tpSum / (i + 1);              // Yahoo often books 0 volume on the first bar
      const tr = i ? Math.max(x.h - x.l, Math.abs(x.h - b[i - 1].c), Math.abs(x.l - b[i - 1].c)) : x.h - x.l;
      trs.push(tr); const last = trs.slice(-14); atr[i] = last.reduce((a, y) => a + y, 0) / last.length;
      const prev = b.slice(Math.max(0, i - 20), i).filter(y => y.v > 0);
      volAvg[i] = prev.length ? prev.reduce((a, y) => a + y.v, 0) / prev.length : null;
    }
    const orBars = b.filter((x, i) => slot[i] >= 0 && slot[i] < 3);
    const or = orBars.length ? { high: Math.max(...orBars.map(x => x.h)), low: Math.min(...orBars.map(x => x.l)) } : null;
    if (or) or.mid = (or.high + or.low) / 2;
    const r30 = b.filter((x, i) => slot[i] >= 0 && slot[i] < 6);
    const or30 = r30.length === 6 ? { high: Math.max(...r30.map(x => x.h)), low: Math.min(...r30.map(x => x.l)) } : null;
    return { bars: b, slot, ema9, ema21, vwap, atr, volAvg, or, or30, fired: {} };
  }

  /* ---------------- the algos: signals on a CLOSED bar ---------------- */
  function okRisk(entry, stop, minPct = 0.15, maxPct = 2.5) { const p = Math.abs(entry - stop) / entry * 100; return p >= minPct && p <= maxPct; }
  // The per-bar algos (opening-range breakout, VWAP pullback, momentum burst) were removed in VERSION 3: on 60 days of
  // real 5-minute bars they lost about 18% after charges. Kept as a no-op so callers stay simple.
  function signals() { return []; }

  /**
   * Trend-day rider, decided across all the stocks at once on the bar of slot cfg.trend.slot (10:15): the market's move
   * since the open (equal weight) and breadth (share above VWAP) qualify the day, then the strongest breakouts are picked.
   * Returns { market: { move, breadth, side } | null, picks: [signal + symbol + P] }.
   */
  function trendSignals(PS, s, cfg, budget) {   // budget: cash available for one trade (for trend.affordable)
    const T = Object.assign({}, DEFAULTS.trend, cfg.trend || {});
    if (!cfg.algos.trend || s !== T.slot) return { market: null, picks: [] };
    const rows = [];
    Object.entries(PS).forEach(([sym, p]) => {
      const i = p.slot.indexOf(s); if (i < 0 || p.slot[0] !== 0) return;
      const x = p.bars[i]; rows.push({ sym, p, i, x, ret: x.c / p.bars[0].o - 1, above: x.c > p.vwap[i] });
    });
    if (rows.length < 10) return { market: null, picks: [] };
    const move = rows.reduce((a, r) => a + r.ret, 0) / rows.length * 100, breadth = rows.filter(r => r.above).length / rows.length * 100;
    const side = move > T.minMove && breadth >= T.minBreadth ? 'BUY' : (move < -T.minMove && breadth <= 100 - T.minBreadth && cfg.shorts ? 'SELL' : null);
    const failed = [];
    if (move > 0 ? move <= T.minMove : move >= -T.minMove) failed.push('average move ' + (move >= 0 ? '+' : '') + move.toFixed(2) + '% is inside ±' + T.minMove + '%');
    if (move > 0 ? breadth < T.minBreadth : breadth > 100 - T.minBreadth) failed.push((move > 0 ? 'only ' + Math.round(breadth) + '% above VWAP, needs ' + T.minBreadth + '%' : Math.round(100 - breadth) + '% below VWAP, needs ' + T.minBreadth + '%'));
    if (!failed.length && move < 0 && !cfg.shorts) failed.push('a falling market, and shorts are off');
    const market = { move: r2(move), breadth: Math.round(breadth), side, stocks: rows.length, minMove: T.minMove, minBreadth: T.minBreadth, failed };
    if (!side) return { market, picks: [], considered: [] };
    const long = side === 'BUY';
    // why a stock cannot be taken (null = it qualifies)
    const why = r => { const o = r.p.or30; if (!o) return 'no complete 09:15-09:45 range';
      if (long ? !(r.x.c > o.high) : !(r.x.c < o.low)) return long ? 'not above its 30-minute high ' + o.high.toFixed(2) : 'not below its 30-minute low ' + o.low.toFixed(2);
      if (long ? !r.above : r.above) return long ? 'below VWAP' : 'above VWAP'; return null; };
    const sorted = rows.slice().sort((a, z) => long ? z.ret - a.ret : a.ret - z.ret);
    // rank 'movers' (default, as researched): the top picks by move, then only those breaking out; 'breakouts': the top picks among the breakouts
    // affordable: stocks whose one share costs more than the cash for one trade are left out before ranking, so the next ones get a turn
    const cant = r => T.affordable && budget > 0 && r.x.c * 1.002 > budget;
    const pool = sorted.filter(r => !cant(r));
    const ranked = T.rank === 'breakouts' ? pool.filter(r => !why(r)).slice(0, T.picks) : pool.slice(0, T.picks);
    const lastIdx = ranked.length ? sorted.indexOf(ranked[ranked.length - 1]) : sorted.length, top = sorted.slice(0, Math.max(8, T.picks * 2));
    const shown = sorted.filter(r => top.includes(r) || ranked.includes(r));
    const considered = shown.map(r => ({ symbol: r.sym, move: r2(r.ret * 100), above: r.above, price: r.x.c,
      reason: ranked.includes(r) ? why(r) : cant(r) && sorted.indexOf(r) <= lastIdx ? 'one share costs ' + r.x.c.toFixed(2) + ', more than the ' + Math.round(budget) + ' for one trade' : (why(r) || (long ? 'breaking out' : 'breaking down') + ', but not in the top ' + T.picks + ' by move') }));
    const reject = (sym, text) => { const c = considered.find(x => x.symbol === sym); if (c) c.reason = text; };
    const picks = [];
    ranked.forEach(r => {
      const o = r.p.or30; if (!o || why(r)) return;
      const tick = S.tickSize(r.x.c);
      let stop = long ? o.low : o.high;
      const cap = r.x.c * T.maxRiskPct / 100;
      const capped = Math.abs(r.x.c - stop) > cap;
      if (capped) stop = long ? r.x.c - cap : r.x.c + cap;   // a very wide range: the stop is held at maxRiskPct
      stop = S.onGrid(stop, tick, capped ? (long ? 'up' : 'down') : (long ? 'down' : 'up'));
      if (!okRisk(r.x.c, stop, 0.15, T.maxRiskPct + 0.01)) { const pct = Math.abs(r.x.c - stop) / r.x.c * 100; reject(r.sym, pct < 0.15 ? 'stop too close to the price (under 0.15%)' : 'stop too far from the price (over ' + T.maxRiskPct + '%)'); return; }
      picks.push({ symbol: r.sym, P: r.p, algo: 'trend', side, ref: r.x.c, stop, target: null, score: 10 + Math.abs(r.ret) * 100,
        why: (long ? 'trend day up: ' : 'trend day down: ') + 'stocks ' + (move >= 0 ? '+' : '') + move.toFixed(2) + '% on average with ' + Math.round(breadth) + '% above VWAP; ' + r.sym + ' ' + (r.ret >= 0 ? '+' : '') + (r.ret * 100).toFixed(2) + '% since the open, ' + (long ? 'above its 30-minute high ' + o.high.toFixed(2) : 'below its 30-minute low ' + o.low.toFixed(2)) + '. No target: rides to the flat-by time' });
    });
    return { market, picks, considered };
  }

  /* ---------------- results ---------------- */
  function stats(trades) {
    const t = (trades || []).filter(x => x.entry != null);
    const wins = t.filter(x => x.net > 0), losses = t.filter(x => x.net <= 0);
    const gw = wins.reduce((a, x) => a + x.net, 0), gl = -losses.reduce((a, x) => a + x.net, 0);
    const rs = t.filter(x => x.rMultiple != null).map(x => x.rMultiple);
    return { n: t.length, wins: wins.length, winRate: t.length ? r2(wins.length / t.length * 100) : null, net: r2(t.reduce((a, x) => a + x.net, 0)), charges: r2(t.reduce((a, x) => a + (x.charges || 0), 0)),
      pf: gl > 0 ? r2(gw / gl) : (gw > 0 ? Infinity : null), avgR: rs.length ? r2(rs.reduce((a, x) => a + x, 0) / rs.length) : null,
      best: t.length ? Math.max(...t.map(x => x.net)) : null, worst: t.length ? Math.min(...t.map(x => x.net)) : null };
  }
  /** Adaptive risk: an algo that has lost money over its last 20 trades (from EARLIER days) gets half the risk, a clear winner 1.5x. */
  function riskMult(algo, prior, cfg) {
    if (!cfg.adaptive) return 1;
    const st = stats((prior || []).filter(x => x.algo === algo).slice(-20));
    if (st.n < 8) return 1;
    if (st.pf != null && st.pf < 0.8) return 0.5;
    if (st.pf != null && st.pf > 1.3) return 1.5;
    return 1;
  }

  /**
   * runDay({ day, barsBySym: { SYM: [5-minute bars of that IST day] }, startCash, cfg, prior (trades of earlier days), partial })
   * -> { day, startCash, endCash, equity, trades, open, log, curve, complete, lastSlot }
   * partial: the session is still going, so the newest bar may still be forming and is left out.
   */
  function runDay(o) {
    const cfg = Object.assign({}, DEFAULTS, o.cfg || {}, { algos: Object.assign({}, DEFAULTS.algos, (o.cfg || {}).algos) });
    const day = o.day, startCash = o.startCash, log = [], curve = [];
    const P = {};
    Object.entries(o.barsBySym || {}).forEach(([sym, bars]) => { const p = prepare((bars || []).filter(b => S.ist(b.t).d === day)); if (p.bars.length) P[sym] = p; });
    let maxSlot = -1; Object.values(P).forEach(p => p.slot.forEach(s => { if (s > maxSlot) maxSlot = s; }));
    const lastSlot = o.partial ? maxSlot - 1 : maxSlot;             // a forming bar never counts
    const slotAt = s => Date.parse(day + 'T00:00:00+05:30') / 1000 + (OPEN + s * STEP) * 60;
    const say = (s, text, kind) => log.push({ time: mm(OPEN + s * STEP + STEP), text, kind: kind || 'info' });
    const mult = {}; Object.keys(ALGOS).forEach(a => { mult[a] = riskMult(a, o.prior, cfg); });
    Object.entries(mult).forEach(([a, m]) => { if (m !== 1) log.push({ time: '09:15', text: ALGOS[a].short + ' risk x' + m + ' (adaptive: ' + (m < 1 ? 'losing' : 'winning') + ' over its recent trades)', kind: 'info' }); });
    let cash = startCash, dayLossHit = false, entriesToday = 0, market = null, decision = null;
    const trades = [];                                               // { tr, algo, why }
    const openOnes = () => trades.filter(x => x.tr.state === 'open' || x.tr.state === 'waiting');
    const realised = () => trades.filter(x => x.tr.state === 'closed' && !x.booked);
    const firstM = hm(cfg.firstEntry), lastM = hm(cfg.noEntryAfter);
    for (let s = 0; s <= lastSlot; s++) {
      const t0 = slotAt(s);
      // 1) the bar plays out: pending entries fill at its open, stops and targets inside it
      trades.forEach(x => S.step(x.tr, { t: t0 }));
      Object.entries(P).forEach(([sym, p]) => {
        const i = p.slot.indexOf(s); if (i < 0) return;
        const ticks = S.ticksFromBars([p.bars[i]], STEP);
        trades.filter(x => x.tr.plan.symbol === sym).forEach(x => ticks.forEach(tk => S.step(x.tr, tk)));
      });
      realised().forEach(x => {
        const r = S.result(x.tr); x.booked = true; cash = r2(cash + r.net);
        say(s, (r.net >= 0 ? 'WIN ' : 'LOSS ') + x.tr.plan.symbol + ' ' + ALGOS[x.algo].short + ' ' + (x.tr.plan.side === 'BUY' ? 'long' : 'short') + ': ' + x.tr.exit.type + ' at ' + x.tr.exit.price.toFixed(2) + ', net ' + (r.net >= 0 ? '+' : '') + r.net.toFixed(2) + ' after ' + r.charges.toFixed(2) + ' charges', r.net >= 0 ? 'win' : 'loss');
      });
      trades.filter(x => x.tr.state === 'expired' && !x.booked).forEach(x => { x.booked = true; say(s, x.tr.plan.symbol + ': entry never filled (no next bar before the cut-off)', 'skip'); });
      if (!dayLossHit && cash - startCash <= -startCash * cfg.dailyLossPct / 100) { dayLossHit = true; say(s, 'Daily loss limit hit (' + cfg.dailyLossPct + '% of the day\'s start): no new trades today.', 'stop'); }
      // 2) the bar has closed: look for new trades
      const closeM = OPEN + s * STEP + STEP;
      if (!dayLossHit && closeM >= firstM && closeM <= lastM) {
        const cands = [];
        Object.entries(P).forEach(([sym, p]) => { const i = p.slot.indexOf(s); if (i >= 0) signals(p, i, cfg).forEach(sg => cands.push(Object.assign({ symbol: sym, P: p }, sg))); });
        const inUse = openOnes().reduce((a, x) => a + x.tr.plan.qty * (x.tr.fill ? x.tr.fill.price : x.ref), 0);
        const td = trendSignals(P, s, cfg, cfg.splitCash ? cash * cfg.leverage / cfg.maxOpen : Math.max(0, cash * cfg.leverage - inUse));
        if (td.market) { market = td.market; decision = { market: td.market, considered: td.considered || [] }; say(s, td.market.side ? 'Trend day ' + (td.market.side === 'BUY' ? 'UP' : 'DOWN') + ': stocks ' + (td.market.move >= 0 ? '+' : '') + td.market.move + '% on average since the open, ' + td.market.breadth + '% above VWAP. ' + (td.picks.length ? 'Taking the strongest breakouts.' : 'No stock among the strongest has broken its 30-minute range.') : 'Not a trend day (stocks ' + (td.market.move >= 0 ? '+' : '') + td.market.move + '% on average, ' + td.market.breadth + '% above VWAP): the trend rider sits out today.', 'info'); }
        td.picks.forEach(c => cands.push(c));
        cands.sort((a, b) => b.score - a.score || (a.symbol < b.symbol ? -1 : 1));
        for (const c of cands) {
          c.P.fired[c.algo + c.side] = true;                         // one try per algo, side and stock a day
          const label = c.symbol + ' ' + ALGOS[c.algo].short + ' ' + (c.side === 'BUY' ? 'long' : 'short');
          if (openOnes().length >= cfg.maxOpen) { say(s, label + ' skipped: already ' + cfg.maxOpen + ' trades open', 'skip'); continue; }
          if (entriesToday >= cfg.maxTradesDay) { say(s, label + ' skipped: ' + cfg.maxTradesDay + ' trades already today', 'skip'); continue; }
          if (openOnes().some(x => x.tr.plan.symbol === c.symbol)) { say(s, label + ' skipped: already in ' + c.symbol, 'skip'); continue; }
          if (trades.some(x => x.tr.plan.symbol === c.symbol && x.booked && x.tr.state === 'closed' && S.result(x.tr).net < 0)) { say(s, label + ' skipped: ' + c.symbol + ' already lost once today', 'skip'); continue; }
          const inUse = openOnes().reduce((a, x) => a + x.tr.plan.qty * (x.tr.fill ? x.tr.fill.price : x.ref), 0);
          const power = Math.max(0, cash * cfg.leverage - inUse);
          const riskInr = startCash * cfg.riskPct / 100 * mult[c.algo];
          const perShare = Math.abs(c.ref - c.stop);
          const share = cfg.splitCash ? Math.min(power, cash * cfg.leverage / cfg.maxOpen) : power;   // leave room for the other slots
          const byRisk = Math.floor(riskInr / perShare), byCash = Math.floor(share / (c.ref * 1.002));
          const qty = Math.min(byRisk, byCash);
          if (qty < 1) { say(s, label + ' skipped: ' + (byCash < 1 ? 'one share costs ' + c.ref.toFixed(2) + ', more than the ' + share.toFixed(0) + ' free for one trade' : 'the stop is ' + perShare.toFixed(2) + ' a share, more than the ' + riskInr.toFixed(0) + ' risk allowed per trade'), 'skip'); continue; }
          const tr = S.createTrade({ id: day + '-' + c.symbol + '-' + c.algo + '-' + s, symbol: c.symbol, side: c.side, qty, entry: { type: 'market' }, stop: c.stop, target: c.target,
            flatBy: cfg.flatBy, squareOff: '15:20', noEntryAfter: mm(Math.min(hm(cfg.flatBy), lastM + 15)), slipTicks: cfg.slipTicks, schedule: cfg.costs, note: c.why });
          trades.push({ tr, algo: c.algo, why: c.why, ref: c.ref, signalAt: mm(closeM) });
          entriesToday++;
          say(s, 'SIGNAL ' + label + ' x' + qty + ': ' + c.why + '. Stop ' + c.stop.toFixed(2) + (c.target != null ? ', target ' + c.target.toFixed(2) : ', no target') + ', buying' + (c.side === 'SELL' ? ' (selling short)' : '') + ' at the next bar\'s open', 'signal');
        }
      }
      // 3) equity after this bar
      const mtm = openOnes().filter(x => x.tr.fill).reduce((a, x) => a + S.result(x.tr).net, 0);
      curve.push({ t: t0 + STEP * 60, equity: r2(cash + mtm) });
    }
    const complete = !o.partial && lastSlot >= 0;
    if (complete) openOnes().forEach(x => {                         // the data ended before the flat-by time: close at the last price
      if (x.tr.state === 'open') { S.closeNow(x.tr); const r = S.result(x.tr); cash = r2(cash + r.net); x.booked = true; log.push({ time: 'close', text: x.tr.plan.symbol + ' closed at the last price (no later bar)', kind: r.net >= 0 ? 'win' : 'loss' }); }
      else S.cancel(x.tr);
    });
    if (decision) decision.considered.forEach(c => {               // fill in what happened to each stock the rider looked at
      if (c.reason) return;
      if (trades.some(x => x.algo === 'trend' && x.tr.plan.symbol === c.symbol)) { c.taken = true; return; }
      const l = log.find(x => x.kind === 'skip' && x.text.indexOf(c.symbol + ' Trend') === 0);
      c.reason = l ? l.text.replace(/^.*? skipped: /, 'risk rules: ') : 'not taken';
    });
    const rows = trades.map(x => Object.assign(S.result(x.tr), { entryT: x.tr.fill ? x.tr.fill.t : null, exitT: x.tr.exit ? x.tr.exit.t : null, id: x.tr.plan.id, algo: x.algo, why: x.why, signalAt: x.signalAt, stop: x.tr.plan.stop, target: x.tr.plan.target, events: x.tr.events.map(e => e.time + ' ' + e.text) }));
    const mtm = openOnes().filter(x => x.tr.fill).reduce((a, x) => a + S.result(x.tr).net, 0);
    return { day, startCash, endCash: cash, equity: r2(cash + mtm), trades: rows.filter(r => r.entry != null), pending: rows.filter(r => r.entry == null && r.state === 'waiting'),
      open: rows.filter(r => r.state === 'open'), log, curve, complete, lastSlot, lastBarTime: lastSlot >= 0 ? mm(OPEN + lastSlot * STEP + STEP) : null, dayLossHit, market, decision, symbols: Object.keys(P).length };
  }

  /** Split many days of 5-minute bars into { day: { SYM: bars } }. */
  function byDay(results) {
    const out = {};
    Object.entries(results || {}).forEach(([sym, x]) => {
      if (!x || !x.ok || !x.bars) return;
      x.bars.forEach(b => { if (b.c == null) return; const d = S.ist(b.t).d; ((out[d] = out[d] || {})[sym] = out[d][sym] || []).push(b); });
    });
    return out;
  }

  /** A new account: fake money, no positions. */
  function newAccount(startDay, cfg) {
    const c = Object.assign({}, DEFAULTS, cfg || {}, { algos: Object.assign({}, DEFAULTS.algos, (cfg || {}).algos), trend: Object.assign({}, DEFAULTS.trend, (cfg || {}).trend) });
    return { v: VERSION, createdAt: new Date().toISOString(), startDay, startCash: c.startCash, cfg: c, days: [] };
  }
  const allTrades = acc => acc.days.flatMap(d => d.trades.map(t => Object.assign({ day: d.day }, t)));
  const cashOf = acc => (acc.days.length ? acc.days[acc.days.length - 1].endCash : acc.startCash);
  /**
   * advance(account, dataByDay, isComplete(day) -> bool): runs every day from the account's start that is in the data and
   * not booked yet, in order, carrying the cash forward. Finished days are booked into account.days (kept for good,
   * so the account survives Yahoo's 5-day window); a day still trading comes back as `live` (not booked).
   * Returns { booked: [days just booked], live: runDay result | null }.
   */
  function advance(acc, dataByDay, isComplete) {
    const done = new Set(acc.days.map(d => d.day)), last = acc.days.length ? acc.days[acc.days.length - 1].day : null;
    const days = Object.keys(dataByDay || {}).filter(d => d >= acc.startDay && !done.has(d) && (!last || d > last)).sort();
    const booked = []; let live = null;
    for (const day of days) {
      const complete = isComplete(day);
      const r = runDay({ day, barsBySym: dataByDay[day], startCash: cashOf(acc), cfg: acc.cfg, prior: allTrades(acc), partial: !complete });
      if (!complete) { live = r; break; }
      if (!r.symbols) continue;
      const row = { day, startCash: r.startCash, endCash: r.endCash, trades: r.trades.map(t => Object.assign({}, t, { chargeDetail: undefined })), log: r.log.filter(x => x.kind !== 'skip').concat(r.log.some(x => x.kind === 'skip') ? [{ time: 'all day', text: r.log.filter(x => x.kind === 'skip').length + ' signals skipped by the risk rules', kind: 'skip' }] : []), curve: r.curve.filter((x, i) => i % 3 === 2 || i === r.curve.length - 1), dayLossHit: r.dayLossHit, market: r.market, decision: r.decision, symbols: r.symbols };
      acc.days.push(row); booked.push(row);
    }
    return { booked, live };
  }

  /**
   * Scorecard over a run of days: return, trades, win rate, profit factor, expectancy, worst drawdown, Sharpe and Sortino
   * (daily returns, x sqrt(250)), days traded, best and worst day. daily: [{ start, end, pnl, n }].
   */
  function scorecard(daily, trades, startCash) {
    const st = stats(trades), rets = daily.map(d => d.start ? d.pnl / d.start : 0);
    const mean = rets.length ? rets.reduce((a, x) => a + x, 0) / rets.length : 0;
    const sd = rets.length > 1 ? Math.sqrt(rets.reduce((a, x) => a + (x - mean) ** 2, 0) / (rets.length - 1)) : 0;
    const down = rets.filter(x => x < 0), dsd = down.length ? Math.sqrt(down.reduce((a, x) => a + x * x, 0) / rets.length) : 0;
    let peak = startCash, cash = startCash, dd = 0;
    daily.forEach(d => { cash = d.end; peak = Math.max(peak, cash); dd = Math.max(dd, (peak - cash) / peak * 100); });
    const end = daily.length ? daily[daily.length - 1].end : startCash;
    return { days: daily.length, daysTraded: daily.filter(d => d.n > 0).length, startCash, endCash: r2(end), net: r2(end - startCash), retPct: r2((end - startCash) / startCash * 100),
      n: st.n, winRate: st.winRate, pf: st.pf, avgR: st.avgR, charges: st.charges, expectancy: st.n ? r2(st.net / st.n) : null, maxDDPct: r2(dd),
      sharpe: sd > 0 ? r2(mean / sd * Math.sqrt(250)) : null, sortino: dsd > 0 ? r2(mean / dsd * Math.sqrt(250)) : null,
      bestDay: daily.length ? Math.max(...daily.map(d => d.pnl)) : null, worstDay: daily.length ? Math.min(...daily.map(d => d.pnl)) : null };
  }
  /**
   * Backtest the settings over every day in the data, carrying the cash from day to day, exactly as the live account
   * would have traded (same engine, same fills and charges). Also scores the first and the second half separately:
   * settings that only work in one half are probably luck.
   */
  function backtest(dataByDay, cfg, startCash) {
    startCash = startCash || (cfg && cfg.startCash) || DEFAULTS.startCash;
    const days = Object.keys(dataByDay || {}).sort(), trades = [], daily = [];
    let cash = startCash, priceSkips = 0;
    for (const day of days) {
      const r = runDay({ day, barsBySym: dataByDay[day], startCash: cash, cfg, prior: trades });
      if (!r.symbols) continue;
      priceSkips += ((r.decision && r.decision.considered) || []).filter(c => !c.taken && /one share costs/.test(c.reason || '')).length;
      r.trades.forEach(t => trades.push(Object.assign({ day }, t)));
      daily.push({ day, start: cash, end: r.endCash, pnl: r2(r.endCash - cash), n: r.trades.length, market: r.market });
      cash = r.endCash;
    }
    const half = Math.floor(daily.length / 2);
    const part = rows => { const ds = new Set(rows.map(d => d.day)); return rows.length ? Object.assign(scorecard(rows, trades.filter(t => ds.has(t.day)), rows[0].start), { from: rows[0].day, to: rows[rows.length - 1].day }) : null; };
    return { score: scorecard(daily, trades, startCash), first: part(daily.slice(0, half)), second: part(daily.slice(half)), daily, trades, priceSkips,
      bySide: { BUY: stats(trades.filter(t => t.side === 'BUY')), SELL: stats(trades.filter(t => t.side === 'SELL')) },
      byAlgo: Object.fromEntries(Object.keys(ALGOS).map(a => [a, stats(trades.filter(t => t.algo === a))])) };
  }

  /* ---------------- Rocket radar: news + breakout + volume across the whole market (shows, never trades) ---------------- */
  const POS_NEWS = ['results', 'order', 'deal', 'buyback', 'dividend/bonus/split'], NEG_NEWS = ['risk', 'regulatory'];
  /**
   * barsBySym: several days of 5-minute bars per symbol (today last); newsBySym: { SYM: [{ category, subject, time }] } with
   * time an ISO string; day: today's IST date; nowSlot: the last closed 5-minute slot (12 = the 10:15 bar).
   * Returns one row per symbol with news since the previous session's close, best first.
   */
  function radar(barsBySym, newsBySym, day, nowSlot = 74) {
    const out = [];
    Object.entries(newsBySym || {}).forEach(([sym, items]) => {
      const bars = (barsBySym[sym] || []).filter(b => b && b.c != null).slice().sort((a, z) => a.t - z.t);
      const days = {}; bars.forEach(b => { const z = S.ist(b.t); const k = Math.floor((z.min - OPEN) / STEP); if (k >= 0 && k < 75) (days[z.d] ||= [])[k] = b; });
      const order = Object.keys(days).sort(), prevDay = order.filter(d => d < day).pop();
      const since = prevDay ? Date.parse(prevDay + 'T10:00:00Z') : Date.parse(day + 'T00:00:00Z') - 86400000;   // 15:30 IST = 10:00 UTC
      const dayEnd = Date.parse(day + 'T10:00:00Z'), decide = Date.parse(day + 'T04:45:00Z');   // 15:30 and 10:15 IST
      const fresh = (items || []).filter(x => x && x.time && Date.parse(x.time) > since && Date.parse(x.time) <= dayEnd && x.category !== 'routine');
      if (!fresh.length) return;
      const pos = fresh.some(x => POS_NEWS.includes(x.category)), neg = fresh.some(x => NEG_NEWS.includes(x.category));
      const posBy1015 = fresh.some(x => POS_NEWS.includes(x.category) && Date.parse(x.time) <= decide);   // the setup only counts news out by 10:15
      const B = days[day] || [], last = Math.min(nowSlot, B.length - 1), usable = B.filter(Boolean).length >= 2;
      const row = { symbol: sym, news: fresh.slice(0, 3), pos, neg, move: null, rvol: null, breakout: false, aboveVwap: false, setup: false, state: usable ? 'news' : 'waiting' };   // no bars yet today: waits for 10:15
      if (usable && B[0] && B[last]) {
        const at = Math.min(last, 12);   // the setup is judged on the 10:15 bar, as in the research; the move is shown up to now
        let pv = 0, vv = 0, vol = 0, val = 0; for (let k = 0; k <= at; k++) if (B[k]) { const tp = (B[k].h + B[k].l + B[k].c) / 3; pv += tp * (B[k].v || 0); vv += B[k].v || 0; if (k >= 1) { vol += B[k].v || 0; val += (B[k].v || 0) * B[k].c; } }
        const x = B[at] || B[last], vw = vv ? pv / vv : x.c;
        row.move = r2((B[last].c / B[0].o - 1) * 100); row.move1015 = r2((x.c / B[0].o - 1) * 100); row.aboveVwap = x.c > vw;
        if (at >= 6) { const r30 = B.slice(0, 6).filter(Boolean); if (r30.length === 6) row.breakout = x.c > Math.max(...r30.map(b => b.h)); }
        const past = order.filter(d => d < day).slice(-14).map(d => { let v = 0; for (let k = 1; k <= at; k++) if (days[d][k]) v += days[d][k].v || 0; return v; }).filter(v => v > 0);
        if (past.length >= 10 && at >= 1) row.rvol = r2(vol / (past.reduce((a, v) => a + v, 0) / past.length));
        row.liquid = x.c >= 50 && val >= 5e7;   // at least ₹5 crore traded by 10:15 and a price of ₹50 or more, as in the research
        row.setup = posBy1015 && row.liquid && row.breakout && row.aboveVwap && row.rvol != null && row.rvol >= 2 && at === 12;
        row.state = row.setup ? 'setup' : last < 12 ? 'waiting' : 'news';
      }
      out.push(row);
    });
    const rank = r => (r.setup ? 1000 : 0) + (r.pos ? 100 : 0) + (r.rvol || 0) * 10 + (r.move || 0);
    return out.sort((a, z) => rank(z) - rank(a));
  }

  /* ---------------- the research behind the one algo (Dec 2026), shown on the screen ---------------- */
  const RESEARCH = {
    period: '58 sessions, 29 Sep to 24 Dec 2026, real 5-minute bars, NIFTY 500 (500 stocks) and 13,793 NSE announcements',
    method: 'Entry at the 10:20 bar open, stop at the other side of the 09:15-09:45 range (at most 2.5% away), exit at 15:10, 12 bps round-trip charges. Each rule scored on the first 29 sessions and the last 29 apart; a rule has to make money in both.',
    rules: [
      ['Trend rider, NIFTY 50 (the one kept)', 26, 41, 65, 13, 37, 69, true],
      ['Trend rider, picks from NIFTY 100', 26, 57, 69, 14, 24, 64],
      ['Trend rider, picks from NIFTY 500', 23, 7, 52, 10, 96, 50],
      ['Trend rider, NIFTY 500 market filter and picks', 17, -63, 35, 9, -29, 44],
      ['Trend rider, NIFTY 500 picks, news first', 21, 122, 81, 5, 10, 80],
      ['Trend rider, NIFTY 500 picks, sector agrees', 21, -16, 48, 12, 70, 42],
      ['Trend rider, NIFTY 500 picks, volume ≥ 1.5x', 17, 70, 65, 9, 89, 44],
      ['Trend rider, NIFTY 50, news first', 22, 16, 55, 11, 46, 73],
      ['Rocket trade: news + breakout + volume ≥ 2x, every match', 38, 70, 63, 13, -35, 31],
      ['Rocket trade, top 3 by volume, up > 1%', 33, 31, 55, 11, -37, 36],
      ['Stocks in play: top volume breakouts, any day', 60, 14, 52, 87, -31, 29],
    ],
    odds: [   // P(rest of day > +3%) and the average 10:20-15:10 move before charges, liquid NIFTY 500 stock-days
      ['All stocks', 2.7, 20043, -5],
      ['Positive news since the last close', 5.2, 706, -2],
      ['Breakout above the 30-minute high', 3.6, 3249, 4],
      ['Volume ≥ 2x usual', 5.3, 2329, 6],
      ['News + breakout', 8.7, 104, 17],
      ['News + breakout + volume ≥ 2x (radar setup)', 13.2, 53, 55],
      ['Results news', 7.6, 354, 9],
      ['Order-win news', 4.6, 65, -24],
    ],
    engine: 'Full engine with ₹50,000, real charges and the risk rules, NIFTY 50, 60 sessions: +5.0%, 44 trades, 64% won, profit factor 2.26, worst drop 1.3% (thirds +₹1,494 / +₹1,346 / -₹350). NIFTY Next 50 as a holdout: +2.0% on 31 trades. (Stops now fill at the stop price inside a bar, not at the extreme of the bar.) With ₹5,000 one trade gets only ₹1,667, so expensive picks are skipped: +3.5% on 26 trades.',
    status: 'The rules were chosen on the same 60 days they are scored on, so the history cannot prove them. Status moves to Forward paper-tested after at least 30 paper trades over 8 or more weeks with positive net per trade, and to Validated for NIFTY 50 if a fresh 60-day window (fetched after 24 Dec 2026, never used to tune) is also positive after stress costs.',
    twoYear: 'Two-year check on 60-minute bars (469 sessions, Dec 2024 to Dec 2026; decided on the 09:15-10:15 bar, out at 15:15, 11 bps costs): NIFTY 50 +8 bps a trade over 462 trades, 52% won, both halves positive (+4 and +12 bps), worst drop 9%. NIFTY Next 50: -6 bps. Decided an hour later (11:15) it lost 16 bps a trade, so the early decision matters.',
    ml: 'Machine learning: gradient-boosted trees and a ridge model on 28 features (gap, moves, VWAP, range position, relative volume, candle body and wicks, 5- and 20-day returns, volatility, market move and breadth), trained walk-forward on NIFTY 100 and scored on 319 unseen sessions. Ranking skill was tiny (rank correlation about 0.02 at best) and below the 11 bps cost; as a filter or re-ranker it did not beat the plain rider on NIFTY 50. Candle-shape features carried little weight, in line with studies finding candlestick patterns do not pay after costs. The model is kept as research, not used for trades.',
    promote: 'Research report: MARKETLENS_AUTOTRADER_RESEARCH.md in the repo (every experiment, costs, walk-forward and bootstrap intervals).',
    verdict: 'Only the trend rider made money in both halves. Whole-market picks and news-first ranking swung between halves on few trades. News + breakout + volume is a real signal for big moves (about 5x the usual odds of a +3% afternoon) but as a trade it lost money in the second half, so the radar shows those stocks and the account does not buy them.',
  };

  return { VERSION, ALGOS, RESEARCH, radar, POS_NEWS, NEG_NEWS, DEFAULTS, prepare, signals, trendSignals, scorecard, backtest, runDay, stats, riskMult, byDay, newAccount, advance, allTrades, cashOf };
});
