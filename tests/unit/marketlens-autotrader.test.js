// MarketLens auto trader: algos, sizing inside a ₹5,000 account, next-bar fills, flat-by, the daily loss limit,
// no look-ahead (a partial run makes the same early decisions as the full day), and the multi-day account.
const test = require('node:test');
const assert = require('node:assert/strict');
const A = require('../../16-marketlens/autotrader.js');

const at = (day, hhmm) => Date.parse(day + 'T' + hhmm + ':00+05:30') / 1000;
/** 5-minute bars from closes: open = previous close, a small wick each side, volume 1000 (0 on the first bar, as Yahoo does)
 *  and 2000 on the 09:45 and 10:10 bars. */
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
const shift = (m, sec) => Object.fromEntries(Object.entries(m).map(([k, bars]) => [k, bars.map(x => Object.assign({}, x, { t: x.t + sec }))]));
const cut = (m, n) => Object.fromEntries(Object.entries(m).map(([k, bars]) => [k, bars.slice(0, n)]));

test('one algo: only the trend-day rider is left, and the per-bar signals are gone', () => {
  assert.deepEqual(Object.keys(A.ALGOS), ['trend']);
  assert.deepEqual(A.DEFAULTS.algos, { trend: true });
  assert.deepEqual(A.signals(), []);
  assert.equal(A.VERSION, 4);
});
test('fills: decided on the 10:15 bar, filled at the 10:20 open plus one tick, closed at 15:10, cash goes up by the net', () => {
  const m = market(D, 0.06), r = A.runDay({ day: D, barsBySym: m, startCash: 5000 });
  assert.equal(r.trades.length, 3);
  const t = r.trades.find(x => x.symbol === 'S11');
  assert.equal(t.signalAt, '10:20');
  assert.equal(t.entry, +(m.S11[13].o + 0.01).toFixed(2), 'next bar open plus one tick (0.01 under ₹250)');
  assert.equal(t.exitType, 'flat'); assert.ok(t.events.some(e => /^15:10:00 Flat-by time/.test(e)));
  assert.equal(r.endCash, Math.round((5000 + r.trades.reduce((x, y) => x + y.net, 0)) * 100) / 100);
  assert.ok(r.trades.every(x => x.charges > 0));
  assert.ok(r.complete && r.log.some(l => /SIGNAL S11 Trend long/.test(l.text)) && r.log.some(l => /^WIN S11/.test(l.text)));
});
test('no look-ahead: a run cut off at the 10:20 bar makes exactly the same decision, and reruns are identical', () => {
  const m = market(D, 0.06), full = A.runDay({ day: D, barsBySym: m, startCash: 5000 });
  const part = A.runDay({ day: D, barsBySym: cut(m, 14), startCash: 5000, partial: true });   // the 10:20 bar is still forming
  assert.equal(part.complete, false); assert.equal(part.lastBarTime, '10:20');
  assert.equal(part.pending.length, 3, 'the signals are there, the fills wait for the next bar');
  assert.deepEqual(part.pending.map(p => p.id).sort(), full.trades.map(t => t.id).sort());
  assert.deepEqual(A.runDay({ day: D, barsBySym: m, startCash: 5000 }).trades, full.trades, 'same bars, same trades');
});
test('sizing: a pick dearer than its share of the cash is skipped with the reason', () => {
  const m = market(D, 0.06);
  m.S11 = m.S11.map(x => Object.assign({}, x, { o: +(x.o * 90).toFixed(2), h: +(x.h * 90).toFixed(2), l: +(x.l * 90).toFixed(2), c: +(x.c * 90).toFixed(2) }));
  const r = A.runDay({ day: D, barsBySym: m, startCash: 5000 });
  assert.ok(!r.trades.some(t => t.symbol === 'S11'));
  assert.ok(r.log.some(l => /S11 Trend long skipped: one share costs [\d.]+, more than the 1667 free for one trade/.test(l.text)), 'a third of the cash per trade (3 slots)');
});
test('daily loss limit: a crash after the entries stops the day out and logs it', () => {
  const m = market(D, 0.06);
  Object.keys(m).forEach((k, j) => { const base = 100 + +k.slice(1); m[k] = m[k].map((x, i) => i < 15 ? x : Object.assign({}, x, { o: base - 1.5, h: base - 1.45, l: base - 1.55, c: base - 1.5 })); });
  const r = A.runDay({ day: D, barsBySym: m, startCash: 5000, cfg: { dailyLossPct: 0.5 } });
  assert.ok(r.trades.length === 3 && r.trades.every(t => t.exitType === 'stop' && t.net < 0));
  assert.ok(r.dayLossHit && r.log.some(l => /Daily loss limit hit/.test(l.text)));
});
test('account: books finished days in order, carries the cash, leaves today live, and does not double-book', () => {
  const D2 = '2026-12-28';
  const acc = A.newAccount('2026-12-24', {});
  assert.equal(acc.startCash, 50000); assert.equal(acc.v, 4);
  assert.notEqual(acc.cfg.trend, A.DEFAULTS.trend, 'each account gets its own trend settings object');
  const data = { [D]: market(D, 0.06), '2026-12-23': shift(market(D, 0.06), -86400), [D2]: cut(shift(market(D, 0.06), 4 * 86400), 9) };
  const out = A.advance(acc, data, d => d < D2);
  assert.deepEqual(out.booked.map(d => d.day), [D], 'the day before the start is ignored');
  assert.equal(acc.days[0].startCash, 50000);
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
  const lose = Array.from({ length: 10 }, (_, i) => ({ algo: 'trend', entry: 1, net: i < 3 ? 10 : -10 }));
  const win = Array.from({ length: 10 }, (_, i) => ({ algo: 'trend', entry: 1, net: i < 7 ? 10 : -10 }));
  const on = Object.assign({}, A.DEFAULTS, { adaptive: true });
  assert.equal(A.DEFAULTS.adaptive, false, 'adaptive risk is off by default (it hurt the NIFTY Next 50 test)');
  assert.equal(A.riskMult('trend', lose, on), 0.5);
  assert.equal(A.riskMult('trend', win, on), 1.5);
  assert.equal(A.riskMult('trend', [], on), 1, 'no history, normal risk');
  assert.equal(A.riskMult('trend', lose, A.DEFAULTS), 1);
});
test('rocket radar: news by 10:15 + breakout above the 30-minute high + volume 2x on the 10:15 bar is a setup; news alone is not', () => {
  const prevDays = ['2026-12-10', '2026-12-11', '2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'];   // RVOL needs 10 days
  const quietDay = d => mk(d, flat(75, 100), { vol: () => 100000 });
  const rocket = mk(D, [100.5, 100.9, 100.2, 100.6, 100.7, 100.8].concat(Array.from({ length: 69 }, (_, i) => +(101 + i * 0.05).toFixed(2))), { vol: i => i < 13 ? 300000 : 100000 });   // about ₹36 crore by 10:15: liquid
  const dull = mk(D, flat(75, 100), { vol: () => 100000 });
  const bars = { ROCK: prevDays.map(quietDay).flat().concat(rocket), DULL: prevDays.map(quietDay).flat().concat(dull), LATE: prevDays.map(quietDay).flat().concat(rocket) };
  const n = (cat, iso) => [{ category: cat, subject: cat + ' filing', time: iso }];
  const news = { ROCK: n('results', '2026-12-23T12:00:00Z'), DULL: n('order', '2026-12-24T03:00:00Z'), LATE: n('results', '2026-12-23T09:00:00Z'), ROUT: n('routine', '2026-12-24T03:00:00Z') };
  const rows = A.radar(bars, news, D);
  assert.deepEqual(rows.map(r => r.symbol), ['ROCK', 'DULL'], 'LATE filed before the previous close; ROUT is routine');
  const rock = rows[0];
  assert.ok(rock.setup && rock.breakout && rock.aboveVwap && rock.rvol >= 2.9, JSON.stringify(rock));
  assert.ok(!rows[1].setup && rows[1].pos && rows[1].state === 'news');
  const afterTen = A.radar(bars, Object.assign({}, news, { ROCK: n('results', '2026-12-24T06:00:00Z') }), D);   // filed at 11:30 IST
  assert.ok(!afterTen.find(r => r.symbol === 'ROCK').setup, 'news after 10:15 is shown but does not make a setup');
  const early = A.radar(bars, news, D, 8);
  assert.equal(early.find(r => r.symbol === 'ROCK').state, 'waiting', 'before 10:15 it only waits');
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
test('trend.affordable: a pick whose one share costs more than the cash for one trade gives way to the next mover', () => {
  const bars = market(D, 0.06);                       // 110 a trade: S9-S11 (about 110-112 a share) are too dear
  const off = A.runDay({ day: D, barsBySym: bars, startCash: 330 });
  assert.equal(off.trades.length, 0, 'default: the top three are skipped by price, nothing traded');
  assert.ok(off.decision.considered.filter(c => /one share costs/.test(c.reason)).length === 3, JSON.stringify(off.decision.considered));
  const on = A.runDay({ day: D, barsBySym: bars, startCash: 330, cfg: { trend: Object.assign({}, A.DEFAULTS.trend, { affordable: true }) } });
  assert.deepEqual(on.trades.map(t => t.symbol).sort(), ['S6', 'S7', 'S8'], 'the next three movers that fit');
  assert.ok(on.decision.considered.some(c => c.symbol === 'S11' && /more than the 110 for one trade/.test(c.reason)));
  const bt = A.backtest({ [D]: bars }, A.DEFAULTS, 330);
  assert.equal(bt.priceSkips, 3); assert.equal(bt.bySide.BUY.n, 0); assert.equal(bt.bySide.SELL.n, 0);
  const big = A.backtest({ [D]: bars }, A.DEFAULTS, 50000);
  assert.equal(big.priceSkips, 0); assert.equal(big.bySide.BUY.n, 3);
});
test('trend rider: a stop capped at 2.5% is accepted (it rounds toward the price), and the decision lists every picked stock', () => {
  // a 30-minute range wider than 2.5% at a price with a 0.05 tick used to round the capped stop past the cap and reject the pick
  const bars = market(D, 0.06), sc = 2.6;           // prices about 260-290: a 0.05 tick
  Object.keys(bars).forEach(k => { bars[k] = bars[k].map((b, i) => Object.assign({}, b, { o: b.o * sc, h: b.h * sc, l: (i === 1 ? b.l - 8 : b.l) * sc, c: b.c * sc })); });
  const r = A.runDay({ day: D, barsBySym: bars, startCash: 50000 });
  assert.equal(r.trades.length, 3, JSON.stringify(r.decision.considered.map(c => c.reason)));
  assert.ok(r.trades.every(t => (t.entry - t.stop) / t.entry <= 0.0255), 'stop held near 2.5%');
  assert.ok(r.trades.every(t => r.decision.considered.some(c => c.symbol === t.symbol && c.taken)));
});
