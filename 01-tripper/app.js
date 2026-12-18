/* Tripper preview: OpenStreetMap + a configurable routing engine (OSRM, Valhalla, GraphHopper) on the
 * "phone", mirrored to a round navigation pod. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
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
  let routeLayer = null, podRoute = null, route = null, gpsFix = null;

  /* ---------- location + search ---------- */
  $('btn-gps').onclick = () => navigator.geolocation.getCurrentPosition(p => {
    gpsFix = [p.coords.latitude, p.coords.longitude]; $('from').value = 'My location'; map.setView(gpsFix, 15); me.setLatLng(gpsFix);
  }, e => toast('GPS unavailable: ' + e.message), { enableHighAccuracy: true, timeout: 10000 });

  // Nominatim: the geocoder spaces requests 1 s apart and caches answers, so repeat searches cost nothing.
  function geocode(q) { const c = map.getCenter(); return geocoder.search(q, [c.lat, c.lng], navigator.language); }

  /* ---------- routing ---------- */
  function showEngine() {
    $('r-engine').textContent = R.describeEngine(cfg);
    $('r-engine').classList.toggle('demo', cfg.engine === 'osrm' && cfg.osrmUrl.replace(/\/$/, '') === R.PUBLIC.osrm);
    const a = attr();
    if (a !== shownAttr) { map.attributionControl.removeAttribution(shownAttr); map.attributionControl.addAttribution(a); shownAttr = a; }
  }
  let shownAttr = attr();
  let planning = false, planTimer = 0;
  async function plan() {
    if (planning) return; // one search at a time: keeps us inside Nominatim's 1 request per second
    planning = true; $('btn-route').disabled = true;
    try {
      $('r-summary').textContent = 'Routing...';
      let from;
      const fq = $('from').value.trim();
      if (!fq || fq === 'My location') from = gpsFix || [map.getCenter().lat, map.getCenter().lng];
      else from = (await geocode(fq)).slice(0, 2);
      const to = await geocode($('to').value.trim() || 'Shaniwar Wada, Pune');
      await routeBetween(from, to.slice(0, 2), to[2]);
    } catch (e) { $('r-summary').textContent = e.message; }
    finally { planning = false; $('btn-route').disabled = false; }
  }
  const planSoon = () => { clearTimeout(planTimer); planTimer = setTimeout(plan, 350); };
  async function routeBetween(from, to, label) {
    const r = await R.route(cfg, from, to, { lang: navigator.language });
    const line = r.line;
    const cum = G.cumulative(line);
    const steps = r.steps.map(s => Object.assign({}, s, { at: G.project(line, cum, s.loc).d }));
    route = { line, cum, total: cum[cum.length - 1], duration: r.duration, steps, label: label || '' };
    if (routeLayer) map.removeLayer(routeLayer); if (podRoute) podmap.removeLayer(podRoute);
    routeLayer = L.polyline(line, { color: '#ff9f1c', weight: 6, opacity: 0.9 }).addTo(map);
    podRoute = L.polyline(line, { color: '#ff9f1c', weight: 8 }).addTo(podmap);
    map.fitBounds(routeLayer.getBounds(), { padding: [20, 20] });
    me.setLatLng(line[0]); podMe.setLatLng(line[0]); podmap.setView(line[0], 16);
    $('r-summary').textContent = `${G.fmtDist(route.total)}, about ${Math.round(r.duration / 60)} min`;
    $('steps').innerHTML = steps.map((s, i) => `<li data-i="${i}">${esc(describe(s))} <span>(${G.fmtDist(s.dist)})</span></li>`).join('');
    $('btn-ride').disabled = false;
    updateNav(0);
  }
  $('btn-route').onclick = planSoon;
  $('to').addEventListener('keydown', e => { if (e.key === 'Enter') planSoon(); });

  /* ---------- routing settings ---------- */
  const F = ['engine', 'osrmUrl', 'valhallaUrl', 'ghUrl', 'ghKey', 'ghProfile', 'vehicle', 'avoidMotorways'];
  function syncCfgForm() {
    const e = $('c-engine').value;
    document.querySelectorAll('#dlg-routing [data-for]').forEach(s => s.classList.toggle('hidden', s.dataset.for !== e));
  }
  $('btn-routing').onclick = () => {
    F.forEach(k => { const el = $('c-' + k); if (el.type === 'checkbox') el.checked = !!cfg[k]; else el.value = cfg[k]; });
    syncCfgForm(); $('dlg-routing').showModal();
  };
  $('c-engine').onchange = syncCfgForm;
  $('c-cancel').onclick = () => $('dlg-routing').close();
  $('c-reset').onclick = () => { cfg = Object.assign({}, R.DEFAULTS); F.forEach(k => { const el = $('c-' + k); if (el.type === 'checkbox') el.checked = !!cfg[k]; else el.value = cfg[k]; }); syncCfgForm(); };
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
  let ride = null;
  function updateNav(d) {
    if (!route) return;
    const nextI = route.steps.findIndex(s => s.at > d + 8 && s.type !== 'depart');
    const next = route.steps[nextI] || route.steps[route.steps.length - 1];
    $('p-arrow').innerHTML = arrowSvg(next);
    $('p-dist').textContent = G.fmtDist(Math.max(0, next.at - d));
    $('p-street').textContent = next.type === 'arrive' ? 'Destination' : next.name || describe(next);
    const left = Math.max(0, route.total - d);
    const avg = ride && ride.moving > 30 ? ride.dist / ride.moving : route.total / route.duration;
    const eta = new Date(Date.now() + left / Math.max(1, avg) * 1000);
    $('p-eta').textContent = `${G.fmtDist(left)} left · ETA ${eta.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
    document.querySelectorAll('#steps li').forEach(li => li.classList.toggle('now', +li.dataset.i === nextI));
  }
  function setPos(p, speedKmh) {
    me.setLatLng(p); podMe.setLatLng(p); podmap.setView(p, podmap.getZoom(), { animate: false });
    $('p-speed').textContent = Math.round(speedKmh);
  }
  function startRide() {
    if (!route) return;
    ride = { start: Date.now(), dist: 0, moving: 0, max: 0, d: 0, last: performance.now(), track: [], lastTrack: 0, off: 0, sim: $('sim').checked, prev: null };
    $('btn-ride').disabled = true; $('btn-stop').disabled = false;
    if ($('auto-screen').checked) show('nav');
    map.setView(route.line[0], 16);
    if (ride.sim) ride.raf = requestAnimationFrame(simTick);
    else ride.watch = navigator.geolocation.watchPosition(gpsTick, e => toast('GPS: ' + e.message), { enableHighAccuracy: true, maximumAge: 0 });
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
    if (ride.off >= 3) { ride.off = 0; toast('Off route. Rerouting...'); const dest = route.line[route.line.length - 1]; routeBetween(p, dest, route.label).catch(() => {}); }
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
    const log = { id: Date.now(), at: ride.start, to: route.label.split(',')[0] || 'Ride', dist: ride.dist, secs, max: ride.max, avg: secs ? ride.dist / secs * 3.6 : 0, track: ride.track, sim: ride.sim };
    const logs = JSON.parse(localStorage.getItem(LOGS) || '[]'); logs.unshift(log); localStorage.setItem(LOGS, JSON.stringify(logs.slice(0, 100)));
    toast((arrived ? 'Arrived. ' : 'Ride ended. ') + `${(ride.dist / 1000).toFixed(1)} km, avg ${log.avg.toFixed(0)} km/h. Saved to ride logs.`, 5000);
    ride = null; $('btn-ride').disabled = false; $('btn-stop').disabled = true; $('p-speed').textContent = '0';
    if ($('auto-screen').checked) show('cruise');
  }
  $('btn-ride').onclick = startRide;
  $('btn-stop').onclick = () => finish(false);

  /* ---------- logs + GPX ---------- */
  $('btn-logs').onclick = () => {
    const logs = JSON.parse(localStorage.getItem(LOGS) || '[]');
    $('logs').innerHTML = logs.length ? logs.map(l => `<div class="log-row"><div style="flex:1"><b>${esc(l.to)}</b>${l.sim ? ' <span class="pill">simulated</span>' : ''}<br><small class="muted">${new Date(l.at).toLocaleString()} · ${(l.dist / 1000).toFixed(1)} km · ${Math.round(l.secs / 60)} min · avg ${l.avg.toFixed(0)} / max ${l.max.toFixed(0)} km/h</small></div><button data-gpx="${l.id}">GPX</button></div>`).join('') : '<div class="empty">No rides yet.</div>';
    $('dlg-logs').showModal();
  };
  $('logs').onclick = e => {
    const id = e.target.dataset.gpx; if (!id) return;
    const l = JSON.parse(localStorage.getItem(LOGS) || '[]').find(x => String(x.id) === id); if (!l) return;
    const gpx = `<?xml version="1.0" encoding="UTF-8"?>\n<gpx version="1.1" creator="Tripper preview" xmlns="http://www.topografix.com/GPX/1/1"><trk><name>${esc(l.to)}</name><trkseg>\n` +
      l.track.map(([la, lo, t]) => `<trkpt lat="${la}" lon="${lo}"><time>${new Date(t).toISOString()}</time></trkpt>`).join('\n') + '\n</trkseg></trk></gpx>';
    download(`ride-${new Date(l.at).toISOString().slice(0, 10)}.gpx`, gpx, 'application/gpx+xml');
  };
  $('logs-close').onclick = () => $('dlg-logs').close();

  /* ---------- pod screens ---------- */
  function show(name) {
    document.querySelectorAll('.pod-screen').forEach(s => s.classList.toggle('hidden', s.dataset.screen !== name));
    document.querySelectorAll('[data-screen-btn]').forEach(b => b.classList.toggle('primary', b.dataset.screenBtn === name));
    if (name === 'nav') setTimeout(() => podmap.invalidateSize(), 50);
  }
  document.querySelectorAll('[data-screen-btn]').forEach(b => b.onclick = () => show(b.dataset.screenBtn));
  setInterval(() => { $('p-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); }, 1000);
  $('p-clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
})();
