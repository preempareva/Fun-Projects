/*
 * Sample investor for MarketLens. Prices and results are GENERATED (see core.sampleBars): the
 * company names are real and well known, the numbers are not. Every screen that shows them
 * says SAMPLE. Trades are made at the sample closes of their dates, so the books add up.
 */
(function (root, factory) {
  const m = factory(typeof module === 'object' && module.exports ? require('./core.js') : root.MarketCore);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MarketSeed = m;
})(typeof self !== 'undefined' ? self : this, function (C) {
  'use strict';

  const cache = new Map();
  let provider = null, live = false;
  /** In LIVE mode the page hands over real daily bars: the sample investor then trades at real closes. */
  function setProvider(fn) { provider = fn; live = !!fn; cache.clear(); }
  /** SAMPLE daily bars up to the last complete weekday (or the live bars, once a provider is set). */
  function barsFor(symbol) {
    if (provider) return provider(symbol) || [];
    const end = C.lastCompleteDay(C.today()); const key = symbol + '@' + end;
    if (!cache.has(key)) cache.set(key, C.sampleBars(symbol, end));
    return cache.get(key);
  }
  const closeOn = (symbol, day) => { const b = barsFor(symbol); const x = b.find(r => r.d >= day) || b[b.length - 1]; return { d: x.d, c: x.c }; };

  /** SAMPLE calendar: made-up results dates in the next five weeks. Not real dates. */
  function sampleEvents() {
    const t = C.today();
    const ev = C.UNIVERSE.map(u => {
      let d = C.addDays(t, 3 + C.hashStr('ev:' + u.symbol) % 35); while (!C.isWeekday(d)) d = C.addDays(d, 1);
      return { date: d, symbol: u.symbol, title: u.name + ': quarterly results (SAMPLE date)' };
    });
    let d = C.addDays(t, 9); while (!C.isWeekday(d)) d = C.addDays(d, 1);
    ev.push({ date: d, symbol: null, title: 'Inflation data release (SAMPLE date)' });
    return ev.sort((a, b) => a.date < b.date ? -1 : 1);
  }

  function build() {
    const t = C.today(), last = C.lastCompleteDay(t);
    const tx = [];
    const buy = (symbol, day, qty) => { const p = closeOn(symbol, day); tx.push({ date: p.d, symbol, side: 'buy', qty, price: p.c, fees: C.round(C.tradeCosts('buy', qty * p.c).total) }); };
    const sell = (symbol, day, qty) => { const p = closeOn(symbol, day); tx.push({ date: p.d, symbol, side: 'sell', qty, price: p.c, fees: C.round(C.tradeCosts('sell', qty * p.c).total) }); };
    buy('HDFCBANK', '2025-02-03', 60); buy('TCS', '2025-02-10', 25); buy('ITC', '2025-03-03', 200);
    buy('BHARTIARTL', '2025-05-05', 50); buy('ICICIBANK', '2025-06-02', 70); buy('SUNPHARMA', '2025-08-04', 40);
    buy('RELIANCE', '2025-10-06', 40); sell('ITC', '2026-04-06', 80); buy('TCS', '2026-06-01', 10); sell('SUNPHARMA', '2026-09-01', 15);

    const s = {
      v: 1, seq: 1, created: C.now(),
      profile: { name: live ? 'Sample investor (made-up trades at real closes)' : 'Sample investor', sample: true, live },
      startCash: 700000,
      settings: { costs: Object.assign({}, C.DEFAULT_COSTS), risk: Object.assign({}, C.DEFAULT_RISK), limits: { stockPct: 25, sectorPct: 40 }, capital: 700000, riskPct: 1 },
      watchlist: ['RELIANCE', 'TCS', 'HDFCBANK', 'INFY', 'ICICIBANK', 'ITC', 'LT', 'MARUTI', 'TITAN'],
      alerts: [
        { id: 'AL-1', symbol: 'INFY', kind: 'move', value: 1, active: true, created: C.now() },
        { id: 'AL-2', symbol: 'HDFCBANK', kind: 'rsi_below', value: 35, active: true, created: C.now() },
        { id: 'AL-3', symbol: 'TITAN', kind: 'above', value: C.round(closeOn('TITAN', last).c * 1.1, 0), active: true, created: C.now() },
      ],
      notifications: [], transactions: tx, csvBars: {}, audit: [], screens: [],
      theses: [
        { id: 'TH-1', symbol: 'HDFCBANK', title: 'Steady compounder', bull: 'Large, low-cost deposit base; loan growth in the mid teens; best-in-class asset quality.', bear: 'Merger integration drags margins for longer; deposit costs keep rising.',
          catalysts: 'Quarterly results; margin trend.', assumptions: [
            { text: 'Revenue keeps growing at least 10% a year', metric: 'revenueGrowthYoY', op: '>=', value: 10 },
            { text: 'Return on equity stays at 14% or more', metric: 'roePct', op: '>=', value: 14 },
            { text: 'Management keeps credit standards tight' }],
          evidence: [{ date: '2026-10-20', stance: 'supports', text: 'Results were in line with my expectations (my note).' }], reviewDate: C.addDays(t, 40), created: C.now() },
        { id: 'TH-2', symbol: 'TCS', title: 'IT spending recovers', bull: 'Deal wins pick up as clients restart projects; margins hold above 24%.', bear: 'Clients keep cutting discretionary spend; pricing pressure from AI-driven delivery.',
          catalysts: 'Deal win announcements; US client budgets.', assumptions: [
            { text: 'Operating margin stays at 24% or more', metric: 'opMarginPct', op: '>=', value: 24 },
            { text: 'Price holds above its 200-day average', metric: 'aboveSma200', op: '>=', value: 0 }],
          evidence: [], reviewDate: C.addDays(t, -6), created: C.now() },
      ],
      plans: [], journal: [], strategies: [],
      paper: C.newPaper(1000000),
    };
    // a Paper-stage strategy with its tests on record, and a Draft one to try
    const st1 = C.fromTemplate('breakout', { entryDays: 20, exitDays: 10 }, { stopLossPct: 8 });
    const bars1 = barsFor('ICICIBANK');
    const r1 = C.backtest(bars1, st1), h1 = C.buyAndHold(bars1), sp1 = C.splitTest(bars1, st1);
    const slim = eq => eq.map(p => ({ d: p.d, v: Math.round(p.v) }));
    s.strategies.push({ id: 'ST-1', name: '20-day breakout', symbol: 'ICICIBANK', status: 'Paper', created: C.now(),
      versions: [{ v: 1, rules: st1, createdAt: C.now(), results: { at: C.now(), dataLabel: live ? 'Yahoo daily closes (live)' : 'SAMPLE prices', metrics: r1.metrics, from: r1.from, to: r1.to,
        holdMetrics: h1.metrics, equity: slim(r1.equity), holdEquity: slim(h1.equity), trades: r1.trades, pendingAtEnd: r1.pendingAtEnd, split: { date: sp1.splitDate, inSample: sp1.inSample.metrics, outOfSample: sp1.outOfSample.metrics, holdIn: sp1.holdIn, holdOut: sp1.holdOut } } }],
      history: [{ to: 'Tested', at: C.now(), version: 1 }, { to: 'Paper', at: C.now(), version: 1 }] });
    s.strategies.push({ id: 'ST-2', name: 'Trend follower', symbol: 'INFY', status: 'Draft', created: C.now(),
      versions: [{ v: 1, rules: C.fromTemplate('ma_cross', { fast: 20, slow: 50 }), createdAt: C.now(), results: null }], history: [] });
    // one practice trade, so Paper trading and the Journal have something to show
    const lt = closeOn('LT', last);
    const priceOf = sym => closeOn(sym, last).c;
    const r = C.placePaperOrder(s.paper, s.settings.risk, { clientOrderId: 'sample-lt-1', symbol: 'LT', side: 'buy', qty: 20, note: 'Practice: trend looked strong' }, { price: lt.c, dataDay: last, today: t, priceOf });
    if (r.order.status === 'filled') s.journal.push({ id: 'JN-1', date: last, symbol: 'LT', side: 'buy', orderId: r.order.id, reason: 'Practice trade from the sample: price above its 50-day average.', followedPlan: true, feeling: 'calm', lesson: '', simulated: true });
    const sun = closeOn('SUNPHARMA', last).c;
    const stop = C.round(sun * 0.94, 1), target = C.round(sun * 1.12, 1);
    s.plans.push({ id: 'PL-1', symbol: 'SUNPHARMA', entry: sun, stop, target, capital: 500000, riskPct: 1, holdDays: 30, why: 'Pullback in an uptrend (sample plan).', created: C.now(), status: 'planned' });
    s.seq = 10;
    return s;
  }

  return { build, barsFor, sampleEvents, setProvider };
});
