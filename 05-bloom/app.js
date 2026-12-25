/* Bloom app: scene, controls, bouquet, gift links, PNG/video export. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildFlower, buildSprig, species, FORMS, SPECIES } from './flower.js';

const $ = id => document.getElementById(id);
const { toast, download, esc } = window.FP;
const Gift = window.BloomGift; // giftcode.js: short gift links (and old ones)
// someone opening a gift link should see the gift, not instructions
if (!Gift.isGift(location.hash)) window.FP.help({ key: 'bloom', title: 'How Bloom works', steps: [
  'Type a name. A 3D flower grows from it; the same name always grows the same flower.',
  'Press "Add to bouquet". Pick another flower type (rose, sunflower, lavender...) or name and add more, up to 13. They are tied together, wrapped and ribboned.',
  'Under "Send it as a gift", write who it is for and press "Copy gift link". The short link opens and blooms for them. It does not say who sent it unless you tick "Sign it".'],
  note: 'Drag the flower to turn it, scroll to zoom.' });
const SAVED_KEY = 'bloom.saved';

/* ---------- scene ---------- */
let renderer;
try { renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); }
catch (e) { window.__bloomFail('This browser or device has 3D graphics (WebGL) switched off. Try another browser, or turn on hardware acceleration.'); throw e; }
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
// soft gradient sky drawn once to a canvas
const sky = document.createElement('canvas'); sky.width = 16; sky.height = 512;
const skyTex = new THREE.CanvasTexture(sky); skyTex.colorSpace = THREE.SRGBColorSpace;
scene.background = skyTex;
scene.fog = new THREE.Fog('#100c18', 10, 24);
// night garden (dark theme) or a soft blush morning (light theme), from shared/theme.js
const SCENE_THEME = {
  dark:  { sky: ['#1b1430', '#120e1c', '#0a0810'], fog: '#100c18', hemiSky: '#fff4f8', hemiGround: '#2a2040', hemi: 1.0, ground: '#1a1424', pollen: '#ffd9e8', pollenOpacity: 0.55, exposure: 1 },
  light: { sky: ['#f7e6ee', '#fbf1f4', '#f3e7ec'], fog: '#f6ebf0', hemiSky: '#ffffff', hemiGround: '#e6d3dc', hemi: 1.25, ground: '#f6e6ec', pollen: '#d9739c', pollenOpacity: 0.4, exposure: 0.95 },
};
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 2.4, 6.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.4, 0); controls.enableDamping = true; controls.minDistance = 2.5; controls.maxDistance = 14;
const hemi = new THREE.HemisphereLight('#fff4f8', '#2a2040', 1.0); scene.add(hemi);
const key = new THREE.DirectionalLight('#fff3e8', 2.4); key.position.set(3, 7, 4); key.castShadow = true;
key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = -4; key.shadow.camera.right = 4; key.shadow.camera.top = 6; key.shadow.camera.bottom = -3; key.shadow.radius = 4; key.shadow.bias = -0.0005;
scene.add(key);
const rim = new THREE.DirectionalLight('#9fb8ff', 1.4); rim.position.set(-4, 3, -5); scene.add(rim);
const fill = new THREE.PointLight('#ff8fb8', 6, 8); fill.position.set(-2, 1, 3); scene.add(fill);
const ground = new THREE.Mesh(new THREE.CircleGeometry(7, 96), new THREE.MeshStandardMaterial({ color: '#1a1424', roughness: 0.95 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -1.2; ground.receiveShadow = true; scene.add(ground);
// drifting pollen
const POLLEN = 220, pollenPos = new Float32Array(POLLEN * 3);
for (let i = 0; i < POLLEN; i++) { pollenPos[i * 3] = (Math.random() - 0.5) * 12; pollenPos[i * 3 + 1] = Math.random() * 6 - 1; pollenPos[i * 3 + 2] = (Math.random() - 0.5) * 10 - 1; }
const pollenGeo = new THREE.BufferGeometry(); pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenPos, 3));
const pollen = new THREE.Points(pollenGeo, new THREE.PointsMaterial({ color: '#ffd9e8', size: 0.035, transparent: true, opacity: 0.55, depthWrite: false }));
scene.add(pollen);
function applySceneTheme() {
  const t = SCENE_THEME[document.documentElement.dataset.theme === 'light' ? 'light' : 'dark'];
  const g = sky.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 512);
  gr.addColorStop(0, t.sky[0]); gr.addColorStop(0.55, t.sky[1]); gr.addColorStop(1, t.sky[2]); g.fillStyle = gr; g.fillRect(0, 0, 16, 512);
  skyTex.needsUpdate = true;
  scene.fog.color.set(t.fog);
  hemi.color.set(t.hemiSky); hemi.groundColor.set(t.hemiGround); hemi.intensity = t.hemi;
  ground.material.color.set(t.ground);
  pollen.material.color.set(t.pollen); pollen.material.opacity = t.pollenOpacity;
  renderer.toneMappingExposure = t.exposure;
}
applySceneTheme();
addEventListener('themechange', applySceneTheme);
// On a portrait phone the panel covers the lower half: draw the flower higher and a little smaller.
const portrait = () => innerWidth < 760 && innerHeight > innerWidth;
function fit() {
  const W = innerWidth, H = innerHeight;
  camera.aspect = W / H;
  // wide screens: the panel covers the left 340px, so centre the flower in the space to its right
  const side = W >= 760 && !document.body.classList.contains('gift-mode') ? 170 : 0;
  // a gift: the card sits at the bottom, so lift the bouquet above it
  if (portrait() || document.body.classList.contains('gift-mode')) camera.setViewOffset(W, H, 0, H * (portrait() ? 0.22 : 0.16), W, H); else if (side) camera.setViewOffset(W, H, -side, 0, W, H); else camera.clearViewOffset();
  camera.updateProjectionMatrix(); renderer.setSize(W, H);
}
if (portrait()) camera.position.set(0, 2.6, 8.2);
fit();
addEventListener('resize', fit);

let root = new THREE.Group(); scene.add(root);
let flowers = []; // {group, setBloom}
let bloomT = 1, bloomTarget = 1, autoSpin = 0, spinNode = null;

/* ---------- state ---------- */
const params = () => {
  const p = { name: $('name').value.trim() || 'Bloom', grow: +$('grow').value, fuzz: +$('fuzz').value, spin: +$('spin').value };
  if ($('form').value) p.form = $('form').value;
  if ($('color').value !== '') p.color = +$('color').value;
  return p;
};
const plainName = sp => sp.label.split(' (')[0];
/** "2 roses, a sunflower and some lavender" */
const PLURAL = { lily: 'lilies', daisy: 'daisies', hibiscus: 'hibiscus', cosmos: 'cosmos', lotus: 'lotuses', "baby's breath": "sprays of baby's breath", lavender: 'lavender stems', wild: 'wild flowers' };
const MASS = { lavender: 'some lavender', "baby's breath": "some baby's breath", wild: 'a wild flower' };
function describeFlowers(list) {
  const counts = {}; list.forEach(p => { const n = plainName(species(p)).toLowerCase(); counts[n] = (counts[n] || 0) + 1; });
  const parts = Object.entries(counts).map(([n, c]) => c > 1 ? `${c} ${PLURAL[n] || n + 's'}` : MASS[n] || (/^[aeiou]/.test(n) ? 'an ' : 'a ') + n);
  return parts.length > 1 ? parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] : parts[0] || '';
}
// The colour list belongs to the species: refill it when the species changes, and go back to "from the name".
let colorsFor = null;
function fillColors() {
  const p = params(); delete p.color;
  const sp = species(p);
  if (sp.form !== colorsFor) { colorsFor = sp.form; $('color').value = ''; }
  const keep = $('color').value;
  if (!sp.colors) { $('color').innerHTML = '<option value="">Made-up colours from the name</option>'; $('color').disabled = true; return; }
  $('color').innerHTML = `<option value="">From the name (${sp.colors[sp.autoColor][0].toLowerCase()})</option>` + sp.colors.map(([l], i) => `<option value="${i}">${esc(l)}</option>`).join('');
  $('color').disabled = sp.colors.length < 2;
  $('color').value = keep !== '' && sp.colors[+keep] ? keep : '';
}
function showSpecies() {
  const sp = species(params());
  const why = !$('form').value ? ' (picked from the name)' : sp.colors && $('color').value === '' && sp.colors.length > 1 ? ' (colour from the name)' : '';
  $('form-info').textContent = `${sp.label}${sp.colors ? ', ' + sp.colorLabel.toLowerCase() : ''}${why}`;
  $('form-info').title = `Colours #${sp.baseColor.getHexString()} to #${sp.tipColor.getHexString()}`;
  $('form-info').style.setProperty('--c1', '#' + sp.baseColor.getHexString()); $('form-info').style.setProperty('--c2', '#' + sp.tipColor.getHexString());
}
let bouquet = [];

/* ---------- bouquet: stems gathered and tied, heads in a dome, paper wrap, ribbon, greenery ---------- */
const WRAPS = {
  kraft:    { label: 'Kraft paper', paper: '#b98a5c', inner: '#d6b48c', ribbon: '#7a1f2b' },
  blush:    { label: 'Blush pink', paper: '#e9b3c0', inner: '#f6d9e0', ribbon: '#a82a52' },
  ivory:    { label: 'Ivory', paper: '#e6dcc8', inner: '#f6f1e6', ribbon: '#b8913c' },
  midnight: { label: 'Midnight blue', paper: '#232a4a', inner: '#39426a', ribbon: '#d8b56a' },
  none:     { label: 'No wrap, just a ribbon', ribbon: '#8a6a4a' },
};
$('wrap').innerHTML = Object.entries(WRAPS).map(([k, w]) => `<option value="${k}">${w.label}</option>`).join('');
const paperMat = color => new THREE.MeshStandardMaterial({ color, roughness: 0.92, side: THREE.DoubleSide, emissive: color, emissiveIntensity: 0.22 });
// rough visual radius of each flower head, so big lilies do not swallow small roses in a bouquet
const HEAD = { lily: 1.35, daisy: 1.1, sunflower: 1.25, gerbera: 1.0, cosmos: 0.95, orchid: 0.8, lotus: 0.95, hibiscus: 1.1, rose: 0.8, tulip: 0.75, marigold: 0.65, carnation: 0.72, lavender: 0.55, hydrangea: 0.8, babysbreath: 0.65, wild: 1.0 };
const EDGE = new Set(['lavender', 'babysbreath']); // fillers and spikes go round the outside
/** A cone of paper around the stems: narrow at the tie, flaring out, with a soft wavy top edge. */
function paperSheet(rt, h, phiStart, phiLength, color, seed) {
  const pts = [[0.1, -0.75], [0.15, -0.35], [0.17, -0.05], [0.19, 0.05], [0.28, 0.25], [rt * 0.5, h * 0.5], [rt * 0.78, h * 0.78], [rt, h]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 72, phiStart, phiLength);
  const a = g.attributes.position, y0 = h * 0.35;
  for (let i = 0; i < a.count; i++) {
    const x = a.getX(i), y = a.getY(i), z = a.getZ(i);
    const t = Math.max(0, (y - y0) / (h - y0)), phi = Math.atan2(x, z), k = 1 + 0.07 * Math.sin(phi * 7 + seed) * t * t;
    a.setXYZ(i, x * k, y + 0.07 * Math.sin(phi * 5 + seed * 2) * t * t, z * k);
  }
  g.computeVertexNormals();
  const mesh = new THREE.Mesh(g, paperMat(color)); mesh.castShadow = true; mesh.receiveShadow = true;
  return mesh;
}
function arrange(list, wrapKey) {
  const S = 0.55, H = 2.4, n = list.length, c = n > 1 ? 0.56 * (n <= 4 ? 1.35 : 1) : 0;
  const bq = new THREE.Group();
  bq.position.set(0, 0.1, 0); bq.rotation.x = 0.22; // tie point at the origin; tip the dome toward the viewer
  const spin = new THREE.Group(); bq.add(spin); spinNode = spin; // turns around the bouquet's own axis
  // head positions: a sunflower spiral on a dome. Big focal flowers take the middle spots, fillers the edge.
  const spot = list.map((p, i) => ({ i, sp: species(p) }))
    .sort((a, b) => (EDGE.has(a.sp.form) - EDGE.has(b.sp.form)) || (HEAD[b.sp.form] - HEAD[a.sp.form]) || a.i - b.i);
  const heads = [];
  spot.forEach(({ i }, k) => {
    // two to four flowers sit side by side in a ring; more follow a sunflower spiral from the middle out
    const ring = n > 1 && n <= 4;
    const rad = ring ? c * 0.75 : k ? c * Math.sqrt(k + 0.5) : 0, a = ring ? k / n * Math.PI * 2 + Math.PI / 2 : k * GOLDEN + 0.6;
    heads[i] = new THREE.Vector3(Math.cos(a) * rad, 0, Math.sin(a) * rad);
  });
  // centre the spiral over the tie so it does not lean, then dome it, lifting the back row so it shows over the front
  const cx = heads.reduce((t, h) => t + h.x, 0) / n, cz = heads.reduce((t, h) => t + h.z, 0) / n;
  heads.forEach(h => { h.x -= cx; h.z -= cz; const rr = h.x * h.x + h.z * h.z; h.y = H - 0.16 * rr - Math.min(0, h.z) * 0.35; });
  const up = new THREE.Vector3(0, 1, 0);
  const placed = list.map((p, i) => {
    const pos = heads[i], dist = pos.length();
    const s = S * Math.min(1.3, Math.max(0.7, Math.pow(0.85 / (HEAD[species(p).form] || 1), 0.55)));
    const f = buildFlower(p, { stemLen: dist / s, straight: true, noLeaves: true }); // the stem ends at the tie
    const holder = new THREE.Group();
    holder.position.copy(pos); holder.quaternion.setFromUnitVectors(up, pos.clone().normalize()); holder.scale.setScalar(s);
    holder.add(f.group); spin.add(holder);
    return f;
  });
  // paper height stays just under the outer heads; its slope follows the stems so they stay inside
  const outer = heads.filter((_, i) => spot[0].i !== i);
  const slope = outer.length ? Math.max(...outer.map(h => Math.hypot(h.x, h.z) / h.y)) : 0.15;
  const hp = Math.min(1.15 + 0.05 * n, Math.max(0.9, outer.length ? Math.min(...outer.map(h => h.y)) - 0.35 : 1.2));
  const rt = Math.max(0.55, slope * hp * 0.95 + 0.1);
  // greenery: sprigs lean out of the paper rim between the flowers
  const K = n > 2 ? 8 : 4;
  for (let j = 0; j < K; j++) {
    const a = j / K * Math.PI * 2 + 0.3, y = hp + 0.3, rad = Math.max(0.3, (rt - 0.1) * (y / hp) * 0.92);
    const pos = new THREE.Vector3(Math.cos(a) * rad, y, Math.sin(a) * rad);
    const sprig = buildSprig(j + ':' + n, pos.length());
    sprig.position.copy(pos); sprig.quaternion.setFromUnitVectors(up, pos.clone().normalize()); spin.add(sprig);
  }
  // below the tie the stems run straight down in a tight bundle and are cut level
  const stemMat = new THREE.MeshStandardMaterial({ color: '#3f6d2c', roughness: 0.65 });
  const cut = new THREE.MeshStandardMaterial({ color: '#9bbf6a', roughness: 0.8 });
  const stems = n + K;
  for (let i = 0; i < stems; i++) {
    const rr = 0.1 * Math.sqrt((i + 0.5) / stems), a = i * GOLDEN;
    const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.9, 8), [stemMat, cut, cut]);
    cyl.position.set(Math.cos(a) * rr, -0.4, Math.sin(a) * rr); cyl.castShadow = true; spin.add(cyl);
  }
  const w = WRAPS[wrapKey] || WRAPS.kraft;
  if (w.paper) {
    spin.add(paperSheet(rt, hp * 1.05, 0, Math.PI * 2, w.inner, 1.3));                         // back, lighter inside
    const front = paperSheet(rt * 1.04, hp * 0.72, -Math.PI * 0.55, Math.PI * 1.1, w.paper, 4.1); // lower front sheet
    front.scale.set(1.035, 1, 1.035); spin.add(front);
  }
  // ribbon round the tie, with a bow at the front
  const ribbonMat = new THREE.MeshStandardMaterial({ color: w.ribbon, roughness: 0.35, metalness: 0.05 });
  const band = new THREE.Mesh(new THREE.TorusGeometry(w.paper ? 0.215 : 0.07, 0.035, 10, 48), ribbonMat);
  band.rotation.x = Math.PI / 2; band.position.y = 0.0; spin.add(band);
  const z = w.paper ? 0.23 : 0.09;
  for (const sx of [-1, 1]) {
    const loop = new THREE.Mesh(new THREE.TorusGeometry(0.11, 0.03, 8, 28), ribbonMat);
    loop.scale.set(1, 0.6, 1); loop.position.set(sx * 0.1, 0.02, z); loop.rotation.z = sx * 0.45; spin.add(loop);
    const tail = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.45, 0.012), ribbonMat);
    tail.position.set(sx * 0.07, -0.22, z + 0.01); tail.rotation.z = sx * 0.25; spin.add(tail);
  }
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.045, 12, 10), ribbonMat); knot.position.set(0, 0.02, z + 0.01); spin.add(knot);
  root.add(bq);
  return placed;
}
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

function dispose(obj) { obj.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); }); }
function rebuild(list, animate = true, asBouquet = list.length > 1) {
  scene.remove(root); dispose(root);
  root = new THREE.Group(); scene.add(root);
  if (asBouquet) flowers = arrange(list, currentWrap());
  else { const f = buildFlower(list[0]); root.add(f.group); flowers = [f]; spinNode = root; }
  controls.target.set(0, asBouquet ? 1.5 : 1.4, 0);
  const back = portrait() ? 12 : 7.4; // a tall phone screen needs more room for a wide bouquet
  if (asBouquet && camera.position.distanceTo(controls.target) < back) camera.position.sub(controls.target).setLength(back).add(controls.target); // step back so tall stems fit
  if (animate) { bloomT = 0; bloomTarget = 1; } else flowers.forEach(f => f.setBloom(1));
}
let giftWrap = null;
const currentWrap = () => giftWrap || $('wrap').value || 'kraft';
const showingBouquet = () => $('show-bq').checked && bouquet.length > 0;
function current() { return showingBouquet() ? bouquet : [params()]; }
function refresh(animate) { ['grow', 'fuzz', 'spin'].forEach(k => { $('v-' + k).textContent = $(k).value; }); fillColors(); showSpecies(); rebuild(current(), animate, showingBouquet()); updateGiftSummary(); }
$('form').innerHTML = '<option value="">Auto (from the name)</option>' + FORMS.map(f => `<option value="${f}">${esc(SPECIES[f].label)}</option>`).join('');
// changing the flower shows that flower: with "Show the whole bouquet" on, edits used to change nothing on screen
const showFlower = () => { $('show-bq').checked = false; };
$('form').onchange = () => { showFlower(); refresh(true); };
$('color').onchange = () => { showFlower(); refresh(true); };
$('wrap').onchange = () => { if (bouquet.length) $('show-bq').checked = true; refresh(false); };

/* ---------- UI ---------- */
let t;
['grow', 'fuzz', 'spin'].forEach(k => $(k).addEventListener('input', () => { showFlower(); clearTimeout(t); t = setTimeout(() => refresh(false), 60); ['grow', 'fuzz', 'spin'].forEach(x => { $('v-' + x).textContent = $(x).value; }); }));
$('name').addEventListener('input', () => { showFlower(); clearTimeout(t); t = setTimeout(() => refresh(true), 250); });
$('btn-regrow').onclick = () => refresh(true); // regrows whatever is on screen: the flower or the whole bouquet
const SYL = ['ro', 'sa', 'li', 'mi', 'ka', 'na', 'vel', 'or', 'an', 'ta', 'zu', 'ri', 'el', 'lo', 'ma', 'phi', 'ne', 'sol'];
$('btn-dice').onclick = () => { let n = ''; const L = 2 + Math.floor(Math.random() * 2); for (let i = 0; i < L; i++) n += SYL[Math.floor(Math.random() * SYL.length)]; $('name').value = n[0].toUpperCase() + n.slice(1); showFlower(); refresh(true); };
$('show-bq').onchange = () => refresh(true);

const chipInner = p => { const sp = species(p); return `<span class="dot" style="background:#${sp.baseColor.clone().lerp(sp.tipColor, 0.6).getHexString()}"></span>${esc(p.name)} <small class="muted">${esc((sp.colors && sp.colors.length > 1 ? sp.colorLabel + ' ' : '') + plainName(sp)).toLowerCase()}</small>`; };
function renderChips() {
  $('show-bq').disabled = !bouquet.length;
  $('bq-count').textContent = bouquet.length ? `(${bouquet.length}/13)` : '';
  $('bouquet').innerHTML = bouquet.map((p, i) => `<span class="chip" data-load="${i}" tabindex="0" role="button" aria-label="Show ${esc(p.name)}">${chipInner(p)}<button data-rm="${i}" title="Remove" aria-label="Remove ${esc(p.name)} from the bouquet">&times;</button></span>`).join('') || '<small class="muted">Add up to 13 flowers. Mix types: a sunflower, two roses, some lavender.</small>';
  const saved = getSaved();
  $('saved').innerHTML = saved.map((p, i) => `<span class="chip" data-saved="${i}" tabindex="0" role="button" aria-label="Grow saved flower ${esc(p.name)}">${chipInner(p)}<button data-unsave="${i}" title="Forget" aria-label="Forget saved flower ${esc(p.name)}">&times;</button></span>`).join('') || '<small class="muted">Saved flowers regrow exactly.</small>';
  updateGiftSummary();
}
// what the gift link will hold, so you know before you send it
function updateGiftSummary() {
  const list = bouquet.length ? bouquet : [params()];
  const what = describeFlowers(list);
  const signed = $('g-sign').checked && $('g-from').value.trim();
  $('g-summary').textContent = `The link holds ${bouquet.length ? `${bouquet.length} flower${bouquet.length > 1 ? 's' : ''} (${what})` : `one flower (${what})`}, the wrap and your note. ${signed ? 'It is signed with your name.' : 'It does not say who sent it.'} It blooms when they open it; no sign-up needed.`;
  const n = $('g-msg').value.length; $('g-count').textContent = n ? `${n}/300` : '';
}
$('g-msg').addEventListener('input', updateGiftSummary);
$('g-from').addEventListener('input', updateGiftSummary);
// anonymous by default: the sender's name goes in only when they tick "Sign it"
$('g-sign').onchange = () => { $('g-from-row').classList.toggle('hidden', !$('g-sign').checked); if ($('g-sign').checked) $('g-from').focus(); updateGiftSummary(); };
const getSaved = () => { try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch { return []; } };
const setParams = p => {
  $('name').value = p.name; $('grow').value = p.grow; $('fuzz').value = p.fuzz; $('spin').value = p.spin; $('form').value = p.form || '';
  fillColors(); $('color').value = p.color == null ? '' : String(p.color); if ($('color').selectedIndex < 0) $('color').value = '';
};
// the bouquet is kept between visits
const BQ_KEY = 'bloom.bouquet', SAMPLE_KEY = 'bloom.sampleLoaded';
const saveBouquet = () => { $('bq-note').classList.add('hidden'); try { localStorage.setItem(BQ_KEY, JSON.stringify(bouquet)); } catch {} };
$('btn-add').onclick = () => { if (bouquet.length >= 13) return toast('Bouquet is full (13).'); bouquet.push(params()); saveBouquet(); $('show-bq').checked = true; renderChips(); refresh(true); };
// clearing or removing can be undone from the toast
const restoreBouquet = old => () => { bouquet = old; saveBouquet(); $('show-bq').checked = true; renderChips(); refresh(false); };
$('btn-clear-bq').onclick = () => { if (!bouquet.length) return; const old = bouquet.slice(); bouquet = []; saveBouquet(); $('show-bq').checked = false; renderChips(); refresh(true); toast('Bouquet cleared', { action: 'Undo', onAction: restoreBouquet(old) }); };
const sameFlower = (a, b) => ['name', 'grow', 'fuzz', 'spin', 'form', 'color'].every(k => (a[k] ?? null) === (b[k] ?? null));
$('btn-save').onclick = () => {
  const p = params(), s = getSaved();
  if (s.some(x => sameFlower(x, p))) return toast(p.name + ' is already in Saved flowers.');
  s.unshift(p); localStorage.setItem(SAVED_KEY, JSON.stringify(s.slice(0, 40))); renderChips(); toast('Saved ' + p.name);
};
document.addEventListener('click', e => {
  const d = e.target.dataset;
  if (d.rm != null) { e.stopPropagation(); const old = bouquet.slice(), gone = bouquet.splice(+d.rm, 1)[0]; saveBouquet(); renderChips(); refresh(false); toast(`Removed ${gone.name}`, { action: 'Undo', onAction: restoreBouquet(old) }); return; }
  if (d.unsave != null) { e.stopPropagation(); const s = getSaved(); s.splice(+d.unsave, 1); localStorage.setItem(SAVED_KEY, JSON.stringify(s)); renderChips(); return; }
  const chip = e.target.closest('[data-load],[data-saved]');
  if (chip) { const p = chip.dataset.load != null ? bouquet[+chip.dataset.load] : getSaved()[+chip.dataset.saved]; setParams(p); $('show-bq').checked = false; refresh(true); }
});
// chips work from the keyboard too
document.addEventListener('keydown', e => {
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches && e.target.matches('.chip[data-load],.chip[data-saved]')) { e.preventDefault(); e.target.click(); }
});

/* ---------- gift links ---------- */
// Short links: the bouquet is packed into a few bytes in the fragment (giftcode.js). No sender unless they sign it.
function giftData() {
  return { flowers: bouquet.length ? bouquet : [params()], wrap: currentWrap(), to: $('g-to').value.trim(), msg: $('g-msg').value.trim(),
    from: $('g-sign').checked ? $('g-from').value.trim() : '' };
}
// the page's own address without ?query (a one-flower deep link) or index.html, so the link stays short
function baseUrl() {
  const path = location.protocol.startsWith('http') ? location.pathname.replace(/index\.html$/, '') : location.pathname;
  return (location.origin && location.origin !== 'null' ? location.origin : location.protocol + '//') + path;
}
const giftUrl = () => baseUrl() + '#' + Gift.encode(giftData());
const giftTitle = to => to ? `A bouquet for ${to}` : 'A bouquet for you';
$('btn-gift').onclick = async () => {
  const url = giftUrl();
  try { await navigator.clipboard.writeText(url); toast(`Gift link copied (${url.length} characters). Paste it anywhere.`); } catch { showLink(url); }
};
// copy was refused (and native prompt() is blocked inside Claude): show the link to copy by hand
function showLink(url) {
  const d = document.createElement('dialog'); d.className = 'fp-confirm';
  d.innerHTML = '<p>Copy this link</p><input readonly style="width:100%"><div class="row"><button type="button" class="primary">Done</button></div>';
  const i = d.querySelector('input'); i.value = url;
  d.querySelector('button').onclick = () => d.close(); d.addEventListener('close', () => d.remove());
  document.body.appendChild(d); d.showModal(); i.focus(); i.select();
}
// phones: send it straight from the share sheet (shown only where the browser has one)
if (navigator.share && !window.claude) $('btn-share').classList.remove('hidden');
$('btn-share').onclick = async () => {
  const g = giftData();
  try {
    await navigator.share({ title: giftTitle(g.to), text: g.from ? `${g.from} grew you a bouquet.` : 'A bouquet, grown just for you.', url: giftUrl() });
    toast('Gift link shared.');
  } catch (e) { if (e && e.name !== 'AbortError') $('btn-gift').click(); }
};
// inside Claude new windows are blocked, so the preview plays right here
$('btn-preview').onclick = () => { if (window.claude) openGift(giftData()); else open(giftUrl(), '_blank'); };

function openGift(g) {
  document.body.classList.add('gift-mode'); fit(); // no panel in a gift: centre the bouquet again
  const list = g.flowers;
  giftWrap = WRAPS[g.wrap] ? g.wrap : 'kraft';
  rebuild(list, false, true); flowers.forEach(f => f.setBloom(0)); bloomT = 0; bloomTarget = 0;
  $('gift').classList.remove('hidden');
  // titled for the person it is for; the sender shows only when they signed it
  $('gift-from').textContent = g.from ? `From ${g.from}` : 'Grown and gathered with care';
  $('gift-to').textContent = giftTitle(g.to);
  document.title = giftTitle(g.to) + ' - Bloom';
  // what is inside: "2 roses, a sunflower and some lavender"
  const inside = describeFlowers(list);
  $('btn-open').onclick = () => {
    bloomTarget = 1; autoSpin = 0.25;
    $('btn-open').classList.add('hidden'); $('gift').classList.add('opened');
    setTimeout(() => {
      $('gift-msg').textContent = g.msg || ''; $('gift-msg').classList.toggle('hidden', !g.msg);
      $('gift-list').textContent = `Inside: ${inside}.`; $('gift-list').classList.remove('hidden');
      $('gift-actions').classList.remove('hidden');
    }, 2200);
  };
  $('btn-replay').onclick = () => { flowers.forEach(f => f.setBloom(0)); bloomT = 0; bloomTarget = 1; };
  // the person who got the gift can grow one back (the app opens without the gift)
  $('btn-own').onclick = () => { location.href = baseUrl(); };
}
// pasting another gift link into the same tab only changes the hash: load it properly
addEventListener('hashchange', () => { if (Gift.isGift(location.hash) || document.body.classList.contains('gift-mode')) location.reload(); });

/* ---------- export ---------- */
const fileName = () => (showingBouquet() ? 'bouquet' : params().name || 'bloom').replace(/[\/:*?"<>|]+/g, '').trim() || 'bloom';
$('btn-png').onclick = () => { renderer.render(scene, camera); renderer.domElement.toBlob(b => { if (b) { download(fileName() + '.png', b); toast('Picture saved'); } else toast('Could not make the picture.'); }, 'image/png'); };
$('btn-video').onclick = () => {
  if (!window.MediaRecorder) return toast('This browser cannot record video.');
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  if (!type || !renderer.domElement.captureStream) return toast('This browser cannot record video. Try Chrome, Edge or Firefox, or save a picture.');
  const stream = renderer.domElement.captureStream(30);
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6e6 });
  const chunks = []; rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => { download(fileName() + (type.includes('mp4') ? '.mp4' : '.webm'), new Blob(chunks, { type })); $('btn-video').disabled = false; toast('Video saved'); };
  flowers.forEach(f => f.setBloom(0)); bloomT = 0; bloomTarget = 1; autoSpin = 1.05; // one full turn in ~6s
  $('btn-video').disabled = true; toast('Recording 6 seconds...');
  rec.start(); setTimeout(() => { rec.stop(); autoSpin = 0; }, 6000);
};

/* ---------- loop ---------- */
const clock = new THREE.Clock();
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
function loop() {
  const dt = clock.getDelta();
  if (bloomT !== bloomTarget) {
    bloomT += Math.sign(bloomTarget - bloomT) * dt / 2.2;
    if (Math.abs(bloomT - bloomTarget) < 0.01) bloomT = bloomTarget;
    flowers.forEach(f => f.setBloom(bloomT));
  }
  if (autoSpin && spinNode) spinNode.rotation.y += autoSpin * dt;
  if (!calm) { // reduced motion: the pollen stays still
    const pp = pollenGeo.attributes.position.array;
    for (let i = 0; i < POLLEN; i++) { pp[i * 3 + 1] += dt * 0.08; pp[i * 3] += Math.sin(clock.elapsedTime * 0.3 + i) * dt * 0.05; if (pp[i * 3 + 1] > 5) pp[i * 3 + 1] = -1; }
    pollenGeo.attributes.position.needsUpdate = true;
  }
  root.children.forEach((c, i) => { c.rotation.y += Math.sin(clock.elapsedTime * 0.6 + i) * 0.0008; }); // gentle sway
  controls.update(); renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

/* ---------- boot ---------- */
// First visit: a sample bouquet and a few saved flowers, so there is something to look at and play with.
// Loaded once (flagged), so clearing them does not bring them back.
const SAMPLE_BOUQUET = [
  { name: 'Maa', grow: 6, fuzz: 2, spin: 3, form: 'sunflower', color: 0 },
  { name: 'Ria', grow: 5, fuzz: 2, spin: 3, form: 'rose', color: 0 },
  { name: 'Anu', grow: 5, fuzz: 2, spin: 3, form: 'rose', color: 1 },
  { name: 'Kabir', grow: 5, fuzz: 2, spin: 3, form: 'tulip', color: 1 },
  { name: 'Meera', grow: 5, fuzz: 2, spin: 3, form: 'hydrangea', color: 0 },
  { name: 'Diya', grow: 5, fuzz: 2, spin: 3, form: 'lily', color: 0 },
  { name: 'Ishaan', grow: 5, fuzz: 2, spin: 3, form: 'lavender' },
  { name: 'Tara', grow: 5, fuzz: 2, spin: 3, form: 'babysbreath', color: 0 },
];
const SAMPLE_SAVED = [
  { name: 'Nani', grow: 6, fuzz: 2, spin: 3, form: 'lotus', color: 0 },
  { name: 'Zoya', grow: 5, fuzz: 3, spin: 4, form: 'orchid', color: 0 },
  { name: 'Arjun', grow: 5, fuzz: 2, spin: 3, form: 'gerbera', color: 0 },
  { name: 'Sana', grow: 5, fuzz: 2, spin: 3, form: 'cosmos', color: 0 },
  { name: 'Veer', grow: 6, fuzz: 2, spin: 3, form: 'hibiscus', color: 0 },
];
let firstVisit = false;
try {
  if (!localStorage.getItem(SAMPLE_KEY)) {
    firstVisit = true;
    if (!localStorage.getItem(BQ_KEY)) localStorage.setItem(BQ_KEY, JSON.stringify(SAMPLE_BOUQUET));
    if (!getSaved().length) localStorage.setItem(SAVED_KEY, JSON.stringify(SAMPLE_SAVED));
    localStorage.setItem(SAMPLE_KEY, '1');
  }
  bouquet = (JSON.parse(localStorage.getItem(BQ_KEY)) || []).slice(0, 13);
} catch { bouquet = []; }
if (bouquet.length) $('show-bq').checked = true;
if (firstVisit) $('bq-note').classList.remove('hidden');
renderChips();
// deep link to one flower: ?name=Ria&form=lily&grow=6
{ const q = new URLSearchParams(location.search); if (q.get('name')) setParams({ name: q.get('name'), grow: +q.get('grow') || 5, fuzz: q.has('fuzz') ? +q.get('fuzz') : 2, spin: q.has('spin') ? +q.get('spin') : 3, form: FORMS.includes(q.get('form')) ? q.get('form') : '', color: q.has('color') ? +q.get('color') : null }); showFlower(); }
let gift = null, giftBroken = false;
try { gift = Gift.decode(location.hash); } catch { giftBroken = true; }
if (gift) openGift(gift);
else { if (giftBroken) toast('That gift link looks broken. It may have been cut short when it was pasted.'); refresh(true); }
loop();
window.__bloomReady = true; $('boot').remove();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
