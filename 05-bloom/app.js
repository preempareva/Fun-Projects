/* Bloom app: scene, controls, bouquet, gift links, PNG/video export. */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { buildFlower, species } from './flower.js';

const $ = id => document.getElementById(id);
const { toast, download, esc } = window.FP;
const SAVED_KEY = 'bloom.saved';

/* ---------- scene ---------- */
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(Math.min(2, devicePixelRatio));
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
$('stage').appendChild(renderer.domElement);
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0d0b12');
scene.fog = new THREE.Fog('#0d0b12', 9, 22);
const camera = new THREE.PerspectiveCamera(40, innerWidth / innerHeight, 0.1, 100);
camera.position.set(0, 2.4, 6.2);
const controls = new OrbitControls(camera, renderer.domElement);
controls.target.set(0, 1.4, 0); controls.enableDamping = true; controls.minDistance = 2.5; controls.maxDistance = 14;
scene.add(new THREE.HemisphereLight('#fff4f8', '#2a2040', 1.1));
const key = new THREE.DirectionalLight('#ffffff', 2.2); key.position.set(3, 6, 4); scene.add(key);
const rim = new THREE.DirectionalLight('#9fb8ff', 1.2); rim.position.set(-4, 2, -5); scene.add(rim);
const ground = new THREE.Mesh(new THREE.CircleGeometry(6, 64), new THREE.MeshStandardMaterial({ color: '#16121e', roughness: 1 }));
ground.rotation.x = -Math.PI / 2; ground.position.y = -1.2; scene.add(ground);
addEventListener('resize', () => { camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); renderer.setSize(innerWidth, innerHeight); });

let root = new THREE.Group(); scene.add(root);
let flowers = []; // {group, setBloom}
let bloomT = 1, bloomTarget = 1, autoSpin = 0;

/* ---------- state ---------- */
const params = () => ({ name: $('name').value.trim() || 'Bloom', grow: +$('grow').value, fuzz: +$('fuzz').value, spin: +$('spin').value });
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
function refresh(animate) { ['grow', 'fuzz', 'spin'].forEach(k => { $('v-' + k).textContent = $(k).value; }); rebuild(current(), animate); }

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
const setParams = p => { $('name').value = p.name; $('grow').value = p.grow; $('fuzz').value = p.fuzz; $('spin').value = p.spin; };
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
  return { f: list.map(p => [p.name, p.grow, p.fuzz, p.spin]), to: $('g-to').value.trim(), msg: $('g-msg').value.trim(), from: $('g-from').value.trim() };
}
const giftUrl = () => location.href.split('#')[0] + '#g=' + b64u(JSON.stringify(giftPayload()));
$('btn-gift').onclick = async () => { const url = giftUrl(); try { await navigator.clipboard.writeText(url); toast('Gift link copied. Paste it anywhere.'); } catch { prompt('Copy this link', url); } };
$('btn-preview').onclick = () => { open(giftUrl(), '_blank'); };

function openGift(g) {
  document.body.classList.add('gift-mode');
  const list = g.f.map(([name, grow, fuzz, spin]) => ({ name, grow, fuzz, spin }));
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
  root.children.forEach((c, i) => { c.rotation.y += Math.sin(clock.elapsedTime * 0.6 + i) * 0.0008; }); // gentle sway
  controls.update(); renderer.render(scene, camera);
  requestAnimationFrame(loop);
}

/* ---------- boot ---------- */
renderChips();
const m = location.hash.match(/#g=([\w-]+)/);
if (m) { try { openGift(JSON.parse(unb64u(m[1]))); } catch { toast('That gift link looks broken.'); refresh(true); } }
else refresh(true);
loop();
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js');
