/*
 * Reel Lab helpers with no DOM: beat detection, tap tempo, hook formulas and hashtag packs.
 * UMD: window.ReelPacks in the browser, module.exports in Node (unit tests).
 */
(function () {
  /* ---------- tempo ---------- */
  /** BPM from tap times in ms: median of the last 8 intervals; null until 4 taps */
  function bpmFromTaps(times) {
    if (times.length < 4) return null;
    const iv = []; for (let i = Math.max(1, times.length - 8); i < times.length; i++) iv.push(times[i] - times[i - 1]);
    const s = iv.slice().sort((a, b) => a - b), med = s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
    return med > 0 ? Math.round(60000 / med) : null;
  }

  /**
   * Estimate tempo from mono samples.
   * 1. energy per ~11.6 ms hop, 2. onset strength = rise in energy, 3. autocorrelation over 60-190 BPM,
   * 4. prefer a tempo in 80-160 (halving or doubling), 5. beat phase = offset that lines up most onsets.
   * Returns { bpm, confidence (0..1), firstBeat (s), loudest: start (s) of the loudest `windowS` seconds, on a beat }.
   */
  function detectBPM(samples, sampleRate, windowS = 15) {
    const hop = Math.max(1, Math.round(sampleRate * 0.0116)), n = Math.floor(samples.length / hop);
    if (n < 64) return null;
    const env = new Float32Array(n);
    for (let i = 0; i < n; i++) { let e = 0; const o = i * hop; for (let k = 0; k < hop; k++) { const v = samples[o + k]; e += v * v; } env[i] = Math.sqrt(e / hop); }
    const onset = new Float32Array(n);
    for (let i = 1; i < n; i++) onset[i] = Math.max(0, env[i] - env[i - 1]);
    // remove the mean so steady loudness does not dominate the correlation
    let mean = 0; for (let i = 0; i < n; i++) mean += onset[i]; mean /= n;
    for (let i = 0; i < n; i++) onset[i] -= mean;
    // soften single-frame spikes so the fractional-lag correlation is not pulled to whole frames
    const sm = new Float32Array(n), K = [1, 3, 4, 3, 1];
    for (let i = 0; i < n; i++) { let s = 0; for (let k = -2; k <= 2; k++) s += (onset[i + k] || 0) * K[k + 2]; sm[i] = s / 12; }
    const fps = sampleRate / hop, lagOf = bpm => 60 * fps / bpm;
    const corr = lag => { const L0 = Math.floor(lag), f = lag - L0; let s = 0; for (let i = 0; i + L0 + 1 < n; i++) s += sm[i] * (sm[i + L0] * (1 - f) + sm[i + L0 + 1] * f); return s; };
    let best = null, total = 0;
    const scores = [];
    for (let bpm = 60; bpm <= 190; bpm += 0.5) { const c = corr(lagOf(bpm)); scores.push([bpm, c]); if (c > 0) total += c; if (!best || c > best[1]) best = [bpm, c]; }
    if (!best || best[1] <= 0) return null;
    let bpm = best[0];
    // octave fold into the range most music is felt in, if that tempo also scores well
    const scoreAt = b => { const x = scores.find(s => Math.abs(s[0] - b) < 0.26); return x ? x[1] : 0; };
    while (bpm > 160 && scoreAt(bpm / 2) > best[1] * 0.5) bpm /= 2;
    while (bpm < 80 && scoreAt(bpm * 2) > best[1] * 0.5) bpm *= 2;
    // refine on a 4x finer, overlapping envelope: the coarse frames are too wide to tell 99 from 100
    const hop2 = Math.max(1, Math.round(hop / 4)), n2 = Math.floor((samples.length - hop) / hop2), fps2 = sampleRate / hop2;
    const on2 = new Float32Array(Math.max(0, n2)); let prev = 0, m2 = 0;
    for (let i = 0; i < n2; i++) { let e = 0; const o = i * hop2; for (let k = 0; k < hop; k++) { const v = samples[o + k]; e += v * v; } e = Math.sqrt(e / hop); on2[i] = i ? Math.max(0, e - prev) : 0; prev = e; m2 += on2[i]; }
    m2 /= Math.max(1, n2); for (let i = 0; i < n2; i++) on2[i] -= m2;
    const corr2 = lag => { const L0 = Math.floor(lag), f = lag - L0; let s = 0; for (let i = 0; i + L0 + 1 < n2; i++) s += on2[i] * (on2[i + L0] * (1 - f) + on2[i + L0 + 1] * f); return s; };
    let ref = bpm, rc = -Infinity; for (let b = bpm - 1.5; b <= bpm + 1.5; b += 0.05) { const c = corr2(60 * fps2 / b); if (c > rc) { rc = c; ref = b; } }
    bpm = Math.round(ref);
    // phase: which offset inside one beat lines up with the most onset energy
    const period = lagOf(bpm); let bestPh = 0, bestPhS = -Infinity;
    for (let ph = 0; ph < period; ph += 0.5) { let s = 0; for (let t = ph; t < n; t += period) s += onset[Math.floor(t)] || 0; if (s > bestPhS) { bestPhS = s; bestPh = ph; } }
    const firstBeat = bestPh / fps;
    // loudest window, snapped to a beat
    const win = Math.min(n, Math.round(windowS * fps)); let sum = 0; for (let i = 0; i < win; i++) sum += env[i];
    let bestW = sum, bestI = 0; for (let i = win; i < n; i++) { sum += env[i] - env[i - win]; if (sum > bestW) { bestW = sum; bestI = i - win + 1; } }
    const beatS = 60 / bpm, rawStart = bestI / fps;
    const loudest = Math.max(0, firstBeat + Math.round((rawStart - firstBeat) / beatS) * beatS);
    return { bpm, confidence: Math.max(0, Math.min(1, best[1] / Math.max(1e-9, total) * 25)), firstBeat: +firstBeat.toFixed(3), loudest: +loudest.toFixed(3) };
  }

  /* ---------- hook formulas ---------- */
  const HOOKS = {
    curiosity: ['Nobody talks about this part of {t}', 'I was not ready for {t}', 'The {t} detail everyone misses', 'Wait for the last shot', 'This changed how I see {t}'],
    pov: ['POV: you finally tried {t}', 'POV: {t}, but make it cinematic', 'POV: it is your first time at {t}', 'POV: you said yes to {t}'],
    list: ['3 things I wish I knew before {t}', '{n} seconds of {t}', '5 {t} mistakes I made so you do not', 'Rating every part of {t}'],
    story: ['I almost skipped {t}. Glad I did not.', 'How {t} actually went', 'Day 1 vs day 30 of {t}', 'This is your sign to try {t}'],
    challenge: ['Can you guess what happens next?', 'Tell me a better {t} than this', 'Hot take: {t} is overrated. Or is it?', 'Rate this {t} from 1 to 10'],
  };
  const STYLE_LABEL = { curiosity: 'Curiosity gap', pov: 'POV', list: 'List / number', story: 'Story', challenge: 'Ask the viewer' };
  /** hook lines for a topic, grouped by style; `seed` rotates which lines come first */
  function hookPack(topic, seconds, seed = 0) {
    const t = (topic || 'this').trim(), out = [];
    Object.entries(HOOKS).forEach(([style, list]) => {
      const k = seed % list.length, rot = list.slice(k).concat(list.slice(0, k));
      out.push({ style, label: STYLE_LABEL[style], lines: rot.slice(0, 3).map(h => h.replace(/\{t\}/g, t).replace(/\{n\}/g, seconds)) });
    });
    return out;
  }

  /* ---------- hashtag packs ---------- */
  // broad = huge and competitive, mid = active communities, niche = small and specific
  const NICHES = {
    travel: { re: /\b(travel|trip|goa|beach|mountain|trek|vacation|holiday|hotel|flight|island|city|explore|road ?trip|backpack)\b/i,
      broad: ['travel', 'wanderlust', 'explore'], mid: ['travelgram', 'traveldiaries', 'instatravel', 'travelreels', 'weekendgetaway'], niche: ['hiddengems', 'slowtravel', 'budgettravel', 'solotravel', 'travelcouple'] },
    food: { re: /\b(food|recipe|cook|bake|chai|coffee|dinner|lunch|breakfast|cafe|restaurant|biryani|pasta|cake|dessert|snack)\b/i,
      broad: ['food', 'foodie', 'recipe'], mid: ['foodreels', 'homecooking', 'easyrecipes', 'foodstagram', 'whatieatinaday'], niche: ['15minutemeals', 'onepotmeal', 'mealprep', 'comfortfood', 'streetfood'] },
    fitness: { re: /\b(gym|workout|fitness|run|running|yoga|lift|training|abs|cardio|marathon|health)\b/i,
      broad: ['fitness', 'workout', 'gym'], mid: ['fitnessreels', 'gymmotivation', 'homeworkout', 'fitnessjourney', 'trainingday'], niche: ['progressnotperfection', 'strengthtraining', 'beginnerworkout', 'runnersofinstagram', 'mobilityroutine'] },
    beauty: { re: /\b(makeup|skincare|skin|hair|beauty|glow|nails|grwm)\b/i,
      broad: ['beauty', 'makeup', 'skincare'], mid: ['grwm', 'makeuptutorial', 'skincareroutine', 'beautyreels', 'glowup'], niche: ['nomakeupmakeup', 'skincaretips', 'drugstoremakeup', 'haircareroutine', 'cleanbeauty'] },
    fashion: { re: /\b(outfit|ootd|fashion|style|wardrobe|closet|thrift|dress|shoes|streetwear)\b/i,
      broad: ['fashion', 'style', 'ootd'], mid: ['outfitideas', 'outfitinspo', 'fashionreels', 'styleinspo', 'whatiwore'], niche: ['capsulewardrobe', 'thriftflip', 'outfitrepeater', 'streetstyle', 'minimalstyle'] },
    tech: { re: /\b(tech|phone|laptop|setup|desk|gadget|app|code|coding|ai|review|unboxing)\b/i,
      broad: ['tech', 'technology', 'gadgets'], mid: ['techreels', 'desksetup', 'techtok', 'unboxing', 'productivity'], niche: ['setupinspo', 'techtips', 'workfromhome', 'minimalsetup', 'codinglife'] },
    pets: { re: /\b(dog|cat|puppy|kitten|pet|pets|doggo|paw)\b/i,
      broad: ['pets', 'dogsofinstagram', 'catsofinstagram'], mid: ['petreels', 'dogreels', 'catreels', 'funnypets', 'petlovers'], niche: ['adoptdontshop', 'rescuedog', 'zoomies', 'senior dogs', 'catlife'] },
    lifestyle: { re: /\b(day|morning|routine|life|vlog|home|weekend|productive|self ?care|study)\b/i,
      broad: ['lifestyle', 'reels', 'dayinmylife'], mid: ['morningroutine', 'vlog', 'selfcare', 'slowliving', 'reelsinstagram'], niche: ['thatgirl', 'productiveday', 'resetroutine', 'cozyvibes', 'studywithme'] },
  };
  const TEMPLATE_NICHE = { dayinlife: 'lifestyle', beforeafter: 'lifestyle', travel: 'travel', glowup: 'beauty', recipe: 'food', product: 'tech' };
  const tagify = s => String(s).toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  function guessNiche(topic, template) {
    for (const [k, v] of Object.entries(NICHES)) if (v.re.test(topic || '')) return k;
    return TEMPLATE_NICHE[template] || 'lifestyle';
  }
  /** a mixed pack: topic tag(s), 2 broad, 4 mid, 4 niche, plus reels; no duplicates, at most 12 */
  function hashtagPack(topic, template, niche) {
    const key = niche || guessNiche(topic, template), N = NICHES[key];
    const topicTags = (topic || '').split(/[,&]| and /).map(tagify).filter(x => x.length > 2).slice(0, 2);
    const all = topicTags.concat(N.broad.slice(0, 2), N.mid.slice(0, 4), N.niche.slice(0, 4), ['reels']).map(tagify).filter(Boolean);
    const tags = [...new Set(all)].slice(0, 12);
    return { niche: key, tags, groups: { topic: topicTags, broad: N.broad.slice(0, 2).map(tagify), mid: N.mid.slice(0, 4).map(tagify), niche: N.niche.slice(0, 4).map(tagify) } };
  }

  /* ---------- posting rhythm ---------- */
  /**
   * How often you post, from real post dates only (YYYY-MM-DD). `planned` = dated posts not out yet.
   * Returns the last post, gaps between posts, posts in the last 30/90 days, the weekday used most,
   * a week streak and one cell per week (Monday start) for the last `back` weeks and the next `ahead`.
   */
  function postingRhythm(posted, planned, today, back = 52, ahead = 4) {
    const ok = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
    const day = s => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10));
    const iso = t => new Date(t).toISOString().slice(0, 10);
    const D = 864e5, T = day(today);
    const P = [...new Set((posted || []).filter(ok))].filter(s => day(s) <= T).sort();
    const F = (planned || []).filter(ok).filter(s => day(s) >= T);
    const gaps = []; for (let i = 1; i < P.length; i++) gaps.push(Math.round((day(P[i]) - day(P[i - 1])) / D));
    const sorted = gaps.slice().sort((a, b) => a - b);
    const median = !sorted.length ? null : sorted.length % 2 ? sorted[sorted.length >> 1] : Math.round((sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2);
    const last = P[P.length - 1] || null;
    const within = n => P.filter(s => T - day(s) < n * D).length;
    const wd = [0, 0, 0, 0, 0, 0, 0]; P.forEach(s => wd[new Date(day(s)).getUTCDay()]++);
    const topN = Math.max(...wd), WD = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
    const monday = T - ((new Date(T).getUTCDay() + 6) % 7) * D;
    const weeks = [];
    for (let k = -(back - 1); k <= ahead; k++) {
      const a = monday + k * 7 * D, b = a + 7 * D;
      weeks.push({ start: iso(a), posted: P.filter(s => day(s) >= a && day(s) < b).length, planned: F.filter(s => day(s) >= a && day(s) < b).length, current: k === 0, future: k > 0 });
    }
    // streak: weeks in a row with a post, counting back from this week (or last week, if this week has none yet)
    let streak = 0; const past = weeks.filter(w => !w.future);
    for (let i = past.length - 1 - (past[past.length - 1] && !past[past.length - 1].posted ? 1 : 0); i >= 0 && past[i].posted; i--) streak++;
    return {
      count: P.length, last, daysSince: last ? Math.round((T - day(last)) / D) : null,
      in30: within(30), in90: within(90), medianGap: median, longestGap: sorted.length ? sorted[sorted.length - 1] : null,
      topWeekday: P.length >= 3 && topN >= 2 ? WD[wd.indexOf(topN)] : null, streak, weeks,
      thisWeek: weeks.find(w => w.current) || { posted: 0, planned: 0 },
    };
  }

  const api = { bpmFromTaps, detectBPM, hookPack, hashtagPack, guessNiche, postingRhythm, NICHES: Object.keys(NICHES) };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.ReelPacks = api;
})();
