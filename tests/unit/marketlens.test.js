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
  const conc = C.portfolioSummary(tx, 1000, () => 550, () => 'FMCG');
  assert.ok(conc.warnings.some(w => w.code === 'NEGATIVE_CASH'));
  // no opening cash set: account value is the holdings only, never a made-up cash pile
  const bare = C.portfolioSummary(tx, 0, () => 550, () => 'FMCG');
  assert.equal(bare.cashTracked, false); assert.equal(bare.cash, 0); near(bare.total, 150 * 550);
  assert.ok(!bare.warnings.some(w => w.code === 'NEGATIVE_CASH'));
  const ser = C.accountSeries(tx, 0, () => [{ d: '2026-01-01', c: 550 }], ['2026-03-03']);
  near(ser[0].v, 150 * 550);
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

test('transaction import: exact sides only, no future dates, duplicates skipped on re-import', () => {
  const csv = 'date,symbol,side,qty,price\n2026-01-02,ITC,BUY,10,400\n2026-01-03,ITC,bonus,5,0.01\n2026-01-04,ITC,S,2,410\n2026-01-05,TCS,b,1,3000\n2099-01-01,ITC,buy,1,1\n';
  const a = C.parseTransactionsCsv(csv, { today: '2026-12-26' });
  assert.deepEqual(a.rows.map(r => r.side), ['buy', 'sell', 'buy'], '"bonus" is not read as a buy');
  assert.equal(a.errors.length, 2); assert.ok(a.errors.some(e => /future/.test(e))); assert.ok(a.errors.some(e => /buy or sell/.test(e)));
  const again = C.parseTransactionsCsv(csv, { today: '2026-12-26', existing: a.rows });
  assert.equal(again.rows.length, 0); assert.equal(again.duplicates, 3);
});

test('transaction import: Zerodha tradebook header, trade_id dedupe', () => {
  const z = 'symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time\n' +
    'INFY,INE009A01021,2026-04-01,NSE,EQ,EQ,buy,false,10.000000,1500.50,55001,1100000001,2026-04-01T09:20:11\n' +
    'INFY,INE009A01021,2026-04-01,NSE,EQ,EQ,buy,false,10.000000,1500.50,55002,1100000001,2026-04-01T09:20:11\n' +
    'TCS,INE467B01029,2026-05-02,NSE,EQ,EQ,sell,false,3.000000,3800,55003,1100000002,2026-05-02T10:01:00\n';
  const r = C.parseTransactionsCsv(z, { today: '2026-12-26' });
  assert.deepEqual(r.errors, []);
  assert.equal(r.rows.length, 3, 'two fills with the same price but different trade_id are both kept');
  assert.deepEqual(r.rows[0], { date: '2026-04-01', symbol: 'INFY', side: 'buy', qty: 10, price: 1500.5, fees: 0, tradeId: '55001' });
  const again = C.parseTransactionsCsv(z, { today: '2026-12-26', existing: r.rows });
  assert.equal(again.rows.length, 0); assert.equal(again.duplicates, 3);
});

test('number formatting never prints a negative zero', () => {
  assert.equal(C.num(-0.004, 2), '0.00'); assert.equal(C.num(-0, 1), '0.0');
  assert.equal(C.pct(-0.0004), '0.0%'); assert.equal(C.pct(-0.0004, 2), '-0.04%');
  assert.equal(C.pct(0.00004), '0.0%', 'no "+" on a value that rounds to zero');
  assert.equal(C.money(-0.001), '₹0.00'); assert.equal(C.money(-0.4, 0), '₹0'); assert.equal(C.money(-0.6, 0), '-₹1');
  assert.equal(C.money(1234.5, 0, true), '+₹1,235'); assert.equal(C.money(0.2, 0, true), '₹0');
  assert.equal(C.signOf(-0.004, 2), 0); assert.equal(C.signOf(-0.006, 2), -1);
});

test('trend word: above both averages is an uptrend, below both a downtrend, between is sideways', () => {
  assert.equal(C.trendWord(110, 100, 90).word, 'Uptrend');
  assert.equal(C.trendWord(80, 100, 90).word, 'Downtrend');
  assert.equal(C.trendWord(95, 100, 90).word, 'Sideways');
  assert.equal(C.trendWord(95, 90, NaN).word, 'Uptrend', 'only the 50-day exists yet');
  assert.equal(C.trendWord(95, NaN, NaN).key, 'none');
  assert.match(C.trendWord(110, 100, 90).text, /above its 50-day average \(₹100\.00\) and above its 200-day/);
  const cross = C.recentCross([...Array(260).keys()].map(i => i < 230 ? 200 - i * 0.2 : 154 + (i - 229) * 8), 40);
  assert.equal(cross.kind, 'golden');
});

test('plain-English read: RSI bands, P/E against sector peers, never advice words', () => {
  assert.equal(C.rsiBand(25).band, 'oversold'); assert.equal(C.rsiBand(75).band, 'overbought'); assert.equal(C.rsiBand(50).band, 'neutral');
  const peers = [{ symbol: 'A', sector: 'Banks', pe: 10 }, { symbol: 'B', sector: 'Banks', pe: 20 }, { symbol: 'C', sector: 'Banks', pe: 30 }, { symbol: 'D', sector: 'IT', pe: 50 }];
  const r = C.plainRead({ symbol: 'C', sector: 'Banks', price: 100, sma50: 90, sma200: 80, rsi14: 50, pe: 30, roePct: 18, debtToEquity: 0.3 }, peers);
  assert.deepEqual(r.map(x => x.key), ['trend', 'momentum', 'valuation', 'quality']);
  const val = r.find(x => x.key === 'valuation');
  assert.equal(val.median, 20); assert.match(val.headline, /above the median 20\.0x/);
  const lone = C.plainRead({ symbol: 'D', sector: 'IT', price: 1, pe: 50 }, peers).find(x => x.key === 'valuation');
  assert.equal(lone.group, 4, 'a sector with one stock is compared with the whole list');
  assert.ok(r.every(x => !/\b(buy|sell)\b/i.test(x.headline + x.text + x.why)));
});

test('watchlist summary counts risers, names the biggest move and the stocks far below their 200-day average', () => {
  const s = C.watchSummary([{ symbol: 'A', chg1d: 0.01, aboveSma200: 0.05 }, { symbol: 'B', chg1d: -0.02, aboveSma200: -0.15 }, { symbol: 'C', chg1d: 0.00001, aboveSma200: -0.12 }]);
  assert.equal(s.up, 1, 'a change that rounds to 0.0% is not "up"');
  assert.equal(s.text, '1 of 3 up today. Biggest move: B -2.0%. 2 stocks are more than 10% below their 200-day average.');
});

test('what moved the account: top contributors and drags by rupees, and the gap to the index', () => {
  const m = C.movers([{ symbol: 'A', gain: 500 }, { symbol: 'B', gain: -300 }, { symbol: 'C', gain: 900 }, { symbol: 'D', gain: -50 }, { symbol: 'E', gain: 10 }, { symbol: 'F', gain: 20 }, { symbol: 'G', gain: 0 }], 3);
  assert.deepEqual(m.up.map(x => x.symbol), ['C', 'A', 'F']);
  assert.deepEqual(m.down.map(x => x.symbol), ['B', 'D']);
  assert.equal(m.total, 1080);
  const v = C.vsIndex(0.142, 0.448, '2025-02-03', 'the Nifty 50');
  near(v.pp, -30.6, 1e-9);
  assert.match(v.text, /up 14\.2%.*up 44\.8%.*30\.6 percentage points behind the index/);
  assert.match(C.vsIndex(0.1, 0.1004, '2025-02-03').text, /level with/);
});

test('screener summary names the rule that removed the most stocks', () => {
  const filters = [{ field: 'roePct', op: '>=', value: 15 }, { field: 'pe', op: '<=', value: 40 }];
  const rows = [{ symbol: 'A', roePct: 20, pe: 50 }, { symbol: 'B', roePct: 20, pe: 60 }, { symbol: 'C', roePct: 10, pe: 70 }, { symbol: 'D', roePct: 20, pe: 10 }];
  const sum = C.screenSummary(C.screen(rows, filters, 'roePct'), filters);
  assert.equal(sum.top.field, 'pe'); assert.equal(sum.top.failed, 3); assert.equal(sum.top.onlyThis, 2);
  assert.match(sum.text, /"P\/E at most 40x" removed the most: 3 of 4 stocks fail it \(2 fail only that rule/);
  assert.equal(C.screenSummary(C.screen([{ symbol: 'A', roePct: 30, pe: 5 }], filters), filters).text, 'Every stock passes every rule.');
});

test('backtest verdict compares the rules with simply holding over the same dates', () => {
  const t = C.backtestVerdict({ totalReturn: -0.196, trades: 13, winRate: 0.23 }, { totalReturn: 0.275 }, 'ICICIBANK');
  assert.equal(t, 'Lost 19.6% while simply holding ICICIBANK made 27.5%. The rules did 47.1 points worse than holding. Win rate 23%, so most trades lost.');
  assert.match(C.backtestVerdict({ totalReturn: 0.3, trades: 4, winRate: 0.75 }, { totalReturn: -0.1 }, 'X'), /^Made 30\.0% while simply holding X lost 10\.0%\. The rules did 40\.0 points better/);
  const b = SEED.barsFor('ICICIBANK'), st = C.fromTemplate('breakout', {});
  const real = C.backtestVerdict(C.backtest(b, st).metrics, C.buyAndHold(b).metrics, 'ICICIBANK');
  assert.match(real, /holding ICICIBANK (made|lost) \d/);
});

test('sample data is deterministic, labelled SAMPLE, and the seed adds up', () => {
  assert.deepEqual(C.sampleBars('TCS', '2024-03-01'), C.sampleBars('TCS', '2024-03-01'));
  assert.ok(C.freshness({ source: 'sample', bars: [{ d: '2026-12-23' }] }, '2026-12-24').text.startsWith('SAMPLE'));
  const s = SEED.build();
  const sum = C.portfolioSummary(s.transactions, s.startCash, sym => { const b = SEED.barsFor(sym); return b[b.length - 1].c; }, sym => (C.meta(sym) || {}).sector);
  assert.ok(sum.holdings.length >= 4 && sum.cash > 0);
  assert.equal(SEED.barsFor('TCS').at(-1).d, '2026-12-23');
});

test('relativePerformance: stock against the index on the same start dates, in words', () => {
  const st = bars(Array.from({ length: 300 }, (_, i) => 100 + i * 0.2)), ix = bars(Array.from({ length: 300 }, () => 1000));
  const r = C.relativePerformance(st, ix, 'XYZ', 'the index');
  assert.deepEqual(r.rows.map(x => x.key), ['1M', '3M', '1Y']);
  const y = r.rows[2]; near(y.stock, st.at(-1).c / st.at(-253).c - 1); near(y.index, 0); near(y.gap, y.stock);
  assert.equal(r.basis, '1Y');
  assert.match(r.text, /^Over 1 year XYZ is up [\d.]+%; the index is up 0\.0% over the same days\. XYZ beat it by [\d.]+ percentage points\.$/);
  const short = C.relativePerformance(st.slice(0, 40), ix, 'XYZ');
  assert.equal(short.rows[2].stock, null); assert.equal(short.basis, '1M');
  assert.match(C.relativePerformance([], ix, 'XYZ', 'the index').text, /^Not enough price history/);
});

test('rangePosition: where the close sits between the 52-week low and high', () => {
  const b = bars([...Array.from({ length: 260 }, (_, i) => 100 + i), 150]);
  const r = C.rangePosition(b);
  near(r.high, 359 * 1.01); near(r.low, 109 * 0.99); // last 252 bars start at close 109 assert.ok(r.pos > 0.1 && r.pos < 0.3);
  near(r.fromHigh, 150 / (359 * 1.01) - 1);
  assert.match(r.text, /in the middle of its 52-week range|near the bottom of its 52-week range/);
  assert.equal(C.rangePosition([]), null);
});

test('peerCompare: sector peers, both medians, and a plain sentence; falls back to all stocks for a lone sector', () => {
  const rows = [
    { symbol: 'A', sector: 'IT', ret1y: 0.10, pe: 30, roePct: 25, opMarginPct: 28, revenueGrowthYoY: 0.08, debtToEquity: 0.1 },
    { symbol: 'B', sector: 'IT', ret1y: -0.05, pe: 20, roePct: 18, opMarginPct: 20, revenueGrowthYoY: 0.08, debtToEquity: 0.3 },
    { symbol: 'C', sector: 'Banks', ret1y: 0.2, pe: 15, roePct: 14, opMarginPct: 35, revenueGrowthYoY: 0.15, debtToEquity: 0 },
  ];
  const p = C.peerCompare('A', rows);
  assert.equal(p.group, 'sector'); assert.equal(p.groupSize, 2); assert.deepEqual(p.peers.map(r => r.symbol), ['A', 'B']);
  near(p.sectorMedian.pe, 25); near(p.allMedian.pe, 20);
  const f = Object.fromEntries(p.fields.map(x => [x.key, x.vs]));
  assert.equal(f.pe, 'above'); assert.equal(f.revenueGrowthYoY, 'close'); assert.equal(f.debtToEquity, 'below');
  assert.match(p.text, /^Against the median of the 2 IT stocks here, A has higher 1-year return, higher P\/E, higher ROE, wider operating margin and less debt\.$/);
  const lone = C.peerCompare('C', rows);
  assert.equal(lone.group, 'all'); assert.equal(lone.sectorMedian, null); assert.match(lone.text, /Banks has no other stock in this list/);
  assert.equal(C.peerCompare('Z', rows), null);
});

test('checklist: strengths and things to check, each from a stated rule; debt skipped for banks', () => {
  const c = C.checklist({ sector: 'IT', roePct: 22, debtToEquity: 1.4, revenueGrowthYoY: 0.12, profitGrowthYoY: -0.03, opMargins: [20, 21, 20, 22, 18.5], pe: 60, peMedian: 30, peGroup: 'the 2 IT stocks here', fromHigh: -0.25 });
  assert.deepEqual(c.strengths.map(x => x.key), ['roe', 'rev']);
  assert.deepEqual(c.checks.map(x => x.key), ['debt', 'profit', 'margin', 'pe', 'drawdown']);
  assert.equal(c.text, '2 strengths, 5 things to check.');
  assert.match(c.checks.find(x => x.key === 'margin').text, /narrowed 1\.5 points/);
  assert.ok(c.strengths.concat(c.checks).every(x => x.rule && x.text));
  const bank = C.checklist({ sector: 'Banks', roePct: 12, debtToEquity: 0, revenueGrowthYoY: 0.05 });
  assert.equal(bank.strengths.length + bank.checks.length, 0); assert.equal(bank.text, '0 strengths, 0 things to check.');
  assert.match(bank.notes[0], /not used for banks/);
  assert.equal(C.checklist({ roePct: 8 }).text, '0 strengths, 1 thing to check.');
});

test('riskProfile: beta, weekly move against the index, worst fall and worst day', () => {
  const rnd = C.mulberry32(7), ir = Array.from({ length: 260 }, () => (rnd() - 0.5) * 0.04);
  const idx = [1000], stk = [100];
  ir.forEach(r => { idx.push(idx[idx.length - 1] * (1 + r)); stk.push(stk[stk.length - 1] * (1 + 2 * r)); });
  const ib = bars(idx), sb = bars(stk);
  const p = C.riskProfile(sb, ib, 'XYZ', 'the index', [0.01, 0.02, 0.03]);
  near(p.beta, 2, 0.02); assert.ok(p.weekly > 1.6 * p.indexWeekly); assert.equal(p.days, 253); assert.equal(p.medianWeekly, 0.02);
  assert.match(p.text, /bumpier than the index/); assert.match(p.text, /Beta 2\.00/);
  assert.ok(p.maxDrawdown < 0 && p.drawdownFrom < p.drawdownTo);
  near(C.riskProfile(ib, ib, 'IDX').beta, 1, 1e-9);
  assert.equal(C.riskProfile(sb.slice(0, 50), ib, 'XYZ'), null);
  const alone = C.riskProfile(sb, null, 'XYZ'); assert.equal(alone.beta, null); assert.doesNotMatch(alone.text, /Beta/);
});

test('SAMPLE stocks move with the SAMPLE index (realistic betas) and match the real app generator', () => {
  const end = '2026-12-24', ix = C.sampleBars('NIFTY50', end);
  for (const u of C.UNIVERSE) {
    const r = C.riskProfile(C.sampleBars(u.symbol, end), ix, u.symbol);
    assert.ok(r.beta > 0.3 && r.beta < 1.8, u.symbol + ' beta ' + r.beta);
  }
  // the same value is asserted in the real app's tests (test_core.py), so the two generators stay identical
  assert.equal(C.sampleBars('TCS', end).at(-1).c, 4757.02);
});
