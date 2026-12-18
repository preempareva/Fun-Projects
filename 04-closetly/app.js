/* Closetly: digital wardrobe. Items + images in IndexedDB, everything on-device except the weather lookup. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const V = window.Vision;
  AI.mountSettings();
  const CATS = ['Tops', 'Bottoms', 'Dresses', 'Outerwear', 'Shoes', 'Accessories'];
  const SLOT = { Tops: 'top', Bottoms: 'bottom', Dresses: 'dress', Outerwear: 'outer', Shoes: 'shoes', Accessories: 'acc' };
  // where each slot sits on the 300x520 avatar, and its stacking order
  const BOX = { acc: [105, 8, 90, 80, 6], outer: [48, 92, 204, 230, 5], top: [66, 96, 168, 170, 4], dress: [62, 96, 176, 330, 3], bottom: [84, 252, 132, 205, 2], shoes: [80, 452, 140, 62, 1] };
  const today = () => new Date().toISOString().slice(0, 10);
  const daysSince = d => d ? Math.floor((Date.now() - new Date(d + 'T12:00:00').getTime()) / 864e5) : Infinity;

  /* ---------- IndexedDB ---------- */
  let db;
  const open = () => new Promise((res, rej) => { const r = indexedDB.open('closetly', 1); r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  const tx = (mode, fn) => new Promise((res, rej) => { const t = db.transaction('items', mode); const s = t.objectStore('items'); const out = fn(s); t.oncomplete = () => res(out && out.result); t.onerror = () => rej(t.error); });
  const allItems = () => tx('readonly', s => s.getAll());
  const putItem = it => tx('readwrite', s => s.put(it));
  const delItem = id => tx('readwrite', s => s.delete(id));
  let items = [];
  const urls = new Map();
  const img = it => { if (!urls.has(it.id + it.v)) urls.set(it.id + it.v, URL.createObjectURL(it.image)); return urls.get(it.id + it.v); };
  const outfitsKey = 'closetly.outfits', prefsKey = 'closetly.prefs';
  const prefs = Object.assign({ lat: null, lon: null, place: '' }, JSON.parse(localStorage.getItem(prefsKey) || '{}'));
  const savePrefs = () => localStorage.setItem(prefsKey, JSON.stringify(prefs));
  const outfits = () => JSON.parse(localStorage.getItem(outfitsKey) || '[]');

  async function reload() { items = (await allItems()).sort((a, b) => b.added - a.added); render(); }

  /* ---------- add / edit ---------- */
  let editing = null, srcPhoto = null, cut = null;
  $('i-cat').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
  $('shop-cat').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
  function openEditor(it) {
    editing = it || null; srcPhoto = null; cut = it ? { blob: it.image, colors: it.colors } : null;
    $('item-title').textContent = it ? 'Edit item' : 'Add item';
    $('i-name').value = it ? it.name : ''; $('i-cat').value = it ? it.category : 'Tops'; $('i-warm').value = it ? it.warmth : 3;
    $('i-season').value = it ? it.season : 'all-year'; $('i-occ').value = it ? it.occasion : 'casual';
    $('i-price').value = it && it.price != null ? it.price : ''; $('i-brand').value = it ? it.brand || '' : '';
    $('cutout').innerHTML = it ? `<img src="${img(it)}" style="max-width:100%;max-height:100%">` : '<span class="muted">Add a photo</span>';
    showColors(it ? it.colors : []);
    $('btn-del-item').classList.toggle('hidden', !it); $('ai-tag-status').textContent = '';
    $('i-photo').value = ''; $('cut-status').textContent = '';
    $('tol-wrap').classList.toggle('hidden', $('i-cutmode').value !== 'fast');
    $('dlg-item').showModal();
  }
  function showColors(cs) { $('i-colors').innerHTML = (cs || []).map(c => `<span style="background:${c}" title="${V.colorName(c)}"></span>`).join('') + (cs && cs.length ? ` <small class="muted">${V.colorName(cs[0])}</small>` : '<small class="muted">from the photo</small>'); }
  /* Background removal: Smart (ML model on this device) by default, Fast (flood fill, offline) as the fallback. */
  const CUTKEY = 'closetly.cutmode';
  $('i-cutmode').value = localStorage.getItem(CUTKEY) || 'smart';
  async function cutWith(bmp, mode, tol, status = () => {}) {
    if (mode === 'smart') {
      if (V.smartAvailable()) {
        try {
          status('Removing the background on this device...');
          const r = await V.smartCutout(bmp, (what, f) => status(`${what}... ${Math.round(f * 100)}%`));
          status('Smart cutout. Edges wrong? Switch to Fast.');
          return r;
        } catch (e) { status(`Smart cutout unavailable (${e.message}). Used Fast mode instead.`); }
      } else status('This browser cannot run the smart model. Used Fast mode instead.');
      return V.cutout(bmp, tol);
    }
    status(mode === 'fast' ? 'Fast mode: best on a plain background.' : '');
    return V.cutout(bmp, mode === 'none' ? 0 : tol);
  }
  let smartCache = null, recutToken = 0;
  async function recut() {
    if (!srcPhoto) return;
    const mode = $('i-cutmode').value, token = ++recutToken, photo = srcPhoto;
    $('v-tol').textContent = $('i-tol').value;
    $('tol-wrap').classList.toggle('hidden', mode !== 'fast');
    let r;
    if (mode === 'smart' && smartCache && smartCache.src === photo) r = smartCache.r;
    else {
      r = await cutWith(photo, mode, +$('i-tol').value, s => { if (token === recutToken) $('cut-status').textContent = s; });
      if (r.method === 'smart') smartCache = { src: photo, r };
    }
    if (token !== recutToken) return; // a newer photo or setting won
    if (mode === 'smart' && r.method !== 'smart') $('tol-wrap').classList.remove('hidden');
    cut = r;
    $('cutout').innerHTML = ''; $('cutout').appendChild(cut.canvas); showColors(cut.colors);
  }
  $('i-cutmode').onchange = () => { localStorage.setItem(CUTKEY, $('i-cutmode').value); recut(); };
  $('i-photo').onchange = async e => { const f = e.target.files[0]; if (!f) return; srcPhoto = await createImageBitmap(f); await recut(); if (!$('i-name').value) $('i-name').value = (V.colorName(cut.colors[0] || '#888888') + ' ' + $('i-cat').value.replace(/s$/, '').toLowerCase()).replace(/^\w/, c => c.toUpperCase()); };
  let tt; $('i-tol').oninput = () => { $('v-tol').textContent = $('i-tol').value; clearTimeout(tt); tt = setTimeout(recut, 150); };
  $('v-tol').textContent = $('i-tol').value;
  $('btn-save-item').onclick = async () => {
    if (!cut) return toast('Add a photo first.');
    const it = Object.assign(editing || { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), wears: [], added: Date.now() }, {
      name: $('i-name').value.trim() || 'Item', category: $('i-cat').value, warmth: +$('i-warm').value, season: $('i-season').value, occasion: $('i-occ').value,
      price: $('i-price').value === '' ? null : +$('i-price').value, brand: $('i-brand').value.trim(), image: cut.blob, colors: cut.colors, v: Date.now(),
    });
    await putItem(it); $('dlg-item').close(); await reload(); toast('Saved ' + it.name);
  };
  $('btn-del-item').onclick = async () => { if (editing && confirm('Delete ' + editing.name + '?')) { await delItem(editing.id); $('dlg-item').close(); reload(); } };
  $('btn-add').onclick = () => openEditor(null);
  $('btn-ai-tag').onclick = async () => {
    if (!cut) return toast('Add a photo first.');
    if (!AI.enabled) return toast('AI is off. Turn it on with the gear button.');
    $('ai-tag-status').textContent = 'Looking...';
    try {
      const im = await window.FP.imageToBase64(cut.blob, 512);
      const d = await AI.json({ prompt: `This is a clothing item. Return JSON {"name": short descriptive name like "white linen shirt", "category": one of ${CATS.join('/')}, "warmth": 1-5, "season": one of all-year/summer/monsoon/winter, "occasion": one of casual/work/party/sport}`, images: [im], maxTokens: 150, temperature: 0.2 });
      if (d.name) $('i-name').value = String(d.name).replace(/^\w/, c => c.toUpperCase());
      if (CATS.includes(d.category)) $('i-cat').value = d.category;
      if (d.warmth >= 1 && d.warmth <= 5) $('i-warm').value = Math.round(d.warmth);
      if (['all-year', 'summer', 'monsoon', 'winter'].includes(d.season)) $('i-season').value = d.season;
      if (['casual', 'work', 'party', 'sport'].includes(d.occasion)) $('i-occ').value = d.occasion;
      $('ai-tag-status').textContent = 'Tagged. Check and save.';
    } catch (e) { $('ai-tag-status').textContent = 'AI failed: ' + e.message.slice(0, 80); }
  };

  async function logWear(ids) {
    const d = today();
    for (const id of ids) { const it = items.find(x => x.id === id); if (it && !it.wears.includes(d)) { it.wears.push(d); await putItem(it); } }
    await reload(); toast('Logged for today');
  }

  /* ---------- avatar ---------- */
  const BODY = `<svg class="body" viewBox="0 0 300 520"><g fill="#e9dfd3"><circle cx="150" cy="52" r="34"/><rect x="132" y="80" width="36" height="22" rx="8"/>
    <path d="M86 110 Q150 92 214 110 L226 270 Q150 286 74 270 Z"/><path d="M86 112 L52 250 L66 256 L100 140Z"/><path d="M214 112 L248 250 L234 256 L200 140Z"/>
    <path d="M92 266 L208 266 L200 470 L160 470 L150 330 L140 470 L100 470 Z"/><ellipse cx="120" cy="486" rx="26" ry="10"/><ellipse cx="180" cy="486" rx="26" ry="10"/></g></svg>`;
  function drawAvatar(el, pick) {
    let html = BODY;
    Object.entries(pick).sort((a, b) => BOX[a[0]][4] - BOX[b[0]][4]).forEach(([slot, it]) => {
      if (!it) return; const [x, y, w, h] = BOX[slot];
      html += `<img class="layer" src="${it.url || img(it)}" style="left:${x}px;top:${y}px;width:${w}px;height:${h}px;z-index:${BOX[slot][4]}">`;
    });
    el.innerHTML = html;
  }

  /* ---------- today ---------- */
  let weather = null, shuffleSeed = 0, todayPick = {};
  async function loadWeather() {
    if (prefs.lat == null) { $('weather').textContent = 'Set a city (or tap the pin) for weather-based picks. Using 26°C until then.'; return; }
    try {
      const u = `https://api.open-meteo.com/v1/forecast?latitude=${prefs.lat}&longitude=${prefs.lon}&current=temperature_2m,weather_code&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&forecast_days=1`;
      const d = await (await fetch(u)).json();
      weather = { now: d.current.temperature_2m, max: d.daily.temperature_2m_max[0], min: d.daily.temperature_2m_min[0], rain: d.daily.precipitation_probability_max[0] };
      $('weather').textContent = `${prefs.place}: ${Math.round(weather.now)}°C now, ${Math.round(weather.min)} to ${Math.round(weather.max)}°C today, ${weather.rain}% chance of rain.`;
    } catch { $('weather').textContent = 'Weather unavailable (offline?). Using 26°C.'; }
    suggest();
  }
  $('btn-city').onclick = async () => {
    const q = $('city').value.trim(); if (!q) return;
    try {
      const d = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(q))).json();
      const r = d.results && d.results[0]; if (!r) return toast('City not found');
      Object.assign(prefs, { lat: r.latitude, lon: r.longitude, place: r.name + (r.country_code ? ', ' + r.country_code : '') }); savePrefs(); loadWeather();
    } catch { toast('Could not reach the weather service'); }
  };
  $('btn-geo').onclick = () => navigator.geolocation.getCurrentPosition(p => { Object.assign(prefs, { lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3), place: 'Your location' }); savePrefs(); loadWeather(); }, () => toast('Location blocked'));

  function suggest() {
    const temp = weather ? (weather.max * 0.6 + weather.min * 0.4) : 26;
    const target = temp >= 28 ? 1.5 : temp >= 22 ? 2.5 : temp >= 15 ? 3 : temp >= 8 ? 4 : 5;
    const occ = $('occasion').value;
    const rnd = (() => { let s = 99 + shuffleSeed * 7919; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const score = it => 1 - Math.abs(it.warmth - target) / 4 + (daysSince(it.wears[it.wears.length - 1]) <= 3 ? -0.6 : 0.2) + (occ && it.occasion === occ ? 0.4 : occ ? -0.3 : 0) + rnd() * 0.5;
    const top = (cat, n = 4) => items.filter(i => i.category === cat).map(i => [i, score(i)]).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
    const reasons = [];
    let pick = {};
    const dresses = top('Dresses'), tops = top('Tops'), bottoms = top('Bottoms');
    const useDress = dresses.length && (!tops.length || !bottoms.length || rnd() < 0.3);
    if (useDress) pick.dress = dresses[0];
    else if (tops.length) {
      // best colour pair among the top candidates
      let best = null, bs = -1;
      tops.forEach(t => (bottoms.length ? bottoms : [null]).forEach(b => { const s = score(t) + (b ? score(b) + V.harmony(t.colors[0] || '#888888', b.colors[0] || '#888888') : 0); if (s > bs) { bs = s; best = [t, b]; } }));
      pick.top = best[0]; if (best[1]) pick.bottom = best[1];
      if (best[1]) reasons.push(`${V.colorName(best[0].colors[0] || '#888888')} and ${V.colorName(best[1].colors[0] || '#888888')} ${V.harmony(best[0].colors[0] || '#888888', best[1].colors[0] || '#888888') >= 0.8 ? 'go well together' : 'is a bold mix'}.`);
    }
    const anchor = (pick.top || pick.dress || {}).colors;
    const shoes = top('Shoes', 6).sort((a, b) => (anchor ? V.harmony(b.colors[0] || '#888888', anchor[0] || '#888888') - V.harmony(a.colors[0] || '#888888', anchor[0] || '#888888') : 0));
    if (shoes.length) pick.shoes = shoes[0];
    if (temp < 17 || (weather && weather.rain > 60)) { const o = top('Outerwear'); if (o.length) { pick.outer = o[0]; reasons.push(temp < 17 ? `It is about ${Math.round(temp)}°C, so add a layer.` : 'Rain is likely: take a layer.'); } }
    if (weather && weather.rain > 50) reasons.push(`${weather.rain}% chance of rain: carry an umbrella and skip suede.`);
    reasons.push(`Picked for warmth level ${target} (about ${Math.round(temp)}°C)${occ ? ' and ' + occ : ''}, favouring things you have not worn in the last 3 days.`);
    todayPick = pick;
    const slots = Object.entries(pick).filter(([, v]) => v);
    $('suggest').innerHTML = slots.length ? slots.map(([s, it]) => `<div class="slot"><img src="${img(it)}" alt=""><b>${esc(it.name)}</b><small>${it.wears.length ? 'last worn ' + daysSince(it.wears[it.wears.length - 1]) + 'd ago' : 'never worn'}</small></div>`).join('') : '<div class="empty" style="width:100%">Add a few tops, bottoms and shoes to get daily picks.</div>';
    $('reasons').innerHTML = slots.length ? reasons.map(r => `<li>${esc(r)}</li>`).join('') : '';
  }
  $('btn-shuffle').onclick = () => { shuffleSeed++; suggest(); };
  $('occasion').onchange = suggest;
  $('btn-wear-today').onclick = () => { const ids = Object.values(todayPick).filter(Boolean).map(i => i.id); if (ids.length) logWear(ids); };

  /* ---------- closet ---------- */
  $('f-cat').innerHTML = '<option value="">All categories</option>' + CATS.map(c => `<option>${c}</option>`).join('');
  ['f-cat', 'f-season', 'f-sort', 'f-never'].forEach(id => { $(id).onchange = renderCloset; });
  const cpw = it => it.price != null && it.wears.length ? it.price / it.wears.length : null;
  function renderCloset() {
    let list = items.filter(i => (!$('f-cat').value || i.category === $('f-cat').value) && (!$('f-season').value || i.season === $('f-season').value || i.season === 'all-year') && (!$('f-never').checked || !i.wears.length));
    const s = $('f-sort').value;
    if (s === 'worn') list.sort((a, b) => b.wears.length - a.wears.length);
    if (s === 'cpw') list.sort((a, b) => (cpw(a) ?? 1e9) - (cpw(b) ?? 1e9));
    if (s === 'never') list.sort((a, b) => a.wears.length - b.wears.length);
    if (s === 'color') list.sort((a, b) => V.hsl(a.colors[0] || '#888888')[0] - V.hsl(b.colors[0] || '#888888')[0]);
    $('count').textContent = `${list.length} of ${items.length} items`;
    $('closet').innerHTML = list.map(it => `<div class="card tile" data-id="${it.id}"><img src="${img(it)}" alt="">
      <div class="nm">${esc(it.name)}</div><div class="dots">${it.colors.map(c => `<span style="background:${c}"></span>`).join('')}</div>
      <div class="meta"><span>${it.wears.length ? 'worn ' + it.wears.length + 'x' : '<span class="badge">never worn</span>'}</span><span>${cpw(it) != null ? cpw(it).toFixed(0) + '/wear' : ''}</span></div>
      <div class="row" style="margin-top:.4rem"><button data-wear="${it.id}" style="flex:1">Wore it today</button></div></div>`).join('') || '<div class="empty">No items yet. Tap "+ Add item" and snap a photo on a plain background.</div>';
  }
  $('closet').onclick = e => { const w = e.target.dataset.wear; if (w) return logWear([w]); const t = e.target.closest('.tile'); if (t) openEditor(items.find(i => i.id === t.dataset.id)); };

  /* ---------- outfit builder ---------- */
  let bCat = 'Tops', building = {};
  function renderBuilder() {
    $('b-cats').innerHTML = CATS.map(c => `<button class="${c === bCat ? 'on' : ''}" data-bcat="${c}">${c}</button>`).join('');
    const sel = new Set(Object.values(building).filter(Boolean).map(i => i.id));
    $('b-items').innerHTML = items.filter(i => i.category === bCat).map(i => `<div class="mini ${sel.has(i.id) ? 'on' : ''}" data-bid="${i.id}"><img src="${img(i)}" alt="" title="${esc(i.name)}"></div>`).join('') || '<small class="muted">Nothing in this category yet.</small>';
    drawAvatar($('avatar'), building);
    $('saved-outfits').innerHTML = outfits().map((o, k) => `<div class="outfit" data-ok="${k}">${o.ids.map(id => items.find(i => i.id === id)).filter(Boolean).map(i => `<img src="${img(i)}" alt="">`).join('')}<button data-odel="${k}" class="ghost">&times;</button></div>`).join('') || '<small class="muted">Saved outfits show here.</small>';
  }
  $('b-cats').onclick = e => { if (e.target.dataset.bcat) { bCat = e.target.dataset.bcat; renderBuilder(); } };
  $('b-items').onclick = e => {
    const m = e.target.closest('[data-bid]'); if (!m) return;
    const it = items.find(i => i.id === m.dataset.bid), slot = SLOT[it.category];
    building[slot] = building[slot] && building[slot].id === it.id ? null : it;
    if (slot === 'dress' && building.dress) { building.top = null; building.bottom = null; }
    if ((slot === 'top' || slot === 'bottom') && building[slot]) building.dress = null;
    renderBuilder();
  };
  $('btn-clear-outfit').onclick = () => { building = {}; renderBuilder(); };
  $('btn-save-outfit').onclick = () => { const ids = Object.values(building).filter(Boolean).map(i => i.id); if (!ids.length) return; const o = outfits(); o.unshift({ ids, at: Date.now() }); localStorage.setItem(outfitsKey, JSON.stringify(o.slice(0, 60))); renderBuilder(); toast('Outfit saved'); };
  $('btn-wear-outfit').onclick = () => { const ids = Object.values(building).filter(Boolean).map(i => i.id); if (ids.length) logWear(ids); };
  $('saved-outfits').onclick = e => {
    if (e.target.dataset.odel != null) { const o = outfits(); o.splice(+e.target.dataset.odel, 1); localStorage.setItem(outfitsKey, JSON.stringify(o)); return renderBuilder(); }
    const el = e.target.closest('[data-ok]'); if (!el) return;
    building = {}; outfits()[+el.dataset.ok].ids.forEach(id => { const it = items.find(i => i.id === id); if (it) building[SLOT[it.category]] = it; }); renderBuilder();
  };

  /* ---------- shopping check ---------- */
  $('shop-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    // product photos are often on busy backgrounds too, so use the same mode as the closet
    const c = await cutWith(await createImageBitmap(f), $('i-cutmode').value, 30);
    const cat = $('shop-cat').value, main = c.colors[0] || '#888888', slot = SLOT[cat];
    const similar = items.filter(i => i.category === cat && i.colors[0] && V.colorName(i.colors[0]) === V.colorName(main));
    const partners = { top: ['Bottoms', 'Shoes'], bottom: ['Tops', 'Shoes'], dress: ['Shoes', 'Outerwear'], outer: ['Tops', 'Dresses'], shoes: ['Tops', 'Bottoms', 'Dresses'], acc: ['Tops', 'Dresses'] }[slot];
    const pool = items.filter(i => partners.includes(i.category));
    const goes = pool.filter(i => V.harmony(main, i.colors[0] || '#888888') >= 0.8);
    const sc = pool.length ? Math.round(goes.length / pool.length * 100 - similar.length * 12) : 50;
    const price = +$('shop-price').value || 0;
    const verdict = similar.length >= 2 ? 'You already own a few like this. Skip, or replace one.' : sc >= 60 ? 'Works with a lot of what you own. Good buy.' : sc >= 35 ? 'Works with some of your closet.' : 'Hard to style with what you own.';
    $('shop-result').innerHTML = `<div class="row"><div class="score">${Math.max(0, Math.min(100, sc))}</div><div><b>${verdict}</b><div class="muted small">${V.colorName(main)} ${cat.toLowerCase().replace(/s$/, '')}. Goes with ${goes.length} of your ${pool.length} ${partners.join('/').toLowerCase()}.</div></div></div>
      ${similar.length ? `<p class="small">Similar items you own: ${similar.map(i => esc(i.name)).join(', ')}.</p>` : ''}
      ${price && goes.length ? `<p class="small muted">If you wear it with each matching piece twice, that is about ${(price / Math.max(1, goes.length * 2)).toFixed(0)} per wear.</p>` : ''}`;
    const look = { [slot]: { url: URL.createObjectURL(c.blob) } };
    goes.slice().sort(() => Math.random() - 0.5).forEach(i => { const s = SLOT[i.category]; if (!look[s] && !(s === 'dress' && (look.top || look.bottom)) && !((s === 'top' || s === 'bottom') && look.dress)) look[s] = i; });
    drawAvatar($('shop-avatar'), look);
  };

  /* ---------- insights ---------- */
  function renderStats() {
    const value = items.reduce((a, i) => a + (i.price || 0), 0);
    const withCpw = items.filter(i => cpw(i) != null);
    const recent = items.filter(i => daysSince(i.wears[i.wears.length - 1]) <= 30).length;
    $('kpis').innerHTML = [['Items', items.length], ['Closet value', value.toLocaleString()], ['Avg cost per wear', withCpw.length ? (withCpw.reduce((a, i) => a + cpw(i), 0) / withCpw.length).toFixed(0) : '-'], ['Worn in last 30 days', items.length ? Math.round(recent / items.length * 100) + '%' : '-'], ['Never worn', items.filter(i => !i.wears.length).length]]
      .map(([l, v]) => `<div class="card kpi"><div class="muted">${l}</div><b>${v}</b></div>`).join('');
    const cols = items.flatMap(i => i.colors.slice(0, 1)).sort((a, b) => V.hsl(a)[0] - V.hsl(b)[0]);
    $('palette').innerHTML = cols.map(c => `<div style="background:${c}" title="${V.colorName(c)}"></div>`).join('') || '<small class="muted">Add items to see your palette.</small>';
    const mini = list => list.map(i => `<div class="mini" data-open="${i.id}"><img src="${img(i)}" title="${esc(i.name)}" alt=""></div>`).join('') || '<small class="muted">None</small>';
    $('never').innerHTML = mini(items.filter(i => !i.wears.length && Date.now() - i.added > 14 * 864e5).concat(items.filter(i => !i.wears.length && Date.now() - i.added <= 14 * 864e5)));
    $('most').innerHTML = mini(items.filter(i => i.wears.length).sort((a, b) => b.wears.length - a.wears.length).slice(0, 12));
  }
  document.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if (o) openEditor(items.find(i => i.id === o.dataset.open)); });
  function nudges() {
    const old = items.filter(i => !i.wears.length && Date.now() - i.added > 21 * 864e5);
    const stale = items.filter(i => i.wears.length && daysSince(i.wears[i.wears.length - 1]) > 90);
    $('nudges').innerHTML = [old.length ? `${old.length} item${old.length > 1 ? 's' : ''} never worn after 3 weeks: ${old.slice(0, 3).map(i => esc(i.name)).join(', ')}. Wear one this week, or donate it.` : '',
      stale.length ? `${stale.length} not worn in 90+ days.` : '', !items.length ? 'Start by adding 5 to 10 everyday pieces.' : ''].filter(Boolean).map(s => `<p>${s}</p>`).join('') || '<p class="muted">All good.</p>';
  }

  /* ---------- export / import ---------- */
  const toDataUrl = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
  $('btn-export').onclick = async () => { const out = []; for (const it of items) out.push(Object.assign({}, it, { image: await toDataUrl(it.image) })); download('closetly-' + today() + '.json', JSON.stringify({ items: out, outfits: outfits() }), 'application/json'); };
  $('file-import').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const data = JSON.parse(await f.text());
      for (const it of data.items || []) { it.image = await (await fetch(it.image)).blob(); await putItem(it); }
      if (data.outfits) localStorage.setItem(outfitsKey, JSON.stringify(data.outfits));
      await reload(); toast('Imported ' + (data.items || []).length + ' items');
    } catch (err) { toast('Import failed: ' + err.message); }
  };

  /* ---------- tabs ---------- */
  let tab = 'today';
  function render() { ({ today: () => { suggest(); nudges(); }, closet: renderCloset, outfits: renderBuilder, shop: () => {}, stats: renderStats })[tab](); }
  $('tabs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('section[data-view]').forEach(s => s.classList.toggle('hidden', s.dataset.view !== tab));
    render();
  };

  (async () => {
    db = await open(); await reload(); drawAvatar($('shop-avatar'), {}); loadWeather();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
  })();
})();
