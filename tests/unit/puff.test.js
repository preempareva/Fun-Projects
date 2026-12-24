// Puff Tracker numbers: budgets, baseline, money, streaks, triggers, badges.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../06-puff-tracker/stats.js');

const NOW = new Date(2026, 5, 20, 18, 0, 0).getTime(); // a fixed local 6 pm
const H = 3600000;
/** state with `perDay[i]` puffs on the day i days ago (index 0 = oldest) spread from 9 am */
function state(perDay, extra = {}) {
  const puffs = [];
  perDay.forEach((n, i) => {
    const ds = P.dayStart(perDay.length - 1 - i, NOW);
    for (let k = 0; k < n; k++) puffs.push(ds + 9 * H + k * 60000);
  });
  return Object.assign({ devices: [{ start: puffs[0] || NOW, count: 1000 }], puffs, budget: null, taper: { on: false }, tags: {}, resisted: [], price: null }, extra);
}

test('budget: fixed, and taper steps down weekly to the goal', () => {
  assert.equal(P.budgetFor({ budget: 50, taper: { on: false } }, NOW), 50);
  assert.equal(P.budgetFor({ budget: null, taper: { on: false } }, NOW), null);
  const taper = { on: true, start: 100, goal: 60, step: 15, date: '2026-06-01' };
  assert.equal(P.budgetFor({ taper }, new Date(2026, 5, 3).getTime()), 100);
  assert.equal(P.budgetFor({ taper }, new Date(2026, 5, 9).getTime()), 85);
  assert.equal(P.budgetFor({ taper }, new Date(2026, 6, 30).getTime()), 60); // floored at goal
});

test('averages use completed days only; baseline needs 3 days', () => {
  const S = state([10, 20, 30, 999]); // today = 999 (incomplete)
  assert.equal(P.avg7(S, NOW), 20);
  assert.equal(P.baseline(S, NOW), 20);
  assert.equal(P.baseline(state([10, 20, 5]), NOW), null);
});

test('money: cost per puff, month projection, savings vs first week', () => {
  const S = state([100, 100, 100, 100, 100, 100, 100, 60, 40, 10], { price: 500 });
  const m = P.money(S, NOW);
  assert.equal(m.cpp, 0.5);
  assert.equal(m.today, 5);
  assert.equal(m.baseline, 100);
  assert.equal(m.saved, (40 + 60) * 0.5); // two completed days after week one, today excluded
  assert.equal(P.money(state([5]), NOW), null); // no price, no money stats
});

test('longest streak counts consecutive under-budget days', () => {
  const S = state([5, 5, 50, 5, 5, 5, 0], { budget: 10 });
  assert.equal(P.longestStreak(S, NOW), 3);
});

test('triggers ranks tags in the window; resisted counts today and week', () => {
  const S = state([3, 3]);
  S.tags = { [S.puffs[0]]: 'coffee', [S.puffs[3]]: 'stress', [S.puffs[4]]: 'stress' };
  S.resisted = [{ t: NOW - H }, { t: NOW - 3 * 86400000 }, { t: NOW - 30 * 86400000 }];
  const tr = P.triggers(S, NOW);
  assert.deepEqual(tr.list, [['stress', 2], ['coffee', 1]]);
  assert.equal(tr.tagged, 3); assert.equal(tr.total, 6);
  assert.deepEqual(P.resisted(S, NOW), { today: 1, week: 2, all: 3 });
});

test('trend: 30 points, trailing 7-day average', () => {
  const t = P.trend(state([7, 7, 7, 14]), NOW);
  assert.equal(t.length, 30);
  assert.equal(t[29].n, 14);
  assert.equal(t[29].avg, (7 + 7 + 7 + 14) / 4);
  assert.equal(t[0].tracked, false);
});

test('pace: spreads the rest of the budget until the day ends, and waits after a puff', () => {
  assert.equal(P.pace(state([5]), NOW), null); // no budget
  const S = state([0], { budget: 10, dayEnd: 23 });
  S.puffs = [NOW - 2 * H, NOW - 5 * 60000]; // 2 used today, last one 5 min ago
  const p = P.pace(S, NOW);
  assert.equal(p.left, 8);
  assert.equal(p.interval, 5 * H / 8); // 6 pm to 11 pm over 8 puffs = 37.5 min
  assert.equal(p.nextAt, NOW - 5 * 60000 + 5 * H / 8);
  assert.equal(p.wait, 5 * H / 8 - 5 * 60000);
  assert.equal(P.pace(Object.assign({}, S, { puffs: [] }), NOW).wait, 0); // nothing today: on pace now
  assert.deepEqual(P.pace(Object.assign({}, S, { budget: 2 }), NOW), { left: 0 });
  assert.equal(P.pace(Object.assign({}, S, { dayEnd: 18 }), NOW), null); // day already over
});

test('breathPhase: 16 s box-breathing cycle', () => {
  assert.equal(P.breathPhase(0).label, 'Breathe in');
  assert.equal(P.breathPhase(2).size, 0.5);
  assert.equal(P.breathPhase(5).label, 'Hold'); assert.equal(P.breathPhase(5).size, 1);
  assert.equal(P.breathPhase(9).label, 'Breathe out'); assert.equal(P.breathPhase(9).size, 0.75);
  assert.equal(P.breathPhase(13).i, 3); assert.equal(P.breathPhase(13).size, 0);
  assert.equal(P.breathPhase(16).label, 'Breathe in'); assert.equal(P.breathPhase(16.5).left, 4);
});

test('badges: 12 milestones with progress in 0..1', () => {
  const S = state([100, 100, 100, 100, 100, 100, 100, 40, 40, 40, 40, 40, 40, 40, 0], { budget: 50 });
  S.puffs.push(NOW - 10 * 60000); // last puff today; yesterday empty gives a >24 h gap
  const b = Object.fromEntries(P.badges(S, NOW).map(x => [x.id, x]));
  assert.equal(Object.keys(b).length, 12);
  assert.ok(b.start.done && b.streak7.done && b.gap24.done && b.down50.done);
  assert.ok(!b.streak30.done && b.streak30.progress > 0.2 && b.streak30.progress < 1);
  assert.equal(b.resist10.progress, 0);
});
