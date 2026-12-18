/* Footed: satire swipe game. Play money, fictional personas. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const KEY = 'footed.v2';
  AI.mountSettings();

  /* ---------- fictional personas ---------- */
  const FIRST = ['Chadwick', 'Ophelia', 'Thaddeus', 'Valentina', 'Rex', 'Imogen', 'Bartholomew', 'Seraphina', 'Kip', 'Lucinda', 'Montgomery', 'Zara'];
  const LAST = ['Moneybags', 'Goldvault', 'Yachtsworth', 'Offshore', 'Dividend', 'Bezelton', 'Hedgefield', 'Trustfund', 'Liquidity', 'Van Assets'];
  const SUFFIX = ['III', 'Jr.', 'the Second', '', '', 'Esq.'];
  const SOURCE = ['inherited a sock empire', 'invented the self-stirring spoon', 'owns 40% of all beige paint', 'sold an app that does nothing', 'mines asteroids (allegedly)', 'runs a chain of moon spas', 'patented the concept of Tuesdays', 'flips private islands'];
  const TASTE = [
    { key: 'pets', label: 'soft spot for pets', re: /\b(cat|dog|puppy|kitten|pet|parrot|hamster|goldfish)\b/i },
    { key: 'sob', label: 'loves a sob story', re: /\b(sad|cried|crying|broke|rent|emergency|hospital|sick|alone|heartbroken)\b/i },
    { key: 'audacity', label: 'rewards audacity', re: /\b(deserve|obviously|frankly|technically|investment|you owe|honestly)\b/i },
    { key: 'food', label: 'cannot resist food bills', re: /\b(pizza|biryani|croissant|coffee|chai|burger|sushi|dinner|lunch|brunch|snack|tacos?)\b/i },
    { key: 'romance', label: 'a hopeless romantic', re: /\b(date|anniversary|proposal|girlfriend|boyfriend|wife|husband|crush|wedding)\b/i },
    { key: 'family', label: 'calls their mum daily', re: /\b(mom|mum|mother|dad|father|grandma|nani|dadi|kids?|baby)\b/i },
  ];
  const FACES = ['🤵', '👸', '🧔', '👩‍💼', '🧑‍🚀', '🤴', '👴', '👵'];
  const rand = a => a[Math.floor(Math.random() * a.length)];
  function persona(worthB) {
    const t = rand(TASTE);
    return { name: `${rand(FIRST)} ${rand(LAST)} ${rand(SUFFIX)}`.trim(), face: rand(FACES), source: rand(SOURCE), taste: t.key, tasteLabel: t.label,
      generosity: 0.35 + Math.random() * 0.5, worth: (worthB || (20 + Math.random() * 300)) * 1e9 };
  }
  const tasteRe = k => TASTE.find(t => t.key === k).re;

  /* ---------- pitch scoring ---------- */
  function score(r) {
    const p = r.pitch || '';
    let s = 40;
    const len = p.length;
    s += len < 25 ? -20 : len < 60 ? 0 : len <= 220 ? 12 : 4;
    if (/\d/.test(p)) s += 6;                                  // specifics
    if (/[!?]/.test(p)) s += 3;
    if (/\b(lol|technically|accidentally|apparently|somehow|allegedly|honestly|in my defen[cs]e)\b/i.test(p)) s += 10; // comic timing
    if (/\p{Extended_Pictographic}/u.test(p)) s += 3;
    if (/\b(please|pls|plz)\b/i.test(p)) s -= 4;                  // begging is boring
    TASTE.forEach(t => { if (t.re.test(p)) s += 4; });
    const total = +r.total || 0;
    s -= Math.min(30, Math.log10(Math.max(1, total)) * 9);    // big bills are a harder sell
    return Math.max(0, Math.min(100, Math.round(s)));
  }
  function decide(per, r) {
    const base = score(r) / 100;
    const bias = tasteRe(per.taste).test(r.pitch) ? 0.25 : 0;
    return base * 0.7 + per.generosity * 0.35 + bias + (Math.random() - 0.5) * 0.2 > 0.62;
  }
  const YES = ['Fine. Wiring it before I change my mind.', 'This amuses me. Done.', 'I have spent more on a single grape. Approved.', 'My accountant will weep. Footed.', 'You had me at "{where}".', 'Consider it a rounding error.'];
  const NO = ['I did not become rich by paying for {where}.', 'Pitch needs more drama. Pass.', 'I only fund things that make me laugh or cry. Neither.', 'My yacht needs new curtains. Pass.', 'Bold. Wrong, but bold. Pass.', '{name}, I respect the hustle. Still no.'];
  const fillLine = (s, r) => s.replace('{where}', r.where).replace('{name}', r.name);
  async function react(per, r, yes) {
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
    return fillLine(rand(yes ? YES : NO), r);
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
  ];
  let S = (() => { try { return JSON.parse(localStorage.getItem(KEY)); } catch { return null; } })() || { worth: 0, wired: 0, footed: 0, passed: 0, persona: null, queue: [], mine: [], board: [] };
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));
  const money = n => '$' + (n >= 1e9 ? (n / 1e9).toFixed(2) + 'B' : n >= 1e6 ? (n / 1e6).toFixed(1) + 'M' : Number(n).toLocaleString(undefined, { maximumFractionDigits: 2 }));

  function view(id) { ['v-role', 'v-verify', 'v-rich', 'v-poor'].forEach(v => $(v).classList.toggle('hidden', v !== id)); }
  document.querySelectorAll('[data-role]').forEach(b => b.onclick = () => {
    if (b.dataset.role === 'rich') { if (S.persona) startRich(); else view('v-verify'); }
    else { view('v-poor'); renderPanel(); }
  });
  $('btn-home').onclick = () => view('v-role');
  $('btn-187').onclick = () => { $('networth').value = 187; };
  $('btn-verify').onclick = () => {
    const b = +$('networth').value; if (!b || b < 1) return toast('Billionaires only. At least $1B, please.');
    S.persona = persona(b); S.worth = b * 1e9; save(); startRich();
  };

  /* ---------- billionaire mode ---------- */
  function refill() {
    const pool = SEED.concat(S.mine.map(m => m.receipt));
    while (S.queue.length < 5) S.queue.push(Object.assign({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6) }, rand(pool)));
  }
  function startRich() {
    view('v-rich'); refill(); save();
    const p = S.persona;
    $('persona').innerHTML = `<div class="face">${p.face}</div><div><b>${esc(p.name)}</b><div class="muted">Fortune: ${esc(p.source)}. Known for a ${esc(p.tasteLabel)}.</div></div><span class="spacer"></span><button class="ghost" id="btn-newp">New persona</button>`;
    $('btn-newp').onclick = () => { S.persona = persona(S.worth / 1e9); save(); startRich(); };
    renderDeck(); renderLedger();
  }
  function renderLedger() {
    $('l-wired').textContent = money(S.wired); $('l-footed').textContent = S.footed; $('l-passed').textContent = S.passed; $('l-worth').textContent = money(S.worth);
  }
  function renderDeck() {
    $('deck').innerHTML = S.queue.slice(0, 3).reverse().map(r => `<div class="rc" data-id="${r.id}">
      <span class="stamp yes">FOOTED</span><span class="stamp no">PASS</span>
      <div class="where">${esc(r.where)}</div><div class="total">${money(r.total)}</div>
      <div class="pitch">${esc(r.pitch)}</div>${r.photo ? `<img src="${r.photo}" alt="receipt">` : ''}
      <div class="who">from ${esc(r.name)} &middot; pitch score ${score(r)}</div></div>`).join('');
    attachDrag($('deck').lastElementChild);
  }
  function swipe(dir) {
    const card = $('deck').lastElementChild; if (!card) return;
    const r = S.queue.shift();
    if (dir > 0) { S.wired += +r.total; S.worth -= +r.total; S.footed++; markMine(r, true); }
    else { S.passed++; markMine(r, false); }
    card.style.transition = 'transform .35s ease-in, opacity .35s';
    card.style.transform = `translateX(${dir * 600}px) rotate(${dir * 25}deg)`; card.style.opacity = 0;
    refill(); save(); renderLedger();
    setTimeout(renderDeck, 300);
    if (dir > 0) toast(`Wired ${money(r.total)} to ${r.name}. Your net worth barely noticed.`);
  }
  function markMine(r, yes) { const m = S.mine.find(x => x.receipt.pitch === r.pitch && x.receipt.name === r.name); if (m) { m.votes = (m.votes || 0) + (yes ? 1 : 0); } }
  function attachDrag(card) {
    if (!card) return;
    let x0 = 0, dx = 0, drag = false;
    const yes = card.querySelector('.stamp.yes'), no = card.querySelector('.stamp.no');
    card.onpointerdown = e => { drag = true; x0 = e.clientX; card.setPointerCapture(e.pointerId); card.style.transition = 'none'; };
    card.onpointermove = e => {
      if (!drag) return; dx = e.clientX - x0;
      card.style.transform = `translateX(${dx}px) rotate(${dx / 18}deg)`;
      yes.style.opacity = Math.max(0, dx / 120); no.style.opacity = Math.max(0, -dx / 120);
    };
    card.onpointerup = () => {
      drag = false;
      if (Math.abs(dx) > 110) swipe(Math.sign(dx));
      else { card.style.transition = 'transform .2s'; card.style.transform = ''; yes.style.opacity = no.style.opacity = 0; }
      dx = 0;
    };
  }
  $('btn-foot').onclick = () => swipe(1);
  $('btn-pass').onclick = () => swipe(-1);
  document.addEventListener('keydown', e => {
    if ($('v-rich').classList.contains('hidden') || e.target.closest('input,textarea')) return;
    if (e.key === 'ArrowRight') swipe(1); if (e.key === 'ArrowLeft') swipe(-1);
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
  $('r-pitch').oninput = e => {
    const r = { pitch: e.target.value, total: $('r-total').value };
    $('pitch-count').textContent = e.target.value.length + '/280';
    const sc = score(r);
    $('pitch-meter').textContent = e.target.value ? `Pitch strength: ${sc}/100 ${sc >= 70 ? '(strong)' : sc >= 50 ? '(decent)' : '(needs a twist)'}` : '';
  };
  let photoData = null;
  $('r-photo').onchange = async e => { const f = e.target.files[0]; if (!f) return; const img = await window.FP.imageToBase64(f, 500, 0.75); photoData = 'data:image/jpeg;base64,' + img.data; };
  $('receipt-form').onsubmit = async e => {
    e.preventDefault();
    const r = { where: $('r-where').value.trim(), total: Math.round(+$('r-total').value * 100) / 100, name: $('r-name').value.trim(), pitch: $('r-pitch').value.trim(), photo: photoData };
    panel = [persona(), persona(), persona()];
    const results = [null, null, null]; renderPanel(results);
    $('result').classList.add('hidden');
    for (let i = 0; i < panel.length; i++) {
      const yes = decide(panel[i], r);
      results[i] = { yes, line: await react(panel[i], r, yes) };
      renderPanel(results);
      await new Promise(res => setTimeout(res, 500));
    }
    const yesCount = results.filter(x => x.yes).length;
    const sc = score(r);
    S.mine.push({ receipt: Object.assign({}, r, { photo: null }), at: Date.now(), votes: yesCount });
    S.board.push({ name: r.name, where: r.where, total: r.total, pitch: r.pitch, score: sc, yes: yesCount, at: Date.now() });
    S.board.sort((a, b) => b.yes - a.yes || b.score - a.score); S.board = S.board.slice(0, 50);
    save();
    const footer = results.find(x => x.yes) ? panel[results.findIndex(x => x.yes)] : null;
    $('result').classList.remove('hidden');
    $('result').innerHTML = yesCount ? `<h2>You got footed! &#127881;</h2><p>${yesCount} of 3 would pay your ${money(r.total)}. ${esc(footer.name)} wired it first (in play money).</p>
      <p class="muted">Pitch score ${sc}/100. Your receipt is now in the billionaire deck on this device.</p><button class="primary" id="btn-share">Download "I got footed" card</button>`
      : `<h2>Nobody bit.</h2><p class="muted">Pitch score ${sc}/100. Try something more specific, funnier, or about a pet. Cheaper helps too.</p>`;
    const sb = $('btn-share'); if (sb) sb.onclick = () => shareCard(r, footer, yesCount, sc);
  };
  function shareCard(r, per, yes, sc) {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1080; const g = c.getContext('2d');
    g.fillStyle = '#06160e'; g.fillRect(0, 0, 1080, 1080);
    g.fillStyle = '#3ddc84'; g.font = '900 96px Segoe UI, sans-serif'; g.fillText('I GOT FOOTED', 70, 170);
    g.fillStyle = '#f6f3ea'; g.fillRect(70, 230, 940, 560);
    g.fillStyle = '#1d1d1d'; g.font = '700 44px Consolas, monospace'; g.fillText(r.where.toUpperCase().slice(0, 30), 110, 310);
    g.font = '800 110px Consolas, monospace'; g.fillText(money(r.total), 110, 450);
    g.font = '34px Segoe UI, sans-serif';
    wrap(g, '"' + r.pitch + '"', 110, 530, 860, 44, 5);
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
    $('board').innerHTML = S.board.length ? S.board.slice(0, 20).map(b => `<div class="lb"><b>${b.yes}/3</b><div><div>"${esc(b.pitch)}"</div><small class="muted">${esc(b.name)}, ${esc(b.where)}, ${money(b.total)}, score ${b.score}</small></div></div>`).join('') : '<div class="empty">No pitches yet. Switch to "I have receipts".</div>';
    $('dlg-board').showModal();
  };
  $('board-close').onclick = () => $('dlg-board').close();
  renderPanel();
})();
