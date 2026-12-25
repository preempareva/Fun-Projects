// Ferrari pit wall: setup links, the race model and the car model.
// app.js is a browser script in one block, so the test loads its source in a vm, without the start call,
// and exposes the pure functions it needs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const src = fs.readFileSync(path.join(__dirname, '../../14-pit-wall/app.js'), 'utf8');
const startLine = /^window\.claude\?\.hot\?\.ready.*$/m;
assert.ok(startLine.test(src), 'start line found');
const body = src.replace(startLine, 'globalThis.PW = { encSetup, decSetup, raceRun, tyreDelta, dnf, car, DEF, SL, TY, defPlans, longest };');
const ctx = { window: {}, document: {}, localStorage: { getItem: () => null, setItem() {} }, matchMedia: () => ({ matches: false }), console };
vm.createContext(ctx); vm.runInContext(body, ctx);
const PW = ctx.PW;
const t = { laps: 50, pit: 20, km: 5, bump: 30, kerb: .5 };

test('setup link: round trip of the standard setup', () => {
  assert.equal(PW.encSetup(PW.DEF), '6_6_34_6_56.5_23');
  assert.deepEqual({ ...PW.decSetup('6_6_34_6_56.5_23') }, { ...PW.DEF });
});

test('setup link: values are clamped to the sliders and snapped to their steps', () => {
  const s = PW.decSetup('99_0_33.4_6_56.3_23.04');
  assert.equal(s.fw, 11); assert.equal(s.rw, 1); assert.equal(s.rh, 33); assert.equal(s.bb, 56.5); assert.equal(s.tp, 23);
});

test('setup link: junk is refused', () => {
  for (const x of ['', null, 'junk_1', '6_6_34_6_56.5', '6_6_x_6_56.5_23']) assert.equal(PW.decSetup(x), null, String(x));
});

test('race model: lap count, one pit stop and the two-compound rule', () => {
  const one = PW.raceRun([{ c: 'M', len: 20 }, { c: 'H', len: 30 }], t, 90, 1);
  assert.equal(one.arr.length, 50); assert.equal(one.pits.length, 1); assert.equal(one.pits[0].lap, 21); assert.ok(one.legal);
  assert.equal(PW.raceRun([{ c: 'S', len: 20 }, { c: 'S', len: 30 }], t, 90, 1).legal, false);
  assert.equal(PW.raceRun([{ c: 'M', len: 20 }, { c: 'H', len: 29 }], t, 90, 1).legal, false, 'short of the race distance');
});

test('race model: a stop under the safety car costs less', () => {
  const st = [{ c: 'M', len: 20 }, { c: 'H', len: 30 }];
  const green = PW.raceRun(st, t, 90, 1, 30), sc = PW.raceRun(st, t, 90, 1, 20);
  assert.ok(sc.pits[0].sc); assert.ok(!green.pits[0].sc);
  assert.ok(sc.lt[20] < green.lt[20] + 90 * .4, 'the pit lap is cheaper under the safety car');
});

test('tyres: softs start faster and fall off a cliff', () => {
  assert.ok(PW.tyreDelta('S', 0, 1) < PW.tyreDelta('M', 0, 1));
  assert.ok(PW.tyreDelta('S', 30, 1) - PW.tyreDelta('S', 20, 1) > 2);
});

test('default plans add up to the race distance; Add a stop splits the longest stint', () => {
  for (const p of PW.defPlans(57)) assert.equal(p.stints.reduce((a, s) => a + s.len, 0), 57);
  assert.equal(PW.longest([{ len: 10 }, { len: 30 }, { len: 1 }]), 1);
});

test('retirements: Finished, Lapped and +n Laps are classified', () => {
  assert.equal(PW.dnf({ status: 'Finished' }), false);
  assert.equal(PW.dnf({ status: '+1 Lap' }), false);
  assert.equal(PW.dnf({ status: 'Lapped' }), false);
  assert.equal(PW.dnf({ status: 'Retired' }), true);
});

test('car model: more rear wing, more downforce and drag; a floor strike warns', () => {
  const a = PW.car(PW.DEF, t), b = PW.car({ ...PW.DEF, rw: 10 }, t);
  assert.ok(b.df > a.df && b.drag > a.drag);
  assert.ok(PW.car({ ...PW.DEF, rh: 25 }, t).w.some(x => /floor hits/.test(x)));
});
