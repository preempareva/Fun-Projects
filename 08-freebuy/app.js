/* Freebuy: shop with play coins, an append-only hash-chained ledger and a demand-based pricing engine. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc } = window.FP;
  const KEY = 'freebuy.v2';
  const CAT = window.CATALOG;
  const byId = Object.fromEntries(CAT.map(i => [i.id, i]));
  const FLASH_MS = 15 * 60e3, FLASH_OFF = 0.4, DAILY_GAME_CAP = 600, RUN_CAP = 150;
  const dayKey = (t = Date.now()) => new Date(t).toDateString();

  /* ---------- hashing (cyrb53, sync) ---------- */
  function h53(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
  }
  const entryHash = e => h53([e.i, e.ts, e.type, e.amount, e.note, e.prev].join('|'));

  /* ---------- state ---------- */
  function fresh() {
    const s = { ledger: [], market: { items: {}, cats: {}, lastTick: Date.now() }, priceLog: [], owned: [], wish: {}, streak: { count: 0, lastDay: null }, games: { day: dayKey(), earned: 0 } };
    CAT.forEach(i => { s.market.items[i.id] = { demand: 0, hist: [[Date.now(), i.base]] }; });
    return s;
  }
  let S = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } })();
  if (!S) { S = fresh(); append('welcome', 500, 'Welcome bonus'); }
  CAT.forEach(i => { if (!S.market.items[i.id]) S.market.items[i.id] = { demand: 0, hist: [[Date.now(), i.base]] }; });
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

  function append(type, amount, note) {
    const prev = S.ledger.length ? S.ledger[S.ledger.length - 1].hash : 'genesis';
    const e = { i: S.ledger.length, ts: Date.now(), type, amount: Math.round(amount), note, prev };
    e.hash = entryHash(e);
    S.ledger.push(e);
  }
  function verify() {
    let prev = 'genesis';
    for (let k = 0; k < S.ledger.length; k++) {
      const e = S.ledger[k];
      if (e.i !== k || e.prev !== prev || entryHash(e) !== e.hash) return k;
      prev = e.hash;
    }
    return -1;
  }
  const balance = () => S.ledger.reduce((a, e) => a + e.amount, 0);
  let broken = verify();

  /* ---------- pricing engine ---------- */
  function flashItem(t = Date.now()) { const w = Math.floor(t / FLASH_MS); return CAT[parseInt(h53('flash' + w).slice(-6), 16) % CAT.length].id; }
  function price(id, t = Date.now()) {
    const it = byId[id], m = S.market.items[id], cd = S.market.cats[it.cat] || 0;
    let p = it.base * (1 + 0.8 * m.demand + 0.3 * cd);
    if (flashItem(t) === id) p *= 1 - FLASH_OFF;
    return Math.max(1, Math.round(p));
  }
  function basePrice(id) { const f = flashItem() === id; const p = price(id); return f ? Math.round(p / (1 - FLASH_OFF)) : p; }
  function record(id, reason) {
    const m = S.market.items[id], p = basePrice(id), last = m.hist[m.hist.length - 1][1];
    if (Math.abs(p - last) / last >= 0.01) {
      m.hist.push([Date.now(), p]); if (m.hist.length > 60) m.hist.shift();
      S.priceLog.unshift({ ts: Date.now(), id, from: last, to: p, reason }); if (S.priceLog.length > 300) S.priceLog.pop();
    }
  }
  function tick() {
    // demand cools by 15% per day since the last tick
    const now = Date.now(), days = (now - S.market.lastTick) / 864e5;
    if (days < 1 / 288) return; // at most every 5 minutes
    const k = Math.pow(0.85, days);
    Object.values(S.market.items).forEach(m => { m.demand *= k; });
    Object.keys(S.market.cats).forEach(c => { S.market.cats[c] *= k; });
    S.market.lastTick = now;
    CAT.forEach(i => record(i.id, 'cooling'));
    save();
  }
  function trend(id) {
    const m = S.market.items[id], cut = Date.now() - 864e5;
    let ref = m.hist[0][1]; for (const [t, p] of m.hist) { if (t <= cut) ref = p; }
    return (basePrice(id) - ref) / ref;
  }
  function spark(id, w = 160, h = 34) {
    const pts = S.market.items[id].hist.concat([[Date.now(), basePrice(id)]]);
    const vals = pts.map(p => p[1]), mn = Math.min(...vals), mx = Math.max(...vals), span = mx - mn || 1;
    const xy = vals.map((v, i) => `${(i / Math.max(1, vals.length - 1)) * w},${h - 3 - (v - mn) / span * (h - 6)}`).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polyline points="${xy}" fill="none" stroke="${vals[vals.length - 1] >= vals[0] ? 'var(--bad)' : 'var(--good)'}" stroke-width="2"/></svg>`;
  }

  /* ---------- actions ---------- */
  function guard() { if (broken >= 0) { toast('Ledger integrity check failed. Wallet frozen. Reset the game in the Ledger tab.', 5000); return false; } return true; }
  function buy(id) {
    if (!guard()) return;
    const p = price(id), it = byId[id];
    if (balance() < p) return toast(`You need ${(p - balance()).toLocaleString()} more coins. Try the daily claim or Coin Runner.`);
    append('buy', -p, 'Bought ' + it.name);
    S.owned.push({ uid: Date.now().toString(36), id, paid: p, at: Date.now() });
    S.market.items[id].demand += 0.12; S.market.cats[it.cat] = (S.market.cats[it.cat] || 0) + 0.04;
    record(id, 'demand: you bought one');
    CAT.filter(x => x.cat === it.cat && x.id !== id).forEach(x => record(x.id, 'category demand'));
    save(); bump(); render(); toast(`${it.emoji} ${it.name} is yours. Price now ${price(id).toLocaleString()}.`);
  }
  function sell(uid) {
    if (!guard()) return;
    const o = S.owned.find(x => x.uid === uid); if (!o) return;
    const it = byId[o.id], back = Math.round(price(o.id) * 0.7);
    append('sell', back, 'Sold back ' + it.name);
    S.owned = S.owned.filter(x => x.uid !== uid);
    S.market.items[o.id].demand = Math.max(0, S.market.items[o.id].demand - 0.06);
    record(o.id, 'supply: you sold one');
    save(); bump(); render(); toast(`Sold for ${back.toLocaleString()} coins (70% of today's price).`);
  }
  function toggleWish(id) { if (S.wish[id]) delete S.wish[id]; else S.wish[id] = price(id); save(); render(); }
  function bump() { const b = document.querySelector('.balance'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }

  function claim() {
    if (!guard()) return;
    const today = dayKey(), yest = dayKey(Date.now() - 864e5);
    if (S.streak.lastDay === today) return toast('Already claimed today. Come back tomorrow.');
    S.streak.count = S.streak.lastDay === yest ? S.streak.count + 1 : 1;
    S.streak.lastDay = today;
    const amt = Math.min(400, 100 + 25 * (S.streak.count - 1));
    append('claim', amt, `Daily claim (day ${S.streak.count} streak)`);
    save(); bump(); render(); toast(`+${amt} coins. Streak: ${S.streak.count} day${S.streak.count > 1 ? 's' : ''}.`);
  }
  function gameEnd(r) {
    if (S.games.day !== dayKey()) S.games = { day: dayKey(), earned: 0 };
    // plausibility check: coins appear about every second, so more than 2.5 per second of play is impossible
    const plausible = Math.min(r.coins, Math.floor(r.seconds * 2.5), RUN_CAP);
    const allowed = Math.max(0, Math.min(plausible, DAILY_GAME_CAP - S.games.earned));
    if (allowed > 0 && guard()) { append('game', allowed, `Coin Runner: ${r.coins} coins, ${r.meters} m`); S.games.earned += allowed; save(); bump(); }
    $('game-msg').textContent = allowed < r.coins ? `Earned ${allowed} (daily cap ${DAILY_GAME_CAP}, run cap ${RUN_CAP}).` : `Earned ${allowed} coins.`;
    $('btn-play').disabled = false; render();
  }

  /* ---------- render ---------- */
  let tab = 'shop', cat = 'All';
  function render() {
    $('balance').textContent = balance().toLocaleString();
    const fid = flashItem(), fit = byId[fid];
    const left = FLASH_MS - (Date.now() % FLASH_MS);
    $('flash-bar').innerHTML = `Flash drop: ${fit.emoji} ${esc(fit.name)} is ${Math.round(FLASH_OFF * 100)}% off for ${Math.floor(left / 60e3)}m ${Math.floor(left / 1e3) % 60}s`;
    $('flash-bar').dataset.id = fid;
    ({ shop: renderShop, earn: renderEarn, owned: renderOwned, ledger: renderLedger })[tab]();
  }
  function card(it, extra = '') {
    const p = price(it.id), tr = trend(it.id), flash = flashItem() === it.id;
    return `<div class="card item" data-id="${it.id}">${flash ? '<span class="badge">FLASH</span>' : ''}
      <button class="star ${S.wish[it.id] ? 'on' : ''}" data-wish="${it.id}" title="Wishlist">${S.wish[it.id] ? '★' : '☆'}</button>
      <div class="emo">${it.emoji}</div><div class="name">${esc(it.name)}</div>
      <div class="price"><span class="coin">&#9679;</span><b>${p.toLocaleString()}</b>${flash ? `<span class="old">${basePrice(it.id).toLocaleString()}</span>` : ''}
      ${Math.abs(tr) >= 0.01 ? `<small class="${tr > 0 ? 'up' : 'down'}">${tr > 0 ? '▲' : '▼'} ${Math.abs(tr * 100).toFixed(0)}%</small>` : ''}</div>${spark(it.id)}${extra}</div>`;
  }
  function renderShop() {
    const cats = ['All', ...new Set(CAT.map(i => i.cat))];
    $('cats').innerHTML = cats.map(c => `<button class="${c === cat ? 'on' : ''}" data-cat="${c}">${c}</button>`).join('');
    const q = $('q').value.toLowerCase(), sort = $('sort').value;
    let list = CAT.filter(i => (cat === 'All' || i.cat === cat) && (!q || i.name.toLowerCase().includes(q) || i.pitch.toLowerCase().includes(q)));
    const fid = flashItem();
    list.sort((a, b) => (b.id === fid) - (a.id === fid) || (
      sort === 'low' ? price(a.id) - price(b.id) : sort === 'high' ? price(b.id) - price(a.id) :
      sort === 'wish' ? (!!S.wish[b.id] - !!S.wish[a.id]) || trend(b.id) - trend(a.id) :
      S.market.items[b.id].demand - S.market.items[a.id].demand || trend(b.id) - trend(a.id) || a.base - b.base));
    $('items').innerHTML = list.map(i => card(i)).join('') || '<div class="empty">Nothing matches.</div>';
  }
  function renderEarn() {
    const today = dayKey(), yest = dayKey(Date.now() - 864e5);
    const live = S.streak.lastDay === today || S.streak.lastDay === yest ? S.streak.count : 0;
    $('streak').innerHTML = Array.from({ length: 7 }, (_, i) => `<div class="${i < (live % 7 || (live && 7)) ? 'on' : ''}">${100 + 25 * i > 400 ? 400 : 100 + 25 * i}</div>`).join('');
    const claimed = S.streak.lastDay === today;
    $('btn-claim').disabled = claimed;
    $('btn-claim').textContent = claimed ? 'Claimed today' : `Claim ${Math.min(400, 100 + 25 * (S.streak.lastDay === yest ? S.streak.count : 0))} coins`;
    $('claim-note').textContent = `Current streak: ${live} day${live === 1 ? '' : 's'}. Miss a day and it starts again.`;
    if (S.games.day !== dayKey()) S.games = { day: dayKey(), earned: 0 };
    $('game-cap').textContent = `Today: ${S.games.earned}/${DAILY_GAME_CAP} coins from games`;
  }
  function renderOwned() {
    const value = S.owned.reduce((a, o) => a + price(o.id), 0), paid = S.owned.reduce((a, o) => a + o.paid, 0);
    $('owned-value').textContent = value.toLocaleString();
    const yachts = value / byId.yacht.base, samosas = Math.round(value / byId.samosa.base);
    $('owned-joke').textContent = S.owned.length ? `You paid ${paid.toLocaleString()}. That is ${yachts.toFixed(2)} imaginary yachts, or ${samosas.toLocaleString()} bottomless samosas. ${value >= paid ? 'Your imaginary portfolio is up.' : 'Your imaginary portfolio is down. Very realistic.'}` : 'You own nothing yet. Freedom!';
    $('owned').innerHTML = S.owned.map(o => card(byId[o.id], `<div class="row" style="margin-top:.4rem"><small class="muted">paid ${o.paid.toLocaleString()}</small><span class="spacer"></span><button data-sell="${o.uid}">Sell 70%</button></div>`)).join('') || '<div class="empty">Buy something in the Shop.</div>';
    $('wishlist').innerHTML = Object.keys(S.wish).map(id => {
      const drift = (price(id) - S.wish[id]) / S.wish[id];
      return card(byId[id], `<small class="${drift > 0 ? 'up' : 'down'}">${drift === 0 ? 'no change' : (drift > 0 ? '+' : '') + Math.round(drift * 100) + '%'} since you starred it (${S.wish[id].toLocaleString()})</small>`);
    }).join('') || '<div class="empty">Star items to watch their price drift.</div>';
  }
  function renderLedger() {
    broken = verify();
    $('ledger-ok').className = 'pill ' + (broken < 0 ? '' : 'late');
    $('ledger-ok').style.color = broken < 0 ? 'var(--good)' : 'var(--bad)';
    $('ledger-ok').textContent = broken < 0 ? `Chain verified: ${S.ledger.length} entries` : `Broken at entry ${broken}`;
    $('ledger').innerHTML = '<tr><th>#</th><th>When</th><th>Type</th><th>Amount</th><th>Note</th><th>Hash</th></tr>' + S.ledger.slice().reverse().slice(0, 200).map(e =>
      `<tr><td>${e.i}</td><td>${new Date(e.ts).toLocaleString()}</td><td>${e.type}</td><td class="${e.amount < 0 ? 'up' : 'down'}">${e.amount > 0 ? '+' : ''}${e.amount.toLocaleString()}</td><td>${esc(e.note)}</td><td class="hash">${e.hash}</td></tr>`).join('');
    $('pricelog').innerHTML = '<tr><th>When</th><th>Item</th><th>From</th><th>To</th><th>Why</th></tr>' + S.priceLog.slice(0, 100).map(l =>
      `<tr><td>${new Date(l.ts).toLocaleString()}</td><td>${byId[l.id].emoji} ${esc(byId[l.id].name)}</td><td>${l.from.toLocaleString()}</td><td class="${l.to > l.from ? 'up' : 'down'}">${l.to.toLocaleString()}</td><td>${esc(l.reason)}</td></tr>`).join('');
  }
  function openItem(id) {
    const it = byId[id], p = price(id);
    const next = Math.round(it.base * (1 + 0.8 * (S.market.items[id].demand + 0.12) + 0.3 * ((S.market.cats[it.cat] || 0) + 0.04)) * (flashItem() === id ? 1 - FLASH_OFF : 1));
    $('item-detail').innerHTML = `<div class="detail-emo">${it.emoji}</div><h2>${esc(it.name)}</h2><p class="muted">${esc(it.pitch)}</p>
      <p><span class="coin">&#9679;</span> <b style="font-size:1.4rem">${p.toLocaleString()}</b> <small class="muted">${esc(it.cat)}. After you buy, the price goes to about ${next.toLocaleString()}.</small></p>
      ${spark(id, 400, 120)}<small class="muted">Price history (${S.market.items[id].hist.length} changes)</small>
      <div class="row" style="margin-top:1rem"><button data-wish="${id}">${S.wish[id] ? '★ On wishlist' : '☆ Add to wishlist'}</button><span class="spacer"></span><button class="ghost" data-close>Close</button><button class="primary" data-buy="${id}" ${balance() < p ? 'disabled' : ''}>Buy for ${p.toLocaleString()}</button></div>`;
    $('dlg-item').showModal();
  }

  /* ---------- events ---------- */
  document.addEventListener('click', e => {
    const w = e.target.closest('[data-wish]'); if (w) { e.stopPropagation(); toggleWish(w.dataset.wish); if ($('dlg-item').open) openItem(w.dataset.wish); return; }
    const b = e.target.closest('[data-buy]'); if (b) { buy(b.dataset.buy); $('dlg-item').close(); return; }
    const s = e.target.closest('[data-sell]'); if (s) { e.stopPropagation(); sell(s.dataset.sell); return; }
    if (e.target.closest('[data-close]')) { $('dlg-item').close(); return; }
    const c = e.target.closest('[data-cat]'); if (c) { cat = c.dataset.cat; render(); return; }
    const it = e.target.closest('.item'); if (it) openItem(it.dataset.id);
  });
  $('flash-bar').onclick = () => openItem($('flash-bar').dataset.id);
  $('q').oninput = render; $('sort').onchange = render;
  $('btn-claim').onclick = claim;
  $('btn-play').onclick = () => { $('btn-play').disabled = true; $('game-msg').textContent = ''; window.CoinRunner.start($('game'), gameEnd); };
  $('btn-reset').onclick = () => { if (confirm('Reset Freebuy? Coins, items and history are wiped and you start with 500 coins.')) { S = fresh(); append('welcome', 500, 'Welcome bonus'); broken = -1; save(); render(); } };
  $('tabs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('section[data-view]').forEach(s => s.classList.toggle('hidden', s.dataset.view !== tab));
    render();
  };

  tick(); save(); render();
  let lastFlash = flashItem(), lastFull = Date.now();
  setInterval(() => {
    tick();
    const fid = flashItem(), fit = byId[fid], left = FLASH_MS - (Date.now() % FLASH_MS);
    $('flash-bar').dataset.id = fid;
    $('flash-bar').textContent = `Flash drop: ${fit.emoji} ${fit.name} is ${Math.round(FLASH_OFF * 100)}% off for ${Math.floor(left / 60e3)}m ${Math.floor(left / 1e3) % 60}s`;
    // full redraw only when the flash item changes or once a minute, and never mid-game or with a dialog open
    if ((fid !== lastFlash || Date.now() - lastFull > 60e3) && !window.CoinRunner.running && !$('dlg-item').open) { lastFlash = fid; lastFull = Date.now(); render(); }
  }, 1000);
  if (broken >= 0) toast('Ledger integrity check failed. Wallet frozen.', 6000);
})();
