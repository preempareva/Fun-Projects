// MarketLens core: backtest (no look-ahead, costs, metrics), sizing, portfolio, risk engine, rules, CSV.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../16-marketlens/core.js');
const SEED = require('../../16-marketlens/seed.js');

const T = new Date('2026-12-24T10:00:00+05:30');
C.setClock(() => T);
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps, a + ' != ' + b);
const ZERO = { brokeragePct: 0, brokerageMax: 0, sttPct: 0, exchangePct: 0, sebiPerCrore: 0, stampBuyPct: 0, gstPct: 0, slippageBps: 0 };

// a hand-made series: flat, then a clear rise, then a fall
function bars(closes, start = '2026-01-05') {
  let d = start; const out = [];
  closes.forEach((c, i) => { while (!C.isWeekday(d)) d = C.addDays(d, 1); out.push({ d, o: c, h: c * 1.01, l: c * 0.99, c, v: 1000 }); d = C.addDays(d, 1); });
  return out;
}

test('backtest: decides on the close, fills at the next open', () => {
  const b = bars([10, 10, 10, 10, 12, 13, 14, 15, 9, 8, 8]);
  b.forEach((x, i) => { x.o = x.c - 0.5; x.h = x.c + 1; x.l = x.o - 1; });
  const st = { entry: ['close > highest(3)'], exit: ['close < lowest(2)'], positionPct: 100 };
  const r = C.backtest(b, st, { capital: 10000, costs: ZERO });
  const t = r.trades[0];
  assert.equal(t.signalDate, b[4].d, 'the signal is the first close above the 3-day high');
  assert.equal(t.entryDate, b[5].d, 'filled the next day');
  assert.equal(t.entryPrice, b[5].o, 'at that day\'s open, not the signal close');
  assert.equal(t.exitDate, b[9].d); assert.equal(t.exitPrice, b[9].o);
});

test('backtest: changing future bars never changes earlier decisions (no look-ahead)', () => {
  const base = SEED.barsFor('INFY');
  const st = C.fromTemplate('ma_cross', { fast: 10, slow: 30 }, { stopLossPct: null });
  const cut = 300;
  const a = C.backtest(base, st, { endIndex: cut, costs: ZERO });
  const changed = base.map((x, i) => i > cut ? Object.assign({}, x, { o: x.o * 3, h: x.h * 3, l: x.l * 3, c: x.c * 3 }) : x);
  const b = C.backtest(changed, st, { endIndex: cut, costs: ZERO });
  assert.deepEqual(a.trades, b.trades);
  const full = C.backtest(changed, st, { costs: ZERO });
  const early = full.trades.filter(t => t.exitDate <= base[cut - 1].d);
  assert.deepEqual(early, a.trades.filter(t => t.reason !== 'end of test' && t.exitDate <= base[cut - 1].d));
});

test('backtest: a signal on the last bar is reported as pending, not traded', () => {
  const b = bars([10, 10, 10, 10, 10, 13]);
  const r = C.backtest(b, { entry: ['close > highest(3)'], exit: ['close < lowest(2)'] }, { costs: ZERO });
  assert.equal(r.trades.length, 0);
  assert.equal(r.pendingAtEnd.side, 'buy');
});

test('backtest: stop loss fills at the stop, or at the open on a gap down', () => {
  const b = bars([10, 10, 10, 10, 12, 12, 12, 12]);
  b[6].o = 12; b[6].l = 10.5; b[6].h = 12.2; // stop at 12*0.9 = 10.8 is touched
  const r = C.backtest(b, { entry: ['close > highest(3)'], exit: ['close < 1'], stopLossPct: 10 }, { costs: ZERO, capital: 1200 });
  assert.equal(r.trades[0].reason, 'stop loss'); near(r.trades[0].exitPrice, 10.8, 1e-9);
  const g = bars([10, 10, 10, 10, 12, 12, 9, 9]); g[6].o = 9.5; g[6].h = 9.6; g[6].l = 8.9;
  const r2 = C.backtest(g, { entry: ['close > highest(3)'], exit: ['close < 1'], stopLossPct: 10 }, { costs: ZERO, capital: 1200 });
  assert.equal(r2.trades[0].exitPrice, 9.5, 'gap below the stop fills at the open');
});

test('costs: delivery charges on both sides and slippage reduce the result', () => {
  const c = C.tradeCosts('buy', 100000);
  near(c.stt, 100); near(c.stamp, 15); near(c.brokerage, 20); // 0.03% = 30, capped at 20
  near(c.gst, (20 + 100000 * 0.00297 / 100 + 100000 * 10 / 1e7) * 0.18);
  assert.equal(C.tradeCosts('sell', 100000).stamp, 0);
  const b = SEED.barsFor('TCS'), st = C.fromTemplate('breakout', {});
  const free = C.backtest(b, st, { costs: ZERO }), paid = C.backtest(b, st);
  assert.ok(paid.metrics.endValue < free.metrics.endValue);
  assert.ok(paid.metrics.costsPaid > 0 && free.metrics.costsPaid === 0);
});

test('metrics: return, CAGR, drawdown, win rate, profit factor, exposure', () => {
  const eq = [{ d: '2025-01-01', v: 100 }, { d: '2025-07-02', v: 120 }, { d: '2026-01-01', v: 90 }, { d: '2027-01-01', v: 121 }];
  const m = C.metrics(eq, [{ pnl: 30 }, { pnl: -10 }, { pnl: 10 }], 2, 100);
  near(m.totalReturn, 0.21); near(m.maxDrawdown, -0.25);
  near(m.cagr, Math.pow(1.21, 1 / (730 / 365.25)) - 1);
  near(m.winRate, 2 / 3); near(m.profitFactor, 4); near(m.exposure, 0.5);
  assert.equal(C.metrics(eq, [{ pnl: 5 }], 1, 100).profitFactor, Infinity);
});

test('out-of-sample split and the sensitivity table', () => {
  const b = SEED.barsFor('ICICIBANK');
  const sp = C.splitTest(b, C.fromTemplate('ma_cross', {}), { split: 0.7 });
  assert.ok(sp.inSample.to < sp.splitDate && sp.outOfSample.from === sp.splitDate);
  const sens = C.sensitivity(b, 'ma_cross', {}, {});
  assert.equal(sens.rows.length, 4); assert.ok(sens.rows[0].cells.some(c => !c.skip));
  assert.ok(sens.rows[3].cells[0].skip, 'fast 50 / slow 50 is not a valid pair');
});

test('rule language parses into data and rejects anything else', () => {
  assert.deepEqual(C.parseCondition('SMA(20) crosses above sma(50)').op, 'crosses above');
  assert.equal(C.parseCondition('close > highest(20)').right.name, 'highest');
  assert.throws(() => C.parseCondition('process.exit(1) > 2'), /Unknown indicator|Not understood/);
  assert.throws(() => C.parseCondition('sma(900) > close'), /1 to 400/);
  assert.throws(() => C.parseCondition('close sma(20)'), /Missing a comparison/);
  assert.throws(() => C.parseCondition('1 > 2'), /not two numbers/);
  assert.deepEqual(C.validateStrategy({ entry: ['close > sma(20)'], exit: [] }), ['Add an exit rule, a stop loss or a target']);
});

test('indicators: sma, rsi bounds, highest uses only earlier bars', () => {
  assert.deepEqual(C.sma([1, 2, 3, 4], 2).slice(1), [1.5, 2.5, 3.5]);
  const r = C.rsi(SEED.barsFor('ITC').map(x => x.c), 14).filter(isFinite);
  assert.ok(r.every(v => v >= 0 && v <= 100));
  assert.deepEqual(C.highestPrev([1, 5, 2, 9], 2).slice(2), [5, 5]);
});

test('position sizing: risk budget, cap, reward to risk, refuses a stop above entry', () => {
  const p = C.positionSize({ capital: 500000, riskPct: 1, entry: 1000, stop: 950, target: 1150 });
  assert.equal(p.qty, 100); assert.equal(p.cappedBy, 'risk'); near(p.rewardToRisk, 3);
  const capped = C.positionSize({ capital: 500000, riskPct: 2, entry: 1000, stop: 990, maxPositionPct: 20 });
  assert.equal(capped.qty, 100); assert.equal(capped.cappedBy, 'position cap');
  assert.throws(() => C.positionSize({ capital: 1000, riskPct: 1, entry: 100, stop: 110 }), /below the entry/);
});

test('portfolio: average cost, partial sells, realized and unrealized P&L, cash', () => {
  const tx = [
    { date: '2026-01-02', symbol: 'ITC', side: 'buy', qty: 100, price: 400, fees: 10 },
    { date: '2026-02-02', symbol: 'ITC', side: 'buy', qty: 100, price: 500, fees: 10 },
    { date: '2026-03-02', symbol: 'ITC', side: 'sell', qty: 50, price: 600, fees: 5 },
  ];
  const s = C.portfolioSummary(tx, 200000, () => 550, () => 'FMCG');
  const h = s.holdings[0];
  assert.equal(h.qty, 150); near(h.avgCost, 450.1); // (90020 / 200)
  near(s.realized, 50 * 600 - 5 - 50 * 450.1);
  near(h.unrealized, 150 * 550 - 150 * 450.1);
  near(s.cash, 200000 - 40010 - 50010 + 29995);
  assert.throws(() => C.portfolioSummary(tx.concat({ date: '2026-04-01', symbol: 'ITC', side: 'sell', qty: 151, price: 1 }), 0, () => 1, () => ''), /only 150 held/);
  const conc = C.portfolioSummary(tx, 0, () => 550, () => 'FMCG');
  assert.ok(conc.warnings.some(w => w.code === 'NEGATIVE_CASH'));
});

test('paper trading: SIMULATED fills, idempotent client order ids', () => {
  const p = C.newPaper(100000), risk = Object.assign({}, C.DEFAULT_RISK, { maxPositionPct: 50 });
  const mkt = { price: 100, dataDay: '2026-12-23', today: '2026-12-24', priceOf: () => 100 };
  const a = C.placePaperOrder(p, risk, { clientOrderId: 'x-1', symbol: 'ITC', side: 'buy', qty: 100 }, mkt);
  assert.equal(a.order.status, 'filled'); assert.equal(p.fills[0].simulated, true);
  const again = C.placePaperOrder(p, risk, { clientOrderId: 'x-1', symbol: 'ITC', side: 'buy', qty: 100 }, mkt);
  assert.equal(again.duplicate, true); assert.equal(p.orders.length, 1); assert.equal(p.fills.length, 1);
  assert.throws(() => C.placePaperOrder(p, risk, { clientOrderId: 'x-1', symbol: 'ITC', side: 'buy', qty: 5 }, mkt), /already used/);
});

test('risk engine: kill switch, stale data, caps and the daily loss limit block orders', () => {
  const p = C.newPaper(100000), risk = Object.assign({}, C.DEFAULT_RISK);
  const mkt = { price: 100, dataDay: '2026-12-23', today: '2026-12-24', priceOf: () => 100 };
  const big = C.placePaperOrder(p, risk, { clientOrderId: 'b', symbol: 'ITC', side: 'buy', qty: 300 }, mkt);
  assert.equal(big.order.status, 'rejected'); assert.match(big.order.reason, /Position cap/);
  const stale = C.placePaperOrder(p, risk, { clientOrderId: 's', symbol: 'ITC', side: 'buy', qty: 10 }, Object.assign({}, mkt, { dataDay: '2026-12-10' }));
  assert.match(stale.order.reason, /fresh/);
  risk.killSwitch = true;
  const k = C.placePaperOrder(p, risk, { clientOrderId: 'k', symbol: 'ITC', side: 'buy', qty: 1 }, mkt);
  assert.equal(k.order.status, 'rejected'); assert.match(k.order.reason, /Kill switch/);
  risk.killSwitch = false;
  C.placePaperOrder(p, risk, { clientOrderId: 'ok', symbol: 'ITC', side: 'buy', qty: 150 }, mkt);
  // the price falls 30% on the same market day: the account is down more than 3%
  const down = Object.assign({}, mkt, { price: 70, priceOf: () => 70 });
  const d = C.placePaperOrder(p, risk, { clientOrderId: 'd', symbol: 'ITC', side: 'buy', qty: 1 }, down);
  assert.match(d.order.reason, /Daily loss limit/);
  const sell = C.placePaperOrder(p, risk, { clientOrderId: 'sell', symbol: 'ITC', side: 'sell', qty: 50 }, down);
  assert.equal(sell.order.status, 'filled', 'reducing risk is still allowed');
});

test('limit orders wait, and the kill switch freezes them', () => {
  const p = C.newPaper(100000), risk = Object.assign({}, C.DEFAULT_RISK);
  const mkt = { price: 100, dataDay: '2026-12-23', today: '2026-12-24', priceOf: () => 100 };
  const o = C.placePaperOrder(p, risk, { clientOrderId: 'l', symbol: 'ITC', side: 'buy', qty: 10, type: 'limit', limit: 95 }, mkt).order;
  assert.equal(o.status, 'open');
  risk.killSwitch = true; assert.equal(C.processOpenOrders(p, risk, () => 94, '2026-12-24').length, 0);
  risk.killSwitch = false; assert.equal(C.processOpenOrders(p, risk, () => 94, '2026-12-24').length, 1);
  assert.equal(o.status, 'filled');
});

test('strategy lifecycle needs a backtest, then an out-of-sample check; edits add versions', () => {
  const s = { status: 'Draft', versions: [{ v: 1, rules: C.fromTemplate('breakout', {}), results: null }] };
  assert.throws(() => C.moveStrategy(s, 'Tested'), /backtest/);
  s.versions[0].results = { metrics: {} }; C.moveStrategy(s, 'Tested');
  assert.throws(() => C.moveStrategy(s, 'Paper'), /out-of-sample/);
  s.versions[0].results.split = {}; C.moveStrategy(s, 'Paper');
  C.newVersion(s, C.fromTemplate('breakout', { entryDays: 40 }));
  assert.equal(s.status, 'Draft'); assert.equal(s.versions.length, 2); assert.equal(s.versions[0].rules.params.entryDays, 20);
});

test('signals carry rule version, data time, conditions, contrary evidence and limitations', () => {
  let found = null;
  for (const u of C.UNIVERSE) {
    const b = SEED.barsFor(u.symbol);
    for (let n = b.length; n > 260 && !found; n--) { const s = C.signalsFor(u.symbol, b.slice(0, n), 'SAMPLE'); if (s.length) found = s[0]; }
    if (found) break;
  }
  assert.ok(found, 'some sample bar triggers a rule');
  ['ruleVersion', 'triggeredAt', 'dataTime', 'conditions', 'contrary', 'invalidation', 'risk', 'limitations'].forEach(k => assert.ok(k in found, k));
  assert.ok(!/\b(BUY|SELL)\b/.test(found.name));
});

test('thesis: a measurable assumption is challenged when new data breaks it', () => {
  const facts = { period: 'Q2 FY27', source: 'SAMPLE', revenueGrowthYoY: 0.04, opMarginPct: 22 };
  const r = C.checkThesis({ reviewDate: '2027-03-01', assumptions: [
    { text: 'Revenue grows 10%+', metric: 'revenueGrowthYoY', op: '>=', value: 10 },
    { text: 'Margins stay above 20%', metric: 'opMarginPct', op: '>=', value: 20 },
    { text: 'Management stays' }] }, facts);
  assert.deepEqual(r.results.map(x => x.status), ['challenged', 'holds', 'manual']);
  assert.equal(r.status, 'Challenged by new data');
  assert.equal(C.checkThesis({ reviewDate: '2026-01-01', assumptions: [] }, facts).status, 'Review overdue');
});

test('screener explains every pass and fail; alerts fire once per bar', () => {
  const rows = [{ symbol: 'A', roePct: 20, debtToEquity: 0.5 }, { symbol: 'B', roePct: 10, debtToEquity: 0.2 }];
  const out = C.screen(rows, [{ field: 'roePct', op: '>=', value: 15 }], 'roePct');
  assert.equal(out[0].symbol, 'A'); assert.match(out[1].checks[0].text, /fails/);
  const b = bars([100, 100, 120]);
  const alerts = [{ id: 'a1', symbol: 'X', kind: 'above', value: 110, active: true }];
  assert.equal(C.checkAlerts(alerts, () => b).length, 1);
  assert.equal(C.checkAlerts(alerts, () => b).length, 0, 'same bar: no repeat');
});

test('CSV: bars and transactions are parsed, bad rows are reported not guessed', () => {
  const r = C.parseBarsCsv('Date,Open,High,Low,Close,Volume\n02-12-2026,10,11,9,10.5,100\n2026-12-01,10,11,9,10,"1,200"\n2026-12-03,10,9,8,10,1\nbad,1,1,1,1,1\n');
  assert.equal(r.bars.length, 2); assert.equal(r.bars[0].d, '2026-12-01'); assert.equal(r.bars[0].v, 1200);
  assert.equal(r.bars[1].d, '2026-12-02', 'day-first dates, as written in India');
  assert.equal(r.errors.length, 2);
  const t = C.parseTransactionsCsv('date,symbol,side,qty,price,fees\n2026-01-02,itc.ns,Buy,10,"₹400.50",2\n2026-01-03,ITC,hold,1,1,0\n2026-01-03,ITC,sell,1.5,1,0\n');
  assert.deepEqual(t.rows[0], { date: '2026-01-02', symbol: 'ITC', side: 'buy', qty: 10, price: 400.5, fees: 2 });
  assert.equal(t.errors.length, 2);
  assert.match(C.parseBarsCsv('a,b\n1,2').errors[0], /Columns needed/);
});

test('sample data is deterministic, labelled SAMPLE, and the seed adds up', () => {
  assert.deepEqual(C.sampleBars('TCS', '2024-03-01'), C.sampleBars('TCS', '2024-03-01'));
  assert.ok(C.freshness({ source: 'sample', bars: [{ d: '2026-12-23' }] }, '2026-12-24').text.startsWith('SAMPLE'));
  const s = SEED.build();
  const sum = C.portfolioSummary(s.transactions, s.startCash, sym => { const b = SEED.barsFor(sym); return b[b.length - 1].c; }, sym => (C.meta(sym) || {}).sector);
  assert.ok(sum.holdings.length >= 4 && sum.cash > 0);
  assert.equal(SEED.barsFor('TCS').at(-1).d, '2026-12-23');
});
