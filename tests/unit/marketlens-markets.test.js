// MarketLens market statistics, indicators, price alerts (india-alerts) and paper tickets (india-broker).
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../16-marketlens/indicators.js');
const A = require('../../16-marketlens/alerts.js');
const T = require('../../16-marketlens/trading.js');

const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) <= eps, a + ' vs ' + b);
function daily(n, f) { const out = []; let d = Date.UTC(2025, 0, 1); for (let i = 0; i < n; i++) { const c = f(i); out.push({ d: new Date(d + i * 864e5).toISOString().slice(0, 10), o: c, h: c + 2, l: c - 2, c, v: 1000 + i }); } return out; }

test('pivots and CPR: the classic floor formulas', () => {
  const p = I.pivots({ h: 110, l: 90, c: 105 });
  near(p.p, 101.67); near(p.r1, 113.33); near(p.s1, 93.33); near(p.r2, 121.67); near(p.s2, 81.67); near(p.r3, 133.33); near(p.s3, 73.33);
  near(p.bc, 100); near(p.tc, 103.33);
  assert.equal(p.cpr, 'wide');
  assert.equal(I.pivots({ h: 100.2, l: 99.9, c: 100 }).cpr, 'narrow');
  assert.equal(I.pivots(null), null);
  assert.deepEqual(I.nearestLevels(102, p).below, ['Pivot', p.p]);
  assert.deepEqual(I.nearestLevels(102, p).above, ['TC', p.tc]);
});

test('VWAP restarts each session and ignores bars without volume', () => {
  const bars = [{ d: '2026-12-23', h: 11, l: 9, c: 10, v: 100 }, { d: '2026-12-23', h: 13, l: 11, c: 12, v: 300 }, { d: '2026-12-24', h: 21, l: 19, c: 20, v: 0 }, { d: '2026-12-24', h: 23, l: 21, c: 22, v: 10 }];
  assert.deepEqual(I.vwap(bars), [10, 11.5, null, 22]);
});

test('SuperTrend: up in a rising market, flips down after a fall', () => {
  const up = daily(40, i => 100 + i), st = I.superTrend(up, 10, 3);
  assert.equal(st[5], null, 'warming up');
  assert.equal(st[39].dir, 1); assert.ok(st[39].v < up[39].c);
  const both = daily(70, i => i < 40 ? 100 + i : 139 - (i - 40) * 3), st2 = I.superTrend(both, 10, 3);
  assert.equal(st2[69].dir, -1); assert.ok(st2[69].v > both[69].c);
  const atr = I.atrSeries(up, 14); assert.equal(atr[13], null); near(atr[39], 4, 0.001);
});

test('stats, breadth, sector heat and movers', () => {
  const rising = daily(260, i => 100 + i), falling = daily(260, i => 400 - i);
  const a = I.statRow('UPCO', rising, { sector: 'IT' }), b = I.statRow('DOWNCO', falling, { sector: 'Banks' }), c = I.statRow('NONE', [], {});
  assert.equal(a.newHigh, true); assert.equal(b.newLow, true); assert.equal(a.aboveSma200, true); assert.equal(b.aboveSma50, false); assert.equal(c.ok, false);
  const br = I.breadth([a, b, c]);
  assert.equal(br.adv, 1); assert.equal(br.dec, 1); assert.equal(br.highs, 1); assert.equal(br.lows, 1); assert.equal(br.pctAbove200, 0.5);
  assert.match(br.text, /1 up, 1 down/);
  const heat = I.sectorHeat([a, b]); assert.equal(heat[0].name, 'IT'); assert.equal(heat[1].name, 'Banks');
  const mv = I.marketMovers([a, b]); assert.equal(mv.gainers[0].symbol, 'UPCO'); assert.equal(mv.losers[0].symbol, 'DOWNCO'); assert.equal(mv.nearHigh[0].symbol, 'UPCO');
  assert.equal(I.relVolume(daily(5, () => 1)), null);
});

test('XIRR: 10% a year, none without both signs', () => {
  near(I.xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 1100 }]), 0.10, 0.0005);
  near(I.xirr([{ date: '2025-01-01', amount: -1000 }, { date: '2025-07-02', amount: -1000 }, { date: '2026-01-01', amount: 2150 }]), 0.10, 0.01);
  assert.equal(I.xirr([{ date: '2025-01-01', amount: -1000 }]), null);
  assert.equal(I.xirr([{ date: '2025-01-01', amount: 1000 }, { date: '2026-01-01', amount: 1100 }]), null);
});

test('symbol search: exact, prefix, name words, renamed companies', () => {
  const list = [{ symbol: 'ETERNAL', name: 'Eternal' }, { symbol: 'IRCTC', name: 'Indian Railway Catering And Tourism Corporation' }, { symbol: 'TATAPOWER', name: 'The Tata Power Company' }, { symbol: 'TATASTEEL', name: 'Tata Steel' }, { symbol: 'TCS', name: 'Tata Consultancy Services' }];
  assert.equal(I.searchSymbols(list, 'zomato')[0].symbol, 'ETERNAL');
  assert.equal(I.searchSymbols(list, 'irctc')[0].symbol, 'IRCTC');
  assert.equal(I.searchSymbols(list, 'tata power')[0].symbol, 'TATAPOWER');
  assert.deepEqual(I.searchSymbols(list, 'tata').map(x => x.symbol).slice(0, 2), ['TATAPOWER', 'TATASTEEL']);
  assert.equal(I.searchSymbols(list, 'railway')[0].symbol, 'IRCTC');
  assert.deepEqual(I.searchSymbols(list, ''), []);
  assert.equal(I.normSymbol('zomato.ns'), 'ETERNAL'); assert.equal(I.normSymbol('NSE:m&m'), 'M&M'); assert.equal(I.normSymbol('a b'), null);
});

/* ---------- india-alerts ---------- */
const at = (day, hhmm) => new Date(T.istToMs(day, hhmm));

test('alerts from the plan: stop, target and flat by, for that day only (the skill RELIANCE example)', () => {
  const rules = A.planAlerts({ symbol: 'RELIANCE', stop: 1215.3, target: 1240.3, day: '2026-10-19', cas: true });
  assert.deepEqual(rules.map(r => r.id), ['reliance-plan-stop', 'reliance-plan-target', 'reliance-flat-by']);
  assert.equal(rules[2].at, '15:00', 'auto flat-by for a CAS stock');
  assert.equal(A.planAlerts({ symbol: 'IRCTC', stop: 700, target: 720, day: '2026-10-19', cas: false })[2].at, '15:10');
  rules.forEach(r => { r.active = true; });
  let rang = A.checkRules(rules, { now: at('2026-10-19', '10:51'), prices: { RELIANCE: { price: 1220.5, source: 'Yahoo, delayed' } } });
  assert.equal(rang.length, 0, 'between the stop and the target');
  rang = A.checkRules(rules, { now: at('2026-10-19', '12:05'), prices: { RELIANCE: { price: 1214.8, source: 'Yahoo, delayed' } } });
  assert.equal(rang.length, 1);
  assert.match(rang[0].text, /RELIANCE is ₹1,214.80 \(Yahoo, delayed\): at or below your stop ₹1,215.30/);
  assert.equal(A.checkRules(rules, { now: at('2026-10-19', '12:10'), prices: { RELIANCE: { price: 1210 } } }).length, 0, 'rings once');
  rang = A.checkRules(rules, { now: at('2026-10-19', '15:00'), prices: { RELIANCE: { price: 1220 } } });
  assert.equal(rang.length, 1); assert.match(rang[0].text, /^Flat by: it is 15:00 IST/); assert.match(rang[0].text, /squares off MIS positions at 15:12/);
  assert.equal(A.checkRules(rules, { now: at('2026-10-21', '12:00'), prices: { RELIANCE: { price: 1300 } } }).length, 0, 'yesterday\'s plan never rings');
  A.resetRule(rules[0]); assert.equal(rules[0].rang, undefined);
});

test('alerts: percent move, circuit, opening bell, MIS reminder, holidays', () => {
  const rules = [
    A.makeRule({ type: 'pct_move', symbol: 'TCS', pct: 3 }), A.makeRule({ type: 'circuit', symbol: 'RPOWER', within: 1 }),
    A.makeRule({ type: 'opening_bell' }), A.makeRule({ type: 'mis_reminder', symbol: 'RELIANCE' }), A.makeRule({ type: 'pre_open' }),
  ];
  assert.equal(rules[3].at, '15:09');
  assert.equal(A.makeRule({ type: 'mis_reminder', symbol: 'IRCTC', cas: false }).at, '15:22');
  const prices = { TCS: { price: 3090, prevClose: 3000 }, RPOWER: { price: 49.6, prevClose: 47.3 } }, bands = { RPOWER: { band: '5', series: 'EQ' } };
  let rang = A.checkRules(rules, { now: at('2026-12-25', '10:00'), prices, bands });
  assert.equal(rang.length, 0, 'Christmas: NSE closed, nothing rings');
  rang = A.checkRules(rules, { now: at('2026-12-24', '09:05'), prices, bands });
  assert.deepEqual(rang.map(r => r.type).sort(), ['circuit', 'pct_move', 'pre_open']);
  assert.match(rang.find(r => r.type === 'circuit').text, /upper circuit ₹49.66/);
  rang = A.checkRules(rules, { now: at('2026-12-24', '15:09'), prices, bands });
  assert.deepEqual(rang.map(r => r.type).sort(), ['mis_reminder', 'opening_bell']);
  assert.equal(A.checkRules(rules, { now: at('2026-12-24', '15:20'), prices, bands }).length, 0, 'once per day');
  assert.throws(() => A.makeRule({ type: 'above', symbol: 'TCS', price: 0 }), /price above 0/);
  assert.throws(() => A.makeRule({ type: 'time', symbol: 'TCS', at: '25:00' }), /time like/);
});

test('paper ticket and flatten (india-broker, SIMULATED only)', () => {
  const t = A.paperTicket({ symbol: 'RELIANCE', qty: 30, entry: 1227.8, stop: 1215.3, target: 1240.3, flatBy: '15:00' });
  assert.equal(t.ok, true);
  assert.equal(t.maxLoss, T.lossAtStop(30, 1227.8, 1215.3).loss);
  assert.match(t.text, /^SIMULATED ticket \(paper, no broker\): BUY 30 RELIANCE/);
  assert.match(t.text, /never sends this to a broker/);
  assert.equal(A.paperTicket({ symbol: 'X', qty: 1, entry: 100, stop: 101 }).ok, false);
  const f = A.flattenTicket({ symbol: 'RELIANCE', qty: 30, price: 1230, flatBy: '15:00', now: at('2026-10-19', '15:05') });
  assert.match(f.text, /SIMULATED flatten: SELL 30 RELIANCE/); assert.match(f.text, /past your flat-by/);
});
