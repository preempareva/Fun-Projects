/*
 * Procedural flower builder. Same name + settings always gives the same flower.
 * Petals are smooth parametric surfaces (width profile, cup across, curl along, soft edge ruffle)
 * placed by phyllotaxis (golden angle) or in even whorls. The name picks a form (daisy, rose,
 * tulip, lily or wild) and a palette; the sliders shape it.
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
export const FORMS = ['daisy', 'rose', 'tulip', 'lily', 'wild'];
const between = (r, a, b) => a + r() * (b - a);

/** Derive a species from the name (and an optional forced form), then let the sliders shape it. */
export function species(p) {
  const r = rng((p.name || 'bloom').trim().toLowerCase());
  const hue = r();
  const palettes = [
    () => [hue, 0.75, 0.6, (hue + 0.05) % 1, 0.85, 0.8],
    () => [hue, 0.6, 0.45, (hue + 0.5) % 1, 0.7, 0.82],
    () => [hue, 0.85, 0.55, hue, 0.45, 0.9],
    () => [hue, 0.55, 0.35, (hue + 0.12) % 1, 0.9, 0.68],
  ];
  const pal = palettes[Math.floor(r() * palettes.length)]();
  const autoForm = FORMS[Math.floor(r() * FORMS.length)];
  const form = FORMS.includes(p.form) ? p.form : autoForm;
  const base = {
    r, form, autoForm,
    whorl: r() < 0.45,
    basePetals: 5 + Math.floor(r() * 9),
    petalLen: 0.9 + r() * 0.8,
    petalWid: 0.25 + r() * 0.35,
    tipShape: r(),             // 0 round .. 1 pointed
    cup: 0.1 + r() * 0.5,      // bowl across the petal
    curl: -0.2 + r() * 0.9,    // bend along the petal (negative = inward)
    notch: r() < 0.3,
    tilt: 1,                   // how far petals open
    stamens: 0,
    baseColor: new THREE.Color().setHSL(pal[0], pal[1], pal[2]),
    tipColor: new THREE.Color().setHSL(pal[3], pal[4], pal[5]),
    centerColor: new THREE.Color().setHSL((hue + 0.15 + r() * 0.1) % 1, 0.8, 0.25 + r() * 0.3),
    centerSize: 0.18 + r() * 0.22,
    stemColor: new THREE.Color().setHSL(0.27 + r() * 0.08, 0.5, 0.25 + r() * 0.1),
    leaves: 1 + Math.floor(r() * 3),
  };
  // form presets use their own seeded draws so a name always gives the same flower
  const f = rng(form + ':' + (p.name || 'bloom').trim().toLowerCase());
  const presets = {
    daisy: { profile: 'strap', whorl: true, basePetals: 13 + Math.floor(f() * 9), petalLen: between(f, 0.95, 1.3), petalWid: between(f, 0.07, 0.1), tipShape: 0.25, cup: 0.25, curl: 0.05, notch: f() < 0.5, centerSize: between(f, 0.28, 0.38), tilt: 1.12,
      centerColor: new THREE.Color().setHSL(0.11 + f() * 0.04, 0.9, 0.45) },
    rose: { profile: 'obovate', whorl: false, basePetals: 9 + Math.floor(f() * 4), petalLen: between(f, 0.6, 0.75), petalWid: between(f, 0.4, 0.5), tipShape: 0.05, cup: 0.75, curl: 0.25, notch: false, centerSize: 0.05, tilt: 0.7 },
    tulip: { whorl: true, basePetals: 6, petalLen: between(f, 1.05, 1.3), petalWid: between(f, 0.42, 0.52), tipShape: 0.55, cup: 0.95, curl: -0.25, notch: false, centerSize: 0.1, tilt: 0.32, leaves: 2 },
    lily: { whorl: true, basePetals: 6, petalLen: between(f, 1.3, 1.6), petalWid: between(f, 0.26, 0.32), tipShape: 1, cup: 0.35, curl: 0.75, notch: false, centerSize: 0.06, tilt: 0.85, stamens: 6 },
    wild: {},
  };
  return Object.assign(base, presets[form]);
}

function petalGeometry(sp, len, wid, fuzz, r, segU = 26, segV = 14) {
  const pos = [], col = [], uv = [], idx = [];
  // smooth, low-frequency deformation (never per-vertex noise, which made petals look crumpled)
  const ph1 = r() * 6.28, ph2 = r() * 6.28, ruffle = fuzz * 0.012 * len, twist = (r() - 0.5) * fuzz * 0.03;
  const edge = new THREE.Color().setHSL(0, 0, 1);
  for (let i = 0; i <= segU; i++) {
    const u = i / segU;
    // width profile: narrow claw at the base, widest past the middle, round or pointed tip
    const tipPow = 0.55 + sp.tipShape * 0.9;
    let w;
    if (sp.profile === 'strap') w = wid * Math.min(1, 0.35 + u * 4);                                  // daisy ray: even width
    else if (sp.profile === 'obovate') w = wid * Math.sqrt(Math.max(0, 1 - ((u - 0.6) / 0.6) ** 2)) * 1.1 + wid * 0.12 * u; // rose: widest near the tip
    else w = Math.pow(Math.sin(Math.PI * Math.min(1, 0.04 + u * 0.96)), tipPow) * Math.min(1, 0.35 + u * 2.2) * wid;
    for (let j = 0; j <= segV; j++) {
      const v = j / segV * 2 - 1;
      let y = u * len;
      if (sp.profile) y -= v * v * v * v * len * (sp.profile === 'strap' ? 0.06 : 0.16) * Math.pow(u, 5); // round the end off
      if (sp.notch && u > 0.86) y -= (1 - Math.abs(v)) * 0.07 * len * (u - 0.86) / 0.14;
      const x = v * w;
      const edgeK = v * v; // 0 at the midrib, 1 at the edges
      const z = sp.curl * u * u * len * 0.8 + sp.cup * edgeK * w * 1.1 + Math.sin(u * 7 + ph1 + v * 2.2) * ruffle * edgeK * u + Math.sin(u * 3 + ph2) * ruffle * 0.4 * u + twist * v * u * len;
      pos.push(x, y, z);
      uv.push(v * 0.5 + 0.5, u);
      const c = sp.baseColor.clone().lerp(sp.tipColor, Math.pow(u, 0.85));
      c.lerp(edge, 0.08 * edgeK * u);                       // a little lighter at the rims
      const vein = 1 - 0.14 * Math.exp(-v * v * 60) * (1 - u * 0.6) - 0.05 * Math.max(0, Math.sin(v * 9)) * (1 - u); // midrib + faint veins
      const base = 0.72 + 0.28 * Math.min(1, u * 3);        // darker throat
      col.push(c.r * vein * base, c.g * vein * base, c.b * vein * base);
    }
  }
  for (let i = 0; i < segU; i++) for (let j = 0; j < segV; j++) {
    const a = i * (segV + 1) + j, b = a + segV + 1;
    idx.push(a, b, a + 1, b, b + 1, a + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/**
 * Build one flower. params: {name, grow 1-10, fuzz 0-10, spin 0-10, form?}
 * Returns {group, setBloom(t)} where t in 0..1 animates opening.
 */
export function buildFlower(params) {
  const sp = species(params);
  const r = sp.r;
  const grow = params.grow ?? 5, fuzz = params.fuzz ?? 2, spin = params.spin ?? 3;
  const group = new THREE.Group();
  const head = new THREE.Group();
  const petalMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.5, metalness: 0, sheen: 0.6, sheenRoughness: 0.45, sheenColor: sp.tipColor.clone().lerp(new THREE.Color('#ffffff'), 0.4) });
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6 });

  const layers = sp.form === 'rose' ? Math.round(3 + grow / 1.6) : ['tulip', 'lily', 'daisy'].includes(sp.form) ? (grow > 6 ? 2 : 1) : Math.max(1, Math.round(1 + grow / 2.2));
  const petals = [];
  let k = 0;
  for (let L = 0; L < layers; L++) {
    const outer = 1 - L / Math.max(1, layers);           // 1 = outermost
    const n = sp.whorl ? sp.basePetals + (sp.form === 'daisy' ? 0 : L % 2) : Math.round(sp.basePetals * (1 + grow / 6));
    const count = sp.whorl ? n : Math.ceil(n / layers);
    for (let i = 0; i < count; i++) {
      const len = sp.petalLen * (0.55 + 0.45 * outer) * (1 + (r() - 0.5) * fuzz * 0.03);
      const wid = sp.petalWid * (0.7 + 0.3 * outer) * (1 + (r() - 0.5) * fuzz * 0.03);
      const mesh = new THREE.Mesh(petalGeometry(sp, len, wid, fuzz, r), petalMat);
      mesh.castShadow = true;
      const pivot = new THREE.Group();
      pivot.rotation.order = 'YXZ'; // tilt outward first, then turn around the stem
      const angle = sp.whorl ? (i / count) * Math.PI * 2 + L * (Math.PI / count) + L * spin * 0.08 : k * GOLDEN + spin * 0.02 * k;
      const openTilt = (0.25 + 1.25 * outer) * sp.tilt * (0.92 + (r() - 0.5) * fuzz * 0.025);
      pivot.rotation.y = angle;
      mesh.rotation.z = (spin - 5) * 0.03 + (r() - 0.5) * fuzz * 0.015; // roll
      pivot.add(mesh);
      pivot.userData = { openTilt, closedTilt: 0.05 };
      pivot.rotation.x = openTilt;
      head.add(pivot); petals.push(pivot); k++;
    }
  }

  // centre seed head (phyllotaxis)
  const florets = Math.round((sp.form === 'daisy' ? 160 : 60) + grow * 25);
  const seedGeo = new THREE.SphereGeometry(1, 10, 8);
  const seedMat = new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75 });
  const seeds = new THREE.InstancedMesh(seedGeo, seedMat, florets);
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  for (let i = 0; i < florets; i++) {
    const rr = sp.centerSize * Math.sqrt(i / florets), th = i * GOLDEN;
    p.set(Math.cos(th) * rr, 0.03 + (sp.centerSize - rr) * 0.4, Math.sin(th) * rr);
    const sz = 0.011 + 0.016 * (1 - rr / sp.centerSize);
    s.set(sz, sz, sz); m.compose(p, q, s); seeds.setMatrixAt(i, m);
    seeds.setColorAt(i, tmpColor.copy(sp.centerColor).offsetHSL(0, 0, (rr / sp.centerSize) * 0.18 - 0.05));
  }
  head.add(seeds);

  // stamens (lily): filaments with pollen-dusted anthers
  if (sp.stamens) {
    const filMat = new THREE.MeshStandardMaterial({ color: sp.tipColor.clone().lerp(new THREE.Color('#e8f0c0'), 0.6), roughness: 0.6 });
    const antMat = new THREE.MeshStandardMaterial({ color: '#7a3a16', roughness: 0.9 });
    for (let i = 0; i < sp.stamens; i++) {
      const a = i / sp.stamens * Math.PI * 2 + 0.3;
      const end = new THREE.Vector3(Math.cos(a) * 0.32, 0.75, Math.sin(a) * 0.32);
      const c = new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, 0, 0), new THREE.Vector3(Math.cos(a) * 0.08, 0.45, Math.sin(a) * 0.08), end);
      head.add(new THREE.Mesh(new THREE.TubeGeometry(c, 12, 0.008, 5, false), filMat));
      const anther = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.07, 4, 8), antMat);
      anther.position.copy(end); anther.rotation.z = Math.PI / 2; anther.rotation.y = -a; head.add(anther);
    }
  }

  // stem and leaves
  const stemH = 2.2 + grow * 0.12;
  const bend = (r() - 0.5) * 0.6;
  const curve = new THREE.CatmullRomCurve3([new THREE.Vector3(0, -stemH, 0), new THREE.Vector3(bend * 0.6, -stemH * 0.6, bend * 0.3), new THREE.Vector3(bend, -stemH * 0.25, 0), new THREE.Vector3(0, 0, 0)]);
  const stemMat = new THREE.MeshStandardMaterial({ color: sp.stemColor, roughness: 0.65 });
  const stem = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, 0.035, 10, false), stemMat);
  stem.castShadow = true; group.add(stem);
  const leafSp = Object.assign({}, sp, { baseColor: sp.stemColor.clone(), tipColor: sp.stemColor.clone().offsetHSL(0, 0.1, 0.12), curl: 0.3, cup: 0.25, notch: false, tipShape: 0.9 });
  for (let i = 0; i < sp.leaves; i++) {
    const t = 0.2 + 0.45 * (i / Math.max(1, sp.leaves));
    const leaf = new THREE.Mesh(petalGeometry(leafSp, sp.form === 'tulip' ? 1.3 : 0.7 + r() * 0.4, sp.form === 'tulip' ? 0.2 : 0.16 + r() * 0.08, fuzz * 0.4, r), leafMat);
    leaf.castShadow = true;
    const lp = new THREE.Group(); lp.position.copy(curve.getPoint(t));
    lp.rotation.y = i * 2.4 + r(); leaf.rotation.x = (sp.form === 'tulip' ? 0.45 : 1.0) + r() * 0.3;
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
