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
    orb: { name: 'Opening-range breakout', short: 'ORB', about: 'The first 5-minute bar that closes beyond the 09:15-09:30 range, on the same side of VWAP, on at least 1.2x the usual volume. Stop at the range middle, target 2R. Off by default: lost money after charges on 60 days of real bars.' },
    vwap: { name: 'VWAP trend pullback', short: 'VWAP', about: 'After 10:00, in a trend (EMA 9 over EMA 21), price dips to VWAP and the bar closes back on the trend side. Stop under the last 3 lows, target 2R. Off by default: lost money after charges on 60 days of real bars.' },
    burst: { name: 'Momentum burst', short: 'Burst', about: 'A bar twice the usual size on twice the usual volume that closes near its extreme. Stop at the other end of the bar, target 1.5R. Off by default: lost money after charges on 60 days of real bars.' },
  };
  const VERSION = 2;                              // 2: trend-day rider on, the three older algos off
  const DEFAULTS = {
    startCash: 5000, riskPct: 1, maxOpen: 3, maxTradesDay: 6, dailyLossPct: 3, leverage: 1, flatBy: '15:10', noEntryAfter: '14:45',
    firstEntry: '09:30', slipTicks: 1, shorts: true, adaptive: true, splitCash: true, algos: { trend: true, orb: false, vwap: false, burst: false },
    trend: { slot: 12, minMove: 0.3, minBreadth: 65, picks: 3, maxRiskPct: 2.5 },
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
  function signals(P, i, cfg) {
    const out = [], x = P.bars[i], prev = P.bars[i - 1], s = P.slot[i], tick = S.tickSize(x.c);
    const add = (algo, side, stop, rr, why, score) => {
      if (!cfg.algos[algo] || (side === 'SELL' && !cfg.shorts) || P.fired[algo + side]) return;
      stop = S.onGrid(stop, tick, side === 'BUY' ? 'down' : 'up');
      if (!okRisk(x.c, stop)) return;
      const risk = Math.abs(x.c - stop), target = S.onGrid(side === 'BUY' ? x.c + rr * risk : x.c - rr * risk, tick, side === 'BUY' ? 'down' : 'up');
      out.push({ algo, side, ref: x.c, stop, target, why, score: score || 1 });
    };
    // ORB: the first close beyond the opening range (bars 09:15, 09:20, 09:25)
    const volOk = !P.volAvg[i] || x.v >= 1.2 * P.volAvg[i];          // no volume data (SAMPLE, Yahoo's first bar): not checked
    if (P.or && s >= 3 && volOk) {
      if (x.c > P.or.high && x.c > P.vwap[i] && !P.bars.slice(0, i).some((y, k) => P.slot[k] >= 3 && y.c > P.or.high)) {
        let stop = P.or.mid; if (!okRisk(x.c, stop)) stop = P.or.low;
        add('orb', 'BUY', stop, 2, 'closed ' + x.c.toFixed(2) + ' above the opening-range high ' + P.or.high.toFixed(2), P.volAvg[i] ? x.v / P.volAvg[i] : 1);
      }
      if (x.c < P.or.low && x.c < P.vwap[i] && !P.bars.slice(0, i).some((y, k) => P.slot[k] >= 3 && y.c < P.or.low)) {
        let stop = P.or.mid; if (!okRisk(x.c, stop)) stop = P.or.high;
        add('orb', 'SELL', stop, 2, 'closed ' + x.c.toFixed(2) + ' below the opening-range low ' + P.or.low.toFixed(2), P.volAvg[i] ? x.v / P.volAvg[i] : 1);
      }
    }
    // VWAP trend pullback, from 10:00
    if (s >= 9 && i >= 3) {
      const vw = P.vwap[i], lows = P.bars.slice(i - 2, i + 1).map(y => y.l), highs = P.bars.slice(i - 2, i + 1).map(y => y.h);
      if (P.ema9[i] > P.ema21[i] && x.c > vw && x.c > x.o && (x.l <= vw * 1.0015 || prev.l <= P.vwap[i - 1] * 1.0015))
        add('vwap', 'BUY', Math.min(...lows) - tick, 2, 'uptrend, dipped to VWAP ' + vw.toFixed(2) + ' and closed back above', 1.2);
      if (P.ema9[i] < P.ema21[i] && x.c < vw && x.c < x.o && (x.h >= vw * 0.9985 || prev.h >= P.vwap[i - 1] * 0.9985))
        add('vwap', 'SELL', Math.max(...highs) + tick, 2, 'downtrend, rallied to VWAP ' + vw.toFixed(2) + ' and closed back under', 1.2);
    }
    // Momentum burst, from 09:45
    if (s >= 6 && i >= 1 && P.volAvg[i] && x.v > 2 * P.volAvg[i] && x.h - x.l > 2 * P.atr[i - 1]) {
      const pos = (x.c - x.l) / (x.h - x.l || 1);
      if (pos >= 0.75) add('burst', 'BUY', x.l - tick, 1.5, 'a bar ' + ((x.h - x.l) / P.atr[i - 1]).toFixed(1) + 'x the usual size on ' + (x.v / P.volAvg[i]).toFixed(1) + 'x volume, closing near the high', x.v / P.volAvg[i]);
      if (pos <= 0.25) add('burst', 'SELL', x.h + tick, 1.5, 'a bar ' + ((x.h - x.l) / P.atr[i - 1]).toFixed(1) + 'x the usual size on ' + (x.v / P.volAvg[i]).toFixed(1) + 'x volume, closing near the low', x.v / P.volAvg[i]);
    }
    return out;
  }

  /**
   * Trend-day rider, decided across all the stocks at once on the bar of slot cfg.trend.slot (10:15): the market's move
   * since the open (equal weight) and breadth (share above VWAP) qualify the day, then the strongest breakouts are picked.
   * Returns { market: { move, breadth, side } | null, picks: [signal + symbol + P] }.
   */
  function trendSignals(PS, s, cfg) {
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
    const market = { move: r2(move), breadth: Math.round(breadth), side, stocks: rows.length };
    if (!side) return { market, picks: [] };
    const long = side === 'BUY';
    const ranked = rows.slice().sort((a, z) => long ? z.ret - a.ret : a.ret - z.ret).slice(0, T.picks);
    const picks = [];
    ranked.forEach(r => {
      const o = r.p.or30; if (!o) return;
      const brk = long ? r.x.c > o.high && r.above : r.x.c < o.low && !r.above;
      if (!brk) return;
      const tick = S.tickSize(r.x.c);
      let stop = long ? o.low : o.high;
      const cap = r.x.c * T.maxRiskPct / 100;
      if (Math.abs(r.x.c - stop) > cap) stop = long ? r.x.c - cap : r.x.c + cap;   // a very wide range: the stop is held at maxRiskPct
      stop = S.onGrid(stop, tick, long ? 'down' : 'up');
      if (!okRisk(r.x.c, stop, 0.15, T.maxRiskPct + 0.01)) return;
      picks.push({ symbol: r.sym, P: r.p, algo: 'trend', side, ref: r.x.c, stop, target: null, score: 10 + Math.abs(r.ret) * 100,
        why: (long ? 'trend day up: ' : 'trend day down: ') + 'stocks ' + (move >= 0 ? '+' : '') + move.toFixed(2) + '% on average with ' + Math.round(breadth) + '% above VWAP; ' + r.sym + ' ' + (r.ret >= 0 ? '+' : '') + (r.ret * 100).toFixed(2) + '% since the open, ' + (long ? 'above its 30-minute high ' + o.high.toFixed(2) : 'below its 30-minute low ' + o.low.toFixed(2)) + '. No target: rides to the flat-by time' });
    });
    return { market, picks };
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
    let cash = startCash, dayLossHit = false, entriesToday = 0, market = null;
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
        const td = trendSignals(P, s, cfg);
        if (td.market) { market = td.market; say(s, td.market.side ? 'Trend day ' + (td.market.side === 'BUY' ? 'UP' : 'DOWN') + ': stocks ' + (td.market.move >= 0 ? '+' : '') + td.market.move + '% on average since the open, ' + td.market.breadth + '% above VWAP. ' + (td.picks.length ? 'Taking the strongest breakouts.' : 'No stock among the strongest has broken its 30-minute range.') : 'Not a trend day (stocks ' + (td.market.move >= 0 ? '+' : '') + td.market.move + '% on average, ' + td.market.breadth + '% above VWAP): the trend rider sits out today.', 'info'); }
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
            flatBy: cfg.flatBy, squareOff: '15:20', noEntryAfter: mm(Math.min(hm(cfg.flatBy), lastM + 15)), slipTicks: cfg.slipTicks, note: c.why });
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
    const rows = trades.map(x => Object.assign(S.result(x.tr), { id: x.tr.plan.id, algo: x.algo, why: x.why, signalAt: x.signalAt, stop: x.tr.plan.stop, target: x.tr.plan.target, events: x.tr.events.map(e => e.time + ' ' + e.text) }));
    const mtm = openOnes().filter(x => x.tr.fill).reduce((a, x) => a + S.result(x.tr).net, 0);
    return { day, startCash, endCash: cash, equity: r2(cash + mtm), trades: rows.filter(r => r.entry != null), pending: rows.filter(r => r.entry == null && r.state === 'waiting'),
      open: rows.filter(r => r.state === 'open'), log, curve, complete, lastSlot, lastBarTime: lastSlot >= 0 ? mm(OPEN + lastSlot * STEP + STEP) : null, dayLossHit, market, symbols: Object.keys(P).length };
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
    const c = Object.assign({}, DEFAULTS, cfg || {}, { algos: Object.assign({}, DEFAULTS.algos, (cfg || {}).algos) });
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
      const row = { day, startCash: r.startCash, endCash: r.endCash, trades: r.trades.map(t => Object.assign({}, t, { chargeDetail: undefined })), log: r.log.filter(x => x.kind !== 'skip').concat(r.log.some(x => x.kind === 'skip') ? [{ time: 'all day', text: r.log.filter(x => x.kind === 'skip').length + ' signals skipped by the risk rules', kind: 'skip' }] : []), curve: r.curve.filter((x, i) => i % 3 === 2 || i === r.curve.length - 1), dayLossHit: r.dayLossHit, market: r.market, symbols: r.symbols };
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
    let cash = startCash;
    for (const day of days) {
      const r = runDay({ day, barsBySym: dataByDay[day], startCash: cash, cfg, prior: trades });
      if (!r.symbols) continue;
      r.trades.forEach(t => trades.push(Object.assign({ day }, t)));
      daily.push({ day, start: cash, end: r.endCash, pnl: r2(r.endCash - cash), n: r.trades.length, market: r.market });
      cash = r.endCash;
    }
    const half = Math.floor(daily.length / 2);
    const part = rows => { const ds = new Set(rows.map(d => d.day)); return rows.length ? Object.assign(scorecard(rows, trades.filter(t => ds.has(t.day)), rows[0].start), { from: rows[0].day, to: rows[rows.length - 1].day }) : null; };
    return { score: scorecard(daily, trades, startCash), first: part(daily.slice(0, half)), second: part(daily.slice(half)), daily, trades,
      byAlgo: Object.fromEntries(Object.keys(ALGOS).map(a => [a, stats(trades.filter(t => t.algo === a))])) };
  }

  return { VERSION, ALGOS, DEFAULTS, prepare, signals, trendSignals, scorecard, backtest, runDay, stats, riskMult, byDay, newAccount, advance, allTrades, cashOf };
});
