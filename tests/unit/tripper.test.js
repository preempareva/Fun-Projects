// Tripper: geometry helpers, routing engine parsers, and the polite Nominatim geocoder.
const test = require('node:test');
const assert = require('node:assert/strict');
const G = require('../../01-tripper/geo.js');
const R = require('../../01-tripper/routing.js');

const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= tol, `${msg || ''} ${a} vs ${b}`);

test('haversine: one degree of latitude is about 111.2 km', () => {
  near(G.haversine([0, 0], [1, 0]), 111195, 50);
  near(G.haversine([18.5204, 73.8567], [18.5204, 73.8567]), 0, 1e-9);
});

test('bearing: due east and due north', () => {
  near(G.bearing([0, 0], [0, 1]), 90, 1e-6);
  near(G.bearing([0, 0], [1, 0]), 0, 1e-6);
});

const line = [[0, 0], [0, 0.01], [0.01, 0.01]]; // east ~1112 m along the equator, then north ~1112 m
const cum = G.cumulative(line);

test('cumulative distance and point at a distance along the line', () => {
  near(cum[1], 1111.95, 0.1);
  near(cum[2], cum[1] + 1111.95, 0.1);
  const { p } = G.pointAt(line, cum, cum[1] / 2);
  near(p[0], 0, 1e-9); near(p[1], 0.005, 1e-6);
  assert.deepEqual(G.pointAt(line, cum, 1e9).p, line[2]);
});

test('projecting a GPS fix: distance along the route and offset from it', () => {
  const pr = G.project(line, cum, [0.0005, 0.005]); // 55 m north of the first segment's midpoint
  near(pr.d, cum[1] / 2, 2);
  near(pr.off, 55, 2);
});

test('distance formatting', () => {
  assert.deepEqual([12, 149, 951, 1500, 15400].map(G.fmtDist), ['12 m', '150 m', '950 m', '1.5 km', '15 km']);
});

test('spoken distances round the way people say them', () => {
  assert.deepEqual([20, 140, 260, 430, 980, 1040, 1460, 12000].map(G.spokenDist),
    ['50 metres', '150 metres', '250 metres', '400 metres', '1 kilometre', '1 kilometre', '1.5 kilometres', '12 kilometres']);
});

test('"then" hint: the next manoeuvre only when it comes soon after, short pod labels', () => {
  const steps = [{ type: 'depart', at: 0 }, { type: 'turn', mod: 'left', at: 400 }, { type: 'turn', mod: 'right', at: 480 },
    { type: 'roundabout', exit: 2, at: 1200 }, { type: 'arrive', at: 1300 }];
  assert.equal(G.thenStep(steps, 1), steps[2]); // 80 m apart
  assert.equal(G.thenStep(steps, 2), null); // 720 m apart
  assert.equal(G.thenStep(steps, 3), steps[4]);
  assert.equal(G.thenStep(steps, 4), null); // nothing after arrive
  assert.equal(G.thenStep(steps, 2, 800), steps[3]);
  assert.deepEqual(steps.slice(1).map(G.shortTurn), ['left', 'right', 'roundabout exit 2', 'arrive']);
  assert.equal(G.shortTurn({ type: 'turn', mod: 'uturn' }), 'U-turn');
});

test('polyline decoding (Google reference example, precision 5)', () => {
  const pts = R.decodePolyline('_p~iF~ps|U_ulLnnqC_mqNvxq`@', 5);
  assert.deepEqual(pts, [[38.5, -120.2], [40.7, -120.95], [43.252, -126.453]]);
});

test('OSRM response normalises to steps', () => {
  const r = R.parseOsrm({ code: 'Ok', routes: [{ duration: 300, distance: 2000, geometry: { coordinates: [[73.8, 18.5], [73.81, 18.5]] },
    legs: [{ steps: [{ maneuver: { type: 'depart', location: [73.8, 18.5] }, name: 'MG Road', distance: 900 },
      { maneuver: { type: 'turn', modifier: 'left', location: [73.81, 18.5] }, name: '', ref: 'NH48', distance: 1100 },
      { maneuver: { type: 'arrive', location: [73.81, 18.5] }, name: '', distance: 0 }] }] }] });
  assert.deepEqual(r.line[0], [18.5, 73.8]);
  assert.deepEqual(r.steps.map(s => [s.type, s.mod, s.name]), [['depart', '', 'MG Road'], ['turn', 'left', 'NH48'], ['arrive', '', '']]);
  assert.throws(() => R.parseOsrm({ code: 'NoRoute', routes: [] }), /No route/);
});

test('Valhalla response: maneuver types, roundabout exits, km to metres, roundabout-exit steps dropped', () => {
  // shape encodes [[18.5, 73.8], [18.501, 73.8], [18.501, 73.801]] at precision 6
  const enc = pts => { let out = '', pl = 0, pg = 0; const e = v => { v = v < 0 ? ~(v << 1) : v << 1; let s = ''; while (v >= 0x20) { s += String.fromCharCode((0x20 | (v & 0x1f)) + 63); v >>= 5; } return s + String.fromCharCode(v + 63); };
    for (const [la, lo] of pts) { const a = Math.round(la * 1e6), b = Math.round(lo * 1e6); out += e(a - pl) + e(b - pg); pl = a; pg = b; } return out; };
  const shape = enc([[18.5, 73.8], [18.501, 73.8], [18.501, 73.801]]);
  const r = R.parseValhalla({ trip: { summary: { time: 120, length: 0.22 }, legs: [{ shape, maneuvers: [
    { type: 1, street_names: ['FC Road'], length: 0.11, begin_shape_index: 0 },
    { type: 26, roundabout_exit_count: 2, length: 0.05, begin_shape_index: 1 },
    { type: 27, length: 0.01, begin_shape_index: 1 },
    { type: 15, street_names: ['JM Road'], length: 0.06, begin_shape_index: 1 },
    { type: 4, length: 0, begin_shape_index: 2 }] }] } });
  assert.deepEqual(r.line[2], [18.501, 73.801]);
  assert.equal(r.distance, 220);
  assert.deepEqual(r.steps.map(s => [s.type, s.mod, s.exit, s.name]), [['depart', 'straight', undefined, 'FC Road'], ['roundabout', '', 2, ''], ['turn', 'left', undefined, 'JM Road'], ['arrive', '', undefined, '']]);
  near(r.steps[0].dist, 110, 1e-9);
  assert.deepEqual(r.steps[2].loc, [18.501, 73.8]);
});

test('Valhalla request honours vehicle and avoid-motorways', () => {
  const body = cfg => JSON.parse(decodeURIComponent(R.valhallaRequest(Object.assign({}, R.DEFAULTS, cfg), [1, 2], [3, 4]).split('json=')[1]));
  assert.equal(body({ vehicle: 'motorcycle', avoidMotorways: true }).costing_options.motorcycle.use_highways, 0);
  assert.equal(body({ vehicle: 'auto', avoidMotorways: false }).costing, 'auto');
  assert.deepEqual(body({}).locations[0], { lat: 1, lon: 2 });
});

test('GraphHopper response: signs map to turns, first step departs, times in ms', () => {
  const r = R.parseGraphHopper({ paths: [{ time: 90000, distance: 800, points: { coordinates: [[73.8, 18.5], [73.81, 18.5], [73.81, 18.51]] }, instructions: [
    { sign: 0, street_name: 'Main St', distance: 400, interval: [0, 1] },
    { sign: 2, street_name: 'Second St', distance: 400, interval: [1, 2] },
    { sign: 4, street_name: '', distance: 0, interval: [2, 2] }] }] });
  assert.equal(r.duration, 90);
  assert.deepEqual(r.steps.map(s => [s.type, s.mod]), [['depart', 'straight'], ['turn', 'right'], ['arrive', '']]);
  assert.deepEqual(r.steps[1].loc, [18.5, 73.81]);
});

test('engine description is honest about the public test server', () => {
  assert.match(R.describeEngine({ engine: 'osrm' }), /test service.*not meant for real rides/i);
  assert.match(R.describeEngine({ engine: 'osrm', osrmUrl: 'http://localhost:5000' }), /your server/);
  assert.match(R.describeEngine({ engine: 'valhalla', avoidMotorways: true }), /motorcycle.*avoiding motorways.*fair use/);
});

test('route() picks the engine and surfaces server errors', async () => {
  const calls = [];
  const fake = body => async url => { calls.push(url); return { ok: true, json: async () => body }; };
  await assert.rejects(R.route({ engine: 'osrm' }, [1, 2], [3, 4], { fetch: fake({ code: 'NoRoute', message: 'Impossible route', routes: [] }) }), /Impossible route/);
  assert.match(calls[0], /router\.project-osrm\.org\/route\/v1\/driving\/2,1;4,3/);
  await assert.rejects(R.route({ engine: 'graphhopper', ghKey: 'k' }, [1, 2], [3, 4], { fetch: fake({ message: 'Invalid key' }) }), /Invalid key/);
  assert.match(calls[1], /key=k/);
});

test('geocoder: at most one request per second, cache hits are free, duplicates share one request', async () => {
  let clock = 0; const slept = []; const urls = [];
  const fetch = async url => { urls.push(url); return { ok: true, json: async () => [{ lat: '18.5', lon: '73.8', display_name: decodeURIComponent(url.split('q=')[1].split('&')[0]) }] }; };
  const g = R.makeGeocoder({ fetch, now: () => clock, sleep: async ms => { slept.push(ms); clock += ms; } });
  const [a, a2] = await Promise.all([g.search('Pune'), g.search('pune ')]);
  assert.equal(g.requests, 1, 'same query in flight: one request');
  assert.deepEqual(a, a2);
  await g.search('Mumbai');
  assert.equal(g.requests, 2);
  assert.ok(slept.length === 1 && slept[0] >= 1100, `second request waited ${slept}`);
  await g.search('Pune');
  assert.equal(g.requests, 2, 'cached');
  assert.equal(urls.length, 2);
});

test('geocoder persists its cache and reports not-found and rate-limit errors', async () => {
  const store = new Map(); const storage = { getItem: k => store.get(k) || null, setItem: (k, v) => store.set(k, v) };
  const g1 = R.makeGeocoder({ storage, minGapMs: 0, fetch: async () => ({ ok: true, json: async () => [{ lat: '1', lon: '2', display_name: 'X' }] }) });
  await g1.search('X');
  const g2 = R.makeGeocoder({ storage, minGapMs: 0, fetch: async () => { throw new Error('network should not be used'); } });
  assert.deepEqual(await g2.search('x'), [1, 2, 'X']);
  const g3 = R.makeGeocoder({ minGapMs: 0, fetch: async () => ({ ok: true, json: async () => [] }) });
  await assert.rejects(g3.search('Nowhere'), /Place not found/);
  const g4 = R.makeGeocoder({ minGapMs: 0, fetch: async () => ({ ok: false, status: 429 }) });
  await assert.rejects(g4.search('Busy'), /429/);
});

test('typed coordinates and dropped pins are read as places, never sent to the place search', () => {
  assert.deepEqual(G.parseLatLon('18.52, 73.85'), [18.52, 73.85]);
  assert.deepEqual(G.parseLatLon('Dropped pin 18.52024, 73.85653'), [18.52024, 73.85653]);
  assert.deepEqual(G.parseLatLon('  -33.86,151.21 '), [-33.86, 151.21]);
  assert.equal(G.parseLatLon('Shaniwar Wada, Pune'), null);
  assert.equal(G.parseLatLon('Flat 12, 4 MG Road'), null); // "12, 4" would be coordinates only as the whole text
  assert.equal(G.parseLatLon('95, 73'), null); // latitude out of range
  assert.equal(G.parseLatLon(''), null);
});
