// Reel Lab helpers: beat detection on synthetic audio, tap tempo, hook and hashtag packs.
const test = require('node:test');
const assert = require('node:assert/strict');
const R = require('../../12-reel-lab/packs.js');

/** a click track: short decaying bursts on every beat, plus light noise, optionally louder in a middle section */
function clicks(bpm, seconds, { sr = 22050, offset = 0, loudFrom = null, loudTo = null, noise = 0.02 } = {}) {
  const out = new Float32Array(Math.floor(sr * seconds)); let seed = 1;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < out.length; i++) out[i] = rnd() * noise;
  for (let t = offset; t < seconds; t += 60 / bpm) {
    const gain = loudFrom != null && t >= loudFrom && t < loudTo ? 1 : 0.4;
    const s0 = Math.floor(t * sr);
    for (let k = 0; k < sr * 0.03 && s0 + k < out.length; k++) out[s0 + k] += gain * Math.sin(k * 0.6) * Math.exp(-k / (sr * 0.006));
  }
  return { samples: out, sr };
}

test('detects tempo of click tracks across the range', () => {
  for (const bpm of [84, 100, 120, 128, 140]) {
    const { samples, sr } = clicks(bpm, 20);
    const r = R.detectBPM(samples, sr);
    assert.ok(r && Math.abs(r.bpm - bpm) <= 1, `${bpm} detected as ${r && r.bpm}`);
  }
});

test('finds the beat phase and the loudest section on a beat', () => {
  const { samples, sr } = clicks(120, 40, { offset: 0.2, loudFrom: 20, loudTo: 35 });
  const r = R.detectBPM(samples, sr, 15);
  assert.equal(r.bpm, 120);
  const ph = ((r.firstBeat - 0.2) % 0.5 + 0.5) % 0.5;
  assert.ok(ph < 0.03 || ph > 0.47, `phase off by ${ph}`);
  assert.ok(r.loudest >= 19 && r.loudest <= 21, `loudest at ${r.loudest}`);
  const onBeat = ((r.loudest - r.firstBeat) / 0.5) % 1;
  assert.ok(onBeat < 0.02 || onBeat > 0.98);
});

test('silence or a too-short clip returns null', () => {
  assert.equal(R.detectBPM(new Float32Array(22050 * 5), 22050), null);
  assert.equal(R.detectBPM(new Float32Array(100), 22050), null);
});

test('tap tempo', () => {
  assert.equal(R.bpmFromTaps([0, 500, 1000]), null);
  assert.equal(R.bpmFromTaps([0, 468, 937, 1406, 1875]), 128);
});

test('hook pack: five styles, three lines each, topic filled in', () => {
  const p = R.hookPack('Goa trip', 15);
  assert.equal(p.length, 5);
  p.forEach(g => { assert.equal(g.lines.length, 3); g.lines.forEach(l => assert.ok(!/\{[tn]\}/.test(l))); });
  assert.ok(p.flat().some(g => g.lines.some(l => /Goa trip/.test(l))));
  assert.notDeepEqual(R.hookPack('x', 15, 1)[0].lines, R.hookPack('x', 15, 0)[0].lines);
});

test('hashtag pack: niche from topic, then template; mixed sizes, unique, at most 12', () => {
  const t = R.hashtagPack('Goa trip', 'dayinlife');
  assert.equal(t.niche, 'travel');
  assert.ok(t.tags.includes('goatrip') && t.tags.includes('travel') && t.tags.includes('hiddengems'));
  assert.equal(new Set(t.tags).size, t.tags.length);
  assert.ok(t.tags.length <= 12);
  assert.equal(R.hashtagPack('', 'recipe').niche, 'food');
  assert.equal(R.hashtagPack('my morning', 'product').niche, 'lifestyle');
  assert.ok(R.hashtagPack('x', 'travel', 'pets').tags.every(x => !/\s/.test(x)));
});

test('posting rhythm from real post dates: gaps, recent counts, streak and week cells', () => {
  // the 12 grid post dates of the real profile snapshot (views-plan.js MINE_POSTS), out of order on purpose
  const posted = ['2026-12-24', '2026-05-11', '2026-02-02', '2025-12-06', '2025-11-27', '2025-11-09', '2025-10-26', '2025-09-18', '2025-05-15', '2025-01-07', '2025-01-04', '2024-07-10'];
  const r = R.postingRhythm(posted, ['2026-12-27', '2026-12-31', '2026-12-20'], '2026-12-25');
  assert.equal(r.count, 12);
  assert.equal(r.last, '2026-12-24');
  assert.equal(r.daysSince, 1);
  assert.equal(r.in30, 1);
  assert.equal(r.in90, 1);
  assert.equal(r.medianGap, 58);   // 11 gaps: 3, 9, 14, 18, 38, 58, 98, 126, 128, 178, 227
  assert.equal(r.longestGap, 227); // 11 May to 24 Dec 2026
  assert.equal(r.streak, 1);       // this week has a post, last week none
  assert.equal(r.weeks.length, 56);
  assert.equal(r.weeks.filter(w => w.current).length, 1);
  assert.equal(r.thisWeek.start, '2026-12-21');
  assert.deepEqual([r.thisWeek.posted, r.thisWeek.planned], [1, 1]); // 27 Dec (Sunday) counts; 20 Dec is in the past
  assert.equal(r.weeks.find(w => w.start === '2026-12-28').planned, 1);
  assert.equal(r.weeks[0].start, '2025-12-29');
  assert.equal(r.weeks.reduce((a, w) => a + w.posted, 0), 3);       // 2 Feb, 11 May, 24 Dec fall inside the last 52 weeks
});

test('posting rhythm with no posts and with bad dates', () => {
  const r = R.postingRhythm(['', 'soon', '2027-02-01'], null, '2026-12-25'); // a future "posted" date is ignored
  assert.equal(r.count, 0);
  assert.equal(r.last, null);
  assert.equal(r.medianGap, null);
  assert.equal(r.topWeekday, null);
  assert.equal(r.streak, 0);
  assert.equal(r.weeks.length, 56);
});
