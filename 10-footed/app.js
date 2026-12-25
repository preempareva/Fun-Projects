/* Footed: satire swipe game. Play money, fictional personas. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const KEY = 'footed.v2';
  AI.mountSettings();
  FP.help({ key: 'footed', title: 'How Footed works', steps: [
    'You play a made-up billionaire. People send receipts asking you to pay ("foot") their bill.',
    'Swipe right or press "Foot it" to pay, swipe left or "Pass" to skip. The pitch score says how convincing each ask is.',
    'Press "Switch role" to write your own ask and see if the billionaires bite.'],
    note: 'Satire: play money and fictional people only.' });

  /* ---------- fictional personas ---------- */
  const FIRST = ['Chadwick', 'Ophelia', 'Thaddeus', 'Valentina', 'Rex', 'Imogen', 'Bartholomew', 'Seraphina', 'Kip', 'Lucinda', 'Montgomery', 'Zara',
    'Percival', 'Anastasia', 'Leopold', 'Genevieve', 'Ignatius', 'Marisol', 'Fitzgerald', 'Odessa', 'Barnaby', 'Celestine', 'Rupert', 'Priyanka', 'Haruto', 'Ines'];
  const LAST = ['Moneybags', 'Goldvault', 'Yachtsworth', 'Offshore', 'Dividend', 'Bezelton', 'Hedgefield', 'Trustfund', 'Liquidity', 'Van Assets',
    'Coinsworth', 'Bullion', 'Capitalgain', 'Overdraft-Never', 'Penthouse', 'Escrow', 'Blue-Chip', 'Mintwood', 'Taxhaven', 'Riche'];
  const SUFFIX = ['III', 'Jr.', 'the Second', '', '', 'Esq.', 'IV', '', 'of the Cayman branch'];
  const SOURCE = ['inherited a sock empire', 'invented the self-stirring spoon', 'owns 40% of all beige paint', 'sold an app that does nothing', 'mines asteroids (allegedly)', 'runs a chain of moon spas', 'patented the concept of Tuesdays', 'flips private islands',
    'owns the rights to the word "synergy"', 'invented a subscription for oxygen (paused)', 'sells bottled fog', 'built a startup that rents out shadows', 'married into a cheese dynasty', 'won the lottery, then the other lottery', 'runs a podcast that only billionaires hear', 'franchised the high five'];
  // how a persona plays the game: how picky, how big a bill they will stomach, and their catchphrase
  const STYLES = [
    { key: 'soft', label: 'a soft touch', gen: [0.65, 0.9], cap: 500, quip: 'Oh, go on then.' },
    { key: 'shrewd', label: 'shrewd', gen: [0.3, 0.5], cap: 80, quip: 'Show me the numbers.' },
    { key: 'chaotic', label: 'chaotic', gen: [0.2, 0.95], cap: 1000, quip: 'I decide by coin flip. A gold coin.' },
    { key: 'showoff', label: 'a show-off', gen: [0.5, 0.75], cap: 2000, quip: 'Make it big or make it go away.' },
    { key: 'frugal', label: 'frugal (somehow)', gen: [0.25, 0.45], cap: 30, quip: 'I still reuse tea bags.' },
  ];
  const TASTE = [
    { key: 'pets', label: 'soft spot for pets', re: /\b(cat|dog|puppy|kitten|pet|parrot|hamster|goldfish)\b/i },
    { key: 'sob', label: 'loves a sob story', re: /\b(sad|cried|crying|broke|rent|emergency|hospital|sick|alone|heartbroken)\b/i },
    { key: 'audacity', label: 'rewards audacity', re: /\b(deserve|obviously|frankly|technically|investment|you owe|honestly)\b/i },
    { key: 'food', label: 'cannot resist food bills', re: /\b(pizza|biryani|croissant|coffee|chai|burger|sushi|dinner|lunch|brunch|snack|tacos?)\b/i },
    { key: 'romance', label: 'a hopeless romantic', re: /\b(date|anniversary|proposal|girlfriend|boyfriend|wife|husband|crush|wedding)\b/i },
    { key: 'family', label: 'calls their mum daily', re: /\b(mom|mum|mother|dad|father|grandma|nani|dadi|kids?|baby)\b/i },
    { key: 'travel', label: 'a frequent flyer', re: /\b(flight|airport|gate|train|taxi|uber|cab|bus|hotel|visa|passport|luggage)\b/i },
    { key: 'nerd', label: 'a closet nerd', re: /\b(thesis|exam|book|laptop|code|bug|wifi|usb|charger|game|library)\b/i },
    { key: 'fitness', label: 'a gym evangelist', re: /\b(gym|protein|run|marathon|yoga|shoes|bike|cycle|workout)\b/i },
  ];
  const FACES = ['🤵', '👸', '🧔', '👩‍💼', '🧑‍🚀', '🤴', '👴', '👵', '🧑‍🎤', '👩‍🦳', '🧕', '👨‍🍳', '🧙', '🦹'];
  const rand = a => a[Math.floor(Math.random() * a.length)];
  function persona(worthB) {
    const t = rand(TASTE), st = rand(STYLES);
    return { name: `${rand(FIRST)} ${rand(LAST)} ${rand(SUFFIX)}`.trim(), face: rand(FACES), source: rand(SOURCE), taste: t.key, tasteLabel: t.label,
      style: st.key, styleLabel: st.label, cap: st.cap, quip: st.quip,
      generosity: st.gen[0] + Math.random() * (st.gen[1] - st.gen[0]), worth: (worthB || (20 + Math.random() * 300)) * 1e9 };
  }
  const tastesIn = text => TASTE.filter(t => t.re.test(text || ''));
  const tasteRe = k => TASTE.find(t => t.key === k).re;

  /* ---------- pitch scoring ---------- */
  /** The pitch score, broken into the parts that make it up, so the pitch coach can show what helps. */
  function scoreParts(r) {
    const p = r.pitch || '', len = p.length, total = +r.total || 0, tastes = tastesIn(p);
    const comic = /\b(lol|technically|accidentally|apparently|somehow|allegedly|honestly|in my defen[cs]e)\b/i.test(p);
    return [
      { label: len < 25 ? 'Too short: tell the story' : len < 60 ? 'A bit short: add a detail' : len <= 220 ? 'Good length' : 'Long: trim it a little', pts: len < 25 ? -20 : len < 60 ? 0 : len <= 220 ? 12 : 4, tip: len < 60 },
      { label: /\d/.test(p) ? 'Has a specific number' : 'Add a number (time, price, count)', pts: /\d/.test(p) ? 6 : 0, tip: !/\d/.test(p) },
      { label: comic ? 'Comic timing ("technically", "apparently"...)' : 'Try a comic word: technically, apparently, somehow', pts: comic ? 10 : 0, tip: !comic },
      { label: tastes.length ? 'Hits a weak spot: ' + tastes.map(t => t.key).join(', ') : 'Mention a pet, food, family, travel...', pts: 4 * tastes.length, tip: !tastes.length },
      { label: 'Ends with ! or ?', pts: /[!?]/.test(p) ? 3 : 0 },
      { label: 'Has an emoji', pts: /\p{Extended_Pictographic}/u.test(p) ? 3 : 0 },
      { label: 'Begging ("please") is boring', pts: /\b(please|pls|plz)\b/i.test(p) ? -4 : 0, tip: /\b(please|pls|plz)\b/i.test(p) },
      { label: total ? `A ${money(total)} bill is a harder sell` : 'Bill size', pts: -Math.round(Math.min(30, Math.log10(Math.max(1, total)) * 9)) },
    ];
  }
  function score(r) {
    return Math.max(0, Math.min(100, Math.round(40 + scoreParts(r).reduce((a, x) => a + x.pts, 0))));
  }
  function decide(per, r) {
    const base = score(r) / 100;
    const bias = tasteRe(per.taste).test(r.pitch) ? 0.25 : 0;
    const pricey = per.cap && +r.total > per.cap ? 0.15 : 0; // over their comfort zone
    return base * 0.7 + per.generosity * 0.35 + bias - pricey + (Math.random() - 0.5) * 0.2 > 0.62;
  }
  const YES = ['Fine. Wiring it before I change my mind.', 'This amuses me. Done.', 'I have spent more on a single grape. Approved.', 'My accountant will weep. Footed.', 'You had me at "{where}".', 'Consider it a rounding error.'];
  const NO = ['I did not become rich by paying for {where}.', 'Pitch needs more drama. Pass.', 'I only fund things that make me laugh or cry. Neither.', 'My yacht needs new curtains. Pass.', 'Bold. Wrong, but bold. Pass.', '{name}, I respect the hustle. Still no.'];
  const fillLine = (s, r) => s.replace('{where}', r.where).replace('{name}', r.name);
  // one panel never repeats the same written line (two judges saying "Pitch needs more drama" read as a bug)
  async function react(per, r, yes, used = new Set()) {
    if (AI.enabled) {
      try {
        const d = await AI.json({
          system: 'You write one-line reactions for a satirical game where fictional, absurdly rich people decide whether to pay strangers\' small bills. Witty, kind-hearted, never cruel, no real people.',
          prompt: `Persona: ${per.name}, who ${per.source} and has a ${per.tasteLabel}.\nReceipt: ${r.where}, $${r.total}, from ${r.name}.\nPitch: "${r.pitch}"\nDecision already made: ${yes ? 'FOOT IT (pay)' : 'PASS'}.\nReturn JSON {"line": "one in-character sentence under 25 words explaining the decision"}`,
          maxTokens: 120, temperature: 0.9,
        });
        if (d && d.line) return String(d.line);
      } catch { /* offline line below */ }
    }
    const bank = (yes ? YES : NO).filter(l => !used.has(l)), line = rand(bank.length ? bank : yes ? YES : NO);
    used.add(line);
    return fillLine(line, r);
  }

  /* ---------- state ---------- */
  const SEED = [
    { where: 'Airport cafe, gate 14', total: 14.5, name: 'Ria', pitch: 'I paid $14.50 for a croissant that was mostly air. Technically you would be funding aviation.' },
    { where: 'Vet clinic', total: 86, name: 'Sam', pitch: 'My cat ate a hair tie, then looked at me like it was my fault. It was not my fault.' },
    { where: 'Biryani place, 2am', total: 9.2, name: 'Kabir', pitch: 'Ordered biryani at 2am to celebrate finishing my thesis. Then realised I had saved it as thesis_final_FINAL_v2 on a dead USB.' },
    { where: 'Flower shop', total: 32, name: 'Leo', pitch: 'Forgot our anniversary until 6pm. These flowers are load-bearing for my relationship.' },
    { where: 'Laundromat', total: 6.75, name: 'Ana', pitch: 'Washed a red sock with everything. I now own only pink clothes. Help me start over.' },
    { where: 'Bookstore', total: 23.99, name: 'Dev', pitch: 'Bought a book about minimalism. Also bought four other books. Honestly I see the irony.' },
    { where: 'Grandma\'s birthday cake', total: 41, name: 'Mira', pitch: 'Nani is turning 90 and asked for a cake shaped like a cricket bat. It is ugly and perfect.' },
    { where: 'Parking ticket', total: 60, name: 'Jon', pitch: 'Parked for 4 minutes to rescue a pigeon. The pigeon left without saying thanks. So did the warden.' },
    { where: 'Airport taxi', total: 48, name: 'Noor', pitch: 'Flight landed at 3am, the train was asleep, and the taxi driver told me his whole life story. Honestly worth it.' },
    { where: 'Phone charger, again', total: 19, name: 'Tom', pitch: 'This is my fourth charger this year. The other three are in hotels I will never visit again.' },
    { where: 'Gym day pass', total: 15, name: 'Aisha', pitch: 'Paid for a day pass, did one squat, then sat in the sauna for an hour. Technically a workout.' },
    { where: 'Library late fee', total: 3.4, name: 'Felix', pitch: 'Returned a book about time management 41 days late. I see it. You see it. Let us move on.' },
    { where: 'Kids birthday party', total: 140, name: 'Rosa', pitch: 'Twelve kids, one bouncy castle, zero survivors. My son says it was the best day of his life.' },
    { where: 'Sushi, regrettably', total: 72, name: 'Ken', pitch: 'Tried to impress a date with omakase. She ordered the most expensive thing and then told me she has a boyfriend.' },
    { where: 'Vet, emergency', total: 210, name: 'Lina', pitch: 'My dog ate an entire birthday cake, candles included. He is fine. He is also smug.' },
    { where: 'Coffee for the team', total: 27.5, name: 'Omar', pitch: 'Bought 9 coffees to apologise for breaking the build. Apparently 9 coffees do not fix a build.' },
    { where: 'Wedding gift', total: 95, name: 'Sara', pitch: 'My best friend is getting married and registered for a single, very specific, very expensive pan.' },
    { where: 'Marathon entry', total: 85, name: 'Dan', pitch: 'Signed up for a marathon at 1am after one motivational video. I currently run for buses only.' },
    { where: 'Late-night tacos', total: 11, name: 'Lupe', pitch: 'Three tacos at 1am after my shift. The taco guy knows my name, my order and my secrets.' },
    { where: 'Game on sale', total: 29.99, name: 'Ash', pitch: 'It was 70% off, which by my maths means I saved money. My bank disagrees with my maths.' },
  ];
  const fresh = () => ({ worth: 0, wired: 0, footed: 0, passed: 0, persona: null, queue: [], mine: [], board: [], history: [] });
  let S = Object.assign(fresh(), (() => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } })() || {});
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));
  const money = n => '$' + (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Number(n).toLocaleString(undefined, { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })); // $3.40, not $3.4

  function view(id) { ['v-role', 'v-verify', 'v-rich', 'v-poor'].forEach(v => $(v).classList.toggle('hidden', v !== id)); }
  document.querySelectorAll('[data-role]').forEach(b => b.onclick = () => {
    if (b.dataset.role === 'rich') { if (S.persona) startRich(); else view('v-verify'); }
    else { view('v-poor'); renderPanel(); renderPitchStats(); }
  });
  $('btn-home').onclick = () => view('v-role');
  $('btn-187').onclick = () => { $('networth').value = 187; };
  $('networth').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('btn-verify').click(); } });
  $('btn-verify').onclick = () => {
    const b = +$('networth').value; if (!b || b < 1) return toast('Billionaires only. At least $1B, please.');
    S.persona = persona(b); S.worth = b * 1e9; save(); startRich();
  };

  /* ---------- billionaire mode ---------- */
  // the same receipt never shows twice in the pile, and the ones you just swiped wait a while before coming back
  const rKey = r => r.name + '|' + r.pitch;
  function refill() {
    const pool = SEED.concat(S.mine.map(m => m.receipt));
    while (S.queue.length < 5) {
      const inQueue = new Set(S.queue.map(rKey)), recent = new Set(S.history.slice(-Math.min(12, Math.max(0, pool.length - 6))).map(h => rKey(h.r)));
      let pick = pool.filter(r => !inQueue.has(rKey(r)) && !recent.has(rKey(r)));
      if (!pick.length) pick = pool.filter(r => !inQueue.has(rKey(r)));
      if (!pick.length) pick = pool;
      S.queue.push(Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }, rand(pick)));
    }
  }
  function startRich() {
    // older saves could hold the same receipt twice in the pile: keep the first copy
    const seen = new Set(); S.queue = S.queue.filter(r => !seen.has(rKey(r)) && seen.add(rKey(r)));
    view('v-rich'); refill(); save();
    const p = S.persona;
    $('persona').innerHTML = `<div class="face">${p.face}</div><div><b>${esc(p.name)}</b><div class="muted">Fortune: ${esc(p.source)}. Weak spot: ${esc(p.tasteLabel)}.${p.styleLabel ? ` Style: ${esc(p.styleLabel)}.` : ''}</div>${p.quip ? `<div class="quip">"${esc(p.quip)}"</div>` : ''}</div><span class="spacer"></span><button class="ghost" id="btn-newp">New persona</button>`;
    $('btn-newp').onclick = () => { S.persona = persona(S.worth / 1e9); save(); startRich(); };
    renderDeck(); renderLedger();
  }
  function renderLedger() {
    $('l-wired').textContent = money(S.wired); $('l-footed').textContent = S.footed; $('l-passed').textContent = S.passed; $('l-worth').textContent = money(S.worth);
    $('btn-rewind').disabled = !S.history.length;
    renderStats();
  }
  /** what kind of billionaire your swipes say you are */
  function verdict(rate, n) {
    if (n < 5) return ['Still deciding', 'Swipe a few more receipts to get a verdict.'];
    if (rate >= 0.8) return ['Walking ATM', 'You say yes to nearly everything. Your accountant has stopped sleeping.'];
    if (rate >= 0.55) return ['Soft touch', 'A good story gets you every time.'];
    if (rate >= 0.3) return ['Discerning patron', 'You fund the best pitches and pass on the rest.'];
    if (rate >= 0.1) return ['Tough crowd', 'It takes something special to get your card out.'];
    return ['Dragon on a hoard', 'You have passed on almost everything. Respect.'];
  }
  function renderStats() {
    const h = S.history, yes = h.filter(x => x.dir > 0), n = h.length, rate = n ? yes.length / n : 0;
    const [title, sub] = verdict(rate, n);
    const big = yes.reduce((a, x) => (!a || x.r.total > a.r.total ? x : a), null);
    const avg = yes.length ? yes.reduce((a, x) => a + +x.r.total, 0) / yes.length : 0;
    const byTaste = {}; yes.forEach(x => tastesIn(x.r.pitch).forEach(t => { byTaste[t.label] = (byTaste[t.label] || 0) + 1; }));
    const tops = Object.entries(byTaste).sort((a, b) => b[1] - a[1]).slice(0, 4), max = Math.max(1, ...tops.map(t => t[1]));
    let streak = 0; for (let i = h.length - 1; i >= 0 && h[i].dir === h[h.length - 1].dir; i--) streak++;
    $('rich-stats').innerHTML = `<div class="verdict"><span class="muted">Your billionaire type</span><b>${title}</b><small class="muted">${sub}</small></div>
      <div class="kpi-row">
        <div class="kpi"><b>${Math.round(rate * 100)}%</b><span>footed</span></div>
        <div class="kpi"><b>${money(avg)}</b><span>average bill footed</span></div>
        <div class="kpi"><b>${big ? money(big.r.total) : '-'}</b><span>${big ? 'biggest: ' + esc(big.r.where) : 'biggest bill footed'}</span></div>
        <div class="kpi"><b>${n ? streak : 0}</b><span>${n ? (h[h.length - 1].dir > 0 ? 'yeses' : 'passes') + ' in a row' : 'streak'}</span></div>
      </div>
      ${tops.length ? `<div class="soft-spots"><small class="muted">What you fall for</small>${tops.map(([l, c]) => `<div class="ss"><span>${esc(l)}</span><div class="b"><div style="width:${c / max * 100}%"></div></div><b>${c}</b></div>`).join('')}</div>` : ''}`;
  }
  function renderDeck() {
    const top = S.persona;
    $('deck').innerHTML = S.queue.slice(0, 3).reverse().map(r => {
      const tags = tastesIn(r.pitch), likes = top && tags.some(t => t.key === top.taste);
      return `<div class="rc" data-id="${r.id}">
      <span class="stamp yes">FOOTED</span><span class="stamp no">PASS</span>
      <div class="where">${esc(r.where)}</div><div class="total">${money(r.total)}</div>
      <div class="pitch">${esc(r.pitch)}</div>${r.photo ? `<img src="${r.photo}" alt="receipt">` : ''}
      ${tags.length ? `<div class="tags">${tags.map(t => `<span class="${top && t.key === top.taste ? 'hit' : ''}">${esc(t.key)}</span>`).join('')}</div>` : ''}
      <div class="who">from ${esc(r.name)} &middot; <span title="How convincing the ask is, out of 100. Specific, funny and cheap asks score higher.">pitch score ${score(r)}/100</span>${likes ? ' &middot; <b class="like">your type of pitch</b>' : ''}</div></div>`;
    }).join('');
    attachDrag($('deck').lastElementChild);
  }
  let flying = false;
  /** v = horizontal speed in px/ms at release (0 for buttons and keys) */
  function swipe(dir, v = 0) {
    const card = $('deck').lastElementChild; if (!card || flying) return;
    const r = S.queue.shift();
    if (dir > 0) { S.wired += +r.total; S.worth -= +r.total; S.footed++; markMine(r, true); }
    else { S.passed++; markMine(r, false); }
    S.history.push({ dir, r, at: Date.now() }); if (S.history.length > 200) S.history.shift();
    // fly off along the throw: faster throws leave faster
    const cur = new DOMMatrixReadOnly(getComputedStyle(card).transform);
    const ms = v ? Math.max(180, Math.min(380, 380 - Math.abs(v) * 160)) : 300;
    card.querySelector(dir > 0 ? '.stamp.yes' : '.stamp.no').style.opacity = 1;
    card.style.transition = `transform ${ms}ms cubic-bezier(.2,.7,.3,1), opacity ${ms}ms`;
    card.style.transform = `translate(${dir * (innerWidth * 0.8 + 300)}px, ${cur.m42 + 60}px) rotate(${dir * 35}deg)`; card.style.opacity = 0;
    flying = true;
    const next = card.previousElementSibling; if (next) { next.style.transition = `transform ${ms}ms, filter ${ms}ms`; next.style.transform = 'none'; next.style.filter = 'none'; }
    refill(); save(); renderLedger();
    setTimeout(() => { flying = false; renderDeck(); }, ms);
    if (dir > 0) toast(`Wired ${money(r.total)} to ${r.name}. Your net worth barely noticed.`);
  }
  function rewind() {
    if (flying || !S.history.length) return; // popping mid-flight used to drop the swipe from history for good
    const last = S.history.pop();
    if (last.dir > 0) { S.wired -= +last.r.total; S.worth += +last.r.total; S.footed--; markMine(last.r, false, true); } else S.passed--;
    S.queue.unshift(last.r); save(); renderLedger(); renderDeck();
    const card = $('deck').lastElementChild;
    card.style.transition = 'none'; card.style.transform = `translateX(${last.dir * 500}px) rotate(${last.dir * 30}deg)`; card.style.opacity = 0;
    requestAnimationFrame(() => requestAnimationFrame(() => { card.style.transition = 'transform .45s cubic-bezier(.2,1.4,.4,1), opacity .3s'; card.style.transform = ''; card.style.opacity = 1; }));
    toast(last.dir > 0 ? `Took back ${money(last.r.total)}. ${last.r.name} is confused.` : 'Second thoughts. It is back on the pile.');
  }
  function markMine(r, yes, undo) { const m = S.mine.find(x => x.receipt.pitch === r.pitch && x.receipt.name === r.name); if (m && (yes || undo)) m.votes = Math.max(0, (m.votes || 0) + (undo ? -1 : 1)); }
  function attachDrag(card) {
    if (!card) return;
    let x0 = 0, y0 = 0, dx = 0, dy = 0, drag = false, grabTop = true, samples = [];
    const yes = card.querySelector('.stamp.yes'), no = card.querySelector('.stamp.no'), next = card.previousElementSibling;
    card.onpointerdown = e => {
      if (flying) return;
      drag = true; x0 = e.clientX; y0 = e.clientY; samples = [[e.timeStamp, e.clientX]];
      const box = card.getBoundingClientRect(); grabTop = e.clientY < box.top + box.height / 2; // grab low and it tilts the other way, like a real card
      try { card.setPointerCapture(e.pointerId); } catch { /* synthetic events have no capturable pointer */ }
      card.style.transition = 'none'; card.classList.add('grab');
      if (next) next.style.transition = 'none';
    };
    card.onpointermove = e => {
      if (!drag) return; dx = e.clientX - x0; dy = e.clientY - y0;
      samples.push([e.timeStamp, e.clientX]); if (samples.length > 6) samples.shift();
      card.style.transform = `translate(${dx}px, ${dy * 0.3}px) rotate(${(grabTop ? 1 : -1) * dx / 16}deg)`;
      yes.style.opacity = Math.max(0, dx / 110); no.style.opacity = Math.max(0, -dx / 110);
      card.classList.toggle('lean-yes', dx > 40); card.classList.toggle('lean-no', dx < -40);
      // the card behind rises as you drag
      if (next) { const k = Math.min(1, Math.abs(dx) / 140); next.style.transform = `scale(${0.96 + 0.04 * k}) translateY(${10 - 10 * k}px)`; next.style.filter = `brightness(${0.9 + 0.1 * k})`; }
    };
    const release = () => {
      if (!drag) return; drag = false; card.classList.remove('grab', 'lean-yes', 'lean-no');
      const [t0, xA] = samples[0], [t1, xB] = samples[samples.length - 1], v = t1 > t0 ? (xB - xA) / (t1 - t0) : 0;
      // a quick flick counts even if it is short
      if (Math.abs(dx) > 110 || (Math.abs(v) > 0.6 && Math.abs(dx) > 30 && Math.sign(v) === Math.sign(dx))) swipe(Math.sign(dx), v);
      else {
        card.style.transition = 'transform .45s cubic-bezier(.2,1.5,.4,1)'; card.style.transform = ''; yes.style.opacity = no.style.opacity = 0;
        if (next) { next.style.transition = 'transform .3s, filter .3s'; next.style.transform = ''; next.style.filter = ''; }
      }
      dx = dy = 0;
    };
    card.onpointerup = release; card.onpointercancel = release;
  }
  $('btn-foot').onclick = () => swipe(1);
  $('btn-pass').onclick = () => swipe(-1);
  $('btn-rewind').onclick = rewind;
  document.addEventListener('keydown', e => {
    // not while typing, and not behind an open dialog (the leaderboard)
    if ($('v-rich').classList.contains('hidden') || (e.target.closest && e.target.closest('input,textarea,select')) || document.querySelector('dialog[open]')) return;
    if (e.key === 'ArrowRight') swipe(1); if (e.key === 'ArrowLeft') swipe(-1);
    if (e.key === 'Backspace' || (e.key === 'z' && (e.ctrlKey || e.metaKey))) { e.preventDefault(); rewind(); }
  });

  /* ---------- receipts mode ---------- */
  let panel = [];
  function renderPanel(results) {
    if (!panel.length) panel = [persona(), persona(), persona()];
    $('panel').innerHTML = panel.map((p, i) => {
      const r = results && results[i];
      return `<div class="judge"><div class="face">${p.face}</div><div style="flex:1"><b>${esc(p.name)}</b> <small class="muted">${esc(p.tasteLabel)}</small>
        <div class="say ${r === null ? 'thinking' : ''}">${r === undefined || !results ? '<span class="muted">waiting for your pitch</span>' : r === null ? 'reading your receipt...' : `<span class="${r.yes ? 'v-yes' : 'v-no'}">${r.yes ? 'FOOTED' : 'PASS'}</span> "${esc(r.line)}"`}</div></div></div>`;
    }).join('');
  }
  // pitch coach: the live score plus what is helping and what to try next
  function coach() {
    const r = { pitch: $('r-pitch').value, total: $('r-total').value };
    $('pitch-count').textContent = r.pitch.length + '/280';
    const sc = score(r);
    $('pitch-meter').textContent = r.pitch ? `Pitch strength: ${sc}/100 ${sc >= 70 ? '(strong)' : sc >= 50 ? '(decent)' : '(needs a twist)'}` : '';
    $('pitch-bar').style.width = (r.pitch ? sc : 0) + '%';
    $('pitch-bar').className = sc >= 70 ? 'good' : sc >= 50 ? 'ok' : 'weak';
    $('pitch-coach').innerHTML = !r.pitch ? '' : scoreParts(r).filter(x => x.pts || x.tip).map(x =>
      `<li class="${x.pts > 0 ? 'plus' : x.pts < 0 ? 'minus' : 'tip'}"><span>${x.pts > 0 ? '+' + x.pts : x.pts < 0 ? x.pts : 'tip'}</span>${esc(x.label)}</li>`).join('');
  }
  $('r-pitch').oninput = coach; $('r-total').addEventListener('input', coach);
  let photoData = null;
  $('r-photo').onchange = async e => { const f = e.target.files[0]; if (!f) { photoData = null; return; } const img = await window.FP.imageToBase64(f, 500, 0.75); photoData = 'data:image/jpeg;base64,' + img.data; };
  let judging = false;
  $('receipt-form').onsubmit = async e => {
    e.preventDefault();
    if (judging) return; // a second click used to start a second panel on top of the first
    const r = { where: $('r-where').value.trim(), total: Math.round(+$('r-total').value * 100) / 100, name: $('r-name').value.trim(), pitch: $('r-pitch').value.trim(), photo: photoData };
    if (!r.where || !r.name || !r.pitch || !(r.total > 0)) return toast('Fill in where, the total, your name and a pitch.');
    const btn = $('receipt-form').querySelector('[type=submit]');
    judging = true; btn.disabled = true; btn.textContent = 'The panel is reading...';
    panel = [persona(), persona(), persona()];
    const results = [null, null, null], used = new Set(); renderPanel(results);
    $('result').classList.add('hidden');
    try {
      for (let i = 0; i < panel.length; i++) {
        const yes = decide(panel[i], r);
        results[i] = { yes, line: await react(panel[i], r, yes, used) };
        renderPanel(results);
        await new Promise(res => setTimeout(res, 500));
      }
    } finally { judging = false; btn.disabled = false; btn.textContent = 'Pitch it to the panel'; }
    const yesCount = results.filter(x => x.yes).length;
    const sc = score(r);
    S.mine.push({ receipt: Object.assign({}, r, { photo: null }), at: Date.now(), votes: yesCount });
    S.board.push({ name: r.name, where: r.where, total: r.total, pitch: r.pitch, score: sc, yes: yesCount, at: Date.now() });
    S.board.sort((a, b) => b.yes - a.yes || b.score - a.score); S.board = S.board.slice(0, 50);
    save();
    const footer = results.find(x => x.yes) ? panel[results.findIndex(x => x.yes)] : null;
    $('result').classList.remove('hidden');
    $('result').innerHTML = yesCount ? `<h2>You got footed! &#127881;</h2><p>${yesCount} of 3 would pay your ${money(r.total)}. ${esc(footer.name)} wired it first (in play money).</p>
      ${r.photo ? `<img class="result-photo" src="${r.photo}" alt="Your receipt photo">` : ''}
      <p class="muted">Pitch score ${sc}/100. Your receipt is now in the billionaire deck on this device.</p><button class="primary" id="btn-share">Download "I got footed" card</button>`
      : `<h2>Nobody bit.</h2><p class="muted">Pitch score ${sc}/100. Try something more specific, funnier, or about a pet. Cheaper helps too.</p>`;
    const sb = $('btn-share'); if (sb) sb.onclick = () => shareCard(r, footer, yesCount, sc);
    renderPitchStats();
  };
  function renderPitchStats() {
    const b = S.board; if (!b.length) { $('pitch-stats').classList.add('hidden'); return; }
    const n = b.length, won = b.filter(x => x.yes > 0).length, votes = b.reduce((a, x) => a + x.yes, 0), avg = b.reduce((a, x) => a + x.score, 0) / n;
    const best = b.slice().sort((x, y) => y.score - x.score)[0];
    $('pitch-stats').classList.remove('hidden');
    $('pitch-stats').innerHTML = `<h2>Your pitching record</h2><div class="kpi-row">
      <div class="kpi"><b>${n}</b><span>pitches</span></div><div class="kpi"><b>${Math.round(won / n * 100)}%</b><span>got footed</span></div>
      <div class="kpi"><b>${(votes / n).toFixed(1)}</b><span>judges won per pitch</span></div><div class="kpi"><b>${Math.round(avg)}</b><span>average pitch score</span></div></div>
      <p class="muted small" style="margin-top:.6rem">Best: "${esc(best.pitch.slice(0, 90))}${best.pitch.length > 90 ? '...' : ''}" (${best.score}/100)</p>` +
      (b.some(x => x.sample) ? '<div class="row" style="margin-top:.4rem"><small class="muted" style="flex:1">Includes sample pitches so the record is not empty.</small><button id="btn-clear-sample">Clear sample data</button></div>' : '');
    const cs = $('btn-clear-sample'); if (cs) cs.onclick = () => { S.board = S.board.filter(x => !x.sample); save(); renderPitchStats(); FP.toast('Sample pitches cleared.'); };
  }
  // First run only: three made-up past pitches on the leaderboard and in "Your pitching record". The flag stops
  // them coming back once cleared.
  if (!localStorage.getItem(KEY + '.sampleSeeded')) {
    localStorage.setItem(KEY + '.sampleSeeded', '1');
    if (!S.board.length) {
      const d = 864e5, now = Date.now();
      S.board = [
        { name: 'You', where: 'Chai and vada pav', total: 4.5, pitch: 'Missed lunch fixing a printer that was not plugged in. I need carbs and a little dignity.', score: 78, yes: 3, at: now - 2 * d, sample: true },
        { name: 'You', where: 'Umbrella, third this month', total: 9, pitch: 'Monsoon took my umbrella on the bus. Then the auto. Then the office lift. I am basically funding the umbrella economy.', score: 71, yes: 2, at: now - 5 * d, sample: true },
        { name: 'You', where: 'Concert ticket', total: 65, pitch: 'Bought one ticket for my favourite band. Really just want someone to tell me it was a good idea.', score: 52, yes: 1, at: now - 9 * d, sample: true }];
      save();
    }
  }
  async function shareCard(r, per, yes, sc) {
    // the receipt photo, when there is one, goes in the corner of the card
    const photo = r.photo ? await new Promise(res => { const im = new Image(); im.onload = () => res(im); im.onerror = () => res(null); im.src = r.photo; }) : null;
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1080; const g = c.getContext('2d');
    g.fillStyle = '#06160e'; g.fillRect(0, 0, 1080, 1080);
    g.fillStyle = '#3ddc84'; g.font = '900 96px Segoe UI, sans-serif'; g.fillText('I GOT FOOTED', 70, 170);
    g.fillStyle = '#f6f3ea'; g.fillRect(70, 230, 940, 560);
    g.fillStyle = '#1d1d1d'; g.font = '700 44px Consolas, monospace'; g.fillText(r.where.toUpperCase().slice(0, photo ? 26 : 30), 110, 310);
    g.font = '800 110px Consolas, monospace'; g.fillText(money(r.total), 110, 450);
    g.font = '34px Segoe UI, sans-serif';
    wrap(g, '"' + r.pitch + '"', 110, 530, 860, 44, 5);
    if (photo) {
      // right of the big total, between the "where" line and the pitch
      const s = Math.min(160 / photo.width, 150 / photo.height), w = photo.width * s, h = photo.height * s;
      g.save(); g.translate(905, 410); g.rotate(0.06); g.fillStyle = '#fff'; g.fillRect(-w / 2 - 8, -h / 2 - 8, w + 16, h + 16); g.drawImage(photo, -w / 2, -h / 2, w, h); g.restore();
    }
    g.fillStyle = '#3ddc84'; g.font = '600 38px Segoe UI, sans-serif';
    g.fillText(`Footed by ${per.name}. ${yes}/3 judges said yes.`, 70, 880);
    g.fillStyle = '#8a9a8a'; g.font = '28px Segoe UI, sans-serif'; g.fillText(`Pitch score ${sc}/100. Satire: play money, fictional billionaires.`, 70, 1000);
    c.toBlob(b => download('i-got-footed.png', b), 'image/png');
  }
  function wrap(g, text, x, y, maxW, lh, maxLines) {
    const words = text.split(' '); let line = '', n = 0;
    for (const w of words) { const t = line + w + ' '; if (g.measureText(t).width > maxW && line) { g.fillText(line, x, y + n * lh); line = w + ' '; if (++n >= maxLines) return; } else line = t; }
    g.fillText(line, x, y + n * lh);
  }

  /* ---------- leaderboard ---------- */
  $('btn-board').onclick = () => {
    $('board').innerHTML = S.board.length ? S.board.slice(0, 20).map(b => `<div class="lb"><b>${b.yes}/3</b><div><div>"${esc(b.pitch)}"</div><small class="muted">${esc(b.name)}, ${esc(b.where)}, ${money(b.total)}, score ${b.score}${b.sample ? ' (sample)' : ''}</small></div></div>`).join('') : '<div class="empty">No pitches yet. Switch to "I have receipts".</div>';
    $('dlg-board').showModal();
  };
  $('board-close').onclick = () => $('dlg-board').close();
  renderPanel();
  // ?demo=1 on a fresh device: a verified billionaire with a dozen swipes behind them
  if (new URLSearchParams(location.search).has('demo') && !S.persona) {
    S.persona = persona(187); S.worth = 187e9;
    SEED.slice(0, 12).forEach((r, i) => { const dir = (i % 3) ? 1 : -1; S.history.push({ dir, r, at: Date.now() - (12 - i) * 6e4 }); if (dir > 0) { S.wired += r.total; S.worth -= r.total; S.footed++; } else S.passed++; });
    save(); startRich();
  }
})();
