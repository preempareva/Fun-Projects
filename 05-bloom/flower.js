/*
 * Procedural flower builder. Same name + settings always gives the same flower.
 * Petals are parametric surfaces placed by phyllotaxis (golden angle) or in even whorls;
 * the centre is a phyllotaxis seed head; the stem is a tube with leaves.
 */
import * as THREE from 'three';

export function hashString(s) {
  let h = 1779033703 ^ s.length;
  for (let i = 0; i < s.length; i++) { h = Math.imul(h ^ s.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return () => { h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909); return (h ^= h >>> 16) >>> 0; };
}
export function rng(seedStr) {
  let a = hashString(seedStr)();
  return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const GOLDEN = Math.PI * (3 - Math.sqrt(5));

/** Derive a species from the name, then let the sliders shape it. */
export function species(p) {
  const r = rng((p.name || 'bloom').trim().toLowerCase());
  const hue = r();
  const palettes = [
    () => [hue, 0.75, 0.62, (hue + 0.05) % 1, 0.85, 0.82],
    () => [hue, 0.6, 0.45, (hue + 0.5) % 1, 0.7, 0.85],
    () => [hue, 0.9, 0.55, hue, 0.4, 0.95],
    () => [hue, 0.55, 0.35, (hue + 0.12) % 1, 0.9, 0.7],
  ];
  const pal = palettes[Math.floor(r() * palettes.length)]();
  return {
    r,
    whorl: r() < 0.45,                         // even rings vs spiral packing
    basePetals: 5 + Math.floor(r() * 9),
    petalLen: 0.9 + r() * 0.8,
    petalWid: 0.25 + r() * 0.35,
    tipShape: r(),                             // 0 round .. 1 pointed
    cup: 0.1 + r() * 0.5,
    curl: -0.2 + r() * 0.9,
    notch: r() < 0.3,
    baseColor: new THREE.Color().setHSL(pal[0], pal[1], pal[2]),
    tipColor: new THREE.Color().setHSL(pal[3], pal[4], pal[5]),
    centerColor: new THREE.Color().setHSL((hue + 0.15 + r() * 0.1) % 1, 0.8, 0.25 + r() * 0.3),
    centerSize: 0.18 + r() * 0.22,
    stemColor: new THREE.Color().setHSL(0.27 + r() * 0.08, 0.5, 0.25 + r() * 0.1),
    leaves: 1 + Math.floor(r() * 3),
  };
}

function petalGeometry(sp, len, wid, fuzz, r, segU = 18, segV = 10) {
  const pos = [], col = [], idx = [];
  const jitter = () => (r() - 0.5) * fuzz * 0.06;
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    // width profile: round or pointed tip, optional notch
    let w = Math.pow(Math.sin(Math.PI * Math.min(1, u * (1 + sp.tipShape * 0.15))), 0.7 + sp.tipShape) * wid;
    for (let j = 0; j <= segV; j++) {
      const v = j / segV * 2 - 1;
      let y = u * len;
      if (sp.notch && u > 0.85) y -= (1 - Math.abs(v)) * 0.08 * len * (u - 0.85) / 0.15;
      const x = v * w;
      const z = sp.curl * u * u * len + sp.cup * v * v * w + Math.sin(u * 9 + v * 3) * fuzz * 0.015;
      pos.push(x + jitter(), y + jitter(), z + jitter());
      const c = sp.baseColor.clone().lerp(sp.tipColor, Math.pow(u, 0.8));
      const vein = 1 - 0.12 * Math.exp(-v * v * 40);
      col.push(c.r * vein, c.g * vein, c.b * vein);
    }
  }
  for (let i = 0; i < segU; i++) for (let j = 0; j < segV; j++) {
    const a = i * (segV + 1) + j, b = a + segV + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/**
 * Build one flower. params: {name, grow 1-10, fuzz 0-10, spin 0-10}
 * Returns {group, setBloom(t)} where t in 0..1 animates opening and stem growth.
 */
export function buildFlower(params) {
  const sp = species(params);
  const r = sp.r;
  const grow = params.grow ?? 5, fuzz = params.fuzz ?? 2, spin = params.spin ?? 3;
  const group = new THREE.Group();
  const head = new THREE.Group();
  const petalMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.55, metalness: 0.02 });

  const layers = Math.max(1, Math.round(1 + grow / 2.2));
  const petals = [];
  let k = 0;
  for (let L = 0; L < layers; L++) {
    const outer = 1 - L / Math.max(1, layers);           // 1 = outermost
    const n = sp.whorl ? sp.basePetals + L % 2 : Math.round(sp.basePetals * (1 + grow / 6));
    const count = sp.whorl ? n : Math.ceil(n / layers);
    for (let i = 0; i < count; i++) {
      const len = sp.petalLen * (0.55 + 0.45 * outer) * (1 + (r() - 0.5) * fuzz * 0.05);
      const wid = sp.petalWid * (0.7 + 0.3 * outer) * (1 + (r() - 0.5) * fuzz * 0.05);
      const geo = petalGeometry(sp, len, wid, fuzz, r);
      const mesh = new THREE.Mesh(geo, petalMat);
      const pivot = new THREE.Group();
      pivot.rotation.order = 'YXZ'; // tilt outward first, then turn around the stem
      const angle = sp.whorl ? (i / count) * Math.PI * 2 + L * (Math.PI / count) + L * spin * 0.08 : k * GOLDEN + spin * 0.02 * k;
      const openTilt = (0.25 + 1.25 * outer) * (0.85 + (r() - 0.5) * fuzz * 0.04);
      pivot.rotation.y = angle;
      mesh.rotation.z = (spin - 5) * 0.03 + (r() - 0.5) * fuzz * 0.02; // roll
      pivot.add(mesh);
      pivot.userData = { openTilt, closedTilt: 0.05 };
      pivot.rotation.x = openTilt;
      head.add(pivot); petals.push(pivot); k++;
    }
  }

  // centre seed head (phyllotaxis)
  const florets = Math.round(60 + grow * 25);
  const seedGeo = new THREE.SphereGeometry(1, 8, 6);
  const seedMat = new THREE.MeshStandardMaterial({ color: sp.centerColor, roughness: 0.8 });
  const seeds = new THREE.InstancedMesh(seedGeo, seedMat, florets);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  for (let i = 0; i < florets; i++) {
    const rr = sp.centerSize * Math.sqrt(i / florets), th = i * GOLDEN;
    p.set(Math.cos(th) * rr, 0.03 + (sp.centerSize - rr) * 0.35, Math.sin(th) * rr);
    const sz = 0.012 + 0.018 * (1 - rr / sp.centerSize);
    s.set(sz, sz, sz); m.compose(p, q, s); seeds.setMatrixAt(i, m);
    seeds.setColorAt(i, tmpColor.copy(sp.centerColor).offsetHSL(0, 0, (rr / sp.centerSize) * 0.15));
  }
  head.add(seeds);

  // stem and leaves
  const stemH = 2.2 + grow * 0.12;
  const bend = (r() - 0.5) * 0.6;
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, -stemH, 0), new THREE.Vector3(bend * 0.6, -stemH * 0.6, bend * 0.3), new THREE.Vector3(bend, -stemH * 0.25, 0), new THREE.Vector3(0, 0, 0)]);
  const stemMat = new THREE.MeshStandardMaterial({ color: sp.stemColor, roughness: 0.7 });
  const stem = new THREE.Mesh(new THREE.TubeGeometry(curve, 40, 0.035, 8, false), stemMat);
  group.add(stem);
  const leafSp = Object.assign({}, sp, { baseColor: sp.stemColor.clone(), tipColor: sp.stemColor.clone().offsetHSL(0, 0.1, 0.12), curl: 0.3, cup: 0.25, notch: false, tipShape: 0.9 });
  for (let i = 0; i < sp.leaves; i++) {
    const t = 0.2 + 0.45 * (i / Math.max(1, sp.leaves));
    const leaf = new THREE.Mesh(petalGeometry(leafSp, 0.7 + r() * 0.4, 0.16 + r() * 0.08, fuzz * 0.5, r), petalMat);
    const lp = new THREE.Group(); lp.position.copy(curve.getPoint(t));
    lp.rotation.y = i * 2.4 + r(); leaf.rotation.x = 1.0 + r() * 0.3;
    lp.add(leaf); group.add(lp);
  }

  head.rotation.x = -0.25 - bend * 0.3;
  group.add(head);
  group.position.y = stemH * 0.5;

  function setBloom(t) {
    const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
    petals.forEach((pv, i) => {
      const delay = (i / petals.length) * 0.35;
      const lt = Math.min(1, Math.max(0, (e - delay) / (1 - delay)));
      pv.rotation.x = pv.userData.closedTilt + (pv.userData.openTilt - pv.userData.closedTilt) * lt;
      pv.scale.setScalar(0.3 + 0.7 * lt);
    });
    seeds.scale.setScalar(0.4 + 0.6 * e);
    head.scale.setScalar(0.5 + 0.5 * e);
  }
  return { group, setBloom, species: sp, height: stemH };
}
