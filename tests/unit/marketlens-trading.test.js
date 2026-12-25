// MarketLens trading rules: the india-* skills ported to JS (calendar, ticks, entry, exit, charges, sizing, risk, time machine, scanner, news, insiders).
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../16-marketlens/trading.js');

const at = (day, hhmm) => T.istToMs(day, hhmm);
const DAY = '2026-10-19';   // Monday, the skills' RELIANCE example day
function bar(day, time, o, h, l, c, v) { return { t: at(day, time) / 1000, d: day, time, o, h, l, c, v }; }
// RELIANCE 2026-10-19 shaped like the SKILL.md example: range 1,207.30-1,223.40, 9:30-9:40 closes 1215.00 / 1218.80 / 1221.80,
// the 9:45 bar closes 1227.80 (9:50 AM) on 1.52x the range's average volume (the 9:15 bar books 0, as on Yahoo).
const RELIANCE = [
  ['09:15', 1215, 1223.4, 1212, 1218, 0], ['09:20', 1218, 1220, 1210, 1212, 90000], ['09:25', 1212, 1214, 1207.3, 1213, 60000],
  ['09:30', 1213, 1216, 1211, 1215, 50000], ['09:35', 1215, 1219, 1214, 1218.8, 40000], ['09:40', 1218.8, 1224, 1218, 1221.8, 70000],
  ['09:45', 1221.8, 1229, 1221, 1227.8, 114000], ['09:50', 1227.8, 1230, 1225, 1226, 30000],
].map((r) => bar(DAY, ...r));

// synthetic 5-minute history (also used to cross-check the port against timemachine.py itself)
function mk(seed) { let a = seed; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function history() {
  const rnd = mk(7); const sessions = []; let d = '2026-07-20'; let p = 1200;
  while (sessions.length < 30) {
    if (T.isTradingDay(d)) {
      const bars = [];
      for (let i = 0; i < 75; i++) {
        if (rnd() < 0.02 && i > 0) continue;
        const o = p; const c = +(p * (1 + (rnd() - 0.5) * 0.006)).toFixed(2);
        const h = +(Math.max(o, c) * (1 + rnd() * 0.002)).toFixed(2); const l = +(Math.min(o, c) * (1 - rnd() * 0.002)).toFixed(2);
        const m = 555 + 5 * i; const tm = String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(m % 60).padStart(2, '0');
        bars.push(bar(d, tm, o, h, l, c, 1000)); p = c;
      }
      sessions.push(bars);
    }
    d = T.addDays(d, 1);
  }
  return sessions;
}
const HIST = history();

/* ---------- calendar and clock ---------- */

test('calendar: 2026 holidays, weekends, next/prev trading day, 2027 not published', () => {
  assert.equal(T.isTradingDay('2026-10-20'), false, 'Dussehra');
  assert.equal(T.holidayName('2026-10-20'), 'Dussehra');
  assert.equal(T.holidayName('2026-12-25'), 'Christmas');
  assert.equal(T.isTradingDay('2026-12-26'), false, 'Saturday');
  assert.equal(T.isTradingDay('2026-10-19'), true);
  assert.equal(T.nextTradingDay('2026-10-19'), '2026-10-21', 'skips Dussehra');
  assert.equal(T.nextTradingDay('2026-12-24'), '2026-12-28', 'skips Christmas and the weekend');
  assert.equal(T.prevTradingDay('2026-10-21'), '2026-10-19');
  assert.equal(T.prevTradingDay('2026-12-28'), '2026-12-24');
  assert.equal(T.NSE_HOLIDAYS.length, 20);
  assert.ok(T.NSE_HOLIDAYS.every((h) => /^2026-\d\d-\d\d$/.test(h.date) && h.name));
  assert.equal(T.NSE_2027_PUBLISHED, false); assert.deepEqual(T.NSE_HOLIDAYS_2027, []);
  assert.equal(T.calendarKnown('2027-01-26'), false);
  assert.equal(T.isTradingDay('2027-01-26', ['2027-01-26']), false, 'extra holidays can be passed in');
});

test('ist(): from the epoch, not the machine zone', () => {
  const z = T.ist(Date.UTC(2026, 9, 19, 4, 20));     // 04:20 UTC = 09:50 IST
  assert.deepEqual([z.day, z.hhmm, z.minutes, z.weekday], ['2026-10-19', '09:50', 590, 1]);
  assert.equal(T.ist(new Date('2026-10-19T18:45:00Z')).day, '2026-10-20', 'past midnight IST');
});

test('marketStatus: phases, CAS vs non-CAS close and flat-by, holidays', () => {
  const s = (hm, o) => T.marketStatus(at(DAY, hm), o);
  assert.equal(s('08:30').state, 'before-open');
  assert.equal(s('09:05').state, 'pre-open');
  assert.match(s('09:05').label, /09:05-09:10/);
  assert.equal(T.marketStatus(at('2026-09-01', '09:09')).label, 'Pre-open: pre-open matching done, the normal session opens at 09:15', 'before 2026-09-07 pre-open is 09:00-09:08');
  assert.equal(s('10:00').state, 'open');
  assert.equal(s('15:20').state, 'closing-auction');
  assert.equal(s('15:20', { cas: false }).state, 'open', 'a non-CAS stock trades to 15:30');
  assert.equal(s('15:45').state, 'closed');
  const cas = s('10:00'), non = s('10:00', { cas: false });
  assert.deepEqual([cas.sessionClose, cas.flatBy, cas.squareOff], ['15:15', '15:00', '15:12']);
  assert.deepEqual([non.sessionClose, non.flatBy, non.squareOff], ['15:30', '15:10', '15:25']);
  assert.equal(T.marketStatus(at('2026-07-20', '10:00')).sessionClose, '15:30', 'no CAS before 2026-08-03');
  assert.equal(cas.lastSession, DAY); assert.equal(s('09:05').lastSession, '2026-10-16'); assert.equal(s('09:05').nextOpen, DAY + ' 09:15');
  const hol = T.marketStatus(at('2026-10-20', '10:00'));
  assert.equal(hol.state, 'holiday'); assert.equal(hol.holiday, 'Dussehra'); assert.equal(hol.nextOpen, '2026-10-21 09:15');
  const xmas = T.marketStatus(at('2026-12-25', '11:00'));
  assert.equal(xmas.state, 'holiday'); assert.equal(xmas.nextOpen, '2026-12-28 09:15'); assert.equal(xmas.lastSession, '2026-12-24');
  assert.equal(T.marketStatus(at('2026-12-26', '11:00')).state, 'weekend');
  assert.equal(T.marketStatus(at('2027-01-04', '10:00')).calendarKnown, false);
});

/* ---------- ticks ---------- */

test('ticks: the NSE table and float-safe rounding', () => {
  assert.deepEqual([249.99, 250, 999.95, 1000, 4999.9, 5000, 10000, 20000].map((p) => T.tickSize(p)), [0.01, 0.05, 0.05, 0.10, 0.10, 0.50, 1, 5]);
  assert.equal(T.roundDownTick(1215.35, 0.1), 1215.30);
  assert.equal(T.roundDownTick(1215.35), 1215.30, 'tick from the table');
  assert.equal(T.roundDownTick(1215.3, 0.1), 1215.3, 'a price on the grid stays (121529.99999 in floats)');
  assert.equal(T.roundUpTick(1215.31, 0.1), 1215.4);
  assert.equal(T.roundUpTick(1215.4, 0.1), 1215.4);
  assert.equal(T.roundTick(0.1 + 0.2, 0.01), 0.3);
  assert.equal(T.roundTick(1227.85), 1227.9, 'nearest rounds half up');
  assert.equal(T.roundDownTick(600.07), 600.05);
  assert.equal(T.roundDownTick(11056.9), 11056);
  assert.ok(T.onTick(1215.3, 0.1) && !T.onTick(1215.35, 0.1));
  assert.equal(T.pyRound(2.675, 2), 2.67); assert.equal(T.pyRound(0.125, 2), 0.12); assert.equal(T.pyRound(-0.0615, 3), -0.061);
});

/* ---------- opening range and entry ---------- */

test('openingRange: the 09:15, 09:20 and 09:25 bars', () => {
  const r = T.openingRange(RELIANCE, { day: DAY });
  assert.deepEqual([r.high, r.low, r.mid, r.bars, r.expected, r.complete, r.from, r.to], [1223.4, 1207.3, 1215.35, 3, 3, true, '09:15', '09:30']);
  const forming = T.openingRange(RELIANCE, { day: DAY, now: at(DAY, '09:27') });
  assert.equal(forming.bars, 2); assert.equal(forming.complete, false);
});

test('entryCheck: the SKILL.md RELIANCE example, waiting then triggered', () => {
  const w = T.entryCheck(RELIANCE, { now: at(DAY, '09:47') });
  assert.equal(w.status, 'waiting');
  assert.equal(w.reason, 'last close ₹1,221.80 (9:40 bar), ₹1.60 under the range high ₹1,223.40 (-0.13%)');
  assert.deepEqual(w.forming, { barStart: '09:45', price: 1227.8, closes: '9:50 AM' }, 'the forming bar is not counted');
  assert.equal(w.gapPct, -0.13);
  const t = T.entryCheck(RELIANCE, { now: at(DAY, '09:50') });
  assert.equal(t.status, 'triggered');
  assert.deepEqual([t.trigger.time, t.trigger.barStart, t.trigger.barIndex, t.trigger.price, t.trigger.volX, t.trigger.pctOver], ['09:50', '09:45', 6, 1227.8, 1.52, 0.36]);
  assert.deepEqual([t.or.high, t.or.low, t.level], [1223.4, 1207.3, 1223.4]);
  assert.match(t.text, /TRIGGERED 9:50 AM at ₹1,227.80: the 9:45 bar \(bar 6\) closed above the range high ₹1,223.40 \(\+0.36%\)/);
  assert.equal(T.entryCheck(RELIANCE, { now: at(DAY, '09:50'), minVolumeX: 1.5 }).status, 'triggered', 'zero-volume 09:15 bar left out of the average');
  assert.equal(T.entryCheck(RELIANCE, { now: at(DAY, '09:50'), minVolumeX: 1.6 }).status, 'waiting');
});

test('entryCheck: phases, wick above, close at the level, first trigger only, replay', () => {
  assert.equal(T.entryCheck(RELIANCE, { now: at(DAY, '09:10') }).status, 'not-open');
  assert.equal(T.entryCheck(RELIANCE, { now: at(DAY, '09:25') }).status, 'forming');
  // the 9:40 bar's high (1224) pokes above 1223.40 but it closes at 1221.80: not a trigger
  assert.equal(T.entryCheck(RELIANCE, { now: at(DAY, '09:46') }).status, 'waiting');
  // a close exactly at the level is not above it
  const eq = RELIANCE.map((b) => (b.time === '09:45' ? Object.assign({}, b, { c: 1223.4 }) : b)).filter((b) => b.time !== '09:50');
  assert.equal(T.entryCheck(eq, { now: at(DAY, '09:55') }).status, 'waiting');
  // the first close above wins, later ones do not reset it
  const later = RELIANCE.concat([bar(DAY, '09:55', 1226, 1240, 1225, 1235, 9000)]);
  assert.equal(T.entryCheck(later, { now: at(DAY, '10:30') }).trigger.time, '09:50');
  // a level setup
  const lv = T.entryCheck(RELIANCE, { setup: 'level', level: 1220, now: at(DAY, '10:00') });
  assert.equal(lv.trigger.time, '09:45', 'the 9:40 bar closes 1221.80 > 1220 at 9:45, after no_entries_before');
  // replay after the close: the trigger is still reported
  assert.equal(T.entryCheck(RELIANCE, { now: at(DAY, '16:00') }).status, 'triggered');
  assert.equal(T.entryCheck(RELIANCE, { day: DAY, now: at('2026-12-25', '12:00') }).trigger.price, 1227.8, 'a past session by day');
  // no breakout all day -> expired
  const flat = RELIANCE.slice(0, 6);
  const ex = T.entryCheck(flat, { now: at(DAY, '15:40') });
  assert.equal(ex.status, 'expired');
  assert.match(ex.reason, /no close above the range high ₹1,223.40 by 14:45, the last time for a new entry; continuous trading ended at 15:15 \(CAS stock\)/);
  assert.equal(T.entryCheck(flat, { now: at(DAY, '14:50') }).status, 'expired');
  // holiday
  const h = T.entryCheck(RELIANCE, { now: at('2026-10-20', '10:00') });
  assert.equal(h.status, 'closed'); assert.equal(h.nextOpen, '2026-10-21 09:15');
  // empty bars (no close) are skipped, never fatal
  const gap = RELIANCE.concat([{ t: at(DAY, '09:55') / 1000, o: null, h: null, l: null, c: null, v: 0 }]);
  assert.equal(T.entryCheck(gap, { now: at(DAY, '10:05') }).trigger.time, '09:50');
});

/* ---------- exit ---------- */

test('exitPlan: the SKILL.md RELIANCE numbers', () => {
  const p = T.exitPlan({ entry: 1227.80, or: { high: 1223.40, low: 1207.30 } });
  assert.equal(p.ok, true);
  assert.deepEqual([p.stop, p.risk, p.target1R, p.target, p.rr, p.tick], [1215.30, 12.50, 1240.30, 1252.80, 2, 0.1]);
  assert.match(p.stopDetail, /₹1,215.35, rounded down to the ₹0.10 tick/);
  const one = T.exitPlan({ entry: 1227.80, or: { high: 1223.40, low: 1207.30 }, targetR: 1 });
  assert.deepEqual([one.target, one.rr, one.riskPct], [1240.30, 1, 1.02]);
  const atr = T.exitPlan({ entry: 1227.80, stopMode: 'atr', atr: 7.4572, atrMult: 1.5, atrBars: 7 });
  assert.equal(atr.stop, 1216.60, 'atr:1.5 on the SKILL.md ATR of 7.4572');
  assert.equal(T.exitPlan({ entry: 1227.8, stopMode: 'low', or: { high: 1223.4, low: 1207.3 } }).stop, 1207.3);
  assert.equal(T.exitPlan({ entry: 1227.8, stopMode: 'pct', stopValue: 1 }).stop, 1215.5);
});

test('exitPlan: refusals and warnings, as exit.py words them', () => {
  const above = T.exitPlan({ entry: 1227.8, stopMode: 'price', stopValue: 1230 });
  assert.equal(above.ok, false); assert.match(above.errors[0], /at or above the entry/);
  const tight = T.exitPlan({ entry: 1227.8, stopMode: 'price', stopValue: 1227.5 });
  assert.match(tight.errors[0], /too tight to survive the spread/, '0.30 is under 0.05% of 1227.80 (0.61)');
  const circ = T.exitPlan({ entry: 1227.8, stopMode: 'price', stopValue: 1100, lowerCircuit: 1150 });
  assert.match(circ.errors[0], /below today's lower circuit/);
  assert.match(T.exitPlan({ entry: 1227.8, stopMode: 'price', stopValue: 1215.3, targetPrice: 1220 }).errors[0], /at or below the entry/);
  const fb = T.exitPlan({ entry: 1227.8, or: { high: 1223.4, low: 1207.3 }, day: DAY, flatBy: '15:20' });
  assert.equal(fb.flatBy, '15:00'); assert.match(fb.warnings[0], /moved to 15:00/);
  assert.equal(T.exitPlan({ entry: 1227.8, or: { high: 1223.4, low: 1207.3 }, day: DAY, cas: false }).flatBy, '15:10');
  assert.match(T.exitPlan({ entry: 1227.8, or: { high: 1223.4, low: 1207.3 }, day: DAY, entryTime: '15:05' }).errors[0], /no time left/);
  assert.match(T.exitPlan({ entry: 1227.8, or: { high: 1223.4, low: 1207.3 }, targetR: 0.5 }).warnings[0], /under your min_reward_risk 1/);
});

/* ---------- charges and sizing ---------- */

test('zerodhaCharges: the SKILL.md round trip at the stop (30 shares)', () => {
  const c = T.zerodhaCharges({ buyValue: 30 * 1227.8, sellValue: 30 * 1215.3 });
  assert.deepEqual(c, { brokerage: 21.99, stt: 9.11, exchange: 2.18, sebi: 0.07, stamp: 1.11, gst: 4.36, total: 38.82 });
  const big = T.zerodhaCharges({ buyValue: 200000, sellValue: 200000 });
  assert.equal(big.brokerage, 40, '₹20 cap per order');
  const cnc = T.zerodhaCharges({ buyValue: 100000, sellValue: 100000, product: 'CNC' });
  assert.deepEqual([cnc.brokerage, cnc.stt, cnc.stamp], [0, 200, 15]);
  assert.equal(T.zerodhaCharges({ buyValue: 100000, sellValue: 100000, exchange: 'BSE' }).exchange, 7.5);
});

test('sizePosition: the SKILL.md example, position cap decides 30 shares', () => {
  const s = T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1240.3, budget: 50000 });
  assert.equal(s.ok, true);
  assert.equal(s.qty, 30); assert.equal(s.decidedBy, 'position cap');
  assert.deepEqual(s.limits.map((l) => [l.key, l.label, l.maxQty]), [['maxLoss', 'max loss', 36], ['positionCap', 'position cap', 30], ['maxOrder', 'max order', 32], ['cash', 'cash', 36]]);
  assert.equal(s.charges.total, 38.82); assert.equal(s.lossAtStop, 413.82); assert.equal(s.value, 36834);
  assert.equal(T.lossAtStop(36, 1227.8, 1215.3).loss, 496.58); assert.equal(T.lossAtStop(37, 1227.8, 1215.3).loss, 510.38);
  assert.ok(s.gainAtTarget < 30 * 12.5 && s.gainAtTarget > 300, 'net of the round trip at the target');
});

test('sizePosition: max loss decides, a fresh higher price shrinks it, refusals', () => {
  const big = T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1252.8, budget: 500000, maxOrder: 400000 });
  assert.equal(big.qty, 36); assert.equal(big.decidedBy, 'max loss');
  const ran = T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1252.8, budget: 500000, maxOrder: 400000, price: 1232.8 });
  assert.equal(ran.entryFrom, 'price'); assert.ok(ran.qty < 36, 'risk measured from the higher price');
  assert.equal(T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1252.8, budget: 500000, maxOrder: 400000, price: 1200 }).entryFrom, 'plan');
  const one = T.sizePosition({ entry: 1227.8, stop: 700, target: 2300, budget: 50000 });
  assert.equal(one.qty, 0); assert.match(one.refusal, /one share loses .* more than your ₹500 max loss per trade/);
  assert.match(T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1230, budget: 50000 }).refusal, /reward:risk 0.18 .* under your minimum 1/);
  assert.match(T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1240.3, budget: 50000, series: 'BE' }).errors[0], /trade-to-trade/);
  assert.equal(T.sizePosition({ entry: 1227.8, stop: 1215.3, target: 1240.3, budget: 50000, cash: 20000 }).decidedBy, 'cash');
});

/* ---------- risk ---------- */

const ORDER = { symbol: 'RELIANCE', qty: 30, entry: 1227.8, stop: 1215.3, target: 1240.3, series: 'EQ', now: at(DAY, '09:50') };
const blockedBy = (o, cfg, day) => { const r = T.riskCheck(Object.assign({}, ORDER, o), Object.assign({}, T.DEFAULT_RISK_CONFIG, cfg), day || {}); return { r, rules: r.checks.filter((c) => !c.ok).map((c) => c.rule) }; };

test('riskCheck: the SKILL.md RELIANCE order passes', () => {
  const r = T.riskCheck(ORDER, T.DEFAULT_RISK_CONFIG, { trades: 0 });
  assert.equal(r.pass, true, r.blocked.join('; '));
  assert.deepEqual([r.maxLoss, r.charges.total, r.rr, r.risk], [413.82, 38.82, 1, 12.5]);
  assert.match(r.text, /max loss ₹413.82 incl. ₹38.82 charges \(limit ₹500\), reward:risk 1.00 \(min 1\)/);
  assert.equal(T.DEFAULT_RISK_CONFIG.max_daily_loss_inr, 1500); assert.equal(T.DEFAULT_RISK_CONFIG.max_trades_per_day, 3);
});

test('riskCheck: each rule blocks with its reason', () => {
  const cases = [
    [{ stop: null }, {}, null, 'stop', /no stop\. Every entry needs one/],
    [{ stop: 1230 }, {}, null, 'stop', /must be below the entry/],
    [{ qty: 37 }, { max_position_pct: 100 }, null, 'loss', /37 shares x 12.50 risk a share = ₹462.50 \+ .* over your ₹500 max loss per trade/],
    [{ qty: 30, freshPrice: 1240 }, {}, null, 'loss', /risk a share/],
    [{ target: 1230 }, {}, null, 'reward:risk', /0.18 .* under your minimum 1/],
    [{ target: null }, {}, null, 'reward:risk', /no target/],
    [{}, {}, { riskUsed: 1241.46 }, 'daily loss', /₹1,241.46 already at risk today plus ₹413.82 for this one = ₹1,655.28, over your ₹1,500/],
    [{}, {}, { trades: 3 }, 'trades', /your limit is 3 a day/],
    [{ now: at(DAY, '09:20') }, {}, null, 'window', /no new entries before 09:30/],
    [{ now: at(DAY, '14:50') }, {}, null, 'window', /no new entries after 14:45/],
    [{ now: at('2026-10-20', '10:00') }, {}, null, 'window', /market is closed today \(NSE holiday: Dussehra/],
    [{ now: at(DAY, '15:13') }, {}, null, 'square-off', /at or after Zerodha's 15:12 MIS auto square-off/],
    [{ flatBy: '15:20' }, {}, null, 'flat-by', /at or after Zerodha's 15:12/],
    [{ series: 'BE' }, {}, null, 'series', /trade-to-trade/],
    [{ band: 5, prevClose: 1172 }, {}, null, 'circuit', /within 1% of the upper circuit 1230.60/],
    [{ upperCircuit: 1227.8, lowerCircuit: 1100 }, {}, null, 'circuit', /at today's upper circuit/],
    [{}, { blocked: ['RELIANCE'] }, null, 'blocked', /on your blocked list/],
    [{ qty: 33 }, { max_position_pct: 100, max_loss_per_trade_inr: 1000 }, null, 'size', /over your ₹40,000 max order/],
    [{ qty: 39 }, { max_order_inr: 100000, max_loss_per_trade_inr: 1000, max_position_pct: 100 }, null, 'cash', /under your 10% buffer/],
    [{ qty: 31 }, {}, null, 'position', /over your 75% cap/],
    [{}, {}, { placedSymbols: ['RELIANCE'] }, 'duplicate', /already placed today/],
    [{}, {}, { trades: 0, orders: 10 }, 'daily limit', /your limit is 10 a day/],
    [{ symbol: 'NIFTY26OCTFUT' }, {}, null, 'asset', /future or an option/],
    [{ side: 'SELL' }, {}, null, 'short', /short selling is off/],
    [{ qty: 2.5 }, {}, null, 'format', /whole number of shares/],
  ];
  for (const [o, cfg, day, rule, rx] of cases) {
    const { r, rules } = blockedBy(o, cfg, day);
    assert.equal(r.pass, false, JSON.stringify(o) + ' should block');
    assert.ok(rules.includes(rule), `${JSON.stringify(o)} -> ${rules.join(',')} (wanted ${rule})`);
    assert.ok(r.blocked.some((t) => rx.test(t)), `${rule}: ${r.blocked.join(' | ')}`);
  }
  // CAS close: a CAS stock cannot be entered after 15:15 even with the window off
  assert.ok(blockedBy({ now: at(DAY, '15:16'), product: 'CNC' }, { no_entries_after: null, no_entries_before: null }).r.blocked.some((t) => /closing auction/.test(t)));
});

/* ---------- time machine ---------- */

test('monteCarlo: deterministic with a seed, odds sum to 1, matches timemachine.py', () => {
  const plan = { sessions: HIST, entry: 1227.8, stop: 1215.3, target: 1240.3, entryTime: '09:50', day: DAY, n: 3000, seed: 19 };
  const a = T.monteCarlo(plan), b = T.monteCarlo(plan), c = T.monteCarlo(Object.assign({}, plan, { seed: 20 }));
  assert.deepEqual([a.pTarget, a.pStop, a.pFlat, a.avgR], [b.pTarget, b.pStop, b.pFlat, b.avgR], 'same seed, same numbers');
  assert.notDeepEqual([a.targetFirst, a.stopFirst, a.flat], [c.targetFirst, c.stopFirst, c.flat], 'another seed, other draws');
  assert.equal(a.targetFirst + a.stopFirst + a.flat, 3000);
  assert.ok(Math.abs(a.pTarget + a.pStop + a.pFlat - 1) < 1e-3);
  // the same data through india-timemachine's simulate() (Python random.Random(19)) gave exactly these
  assert.deepEqual([a.pTarget, a.pStop, a.pFlat, a.pGreen, a.avgR, a.avgRNet, a.medianClose, a.p5Close, a.p95Close],
    [0.4367, 0.4407, 0.1227, 0.4993, -0.003, -0.107, 1228.6, 1201.83, 1257.05]);
  assert.deepEqual([a.until, a.barsLeft, a.qty, a.chargesRoundTrip, a.chargesR, a.poolSessions, a.filledBars], ['15:00', 62, 40, 52.08, 0.104, 30, 45]);
  assert.match(a.verdict, /^Close to a coin flip/);
  assert.throws(() => T.monteCarlo(Object.assign({}, plan, { sessions: HIST.slice(0, 10) })), /at least 20/);
});

test('replay: every past session where the ORB fired, as timemachine.py history_replay', () => {
  const h = T.replay({ sessions: HIST, day: DAY, targetR: 1 });
  assert.deepEqual([h.sessions, h.triggered, h.target, h.stop, h.flat, h.avgR, h.avgRNet], [30, 20, 9, 10, 1, -0.061, -0.263]);
  assert.deepEqual(h.trades[0], { day: '2026-07-20', entryTime: '09:55', entry: 1202.4, stop: 1198.7, target: 1206.1, outcome: 'target', exitTime: '10:00', exitPrice: 1206.1, r: 1, qty: 135, rNet: 0.79 });
  assert.ok(h.trades.every((t) => ['target', 'stop', 'flat'].includes(t.outcome)));
});

/* ---------- scanner ---------- */

test('scanDaily: 20-day breakout, reclaim, oversold, oversold bounce; filters', () => {
  const days = []; let d = '2026-08-03';
  while (days.length < 40) { if (T.isTradingDay(d)) days.push(d); d = T.addDays(d, 1); }
  const series = (closes) => closes.map((c, i) => ({ d: days[i], c, v: 1e6 }));
  const up = series(Array.from({ length: 40 }, (_, i) => (i < 39 ? 100 + (i % 5) : 110)));
  const hits = T.scanDaily(up);
  assert.ok(hits.find((h) => h.setup === 'breakout_20d' && h.level === 104 && h.label === '20-day closing-high breakout'));
  const down = series(Array.from({ length: 40 }, (_, i) => 200 - i * 3));
  assert.ok(T.scanDaily(down).some((h) => h.setup === 'oversold' && /RSI 14 \(Wilder\) .*under 30/.test(h.detail)));
  const bounce = series(Array.from({ length: 40 }, (_, i) => (i < 39 ? 200 - i * 3 : 90)));
  assert.ok(T.scanDaily(bounce).some((h) => h.setup === 'oversold_bounce'));
  const reclaim = series(Array.from({ length: 40 }, (_, i) => (i < 38 ? 100 : i === 38 ? 95 : 101)));
  assert.ok(T.scanDaily(reclaim).some((h) => h.setup === 'reclaim_ma20'));
  assert.equal(T.scanDaily(up.slice(0, 29)).skipped, 'short', '30 daily bars needed');
  assert.equal(T.scanDaily(up, { minPrice: 200 }).skipped, 'illiquid');
  assert.equal(T.scanDaily(up, { series: 'BE' }).skipped, 't2t');
  // today's bar is left out until the 15:30 close
  assert.equal(T.scanDaily(up, { now: at(days[39], '11:00') }).some((h) => h.setup === 'breakout_20d'), false);
});

test('scanOrb and NIFTY50', () => {
  const r = T.scanOrb(RELIANCE, { now: at(DAY, '10:00') });
  assert.equal(r.usable, true);
  assert.deepEqual([r.hit.at, r.hit.price, r.hit.orHigh, r.hit.orLow, r.hit.pctOver], ['9:50 AM', 1227.8, 1223.4, 1207.3, 0.36]);
  const holed = RELIANCE.filter((b) => !['09:30', '09:35', '09:40', '09:50'].includes(b.time));
  assert.equal(T.scanOrb(holed, { now: at(DAY, '10:00') }).usable, false, 'more than 3 empty bars');
  assert.equal(T.NIFTY50.length, 50); assert.equal(new Set(T.NIFTY50).size, 50);
  assert.ok(T.NIFTY50.includes('RELIANCE') && T.NIFTY50.includes('M&M') && T.NIFTY50.includes('MAXHEALTH'));
  assert.ok(T.NIFTY50_AS_OF);
});

/* ---------- news and insiders ---------- */

test('tagNews: NSE announcement tags and headline keywords', () => {
  const f = T.tagNews('Outcome of Board Meeting - Financial Results for the quarter ended September 30, 2026 and dividend');
  assert.deepEqual(f.tags, ['results', 'board meeting', 'dividend/bonus/split']); assert.equal(f.important, true);
  assert.deepEqual(T.tagNews('Resignation of Chief Financial Officer (CFO)').tags, ['management']);
  assert.ok(T.tagNews('SEBI order in the matter of XYZ').tags.includes('regulatory'));
  assert.deepEqual(T.tagNews('Credit Rating reaffirmed by CRISIL').tags, ['rating']);
  assert.ok(T.tagNews('Acquisition of 51% stake in ABC Ltd').tags.includes('deal'));
  const r = T.tagNews('Trading Window closure intimation');
  assert.equal(r.routine, true); assert.equal(r.important, false);
  assert.deepEqual(T.tagNews('Reliance Q2 net profit rises 9%; Jefferies raises target price', { kind: 'headline' }).tags, ['results', 'analyst']);
  assert.deepEqual(T.tagNews('sebi probe', { kind: 'headline' }).tags.includes('regulatory'), true, 'probe matches; headline keywords are case-sensitive like news.py');
  assert.equal(T.tagNews('sebi', { kind: 'headline' }).tags.length, 0);
});

test('insiders: deals, churn, name matching and PIT lag', () => {
  const rows = [
    { 'Date': '23-OCT-2026', 'Symbol': 'SWIGGY', 'Client Name': 'GRAVITON RESEARCH CAPITAL LLP', 'Buy/Sell': 'BUY', 'Quantity Traded': '14404126', 'Trade Price / Wght. Avg. Price': '184.20' },
    { 'Date': '23-OCT-2026', 'Symbol': 'SWIGGY', 'Client Name': 'GRAVITON RESEARCH CAPITAL LLP', 'Buy/Sell': 'SELL', 'Quantity Traded': '14404126', 'Trade Price / Wght. Avg. Price': '184.21' },
    { 'Date': '23-OCT-2026', 'Symbol': 'TONBO', 'Client Name': 'YALI DEEPTECH FUND I', 'Buy/Sell': 'SELL', 'Quantity Traded': '2400000', 'Trade Price / Wght. Avg. Price': '1069.22' },
  ];
  const d = T.classifyDeal(rows[2]);
  assert.deepEqual([d.date, d.symbol, d.action, d.shares, d.valueInr], ['2026-10-23', 'TONBO', 'sell', 2400000, 2566128000]);
  const s = T.summariseInsiders(rows);
  assert.equal(s.deals.filter((r) => r.sameDayBothSides).length, 2, 'bought and sold the same day: trading');
  assert.match(s.lines.join('\n'), /trading, not a position/);
  assert.equal(T.nameMatch('MUKUL MAHAVIR AGRAWAL', 'mukul agarwal'), true);
  assert.equal(T.nameMatch('ASHISH RAMESHCHANDRA KACHOLIA', 'kacholia'), true);
  assert.equal(T.nameMatch('VIJAY KISHANLAL KEDIA', 'kacholia'), false);
  assert.equal(T.summariseInsiders(rows, { investors: ['yali'] }).deals.length, 1);
  const p = T.classifyPit({ symbol: 'RELIANCE', acqName: 'Shaila  Narayan', personCategory: 'Immediate relative', secType: 'Equity Shares', tdpTransactionType: 'Buy', acqMode: 'Off Market', secAcq: '3120', secVal: '4430088', acqfromDt: '13-Feb-2026', acqtoDt: '13-Feb-2026', date: '18-Feb-2026 19:06' });
  assert.deepEqual([p.who, p.action, p.mode, p.lagDays, p.lagTradingDays, p.late], ['Shaila Narayan', 'buy', 'off-market', 5, 3, false], 'the SKILL.md row: 5 days, 3 trading days later (2026-02-15 is a holiday)');
  assert.equal(T.classifyPit({ tdpTransactionType: 'Pledge', acqMode: 'Pledge Creation', secVal: '0' }).action, 'pledge created');
});
