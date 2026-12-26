// MarketLens live sim: the Dhan feed parser (byte layouts from Dhan's docs), the instrument list, Dhan charges,
// bars from ticks, every fill rule of the simulator, the coach, and a guard that the bridge never sends orders.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const F = require('../../16-marketlens/dhan-feed.js');
const S = require('../../16-marketlens/livesim.js');
const T = require('../../16-marketlens/trading.js');

const DAY = '2026-12-24';                                   // a Thursday, an NSE trading day
const at = (hhmm, s = 0) => Date.parse(DAY + 'T' + hhmm + ':00+05:30') / 1000 + s;

/* ---------------- feed parser ---------------- */
test('feed: ticker, prev close, quote and full packets round-trip through the documented layouts', () => {
  const t = at('09:47', 12);
  const [tk] = F.parse(F.encode({ kind: 'ticker', segment: 'NSE_EQ', securityId: 2885, ltp: 1402.3, ltt: t }), t);
  assert.deepEqual(tk, { kind: 'ticker', code: 2, segment: 'NSE_EQ', securityId: '2885', ltp: 1402.3, ltt: t });
  const [pc] = F.parse(F.encode({ kind: 'prevClose', segment: 'NSE_EQ', securityId: 2885, prevClose: 1390.55, prevOi: 0 }));
  assert.equal(pc.prevClose, 1390.55); assert.equal(pc.kind, 'prevClose');
  const [q] = F.parse(F.encode({ kind: 'quote', segment: 'BSE_EQ', securityId: 532540, ltp: 3501.1, ltq: 7, ltt: t, atp: 3499.85, volume: 123456, totalSellQty: 900, totalBuyQty: 1100, open: 3480, high: 3510.5, low: 3477.25 }), t);
  assert.equal(q.segment, 'BSE_EQ'); assert.equal(q.ltq, 7); assert.equal(q.volume, 123456); assert.equal(q.high, 3510.5); assert.equal(q.atp, 3499.85);
  const depth = [0, 1, 2, 3, 4].map(i => ({ bid: 100 - 0.05 * (i + 1), ask: 100 + 0.05 * (i + 1), bidQty: 10 * (i + 1), askQty: 20 * (i + 1), bidOrders: i + 1, askOrders: i + 2 }));
  const [f] = F.parse(F.encode({ kind: 'full', segment: 'NSE_EQ', securityId: 11536, ltp: 100, ltt: t, volume: 5000, oi: 0, depth }), t);
  assert.equal(f.kind, 'full'); assert.equal(f.depth.length, 5);
  assert.equal(f.bid, 99.95); assert.equal(f.ask, 100.05); assert.equal(f.depth[4].askQty, 100); assert.equal(f.depth[2].bidOrders, 3);
});
test('feed: one message can carry several packets; disconnect carries its reason', () => {
  const t = at('10:00');
  const msg = F.concat([F.encode({ kind: 'ticker', segment: 'NSE_EQ', securityId: 1, ltp: 10, ltt: t }), F.encode({ kind: 'oi', segment: 'NSE_FNO', securityId: 2, oi: 777 }), F.encode({ kind: 'disconnect', reason: 807 })]);
  const ps = F.parse(msg, t);
  assert.deepEqual(ps.map(p => p.kind), ['ticker', 'oi', 'disconnect']);
  assert.equal(ps[1].oi, 777); assert.equal(ps[2].reason, 807);
  assert.match(F.DISCONNECT[807], /expired/);
  assert.equal(F.parse(Buffer.from(msg)).length, 3, 'a node Buffer works too');
});
test('feed: float32 noise is rounded to the paisa, and an IST-shifted LTT is corrected', () => {
  const t = at('11:11');
  const [a] = F.parse(F.encode({ kind: 'ticker', segment: 'NSE_EQ', securityId: 1, ltp: 2345.65, ltt: t + 19800 }), t);
  assert.equal(a.ltp, 2345.65);
  assert.equal(a.ltt, t, 'LTT written as IST-as-UTC is moved back 5:30');
  assert.equal(F.fixEpoch(t, t + 3), t, 'a true UTC LTT is left alone');
});
test('feed: subscribe messages hold at most 100 instruments, with the documented request codes', () => {
  const list = Array.from({ length: 250 }, (_, i) => ({ segment: 'NSE_EQ', securityId: i + 1 }));
  const m = F.subscribeMessages(list, 'full');
  assert.deepEqual(m.map(x => x.InstrumentCount), [100, 100, 50]);
  assert.equal(m[0].RequestCode, 21); assert.equal(m[0].InstrumentList[0].SecurityId, '1');
  assert.equal(F.subscribeMessages(list.slice(0, 1), 'ticker')[0].RequestCode, 15);
  assert.equal(F.subscribeMessages(list.slice(0, 1), 'quote', true)[0].RequestCode, 18);
  assert.match(F.feedUrl('tok', '100'), /^wss:\/\/api-feed\.dhan\.co\?version=2&token=tok&clientId=100&authType=2$/);
});
test('instrument list: both Dhan CSV formats map NSE equities to security ids, EQ series first', () => {
  const detailed = 'EXCH_ID,SEGMENT,SECURITY_ID,ISIN,INSTRUMENT,UNDERLYING_SECURITY_ID,UNDERLYING_SYMBOL,SYMBOL_NAME,DISPLAY_NAME,SERIES,TICK_SIZE\n' +
    'NSE,E,2885,INE002A01018,EQUITY,,RELIANCE,RELIANCE INDUSTRIES LTD,Reliance Industries,EQ,0.1\n' +
    'NSE,E,99999,INE002A01018,EQUITY,,RELIANCE,RELIANCE INDUSTRIES LTD,Reliance BE,BE,0.1\n' +
    'BSE,E,500325,INE002A01018,EQUITY,,RELIANCE,RELIANCE INDUSTRIES LTD,Reliance,A,0.05\n' +
    'NSE,D,35000,,FUTSTK,2885,RELIANCE,RELIANCE FUT,RELIANCE JAN FUT,,0.1\n';
  const m = F.buildInstrumentMap(detailed);
  assert.equal(m.RELIANCE.securityId, '2885'); assert.equal(m.RELIANCE.series, 'EQ'); assert.equal(m.RELIANCE.tick, 0.1);
  assert.equal(Object.keys(m).length, 1);
  const compact = 'SEM_EXM_EXCH_ID,SEM_SEGMENT,SEM_SMST_SECURITY_ID,SEM_INSTRUMENT_NAME,SEM_EXPIRY_CODE,SEM_TRADING_SYMBOL,SEM_LOT_UNITS,SEM_CUSTOM_SYMBOL,SEM_SERIES,SEM_TICK_SIZE\n' +
    'NSE,E,11536,EQUITY,0,TCS,1,TCS,EQ,10.0000\n';
  const c = F.buildInstrumentMap(compact);
  assert.equal(c.TCS.securityId, '11536'); assert.equal(c.TCS.tick, 0.1, 'a tick given in paise is read as rupees');
});

/* ---------------- charges ---------------- */
test('Dhan charges: intraday ₹20 cap per order, statutory lines, square-off fee with GST', () => {
  const c = S.dhanCharges({ buyValue: 100000, sellValue: 101000 });
  assert.equal(c.brokerage, 40); assert.equal(c.stt, 25.25); assert.equal(c.exchange, 6.17, 'NSE 0.00297% + IPFT 0.0001%'); assert.equal(c.sebi, 0.2); assert.equal(c.stamp, 3); assert.equal(c.gst, 8.35); assert.equal(c.total, 82.97);
  const small = S.dhanCharges({ buyValue: 10000, sellValue: 10000 });
  assert.equal(small.brokerage, 6, '0.03% of ₹10,000 is ₹3 an order, under the ₹20 cap');
  const sq = S.dhanCharges({ buyValue: 10000, sellValue: 10000, autoSquareOff: true });
  assert.equal(sq.squareOffFee, 20); assert.equal(Math.round((sq.total - small.total) * 100) / 100, 23.6, '₹20 + 18% GST');
  assert.equal(S.dhanCharges({ buyValue: 50000, sellValue: 0, product: 'CNC' }).brokerage, 0, 'delivery brokerage is ₹0');
});

/* ---------------- bars ---------------- */
test('bars from ticks: OHLC per minute, volume from the cumulative day volume, a later tick closes the bar', () => {
  const b = S.BarBuilder(1);
  assert.deepEqual(b.add({ t: at('09:15', 2), ltp: 100, volume: 1000 }), []);
  b.add({ t: at('09:15', 20), ltp: 101.5, volume: 1300 }); b.add({ t: at('09:15', 40), ltp: 99.2, volume: 1350 }); b.add({ t: at('09:15', 59), ltp: 100.4, volume: 1400 });
  const closed = b.add({ t: at('09:16', 1), ltp: 100.6, volume: 1500 });
  assert.equal(closed.length, 1);
  assert.deepEqual([closed[0].time, closed[0].o, closed[0].h, closed[0].l, closed[0].c, closed[0].v], ['09:15', 100, 101.5, 99.2, 100.4, 400]);
  assert.equal(b.close(at('09:17')).length, 1, 'the clock closes a bar with no further tick');
  const five = S.rollup([{ t: at('09:15'), o: 1, h: 2, l: 1, c: 2, v: 5 }, { t: at('09:19'), o: 2, h: 3, l: 0.5, c: 2.5, v: 5 }, { t: at('09:20'), o: 2.5, h: 2.6, l: 2.4, c: 2.4, v: 1 }], 5);
  assert.deepEqual(five.map(x => [x.time, x.o, x.h, x.l, x.c, x.v]), [['09:15', 1, 3, 0.5, 2.5, 10], ['09:20', 2.5, 2.6, 2.4, 2.4, 1]]);
});

/* ---------------- the simulator ---------------- */
const run = (tr, ticks) => { ticks.forEach(t => S.step(tr, t)); return S.result(tr); };
test('sim: an SL-M entry fires at the trigger, and a gap through it fills at the gap price', () => {
  const tr = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'stop', price: 500 }, stop: 495, target: 510, slipTicks: 0 });
  S.step(tr, { t: at('09:40'), ltp: 499.95 });
  assert.equal(tr.state, 'waiting');
  S.step(tr, { t: at('09:41'), ltp: 502 });
  assert.equal(tr.state, 'open'); assert.equal(tr.fill.price, 502, 'gapped past 500: filled at 502, not 500');
});
test('sim: market buy walks the depth; the stop sells at the bid and can slip past the stop', () => {
  const depth = [{ ask: 100.05, askQty: 30, bid: 99.95, bidQty: 50 }, { ask: 100.10, askQty: 40, bid: 99.9, bidQty: 50 }];
  const tr = S.createTrade({ symbol: 'X', qty: 50, entry: { type: 'market' }, stop: 99, target: 102 });
  S.step(tr, { t: at('10:00'), ltp: 100, bid: 99.95, ask: 100.05, depth });
  assert.equal(tr.fill.price, 100.07, '30 at 100.05 and 20 at 100.10 = 100.07 average');
  S.step(tr, { t: at('10:05'), ltp: 98.8, bid: 98.7, ask: 98.85 });
  const r = S.result(tr);
  assert.equal(tr.exit.type, 'stop'); assert.equal(tr.exit.price, 98.7);
  assert.match(tr.exit.how, /slipped past the stop/);
  assert.equal(r.perShare, -1.37); assert.equal(r.gross, -68.5);
  assert.ok(r.net < r.gross, 'charges come off');
  assert.equal(r.rMultiple, -1.28);
});
test('sim: a target limit is not filled by a touch without depth; a trade through fills it at the target', () => {
  const tr = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'market' }, stop: 95, target: 110, slipTicks: 0 });
  run(tr, [{ t: at('10:00'), ltp: 100 }, { t: at('10:30'), ltp: 110 }]);
  assert.equal(tr.state, 'open', 'touching 110 is not a fill: the queue may be ahead of you');
  run(tr, [{ t: at('10:31'), ltp: 110.05 }]);
  assert.equal(tr.exit.type, 'target'); assert.equal(tr.exit.price, 110);
  const d = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'market' }, stop: 95, target: 110, slipTicks: 0 });
  run(d, [{ t: at('10:00'), ltp: 100 }, { t: at('10:30'), ltp: 110, bid: 110, ask: 110.05 }]);
  assert.equal(d.exit.type, 'target', 'with depth, a bid at the target fills it');
});
test('sim: close-above waits for the bar to CLOSE above the level; a wick does not count', () => {
  const tr = S.createTrade({ symbol: 'X', qty: 5, entry: { type: 'close-above', price: 200, intervalMin: 5, orMinutes: 15 }, stop: 198, target: 204, slipTicks: 0 });
  run(tr, [{ t: at('09:35', 10), ltp: 199.5 }, { t: at('09:36'), ltp: 200.8 }, { t: at('09:39', 50), ltp: 199.9 }, { t: at('09:40', 5), ltp: 199.95 }]);
  assert.equal(tr.state, 'waiting', 'the 09:35 bar wicked to 200.80 but closed at 199.90');
  run(tr, [{ t: at('09:44', 30), ltp: 200.4 }, { t: at('09:45', 1), ltp: 200.5 }]);
  assert.equal(tr.state, 'open');
  assert.equal(tr.events.find(e => e.type === 'trigger').time, '09:45:01');
  assert.equal(tr.fill.price, 200.5, 'the next price after the close (no slippage set here)');
});
test('sim: flat-by sells at market; a flat-by after the broker square-off pays the square-off fee', () => {
  const a = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'market' }, stop: 90, target: 120, flatBy: '15:10', squareOff: '15:15', slipTicks: 0 });
  run(a, [{ t: at('14:00'), ltp: 100 }, { t: at('15:09', 59), ltp: 101 }, { t: at('15:10'), ltp: 101.2 }]);
  assert.equal(a.exit.type, 'flat'); assert.equal(a.exit.price, 101.2); assert.equal(S.result(a).chargeDetail.squareOffFee, 0);
  const b = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'market' }, stop: 90, target: 120, flatBy: '15:25', squareOff: '15:15', slipTicks: 0 });
  run(b, [{ t: at('14:00'), ltp: 100 }, { t: at('15:15', 3) }]);
  assert.equal(b.exit.type, 'squareoff', 'a clock beat at 15:15 is enough');
  assert.equal(S.result(b).chargeDetail.squareOffFee, 20);
});
test('sim: no entry after the cut-off; a short mirrors the rules', () => {
  const late = S.createTrade({ symbol: 'X', qty: 1, entry: { type: 'stop', price: 300 }, stop: 297, target: 306 });
  run(late, [{ t: at('14:44'), ltp: 299 }, { t: at('14:45'), ltp: 301 }]);
  assert.equal(late.state, 'expired');
  const sh = S.createTrade({ symbol: 'X', side: 'SELL', qty: 10, entry: { type: 'stop', price: 100 }, stop: 101, target: 98, slipTicks: 0 });
  const r = run(sh, [{ t: at('10:00'), ltp: 100.2 }, { t: at('10:01'), ltp: 99.9 }, { t: at('10:20'), ltp: 97.95 }]);
  assert.equal(sh.fill.price, 99.9); assert.equal(sh.exit.type, 'target'); assert.equal(r.perShare, 1.9);
  assert.throws(() => S.createTrade({ symbol: 'X', qty: 1, entry: { type: 'stop', price: 100 }, stop: 101, target: 105 }), /wrong side/);
});
test('sim: replay ticks from bars go O-L-H-C on a rising bar, and stay inside the bar', () => {
  const ticks = S.ticksFromBars([{ t: at('09:15'), o: 10, h: 12, l: 9, c: 11 }, { t: at('09:16'), o: 11, h: 11.5, l: 10, c: 10.2 }]);
  assert.deepEqual(ticks.map(x => x.ltp), [10, 9, 12, 11, 11, 11.5, 10, 10.2]);
  assert.ok(ticks.every((x, i) => x.t >= at(i < 4 ? '09:15' : '09:16') && x.t < at(i < 4 ? '09:16' : '09:17')));
});
test('dhan steps spell out the orders to type, including the SL-M and the flat-by', () => {
  const s = S.dhanSteps({ symbol: 'TCS', qty: 12, entry: { type: 'close-above', price: 3500, intervalMin: 5 }, stop: 3480, target: 3540, flatBy: '15:10' }).join('\n');
  assert.match(s, /bar CLOSES above ₹3,500\.00/); assert.match(s, /SL-M, trigger ₹3,480\.00/); assert.match(s, /LIMIT, price ₹3,540\.00/); assert.match(s, /15:10 IST/);
});

/* ---------------- the coach ---------------- */
function orbDay(breakAt) {      // 1-minute bars: a 100-101 range 09:15-09:30, then drift, a breakout at breakAt
  const out = []; let px = 100.5;
  for (let m = 0; m < 120; m++) {
    const t = at('09:15') + m * 60, hhmm = T.ist(t * 1000).hhmm;
    let o = px, c;
    if (m < 15) c = m % 2 ? 100.9 : 100.1; else if (breakAt && hhmm >= breakAt) c = 101.6 + (m % 3) * 0.05; else c = 100.6 + (m % 2) * 0.1;
    out.push({ t, o, h: Math.max(o, c, m < 15 ? 101 : 0), l: Math.min(o, c, m < 15 ? 100 : 999), c, v: 1000 });
    px = c;
  }
  return out;
}
test('coach: forming, then armed with a plan, then GO once a 5-minute bar closes above the range', () => {
  const cfg = { budget: 50000, maxLoss: 500, interval: 5, orMinutes: 15, targetR: 2 };
  const forming = S.coach({ T, symbol: 'X', bars1m: orbDay().filter(b => b.t < at('09:25')), ltp: 100.6, nowSec: at('09:25'), cfg });
  assert.equal(forming.state, 'forming'); assert.match(forming.headline, /^WAIT/);
  const armed = S.coach({ T, symbol: 'X', bars1m: orbDay().filter(b => b.t < at('10:00')), ltp: 100.7, nowSec: at('10:00'), cfg });
  assert.equal(armed.state, 'armed'); assert.match(armed.headline, /^GET READY/);
  assert.equal(armed.plan.entry.type, 'close-above'); assert.equal(armed.plan.entry.price, 101);
  assert.ok(armed.plan.qty > 0 && armed.plan.stop < 101 && armed.plan.target > 101);
  const go = S.coach({ T, symbol: 'X', bars1m: orbDay('10:00').filter(b => b.t < at('10:05')), ltp: 101.65, nowSec: at('10:05', 5), cfg });
  assert.equal(go.state, 'go'); assert.match(go.headline, /^GO, if you take it/);
  assert.equal(go.plan.entry.type, 'market');
  const late = S.coach({ T, symbol: 'X', bars1m: orbDay('10:00').filter(b => b.t < at('10:40')), ltp: 101.7, nowSec: at('10:40'), cfg });
  assert.equal(late.state, 'late');
});

/* ---------------- safety ---------------- */
test('the bridge and the page never place orders: no order endpoints, no POST except chart history', () => {
  const dir = path.join(__dirname, '../../16-marketlens');
  for (const f of ['dhan-bridge.mjs', 'dhan-feed.js', 'livesim.js', 'livesim-view.js']) {
    const p = path.join(dir, f); if (!fs.existsSync(p)) continue;
    const src = fs.readFileSync(p, 'utf8');
    assert.doesNotMatch(src, /api\.dhan\.co\/v2\/(orders|super|forever|positions|holdings|fundlimit|margincalculator|killswitch|trades)/i, f + ' must not call order or account APIs');
  }
  const br = fs.readFileSync(path.join(dir, 'dhan-bridge.mjs'), 'utf8');
  const posts = [...br.matchAll(/dhanPost\('([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(posts, ['https://api.dhan.co/v2/charts/intraday']);
  assert.match(br, /listen\(PORT, '127\.0\.0\.1'/, 'binds to this computer only');
  assert.match(br, /scrub/, 'the token is scrubbed from every log line');
});

test('cost schedules: ETF intraday pays the same STT as shares, only delivery differs; stress adds impact; unknown fields fall back to Dhan', () => {
  const v = { buyValue: 100000, sellValue: 101000 };
  assert.equal(S.dhanCharges(Object.assign({ schedule: 'etf' }, v)).stt, S.dhanCharges(v).stt, 'intraday ETF STT 0.025% on the sell');
  assert.equal(S.dhanCharges(Object.assign({ schedule: 'etf', product: 'CNC' }, v)).stt, 1.01, 'ETF delivery: 0.001% on the sell only');
  assert.equal(S.dhanCharges(Object.assign({ product: 'CNC' }, v)).stt, 201, 'shares delivery: 0.1% both sides');
  assert.equal(S.dhanCharges(Object.assign({ schedule: 'stress' }, v)).impact, 100.5, '5 bps a side');
  assert.equal(S.dhanCharges(Object.assign({ schedule: { brokerageMax: 0 } }, v)).brokerage, 0);
  assert.equal(S.dhanCharges({ buyValue: 1667, sellValue: 1680 }).brokerage, 1, 'small orders pay 0.03%, not the ₹20 cap');
});
test('sim replay: a stop crossed inside a bar fills at the stop plus slippage, a bar that opens past it fills at the open', () => {
  const bar = (hm, o, h, l, c) => ({ t: at(hm), o, h, l, c, v: 1000 });
  const long = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'market' }, stop: 99, target: null, slipTicks: 1 });
  S.ticksFromBars([bar('10:00', 100, 100.5, 99.8, 100.2), bar('10:05', 100, 100.5, 97, 99.5)], 5).forEach(tk => S.step(long, tk));
  assert.equal(long.exit.type, 'stop'); assert.equal(long.exit.price, 98.99, 'the stop 99 less one tick, not the bar low 97');
  const short = S.createTrade({ symbol: 'X', side: 'SELL', qty: 10, entry: { type: 'market' }, stop: 101, target: null, slipTicks: 1 });
  S.ticksFromBars([bar('10:00', 100, 100.4, 99.6, 100), bar('10:05', 100, 103, 99.9, 102)], 5).forEach(tk => S.step(short, tk));
  assert.equal(short.exit.price, 101.01, 'the stop 101 plus one tick, not the bar high 103');
  const gap = S.createTrade({ symbol: 'X', qty: 10, entry: { type: 'market' }, stop: 99, target: null, slipTicks: 0 });
  S.ticksFromBars([bar('10:00', 100, 100.5, 99.8, 100.2), bar('10:05', 97.5, 98, 97, 97.8)], 5).forEach(tk => S.step(gap, tk));
  assert.equal(gap.exit.price, 97.5, 'opened below the stop: fills at the gapped open');
});
