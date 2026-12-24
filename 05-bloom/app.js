/* Bloom app: scene, controls, bouquet, gift links, PNG/video export. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildFlower, species, FORMS } from './flower.js';

const $ = id => document.getElementById(id);
const { toast, download, esc } = window.FP;
// someone opening a gift link should see the gift, not instructions
if (!/[#&]g=/.test(location.hash)) window.FP.help({ key: 'bloom', title: 'How Bloom works', steps: [
  'Type a name. A 3D flower grows from it; the same name always grows the same flower.',
  'Press "Add to bouquet". Change the name and add more, up to 13.',
  'Under "Send it as a gift", write who it is for and press "Copy gift link". Send the link: it opens and blooms for them.'],
  note: 'Drag the flower to turn it, scroll to zoom.' });
const SAVED_KEY = 'bloom.saved';

/* ---------- scene ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
// soft gradient sky drawn once to a canvas
const sky = document.createElement('canvas'); sky.width = 16; sky.height = 512;
{ const g = sky.getContext('2d'), gr = g.createLinearGradient(0, 0, 0, 512); gr.addColorStop(0, '#1b1430'); gr.addColorStop(0.55, '#120e1c'); gr.addColorStop(1, '#0a0810'); g.fillStyle = gr; g.fillRect(0, 0, 16, 512); }
const skyTex = new THREE.CanvasTexture(sky); skyTex.colorSpace = THREE.SRGBColorSpace;
scene.background = skyTex;
scene.fog = new THREE.Fog('#100c18', 10, 24);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 2.4, 6.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.4, 0); controls.enableDamping = true; controls.minDistance = 2.5; controls.maxDistance = 14;
scene.add(new THREE.HemisphereLight('#fff4f8', '#2a2040', 1.0));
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
// On a portrait phone the panel covers the lower half: draw the flower higher and a little smaller.
const portrait = () => innerWidth < 760 && innerHeight > innerWidth;
function fit() {
  const W = innerWidth, H = innerHeight;
  camera.aspect = W / H;
  if (portrait()) camera.setViewOffset(W, H, 0, H * 0.22, W, H); else camera.clearViewOffset();
  camera.updateProjectionMatrix(); renderer.setSize(W, H);
}
if (portrait()) camera.position.set(0, 2.6, 8.2);
fit();
addEventListener('resize', fit);

let root = new THREE.Group(); scene.add(root);
let flowers = []; // {group, setBloom}
let bloomT = 1, bloomTarget = 1, autoSpin = 0;

/* ---------- state ---------- */
const params = () => { const p = { name: $('name').value.trim() || 'Bloom', grow: +$('grow').value, fuzz: +$('fuzz').value, spin: +$('spin').value }; if ($('form').value) p.form = $('form').value; return p; };
function showSpecies() {
  const sp = species(params());
  $('form-info').textContent = `${sp.form[0].toUpperCase() + sp.form.slice(1)}${$('form').value ? '' : ', picked from the name'}`;
  $('form-info').title = `Colours #${sp.baseColor.getHexString()} to #${sp.tipColor.getHexString()}`;
  $('form-info').style.setProperty('--c1', '#' + sp.baseColor.getHexString()); $('form-info').style.setProperty('--c2', '#' + sp.tipColor.getHexString());
}
let bouquet = [];

function dispose(obj) { obj.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) [].concat(o.material).forEach(m => m.dispose()); }); }
function rebuild(list, animate = true) {
  scene.remove(root); dispose(root);
  root = new THREE.Group(); scene.add(root);
  flowers = list.map((p, i) => {
    const f = buildFlower(p);
    if (list.length > 1) {
      // arrange in a loose cone, tallest in the middle
      const ring = i === 0 ? 0 : 1 + Math.floor((i - 1) / 6), k = i === 0 ? 0 : (i - 1) % 6;
      const ang = k / 6 * Math.PI * 2 + ring * 0.5, rad = ring * 0.45;
      const holder = new THREE.Group();
      holder.position.set(Math.cos(ang) * rad, -ring * 0.35, Math.sin(ang) * rad);
      holder.rotation.z = -Math.cos(ang) * ring * 0.18; holder.rotation.x = Math.sin(ang) * ring * 0.18;
      holder.add(f.group); root.add(holder);
    } else root.add(f.group);
    return f;
  });
  if (animate) { bloomT = 0; bloomTarget = 1; } else flowers.forEach(f => f.setBloom(1));
}
function current() { return $('show-bq').checked && bouquet.length ? bouquet : [params()]; }
function refresh(animate) { ['grow', 'fuzz', 'spin'].forEach(k => { $('v-' + k).textContent = $(k).value; }); showSpecies(); rebuild(current(), animate); }
$('form').innerHTML = '<option value="">Auto (from the name)</option>' + FORMS.map(f => `<option value="${f}">${f[0].toUpperCase() + f.slice(1)}</option>`).join('');
$('form').onchange = () => refresh(true);

/* ---------- UI ---------- */
let t;
['grow', 'fuzz', 'spin'].forEach(k => $(k).addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => refresh(false), 60); ['grow', 'fuzz', 'spin'].forEach(x => { $('v-' + x).textContent = $(x).value; }); }));
$('name').addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => refresh(true), 250); });
$('btn-regrow').onclick = () => refresh(true);
const SYL = ['ro', 'sa', 'li', 'mi', 'ka', 'na', 'vel', 'or', 'an', 'ta', 'zu', 'ri', 'el', 'lo', 'ma', 'phi', 'ne', 'sol'];
$('btn-dice').onclick = () => { let n = ''; const L = 2 + Math.floor(Math.random() * 2); for (let i = 0; i < L; i++) n += SYL[Math.floor(Math.random() * SYL.length)]; $('name').value = n[0].toUpperCase() + n.slice(1); refresh(true); };
$('show-bq').onchange = () => refresh(true);

const colorOf = p => '#' + species(p).baseColor.getHexString();
function renderChips() {
  $('bq-count').textContent = bouquet.length ? `(${bouquet.length}/13)` : '';
  $('bouquet').innerHTML = bouquet.map((p, i) => `<span class="chip" data-load="${i}"><span class="dot" style="background:${colorOf(p)}"></span>${esc(p.name)}<button data-rm="${i}" title="Remove">&times;</button></span>`).join('') || '<small class="muted">Add up to 13 flowers.</small>';
  const saved = getSaved();
  $('saved').innerHTML = saved.map((p, i) => `<span class="chip" data-saved="${i}"><span class="dot" style="background:${colorOf(p)}"></span>${esc(p.name)}<button data-unsave="${i}">&times;</button></span>`).join('') || '<small class="muted">Saved flowers regrow exactly.</small>';
}
const getSaved = () => { try { return JSON.parse(localStorage.getItem(SAVED_KEY)) || []; } catch { return []; } };
const setParams = p => { $('name').value = p.name; $('grow').value = p.grow; $('fuzz').value = p.fuzz; $('spin').value = p.spin; $('form').value = p.form || ''; };
$('btn-add').onclick = () => { if (bouquet.length >= 13) return toast('Bouquet is full (13).'); bouquet.push(params()); $('show-bq').checked = true; renderChips(); refresh(true); };
$('btn-save').onclick = () => { const s = getSaved(); s.unshift(params()); localStorage.setItem(SAVED_KEY, JSON.stringify(s.slice(0, 40))); renderChips(); toast('Saved ' + params().name); };
document.addEventListener('click', e => {
  const d = e.target.dataset;
  if (d.rm != null) { e.stopPropagation(); bouquet.splice(+d.rm, 1); renderChips(); refresh(false); return; }
  if (d.unsave != null) { e.stopPropagation(); const s = getSaved(); s.splice(+d.unsave, 1); localStorage.setItem(SAVED_KEY, JSON.stringify(s)); renderChips(); return; }
  const chip = e.target.closest('[data-load],[data-saved]');
  if (chip) { const p = chip.dataset.load != null ? bouquet[+chip.dataset.load] : getSaved()[+chip.dataset.saved]; setParams(p); $('show-bq').checked = false; refresh(true); }
});

/* ---------- gift links ---------- */
const b64u = s => { const bytes = new TextEncoder().encode(s); let bin = ''; bytes.forEach(b => { bin += String.fromCharCode(b); }); return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
const unb64u = s => { const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/')); return new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))); };
function giftPayload() {
  const list = bouquet.length ? bouquet : [params()];
  return { f: list.map(p => p.form ? [p.name, p.grow, p.fuzz, p.spin, p.form] : [p.name, p.grow, p.fuzz, p.spin]), to: $('g-to').value.trim(), msg: $('g-msg').value.trim(), from: $('g-from').value.trim() };
}
const giftUrl = () => location.href.split('#')[0] + '#g=' + b64u(JSON.stringify(giftPayload()));
$('btn-gift').onclick = async () => { const url = giftUrl(); try { await navigator.clipboard.writeText(url); toast('Gift link copied. Paste it anywhere.'); } catch { showLink(url); } };
// copy was refused (and native prompt() is blocked inside Claude): show the link to copy by hand
function showLink(url) {
  const d = document.createElement('dialog'); d.className = 'fp-confirm';
  d.innerHTML = '<p>Copy this link</p><input readonly style="width:100%"><div class="row"><button type="button" class="primary">Done</button></div>';
  const i = d.querySelector('input'); i.value = url;
  d.querySelector('button').onclick = () => d.close(); d.addEventListener('close', () => d.remove());
  document.body.appendChild(d); d.showModal(); i.focus(); i.select();
}
// inside Claude new windows are blocked, so the preview plays right here
$('btn-preview').onclick = () => { if (window.claude) openGift(giftPayload()); else open(giftUrl(), '_blank'); };

function openGift(g) {
  document.body.classList.add('gift-mode');
  const list = g.f.map(([name, grow, fuzz, spin, form]) => ({ name, grow, fuzz, spin, form }));
  rebuild(list, false); flowers.forEach(f => f.setBloom(0)); bloomT = 0; bloomTarget = 0;
  $('gift').classList.remove('hidden');
  $('gift-from').textContent = g.from ? `A bouquet from ${g.from}` : 'Someone grew you a bouquet';
  $('gift-to').textContent = g.to ? `For ${g.to}` : 'For you';
  $('btn-open').onclick = () => {
    bloomTarget = 1; autoSpin = 0.25;
    $('btn-open').classList.add('hidden'); $('gift').classList.add('opened');
    setTimeout(() => { $('gift-msg').textContent = g.msg || ''; $('gift-msg').classList.toggle('hidden', !g.msg); $('gift-make').classList.remove('hidden'); }, 2200);
  };
  $('gift-make').onclick = e => { e.preventDefault(); location.href = location.href.split('#')[0]; };
}

/* ---------- export ---------- */
$('btn-png').onclick = () => { renderer.render(scene, camera); renderer.domElement.toBlob(b => download((params().name || 'bloom') + '.png', b), 'image/png'); };
$('btn-video').onclick = () => {
  if (!window.MediaRecorder) return toast('This browser cannot record video.');
  const stream = renderer.domElement.captureStream(30);
  const type = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm', 'video/mp4'].find(t => MediaRecorder.isTypeSupported(t));
  const rec = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 6e6 });
  const chunks = []; rec.ondataavailable = e => chunks.push(e.data);
  rec.onstop = () => { download((params().name || 'bloom') + (type.includes('mp4') ? '.mp4' : '.webm'), new Blob(chunks, { type })); $('btn-video').disabled = false; toast('Video saved'); };
  flowers.forEach(f => f.setBloom(0)); bloomT = 0; bloomTarget = 1; autoSpin = 1.05; // one full turn in ~6s
  $('btn-video').disabled = true; toast('Recording 6 seconds...');
  rec.start(); setTimeout(() => { rec.stop(); autoSpin = 0; }, 6000);
};

/* ---------- loop ---------- */
const clock = new THREE.Clock();
function loop() {
  const dt = clock.getDelta();
  if (bloomT !== bloomTarget) {
    bloomT += Math.sign(bloomTarget - bloomT) * dt / 2.2;
    if (Math.abs(bloomT - bloomTarget) < 0.01) bloomT = bloomTarget;
    flowers.forEach(f => f.setBloom(bloomT));
  }
  if (autoSpin) root.rotation.y += autoSpin * dt;
  const pp = pollenGeo.attributes.position.array;
  for (let i = 0; i < POLLEN; i++) { pp[i * 3 + 1] += dt * 0.08; pp[i * 3] += Math.sin(clock.elapsedTime * 0.3 + i) * dt * 0.05; if (pp[i * 3 + 1] > 5) pp[i * 3 + 1] = -1; }
  pollenGeo.attributes.position.needsUpdate = true;
  root.children.forEach((c, i) => { c.rotation.y += Math.sin(clock.elapsedTime * 0.6 + i) * 0.0008; }); // gentle sway
  controls.update(); renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

/* ---------- boot ---------- */
renderChips();
// deep link to one flower: ?name=Ria&form=lily&grow=6
{ const q = new URLSearchParams(location.search); if (q.get('name')) setParams({ name: q.get('name'), grow: +q.get('grow') || 5, fuzz: q.has('fuzz') ? +q.get('fuzz') : 2, spin: q.has('spin') ? +q.get('spin') : 3, form: FORMS.includes(q.get('form')) ? q.get('form') : '' }); }
const m = location.hash.match(/#g=([\w-]+)/);
if (m) { try { openGift(JSON.parse(unb64u(m[1]))); } catch { toast('That gift link looks broken.'); refresh(true); } }
else refresh(true);
loop();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
