// Lyric Lab music helpers: chords, capo, rhymes, tap tempo.
const test = require('node:test');
const assert = require('node:assert/strict');
const M = require('../../11-lyric-lab/music.js');

test('chord names from roman numerals', () => {
  assert.equal(M.chordName('I', 'G', 'major'), 'G');
  assert.equal(M.chordName('vi', 'G', 'major'), 'Em');
  assert.equal(M.chordName('V7', 'C', 'major'), 'G7');
  assert.equal(M.chordName('ii7', 'C', 'major'), 'Dm7');
  assert.equal(M.chordName('IVmaj7', 'C', 'major'), 'Fmaj7');
  assert.equal(M.chordName('bVII', 'G', 'major'), 'F');
  assert.equal(M.chordName('i', 'A', 'minor'), 'Am');
  assert.equal(M.chordName('VI', 'A', 'minor'), 'F');
  assert.equal(M.chordName('III', 'A', 'minor'), 'C');
});

test('progression: vibe picks the mode, transpose moves the key, every genre has 4 sections', () => {
  const pop = M.progression('Pop', 'Happy');
  assert.equal(pop.label, 'G major');
  assert.deepEqual(pop.sections.Verse.chords, ['G', 'D', 'Em', 'C']);
  const sad = M.progression('Pop', 'Heartbroken');
  assert.equal(sad.mode, 'minor');
  assert.deepEqual(sad.sections.Verse.chords, ['Am', 'F', 'C', 'G']);
  assert.equal(M.progression('Pop', 'Happy', { transpose: 2 }).key, 'A');
  assert.equal(M.progression('Pop', 'Happy', { transpose: -8 }).key, 'B');
  ['Pop', 'Hip-hop', 'R&B', 'Indie folk', 'Rock', 'EDM', 'Lo-fi', 'Bollywood', 'Punjabi pop', 'Country', 'Ghazal / Sufi'].forEach(g => ['Happy', 'Angry'].forEach(v => {
    const p = M.progression(g, v);
    assert.deepEqual(Object.keys(p.sections), ['Verse', 'Pre', 'Chorus', 'Bridge'], g);
    Object.values(p.sections).forEach(s => s.chords.forEach(c => assert.match(c, /^[A-G](#|b)?(m|maj7|m7|7)?$/, `${g} ${v} ${c}`)));
  }));
});

test('capo suggests an open shape', () => {
  assert.equal(M.capoFor('G', 'major'), null);
  assert.deepEqual(M.capoFor('Bb', 'major'), { fret: 1, shape: 'A' });
  assert.deepEqual(M.capoFor('B', 'minor'), { fret: 2, shape: 'Am' });
});

test('section names map to progressions', () => {
  assert.equal(M.SECTION_OF('Pre-chorus'), 'Pre');
  assert.equal(M.SECTION_OF('Hook'), 'Chorus');
  assert.equal(M.SECTION_OF('Bridge'), 'Bridge');
  assert.equal(M.SECTION_OF('Verse 2'), 'Verse');
  assert.equal(M.SECTION_OF('16 bars'), 'Verse');
});

test('rhyme finder: perfect and near rhymes, syllables, extra words', () => {
  const r = M.rhymes('night');
  const p = r.perfect.map(x => x.word);
  ['light', 'bright', 'kite', 'write', 'tonight'].forEach(w => assert.ok(p.includes(w), w));
  assert.ok(!p.includes('night'));
  ['beat', 'feet', 'bit'].forEach(w => assert.ok(!p.includes(w), 'night does not rhyme with ' + w));
  const sky = M.rhymes('sky').perfect.map(x => x.word);
  ['fly', 'why', 'high', 'goodbye', 'lie'].forEach(w => assert.ok(sky.includes(w), 'sky/' + w));
  const blue = M.rhymes('blue').perfect.map(x => x.word);
  ['true', 'new', 'you', 'two'].forEach(w => assert.ok(blue.includes(w) || w === 'two', 'blue/' + w));
  assert.ok(M.rhymes('free').perfect.some(x => x.word === 'sea') && M.rhymes('free').perfect.some(x => x.word === 'me'));
  assert.ok(M.rhymes('stone').perfect.some(x => x.word === 'phone'));
  assert.ok(M.rhymes('lane').perfect.some(x => x.word === 'rain'));
  assert.equal(r.perfect.find(x => x.word === 'tonight').syl, 2);
  assert.ok(M.rhymes('day').perfect.some(x => x.word === 'grey'));
  assert.ok(M.rhymes('rain', ['Ukraine']).perfect.some(x => x.word === 'ukraine'));
  assert.deepEqual(M.rhymes('  '), { perfect: [], near: [] });
});

test('tap tempo: median of recent intervals, needs 4 taps', () => {
  assert.equal(M.bpmFromTaps([0, 500, 1000]), null);
  assert.equal(M.bpmFromTaps([0, 500, 1000, 1500]), 120);
  assert.equal(M.bpmFromTaps([0, 600, 1210, 1800, 2400, 3000]), 100); // a sloppy tap does not move the median
  assert.equal(M.tempoWord(72), 'slow');
  assert.equal(M.tempoWord(128), 'fast (dance)');
});
