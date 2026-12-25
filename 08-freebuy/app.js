/* Freebuy: shop with play coins, an append-only SHA-256 chained ledger (tamper-evident, client-side only)
 * and a demand-based pricing engine. The maths lives in engine.js. */
(async function () {
  const $ = id => document.getElementById(id);
  const { toast, esc } = window.FP;
  window.FP.help({ key: 'freebuy', title: 'How Freebuy works', steps: [
    'You start with 500 play coins (top right). Nothing here costs real money.',
    'Buy things in the Shop. Prices move with demand: popular items get dearer, the red or green number shows the last change.',
    'Run low? Earn coins with the mini game. My stuff shows what you own; Ledger lists every coin in and out.'] });
  const E = window.FreebuyEngine;
  const KEY = 'freebuy.v2';
  const CAT = window.CATALOG;
  const byId = Object.fromEntries(CAT.map(i => [i.id, i]));
  const { FLASH_MS, FLASH_OFF } = E;
  const DAILY_GAME_CAP = 600, RUN_CAP = 150;
  const dayKey = (t = Date.now()) => new Date(t).toDateString();

  /* ---------- state ---------- */
  function fresh() {
    const s = { ledger: [], market: { items: {}, cats: {}, ch: {}, lastTick: Date.now() }, priceLog: [], owned: [], wish: {}, streak: { count: 0, lastDay: null }, games: { day: dayKey(), earned: 0 } };
    CAT.forEach(i => { s.market.items[i.id] = { demand: 0, dh: [], hist: [[Date.now(), i.base]] }; });
    return s;
  }
  function upgrade(s) {
    // fields added after the first release; old saves get them here
    s.cart = s.cart || []; s.alerts = s.alerts || {}; s.badges = s.badges || {};
    s.stats = Object.assign({ buys: 0, sells: 0, profitSells: 0, flashBuys: 0, bestRun: 0, bigCart: 0 }, s.stats);
    s.market.ch = s.market.ch || {};
    CAT.forEach(i => {
      const m = s.market.items[i.id] = s.market.items[i.id] || { demand: 0, hist: [[Date.now(), i.base]] };
      if (!m.dh) m.dh = m.demand > 0.001 ? [[s.market.lastTick, m.demand]] : [];
    });
    Object.keys(s.market.cats).forEach(c => { if (!s.market.ch[c]) s.market.ch[c] = [[s.market.lastTick, s.market.cats[c]]]; });
    return s;
  }
  let S = (() => { try { return JSON.parse(localStorage.getItem(KEY)) || null; } catch { return null; } })();
  const SEEDED = KEY + '.sampleSeeded', firstRun = !localStorage.getItem(SEEDED);
  localStorage.setItem(SEEDED, '1');
  if (!S || !Array.isArray(S.ledger)) {
    S = fresh();
    if (firstRun) {
      // First run only: a short made-up week of play (claims, a game run, a few buys and one sell), all on a valid
      // chain, so the Ledger and My stuff tabs have something in them. "Reset game" wipes it.
      const d = 864e5, now = Date.now(), at = (days, h) => now - days * d + h * 36e5;
      const owned = [['mango', 150, at(6, 2)], ['mug', 300, at(4, 3)], ['plant', 180, at(2, 4)]];
      await E.append(S.ledger, 'welcome', 500, 'Welcome bonus', at(6, 1));
      await E.append(S.ledger, 'buy', -150, 'Bought The Perfect Mango', at(6, 2));
      await E.append(S.ledger, 'claim', 100, 'Daily claim (day 1 streak)', at(5, 1));
      await E.append(S.ledger, 'game', 84, 'Coin Runner: 84 coins, 612 m', at(5, 2));
      await E.append(S.ledger, 'buy', -300, 'Bought Mug That Stays Hot Forever', at(4, 3));
      await E.append(S.ledger, 'buy', -60, 'Bought Donut Of Regret', at(3, 1));
      await E.append(S.ledger, 'sell', 42, 'Sold back Donut Of Regret', at(3, 5));
      await E.append(S.ledger, 'claim', 100, 'Daily claim (day 1 streak)', at(2, 1));
      await E.append(S.ledger, 'buy', -180, 'Bought Plant You Will Definitely Water', at(2, 4));
      S.owned = owned.map(([id, paid, t], k) => ({ uid: 'sample' + k, id, paid, at: t, sample: true }));
      S.streak = { count: 1, lastDay: dayKey(at(2, 1)) };
      S.stats = { buys: 4, sells: 1, profitSells: 0, flashBuys: 0, bestRun: 84, bigCart: 0 };
      S.sample = true;
    } else await E.append(S.ledger, 'welcome', 500, 'Welcome bonus');
  }
  upgrade(S);
  const save = () => localStorage.setItem(KEY, JSON.stringify(S));

  // Writes are queued so two quick clicks can never chain off the same previous entry.
  let queue = Promise.resolve();
  const append = (type, amount, note) => (queue = queue.then(() => E.append(S.ledger, type, amount, note)));
  const balance = () => E.balance(S.ledger);
  // Old saves were chained with a non-cryptographic hash: re-chain them with SHA-256 if they are intact.
  let broken = (await E.migrate(S.ledger)) ? await E.verify(S.ledger) : 0;
  if (broken < 0) save();

  /* ---------- pricing engine ---------- */
  // price = base x (1 + 0.8 x (your demand + other shoppers' mood) + 0.3 x category demand), flash 40% off
  const flashItem = (t = Date.now()) => CAT[E.flashIndex(t, CAT.length)].id;
  const dItem = (id, t = Date.now()) => E.demandAt(S.market.items[id].dh, t);
  const dCat = (c, t = Date.now()) => E.demandAt(S.market.ch[c], t);
  const price = (id, t = Date.now()) => E.priceOf(byId[id].base, dItem(id, t) + E.mood(id, t), dCat(byId[id].cat, t), flashItem(t) === id);
  const basePrice = (id, t = Date.now()) => E.priceOf(byId[id].base, dItem(id, t) + E.mood(id, t), dCat(byId[id].cat, t), false);
  const snap = (arr, d) => { arr.push([Date.now(), Math.max(0, d)]); if (arr.length > 80) arr.splice(0, arr.length - 80); };
  const series = (id, hours, n) => E.series(byId[id].base, id, S.market.items[id].dh, S.market.ch[byId[id].cat], Date.now() - hours * 3600e3, Date.now(), n);

  function record(id, reason) {
    const m = S.market.items[id], p = basePrice(id), last = m.hist[m.hist.length - 1][1];
    if (Math.abs(p - last) / last >= 0.03) {
      m.hist.push([Date.now(), p]); if (m.hist.length > 60) m.hist.shift();
      S.priceLog.unshift({ ts: Date.now(), id, from: last, to: p, reason }); if (S.priceLog.length > 300) S.priceLog.pop();
    }
  }
  function tick() {
    const now = Date.now();
    if (now - S.market.lastTick < 5 * 60e3) return; // log market moves at most every 5 minutes
    S.market.lastTick = now;
    CAT.forEach(i => record(i.id, 'market: other shoppers and cooling'));
    save();
  }
  /** change vs 24 hours ago, ignoring the flash discount */
  const trend = id => { const a = basePrice(id, Date.now() - 864e5); return (basePrice(id) - a) / a; };
  function spark(id, w = 160, h = 34) {
    const vals = series(id, 24, 36).map(p => p[1]);
    const mn = Math.min(...vals), mx = Math.max(...vals), span = mx - mn || 1;
    const pts = vals.map((v, i) => [(i / (vals.length - 1)) * w, h - 3 - (v - mn) / span * (h - 6)]);
    const up = vals[vals.length - 1] > vals[0], col = up ? 'var(--bad)' : 'var(--good)';
    const xy = pts.map(p => p.join(',')).join(' ');
    return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><polygon points="0,${h} ${xy} ${w},${h}" fill="${col}" opacity=".12"/><polyline points="${xy}" fill="none" stroke="${col}" stroke-width="1.8" vector-effect="non-scaling-stroke"/></svg>`;
  }
  function bigChart(id, days) {
    const W = 600, H = 170, padL = 44, pts = series(id, days * 24, days * 24);
    const vals = pts.map(p => p[1]), mn = Math.min(...vals), mx = Math.max(...vals), span = mx - mn || 1;
    const x = i => padL + i / (pts.length - 1) * (W - padL - 6), y = v => 10 + (1 - (v - mn) / span) * (H - 34);
    const xy = vals.map((v, i) => x(i) + ',' + y(v)).join(' ');
    const lab = [0, Math.floor(pts.length / 2), pts.length - 1].map(i => `<text x="${x(i)}" y="${H - 4}" text-anchor="${i ? i === pts.length - 1 ? 'end' : 'middle' : 'start'}">${new Date(pts[i][0]).toLocaleString(undefined, days > 1 ? { weekday: 'short', hour: 'numeric' } : { hour: 'numeric', minute: '2-digit' })}</text>`).join('');
    const al = S.alerts[id] ? `<line x1="${padL}" x2="${W}" y1="${y(Math.max(mn, Math.min(mx, S.alerts[id])))}" y2="${y(Math.max(mn, Math.min(mx, S.alerts[id])))}" stroke="var(--accent-line, var(--accent))" stroke-dasharray="4 4"/>` : '';
    return `<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><text x="0" y="16">${mx.toLocaleString()}</text><text x="0" y="${H - 24}">${mn.toLocaleString()}</text>${al}
      <polyline points="${xy}" fill="none" stroke="var(--accent-line, var(--accent))" stroke-width="2" vector-effect="non-scaling-stroke"/>${lab}</svg>`;
  }

  /* ---------- actions ---------- */
  function guard() { if (broken >= 0) { toast('Ledger check failed: saved data was edited. Wallet frozen. Reset the game in the Ledger tab.', 5000); return false; } return true; }
  async function buyOne(id, quiet) {
    const p = price(id), it = byId[id], flash = flashItem() === id;
    if (balance() < p) { if (!quiet) toast(`You need ${(p - balance()).toLocaleString()} more coins. Try the daily claim or Coin Runner.`); return false; }
    await append('buy', -p, 'Bought ' + it.name);
    S.owned.push({ uid: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), id, paid: p, at: Date.now() });
    snap(S.market.items[id].dh, dItem(id) + E.BUY_DEMAND);
    S.market.ch[it.cat] = S.market.ch[it.cat] || []; snap(S.market.ch[it.cat], dCat(it.cat) + E.BUY_CAT_DEMAND);
    S.stats.buys++; if (flash) S.stats.flashBuys++;
    record(id, 'demand: you bought one');
    CAT.filter(x => x.cat === it.cat && x.id !== id).forEach(x => record(x.id, 'category demand'));
    return p;
  }
  async function buy(id) {
    if (!guard()) return;
    await queue;
    const p = await buyOne(id); if (!p) return;
    const it = byId[id];
    save(); bump(); await achievements(); render(); toast(`${it.emoji} ${it.name} is yours. Price now ${price(id).toLocaleString()}.`);
  }
  async function sell(uid) {
    if (!guard()) return;
    const o = S.owned.find(x => x.uid === uid); if (!o) return;
    S.owned = S.owned.filter(x => x.uid !== uid);
    const it = byId[o.id], back = E.sellBack(price(o.id));
    await append('sell', back, 'Sold back ' + it.name);
    snap(S.market.items[o.id].dh, dItem(o.id) - E.SELL_DEMAND);
    S.stats.sells++; if (back > o.paid) S.stats.profitSells++;
    record(o.id, 'supply: you sold one');
    save(); bump(); await achievements(); render();
    toast(`Sold for ${back.toLocaleString()} coins (70% of today's price)${back > o.paid ? `, ${(back - o.paid).toLocaleString()} more than you paid` : ''}.`);
  }
  function toggleWish(id) { if (S.wish[id]) delete S.wish[id]; else S.wish[id] = price(id); save(); achievements().then(render); }
  function bump() { const b = document.querySelector('.balance'); b.classList.remove('bump'); void b.offsetWidth; b.classList.add('bump'); }

  /* cart: buy several in one go; each purchase pushes the next price up a little */
  function cartEstimate() {
    const demand = {}, cats = {}, base = {}, catOf = {};
    S.cart.forEach(id => { demand[id] = dItem(id); base[id] = byId[id].base; catOf[id] = byId[id].cat; cats[catOf[id]] = dCat(catOf[id]); });
    return E.cartTotal(S.cart, base, demand, catOf, cats, flashItem(), id => E.mood(id, Date.now()));
  }
  function addToCart(id) { S.cart.push(id); save(); renderCartCount(); toast(`${byId[id].emoji} added to cart (${S.cart.length}).`, { action: 'View cart', onAction: openCart }); }
  async function checkout() {
    if (!guard() || !S.cart.length) return;
    await queue;
    let n = 0, spent = 0; const left = [];
    for (const id of S.cart) { const p = await buyOne(id, true); if (p) { n++; spent += p; } else left.push(id); }
    S.stats.bigCart = Math.max(S.stats.bigCart, n);
    S.cart = left; save(); bump(); await achievements(); render(); openCart();
    toast(n ? `Bought ${n} item${n > 1 ? 's' : ''} for ${spent.toLocaleString()} coins.${left.length ? ` ${left.length} left in the cart: not enough coins.` : ''}` : 'Not enough coins for the first item.');
  }

  /* price alerts */
  function checkAlerts() {
    for (const [id, target] of Object.entries(S.alerts)) {
      const p = price(id); if (p > target) continue;
      delete S.alerts[id]; save();
      toast(`🔔 ${byId[id].emoji} ${byId[id].name} is ${p.toLocaleString()} (your alert: ${target.toLocaleString()}).`, { ms: 9000, action: 'Buy', onAction: () => buy(id) });
    }
  }

  /* achievements pay coins once each */
  async function achievements() {
    if (broken >= 0) return;
    const value = S.owned.reduce((a, o) => a + price(o.id), 0), have = new Set(S.owned.map(o => o.id));
    const fullSet = [...new Set(CAT.map(i => i.cat))].some(c => CAT.filter(i => i.cat === c).every(i => have.has(i.id)));
    const ctx = Object.assign({}, S.stats, { owned: S.owned.length, wish: Object.keys(S.wish).length, streak: S.streak.count, value, fullSet });
    for (const a of E.newAchievements(ctx, S.badges)) {
      S.badges[a.id] = Date.now(); await append('badge', a.reward, 'Achievement: ' + a.name);
      toast(`🏅 ${a.name}: +${a.reward} coins`, 5000); bump();
    }
    save();
  }

  async function claim() {
    if (!guard()) return;
    const today = dayKey(), yest = dayKey(Date.now() - 864e5);
    if (S.streak.lastDay === today) return toast('Already claimed today. Come back tomorrow.');
    S.streak.count = S.streak.lastDay === yest ? S.streak.count + 1 : 1;
    S.streak.lastDay = today;
    const amt = E.claimAmount(S.streak.count);
    await append('claim', amt, `Daily claim (day ${S.streak.count} streak)`);
    save(); bump(); await achievements(); render(); toast(`+${amt} coins. Streak: ${S.streak.count} day${S.streak.count > 1 ? 's' : ''}.`);
  }
  async function gameEnd(r) {
    if (S.games.day !== dayKey()) S.games = { day: dayKey(), earned: 0 };
    // plausibility check: coins appear about every second, so more than 2.5 per second of play is impossible
    const allowed = E.gamePayout(r.coins, r.seconds, S.games.earned, RUN_CAP, DAILY_GAME_CAP);
    S.stats.bestRun = Math.max(S.stats.bestRun, Math.min(r.coins, Math.floor(r.seconds * 2.5)));
    const paid = allowed > 0 && guard();
    if (paid) { S.games.earned += allowed; await append('game', allowed, `Coin Runner: ${r.coins} coins, ${r.meters} m`); save(); bump(); }
    // a frozen wallet pays nothing: say so instead of "Earned N coins"
    $('game-msg').textContent = broken >= 0 ? 'Wallet frozen: this run paid nothing. Reset the game in the Ledger tab.'
      : !paid && r.coins ? `Daily game cap reached (${DAILY_GAME_CAP}). Come back tomorrow.`
      : allowed < r.coins ? `Earned ${allowed} (daily cap ${DAILY_GAME_CAP}, run cap ${RUN_CAP}).` : `Earned ${allowed} coins.`;
    $('btn-play').disabled = false; await achievements(); render();
  }

  /* ---------- render ---------- */
  let tab = 'shop', cat = 'All', played = false;
  function flashText() {
    const fit = byId[flashItem()], left = FLASH_MS - (Date.now() % FLASH_MS);
    return `⚡ Flash drop: ${fit.emoji} ${fit.name} is ${Math.round(FLASH_OFF * 100)}% off for ${Math.floor(left / 60e3)}m ${String(Math.floor(left / 1e3) % 60).padStart(2, '0')}s`;
  }
  function renderCartCount() { $('cart-n').textContent = S.cart.length; $('btn-cart').classList.toggle('has', S.cart.length > 0); }
  function render() {
    $('balance').textContent = balance().toLocaleString();
    $('flash-bar').textContent = flashText(); $('flash-bar').dataset.id = flashItem();
    renderCartCount();
    $('sample-note').classList.toggle('hidden', !S.sample);
    ({ shop: renderShop, earn: renderEarn, owned: renderOwned, ledger: renderLedger })[tab]();
  }
  /** today's price against the 7-day average (full price), to spot a good time to buy */
  const deal = id => E.dealInfo(price(id), series(id, 24 * 7, 28).map(x => x[1]));
  function card(it, extra = '') {
    const p = price(it.id), tr = trend(it.id), flash = flashItem() === it.id, n = S.owned.filter(o => o.id === it.id).length, d = deal(it.id);
    const dealTag = !flash && d.deal ? `<span class="badge deal" title="Today's price is ${Math.round(d.off * 100)}% under its 7-day average of ${d.avg.toLocaleString()}">DEAL -${Math.round(d.off * 100)}%</span>` : '';
    return `<div class="card item" data-id="${it.id}" tabindex="0" role="button" aria-label="${esc(it.name)}, ${p.toLocaleString()} coins${flash ? ', flash sale' : d.deal ? ', below its 7-day average' : ''}. Open details">${flash ? '<span class="badge">FLASH</span>' : dealTag}${S.alerts[it.id] ? `<span class="bell" title="Alert at ${S.alerts[it.id]}">🔔</span>` : ''}
      <button class="star ${S.wish[it.id] ? 'on' : ''}" data-wish="${it.id}" title="Wishlist">${S.wish[it.id] ? '★' : '☆'}</button>
      <div class="emo">${it.emoji}</div><div class="name">${esc(it.name)}</div>
      <div class="price"><span class="coin">&#9679;</span><b>${p.toLocaleString()}</b>${flash ? `<span class="old">${basePrice(it.id).toLocaleString()}</span>` : ''}
      ${Math.abs(tr) >= 0.01 ? `<small class="${tr > 0 ? 'up' : 'down'}" title="vs 24 hours ago">${tr > 0 ? '▲' : '▼'} ${Math.abs(tr * 100).toFixed(0)}%</small>` : ''}
      <span class="spacer"></span>${n && !extra ? `<small class="muted">own ${n}</small>` : ''}</div>${spark(it.id)}${extra}</div>`;
  }
  function renderShop() {
    const cats = ['All', ...new Set(CAT.map(i => i.cat))];
    $('cats').innerHTML = cats.map(c => `<button class="${c === cat ? 'on' : ''}" data-cat="${c}">${c}</button>`).join('');
    const q = $('q').value.toLowerCase(), sort = $('sort').value;
    let list = CAT.filter(i => (cat === 'All' || i.cat === cat) && (!q || i.name.toLowerCase().includes(q) || i.pitch.toLowerCase().includes(q)));
    const fid = flashItem(), tr = Object.fromEntries(list.map(i => [i.id, trend(i.id)]));
    const off = sort === 'deal' ? Object.fromEntries(list.map(i => [i.id, deal(i.id).off])) : {};
    list.sort((a, b) => (b.id === fid) - (a.id === fid) || (
      sort === 'deal' ? off[b.id] - off[a.id] :
      sort === 'low' ? price(a.id) - price(b.id) : sort === 'high' ? price(b.id) - price(a.id) :
      sort === 'drop' ? tr[a.id] - tr[b.id] :
      sort === 'wish' ? (!!S.wish[b.id] - !!S.wish[a.id]) || tr[b.id] - tr[a.id] :
      tr[b.id] - tr[a.id] || a.base - b.base));
    $('items').innerHTML = list.map(i => card(i)).join('') || `<div class="empty">Nothing matches${q ? ` "${esc(q)}"` : ''}${cat !== 'All' ? ` in ${esc(cat)}` : ''}. <button class="ghost" id="btn-clear-filter">Show everything</button></div>`;
    const cf = $('btn-clear-filter'); if (cf) cf.onclick = () => { $('q').value = ''; cat = 'All'; render(); };
  }
  function renderEarn() {
    const today = dayKey(), yest = dayKey(Date.now() - 864e5);
    const live = S.streak.lastDay === today || S.streak.lastDay === yest ? S.streak.count : 0;
    $('streak').innerHTML = Array.from({ length: 7 }, (_, i) => `<div class="${i < (live % 7 || (live && 7)) ? 'on' : ''}">${100 + 25 * i > 400 ? 400 : 100 + 25 * i}</div>`).join('');
    const claimed = S.streak.lastDay === today;
    $('btn-claim').disabled = claimed;
    $('btn-claim').textContent = claimed ? 'Claimed today' : `Claim ${Math.min(400, 100 + 25 * (S.streak.lastDay === yest ? S.streak.count : 0))} coins`;
    $('claim-note').textContent = claimed ? `Streak: ${live} day${live === 1 ? '' : 's'}. Next claim in ${untilMidnight()}.` : `Current streak: ${live} day${live === 1 ? '' : 's'}. Miss a day and it starts again.`;
    if (S.games.day !== dayKey()) S.games = { day: dayKey(), earned: 0 };
    $('game-cap').textContent = `Today: ${S.games.earned}/${DAILY_GAME_CAP} coins from games`;
    if (!played) window.CoinRunner.idle($('game'), S.stats.bestRun); // after a run the "Bonk!" screen stays up
    const got = E.ACHIEVEMENTS.filter(a => S.badges[a.id]).length;
    $('ach-count').textContent = `${got} of ${E.ACHIEVEMENTS.length} unlocked`;
    $('achievements').innerHTML = E.ACHIEVEMENTS.map(a => `<div class="ach ${S.badges[a.id] ? 'on' : ''}"><b>${S.badges[a.id] ? '🏅' : '🔒'} ${esc(a.name)}</b><small>${esc(a.desc)}</small><span class="coin-s">+${a.reward}</span></div>`).join('');
  }
  function untilMidnight() { const d = new Date(); d.setHours(24, 0, 0, 0); const ms = d - Date.now(); return Math.floor(ms / 3600e3) + 'h ' + Math.floor(ms / 60e3) % 60 + 'm'; }
  function renderOwned() {
    const value = S.owned.reduce((a, o) => a + price(o.id), 0), paid = S.owned.reduce((a, o) => a + o.paid, 0);
    $('owned-value').textContent = value.toLocaleString();
    const yachts = value / byId.yacht.base, samosas = Math.round(value / byId.samosa.base);
    $('owned-joke').textContent = S.owned.length ? `You paid ${paid.toLocaleString()}. That is ${yachts.toFixed(2)} imaginary yachts, or ${samosas.toLocaleString()} bottomless samosas. ${value >= paid ? 'Your imaginary portfolio is up.' : 'Your imaginary portfolio is down. Very realistic.'}` : 'You own nothing yet. Freedom!';
    $('owned').innerHTML = S.owned.map(o => { const back = E.sellBack(price(o.id)); return card(byId[o.id], `<div class="row" style="margin-top:.4rem"><small class="muted">paid ${o.paid.toLocaleString()}</small><span class="spacer"></span><button data-sell="${o.uid}" title="70% of today's price">Sell ${back.toLocaleString()}</button></div>`); }).join('') || '<div class="empty">Buy something in the Shop.</div>';
    $('wishlist').innerHTML = Object.keys(S.wish).map(id => {
      const drift = (price(id) - S.wish[id]) / S.wish[id];
      return card(byId[id], `<small class="${drift > 0 ? 'up' : 'down'}">${Math.abs(drift) < 0.005 ? 'no change' : (drift > 0 ? '+' : '') + Math.round(drift * 100) + '%'} since you starred it (${S.wish[id].toLocaleString()})</small>`);
    }).join('') || '<div class="empty">Star items to watch their price drift.</div>';
  }
  function showChain() {
    $('ledger-ok').className = 'pill ' + (broken < 0 ? '' : 'late');
    $('ledger-ok').style.color = broken < 0 ? 'var(--good)' : 'var(--bad)';
    $('ledger-ok').textContent = broken < 0 ? `Chain verified: ${S.ledger.length} entries` : `Broken at entry ${broken}`;
  }
  function renderLedger() {
    showChain();
    queue.then(() => E.verify(S.ledger)).then(b => { broken = b; showChain(); });
    $('ledger').innerHTML = '<tr><th>#</th><th>When</th><th>Type</th><th>Amount</th><th>Note</th><th>Hash</th></tr>' + S.ledger.slice().reverse().slice(0, 200).map(e =>
      `<tr><td>${e.i}</td><td>${new Date(e.ts).toLocaleString()}</td><td>${e.type}</td><td class="${e.amount < 0 ? 'up' : 'down'}">${e.amount > 0 ? '+' : ''}${e.amount.toLocaleString()}</td><td>${esc(e.note)}</td><td class="hash" title="${e.hash}">${e.hash.slice(0, 16)}</td></tr>`).join('');
    $('pricelog').innerHTML = '<tr><th>When</th><th>Item</th><th>From</th><th>To</th><th>Why</th></tr>' + (S.priceLog.slice(0, 100).map(l =>
      `<tr><td>${new Date(l.ts).toLocaleString()}</td><td>${byId[l.id].emoji} ${esc(byId[l.id].name)}</td><td>${l.from.toLocaleString()}</td><td class="${l.to > l.from ? 'up' : 'down'}">${l.to.toLocaleString()}</td><td>${esc(l.reason)}</td></tr>`).join('') ||
      '<tr><td colspan="5" class="muted">No price changes logged yet. A change of 3% or more shows here: when you buy or sell, and every few minutes as other shoppers move the market.</td></tr>');
  }
  let chartDays = 1;
  function openItem(id) {
    const it = byId[id], p = price(id);
    const next = E.priceOf(it.base, dItem(id) + E.BUY_DEMAND + E.mood(id, Date.now()), dCat(it.cat) + E.BUY_CAT_DEMAND, flashItem() === id);
    const ser = series(id, 24 * 7, 7 * 24).map(x => x[1]), lo = Math.min(...ser), hi = Math.max(...ser);
    // the suggested alert must sit under today's price, or it would ring straight away
    const alertAt = S.alerts[id] || Math.max(1, Math.min(Math.round(lo), Math.round(p * 0.95)));
    const flashNote = flashItem() === id ? ` Flash price: normally ${basePrice(id).toLocaleString()}.` : '';
    $('item-detail').innerHTML = `<div class="detail-emo">${it.emoji}</div><h2>${esc(it.name)}</h2><p class="muted">${esc(it.pitch)}</p>
      <p><span class="coin">&#9679;</span> <b style="font-size:1.4rem">${p.toLocaleString()}</b> <small class="muted">${esc(it.cat)}.${flashNote} After you buy, the price goes to about ${next.toLocaleString()}.</small></p>
      <div class="row"><small class="muted">7-day range ${lo.toLocaleString()} to ${hi.toLocaleString()}</small><span class="spacer"></span><div class="seg"><button data-days="1" class="${chartDays === 1 ? 'on' : ''}">24h</button><button data-days="7" class="${chartDays === 7 ? 'on' : ''}">7d</button></div></div>
      ${bigChart(id, chartDays)}
      <div class="row alert-row"><span>🔔 Alert me when it drops to</span><input id="alert-at" type="number" min="1" step="1" value="${alertAt}" style="width:7rem" aria-label="Alert price in coins"><button data-alert="${id}">${S.alerts[id] ? 'Update' : 'Set alert'}</button>${S.alerts[id] ? `<button class="ghost" data-unalert="${id}">Remove</button>` : ''}</div>
      <div class="row" style="margin-top:1rem"><button data-wish="${id}">${S.wish[id] ? '★ On wishlist' : '☆ Add to wishlist'}</button><button data-cart="${id}">Add to cart</button><span class="spacer"></span><button class="ghost" data-close>Close</button><button class="primary" data-buy="${id}" ${balance() < p ? 'disabled' : ''}>Buy for ${p.toLocaleString()}</button></div>`;
    $('item-detail').dataset.id = id;
    if (!$('dlg-item').open) $('dlg-item').showModal();
  }
  function openCart() {
    const groups = {}; S.cart.forEach((id, i) => { (groups[id] = groups[id] || []).push(i); });
    const total = cartEstimate();
    $('cart-body').innerHTML = S.cart.length ? Object.entries(groups).map(([id, ix]) => `<div class="cart-row"><span class="e">${byId[id].emoji}</span><span>${esc(byId[id].name)} <small class="muted">x${ix.length}</small></span><span class="spacer"></span><b>${price(id).toLocaleString()}</b><button class="ghost" data-uncart="${id}" title="Remove one">&minus;</button></div>`).join('') +
      `<div class="cart-total"><span>Estimated total</span><b><span class="coin">&#9679;</span> ${total.toLocaleString()}</b></div><small class="muted">Each purchase raises demand, so later items cost a little more. You have ${balance().toLocaleString()}.</small>` : '<div class="empty">Your cart is empty. Open an item and choose Add to cart.</div>';
    $('btn-checkout').disabled = !S.cart.length;
    if (!$('dlg-cart').open) $('dlg-cart').showModal();
  }

  /* ---------- events ---------- */
  document.addEventListener('click', e => {
    const w = e.target.closest('[data-wish]'); if (w) { e.stopPropagation(); toggleWish(w.dataset.wish); if ($('dlg-item').open) openItem(w.dataset.wish); return; }
    const b = e.target.closest('[data-buy]'); if (b) { buy(b.dataset.buy); $('dlg-item').close(); return; }
    const ca = e.target.closest('[data-cart]'); if (ca) { addToCart(ca.dataset.cart); $('dlg-item').close(); return; }
    const uc = e.target.closest('[data-uncart]'); if (uc) { S.cart.splice(S.cart.lastIndexOf(uc.dataset.uncart), 1); save(); renderCartCount(); openCart(); return; }
    const al = e.target.closest('[data-alert]'); if (al) {
      const v = Math.round(+$('alert-at').value), now = price(al.dataset.alert);
      if (!(v > 0)) { toast('Type a price in coins, 1 or more.'); return; }
      if (v >= now) { toast(`It is already ${now.toLocaleString()}, at or under ${v.toLocaleString()}. Pick a lower price, or buy it now.`, 5000); return; }
      { S.alerts[al.dataset.alert] = v; save(); toast(`Alert set: ${v.toLocaleString()}.`); openItem(al.dataset.alert); render(); } return; }
    const ua = e.target.closest('[data-unalert]'); if (ua) { delete S.alerts[ua.dataset.unalert]; save(); openItem(ua.dataset.unalert); render(); return; }
    const dd = e.target.closest('[data-days]'); if (dd) { chartDays = +dd.dataset.days; openItem($('item-detail').dataset.id); return; }
    const s = e.target.closest('[data-sell]'); if (s) { e.stopPropagation(); sell(s.dataset.sell); return; }
    if (e.target.closest('[data-close]')) { e.target.closest('dialog').close(); return; }
    const c = e.target.closest('[data-cat]'); if (c) { cat = c.dataset.cat; render(); return; }
    const it = e.target.closest('.item'); if (it) openItem(it.dataset.id);
  });
  // item cards open with Enter or Space too
  document.addEventListener('keydown', e => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.classList && e.target.classList.contains('item')) { e.preventDefault(); openItem(e.target.dataset.id); }
  });
  $('flash-bar').onclick = () => openItem($('flash-bar').dataset.id);
  $('flash-bar').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openItem($('flash-bar').dataset.id); } };
  $('btn-csv').onclick = () => {
    const q = v => /[",\n]/.test(String(v)) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
    const rows = [['#', 'when', 'type', 'amount', 'balance', 'note', 'hash']];
    let bal = 0; S.ledger.forEach(e => { bal += e.amount; rows.push([e.i, new Date(e.ts).toISOString(), e.type, e.amount, bal, e.note, e.hash]); });
    FP.download('freebuy-ledger.csv', rows.map(r => r.map(q).join(',')).join('\r\n') + '\r\n', 'text/csv');
  };
  $('btn-cart').onclick = openCart;
  $('btn-checkout').onclick = checkout;
  $('q').oninput = render; $('sort').onchange = render;
  $('btn-claim').onclick = claim;
  $('btn-play').onclick = () => { played = true; $('btn-play').disabled = true; $('game-msg').textContent = ''; window.CoinRunner.start($('game'), gameEnd); };
  $('btn-reset').onclick = async () => {
    if (!await FP.confirm('Coins, items, achievements and history are wiped and you start again with 500 coins.', { title: 'Reset Freebuy?', ok: 'Reset', danger: true })) return;
    S = upgrade(fresh()); await queue; await append('welcome', 500, 'Welcome bonus'); broken = -1; save(); render();
  };
  $('tabs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('section[data-view]').forEach(s => s.classList.toggle('hidden', s.dataset.view !== tab));
    render();
  };

  tick(); save(); render(); checkAlerts();
  let lastFlash = flashItem(), lastFull = Date.now();
  setInterval(() => {
    tick();
    const fid = flashItem();
    $('flash-bar').dataset.id = fid; $('flash-bar').textContent = flashText();
    // full redraw only when the flash item changes or once a minute, and never mid-game or with a dialog open
    if ((fid !== lastFlash || Date.now() - lastFull > 60e3) && !window.CoinRunner.running && !$('dlg-item').open && !$('dlg-cart').open) { lastFlash = fid; lastFull = Date.now(); render(); checkAlerts(); }
  }, 1000);
  if (broken >= 0) toast('Ledger check failed: saved data was edited. Wallet frozen.', 6000);
})();
