// Project Planner scheduler: critical path, slack, calendar, part-time, leave, holidays, slips.
const test = require('node:test');
const assert = require('node:assert/strict');
const S = require('../../09-project-planner/schedule.js');

const MON = '2027-01-04'; // a Monday (2027-01-01 is a Friday)
const plan = (tasks, extra = {}) => Object.assign({ start: MON, holidays: [], members: [], tasks }, extra);

test('forward and backward pass: critical path and slack', () => {
  const R = S.compute(plan([
    { id: 'a', duration: 3 },
    { id: 'b', duration: 2, deps: ['a'] },
    { id: 'c', duration: 0, deps: ['b'] }, // milestone
    { id: 'd', duration: 1 },              // parallel, short
  ]));
  assert.deepEqual([R.tasks.a.es, R.tasks.a.ef], [0, 3]);
  assert.deepEqual([R.tasks.b.es, R.tasks.b.ef], [3, 5]);
  assert.equal(R.end, 5);
  assert.equal(R.endDate, '2027-01-08');            // Friday of the first week
  assert.equal(R.tasks.d.slack, 4);
  assert.equal(R.tasks.d.critical, false);
  assert.deepEqual(R.critical.sort(), ['a', 'b', 'c']);
  assert.equal(R.tasks.a.slack, 0);
});

test('a milestone lands on the day its predecessors finish', () => {
  const R = S.compute(plan([{ id: 'a', duration: 3 }, { id: 'm', duration: 0, deps: ['a'] }]));
  assert.equal(R.tasks.a.end, '2027-01-06');
  assert.equal(R.tasks.m.start, '2027-01-06');
  assert.equal(R.tasks.m.end, '2027-01-06');
});

test('weekends are skipped', () => {
  const R = S.compute(plan([{ id: 'a', duration: 3 }], { start: '2027-01-08' })); // Friday
  assert.equal(R.tasks.a.start, '2027-01-08');
  assert.equal(R.tasks.a.end, '2027-01-12'); // Fri, Mon, Tue
});

test('holidays are skipped', () => {
  const R = S.compute(plan([{ id: 'a', duration: 3 }], { holidays: ['2027-01-05'] }));
  assert.equal(R.tasks.a.end, '2027-01-07'); // Mon, (Tue off), Wed, Thu
});

test('part-time owners stretch durations', () => {
  const R = S.compute(plan([{ id: 'a', duration: 2, ownerId: 'p' }], { members: [{ id: 'p', name: 'P', team: 'Dev', daysPerWeek: 2.5 }] }));
  assert.equal(R.tasks.a.effDur, 4); // 2 days of work at half time
});

test('leave inside a task pushes its end', () => {
  const R = S.compute(plan([{ id: 'a', duration: 3, ownerId: 'p' }], {
    members: [{ id: 'p', name: 'P', team: 'Dev', daysPerWeek: 5, leave: [{ from: '2027-01-05', to: '2027-01-06' }] }],
  }));
  assert.equal(R.tasks.a.effDur, 5);
  assert.equal(R.tasks.a.end, '2027-01-08'); // Mon, (Tue, Wed leave), Thu, Fri
});

test('startAfter delays a task to that working day', () => {
  const R = S.compute(plan([{ id: 'a', duration: 1, startAfter: '2027-01-09' }])); // Saturday
  assert.equal(R.tasks.a.start, '2027-01-11'); // next Monday
});

test('circular dependencies are reported, not looped forever', () => {
  const R = S.compute(plan([{ id: 'a', duration: 1, deps: ['b'] }, { id: 'b', duration: 1, deps: ['a'] }, { id: 'c', duration: 1 }]));
  assert.deepEqual(R.cyclic.sort(), ['a', 'b']);
});

test('slip simulation: critical slips move the end, slack absorbs the rest', () => {
  const p = plan([{ id: 'a', duration: 3 }, { id: 'b', duration: 2, deps: ['a'] }, { id: 'd', duration: 1 }]);
  assert.equal(S.simulateSlip(p, 'a', 2).endShift, 2);
  assert.equal(S.simulateSlip(p, 'd', 2).endShift, 0);
  assert.equal(S.simulateSlip(p, 'd', 6).endShift, 2); // slack of 4 is used up
});

test('overload: two full-time tasks in the same week for one person', () => {
  const R = S.compute(plan([{ id: 'a', duration: 5, ownerId: 'p' }, { id: 'b', duration: 5, ownerId: 'p' }], {
    members: [{ id: 'p', name: 'P', team: 'Dev', daysPerWeek: 5 }],
  }));
  assert.ok(R.overloads.some(o => o.memberId === 'p' && o.week === MON && o.load > o.cap));
});

test('working-day counts and week keys', () => {
  assert.equal(S.workdaysBetween('2027-01-08', '2027-01-11'), 1);  // Fri to Mon
  assert.equal(S.workdaysBetween('2027-01-11', '2027-01-08'), -1);
  assert.equal(S.workdaysBetween('2027-01-04', '2027-01-08', ['2027-01-06']), 3);
  assert.equal(S.weekKey('2027-01-10'), MON); // Sunday belongs to the week starting Monday 4th
});

test('inclusive working days turn a date range into a duration', () => {
  assert.equal(S.workdaysInclusive('2027-01-04', '2027-01-08'), 5);              // Mon to Fri
  assert.equal(S.workdaysInclusive('2027-01-02', '2027-01-03'), 1);              // a weekend still counts as 1
  assert.equal(S.workdaysInclusive('2027-01-04', '2027-01-08', ['2027-01-06']), 4);
  assert.equal(S.workdaysInclusive('2027-01-08', '2027-01-04'), 1);              // reversed range
});

test('a timeline longer than 1,200 working days still schedules to the right dates', () => {
  // personal timelines span years: a project that starts 6 years after the plan start used to clamp to the calendar end
  const p = plan([
    { id: 'old', startAfter: '2020-01-06', duration: S.workdaysInclusive('2020-01-06', '2024-05-31'), deps: [] },
    { id: 'new', startAfter: '2027-03-01', duration: S.workdaysInclusive('2027-03-01', '2027-03-12'), deps: [] },
  ], { start: '2020-01-06' });
  assert.ok(S.calendarLength(p) > 1200);
  const R = S.compute(p);
  assert.equal(R.tasks.old.start, '2020-01-06');
  assert.equal(R.tasks.old.end, '2024-05-31');
  assert.equal(R.tasks.new.start, '2027-03-01');
  assert.equal(R.tasks.new.end, '2027-03-12');
  assert.equal(R.endDate, '2027-03-12');
});
