// Builds data/circuits.json: circuit outlines in metres, keyed by Jolpica circuit name.
// Source: bacinger/f1-circuits (MIT licence, (c) Tomislav Bacinger). Outlines are not official.
// Usage: node tools/build-circuits.mjs [season files...]   (defaults to every data/season-*.json)
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = 'https://raw.githubusercontent.com/bacinger/f1-circuits/master/f1-circuits.geojson';
const geo = await (await fetch(SRC, { headers: { 'User-Agent': 'pit-wall-refresh' } })).json();

// Jolpica locality -> dataset Location, where they differ
const ALIAS = { 'Monte Carlo': 'Monaco', 'Spa': 'Spa Francorchamps', 'Kuala Lumpur': 'Sepang', 'Marina Bay': 'Singapore', 'Abu Dhabi': 'Yas Marina', 'Sakhir': 'Sakhir', 'Imola': 'Imola' };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const words = s => new Set(norm(s).split(' ').filter(w => w.length > 3 && !['circuit', 'international', 'grand', 'prix', 'autodromo'].includes(w)));

const files = process.argv.slice(2).length ? process.argv.slice(2) : (await readdir(join(root, 'data'))).filter(f => /^season-\d+\.json$/.test(f)).map(f => join(root, 'data', f));
const wanted = new Map();
for (const f of files) {
  const d = JSON.parse(await readFile(f, 'utf8'));
  for (const r of [...d.races, ...(d.calendar || [])]) wanted.set(r.circuit, r.locality);
}

const out = {}, missing = [];
for (const [name, loc] of wanted) {
  const want = norm(ALIAS[loc] || loc);
  let f = geo.features.find(x => norm(x.properties.Location) === want);
  if (!f) { const w = words(name); f = geo.features.find(x => [...words(x.properties.Name)].some(k => w.has(k))); }
  if (!f) { missing.push(name); continue; }
  let c = f.geometry.coordinates; if (Array.isArray(c[0][0])) c = c[0];
  const lat0 = c.reduce((a, p) => a + p[1], 0) / c.length, lon0 = c.reduce((a, p) => a + p[0], 0) / c.length;
  let pts = c.map(([lo, la]) => [(lo - lon0) * Math.cos(lat0 * Math.PI / 180) * 111320, -(la - lat0) * 110540]); // y down for SVG
  // drop closing points that sit on top of the first one: they leave a fake kink at the line
  while (pts.length > 3 && Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 20) pts.pop();
  let len = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; len += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  const k = (+f.properties.length || len) / len; // scale to the official lap length
  out[name] = { src: f.properties.Name, length: +f.properties.length || Math.round(len), pts: pts.map(([x, y]) => [Math.round(x * k * 10) / 10, Math.round(y * k * 10) / 10]) };
}
await writeFile(join(root, 'data', 'circuits.json'), JSON.stringify(out) + '\n', 'utf8');
console.log(JSON.stringify({ circuits: Object.keys(out).length, missing, matched: Object.fromEntries(Object.entries(out).map(([k, v]) => [k, v.src])) }, null, 1));
