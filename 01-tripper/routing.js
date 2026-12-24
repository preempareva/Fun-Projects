/* Tripper routing: pluggable route engines (OSRM, Valhalla, GraphHopper) normalised to one step format,
 * plus a polite Nominatim geocoder (max 1 request per second, cached, de-duplicated).
 * Works in the browser (window.Routing) and in Node (require) for unit tests.
 *
 * Normalised route: { line: [[lat, lng], ...], duration: seconds, distance: metres,
 *   steps: [{ type, mod, exit, name, loc: [lat, lng], dist }] }
 * type/mod use the OSRM vocabulary (depart, arrive, turn, continue, fork, merge, roundabout; left, slight right, uturn, ...). */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Routing = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const DEFAULTS = {
    engine: 'osrm',
    osrmUrl: 'https://router.project-osrm.org',
    valhallaUrl: 'https://valhalla1.openstreetmap.de',
    ghUrl: 'https://graphhopper.com/api/1',
    ghKey: '',
    ghProfile: 'car',
    vehicle: 'motorcycle', // valhalla costing: motorcycle | auto
    avoidMotorways: false,
  };
  const PUBLIC = {
    osrm: 'https://router.project-osrm.org',
    valhalla: 'https://valhalla1.openstreetmap.de',
  };

  /** Human label for the current engine, with an honest note when it is a shared public server. */
  function describeEngine(cfg) {
    const c = Object.assign({}, DEFAULTS, cfg);
    if (c.engine === 'valhalla') {
      const pub = c.valhallaUrl.replace(/\/$/, '') === PUBLIC.valhalla;
      return `Valhalla ${c.vehicle === 'motorcycle' ? 'motorcycle' : 'car'} profile${c.avoidMotorways ? ', avoiding motorways where possible' : ''}` +
        (pub ? ' (free public service, fair use only, can be slow)' : ' (your server)');
    }
    if (c.engine === 'graphhopper') return `GraphHopper ${c.ghProfile} routes` + (/graphhopper\.com/.test(c.ghUrl) ? ' (needs your GraphHopper key)' : ' (your server)');
    const pub = c.osrmUrl.replace(/\/$/, '') === PUBLIC.osrm;
    return pub ? 'Car routes from a free test service, not meant for real rides. For motorcycle routes, pick Valhalla in Route options.' : 'OSRM routes (your server)';
  }

  /** Decodes a Google-style encoded polyline. Valhalla uses precision 6, GraphHopper and OSRM 5. */
  function decodePolyline(str, precision = 6) {
    const f = Math.pow(10, precision), out = [];
    let i = 0, lat = 0, lng = 0;
    while (i < str.length) {
      for (const k of [0, 1]) {
        let shift = 0, result = 0, b;
        do { b = str.charCodeAt(i++) - 63; result |= (b & 0x1f) << shift; shift += 5; } while (b >= 0x20);
        const d = result & 1 ? ~(result >> 1) : result >> 1;
        if (k === 0) lat += d; else lng += d;
      }
      out.push([lat / f, lng / f]);
    }
    return out;
  }

  /* ---------- OSRM ---------- */
  function osrmUrl(c, from, to) {
    return `${c.osrmUrl.replace(/\/$/, '')}/route/v1/driving/${from[1]},${from[0]};${to[1]},${to[0]}?overview=full&geometries=geojson&steps=true`;
  }
  function parseOsrm(d) {
    if (!d || d.code !== 'Ok' || !d.routes || !d.routes.length) throw new Error('No route found' + (d && d.message ? ': ' + d.message : ''));
    const r = d.routes[0];
    return {
      line: r.geometry.coordinates.map(c => [c[1], c[0]]), duration: r.duration, distance: r.distance,
      steps: r.legs[0].steps.map(s => ({ type: s.maneuver.type, mod: s.maneuver.modifier || '', exit: s.maneuver.exit, name: s.name || s.ref || '',
        loc: [s.maneuver.location[1], s.maneuver.location[0]], dist: s.distance })),
    };
  }

  /* ---------- Valhalla ---------- */
  const VTYPE = {
    1: ['depart', 'straight'], 2: ['depart', 'right'], 3: ['depart', 'left'], 4: ['arrive', ''], 5: ['arrive', 'right'], 6: ['arrive', 'left'],
    7: ['continue', 'straight'], 8: ['continue', 'straight'], 9: ['turn', 'slight right'], 10: ['turn', 'right'], 11: ['turn', 'sharp right'],
    12: ['turn', 'uturn'], 13: ['turn', 'uturn'], 14: ['turn', 'sharp left'], 15: ['turn', 'left'], 16: ['turn', 'slight left'],
    17: ['on ramp', 'straight'], 18: ['on ramp', 'right'], 19: ['on ramp', 'left'], 20: ['off ramp', 'slight right'], 21: ['off ramp', 'slight left'],
    22: ['fork', 'straight'], 23: ['fork', 'slight right'], 24: ['fork', 'slight left'], 25: ['merge', 'straight'], 26: ['roundabout', ''],
    27: ['exit roundabout', ''], 37: ['merge', 'slight right'], 38: ['merge', 'slight left'],
  };
  function valhallaRequest(c, from, to, lang = 'en') {
    const costing = c.vehicle === 'auto' ? 'auto' : 'motorcycle';
    const body = {
      locations: [{ lat: from[0], lon: from[1] }, { lat: to[0], lon: to[1] }], costing,
      costing_options: { [costing]: { use_highways: c.avoidMotorways ? 0 : 0.5 } },
      directions_options: { units: 'kilometers', language: lang },
    };
    return `${c.valhallaUrl.replace(/\/$/, '')}/route?json=${encodeURIComponent(JSON.stringify(body))}`;
  }
  function parseValhalla(d) {
    if (!d || !d.trip || !d.trip.legs || !d.trip.legs.length) throw new Error('No route found' + (d && d.error ? ': ' + d.error : ''));
    const leg = d.trip.legs[0], line = decodePolyline(leg.shape, 6);
    const steps = leg.maneuvers.filter(m => m.type !== 27).map(m => {
      const [type, mod] = VTYPE[m.type] || ['turn', 'straight'];
      return { type, mod, exit: m.roundabout_exit_count, name: (m.street_names || [])[0] || '', loc: line[Math.min(line.length - 1, m.begin_shape_index || 0)], dist: (m.length || 0) * 1000 };
    });
    return { line, duration: d.trip.summary.time, distance: d.trip.summary.length * 1000, steps };
  }

  /* ---------- GraphHopper ---------- */
  const GSIGN = {
    '-98': ['turn', 'uturn'], '-8': ['turn', 'uturn'], '-7': ['fork', 'slight left'], '-6': ['exit roundabout', ''], '-3': ['turn', 'sharp left'],
    '-2': ['turn', 'left'], '-1': ['turn', 'slight left'], 0: ['continue', 'straight'], 1: ['turn', 'slight right'], 2: ['turn', 'right'],
    3: ['turn', 'sharp right'], 4: ['arrive', ''], 5: ['continue', 'straight'], 6: ['roundabout', ''], 7: ['fork', 'slight right'], 8: ['turn', 'uturn'],
  };
  function ghUrl(c, from, to, lang = 'en') {
    const q = `point=${from[0]},${from[1]}&point=${to[0]},${to[1]}&profile=${encodeURIComponent(c.ghProfile)}&points_encoded=false&instructions=true&locale=${lang}`;
    return `${c.ghUrl.replace(/\/$/, '')}/route?${q}${c.ghKey ? '&key=' + encodeURIComponent(c.ghKey) : ''}`;
  }
  function parseGraphHopper(d) {
    if (!d || !d.paths || !d.paths.length) throw new Error('No route found' + (d && d.message ? ': ' + d.message : ''));
    const p = d.paths[0], line = p.points.coordinates.map(c => [c[1], c[0]]);
    const steps = p.instructions.filter(i => i.sign !== -6).map((i, k) => {
      let [type, mod] = GSIGN[i.sign] || ['turn', 'straight'];
      if (k === 0) { type = 'depart'; mod = 'straight'; }
      return { type, mod, exit: i.exit_number, name: i.street_name || '', loc: line[Math.min(line.length - 1, i.interval[0])], dist: i.distance };
    });
    return { line, duration: p.time / 1000, distance: p.distance, steps };
  }

  /** Fetches and normalises a route with the configured engine. fetchFn is injectable for tests. */
  async function route(cfg, from, to, opts = {}) {
    const c = Object.assign({}, DEFAULTS, cfg), f = opts.fetch || fetch, lang = (opts.lang || 'en').slice(0, 2);
    const get = async url => { const r = await f(url); let j = null; try { j = await r.json(); } catch { /* not json */ } if (!r.ok && !j) throw new Error(`Routing server error ${r.status}`); return j; };
    if (c.engine === 'valhalla') return parseValhalla(await get(valhallaRequest(c, from, to, lang)));
    if (c.engine === 'graphhopper') return parseGraphHopper(await get(ghUrl(c, from, to, lang)));
    return parseOsrm(await get(osrmUrl(c, from, to)));
  }

  /* ---------- Nominatim geocoder ---------- */
  /** Nominatim usage policy: at most 1 request per second, cache results, no autocomplete. */
  function makeGeocoder(opts = {}) {
    const f = opts.fetch || ((...a) => fetch(...a)), minGap = opts.minGapMs ?? 1100, now = opts.now || (() => Date.now());
    const wait = opts.sleep || (ms => new Promise(r => setTimeout(r, ms)));
    const store = opts.storage || null, KEY = 'tripper.geocache', MAX = 200;
    let cache = {}; try { cache = store ? JSON.parse(store.getItem(KEY) || '{}') : {}; } catch { cache = {}; }
    const inflight = new Map();
    let last = -Infinity, chain = Promise.resolve();
    let requests = 0;
    const persist = () => {
      if (!store) return;
      const keys = Object.keys(cache); if (keys.length > MAX) keys.sort((a, b) => cache[a].t - cache[b].t).slice(0, keys.length - MAX).forEach(k => delete cache[k]);
      try { store.setItem(KEY, JSON.stringify(cache)); } catch { /* storage full */ }
    };
    async function search(q, near, lang = 'en') {
      const key = q.trim().toLowerCase() + (near ? `@${near[0].toFixed(1)},${near[1].toFixed(1)}` : '');
      if (cache[key]) return cache[key].v;
      if (inflight.has(key)) return inflight.get(key);
      const p = (chain = chain.then(async () => {
        const gap = last + minGap - now(); if (gap > 0) await wait(gap);
        last = now(); requests++;
        const vb = near ? `&viewbox=${near[1] - 1},${near[0] + 1},${near[1] + 1},${near[0] - 1}` : '';
        const r = await f(`https://nominatim.openstreetmap.org/search?format=json&limit=1&q=${encodeURIComponent(q)}${vb}`, { headers: { 'Accept-Language': lang } });
        if (!r.ok) throw new Error(`Place search failed (${r.status}). Nominatim allows 1 search per second; try again shortly.`);
        const j = await r.json();
        if (!j.length) throw new Error('Place not found: ' + q);
        const v = [+j[0].lat, +j[0].lon, j[0].display_name];
        cache[key] = { v, t: now() }; persist();
        return v;
      })).finally(() => inflight.delete(key));
      chain = chain.catch(() => {});
      inflight.set(key, p);
      return p;
    }
    return { search, get requests() { return requests; } };
  }

  return { DEFAULTS, PUBLIC, describeEngine, decodePolyline, route, parseOsrm, parseValhalla, parseGraphHopper, valhallaRequest, ghUrl, osrmUrl, makeGeocoder };
});
