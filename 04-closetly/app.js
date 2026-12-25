/* Closetly: digital wardrobe. Items + images in IndexedDB, everything on-device except the weather lookup. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const V = window.Vision;
  // light / dark (shared/theme.js): keep the browser bar the colour of the page; theme.js would reuse the light cream in dark
  addEventListener('themechange', () => { const m = document.querySelector('meta[name="theme-color"]'); if (m && document.body) m.content = getComputedStyle(document.body).backgroundColor; });
  AI.mountSettings();
  FP.help({ key: 'closetly', title: 'How Closetly works', steps: [
    'Press "+ Add item" and take or pick a photo of a piece of clothing. The background is removed for you.',
    'Today picks an outfit for the weather. Set your city under "Weather location", then press "I wore this" so it does not repeat clothes too soon. Worn tops and dresses go to the laundry until you mark them clean.',
    'Outfit builder, Trip packing and Shopping check (does a new buy go with what you own?) are in the tabs at the top.'],
    note: 'Sample clothes are loaded so you can look around. Delete them from the Closet tab.' });
  const CATS = ['Tops', 'Bottoms', 'Dresses', 'Outerwear', 'Shoes', 'Accessories'];
  const ONE = { Tops: 'top', Bottoms: 'bottom', Dresses: 'dress', Outerwear: 'layer', Shoes: 'shoes', Accessories: 'accessory' }; // one item, in words
  const SLOT = { Tops: 'top', Bottoms: 'bottom', Dresses: 'dress', Outerwear: 'outer', Shoes: 'shoes', Accessories: 'acc' };
  // where each slot sits on the 300x520 avatar, and its stacking order
  const BOX = { acc: [105, 8, 90, 80, 6], outer: [48, 92, 204, 230, 5], top: [66, 96, 168, 170, 4], dress: [62, 96, 176, 330, 3], bottom: [84, 252, 132, 205, 2], shoes: [80, 452, 140, 62, 1] };
  const W = window.ClosetWardrobe;
  // local dates: a wear logged at 1 am belongs to today, not to yesterday's UTC date
  const today = () => W.dayKey();
  const daysSince = d => W.daysSince(d);
  const lastWorn = it => W.lastWorn(it);
  const agoText = it => { const n = daysSince(lastWorn(it)); return n === Infinity ? 'never worn' : n <= 0 ? 'worn today' : n === 1 ? 'worn yesterday' : `last worn ${n} days ago`; };

  /* ---------- IndexedDB ---------- */
  let db;
  // Inside Claude (or a private window) IndexedDB can be missing or throw: keep items in memory
  // instead, behind the same tiny store API, so the closet still works until the page closes.
  const memoryDb = () => {
    const m = new Map(), req = v => ({ result: v });
    const store = { getAll: () => req([...m.values()]), put: it => { m.set(it.id, it); return req(it.id); }, delete: id => { m.delete(id); return req(undefined); } };
    return { memory: true, transaction: () => { const t = { objectStore: () => store }; setTimeout(() => t.oncomplete && t.oncomplete(), 0); return t; } };
  };
  const open = () => new Promise(res => {
    try { const r = indexedDB.open('closetly', 1); r.onupgradeneeded = () => r.result.createObjectStore('items', { keyPath: 'id' }); r.onsuccess = () => res(r.result); r.onerror = () => res(memoryDb()); }
    catch (e) { res(memoryDb()); }
  });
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
  let editing = null, srcPhoto = null, cut = null, autoName = '';
  /** a name from the colour and category, e.g. "Navy bottom"; replaced as long as the user has not typed their own */
  const nameFor = () => (V.colorName((cut && cut.colors[0]) || '#888888') + ' ' + ONE[$('i-cat').value]).replace(/^\w/, c => c.toUpperCase());
  function refreshAutoName() { if (cut && (!$('i-name').value || $('i-name').value === autoName)) $('i-name').value = autoName = nameFor(); }
  $('i-cat').addEventListener('change', refreshAutoName);
  $('i-cat').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
  $('shop-cat').innerHTML = CATS.map(c => `<option>${c}</option>`).join('');
  function openEditor(it) {
    editing = it || null; srcPhoto = null; cut = it ? { blob: it.image, colors: it.colors } : null; autoName = '';
    $('item-title').textContent = it ? 'Edit item' : 'Add item';
    $('i-name').value = it ? it.name : ''; $('i-cat').value = it ? it.category : 'Tops'; $('i-warm').value = it ? it.warmth : 3;
    $('i-season').value = it ? it.season : 'all-year'; $('i-occ').value = it ? it.occasion : 'casual';
    $('i-price').value = it && it.price != null ? it.price : ''; $('i-brand').value = it ? it.brand || '' : '';
    $('cutout').innerHTML = it ? `<img src="${img(it)}" style="max-width:100%;max-height:100%">` : '<span class="muted">Add a photo</span>';
    showColors(it ? it.colors : []);
    $('btn-del-item').classList.toggle('hidden', !it); $('ai-tag-status').textContent = '';
    renderItemStats(it);
    $('i-photo').value = ''; $('cut-status').textContent = '';
    $('tol-wrap').classList.toggle('hidden', $('i-cutmode').value !== 'fast');
    $('dlg-item').showModal();
  }
  /** Wear history for an item: how often, when last, cost per wear and what it is usually worn with. */
  function renderItemStats(it) {
    const box = $('i-stats'), st = it && W.itemStats(items, it.id);
    box.classList.toggle('hidden', !st);
    if (!st) { box.innerHTML = ''; return; }
    const when = st.last ? new Date(st.last + 'T12:00:00').toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' }) : '';
    box.innerHTML = `<div class="row" style="gap:1rem"><span><b>${st.wears}</b> wear${st.wears === 1 ? '' : 's'}</span>${st.last ? `<span>${esc(agoText(it))} (${when})</span>` : ''}${st.cpw != null ? `<span><b>${st.cpw.toFixed(0)}</b> per wear</span>` : ''}</div>` +
      (st.wornWith.length ? `<div class="small muted" style="margin-top:.4rem">Most worn with</div><div class="mini-row">${st.wornWith.map(w => `<div class="mini" title="${esc(w.item.name)}: ${w.n}x together"><img src="${img(w.item)}" alt="${esc(w.item.name)}"><em>${w.n}x</em></div>`).join('')}</div>` :
        st.wears ? '' : '<div class="small muted">Not worn yet. Press "Wore it today" on the Closet tab when you do.</div>');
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
  let cutting = false;
  $('i-photo').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try { srcPhoto = await createImageBitmap(f); }
    catch { e.target.value = ''; $('cut-status').textContent = `This browser cannot open "${f.name}". Try a JPEG or PNG (on iPhone, a screenshot of the photo works).`; return; }
    cutting = true;
    // show the photo straight away, dimmed, while the background is removed
    const pv = document.createElement('canvas'), s = Math.min(1, 600 / Math.max(srcPhoto.width, srcPhoto.height));
    pv.width = Math.round(srcPhoto.width * s); pv.height = Math.round(srcPhoto.height * s); pv.getContext('2d').drawImage(srcPhoto, 0, 0, pv.width, pv.height);
    pv.style.opacity = '.45'; $('cutout').innerHTML = ''; $('cutout').appendChild(pv);
    try { await recut(); } finally { cutting = false; } refreshAutoName(); };
  let tt; $('i-tol').oninput = () => { $('v-tol').textContent = $('i-tol').value; clearTimeout(tt); tt = setTimeout(recut, 150); };
  $('v-tol').textContent = $('i-tol').value;
  // Enter in a field saves (the form's first button is Cancel, so the browser would otherwise close it unsaved)
  $('item-form').addEventListener('keydown', e => {
    if (e.key !== 'Enter' || e.isComposing || !e.target.matches('input:not([type=file]):not([type=range])')) return;
    e.preventDefault(); $('btn-save-item').click();
  });
  $('btn-save-item').onclick = async () => {
    if (cutting) return toast('Still removing the background. A few seconds more.');
    if (!cut) return toast('Add a photo first.');
    const it = Object.assign(editing || { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), wears: [], added: Date.now() }, {
      name: $('i-name').value.trim() || 'Item', category: $('i-cat').value, warmth: +$('i-warm').value, season: $('i-season').value, occasion: $('i-occ').value,
      price: $('i-price').value === '' || !isFinite(+$('i-price').value) ? null : Math.max(0, +$('i-price').value), brand: $('i-brand').value.trim(), image: cut.blob, colors: cut.colors, v: Date.now(),
    });
    await putItem(it); $('dlg-item').close(); await reload(); toast('Saved ' + it.name);
  };
  $('btn-del-item').onclick = async () => {
    if (!editing) return;
    const gone = editing; $('dlg-item').close();
    await delItem(gone.id); await reload();
    toast('Deleted ' + gone.name, { action: 'Undo', onAction: async () => { await putItem(gone); await reload(); } });
  };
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

  // Tops and dresses go to the laundry after a wear; bottoms, shoes, layers and accessories stay in rotation.
  const WASH = new Set(['Tops', 'Dresses']);
  async function logWear(ids) {
    const d = today(); let washed = 0; const before = [];
    for (const id of ids) {
      const it = items.find(x => x.id === id); if (!it) continue;
      before.push({ it, wears: it.wears.slice(), laundry: !!it.laundry });
      if (!it.wears.includes(d)) it.wears.push(d);
      if (WASH.has(it.category) && !it.laundry) { it.laundry = true; washed++; }
      await putItem(it);
    }
    await reload();
    // a mis-tap is easy on a phone: Undo puts the wear log and laundry back as they were
    toast('Logged for today' + (washed ? `. ${washed} item${washed > 1 ? 's' : ''} went to the laundry.` : ''), {
      action: 'Undo', onAction: async () => { for (const b of before) { b.it.wears = b.wears; b.it.laundry = b.laundry; await putItem(b.it); } await reload(); toast('Wear log undone.'); } });
  }
  async function setClean(list) { for (const it of list) { it.laundry = false; await putItem(it); } await reload(); }
  $('btn-clean').onclick = async () => { const n = items.filter(i => i.laundry); await setClean(n); toast(`${n.length} item${n.length === 1 ? '' : 's'} back in the closet.`); };
  $('laundry').onclick = async e => { const m = e.target.closest('[data-clean]'); if (m) await setClean([items.find(i => i.id === m.dataset.clean)]); };

  /* ---------- sample closet ---------- */
  async function loadSample() {
    if (items.some(i => i.sample)) return toast('The sample closet is already loaded.');
    toast('Drawing the sample closet...');
    for (const it of await window.ClosetSample.build()) await putItem(it);
    // two saved outfits made from the sample pieces, so the Outfits tab is not empty either
    if (!outfits().length) localStorage.setItem(outfitsKey, JSON.stringify([
      { ids: ['sample-navy-oxford-shirt', 'sample-beige-chinos', 'sample-brown-boots'], at: Date.now() - 3 * 864e5, sample: true },
      { ids: ['sample-white-tee', 'sample-blue-jeans', 'sample-white-sneakers', 'sample-black-cap'], at: Date.now() - 9 * 864e5, sample: true }]));
    await reload(); toast(`Added ${window.ClosetSample.count} sample pieces. "Clear sample data" in the Closet tab removes them.`, 5000);
  }
  $('btn-clear-sample').onclick = async () => {
    for (const it of items.filter(i => i.sample)) await delItem(it.id);
    localStorage.setItem(outfitsKey, JSON.stringify(outfits().filter(o => !o.sample)));
    await reload(); toast('Sample clothes and outfits removed.');
  };
  document.addEventListener('click', e => { if (e.target.closest('[data-sample]')) loadSample(); });
  const sampleBtn = '<button class="primary" data-sample style="margin-top:.6rem">Load a sample closet</button>';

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
  /** Open-Meteo place search; an exact name match wins over a bigger place with a similar name ("Goa" is not Genoa) */
  // "Name, Country" narrows it down: "Panaji, IN", "Portland, Oregon"
  async function geocode(q) {
    const [name, ...rest] = q.split(','), where = rest.join(',').trim().toLowerCase();
    const d = await (await fetch('https://geocoding-api.open-meteo.com/v1/search?count=10&name=' + encodeURIComponent(name.trim()))).json();
    let rs = (d && d.results) || [];
    if (where) rs = rs.filter(r => [r.country_code, r.country, r.admin1].some(v => v && String(v).toLowerCase() === where));
    const key = name.trim().toLowerCase();
    return rs.find(r => String(r.name).toLowerCase() === key) || rs[0] || null;
  }
  const placeName = r => [r.name, r.admin1 && r.admin1 !== r.name ? r.admin1 : '', r.country_code].filter(Boolean).join(', ');
  $('btn-city').onclick = async () => {
    const q = $('city').value.trim(); if (!q) return toast('Type a city first.');
    try {
      const r = await geocode(q); if (!r) return toast(`"${q}" was not found. Check the spelling.`);
      Object.assign(prefs, { lat: r.latitude, lon: r.longitude, place: placeName(r) }); savePrefs(); loadWeather();
    } catch { toast('Could not reach the weather service'); }
  };
  $('city').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('btn-city').click(); } });
  if (prefs.place && prefs.place !== 'Your location') $('city').value = prefs.place.split(',')[0];
  $('btn-geo').onclick = () => !navigator.geolocation ? toast('This browser cannot share your location. Type a city.') : navigator.geolocation.getCurrentPosition(p => { Object.assign(prefs, { lat: +p.coords.latitude.toFixed(3), lon: +p.coords.longitude.toFixed(3), place: 'Your location' }); savePrefs(); loadWeather(); }, () => toast('Location blocked'));

  function suggest() {
    const temp = weather ? (weather.max * 0.6 + weather.min * 0.4) : 26;
    const target = temp >= 28 ? 1.5 : temp >= 22 ? 2.5 : temp >= 15 ? 3 : temp >= 8 ? 4 : 5;
    const occ = $('occasion').value;
    const rnd = (() => { let s = 99 + shuffleSeed * 7919; return () => (s = (s * 16807) % 2147483647) / 2147483647; })();
    const score = it => 1 - Math.abs(it.warmth - target) / 4 + (daysSince(lastWorn(it)) <= 3 ? -0.6 : 0.2) + (occ && it.occasion === occ ? 0.4 : occ ? -0.3 : 0) + rnd() * 0.5;
    const top = (cat, n = 4) => items.filter(i => i.category === cat && !i.laundry).map(i => [i, score(i)]).sort((a, b) => b[1] - a[1]).slice(0, n).map(x => x[0]);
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
    reasons.push(`Picked for about ${Math.round(temp)}°C (${target <= 1.5 ? 'very light clothes' : target <= 2.5 ? 'light clothes' : target <= 3.5 ? 'a light layer' : target <= 4.5 ? 'warm layers' : 'very warm layers'})${occ ? ' and ' + occ : ''}, favouring things you have not worn in the last 3 days.`);
    todayPick = pick;
    const slots = Object.entries(pick).filter(([, v]) => v);
    $('suggest').innerHTML = slots.length ? slots.map(([s, it]) => `<div class="slot fade-in"><img src="${img(it)}" alt=""><b>${esc(it.name)}</b><small>${agoText(it)}</small></div>`).join('') : `<div class="empty" style="width:100%"><span class="big">&#128087;</span>${items.some(i => i.laundry) && !items.some(i => !i.laundry && ['Tops', 'Dresses'].includes(i.category)) ? 'Everything to wear on top is in the laundry. Mark some clean below.' : 'Add a few tops, bottoms and shoes to get daily picks.'}${items.length ? '' : '<br>' + sampleBtn}</div>`;
    $('reasons').innerHTML = slots.length ? reasons.map(r => `<li>${esc(r)}</li>`).join('') : '';
    const dirty = items.filter(i => i.laundry);
    $('laundry-box').classList.toggle('hidden', !dirty.length);
    $('laundry-n').textContent = dirty.length + ' item' + (dirty.length === 1 ? '' : 's') + ' · tap one when it is clean';
    $('laundry').innerHTML = dirty.map(i => `<div class="mini" data-clean="${i.id}" tabindex="0" role="button" aria-label="${esc(i.name)}: mark clean" title="${esc(i.name)}: mark clean"><img src="${img(i)}" alt=""></div>`).join('');
  }
  $('btn-shuffle').onclick = () => { shuffleSeed++; suggest(); };
  $('occasion').onchange = suggest;
  $('btn-wear-today').onclick = () => { const ids = Object.values(todayPick).filter(Boolean).map(i => i.id); if (ids.length) logWear(ids); else toast('No outfit to log yet. Add some clothes first.'); };

  /* ---------- closet ---------- */
  $('f-cat').innerHTML = '<option value="">All categories</option>' + CATS.map(c => `<option>${c}</option>`).join('');
  ['f-cat', 'f-season', 'f-sort', 'f-never', 'f-clean'].forEach(id => { $(id).onchange = renderCloset; });
  $('f-q').oninput = renderCloset;
  const cpw = W.cpw;
  // search words must all appear in the name, brand, category, colour name, season or occasion
  const hay = it => [it.name, it.brand, it.category, it.season, it.occasion, ...(it.colors || []).map(c => V.colorName(c))].join(' ').toLowerCase();
  function renderCloset() {
    const words = $('f-q').value.trim().toLowerCase().split(/\s+/).filter(Boolean);
    let list = items.filter(i => (!words.length || words.every(w => hay(i).includes(w))) && (!$('f-cat').value || i.category === $('f-cat').value) && (!$('f-season').value || i.season === $('f-season').value || i.season === 'all-year') && (!$('f-never').checked || !i.wears.length) && (!$('f-clean').checked || !i.laundry));
    const s = $('f-sort').value;
    if (s === 'worn') list.sort((a, b) => b.wears.length - a.wears.length);
    if (s === 'cpw') list.sort((a, b) => (cpw(a) ?? 1e9) - (cpw(b) ?? 1e9));
    if (s === 'never') list.sort((a, b) => a.wears.length - b.wears.length);
    if (s === 'color') list.sort((a, b) => V.hsl(a.colors[0] || '#888888')[0] - V.hsl(b.colors[0] || '#888888')[0]);
    $('count').textContent = `${list.length} of ${items.length} items`;
    $('btn-clear-sample').classList.toggle('hidden', !items.some(i => i.sample));
    $('closet').innerHTML = list.map(it => `<div class="card tile${it.laundry ? ' dirty' : ''}" data-id="${it.id}" tabindex="0" role="button" aria-label="Edit ${esc(it.name)}"><img src="${img(it)}" alt="">${it.laundry ? '<span class="wash" title="In the laundry">&#129530;</span>' : ''}
      <div class="nm">${esc(it.name)}</div><div class="dots">${it.colors.map(c => `<span style="background:${c}"></span>`).join('')}</div>
      <div class="meta"><span>${it.wears.length ? 'worn ' + it.wears.length + 'x' : '<span class="badge">never worn</span>'}</span><span>${cpw(it) != null ? cpw(it).toFixed(0) + '/wear' : ''}</span></div>
      <div class="row" style="margin-top:.4rem"><button data-wear="${it.id}" style="flex:1">Wore it today</button>${it.laundry ? `<button data-cleanone="${it.id}" title="Out of the laundry" aria-label="Mark ${esc(it.name)} clean">Clean</button>` : ''}</div></div>`).join('') ||
      (items.length ? `<div class="empty">Nothing matches these filters. <button class="ghost" id="btn-reset-filters">Show everything</button></div>`
        : `<div class="empty"><span class="big">&#128090;</span>No items yet. Tap "+ Add item" and snap a photo, or try the app with sample clothes.<br>${sampleBtn}</div>`);
  }
  document.addEventListener('click', e => {
    if (!e.target.closest('#btn-reset-filters')) return;
    $('f-q').value = ''; $('f-cat').value = ''; $('f-season').value = ''; $('f-never').checked = false; $('f-clean').checked = false; renderCloset();
  });
  // keyboard: Enter or Space on a focusable tile, thumbnail or saved outfit acts like a tap
  document.addEventListener('keydown', e => {
    if (e.key !== 'Enter' && e.key !== ' ') return;
    const t = e.target.closest && e.target.closest('.tile[tabindex], [data-bid][tabindex], [data-open][tabindex], [data-clean][tabindex], [data-ok][tabindex]');
    if (!t || t !== e.target) return;
    e.preventDefault(); t.click();
  });
  $('closet').onclick = async e => { const w = e.target.dataset.wear; if (w) return logWear([w]);
    const c = e.target.dataset.cleanone; if (c) { const it = items.find(i => i.id === c); if (it) { await setClean([it]); toast(it.name + ' is back in the closet.'); } return; } const t = e.target.closest('.tile'); if (t) openEditor(items.find(i => i.id === t.dataset.id)); };

  /* ---------- outfit builder ---------- */
  let bCat = 'Tops', building = {};
  function renderBuilder() {
    $('b-cats').innerHTML = CATS.map(c => `<button class="${c === bCat ? 'on' : ''}" data-bcat="${c}">${c}</button>`).join('');
    const sel = new Set(Object.values(building).filter(Boolean).map(i => i.id));
    $('b-items').innerHTML = items.filter(i => i.category === bCat).map(i => `<div class="mini ${sel.has(i.id) ? 'on' : ''}" data-bid="${i.id}" tabindex="0" role="button" aria-pressed="${sel.has(i.id)}" aria-label="${esc(i.name)}"><img src="${img(i)}" alt="" title="${esc(i.name)}"></div>`).join('') || '<small class="muted">Nothing in this category yet.</small>';
    drawAvatar($('avatar'), building);
    $('saved-outfits').innerHTML = outfits().map((o, k) => {
      const have = o.ids.map(id => items.find(i => i.id === id)).filter(Boolean);
      if (!have.length) return ''; // every piece was deleted
      return `<div class="outfit" data-ok="${k}" tabindex="0" role="button" aria-label="Put on saved outfit: ${esc(have.map(i => i.name).join(', '))}" title="${esc(have.map(i => i.name).join(', '))}">${have.map(i => `<img src="${img(i)}" alt="">`).join('')}<button data-odel="${k}" class="ghost" aria-label="Delete this saved outfit" title="Delete this saved outfit">&times;</button></div>`;
    }).join('') || '<small class="muted">Saved outfits show here. Put some clothes on the figure and press Save outfit.</small>';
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
  $('btn-save-outfit').onclick = () => { const ids = Object.values(building).filter(Boolean).map(i => i.id); if (!ids.length) return toast('Tap a few items to put them on first.'); const o = outfits(); o.unshift({ ids, at: Date.now() }); localStorage.setItem(outfitsKey, JSON.stringify(o.slice(0, 60))); renderBuilder(); toast('Outfit saved'); };
  $('btn-wear-outfit').onclick = () => { const ids = Object.values(building).filter(Boolean).map(i => i.id); if (ids.length) logWear(ids); else toast('Tap a few items to put them on first.'); };
  $('saved-outfits').onclick = e => {
    if (e.target.dataset.odel != null) {
      const o = outfits(), k = +e.target.dataset.odel, [gone] = o.splice(k, 1); localStorage.setItem(outfitsKey, JSON.stringify(o)); renderBuilder();
      return toast('Outfit deleted', { action: 'Undo', onAction: () => { const now = outfits(); now.splice(k, 0, gone); localStorage.setItem(outfitsKey, JSON.stringify(now)); renderBuilder(); } });
    }
    const el = e.target.closest('[data-ok]'); if (!el) return;
    building = {}; outfits()[+el.dataset.ok].ids.forEach(id => { const it = items.find(i => i.id === id); if (it) building[SLOT[it.category]] = it; }); renderBuilder();
  };

  /* ---------- shopping check ---------- */
  let shopCut = null;
  $('shop-file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    let bmp;
    try { bmp = await createImageBitmap(f); }
    catch { $('shop-result').innerHTML = `<p class="small">This browser cannot open "${esc(f.name)}". Try a JPEG, PNG or a screenshot of the product.</p>`; return; }
    $('shop-result').innerHTML = '<p class="muted small" id="shop-status">Cutting out the product...</p>';
    // product photos are often on busy backgrounds too, so use the same mode as the closet
    shopCut = await cutWith(bmp, $('i-cutmode').value, 30, s => { const el = $('shop-status'); if (el && s) el.textContent = s; });
    shopCheck();
  };
  // changing the category or price re-scores the same photo
  $('shop-cat').onchange = () => shopCut && shopCheck();
  $('shop-price').oninput = () => shopCut && shopCheck();
  function shopCheck() {
    const c = shopCut;
    const cat = $('shop-cat').value, main = c.colors[0] || '#888888', slot = SLOT[cat];
    const similar = items.filter(i => i.category === cat && i.colors[0] && V.colorName(i.colors[0]) === V.colorName(main));
    const partners = { top: ['Bottoms', 'Shoes'], bottom: ['Tops', 'Shoes'], dress: ['Shoes', 'Outerwear'], outer: ['Tops', 'Dresses'], shoes: ['Tops', 'Bottoms', 'Dresses'], acc: ['Tops', 'Dresses'] }[slot];
    const pool = items.filter(i => partners.includes(i.category));
    const goes = pool.filter(i => V.harmony(main, i.colors[0] || '#888888') >= 0.8);
    const sc = pool.length ? Math.round(goes.length / pool.length * 100 - similar.length * 12) : 50;
    const price = +$('shop-price').value || 0;
    const verdict = !pool.length ? `Add some ${partners.join(' and ').toLowerCase()} to your closet first, so there is something to pair it with.` : similar.length >= 2 ? 'You already own a few like this. Skip, or replace one.' : sc >= 60 ? 'Works with a lot of what you own. Good buy.' : sc >= 35 ? 'Works with some of your closet.' : 'Hard to style with what you own.';
    $('shop-result').innerHTML = `<div class="row"><div class="score" title="How well it goes with what you own, out of 100">${pool.length ? Math.max(0, Math.min(100, sc)) : '&ndash;'}</div><div><b>${verdict}</b><div class="muted small">${V.colorName(main)} ${ONE[cat]}.${pool.length ? ` Goes with ${goes.length} of your ${pool.length} ${partners.join('/').toLowerCase()}.` : ''}</div></div></div>
      ${similar.length ? `<p class="small">Similar items you own: ${similar.map(i => esc(i.name)).join(', ')}.</p>` : ''}
      ${price && goes.length ? `<p class="small muted">If you wear it with each matching piece twice, that is about ${(price / Math.max(1, goes.length * 2)).toFixed(0)} per wear.</p>` : ''}`;
    if (!c.url) c.url = URL.createObjectURL(c.blob);
    const look = { [slot]: { url: c.url } };
    goes.slice().sort(() => Math.random() - 0.5).forEach(i => { const s = SLOT[i.category]; if (!look[s] && !(s === 'dress' && (look.top || look.bottom)) && !((s === 'top' || s === 'bottom') && look.dress)) look[s] = i; });
    drawAvatar($('shop-avatar'), look);
  }

  /* ---------- trip packing ---------- */
  const addDays = W.addDays;
  let tripLoc = null, lastTrip = null;
  $('t-start').value = addDays(today(), 1);
  /** looks up the destination typed in the box; true when it was found */
  async function findTrip() {
    const q = $('t-city').value.trim(); if (!q) { tripLoc = null; return false; }
    try {
      const r = await geocode(q); if (!r) { tripLoc = null; toast(`"${q}" was not found. Check the spelling.`); return false; }
      tripLoc = { q, lat: r.latitude, lon: r.longitude, place: placeName(r) };
      $('t-place').textContent = 'Forecast for ' + tripLoc.place + '.';
      return true;
    } catch { tripLoc = null; toast('Could not reach the weather service'); return false; }
  }
  $('t-find').onclick = findTrip;
  $('t-city').addEventListener('input', () => { if (tripLoc && tripLoc.q !== $('t-city').value.trim()) { tripLoc = null; $('t-place').textContent = 'Press Find, or just plan: the place is looked up then.'; } });
  $('t-city').addEventListener('keydown', e => { if (e.key === 'Enter') $('t-find').click(); });
  async function forecastDays(loc, start, n) {
    const u = `https://api.open-meteo.com/v1/forecast?latitude=${loc.lat}&longitude=${loc.lon}&daily=temperature_2m_max,temperature_2m_min,precipitation_probability_max&timezone=auto&start_date=${start}&end_date=${addDays(start, n - 1)}`;
    const d = await (await fetch(u)).json();
    if (d.error || !d.daily) throw new Error(d.reason || 'no forecast');
    return d.daily.time.map((t, i) => ({ date: t, max: d.daily.temperature_2m_max[i], min: d.daily.temperature_2m_min[i], rain: d.daily.precipitation_probability_max[i] || 0, src: 'forecast' }));
  }
  $('t-plan').onclick = async () => {
    if (!items.length) return toast('Add clothes first, or load the sample closet.');
    const n = Math.max(1, Math.min(14, Math.round(+$('t-days').value) || 4)), start = $('t-start').value || addDays(today(), 1);
    if (String(n) !== $('t-days').value) { $('t-days').value = n; toast(`Planning ${n} day${n > 1 ? 's' : ''} (1 to 14).`); }
    // a destination typed but not looked up yet: look it up now
    if ($('t-city').value.trim() && !tripLoc && !(await findTrip())) return;
    const loc = tripLoc || (prefs.lat != null ? { lat: prefs.lat, lon: prefs.lon, place: prefs.place } : null);
    let days = null, note = '';
    if (loc) {
      $('t-list').innerHTML = '<div class="skeleton" style="height:120px"></div>';
      try { days = await forecastDays(loc, start, n); note = `Forecast for ${loc.place}.`; }
      catch (e) { note = `No forecast for those dates (${e.message.slice(0, 60)}), so ${$('t-temp').value}°C is assumed.`; }
    }
    if (!days) { const T = +$('t-temp').value || 24; days = Array.from({ length: n }, (_, i) => ({ date: addDays(start, i), max: T + 3, min: T - 3, rain: 0, src: 'assumed' })); note = note || `No destination, so ${T}°C is assumed.`; }
    lastTrip = window.ClosetPack.planTrip(items, days, $('t-occ').value, V.harmony);
    renderTrip(lastTrip, note);
  };
  function renderTrip(t, note) {
    const pieces = t.pack.length;
    $('t-count').textContent = `${pieces} piece${pieces === 1 ? '' : 's'} for ${t.days.length} day${t.days.length === 1 ? '' : 's'}`;
    const groups = {}; t.pack.forEach(p => { (groups[p.item.category] = groups[p.item.category] || []).push(p); });
    $('t-list').innerHTML = `<p class="muted small">${esc(note)}${t.rainy ? ` Rain likely on ${t.rainy} day${t.rainy > 1 ? 's' : ''}: pack an umbrella.` : ''}${t.missing.length ? ` <b>Nothing in your closet for: ${t.missing.join(', ')}.</b>` : ''}</p>` +
      Object.entries(groups).map(([cat, list]) => `<h4>${cat}</h4>` + list.map(p => `<label class="pack"><input type="checkbox"><img src="${img(p.item)}" alt=""><span>${esc(p.item.name)}</span><small class="muted">${p.days} day${p.days > 1 ? 's' : ''}</small>${p.item.laundry ? '<small class="badge">wash first</small>' : ''}</label>`).join('')).join('') +
      (t.rainy ? '<h4>Extras</h4><label class="pack"><input type="checkbox"><span class="emo">&#9748;</span><span>Umbrella</span></label>' : '');
    const icon = d => (d.rain || 0) > 50 ? '&#127783;' : d.temp >= 28 ? '&#9728;' : d.temp < 12 ? '&#10052;' : '&#9925;';
    $('t-days-out').innerHTML = t.days.map(d => `<div class="day"><div class="dh"><b>${new Date(d.date + 'T12:00:00').toLocaleDateString([], { weekday: 'short', day: 'numeric', month: 'short' })}</b><span>${icon(d)} ${Math.round(d.min)}-${Math.round(d.max)}°C${d.rain ? ' · ' + d.rain + '% rain' : ''}${d.src === 'assumed' ? ' · assumed' : ''}</span></div>
      <div class="look">${Object.values(d.outfit).map(it => `<img src="${img(it)}" title="${esc(it.name)}" alt="${esc(it.name)}">`).join('') || '<small class="muted">Nothing suitable</small>'}</div></div>`).join('');
  }
  $('t-copy').onclick = async () => {
    if (!lastTrip) return toast('Plan a trip first.');
    const txt = 'Packing list (Closetly)\n' + lastTrip.pack.map(p => `[ ] ${p.item.name} (${p.days} day${p.days > 1 ? 's' : ''})`).join('\n') + (lastTrip.rainy ? '\n[ ] Umbrella' : '');
    try { await navigator.clipboard.writeText(txt); toast('Packing list copied'); } catch { download('packing-list.txt', txt, 'text/plain'); }
  };

  /* ---------- insights ---------- */
  function renderCalendar() {
    // 5 weeks ending this week, Monday first; each day shows what was worn
    const end = new Date(); end.setHours(12, 0, 0, 0);
    const start = new Date(end); start.setDate(start.getDate() - 28 - ((end.getDay() + 6) % 7)); // Monday, 4 weeks before this week's Monday
    const worn = {}; items.forEach(i => i.wears.forEach(d => { (worn[d] = worn[d] || []).push(i); }));
    let html = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="cal-h">${d}</div>`).join('');
    for (const d = new Date(start); d <= end || (d.getDay() + 6) % 7 !== 0; d.setDate(d.getDate() + 1)) {
      const iso = W.dayKey(d), list = worn[iso] || [], future = d > end;
      html += `<div class="cal-d${future ? ' future' : ''}${iso === today() ? ' now' : ''}" title="${iso}${list.length ? ': ' + esc(list.map(i => i.name).join(', ')) : ''}"><span>${d.getDate()}</span>${list.slice(0, 3).map(i => `<img src="${img(i)}" alt="">`).join('')}${list.length > 3 ? `<em>+${list.length - 3}</em>` : ''}</div>`;
      if (d - start > 50 * 864e5) break;
    }
    $('calendar').innerHTML = html;
  }
  function renderStats() {
    renderCalendar();
    const value = items.reduce((a, i) => a + (i.price || 0), 0);
    const withCpw = items.filter(i => cpw(i) != null);
    const recent = items.filter(i => daysSince(lastWorn(i)) <= 30).length;
    $('kpis').innerHTML = [['Items', items.length], ['Closet value', value.toLocaleString()], ['Avg cost per wear', withCpw.length ? (withCpw.reduce((a, i) => a + cpw(i), 0) / withCpw.length).toFixed(0) : '-'], ['Worn in last 30 days', items.length ? Math.round(recent / items.length * 100) + '%' : '-'], ['Never worn', items.filter(i => !i.wears.length).length]]
      .map(([l, v]) => `<div class="card kpi"><div class="muted">${l}</div><b>${v}</b></div>`).join('');
    const cols = items.flatMap(i => i.colors.slice(0, 1)).sort((a, b) => V.hsl(a)[0] - V.hsl(b)[0]);
    $('palette').innerHTML = cols.map(c => `<div style="background:${c}" title="${V.colorName(c)}"></div>`).join('') || '<small class="muted">Add items to see your palette.</small>';
    const mini = list => list.map(i => `<div class="mini" data-open="${i.id}" tabindex="0" role="button" aria-label="Edit ${esc(i.name)}"><img src="${img(i)}" title="${esc(i.name)}" alt=""></div>`).join('') || '<small class="muted">None</small>';
    $('never').innerHTML = mini(items.filter(i => !i.wears.length && Date.now() - i.added > 14 * 864e5).concat(items.filter(i => !i.wears.length && Date.now() - i.added <= 14 * 864e5)));
    $('most').innerHTML = mini(items.filter(i => i.wears.length).sort((a, b) => b.wears.length - a.wears.length).slice(0, 12));
  }
  document.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if (o) openEditor(items.find(i => i.id === o.dataset.open)); });
  function nudges() {
    const old = items.filter(i => !i.wears.length && Date.now() - i.added > 21 * 864e5);
    const stale = items.filter(i => i.wears.length && daysSince(lastWorn(i)) > 90);
    $('nudges').innerHTML = [old.length ? `${old.length} item${old.length > 1 ? 's' : ''} never worn after 3 weeks: ${old.slice(0, 3).map(i => esc(i.name)).join(', ')}. Wear one this week, or donate it.` : '',
      stale.length ? `${stale.length} not worn in 90+ days.` : '', !items.length ? 'Start by adding 5 to 10 everyday pieces.' : ''].filter(Boolean).map(s => `<p>${s}</p>`).join('') || '<p class="muted">All good.</p>';
  }

  /* ---------- export / import ---------- */
  const toDataUrl = b => new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(b); });
  $('btn-export').onclick = async () => { const out = []; for (const it of items) out.push(Object.assign({}, it, { image: await toDataUrl(it.image) })); download('closetly-' + today() + '.json', JSON.stringify({ items: out, outfits: outfits() }), 'application/json'); };
  $('file-import').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      let data; try { data = JSON.parse(await f.text()); } catch { throw new Error('this file is not a Closetly backup (it is not JSON)'); }
      if (!data || !Array.isArray(data.items)) throw new Error('this is not a Closetly backup (no items list)');
      let ok = 0, skipped = 0;
      for (const raw of data.items) {
        const it = W.normalizeImport(raw);
        if (!it) { skipped++; continue; }
        try { it.image = await (await fetch(it.image)).blob(); await putItem(it); ok++; } catch { skipped++; }
      }
      // saved outfits from the backup are added to the ones already here, not swapped in
      if (Array.isArray(data.outfits)) {
        const have = outfits(), sig = o => o.ids.slice().sort().join();
        const seen = new Set(have.map(sig));
        const add = data.outfits.filter(o => o && Array.isArray(o.ids) && o.ids.length && !seen.has(sig(o))).map(o => ({ ids: o.ids.map(String), at: +o.at || Date.now(), sample: !!o.sample }));
        localStorage.setItem(outfitsKey, JSON.stringify(have.concat(add).slice(0, 60)));
      }
      await reload(); toast(`Imported ${ok} item${ok === 1 ? '' : 's'}${skipped ? `, skipped ${skipped} that had no photo or id` : ''}.`, 5000);
    } catch (err) { toast('Import failed: ' + err.message, 6000); }
    finally { e.target.value = ''; }
  };

  /* ---------- tabs ---------- */
  let tab = 'today';
  function render() { ({ today: () => { suggest(); nudges(); }, closet: renderCloset, outfits: renderBuilder, trip: () => {}, shop: () => {}, stats: renderStats })[tab](); }
  $('tabs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return; tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('section[data-view]').forEach(s => s.classList.toggle('hidden', s.dataset.view !== tab));
    render();
  };

  (async () => {
    db = await open(); await reload(); drawAvatar($('shop-avatar'), {}); loadWeather();
    // first run (and ?demo=1): the sample closet loads by itself; the flag stops it coming back once cleared
    const SEEDED = 'closetly.sampleSeeded', first = !localStorage.getItem(SEEDED);
    if (first) localStorage.setItem(SEEDED, '1');
    if ((first || new URLSearchParams(location.search).has('demo')) && !items.length) await loadSample();
    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
  })();
})();
