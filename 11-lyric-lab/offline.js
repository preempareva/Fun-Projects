/*
 * Offline songwriting engine for Lyric Lab.
 * It builds lyrics from rhyme families of pre-written lines, picks lines
 * close to the syllable target, follows the rhyme scheme and weaves in
 * the user's names, places and keywords. AI mode is much better; this is
 * a reliable no-network draft.
 */
(function () {
  const GENRES = {
    'Pop': { inst: 'bright synths, punchy drums, clean electric guitar', bpm: 112 },
    'Hip-hop': { inst: 'boom-bap drums, deep 808s, vinyl samples', bpm: 92 },
    'R&B': { inst: 'warm keys, smooth bass, finger snaps, lush harmonies', bpm: 78 },
    'Indie folk': { inst: 'acoustic guitar, soft kick, handclaps, warm room mic', bpm: 100 },
    'Rock': { inst: 'driving electric guitars, live drums, bass', bpm: 128 },
    'EDM': { inst: 'supersaw leads, sidechained pads, four-on-the-floor kick, big drop', bpm: 126 },
    'Lo-fi': { inst: 'dusty piano, tape hiss, lazy drums, mellow bass', bpm: 80 },
    'Bollywood': { inst: 'strings, dholak, tabla, piano, cinematic swell', bpm: 96 },
    'Punjabi pop': { inst: 'dhol, tumbi, heavy bass, claps', bpm: 104 },
    'Country': { inst: 'acoustic guitar, pedal steel, fiddle, brushed drums', bpm: 98 },
    'Ghazal / Sufi': { inst: 'harmonium, tabla, sarangi, soft tanpura drone', bpm: 70 },
  };
  const VIBES = {
    'Happy': 'joyful, upbeat, sunny', 'Romantic': 'tender, intimate, warm', 'Heartbroken': 'aching, raw, bittersweet',
    'Nostalgic': 'wistful, dreamy, reflective', 'Hype': 'energetic, confident, anthemic', 'Chill': 'laid-back, mellow, breezy',
    'Hopeful': 'uplifting, open, rising', 'Angry': 'fierce, gritty, defiant', 'Funny': 'playful, cheeky, tongue-in-cheek',
  };

  // tag: n = neutral, s = sad/nostalgic, h = hype/angry
  const BANK = {
    en: [
      { tag: 'n', lines: ['We were running through {P} in the middle of the night', 'Every window burning with a borrowed kind of light', 'Hold on to me, {N}, tell me it\'ll be alright', 'Singing out of tune but every word felt right', 'Two shadows dancing where the streets are bright', 'I don\'t wanna sleep, I wanna stay up tonight'] },
      { tag: 'n', lines: ['You took the long way straight into my heart', 'We were never really meant to come apart', 'Every little ending is another start', 'Painting {K} like a work of art', 'Even in the dark you always know your part'] },
      { tag: 'n', lines: ['Dancing like idiots out in the rain', 'I would miss that train a hundred times again', 'Laughing so hard that it almost turned to pain', 'Writing {N} on the window of the train', 'Every street we walk is a brand new lane'] },
      { tag: 'n', lines: ['Every road with you is the road back home', 'I was never any good at being on my own', 'Your voice is still ringing in my phone', 'Turning {P} into the best place I have known', 'We carved our names into the old stone'] },
      { tag: 'n', lines: ['Everything I want begins and ends with you', 'Coldest nights and still you pulled me through', 'Tell me all the stories that we tell are true', 'Every sky was grey until it turned to blue', 'Funny how {K} still feels new'] },
      { tag: 'n', lines: ['We don\'t need a map, we\'re gonna find a way', 'Give me one more minute, baby, stay', 'Turn the radio up and let it play', 'I remember {K} every single day', 'Some things never really fade away'] },
      { tag: 'n', lines: ['Paper planes against the open sky', 'We were never scared to ask it why', 'Close your eyes and tell me we can fly', 'Never had to practise a goodbye', '{N}, it\'s you and me, we\'re running high'] },
      { tag: 'n', lines: ['Give it all, we\'re running out of time', 'Every little thing you are is mine', 'We were walking on the edge of the line', 'Under {P} we were doing fine', 'Let the city lights around us shine'] },
      { tag: 'n', lines: ['Hold me close and never let me go', 'Take it easy, take it nice and slow', 'There\'s a fire only we would know', 'Leave the world behind and steal the show', 'Even {K} has a certain glow'] },
      { tag: 's', lines: ['Now the songs we used to love are gone', 'I still leave the porch light on', 'Wearing your old sweater till the dawn', 'Telling everyone that I\'ve moved on', 'Funny how {K} still lingers on'] },
      { tag: 's', lines: ['Your side of the bed is cold', 'All the words we never told', 'Like a photograph getting old', 'Something I could never hold', 'Every promise that we sold'] },
      { tag: 's', lines: ['I still drive past {P} sometimes', 'Hearing you in all the old rhymes', 'Counting all the could-have-been times', 'Reading every one of the signs'] },
      { tag: 'h', lines: ['Hands up, we\'re coming for the crown', 'Loudest crew in the whole town', 'Never gonna let the vibe drown', 'Shake the whole place till it\'s falling down', '{N} in the front and we don\'t back down'] },
      { tag: 'h', lines: ['Turn it up until the speakers blow', 'Everybody\'s moving, here we go', 'Running {P} like we own the show', 'Fast lane living, never moving slow'] },
      { tag: 'h', lines: ['Strike a match, we\'re burning like a fire', 'Every time they doubt us we go higher', 'Hungry hearts and nothing but desire', 'Louder than a stadium choir'] },
    ],
    hinglish: [
      { tag: 'n', lines: ['Saari saari raat, bas teri hi baat', 'Haathon mein ho tera haath', 'Chal na, chalein aaj ki raat', '{P} ki galiyon mein tera saath', 'Bina kahe samajh gaye har baat'] },
      { tag: 'n', lines: ['Dhadakta hai yeh pagal dil', 'Har raaste pe tu jaaye mil', 'Tu hi meri manzil', 'Phoolon sa jaaye yeh khil', '{N}, tu hi meri manzil'] },
      { tag: 'n', lines: ['Tu hi mera yaar', 'Kar le thoda intezaar', '{N}, tujhse hi hai pyaar', 'Ek baar aur, bas ek baar', 'Dil ne maan li haar'] },
      { tag: 'n', lines: ['Tu hi meri zindagi', 'Teri yaadon ki bandagi', 'Jaise baarish mein taazgi', 'Chhoti si yeh dillagi'] },
      { tag: 's', lines: ['Badla badla sa mausam', 'Thodi khushi, zyada gham', 'Tere bina adhoore hum', '{K} mein kho gaye hum'] },
      { tag: 's', lines: ['Khaali khaali sa yeh kamra', 'Aankhon mein tera chehra', 'Yaadon ka hai pehra', 'Dil pe zakhm gehra'] },
      { tag: 'h', lines: ['Volume full, chal shor macha', 'Aaj toh poora floor hila', '{P} mein apna naam bana', 'Rukna nahi, bas chalta ja'] },
      { tag: 'h', lines: ['Dil mein aag, aankhon mein khwaab', 'Har sawaal ka ek jawaab', 'Apni duniya, apna hisaab', 'Likhenge hum apni kitaab'] },
    ],
    hi: [
      { tag: 'n', lines: ['सारी सारी रात, बस तेरी ही बात', 'हाथों में हो तेरा हाथ', 'चल ना, चलें आज की रात', 'बिन कहे समझ गए हर बात'] },
      { tag: 'n', lines: ['धड़कता है ये पागल दिल', 'हर रस्ते पे तू जाए मिल', 'तू ही मेरी मंज़िल', 'फूलों सा जाए ये खिल'] },
      { tag: 'n', lines: ['तू ही मेरा यार', 'कर ले थोड़ा इंतज़ार', 'तुझसे ही है प्यार', 'एक बार और, बस एक बार'] },
      { tag: 's', lines: ['तू ही मेरी ज़िंदगी', 'तेरी यादों की बंदगी', 'जैसे बारिश में ताज़गी', 'छोटी सी ये दिल्लगी'] },
      { tag: 's', lines: ['बदला बदला सा मौसम', 'थोड़ी खुशी, ज़्यादा ग़म', 'तेरे बिना अधूरे हम', 'यादों में खो गए हम'] },
      { tag: 'h', lines: ['दिल में आग, आँखों में ख़्वाब', 'हर सवाल का एक जवाब', 'अपनी दुनिया, अपना हिसाब', 'लिखेंगे हम अपनी किताब'] },
    ],
  };

  const STRUCTURES = {
    vc: [['Verse 1', 4], ['Chorus', 4], ['Verse 2', 4], ['Chorus', 4]],
    full: [['Verse 1', 4], ['Pre-Chorus', 2], ['Chorus', 4], ['Verse 2', 4], ['Pre-Chorus', 2], ['Chorus', 4], ['Bridge', 4], ['Chorus', 4]],
    rap: [['Intro', 2], ['Verse 1', 8], ['Hook', 4], ['Verse 2', 8], ['Hook', 4]],
    short: [['Hook', 4], ['Verse', 4], ['Hook', 4]],
  };
  const STOP = new Set('the and that with this from have were they there their what when where which about would could should into just like your you our out then than them been being because after before over under very really some more most much also only even back down here time made make felt feel went going were will shall dont didnt cant wont its it\'s ended up'.split(' '));

  /* ---------- syllables and rhyme ---------- */
  function syllablesWord(w) {
    w = w.toLowerCase().replace(/[^a-z]/g, '');
    if (!w) return 0;
    if (w.length <= 3) return 1;
    w = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
    const m = w.match(/[aeiouy]{1,2}/g);
    return Math.max(1, m ? m.length : 1);
  }
  function syllables(line, lang) {
    if (/[ऀ-ॿ]/.test(line)) {
      // Devanagari: count aksharas = consonants not followed by halant, plus independent vowels
      let n = 0; const s = [...line];
      for (let i = 0; i < s.length; i++) {
        const c = s[i].charCodeAt(0);
        const isCons = (c >= 0x0915 && c <= 0x0939) || (c >= 0x0958 && c <= 0x095F);
        const isVowel = c >= 0x0905 && c <= 0x0914;
        if (isVowel) n++;
        else if (isCons && !(s[i + 1] && s[i + 1].charCodeAt(0) === 0x094D)) n++;
      }
      return n;
    }
    if (lang === 'hinglish') {
      return line.toLowerCase().replace(/[^a-z\s]/g, '').split(/\s+/).filter(Boolean)
        .reduce((a, w) => a + Math.max(1, (w.match(/[aeiou]+/g) || []).length), 0);
    }
    return line.split(/\s+/).reduce((a, w) => a + syllablesWord(w), 0);
  }
  function rhymeKey(line) {
    const words = line.trim().replace(/[.,!?;:"'।)]+$/g, '').split(/\s+/);
    const last = (words[words.length - 1] || '').toLowerCase();
    if (/[ऀ-ॿ]/.test(last)) return [...last].slice(-2).join('');
    const w = last.replace(/[^a-z]/g, '');
    const m = w.match(/[aeiouy]+[^aeiouy]*$/);
    return m ? m[0].replace(/e$/, '') || m[0] : w;
  }

  /* ---------- helpers ---------- */
  function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function parseDetails(opts) {
    const parts = (opts.details || '').split(/[,;\n]/).map(s => s.trim()).filter(Boolean);
    const names = parts.filter(p => /^[A-Z][a-z]+$/.test(p));
    const places = parts.filter(p => !names.includes(p) && /[A-Z]/.test(p));
    const others = parts.filter(p => !names.includes(p) && !places.includes(p));
    const storyWords = (opts.story || '').toLowerCase().replace(/[^a-z\s]/g, ' ').split(/\s+/).filter(w => w.length >= 4 && !STOP.has(w));
    const freq = {}; storyWords.forEach(w => { freq[w] = (freq[w] || 0) + 1; });
    const keywords = others.concat(Object.keys(freq).sort((a, b) => freq[b] - freq[a]).slice(0, 6));
    return { names, places, keywords };
  }
  function fill(line, d, r) {
    const pick = arr => arr[Math.floor(r() * arr.length)];
    return line
      .replace('{N}', d.names.length ? pick(d.names) : 'baby')
      .replace('{P}', d.places.length ? pick(d.places) : 'the city')
      .replace('{K}', d.keywords.length ? pick(d.keywords) : 'this feeling');
  }
  function families(opts) {
    const bank = BANK[opts.lang] || BANK.en;
    const sad = /Heartbroken|Nostalgic/.test(opts.vibe), hype = /Hype|Angry/.test(opts.vibe);
    const out = [];
    bank.forEach(f => {
      let w = 1;
      if (f.tag === 's') w = sad ? 4 : 0.3;
      if (f.tag === 'h') w = hype ? 4 : 0.3;
      if (f.tag === 'n' && (sad || hype)) w = 1;
      for (let i = 0; i < Math.round(w * 2); i++) out.push(f);
    });
    return out;
  }
  function pairPattern(scheme, n) {
    // returns array of group ids per line index; null = free line
    const g = [];
    for (let i = 0; i < n; i++) {
      if (scheme === 'AABB') g.push('p' + Math.floor(i / 2));
      else if (scheme === 'ABAB') g.push('p' + (Math.floor(i / 4) * 2 + (i % 2)));
      else if (scheme === 'XAXA') g.push(i % 2 ? 'p' + Math.floor(i / 4) : null);
      else g.push(null);
    }
    return g;
  }
  function chooseLine(fam, used, target, opts, d, r) {
    const cands = fam.lines.map(l => fill(l, d, r)).filter(l => !used.has(l));
    if (!cands.length) return null;
    cands.sort((a, b) => Math.abs(syllables(a, opts.lang) - target * 1.2) - Math.abs(syllables(b, opts.lang) - target * 1.2) + (r() - 0.5) * 3);
    return cands[0];
  }

  function buildSection(type, n, opts, d, r, used, locked) {
    const fams = families(opts);
    const groups = pairPattern(opts.scheme, n);
    const famFor = {};
    const lines = [];
    for (let i = 0; i < n; i++) {
      if (locked && locked[i] != null) { lines.push(locked[i]); continue; }
      const gid = groups[i];
      let fam = gid && famFor[gid];
      let line = null;
      if (gid && !fam) {
        // a new rhyme group: pick a family that still has an unused line for every line in the group,
        // so the pair does not run dry and end on a word that does not rhyme
        const need = groups.filter((g, k) => g === gid && !(locked && locked[k] != null)).length;
        const free = f => f.lines.filter(l => !used.has(fill(l, d, () => 0))).length;
        for (let k = 0; k < 20 && !fam; k++) { const f = fams[Math.floor(r() * fams.length)]; if (free(f) >= need) fam = f; }
      }
      for (let tries = 0; tries < 12 && !line; tries++) {
        if (!fam || tries > 0) fam = fams[Math.floor(r() * fams.length)];
        line = chooseLine(fam, used, opts.syllables, opts, d, r);
      }
      if (gid) famFor[gid] = fam;
      line = line || fill(fams[0].lines[0], d, r);
      used.add(line); lines.push(line);
    }
    return { type, lines };
  }

  function titleFor(opts, d, r) {
    if (d.places.length && r() < 0.5) return 'Nights on ' + d.places[0];
    if (d.keywords.length) return d.keywords[0].replace(/\b\w/g, c => c.toUpperCase());
    return { Happy: 'Sunshine Again', Romantic: 'Only You', Heartbroken: 'Porch Light', Nostalgic: 'Back Then', Hype: 'Run It Up', Chill: 'Slow Sunday', Hopeful: 'Open Sky', Angry: 'No More', Funny: 'Bad Singers Club' }[opts.vibe] || 'Untitled';
  }

  function generate(opts, prev) {
    const r = rng((Date.now() ^ (opts.story || '').length * 2654435761) >>> 0);
    const d = parseDetails(opts);
    const used = new Set();
    const structure = STRUCTURES[opts.structure] || STRUCTURES.full;
    const sections = []; let chorus = null;
    structure.forEach(([type, n], si) => {
      const isHook = /^(Chorus|Hook)$/.test(type);
      const prevSec = prev && prev.sections[si];
      const locked = prevSec ? prevSec.lines.map((l, i) => (prevSec.locked && prevSec.locked[i] ? l : null)) : null;
      if (isHook && chorus && !(locked && locked.some(x => x != null))) { sections.push({ type, lines: chorus.lines.slice(), repeat: true }); return; }
      const sec = buildSection(type, n, opts, d, r, used, locked);
      if (isHook && !chorus) {
        // put a name or place into the hook so it feels personal
        if (!(locked && locked[0] != null) && (d.names.length || d.places.length)) {
          const tag = d.names[0] || d.places[0];
          const l0 = sec.lines[0];
          if (!l0.includes(tag)) sec.lines[0] = tag + ', ' + (/^I\b/.test(l0) || /[ऀ-ॿ]/.test(l0) ? l0 : l0.charAt(0).toLowerCase() + l0.slice(1));
        }
        chorus = sec;
      }
      if (prevSec && prevSec.locked) sec.locked = prevSec.locked.slice();
      sections.push(sec);
    });
    return { title: prev && prev.titleLocked ? prev.title : titleFor(opts, d, r), sections, suno: sunoPrompt(opts), source: 'offline' };
  }

  function rewriteLine(opts, song, si, li) {
    const r = rng(Date.now() >>> 0);
    const d = parseDetails(opts);
    const sec = song.sections[si];
    const used = new Set(song.sections.flatMap(s => s.lines));
    // try to keep the rhyme with its partner line
    const groups = pairPattern(opts.scheme, sec.lines.length);
    const partnerIdx = groups[li] ? groups.findIndex((g, i) => g === groups[li] && i !== li) : -1;
    const bank = BANK[opts.lang] || BANK.en;
    let fam = null;
    if (partnerIdx >= 0) {
      const key = rhymeKey(sec.lines[partnerIdx]);
      fam = bank.find(f => f.lines.some(l => rhymeKey(l) === key));
    }
    fam = fam || families(opts)[Math.floor(r() * families(opts).length)];
    return chooseLine(fam, used, opts.syllables, opts, d, r) || sec.lines[li];
  }

  function sunoPrompt(opts) {
    const g = GENRES[opts.genre] || GENRES.Pop;
    const v = VIBES[opts.vibe] || '';
    const lang = opts.lang === 'en' ? 'English vocals' : opts.lang === 'hi' ? 'Hindi vocals' : 'Hinglish vocals (Hindi and English)';
    return `${opts.genre.toLowerCase()}, ${v}, ${g.inst}, ${g.bpm} bpm, ${lang}, catchy chorus, clear lead vocal`;
  }

  window.LyricOffline = { GENRES, VIBES, STRUCTURES, generate, rewriteLine, syllables, rhymeKey, sunoPrompt };
})();
