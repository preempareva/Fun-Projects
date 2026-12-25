// Freebuy market: other shoppers' mood, demand cooling from snapshots, price series, cart, achievements.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../../08-freebuy/engine.js');

const T = Date.UTC(2026, 5, 1, 12);

test('mood is deterministic, smooth and bounded', () => {
  assert.equal(E.mood('pizza', T), E.mood('pizza', T));
  let lo = Infinity, hi = -Infinity, maxStep = 0, prev = E.mood('pizza', T);
  for (let m = 1; m <= 7 * 24 * 60; m += 10) {
    const v = E.mood('pizza', T + m * 60e3);
    lo = Math.min(lo, v); hi = Math.max(hi, v); maxStep = Math.max(maxStep, Math.abs(v - prev)); prev = v;
  }
  assert.ok(lo >= -0.12 && hi <= 0.22, `range ${lo}..${hi}`);
  assert.ok(hi - lo > 0.1, 'a week of mood should actually move');
  assert.ok(maxStep < 0.03, `10-minute steps stay small (${maxStep})`);
  assert.notEqual(E.mood('pizza', T), E.mood('yacht', T));
});

test('demandAt cools 15% a day from the latest snapshot', () => {
  const snaps = [[T, 0.5], [T + 864e5, 1]];
  assert.equal(E.demandAt(snaps, T - 1), 0);
  assert.equal(E.demandAt(snaps, T), 0.5);
  assert.ok(Math.abs(E.demandAt(snaps, T + 864e5 / 2) - 0.5 * Math.pow(0.85, 0.5)) < 1e-9);
  assert.ok(Math.abs(E.demandAt(snaps, T + 3 * 864e5) - 0.85 * 0.85) < 1e-9);
});

test('series reflects your purchase as a jump', () => {
  const s = E.series(100, 'pizza', [[T, 0.5]], [], T - 3600e3, T + 3600e3, 2);
  assert.equal(s.length, 3);
  assert.ok(s[2][1] - s[0][1] >= 35, `jump ${s[0][1]} -> ${s[2][1]}`);
});

test('cart total compounds demand across items', () => {
  const one = E.cartTotal(['a'], { a: 100 }, {}, { a: 'x' }, {}, null);
  const two = E.cartTotal(['a', 'a'], { a: 100 }, {}, { a: 'x' }, {}, null);
  assert.equal(one, 100);
  assert.equal(two, 100 + E.priceOf(100, E.BUY_DEMAND, E.BUY_CAT_DEMAND, false));
  assert.equal(E.cartTotal(['a'], { a: 100 }, {}, { a: 'x' }, {}, 'a'), 60); // flash item
});

test('dealInfo flags prices well below the recent average', () => {
  assert.deepEqual(E.dealInfo(90, [100, 100, 100]), { avg: 100, off: 0.1, deal: true });
  assert.equal(E.dealInfo(95, [100, 100]).deal, false); // 5% under is not a deal
  assert.ok(E.dealInfo(120, [100, 100]).off < 0);        // dearer than usual
  assert.equal(E.dealInfo(60, [100]).deal, true);         // a flash price counts
  assert.deepEqual(E.dealInfo(50, []), { avg: 50, off: 0, deal: false });
  assert.equal(E.dealInfo(50, [null, 0, 'x']).deal, false);
});

test('achievements unlock once', () => {
  const ctx = { buys: 1, wish: 0, owned: 1, flashBuys: 0, profitSells: 0, bigCart: 3, bestRun: 0, streak: 1, fullSet: false, value: 100 };
  assert.deepEqual(E.newAchievements(ctx, {}).map(a => a.id), ['first_buy', 'cart3']);
  assert.deepEqual(E.newAchievements(ctx, { first_buy: 1, cart3: 1 }), []);
});
