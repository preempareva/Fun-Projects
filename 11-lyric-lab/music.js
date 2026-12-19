/*
 * Lyric Lab music helpers: chord progressions by genre and vibe, a rhyme finder and tap tempo.
 * No DOM, so it also runs in Node for unit tests. UMD: window.LyricMusic or module.exports.
 */
(function () {
  const NOTES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
  const MAJOR = [0, 2, 4, 5, 7, 9, 11], MINOR = [0, 2, 3, 5, 7, 8, 10];
  const ROMAN = { I: 0, II: 1, III: 2, IV: 3, V: 4, VI: 5, VII: 6 };

  // Progressions as scale degrees. Upper case = major chord, lower case = minor, "b" = flattened, "7" adds a seventh.
  // Minor-key progressions are written relative to the minor scale (i = the minor tonic).
  const PROG = {
    major: {
      Pop: { Verse: 'I V vi IV', Pre: 'ii IV V V', Chorus: 'vi IV I V', Bridge: 'IV V iii vi' },
      'Hip-hop': { Verse: 'vi IV vi IV', Pre: 'IV IV V V', Chorus: 'I vi IV V', Bridge: 'ii V I vi' },
      'R&B': { Verse: 'Imaj7 vi7 ii7 V7', Pre: 'iii7 vi7 ii7 V7', Chorus: 'IVmaj7 iii7 vi7 V', Bridge: 'ii7 iii7 IVmaj7 V7' },
      'Indie folk': { Verse: 'I IV I V', Pre: 'vi IV I V', Chorus: 'IV I V vi', Bridge: 'vi V IV IV' },
      Rock: { Verse: 'I bVII IV I', Pre: 'vi V IV V', Chorus: 'I V IV IV', Bridge: 'bVI bVII I I' },
      EDM: { Verse: 'vi IV I V', Pre: 'IV V vi V', Chorus: 'vi IV I V', Bridge: 'IV IV V V' },
      'Lo-fi': { Verse: 'IVmaj7 iii7 ii7 Imaj7', Pre: 'ii7 V7 Imaj7 vi7', Chorus: 'IVmaj7 V7 iii7 vi7', Bridge: 'ii7 V7 iii7 vi7' },
      Bollywood: { Verse: 'I iii IV I', Pre: 'vi IV V V', Chorus: 'I V vi IV', Bridge: 'IV V I vi' },
      'Punjabi pop': { Verse: 'vi IV I V', Pre: 'IV V IV V', Chorus: 'vi IV I V', Bridge: 'IV I V V' },
      Country: { Verse: 'I IV I V', Pre: 'IV V I I', Chorus: 'I V vi IV', Bridge: 'IV I V V' },
      'Ghazal / Sufi': { Verse: 'I IV V I', Pre: 'vi IV V V', Chorus: 'I V IV I', Bridge: 'IV V vi V' },
    },
    minor: {
      Pop: { Verse: 'i VI III VII', Pre: 'iv VI VII VII', Chorus: 'VI VII i i', Bridge: 'iv v VI VII' },
      'Hip-hop': { Verse: 'i VI i VI', Pre: 'iv iv v v', Chorus: 'i iv VI v', Bridge: 'VI VII i i' },
      'R&B': { Verse: 'i7 iv7 VII7 IIImaj7', Pre: 'VImaj7 iv7 v7 v7', Chorus: 'i7 VImaj7 iv7 v7', Bridge: 'iv7 v7 VImaj7 VII7' },
      'Indie folk': { Verse: 'i VII VI VII', Pre: 'III VII iv iv', Chorus: 'VI III VII i', Bridge: 'iv i VII VII' },
      Rock: { Verse: 'i VII VI VII', Pre: 'iv VI VII VII', Chorus: 'i VI III VII', Bridge: 'VI VII i i' },
      EDM: { Verse: 'i VI III VII', Pre: 'VI VII VI VII', Chorus: 'i VI III VII', Bridge: 'iv iv VI VII' },
      'Lo-fi': { Verse: 'i7 iv7 VII7 IIImaj7', Pre: 'VImaj7 v7 i7 i7', Chorus: 'iv7 v7 i7 VImaj7', Bridge: 'VImaj7 VII7 i7 i7' },
      Bollywood: { Verse: 'i iv VII III', Pre: 'VI iv V V', Chorus: 'i VI VII i', Bridge: 'iv i V V' },
      'Punjabi pop': { Verse: 'i VI VII i', Pre: 'VI VII VI VII', Chorus: 'i VII VI VII', Bridge: 'iv iv VII VII' },
      Country: { Verse: 'i VI VII i', Pre: 'iv VII III III', Chorus: 'VI VII i i', Bridge: 'iv i VII VII' },
      'Ghazal / Sufi': { Verse: 'i iv VII i', Pre: 'VI iv V V', Chorus: 'i VII VI V', Bridge: 'iv V i i' },
    },
  };
  // which vibes sit in a minor key, and the default key for each mode (easy on guitar)
  const MINOR_VIBES = new Set(['Heartbroken', 'Nostalgic', 'Angry']);
  const DEFAULT_KEY = { major: 'G', minor: 'A' };

  /** "bVII7" in G major -> "F7"; "ii7" -> "Am7" */
  function chordName(token, key, mode) {
    const m = token.match(/^(b|#)?([ivIV]+)(.*)$/); if (!m) return token;
    const [, acc, roman, ext] = m, deg = ROMAN[roman.toUpperCase()];
    const scale = mode === 'minor' ? MINOR : MAJOR;
    const semis = (NOTES.indexOf(key) + scale[deg] + (acc === 'b' ? -1 : acc === '#' ? 1 : 0) + 12) % 12;
    const minorQ = roman === roman.toLowerCase();
    return NOTES[semis] + (ext === 'maj7' ? 'maj7' : ext === '7' ? (minorQ ? 'm7' : '7') : (minorQ ? 'm' : ''));
  }
  const SECTION_OF = t => /pre/i.test(t) ? 'Pre' : /chorus|hook/i.test(t) ? 'Chorus' : /bridge|middle/i.test(t) ? 'Bridge' : 'Verse';

  /** progressions for a genre and vibe; key defaults by mode, transpose shifts it by semitones */
  function progression(genre, vibe, opts = {}) {
    const mode = opts.mode || (MINOR_VIBES.has(vibe) ? 'minor' : 'major');
    const base = opts.key || DEFAULT_KEY[mode];
    const key = NOTES[(NOTES.indexOf(base) + (opts.transpose || 0) + 120) % 12];
    const p = PROG[mode][genre] || PROG[mode].Pop;
    const sections = {};
    Object.entries(p).forEach(([sec, str]) => { const roman = str.split(' '); sections[sec] = { roman, chords: roman.map(r => chordName(r, key, mode)) }; });
    return { key, mode, label: key + (mode === 'minor' ? ' minor' : ' major'), sections, capo: capoFor(key, mode) };
  }
  /** a capo position that lets a guitarist play open shapes */
  function capoFor(key, mode) {
    const open = mode === 'minor' ? ['A', 'E', 'D'] : ['G', 'C', 'D', 'A', 'E'];
    if (open.includes(key)) return null;
    for (let fret = 1; fret <= 7; fret++) for (const shape of open) if (NOTES[(NOTES.indexOf(shape) + fret) % 12] === key) return { fret, shape: shape + (mode === 'minor' ? 'm' : '') };
    return null;
  }

  /* ---------- rhyme finder ---------- */
  const WORDS = (`love above glove dove shove of enough
night light bright sight fight right tight might flight white kite bite write height tonight alright ignite delight
day way stay play say away okay pray gray grey sway today stray display delay replay ballet runway highway
heart start part apart art smart chart dart restart
fire higher desire wire tire liar choir inspire entire admire empire
rain again pain train chain brain lane plane remain explain insane campaign champagne
time rhyme climb lime crime prime chime dime sublime
home alone phone stone bone tone zone known shown grown own throne cologne unknown
mind find kind blind behind remind signed designed rewind unwind
you true blue through new do two too who knew view crew few grew threw blew overdue
me free see be sea tree three key we agree degree tea guarantee
go slow know show glow snow flow low below although radio tomorrow
eyes skies lies cries rise surprise wise ties size goodbyes disguise sunrise
dream seem team stream beam scream gleam extreme cream
gone on song long strong wrong along belong
fall all call wall small tall hall ball crawl recall waterfall
city pretty pity witty
road load code showed owed glowed slowed explode episode
street feet beat heat meet sweet seat repeat complete defeat
dance chance glance romance advance trance
sky why fly high try cry lie goodbye die bye
cold gold hold told old bold fold sold
dark park spark mark
door floor more before shore core four roar pour explore ignore
place space face race grace base chase embrace
hand stand land band planned understand demand sand grand
morning warning
tears years fears clears near clear here dear appear disappear atmosphere
need speed bleed feed seed read freed indeed
touch much such clutch
world girl swirl curl pearl twirl
storm warm form born torn worn
hope rope cope scope slope
river shiver deliver forgiver
money honey funny sunny
lonely only
forever never ever whatever together weather clever
yesterday
moon soon tune june noon spoon balloon
star far car are bar guitar scar
summer drummer
broken open spoken token
believe leave grieve receive sleeve
shine mine line fine sign wine divine
real feel heal deal steal reveal
alive drive five survive arrive thrive
crazy lazy hazy daisy maybe baby
chai sky bye high
dil mil
pyaar yaar intezaar baar
raat baat saath haath
`).split(/\s+/).filter(Boolean);

  const VOWELS = /[aeiouy]+/g;
  /** count syllables in an English word (rough but steady) */
  function sylWord(w) {
    w = w.toLowerCase().replace(/[^a-z]/g, ''); if (!w) return 0; if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const m = w.match(VOWELS); return Math.max(1, m ? m.length : 1);
  }
  /** the rhyming tail: last vowel group plus what follows, with a few spellings folded together */
  // English spelling to a rough sound: "ai" = the vowel in night, "ei" = day, "ii" = see, "ou" = go, "u" = blue
  function tail(w) {
    w = w.toLowerCase().replace(/[^a-z]/g, '');
    w = w.replace(/ph/g, 'f').replace(/ck/g, 'k').replace(/ai/g, 'ei').replace(/[ae]y$/, 'ei').replace(/eigh/g, 'ei').replace(/igh/g, 'ai');
    w = w.replace(/([^aeiou])([aiou])([^aeiouwy])e$/, (m, c, v, k) => c + ({ a: 'ei', i: 'ai', o: 'ou', u: 'u' })[v] + k); // magic e: kite, lane, stone, tune
    w = w.replace(/([^aeiou])(ie|ye)$/, '$1ai');                    // lie, bye
    if (/^[^aeiou]+y$/.test(w)) w = w.replace(/y$/, 'ai');           // sky, fly, why
    if (w.length > 3) w = w.replace(/([^aeiou])e$/, '$1');           // silent e: love, above
    w = w.replace(/ee|ea/g, 'ii').replace(/([^aeiou])y$/, '$1ii').replace(/^([^aeiou]+)e$/, '$1ii'); // see, sea, baby, me
    w = w.replace(/oa/g, 'ou').replace(/([^aeiou])o$/, '$1ou').replace(/ow$/, 'ou');               // road, go, slow
    w = w.replace(/oo|ue$|ew$|^you$/g, 'u');                                                       // moon, blue, new, you
    const m = w.match(/[aeiouy]+[^aeiouy]*$/);
    return m ? m[0] : w;
  }
  const vowelOf = t => (t.match(/^[aeiouy]+/) || [''])[0];
  /** perfect rhymes share the tail; near rhymes share the vowel sound only */
  function rhymes(word, extra = []) {
    const w = word.toLowerCase().trim().split(/\s+/).pop().replace(/[^a-z]/g, ''); if (!w) return { perfect: [], near: [] };
    const t = tail(w), v = vowelOf(t);
    const pool = [...new Set(WORDS.concat(extra.map(x => x.toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean)))].filter(x => x !== w);
    const perfect = [], near = [];
    pool.forEach(x => { const tx = tail(x); if (tx === t) perfect.push(x); else if (v && vowelOf(tx) === v && tx.length > 1) near.push(x); });
    const bySyl = (a, b) => sylWord(a) - sylWord(b) || a.localeCompare(b);
    return { perfect: perfect.sort(bySyl).map(x => ({ word: x, syl: sylWord(x) })), near: near.sort(bySyl).slice(0, 30).map(x => ({ word: x, syl: sylWord(x) })) };
  }

  /* ---------- tap tempo ---------- */
  /** BPM from tap times in ms: median of the last 8 intervals; null until 4 taps */
  function bpmFromTaps(times) {
    if (times.length < 4) return null;
    const iv = []; for (let i = Math.max(1, times.length - 8); i < times.length; i++) iv.push(times[i] - times[i - 1]);
    const s = iv.slice().sort((a, b) => a - b), med = s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    return med > 0 ? Math.round(60000 / med) : null;
  }
  /** a word for a tempo, to match a vibe */
  const tempoWord = bpm => bpm < 66 ? 'very slow (ballad)' : bpm < 80 ? 'slow' : bpm < 100 ? 'mid-tempo' : bpm < 120 ? 'upbeat' : bpm < 140 ? 'fast (dance)' : 'very fast';

  const api = { NOTES, progression, chordName, capoFor, SECTION_OF, rhymes, sylWord, tail, bpmFromTaps, tempoWord, WORDS };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.LyricMusic = api;
})();
