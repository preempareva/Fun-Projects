/* Tripper preview: OpenStreetMap + a configurable routing engine (OSRM, Valhalla, GraphHopper) on the
 * "phone", mirrored to a round navigation pod. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  window.FP.help({ key: 'tripper', title: 'How Tripper works', steps: [
    'Type where you want to go in "Where to?" (or long-press the map) and press Route.',
    'Press "Start ride". With "Practice ride" ticked it pretends to ride the route, so you can try it at your desk.',
    'The round screen on the right is the handlebar pod: it shows the next turn and your speed while you ride.'],
    note: 'Untick "Practice ride" on a phone outdoors to use real GPS. Ride logs keeps every ride.' });
  // The map library comes from a CDN: with no connection, say so plainly instead of failing silently.
  if (!window.L) {
    document.querySelector('.map-wrap').insertAdjacentHTML('beforeend', '<div class="map-error" role="alert">The map could not load: Tripper needs an internet connection for maps and routes. Reload the page when you are back online.</div>');
    ['btn-route', 'btn-ride', 'btn-logs'].forEach(id => { $(id).disabled = true; });
    $('r-summary').textContent = 'Offline: no map.';
    return;
  }
  const G = window.Geo, R = window.Routing;
  const LOGS = 'tripper.logs', CFG = 'tripper.routing';
  const OSM = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const ENGINE_CREDIT = { osrm: '<a href="https://project-osrm.org">OSRM</a>', valhalla: '<a href="https://github.com/valhalla/valhalla">Valhalla</a>', graphhopper: '<a href="https://www.graphhopper.com">GraphHopper</a>' };
  let cfg = Object.assign({}, R.DEFAULTS, JSON.parse(localStorage.getItem(CFG) || '{}'));
  const attr = () => `&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors · Search: Nominatim · Routes: ${ENGINE_CREDIT[cfg.engine] || 'OSRM'}`;
  const geocoder = R.makeGeocoder({ storage: localStorage });

  const map = L.map('map', { zoomControl: false }).setView([18.5204, 73.8567], 13);
  L.tileLayer(OSM, { maxZoom: 19, attribution: attr() }).addTo(map);
  const podmap = L.map('podmap', { zoomControl: false, attributionControl: false, dragging: false, scrollWheelZoom: false, doubleClickZoom: false, boxZoom: false, keyboard: false, touchZoom: false }).setView([18.5204, 73.8567], 16);
  L.tileLayer(OSM, { maxZoom: 19 }).addTo(podmap);
  const meIcon = L.divIcon({ className: '', html: '<div class="me-dot"></div>', iconSize: [16, 16], iconAnchor: [8, 8] });
  const me = L.marker([18.5204, 73.8567], { icon: meIcon }).addTo(map);
  const podMe = L.marker([18.5204, 73.8567], { icon: meIcon }).addTo(podmap);
  let routeLayer = null, podRoute = null, route = null, gpsFix = null, destMarker = null;
  podmap.getContainer().classList.add('night');

  /* ---------- location + search ---------- */
  $('btn-gps').onclick = () => {
    if (!navigator.geolocation) return toast('This browser has no GPS access.');
    navigator.geolocation.getCurrentPosition(p => {
      gpsFix = [p.coords.latitude, p.coords.longitude]; locateTried = true; $('from').value = 'My location'; map.setView(gpsFix, 15); me.setLatLng(gpsFix);
    }, e => toast('GPS unavailable: ' + e.message), { enableHighAccuracy: true, timeout: 10000 });
  };
  $('btn-swap').onclick = () => { const f = $('from').value; $('from').value = $('to').value; $('to').value = f === 'My location' ? '' : f; };

  // Recent destinations feed a <datalist>: suggestions without calling Nominatim per keystroke.
  const RECENT = 'tripper.recent';
  const recent = () => JSON.parse(localStorage.getItem(RECENT) || '[]');
  function remember(q) {
    if (!q || q === 'My location' || /^Dropped pin/.test(q)) return;
    localStorage.setItem(RECENT, JSON.stringify([q, ...recent().filter(x => x.toLowerCase() !== q.toLowerCase())].slice(0, 12)));
    fillRecent();
  }
  function fillRecent() { $('places').innerHTML = recent().map(r => `<option value="${esc(r)}">`).join(''); }
  fillRecent();

  // Night map (main map); the pod is always night.
  const NIGHT = 'tripper.night';
  function setNight(on) { map.getContainer().classList.toggle('night', on); $('btn-night').classList.toggle('on', on); localStorage.setItem(NIGHT, on ? '1' : ''); }
  $('btn-night').onclick = () => setNight(!map.getContainer().classList.contains('night'));
  setNight(!!localStorage.getItem(NIGHT));
  $('btn-fit').onclick = () => { if (routeLayer) map.fitBounds(routeLayer.getBounds(), { padding: [20, 20] }); };

  // Long-press / right-click on the map routes to that point.
  map.on('contextmenu', e => {
    if (ride) return toast('End the ride before picking a new destination.');
    const to = [e.latlng.lat, e.latlng.lng];
    $('to').value = `Dropped pin ${to[0].toFixed(5)}, ${to[1].toFixed(5)}`;
    const fq = $('from').value.trim();
    const go = async () => {
      const from = (!fq || fq === 'My location') ? (gpsFix || [me.getLatLng().lat, me.getLatLng().lng]) : (await place(fq)).slice(0, 2);
      await routeBetween(from, to, 'Dropped pin');
    };
    $('r-summary').textContent = 'Routing...';
    go().catch(err => { $('r-summary').textContent = err.message; });
  });
  setTimeout(() => { $('map-hint').style.opacity = 0; }, 7000);

  // Nominatim: the geocoder spaces requests 1 s apart and caches answers, so repeat searches cost nothing.
  function geocode(q) { const c = map.getCenter(); return geocoder.search(q, [c.lat, c.lng], navigator.language); }
  // typed coordinates (or a dropped pin left in a box after Swap) are used as they are, never searched
  async function place(q) { const ll = G.parseLatLon(q); return ll ? [ll[0], ll[1], 'Dropped pin'] : geocode(q); }
  // one GPS fix for an empty "From", given up after a few seconds (no answer, refused, or no GPS)
  function locate(ms = 6000) {
    return new Promise(res => {
      if (!navigator.geolocation) return res(null);
      let over = false; const t = setTimeout(() => { over = true; res(null); }, ms);
      navigator.geolocation.getCurrentPosition(p => { if (over) return; clearTimeout(t); res([p.coords.latitude, p.coords.longitude]); },
        () => { if (over) return; clearTimeout(t); res(null); }, { enableHighAccuracy: true, timeout: ms, maximumAge: 60000 });
    });
  }

  /* ---------- routing ---------- */
  function showEngine() {
    $('r-engine').textContent = R.describeEngine(cfg);
    $('r-engine').classList.toggle('demo', cfg.engine === 'osrm' && cfg.osrmUrl.replace(/\/$/, '') === R.PUBLIC.osrm);
    const a = attr();
    if (a !== shownAttr) { map.attributionControl.removeAttribution(shownAttr); map.attributionControl.addAttribution(a); shownAttr = a; }
  }
  let shownAttr = attr();
  let planning = false, planTimer = 0;
  // Inside Claude (or with no internet) map tiles, place search and routing servers are all out of
  // reach. Then a made-up demo route around the map centre stands in, so the ride and pod still run.
  const isNetErr = e => e instanceof TypeError || /fetch|network|load failed/i.test(String(e && e.message));
  function demoRoute(from) {
    const [lat0, lon0] = from, mLat = 1 / 111320, mLon = 1 / (111320 * Math.cos(lat0 * Math.PI / 180));
    const legs = [[600, 0, 'depart', '', 'Demo Road'], [0, 500, 'turn', 'left', 'Sample Street'], [400, 0, 'turn', 'right', 'Practice Lane']];
    const line = [[lat0, lon0]], steps = []; let lat = lat0, lon = lon0;
    legs.forEach(([east, north, type, mod, name]) => {
      steps.push({ type, mod, name, loc: [lat, lon], dist: east + north });
      const n = Math.max(1, Math.round((east + north) / 20));
      for (let i = 1; i <= n; i++) line.push([lat + north * mLat * i / n, lon + east * mLon * i / n]);
      lat += north * mLat; lon += east * mLon;
    });
    steps.push({ type: 'arrive', mod: '', name: '', loc: [lat, lon], dist: 0 });
    return { line, duration: 1500 / 6, distance: 1500, steps, demo: true };
  }
  let demoNoted = false, locateTried = false;
  async function plan() {
    if (ride) return toast('End the ride before planning a new route.');
    if (planning) return; // one search at a time: keeps us inside Nominatim's 1 request per second
    const tq = $('to').value.trim();
    if (!tq) { $('r-summary').textContent = 'Type where you want to go in "Where to?" first.'; $('to').focus(); return; }
    planning = true; $('btn-route').disabled = true;
    let from;
    try {
      $('r-summary').textContent = 'Routing...';
      const fq = $('from').value.trim();
      if (!fq || fq === 'My location') {
        if (!gpsFix && !locateTried) { locateTried = true; $('r-summary').textContent = 'Finding your location...'; gpsFix = await locate(); if (gpsFix) me.setLatLng(gpsFix); $('r-summary').textContent = 'Routing...'; }
        if (gpsFix) from = gpsFix;
        else { from = [map.getCenter().lat, map.getCenter().lng]; toast('Your location is not available, so the route starts from the middle of the map. Type a start in "From" to choose.', 6000); }
      } else from = (await place(fq)).slice(0, 2);
      const to = await place(tq);
      await routeBetween(from, to.slice(0, 2), to[2]);
      remember(tq);
    } catch (e) {
      if (isNetErr(e)) await routeBetween(from || [map.getCenter().lat, map.getCenter().lng], null, 'Demo route');
      else $('r-summary').textContent = e.message;
    }
    finally { planning = false; $('btn-route').disabled = false; }
  }
  const planSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(plan, 350); };
  // keep = a reroute during a ride: leave the view and the rider's dot where they are
  async function routeBetween(from, to, label, keep = false) {
    let r;
    try { if (!to) throw new TypeError('offline'); r = await R.route(cfg, from, to, { lang: navigator.language }); }
    catch (e) {
      if (!isNetErr(e) || keep) throw e; // mid-ride, keep the old route rather than swap in a made-up one
      r = demoRoute(from); label = 'Demo route';
      if (!demoNoted) { demoNoted = true; toast(window.claude ? 'Maps and routing servers are blocked inside Claude. This is a demo route so you can try the ride and the pod. Open Tripper on your computer for real routes.' : 'No connection to the routing server. Showing a demo route.', 8000); }
    }
    const line = r.line;
    const cum = G.cumulative(line);
    const steps = r.steps.map(s => Object.assign({}, s, { at: G.project(line, cum, s.loc).d }));
    route = { line, cum, total: cum[cum.length - 1], duration: r.duration, steps, label: label || '' };
    if (routeLayer) map.removeLayer(routeLayer); if (podRoute) podmap.removeLayer(podRoute);
    if (destMarker) map.removeLayer(destMarker);
    routeLayer = L.layerGroup([L.polyline(line, { color: '#000', weight: 9, opacity: 0.35 }), L.polyline(line, { color: '#ff9f1c', weight: 6, opacity: 0.95 })]).addTo(map);
    routeLayer.getBounds = () => L.latLngBounds(line);
    podRoute = L.polyline(line, { color: '#ff9f1c', weight: 8 }).addTo(podmap);
    destMarker = L.circleMarker(line[line.length - 1], { radius: 8, color: '#fff', weight: 3, fillColor: '#ff9f1c', fillOpacity: 1 }).addTo(map);
    if (!keep) { map.fitBounds(routeLayer.getBounds(), { padding: [20, 20] }); me.setLatLng(line[0]); podMe.setLatLng(line[0]); podmap.setView(line[0], 16); }
    $('r-summary').textContent = `${r.demo ? 'Demo route · ' : ''}${G.fmtDist(route.total)} · ${fmtMin(r.duration)}`;
    $('r-arrive').textContent = 'arrive ' + clock(Date.now() + r.duration * 1000);
    $('steps').innerHTML = steps.map((s, i) => `<li data-i="${i}" tabindex="0">${esc(describe(s))} <span>(${G.fmtDist(s.dist)})</span></li>`).join('');
    $('btn-ride').disabled = !!ride; // a reroute mid-ride must not offer a second "Start ride"
    spoken.clear();
    if (ride) { ride.d = 0; ride.off = 0; } // the new route starts where the rider is
    updateNav(0);
  }
  const clock = t => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  // a planned route's arrival is "if you left now": keep it current while the route sits on screen
  setInterval(() => { if (route && !ride) $('r-arrive').textContent = 'arrive ' + clock(Date.now() + route.duration * 1000); }, 30000);
  const fmtMin = s => s >= 3600 ? `${Math.floor(s / 3600)} h ${Math.round(s / 60) % 60} min` : `${Math.max(1, Math.round(s / 60))} min`;
  $('steps').onclick = e => { const li = e.target.closest('li'); if (!li || !route) return; const s = route.steps[+li.dataset.i]; if (s && s.loc) map.flyTo(s.loc, 17, { duration: .6 }); };
  $('steps').onkeydown = e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('steps').onclick(e); } };

  /* ---------- voice prompts ---------- */
  // Speaks each manoeuvre twice: an early warning and "now". Uses the browser's built-in speech (offline on most systems).
  const spoken = new Set();
  function say(text) {
    if (!$('voice').checked || !('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(text); u.lang = navigator.language || 'en'; u.rate = 1.05;
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  const lower = s => s.replace(/^./, c => c.toLowerCase());
  function voiceFor(i, s, ahead, kmh, then) {
    if (s.type === 'depart') return;
    const early = Math.max(200, Math.min(800, kmh * 12)); // about 12 s of warning at current speed
    const key = (k) => i + ':' + k;
    const what = s.type === 'arrive' ? 'you will arrive at your destination' : lower(describe(s));
    const thenTxt = then ? ', then ' + (then.type === 'arrive' ? 'you arrive' : lower(describe(then))) : ''; // two turns close together
    if (ahead <= 40 && !spoken.has(key('now'))) { spoken.add(key('now')); spoken.add(key('early')); say(s.type === 'arrive' ? 'You have arrived.' : describe(s) + ' now' + thenTxt + '.'); }
    else if (ahead <= early && ahead > 120 && !spoken.has(key('early'))) { spoken.add(key('early')); say(`In ${G.spokenDist(ahead)}, ${what}${thenTxt}.`); }
  }
  $('voice').checked = localStorage.getItem('tripper.voice') !== '0';
  // the other ride switches are remembered too, so a rider who turned off Practice ride does not have to do it every visit
  const PREFS = 'tripper.prefs';
  const prefs = (() => { try { return JSON.parse(localStorage.getItem(PREFS) || '{}'); } catch { return {}; } })();
  if (typeof prefs.sim === 'boolean') $('sim').checked = prefs.sim;
  if (typeof prefs.auto === 'boolean') $('auto-screen').checked = prefs.auto;
  if ([...$('simspeed').options].some(o => o.value === prefs.speed)) $('simspeed').value = prefs.speed;
  const savePrefs = () => { try { localStorage.setItem(PREFS, JSON.stringify({ sim: $('sim').checked, auto: $('auto-screen').checked, speed: $('simspeed').value })); } catch { /* storage full */ } };
  ['sim', 'auto-screen', 'simspeed'].forEach(id => $(id).addEventListener('change', savePrefs));
  $('voice').onchange = () => { localStorage.setItem('tripper.voice', $('voice').checked ? '1' : '0'); if (!$('voice').checked && 'speechSynthesis' in window) speechSynthesis.cancel(); };

  /* ---------- keep the screen awake while riding ---------- */
  let wakeLock = null;
  async function keepAwake(on) {
    try {
      if (on && 'wakeLock' in navigator) { wakeLock = await navigator.wakeLock.request('screen'); }
      else if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
    } catch { /* not allowed (no user gesture / unsupported): harmless */ }
  }
  document.addEventListener('visibilitychange', () => { if (ride && document.visibilityState === 'visible') keepAwake(true); });
  $('btn-route').onclick = planSoon;
  ['from', 'to'].forEach(id => $(id).addEventListener('keydown', e => { if (e.key === 'Enter') planSoon(); }));

  /* ---------- routing settings ---------- */
  const F = ['engine', 'osrmUrl', 'valhallaUrl', 'ghUrl', 'ghKey', 'ghProfile', 'vehicle', 'avoidMotorways'];
  function syncCfgForm() {
    const e = $('c-engine').value;
    document.querySelectorAll('#dlg-routing [data-for]').forEach(s => s.classList.toggle('hidden', s.dataset.for !== e));
  }
  const fillCfgForm = c => F.forEach(k => { const el = $('c-' + k); if (el.type === 'checkbox') el.checked = !!c[k]; else el.value = c[k]; });
  $('btn-routing').onclick = () => { fillCfgForm(cfg); syncCfgForm(); $('dlg-routing').showModal(); };
  $('c-engine').onchange = syncCfgForm;
  $('c-cancel').onclick = () => $('dlg-routing').close();
  // Defaults only fills in the form: nothing changes until Save, so Cancel still keeps your settings
  $('c-reset').onclick = () => { fillCfgForm(R.DEFAULTS); syncCfgForm(); };
  $('c-save').onclick = () => {
    F.forEach(k => { const el = $('c-' + k); cfg[k] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
    localStorage.setItem(CFG, JSON.stringify(cfg)); $('dlg-routing').close(); showEngine();
    if (route && !ride) routeBetween(route.line[0], route.line[route.line.length - 1], route.label).catch(e => { $('r-summary').textContent = e.message; });
  };
  showEngine();

  function describe(s) {
    const road = s.name ? ' onto ' + s.name : '';
    if (s.type === 'depart') return 'Head out' + (s.name ? ' on ' + s.name : '');
    if (s.type === 'arrive') return 'Arrive at destination';
    if (s.type === 'roundabout' || s.type === 'rotary') return `At the roundabout, take exit ${s.exit || ''}${road}`;
    if (s.mod === 'straight') return 'Continue straight' + road;
    if (s.mod === 'uturn') return 'Make a U-turn' + road;
    return (s.type === 'fork' ? 'Keep ' : s.type === 'merge' ? 'Merge ' : 'Turn ') + s.mod + road;
  }

  /* ---------- pod arrow ---------- */
  function arrowSvg(s) {
    const st = 'fill="none" stroke="#ff9f1c" stroke-width="9" stroke-linecap="round" stroke-linejoin="round"';
    if (!s) return '';
    if (s.type === 'arrive') return `<path d="M35 85 V20" ${st}/><path d="M35 22 h35 l-8 12 l8 12 h-35" fill="#ff9f1c"/>`;
    if (s.type === 'roundabout' || s.type === 'rotary') return `<circle cx="50" cy="50" r="16" ${st}/><path d="M50 90 V66" ${st}/><path d="M62 38 L82 18" ${st}/><path d="M68 16 h16 v16" ${st}/><text x="50" y="56" text-anchor="middle" fill="#fff" font-size="16" font-weight="700">${s.exit || ''}</text>`;
    const ang = { straight: 0, 'slight right': 35, right: 90, 'sharp right': 135, 'slight left': -35, left: -90, 'sharp left': -135, uturn: 180 }[s.mod] ?? 0;
    if (ang === 180) return `<path d="M65 88 V40 a15 15 0 0 0 -30 0 V60" ${st}/><path d="M24 50 L35 64 L46 50" ${st}/>`;
    const r = ang * Math.PI / 180, ex = 50 + Math.sin(r) * 36, ey = 50 - Math.cos(r) * 36;
    const h1 = r + Math.PI * 0.82, h2 = r - Math.PI * 0.82;
    return `<path d="M50 92 V50 L${ex} ${ey}" ${st}/><path d="M${ex + Math.sin(h1) * 16} ${ey - Math.cos(h1) * 16} L${ex} ${ey} L${ex + Math.sin(h2) * 16} ${ey - Math.cos(h2) * 16}" ${st}/>`;
  }

  /* ---------- ride ---------- */
  let ride = null, rerouting = false;
  function updateNav(d) {
    if (!route) return;
    const nextI = route.steps.findIndex(s => s.at > d + 8 && s.type !== 'depart');
    const next = route.steps[nextI] || route.steps[route.steps.length - 1];
    $('p-arrow').innerHTML = arrowSvg(next);
    $('p-dist').textContent = G.fmtDist(Math.max(0, next.at - d));
    $('p-street').textContent = next.type === 'arrive' ? 'Destination' : next.name || describe(next);
    const then = G.thenStep(route.steps, nextI < 0 ? route.steps.length - 1 : nextI);
    $('p-then').textContent = then ? 'then ' + G.shortTurn(then) : ''; $('p-then').classList.toggle('hidden', !then);
    const left = Math.max(0, route.total - d);
    const avg = ride && ride.moving > 30 ? ride.dist / ride.moving : route.total / Math.max(1, route.duration);
    // arrival as a clock time. A practice ride runs 4x fast on its own clock (ride.moving), so its "now" is the
    // start plus simulated seconds; adding simulated time to the real clock made the ETA slide earlier like a countdown
    const rideNow = ride ? (ride.sim ? ride.start + ride.moving * 1000 : Date.now()) : Date.now();
    const eta = rideNow + left / Math.max(1, avg) * 1000;
    $('p-eta').classList.toggle('off', !!rerouting);
    $('p-eta').textContent = rerouting ? 'Off route · rerouting...' : `${G.fmtDist(left)} left · ETA ${clock(eta)}`;
    if (ride) $('r-arrive').textContent = 'arrive ' + clock(eta);
    $('p-ring').setAttribute('stroke-dasharray', `${(route.total ? Math.min(100, d / route.total * 100) : 0).toFixed(2)} 100`);
    $('p-ring').style.opacity = d > 1 ? 1 : 0;
    document.querySelectorAll('#steps li').forEach(li => { const i = +li.dataset.i; li.classList.toggle('now', i === nextI); li.classList.toggle('done', nextI > 0 && i < nextI); });
    if (ride) voiceFor(nextI < 0 ? route.steps.length - 1 : nextI, next, next.at - d, ride.kmh || 30, then);
  }
  function setPos(p, speedKmh) {
    me.setLatLng(p); podMe.setLatLng(p); podmap.setView(p, podmap.getZoom(), { animate: false });
    $('p-speed').textContent = Math.round(speedKmh);
    if (ride) ride.kmh = speedKmh;
  }
  function startRide() {
    if (!route || ride) return;
    if (!$('sim').checked && !navigator.geolocation) return toast('This browser has no GPS access. Tick "Practice ride" to try the route.');
    ride = { start: Date.now(), dist: 0, moving: 0, max: 0, d: 0, last: performance.now(), track: [], lastTrack: 0, off: 0, sim: $('sim').checked, prev: null };
    $('btn-ride').disabled = true; $('btn-stop').disabled = false;
    spoken.clear(); keepAwake(true);
    if ($('auto-screen').checked) show('nav');
    map.setView(route.line[0], 16);
    if (ride.sim) ride.raf = requestAnimationFrame(simTick);
    else ride.watch = navigator.geolocation.watchPosition(gpsTick, e => {
      // permission refused: nothing will ever arrive, so end the ride; other errors (no fix yet, timeout) can recover
      if (e.code === 1) { toast('Location permission was refused, so the ride stopped. Allow location for this site, or tick "Practice ride".', 7000); finish(false); }
      else toast('GPS: ' + e.message);
    }, { enableHighAccuracy: true, maximumAge: 0 });
  }
  function simTick(now) {
    if (!ride) return;
    const dt = Math.min(0.25, (now - ride.last) / 1000); ride.last = now;
    // vary speed a little and slow down near turns
    const base = +$('simspeed').value;
    const next = route.steps.find(s => s.at > ride.d + 8 && s.type !== 'depart');
    const toTurn = next ? next.at - ride.d : 1e9;
    const kmh = Math.max(8, base * (toTurn < 60 ? 0.45 : toTurn < 150 ? 0.7 : 1) * (0.93 + Math.sin(now / 1700) * 0.07));
    const step = kmh / 3.6 * dt * 4; // 4x time so a preview ride does not take all day
    ride.d = Math.min(route.total, ride.d + step); ride.dist += step; ride.moving += dt * 4; ride.max = Math.max(ride.max, kmh);
    const { p } = G.pointAt(route.line, route.cum, ride.d);
    setPos(p, kmh); record(p); updateNav(ride.d); updateCruise();
    if (route.total - ride.d < 5) return finish(true);
    ride.raf = requestAnimationFrame(simTick);
  }
  function gpsTick(pos) {
    if (!ride) return;
    const p = [pos.coords.latitude, pos.coords.longitude];
    const now = Date.now();
    let kmh = pos.coords.speed != null ? pos.coords.speed * 3.6 : 0;
    if (ride.prev) { const dm = G.haversine(ride.prev.p, p), dt = (now - ride.prev.t) / 1000; if (pos.coords.speed == null && dt > 0) kmh = dm / dt * 3.6; if (dm < 200) ride.dist += dm; if (kmh > 3) ride.moving += dt; }
    ride.prev = { p, t: now }; ride.max = Math.max(ride.max, kmh);
    const pr = G.project(route.line, route.cum, p);
    ride.d = pr.d;
    ride.off = pr.off > 60 ? ride.off + 1 : 0;
    setPos(p, kmh); record(p); updateNav(ride.d); updateCruise();
    if (ride.off >= 3 && !rerouting) {
      // three fixes in a row more than 60 m off the line: ask for a new route from here (one request at a time)
      ride.off = 0; rerouting = true; updateNav(ride.d); toast('Off route. Rerouting...');
      const dest = route.line[route.line.length - 1];
      routeBetween(p, dest, route.label, true)
        .catch(() => toast('Could not reroute (no connection?). Keep the old route or head back to it.', 5000))
        .finally(() => { rerouting = false; if (ride) updateNav(ride.d); });
      return;
    }
    if (route.total - ride.d < 25) finish(true);
  }
  function record(p) { if (Date.now() - ride.lastTrack > 3000) { ride.track.push([+p[0].toFixed(6), +p[1].toFixed(6), Date.now()]); ride.lastTrack = Date.now(); } }
  function updateCruise() {
    if (!ride) return;
    $('p-trip').textContent = (ride.dist / 1000).toFixed(1);
    const s = Math.round(ride.sim ? ride.moving : (Date.now() - ride.start) / 1000);
    $('p-time').textContent = Math.floor(s / 3600) ? `${Math.floor(s / 3600)}:${String(Math.floor(s / 60) % 60).padStart(2, '0')}` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }
  function finish(arrived) {
    if (!ride) return;
    cancelAnimationFrame(ride.raf); if (ride.watch != null) navigator.geolocation.clearWatch(ride.watch);
    const secs = ride.sim ? ride.moving : (Date.now() - ride.start) / 1000;
    if (ride.dist < 30 && !arrived) toast('Ride ended. It was too short to save.');
    else {
      const log = { id: Date.now(), at: ride.start, to: route.label.split(',')[0] || 'Ride', dist: ride.dist, secs, max: ride.max, avg: secs ? ride.dist / secs * 3.6 : 0, track: ride.track, sim: ride.sim };
      const logs = getLogs(); logs.unshift(log); localStorage.setItem(LOGS, JSON.stringify(logs.slice(0, 100)));
      toast((arrived ? 'Arrived. ' : 'Ride ended. ') + `${(ride.dist / 1000).toFixed(1)} km, avg ${log.avg.toFixed(0)} km/h. Saved to ride logs.`, 5000);
    }
    ride = null; rerouting = false; keepAwake(false); $('p-eta').classList.remove('off'); $('btn-ride').disabled = false; $('btn-stop').disabled = true; $('p-speed').textContent = '0';
    if ($('auto-screen').checked) show('cruise');
  }
  $('btn-ride').onclick = startRide;
  $('btn-stop').onclick = () => finish(false);

  /* ---------- logs + GPX ---------- */
  const getLogs = () => JSON.parse(localStorage.getItem(LOGS) || '[]');
  // First run only: a few made-up Pune rides so Ride logs has something to show. Marked sample, cleared in one tap,
  // and the flag stops them coming back after you delete them.
  const SEEDED = 'tripper.sampleSeeded';
  if (!localStorage.getItem(SEEDED)) {
    localStorage.setItem(SEEDED, '1');
    if (!getLogs().length) {
      const day = 864e5, now = Date.now();
      const mk = (daysAgo, hour, to, a, b, avgKmh, maxKmh) => {
        const n = 24, at = now - daysAgo * day - (now % day) + hour * 36e5, track = [];
        for (let i = 0; i <= n; i++) { const f = i / n, w = Math.sin(f * Math.PI * 3) * 0.0012; track.push([+(a[0] + (b[0] - a[0]) * f + w).toFixed(6), +(a[1] + (b[1] - a[1]) * f - w).toFixed(6), 0]); }
        let dist = 0; for (let i = 1; i < track.length; i++) dist += G.haversine(track[i - 1], track[i]);
        const secs = dist / (avgKmh / 3.6); track.forEach((t, i) => { t[2] = Math.round(at + secs * 1000 * i / n); });
        return { id: at, at, to, dist, secs, max: maxKmh, avg: avgKmh, track, sim: false, sample: true };
      };
      const logs = [mk(1, 8, 'Hinjewadi Phase 1', [18.5204, 73.8567], [18.5913, 73.7389], 31, 58), mk(4, 18, 'Koregaon Park', [18.5204, 73.8567], [18.5362, 73.8940], 22, 41),
        mk(9, 7, 'Sinhagad Road', [18.5204, 73.8567], [18.4721, 73.8166], 27, 52), mk(16, 17, 'Aundh', [18.5308, 73.8475], [18.5590, 73.8077], 24, 46)];
      localStorage.setItem(LOGS, JSON.stringify(logs));
      if (!recent().length) { localStorage.setItem(RECENT, JSON.stringify(['Shaniwar Wada, Pune', 'Koregaon Park, Pune', 'Hinjewadi Phase 1, Pune'])); fillRecent(); }
    }
  }
  let logMap = null, logLine = null;
  function renderLogs() {
    const logs = getLogs();
    const km = logs.reduce((a, l) => a + l.dist, 0) / 1000, secs = logs.reduce((a, l) => a + l.secs, 0);
    const top = logs.reduce((a, l) => Math.max(a, l.max || 0), 0);
    $('log-totals').innerHTML = logs.length ? `<div class="kpi"><b>${logs.length}</b><span>rides</span></div><div class="kpi"><b>${km.toFixed(1)}</b><span>km in total</span></div><div class="kpi"><b>${fmtMin(secs)}</b><span>riding time</span></div><div class="kpi"><b>${top.toFixed(0)}</b><span>top km/h</span></div>` : '';
    const sampleNote = logs.some(l => l.sample) ? '<div class="log-row"><small class="muted" style="flex:1">Sample rides are shown so you can look around.</small><button data-clear-sample="1">Clear sample data</button></div>' : '';
    $('logs').innerHTML = logs.length ? sampleNote + logs.map(l => `<div class="log-row"><div style="flex:1"><b>${esc(l.to)}</b>${l.sim ? ' <span class="pill">simulated</span>' : ''}${l.sample ? ' <span class="pill">sample</span>' : ''}<br><small class="muted">${new Date(l.at).toLocaleString()} · ${(l.dist / 1000).toFixed(1)} km · ${Math.round(l.secs / 60)} min · avg ${l.avg.toFixed(0)} / max ${l.max.toFixed(0)} km/h</small></div><div class="acts"><button data-show="${l.id}" ${l.track.length < 2 ? 'disabled' : ''} title="Show this ride on a map">Map</button><button data-gpx="${l.id}" ${l.track.length < 2 ? 'disabled title="Too few GPS points were recorded"' : 'title="Download this ride as a GPX file"'}>GPX</button><button data-del="${l.id}" class="ghost" title="Delete" aria-label="Delete ride">&#10005;</button></div></div>`).join('') : '<div class="empty"><span class="big">&#127949;</span>No rides yet. Plan a route and press Start ride.</div>';
  }
  $('btn-logs').onclick = () => { $('log-map').classList.add('hidden'); renderLogs(); $('dlg-logs').showModal(); };
  $('logs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    const logs = getLogs();
    if (b.dataset.clearSample) { localStorage.setItem(LOGS, JSON.stringify(logs.filter(l => !l.sample))); renderLogs(); return toast('Sample rides cleared'); }
    if (b.dataset.del) {
      const i = logs.findIndex(x => String(x.id) === b.dataset.del); if (i < 0) return;
      const [gone] = logs.splice(i, 1); localStorage.setItem(LOGS, JSON.stringify(logs)); renderLogs();
      toast('Ride deleted', { action: 'Undo', onAction: () => { const now = getLogs(); now.splice(i, 0, gone); localStorage.setItem(LOGS, JSON.stringify(now)); renderLogs(); } });
      return;
    }
    if (b.dataset.show) {
      const l = logs.find(x => String(x.id) === b.dataset.show); if (!l) return;
      $('log-map').classList.remove('hidden');
      if (!logMap) { logMap = L.map('log-map', { zoomControl: false, attributionControl: true }); L.tileLayer(OSM, { maxZoom: 19, attribution: '&copy; OpenStreetMap contributors' }).addTo(logMap); }
      if (logLine) logMap.removeLayer(logLine);
      logLine = L.polyline(l.track.map(t => [t[0], t[1]]), { color: '#ff9f1c', weight: 5 }).addTo(logMap);
      setTimeout(() => { logMap.invalidateSize(); logMap.fitBounds(logLine.getBounds(), { padding: [16, 16] }); }, 60);
      return;
    }
    const id = b.dataset.gpx; if (!id) return;
    const l = logs.find(x => String(x.id) === id); if (!l) return;
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Tripper preview" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(l.to)}</name><trkseg>\n` +
      l.track.map(([la, lo, t]) => `<trkpt lat="${la}" lon="${lo}"><time>${new Date(t).toISOString()}</time></trkpt>`).join('\n') + '\n</trkseg></trk></gpx>';
    download(`ride-${new Date(l.at).toISOString().slice(0, 10)}.gpx`, gpx, 'application/gpx+xml');
  };
  $('logs-close').onclick = () => $('dlg-logs').close();

  /* ---------- pod screens ---------- */
  function show(name) {
    document.querySelectorAll('.pod-screen').forEach(s => s.classList.toggle('hidden', s.dataset.screen !== name));
    document.querySelectorAll('[data-screen-btn]').forEach(b => { b.classList.toggle('primary', b.dataset.screenBtn === name); b.setAttribute('aria-pressed', b.dataset.screenBtn === name); });
    if (name === 'nav') setTimeout(() => podmap.invalidateSize(), 50);
  }
  document.querySelectorAll('[data-screen-btn]').forEach(b => b.onclick = () => show(b.dataset.screenBtn));
  setInterval(() => { $('p-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }, 1000);
  $('p-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
})();
