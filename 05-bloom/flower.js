/*
 * Procedural flower builder. Same name + settings always gives the same flower.
 * Each flower is a real species (rose, tulip, sunflower, lavender, hydrangea...) drawn in one of
 * that species' real colours. Petals are smooth parametric surfaces (width profile, cup across,
 * curl along, soft edge ruffle) placed by phyllotaxis (golden angle) or in even whorls. Lavender,
 * hydrangea and baby's breath have their own builders (spike, floret dome, branching sprays).
 * The name picks the species (unless chosen) and the colour (unless chosen); the sliders shape it.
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
const between = (r, a, b) => a + r() * (b - a);
const V = (x, y, z) => new THREE.Vector3(x, y, z);

/*
 * Real flowers in their real colours. Each colour is [name, throat colour, tip colour]:
 * petals blend from the throat to the tip. `center` is the seed head, `stem` the stem colour.
 */
export const SPECIES = {
  rose:        { label: 'Rose', colors: [['Red', '#8e0c24', '#c8163a'], ['Pink', '#e06e98', '#f6b2c8'], ['White', '#e8ddd0', '#fbf7f0'], ['Yellow', '#eaa61e', '#f8da66'], ['Peach', '#ec8360', '#f8c4a2'], ['Lilac', '#9c82c0', '#d0bfe4']] },
  tulip:       { label: 'Tulip', colors: [['Red', '#a80e26', '#e0263a'], ['Yellow', '#e2a400', '#fbd84a'], ['Pink', '#d8628a', '#f6a8c0'], ['Purple', '#3e1f66', '#7a4fa6'], ['White', '#e6e0d0', '#fbf8f0'], ['Orange', '#e0520e', '#f8a040']] },
  lily:        { label: 'Lily', colors: [['Stargazer pink', '#c0185a', '#fae6ee'], ['White', '#e4e8d0', '#fdfcf8'], ['Tiger orange', '#d8500c', '#f89030'], ['Yellow', '#e2b010', '#fae070']] },
  daisy:       { label: 'Daisy', colors: [['White', '#ece8e0', '#ffffff']], center: '#e8a810' },
  sunflower:   { label: 'Sunflower', colors: [['Gold', '#e8a400', '#ffd424'], ['Lemon', '#e0b800', '#fbe45a'], ['Red sun', '#7a2410', '#d86a1a']], center: '#3a2210', stem: '#4a7a2a' },
  gerbera:     { label: 'Gerbera', colors: [['Orange', '#f06010', '#ff8a2a'], ['Hot pink', '#d81a6a', '#f8559a'], ['Red', '#c8101e', '#e8302e'], ['Yellow', '#f0b800', '#ffd83a'], ['White', '#ece8e0', '#ffffff']], center: '#3a4a1a' },
  cosmos:      { label: 'Cosmos', colors: [['Magenta', '#b8246e', '#e870b0'], ['Pink', '#e08ab0', '#f8c8dc'], ['White', '#eee8ea', '#ffffff']], center: '#e8b010' },
  orchid:      { label: 'Orchid', colors: [['Magenta', '#a82474', '#e070b0'], ['White', '#e8e0ea', '#fdfbfd'], ['Pink', '#d86a9a', '#f4b0cc']], center: '#f0c030' },
  lotus:       { label: 'Lotus', colors: [['Pink', '#f6e4ea', '#e0508a'], ['White', '#efeadc', '#fffdf8']], center: '#d0c040' },
  hibiscus:    { label: 'Hibiscus', colors: [['Red', '#6a0614', '#e0182a'], ['Pink', '#a8204e', '#f489b0'], ['Yellow', '#b8400c', '#fad040']], center: '#5a0a14' },
  marigold:    { label: 'Marigold', colors: [['Orange', '#d85e00', '#ff9a10'], ['Yellow', '#e0a000', '#ffd020']] },
  carnation:   { label: 'Carnation', colors: [['Pink', '#d8507e', '#f8a8c4'], ['Red', '#a00e26', '#e0303e'], ['White', '#e6e0d4', '#ffffff']] },
  lavender:    { label: 'Lavender', colors: [['Lavender', '#5a3f98', '#9a82d0']], stem: '#6b8460' },
  hydrangea:   { label: 'Hydrangea', colors: [['Blue', '#4a68c0', '#9ab4ea'], ['Pink', '#d070a0', '#f2b4cf'], ['Purple', '#6a4aa8', '#b498dc'], ['White', '#d8e2cc', '#f8faf2']] },
  babysbreath: { label: "Baby's breath", colors: [['White', '#e4e4da', '#ffffff'], ['Pink', '#e8b0c4', '#fbe0ea']], stem: '#6a8a5a' },
  wild:        { label: 'Wild (made-up colours)' },
};
export const FORMS = Object.keys(SPECIES);
const REAL = FORMS.filter(k => k !== 'wild');
/** Colour index from p.color, or NaN when the name should pick it. */
const wantedColor = p => (p.color === '' || p.color == null ? NaN : +p.color);

/** Derive a species from the name (and an optional forced form and colour), then let the sliders shape it. */
export function species(p) {
  const key = (p.name || 'bloom').trim().toLowerCase();
  const r = rng(key);
  const hue = r();
  const palettes = [
    () => [hue, 0.75, 0.6, (hue + 0.05) % 1, 0.85, 0.8],
    () => [hue, 0.6, 0.45, (hue + 0.5) % 1, 0.7, 0.82],
    () => [hue, 0.85, 0.55, hue, 0.45, 0.9],
    () => [hue, 0.55, 0.35, (hue + 0.12) % 1, 0.9, 0.68],
  ];
  const pal = palettes[Math.floor(r() * palettes.length)]();
  const autoForm = REAL[Math.floor(r() * REAL.length)];
  const form = FORMS.includes(p.form) ? p.form : autoForm;
  const def = SPECIES[form];
  const base = {
    r, form, autoForm, label: def.label, colors: def.colors || null,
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
    headScale: 1,
    colorLabel: 'made-up colours',
  };
  // real colours: the name picks one of the species' colours unless one is chosen, with a tiny shade shift
  if (def.colors) {
    const c = rng('colour:' + form + ':' + key);
    // the classic colour (listed first) comes up about half the time
    const autoColor = c() < 0.5 ? 0 : Math.floor(c() * def.colors.length);
    const want = wantedColor(p);
    const ci = def.colors[want] ? want : autoColor;
    const [label, throat, tip] = def.colors[ci];
    const dh = (c() - 0.5) * 0.02, dl = (c() - 0.5) * 0.05;
    Object.assign(base, {
      colorIndex: ci, autoColor, colorLabel: label,
      baseColor: new THREE.Color(throat).offsetHSL(dh, 0, dl),
      tipColor: new THREE.Color(tip).offsetHSL(dh, 0, dl * 0.6),
      centerColor: def.center ? new THREE.Color(def.center).offsetHSL(0, 0, (c() - 0.5) * 0.06) : new THREE.Color(throat).offsetHSL(0, 0, -0.22),
      stemColor: new THREE.Color(def.stem || '#3b6a2a').offsetHSL((c() - 0.5) * 0.03, 0, (c() - 0.5) * 0.06),
    });
  }
  // shape presets use their own seeded draws so a name always gives the same flower
  const f = rng(form + ':' + key);
  const presets = {
    daisy: { rays: true, profile: 'strap', whorl: true, basePetals: 13 + Math.floor(f() * 9), petalLen: between(f, 0.95, 1.3), petalWid: between(f, 0.07, 0.1), tipShape: 0.25, cup: 0.25, curl: 0.05, notch: f() < 0.5, centerSize: between(f, 0.28, 0.38), tilt: 1.12, layers: 1, layersGrow: true, florets: 160 },
    rose: { profile: 'obovate', whorl: false, basePetals: 9 + Math.floor(f() * 4), petalLen: between(f, 0.6, 0.75), petalWid: between(f, 0.4, 0.5), tipShape: 0.05, cup: 0.7, curl: 0.3, curlIn: -0.45, cupIn: 1.15, notch: false, centerSize: 0.05, tilt: 0.72, pomBase: 3, leaves: 2 },
    tulip: { whorl: true, basePetals: 6, petalLen: between(f, 1.05, 1.3), petalWid: between(f, 0.42, 0.52), tipShape: 0.55, cup: 0.95, curl: -0.25, notch: false, centerSize: 0.1, tilt: 0.32, layers: 1, layersGrow: true, leaves: 2, leafLen: 1.3, leafWid: 0.2, leafTilt: 0.45 },
    lily: { whorl: true, basePetals: 6, petalLen: between(f, 1.3, 1.6), petalWid: between(f, 0.26, 0.32), tipShape: 1, cup: 0.35, curl: 0.75, notch: false, centerSize: 0.06, tilt: 0.85, stamens: 6, layers: 1, layersGrow: true },
    sunflower: { rays: true, whorl: true, basePetals: 21 + Math.floor(f() * 6), petalLen: between(f, 0.72, 0.85), petalWid: between(f, 0.13, 0.15), tipShape: 0.7, cup: 0.3, curl: 0.08, notch: false, centerSize: between(f, 0.48, 0.54), tilt: 1.25, layers: 2, florets: 380, centerDome: 0.2, headScale: 1.15, stemW: 0.05, leaves: 2, leafLen: 1.0, leafWid: 0.42 },
    gerbera: { rays: true, profile: 'strap', whorl: true, basePetals: 20 + Math.floor(f() * 6), petalLen: between(f, 0.8, 0.95), petalWid: between(f, 0.075, 0.09), tipShape: 0.15, cup: 0.15, curl: 0.02, notch: f() < 0.6, centerSize: 0.27, tilt: 1.25, layers: 2, florets: 220, leaves: 0 },
    cosmos: { whorl: true, basePetals: 8, petalLen: between(f, 0.85, 1.0), petalWid: between(f, 0.34, 0.4), tipShape: 0.05, cup: 0.12, curl: 0.02, notch: false, frill: 0.018, centerSize: 0.17, tilt: 1.28, layers: 1, florets: 90, leaves: 1, leafLen: 0.6, leafWid: 0.05 },
    orchid: { profile: 'obovate', whorl: true, basePetals: 5, petalLen: between(f, 0.72, 0.8), petalWid: between(f, 0.48, 0.55), tipShape: 0, cup: 0.1, curl: -0.08, notch: false, centerSize: 0.07, tilt: 1.42, layers: 1, column: 0.22, leaves: 2, leafLen: 0.9, leafWid: 0.3 },
    lotus: { whorl: true, basePetals: 8, petalLen: between(f, 0.95, 1.1), petalWid: between(f, 0.34, 0.4), tipShape: 0.9, cup: 0.75, curl: -0.12, notch: false, centerSize: 0.22, tilt: 0.8, layers: 3, florets: 70, centerDome: 0.05, leaves: 1, leafLen: 1.0, leafWid: 0.6 },
    hibiscus: { profile: 'obovate', whorl: true, basePetals: 5, petalLen: between(f, 1.0, 1.1), petalWid: between(f, 0.55, 0.62), tipShape: 0, cup: 0.22, curl: 0.35, frill: 0.012, notch: false, centerSize: 0.04, tilt: 1.15, layers: 1, column: 0.75, leaves: 2, leafLen: 0.8, leafWid: 0.38 },
    marigold: { profile: 'obovate', whorl: false, basePetals: 14, petalLen: between(f, 0.36, 0.42), petalWid: between(f, 0.2, 0.24), tipShape: 0, cup: 0.5, curl: 0.3, frill: 0.03, notch: true, centerSize: 0.04, tilt: 1.0, pomBase: 5, leaves: 2, leafLen: 0.6, leafWid: 0.14 },
    carnation: { profile: 'obovate', whorl: false, basePetals: 12, petalLen: between(f, 0.5, 0.58), petalWid: between(f, 0.3, 0.34), tipShape: 0, cup: 0.45, curl: 0.18, frill: 0.045, notch: false, centerSize: 0.04, tilt: 0.92, pomBase: 4, leaves: 2, leafLen: 0.8, leafWid: 0.06 },
    lavender: { special: 'spike', leaves: 3, leafLen: 0.7, leafWid: 0.05, stemW: 0.022 },
    hydrangea: { special: 'cluster', headR: 0.6, leaves: 2, leafLen: 0.9, leafWid: 0.42, stemW: 0.045 },
    babysbreath: { special: 'filler', headScale: 1.3, leaves: 1, leafLen: 0.5, leafWid: 0.05, stemW: 0.02 },
    wild: {},
  };
  return Object.assign(base, presets[form]);
}

function petalGeometry(sp, len, wid, fuzz, r, segU = 26, segV = 14) {
  const pos = [], col = [], uv = [], idx = [];
  // smooth, low-frequency deformation (never per-vertex noise, which made petals look crumpled)
  const ph1 = r() * 6.28, ph2 = r() * 6.28, ruffle = fuzz * 0.012 * len, twist = (r() - 0.5) * fuzz * 0.03;
  const frill = (sp.frill || 0) * len * 4; // carnation / marigold: fine wavy, toothed rims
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
      if (frill) y -= (0.5 + 0.5 * Math.sin(v * 17 + ph2)) * frill * 0.6 * Math.pow(u, 8);
      const x = v * w;
      const edgeK = v * v; // 0 at the midrib, 1 at the edges
      let z = sp.curl * u * u * len * 0.8 + sp.cup * edgeK * w * 1.1 + Math.sin(u * 7 + ph1 + v * 2.2) * ruffle * edgeK * u + Math.sin(u * 3 + ph2) * ruffle * 0.4 * u + twist * v * u * len;
      if (frill) z += Math.sin(v * 13 + u * 9 + ph1) * frill * edgeK * u;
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
 * Build one flower. params: {name, grow 1-10, fuzz 0-10, spin 0-10, form?, color?}
 * opts: {stemLen, straight, noLeaves} for bouquets (head at the group origin, stem pointing down).
 * Returns {group, setBloom(t)} where t in 0..1 animates opening.
 */
export function buildFlower(params, opts = {}) {
  const sp = species(params);
  const r = sp.r;
  const grow = params.grow ?? 5, fuzz = params.fuzz ?? 2, spin = params.spin ?? 3;
  const group = new THREE.Group();
  const head = new THREE.Group();
  const petalMat = new THREE.MeshPhysicalMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.5, metalness: 0, sheen: 0.6, sheenRoughness: 0.45, sheenColor: sp.tipColor.clone().lerp(new THREE.Color('#ffffff'), 0.4) });
  const leafMat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.6 });
  const stemMat = new THREE.MeshStandardMaterial({ color: sp.stemColor, roughness: 0.65 });
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), s = new THREE.Vector3(), p = new THREE.Vector3();
  const tmpColor = new THREE.Color();
  const petals = [];
  let seeds = null;
  const extras = []; // parts that grow with the seed head

  if (!sp.special) {
    let layers;
    if (sp.layers) layers = sp.layers + (sp.layersGrow && grow > 6 ? 1 : 0);
    else if (sp.pomBase) layers = Math.round(sp.pomBase + grow / 1.6);
    else layers = Math.max(1, Math.round(1 + grow / 2.2));
    let k = 0;
    for (let L = 0; L < layers; L++) {
      // 1 = outermost; ray flowers (sunflower, gerbera, daisy) keep their inner rows nearly as open as the outer one
      const outer = sp.rays ? 1 - L * 0.12 : 1 - L / Math.max(1, layers);
      const n = sp.whorl ? sp.basePetals + (sp.profile === 'strap' || sp.form === 'sunflower' ? 0 : L % 2) : Math.round(sp.basePetals * (1 + grow / 6));
      const count = sp.whorl ? n : Math.ceil(n / layers);
      // rose-like heads: inner petals wrap tightly inward, outer ones open and roll back at the tips
      const lsp = sp.curlIn == null ? sp : Object.assign({}, sp, { curl: sp.curlIn + (sp.curl - sp.curlIn) * outer * outer, cup: sp.cupIn + (sp.cup - sp.cupIn) * outer });
      for (let i = 0; i < count; i++) {
        const len = sp.petalLen * (0.55 + 0.45 * outer) * (1 + (r() - 0.5) * fuzz * 0.03);
        const wid = sp.petalWid * (0.7 + 0.3 * outer) * (1 + (r() - 0.5) * fuzz * 0.03);
        const mesh = new THREE.Mesh(petalGeometry(lsp, len, wid, fuzz, r), petalMat);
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
    const florets = Math.round((sp.florets || 60) + grow * 25 * ((sp.florets || 0) > 300 ? 1.5 : 1));
    seeds = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.75 }), florets);
    const dome = sp.centerDome ?? 0.4;
    for (let i = 0; i < florets; i++) {
      const rr = sp.centerSize * Math.sqrt(i / florets), th = i * GOLDEN;
      p.set(Math.cos(th) * rr, 0.03 + (sp.centerSize - rr) * dome, Math.sin(th) * rr);
      const sz = (0.011 + 0.016 * (1 - rr / sp.centerSize)) * (sp.centerSize > 0.4 ? 0.8 : 1);
      s.set(sz, sz, sz); m.compose(p, q, s); seeds.setMatrixAt(i, m);
      seeds.setColorAt(i, tmpColor.copy(sp.centerColor).offsetHSL(0, 0, (rr / sp.centerSize) * 0.18 - 0.05));
    }
    head.add(seeds);
    // a solid backing disc so the seed head reads as one surface, not loose dots
    if (sp.centerSize > 0.12) {
      const disc = new THREE.Mesh(new THREE.CircleGeometry(sp.centerSize * 1.03, 40), new THREE.MeshStandardMaterial({ color: sp.centerColor.clone().offsetHSL(0, 0, -0.08), roughness: 0.9 }));
      disc.rotation.x = -Math.PI / 2; disc.position.y = 0.028; head.add(disc);
      extras.push(disc);
    }
  }

  // stamens (lily): filaments with pollen-dusted anthers
  if (sp.stamens) {
    const filMat = new THREE.MeshStandardMaterial({ color: sp.tipColor.clone().lerp(new THREE.Color('#e8f0c0'), 0.6), roughness: 0.6 });
    const antMat = new THREE.MeshStandardMaterial({ color: '#7a3a16', roughness: 0.9 });
    for (let i = 0; i < sp.stamens; i++) {
      const a = i / sp.stamens * Math.PI * 2 + 0.3;
      const end = V(Math.cos(a) * 0.32, 0.75, Math.sin(a) * 0.32);
      const c = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(Math.cos(a) * 0.08, 0.45, Math.sin(a) * 0.08), end);
      head.add(new THREE.Mesh(new THREE.TubeGeometry(c, 12, 0.008, 5, false), filMat));
      const anther = new THREE.Mesh(new THREE.CapsuleGeometry(0.018, 0.07, 4, 8), antMat);
      anther.position.copy(end); anther.rotation.z = Math.PI / 2; anther.rotation.y = -a; head.add(anther);
    }
  }

  // staminal column (hibiscus, orchid): a stalk out of the centre with pollen at the end
  if (sp.column) {
    const L = sp.column;
    const colMat = new THREE.MeshStandardMaterial({ color: sp.tipColor.clone().lerp(new THREE.Color('#fff2e0'), 0.35), roughness: 0.5 });
    const c = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(0, L * 0.6, 0.02), V(0.03, L, 0.08));
    head.add(new THREE.Mesh(new THREE.TubeGeometry(c, 16, 0.016 * Math.max(0.6, L), 6, false), colMat));
    const pollenMat = new THREE.MeshStandardMaterial({ color: '#f2c230', roughness: 0.8 });
    const dot = new THREE.SphereGeometry(0.022, 8, 6);
    const n = L > 0.5 ? 12 : 4;
    for (let i = 0; i < n; i++) {
      const pt = c.getPoint(Math.min(1, 0.7 + i * 0.025));
      const d = new THREE.Mesh(dot, pollenMat);
      d.position.set(pt.x + Math.cos(i * 2.4) * 0.035, pt.y, pt.z + Math.sin(i * 2.4) * 0.035); head.add(d);
    }
  }

  // lavender: a spike of small buds in whorls, darker at the bottom
  if (sp.special === 'spike') {
    const whorls = Math.round(12 + grow * 1.2), per = 6, spikeLen = 0.9 + grow * 0.05;
    const buds = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.6 }), whorls * per);
    const e = new THREE.Euler();
    let i = 0;
    for (let w = 0; w < whorls; w++) {
      const t = w / (whorls - 1), y = t * spikeLen, rad = 0.075 * (1 - t * 0.6);
      for (let k = 0; k < per; k++, i++) {
        const a = k / per * Math.PI * 2 + w * 0.5;
        p.set(Math.cos(a) * rad, y, Math.sin(a) * rad);
        q.setFromEuler(e.set(Math.sin(a) * 0.6, 0, -Math.cos(a) * 0.6)); // lean each bud outward
        const sz = 0.042 * (1 - t * 0.45); s.set(sz * 0.8, sz * 1.3, sz * 0.8);
        m.compose(p, q, s); buds.setMatrixAt(i, m);
        buds.setColorAt(i, tmpColor.copy(sp.baseColor).lerp(sp.tipColor, Math.min(1, t * 0.7 + r() * 0.3)));
      }
    }
    q.identity();
    buds.castShadow = true; head.add(buds);
    head.add(new THREE.Mesh(new THREE.CylinderGeometry(0.01, 0.016, spikeLen, 6).translate(0, spikeLen / 2, 0), stemMat));
  }

  // hydrangea: a dome of small four-petal florets
  if (sp.special === 'cluster') {
    const R = sp.headR * (0.85 + grow * 0.03), n = Math.round(60 + grow * 8);
    const fsp = Object.assign({}, sp, { profile: 'obovate', cup: 0.3, curl: 0.1, notch: false, tipShape: 0.1, frill: 0 });
    const florets = new THREE.InstancedMesh(petalGeometry(fsp, 0.13, 0.1, 0, r, 8, 6), petalMat, n * 4);
    const up = V(0, 1, 0), nrm = V(0, 0, 0), qn = new THREE.Quaternion(), one = V(1, 1, 1);
    const ry = new THREE.Matrix4(), rx = new THREE.Matrix4().makeRotationX(1.25);
    for (let i = 0; i < n; i++) {
      const yc = 1 - (i + 0.5) / n * 1.15, rr = Math.sqrt(Math.max(0, 1 - yc * yc)), th = i * GOLDEN;
      nrm.set(Math.cos(th) * rr, yc, Math.sin(th) * rr).normalize();
      p.copy(nrm).multiplyScalar(R); p.y += R * 0.15;
      qn.setFromUnitVectors(up, nrm);
      const tint = 0.82 + r() * 0.18;
      for (let k = 0; k < 4; k++) {
        m.compose(p, qn, one).multiply(ry.makeRotationY(k * Math.PI / 2 + th)).multiply(rx);
        florets.setMatrixAt(i * 4 + k, m); florets.setColorAt(i * 4 + k, tmpColor.setRGB(tint, tint, tint));
      }
    }
    florets.castShadow = true; head.add(florets);
  }

  // baby's breath: thin branching sprays dotted with tiny florets
  if (sp.special === 'filler') {
    const dots = [];
    const branches = 6 + Math.round(grow / 3);
    for (let b = 0; b < branches; b++) {
      const a = b * GOLDEN * 2 + r(), spread = 0.15 + r() * 0.25;
      const tip = V(Math.cos(a) * spread, 0.35 + r() * 0.35, Math.sin(a) * spread);
      const c = new THREE.QuadraticBezierCurve3(V(0, 0, 0), V(tip.x * 0.3, tip.y * 0.6, tip.z * 0.3), tip);
      head.add(new THREE.Mesh(new THREE.TubeGeometry(c, 10, 0.006, 4, false), stemMat));
      for (let j = 0; j < 16; j++) dots.push(c.getPoint(0.5 + r() * 0.5).add(V((r() - 0.5) * 0.16, (r() - 0.3) * 0.1, (r() - 0.5) * 0.16)));
    }
    const im = new THREE.InstancedMesh(new THREE.IcosahedronGeometry(1, 1), new THREE.MeshStandardMaterial({ color: '#ffffff', roughness: 0.7 }), dots.length);
    dots.forEach((d, i) => { const sz = 0.02 + r() * 0.016; s.set(sz, sz, sz); m.compose(d, q, s); im.setMatrixAt(i, m); im.setColorAt(i, tmpColor.copy(sp.baseColor).lerp(sp.tipColor, r())); });
    im.castShadow = true; head.add(im);
  }

  // stem and leaves
  const stemH = opts.stemLen ?? 2.2 + grow * 0.12;
  const bend = (r() - 0.5) * 0.6 * (opts.straight ? 0.25 : 1);
  const curve = new THREE.CatmullRomCurve3([V(0, -stemH, 0), V(bend * 0.6, -stemH * 0.6, bend * 0.3), V(bend, -stemH * 0.25, 0), V(0, 0, 0)]);
  const stem = new THREE.Mesh(new THREE.TubeGeometry(curve, 48, sp.stemW || 0.035, 10, false), stemMat);
  stem.castShadow = true; group.add(stem);
  if (!opts.noLeaves) {
    const leafSp = Object.assign({}, sp, { baseColor: sp.stemColor.clone(), tipColor: sp.stemColor.clone().offsetHSL(0, 0.1, 0.12), curl: 0.3, cup: 0.25, notch: false, tipShape: 0.9, profile: undefined, frill: 0 });
    for (let i = 0; i < sp.leaves; i++) {
      const t = 0.2 + 0.45 * (i / Math.max(1, sp.leaves));
      const leaf = new THREE.Mesh(petalGeometry(leafSp, sp.leafLen || 0.7 + r() * 0.4, sp.leafWid || 0.16 + r() * 0.08, fuzz * 0.4, r), leafMat);
      leaf.castShadow = true;
      const lp = new THREE.Group(); lp.position.copy(curve.getPoint(t));
      lp.rotation.y = i * 2.4 + r(); leaf.rotation.x = (sp.leafTilt || 1.0) + r() * 0.3;
      lp.add(leaf); group.add(lp);
    }
  }

  const hs = sp.headScale || 1;
  // on its own the head nods toward the viewer; flat, open faces (daisy, orchid...) nod more so you see the face
  head.rotation.x = opts.straight ? 0 : (sp.special ? 0.05 : sp.tilt > 1.05 ? 0.65 : 0.25) - bend * 0.3;
  head.scale.setScalar(hs);
  group.add(head);
  group.position.y = opts.stemLen != null ? 0 : stemH * 0.5;

  function setBloom(t) {
    const e = 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
    petals.forEach((pv, i) => {
      const delay = (i / petals.length) * 0.35;
      const lt = Math.min(1, Math.max(0, (e - delay) / (1 - delay)));
      pv.rotation.x = pv.userData.closedTilt + (pv.userData.openTilt - pv.userData.closedTilt) * lt;
      pv.scale.setScalar(0.3 + 0.7 * lt);
    });
    if (seeds) seeds.scale.setScalar(0.4 + 0.6 * e);
    extras.forEach(x => x.scale.setScalar(0.4 + 0.6 * e));
    head.scale.setScalar((0.5 + 0.5 * e) * hs);
  }
  return { group, setBloom, species: sp, height: stemH };
}

/** A sprig of round, dusty eucalyptus leaves to fill out a bouquet. Tip at the origin, stem pointing down. */
export function buildSprig(seed, len = 1) {
  const r = rng('sprig:' + seed);
  const g = new THREE.Group();
  const col = new THREE.Color('#5f8a6e').offsetHSL((r() - 0.5) * 0.04, 0, (r() - 0.5) * 0.08);
  const curve = new THREE.CatmullRomCurve3([V(0, -len, 0), V((r() - 0.5) * 0.12, -len * 0.5, 0), V(0, 0, 0)]);
  g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.012, 5, false), new THREE.MeshStandardMaterial({ color: col.clone().offsetHSL(0, 0, -0.12), roughness: 0.7 })));
  const leafSp = { baseColor: col.clone().offsetHSL(0, 0, -0.05), tipColor: col.clone().offsetHSL(0, -0.05, 0.08), tipShape: 0.1, cup: 0.2, curl: 0.1, notch: false, profile: 'obovate' };
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 0.65 });
  for (let i = 0; i < 9; i++) {
    const pt = curve.getPoint(0.3 + i / 9 * 0.68), sz = 0.24 * (1 - i / 14);
    const leaf = new THREE.Mesh(petalGeometry(leafSp, sz, sz * 0.42, 0, r, 10, 6), mat);
    leaf.castShadow = true;
    const lp = new THREE.Group(); lp.position.copy(pt); lp.rotation.y = (i % 2) * Math.PI + r() * 0.5; leaf.rotation.x = 1.1;
    lp.add(leaf); g.add(lp);
  }
  return g;
}
