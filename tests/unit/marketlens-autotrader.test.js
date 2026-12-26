// MarketLens auto trader: algos, sizing inside a ₹5,000 account, next-bar fills, flat-by, the daily loss limit,
// no look-ahead (a partial run makes the same early decisions as the full day), and the multi-day account.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../16-marketlens/autotrader.js');

const at = (day, hhmm) => Date.parse(day + 'T' + hhmm + ':00+05:30') / 1000;
/** 5-minute bars from closes: open = previous close, a small wick each side, volume 1000 (0 on the first bar, as Yahoo does)
 *  and 2000 on the 09:45 and 10:10 bars, where the test breakouts happen (ORB wants 1.2x the usual volume). */
function mk(day, closes, opts = {}) {
  let prev = opts.open != null ? opts.open : closes[0];
  return closes.map((c, i) => {
    const o = prev, h = Math.max(o, c) + (opts.wick != null ? opts.wick : 0.05), l = Math.min(o, c) - (opts.wick != null ? opts.wick : 0.05);
    prev = c;
    return { t: at(day, '09:15') + i * 300, o, h: +h.toFixed(2), l: +l.toFixed(2), c, v: i ? (opts.vol ? opts.vol(i) : (i === 6 || i === 11 ? 2000 : 1000)) : 0 };
  });
}
const flat = (n, x) => Array.from({ length: n }, () => x);
const D = '2026-12-24';
// a range 100-101 for 09:15-09:30, quiet, a close above 101 at the 09:45 bar, then a climb that reaches 2R
const breakout = mk(D, [100.5, 100.9, 100.2, 100.6, 100.7, 100.8, 101.4, 101.6, 101.9, 102.3, 102.6, 103.0, 103.2].concat(flat(62, 103.2)));
const cfgOnlyOrb = { algos: { trend: false, orb: true, vwap: false, burst: false } };

test('ORB long: signal on the bar close, fill at the next bar open, target inside a later bar, cash goes up by the net', () => {
  const r = A.runDay({ day: D, barsBySym: { AAA: breakout }, startCash: 5000, cfg: cfgOnlyOrb });
  assert.equal(r.trades.length, 1);
  const t = r.trades[0];
  assert.equal(t.algo, 'orb'); assert.equal(t.side, 'BUY');
  assert.equal(t.signalAt, '09:50', 'the 09:45 bar closes at 09:50');
  assert.equal(t.entry, 101.41, 'next bar opens at 101.40, plus one tick (0.01 under ₹250) slippage');
  assert.equal(t.exitType, 'target');
  assert.ok(t.qty >= 1 && t.qty * Math.abs(t.entry - t.stop) <= 50 + 1, 'risk about 1% of ₹5,000 = ₹50');
  assert.equal(r.endCash, Math.round((5000 + t.net) * 100) / 100);
  assert.ok(t.net > 0 && t.charges > 0);
  assert.ok(r.complete && r.log.some(l => /SIGNAL AAA ORB long/.test(l.text)) && r.log.some(l => /^WIN AAA/.test(l.text)));
});
test('no look-ahead: a run cut off mid-session makes exactly the same early decisions', () => {
  const full = A.runDay({ day: D, barsBySym: { AAA: breakout }, startCash: 5000, cfg: cfgOnlyOrb });
  const cut = breakout.slice(0, 8);                                // up to the 09:50 bar (forming) only
  const part = A.runDay({ day: D, barsBySym: { AAA: cut }, startCash: 5000, cfg: cfgOnlyOrb, partial: true });
  assert.equal(part.complete, false); assert.equal(part.lastBarTime, '09:50');
  assert.equal(part.pending.length, 1, 'the signal is there, the fill waits for the next bar');
  assert.equal(part.pending[0].id, full.trades[0].id);
  const again = A.runDay({ day: D, barsBySym: { AAA: breakout }, startCash: 5000, cfg: cfgOnlyOrb });
  assert.deepEqual(again.trades, full.trades, 'same bars, same trades');
});
test('sizing: a stock dearer than the free cash is skipped with the reason; shorts can be switched off', () => {
  const pricey = mk(D, [9000, 9030, 8990, 9010, 9015, 9020, 9080, 9100].concat(flat(67, 9100)), { wick: 5 });
  const r = A.runDay({ day: D, barsBySym: { BIG: pricey }, startCash: 5000, cfg: cfgOnlyOrb });
  assert.equal(r.trades.length, 0);
  assert.ok(r.log.some(l => /BIG ORB long skipped: one share costs 9080\.00, more than the 1667 free for one trade/.test(l.text)), 'a third of the cash per trade (3 slots)');
  const down = mk(D, [100.5, 100.9, 100.2, 100.4, 100.3, 100.2, 99.6, 99.3, 99.0, 98.6, 98.2].concat(flat(64, 98.2)));
  assert.equal(A.runDay({ day: D, barsBySym: { DN: down }, startCash: 5000, cfg: { algos: cfgOnlyOrb.algos, shorts: false } }).trades.length, 0);
  const sh = A.runDay({ day: D, barsBySym: { DN: down }, startCash: 5000, cfg: cfgOnlyOrb });
  assert.equal(sh.trades[0].side, 'SELL'); assert.ok(sh.trades[0].net > 0, 'the short makes money on the fall');
});
test('ORB filters: a breakout on ordinary volume is ignored, and a stock that already lost today is not traded again', () => {
  const quiet = mk(D, [100.5, 100.9, 100.2, 100.6, 100.7, 100.8, 101.4, 101.6].concat(flat(67, 101.6)), { vol: () => 1000 });
  assert.equal(A.runDay({ day: D, barsBySym: { AAA: quiet }, startCash: 5000, cfg: cfgOnlyOrb }).trades.length, 0);
  // long stopped out, then a short signal on the same stock later: refused
  const whip = mk(D, [100.5, 100.9, 100.2, 100.6, 100.7, 100.8, 101.4, 100.4, 100.3, 100.2, 100.2, 99.5].concat(flat(63, 99.5)));
  const r = A.runDay({ day: D, barsBySym: { W: whip }, startCash: 5000, cfg: cfgOnlyOrb });
  assert.equal(r.trades.length, 1); assert.equal(r.trades[0].exitType, 'stop');
  assert.ok(r.log.some(l => /W ORB short skipped: W already lost once today/.test(l.text)));
});
test('flat-by: a trade that never hits stop or target is closed at 15:10', () => {
  const drift = mk(D, [100.5, 100.9, 100.2, 100.6, 100.7, 100.8, 101.3].concat(flat(68, 101.35)));
  const r = A.runDay({ day: D, barsBySym: { AAA: drift }, startCash: 5000, cfg: cfgOnlyOrb });
  assert.equal(r.trades[0].exitType, 'flat');
  assert.ok(r.trades[0].events.some(e => /^15:10:00 Flat-by time/.test(e)));
});
test('daily loss limit stops new trades after the day is down 3%', () => {
  // three stocks break out at 09:45 and all fall to their stops; with a 1% loss limit the later signal is refused
  const loser = mk(D, [100.5, 100.9, 100.2, 100.6, 100.7, 100.8, 101.4, 100.4, 100.0].concat(flat(66, 100)));
  const late = mk(D, [50.2, 50.4, 50.0, 50.2, 50.2, 50.2, 50.2, 50.2, 50.2, 50.2, 50.2, 50.6].concat(flat(63, 50.6)));
  const r = A.runDay({ day: D, barsBySym: { L1: loser, LATE: late }, startCash: 5000, cfg: Object.assign({ dailyLossPct: 0.5, splitCash: false }, cfgOnlyOrb) });
  assert.equal(r.trades.length, 1); assert.equal(r.trades[0].exitType, 'stop');
  assert.ok(r.dayLossHit && r.log.some(l => /Daily loss limit hit/.test(l.text)));
});
test('account: books finished days in order, carries the cash, leaves today live, and does not double-book', () => {
  const D2 = '2026-12-28';
  const acc = A.newAccount('2026-12-24', cfgOnlyOrb);
  assert.equal(acc.startCash, 5000);
  const data = { [D]: { AAA: breakout }, '2026-12-23': { AAA: breakout.map(b => Object.assign({}, b, { t: b.t - 86400 })) }, [D2]: { AAA: breakout.slice(0, 9).map(b => Object.assign({}, b, { t: b.t + 4 * 86400 })) } };
  const out = A.advance(acc, data, d => d < D2);
  assert.deepEqual(out.booked.map(d => d.day), [D], 'the day before the start is ignored');
  assert.equal(acc.days[0].startCash, 5000);
  assert.ok(out.live && out.live.day === D2 && !out.live.complete);
  assert.equal(out.live.startCash, acc.days[0].endCash, 'today starts from yesterday\'s closing cash');
  const again = A.advance(acc, data, d => d < D2);
  assert.equal(again.booked.length, 0); assert.equal(acc.days.length, 1);
  assert.equal(A.cashOf(acc), acc.days[0].endCash);
  assert.equal(A.allTrades(acc)[0].day, D);
});
test('stats and adaptive risk: a losing algo gets half the risk, a winner 1.5x, after 8 trades', () => {
  const st = A.stats([{ entry: 1, net: 30, rMultiple: 1.5, charges: 2 }, { entry: 1, net: -10, rMultiple: -1, charges: 2 }, { entry: null, net: 0 }]);
  assert.deepEqual([st.n, st.wins, st.winRate, st.net, st.pf, st.avgR, st.charges], [2, 1, 50, 20, 3, 0.25, 4]);
  const lose = Array.from({ length: 10 }, (_, i) => ({ algo: 'vwap', entry: 1, net: i < 3 ? 10 : -10 }));
  const win = Array.from({ length: 10 }, (_, i) => ({ algo: 'orb', entry: 1, net: i < 7 ? 10 : -10 }));
  assert.equal(A.riskMult('vwap', lose, A.DEFAULTS), 0.5);
  assert.equal(A.riskMult('orb', win, A.DEFAULTS), 1.5);
  assert.equal(A.riskMult('burst', win, A.DEFAULTS), 1, 'no history, normal risk');
  assert.equal(A.riskMult('vwap', lose, Object.assign({}, A.DEFAULTS, { adaptive: false })), 1);
});

// 12 stocks: on a trend day all rise from 09:30; the 3 strongest break their 30-minute high, so the rider buys them at 10:20
function market(day, drift) {
  const out = {};
  for (let k = 0; k < 12; k++) {
    const base = 100 + k, closes = [];
    for (let i = 0; i < 75; i++) {
      const wob = [0, 0.3, -0.2, 0.25, -0.1, 0.2][i % 6] * 0;           // flat first 30 minutes, then the drift
      closes.push(+(base + (i < 6 ? [0.2, -0.2, 0.3, -0.1, 0.1, 0][i] : (i - 5) * drift * (1 + k / 10)) + wob).toFixed(2));
    }
    out['S' + k] = mk(day, closes);
  }
  return out;
}
test('trend-day rider: buys the strongest breakouts on a day the whole market rises, rides to flat-by, sits out a quiet day', () => {
  const up = A.runDay({ day: D, barsBySym: market(D, 0.06), startCash: 5000 });
  const tr = up.trades;
  assert.ok(up.market && up.market.side === 'BUY' && up.market.breadth === 100, JSON.stringify(up.market));
  assert.equal(tr.length, 3, 'three picks');
  assert.deepEqual(tr.map(t => t.symbol).sort(), ['S10', 'S11', 'S9'], 'the three strongest');
  assert.ok(tr.every(t => t.algo === 'trend' && t.side === 'BUY' && t.signalAt === '10:20' && t.target == null && t.exitType === 'flat'));
  assert.ok(tr.every(t => t.qty * t.entry <= 5000 / 3 + 1), 'a third of the cash each');
  assert.ok(up.endCash > 5000, 'the ride pays');
  assert.ok(up.log.some(l => /Trend day UP/.test(l.text)));
  const quiet = A.runDay({ day: D, barsBySym: market(D, 0.0005), startCash: 5000 });
  assert.equal(quiet.trades.length, 0);
  assert.ok(quiet.log.some(l => /Not a trend day/.test(l.text)));
  const down = A.runDay({ day: D, barsBySym: market(D, -0.06), startCash: 5000 });
  assert.ok(down.trades.length === 3 && down.trades.every(t => t.side === 'SELL') && down.endCash > 5000);
  assert.equal(A.runDay({ day: D, barsBySym: market(D, -0.06), startCash: 5000, cfg: { shorts: false } }).trades.length, 0);
});

test('backtest and scorecard: chains cash over days, scores both halves, matches running the days one by one', () => {
  const days = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24'];
  const data = {}; days.forEach((d, k) => { data[d] = market(d, k % 2 ? -0.06 : 0.06); });
  const b = A.backtest(data, {}, 5000);
  assert.equal(b.score.days, 4); assert.equal(b.daily.length, 4);
  let cash = 5000; const prior = [];
  days.forEach(d => { const r = A.runDay({ day: d, barsBySym: data[d], startCash: cash, prior }); r.trades.forEach(t => prior.push(Object.assign({ day: d }, t))); cash = r.endCash; });
  assert.equal(b.score.endCash, Math.round(cash * 100) / 100, 'same as the live account path');
  assert.equal(b.first.days + b.second.days, 4);
  assert.equal(b.second.startCash, b.first.endCash);
  assert.ok(b.score.n === 12 && b.score.daysTraded === 4 && b.byAlgo.trend.n === 12);
  assert.ok(b.score.maxDDPct >= 0 && b.score.sharpe != null);
  const sc = A.scorecard([{ start: 100, end: 110, pnl: 10, n: 1 }, { start: 110, end: 99, pnl: -11, n: 1 }], [], 100);
  assert.equal(sc.maxDDPct, 10); assert.equal(sc.retPct, -1); assert.equal(sc.worstDay, -11);
});
