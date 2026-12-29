// Record Room 3D: a dim room rendered with physically based light. A plaster wall with the lyrics
// lit by a lamp, an oak desk, the album sleeve leaning on the wall, a turntable with a glossy record
// that turns while the song plays, dust in the lamp light, bloom, grain and a slow camera drift.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const DESK_Y = 0.74, LX = 0.98;   // desk height, lamp x
const rand = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();   // repeatable noise

export function createScene(container, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxDpr || 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;   // the scene barely moves: shadows are redrawn only when the tonearm or the light changes
  let shadowsDirty = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);
  const maxAniso = renderer.capabilities.getMaxAnisotropy();

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0c0a09);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;

  const camera = new THREE.PerspectiveCamera(34, 16 / 9, 0.05, 30);
  const CAM = new THREE.Vector3(0.02, 1.2, 2.45), LOOK = new THREE.Vector3(0.0, 1.1, 0);

  /* ---------- procedural textures ---------- */
  function canvasTex(w, h, draw, srgb = true) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    return t;
  }
  // plaster: soft blotches and fine speckle
  const plaster = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#7f7064'; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 2600; i++) {
      const x = rand() * w, y = rand() * h, r = 4 + rand() * 40, a = rand() * 0.022;
      g.fillStyle = rand() < 0.5 ? `rgba(255,248,238,${a})` : `rgba(40,30,22,${a})`;
      g.beginPath(); g.arc(x, y, r, 0, 7); g.fill();
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rand() - 0.5) * 14; d[i] += n * 0.6; d[i + 1] += n * 0.6; d[i + 2] += n * 0.6; }
    g.putImageData(img, 0, 0);
  });
  plaster.wrapS = plaster.wrapT = THREE.RepeatWrapping; plaster.repeat.set(3, 2);
  const plasterBump = canvasTex(512, 512, (g, w, h) => {
    const img = g.createImageData(w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const v = 128 + (rand() - 0.5) * 60; d[i] = d[i + 1] = d[i + 2] = v; d[i + 3] = 255; }
    g.putImageData(img, 0, 0);
  }, false);
  plasterBump.wrapS = plasterBump.wrapT = THREE.RepeatWrapping; plasterBump.repeat.set(10, 7);

  // oak: long grain lines with knots of darker colour
  const oak = canvasTex(2048, 512, (g, w, h) => {
    const grd = g.createLinearGradient(0, 0, 0, h); grd.addColorStop(0, '#6a4a33'); grd.addColorStop(1, '#5a3c28');
    g.fillStyle = grd; g.fillRect(0, 0, w, h);
    for (let row = 0; row < 220; row++) {
      const y0 = rand() * h, amp = 2 + rand() * 9, freq = 0.002 + rand() * 0.006, ph = rand() * 6;
      g.strokeStyle = rand() < 0.6 ? `rgba(30,18,10,${0.08 + rand() * 0.18})` : `rgba(160,120,80,${0.05 + rand() * 0.1})`;
      g.lineWidth = 0.6 + rand() * 2.2; g.beginPath();
      for (let x = 0; x <= w; x += 16) { const y = y0 + Math.sin(x * freq + ph) * amp + Math.sin(x * freq * 3.1) * amp * 0.3; x ? g.lineTo(x, y) : g.moveTo(x, y); }
      g.stroke();
    }
    const img = g.getImageData(0, 0, w, h), d = img.data;
    for (let i = 0; i < d.length; i += 4) { const n = (rand() - 0.5) * 10; d[i] += n; d[i + 1] += n * 0.8; d[i + 2] += n * 0.6; }
    g.putImageData(img, 0, 0);
  });
  oak.wrapS = oak.wrapT = THREE.RepeatWrapping; oak.repeat.set(1.4, 1);

  // record grooves: fine rings, the run-out area and a matte band between tracks
  const grooves = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#0b0a0a'; g.fillRect(0, 0, w, h);
    const cx = w / 2, cy = h / 2;
    for (let r = 512; r > 170; r -= 1.6) {
      const v = 14 + rand() * 12 + (Math.abs(r - 380) < 5 || Math.abs(r - 300) < 4 ? -8 : 0);
      g.strokeStyle = `rgb(${v},${v},${v + 1})`; g.lineWidth = 1; g.beginPath(); g.arc(cx, cy, r, 0, 7); g.stroke();
    }
  });

  // soft round sprite for dust
  const dot = canvasTex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,240,220,1)'); r.addColorStop(1, 'rgba(255,240,220,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });

  /* ---------- the room ---------- */
  const wallMat = new THREE.MeshStandardMaterial({ map: plaster, bumpMap: plasterBump, bumpScale: 0.35, roughness: 0.95, color: 0xffffff, envMapIntensity: 0.15 });
  const wall = new THREE.Mesh(new THREE.PlaneGeometry(9, 4.2), wallMat);
  wall.position.set(0, 2.0, 0); wall.receiveShadow = true; scene.add(wall);

  const oakMat = new THREE.MeshStandardMaterial({ map: oak, roughness: 0.48, metalness: 0, envMapIntensity: 0.35 });
  const desk = new THREE.Mesh(new RoundedBoxGeometry(6.0, 0.05, 0.9, 3, 0.008), oakMat);
  desk.position.set(0, DESK_Y - 0.025, 0.45); desk.receiveShadow = true; desk.castShadow = true; scene.add(desk);
  const apron = new THREE.Mesh(new THREE.BoxGeometry(6.0, 0.7, 0.02), new THREE.MeshStandardMaterial({ color: 0x1c140f, roughness: 0.8 }));
  apron.position.set(0, DESK_Y - 0.4, 0.86); scene.add(apron);

  /* ---------- album sleeve leaning on the wall ---------- */
  const coverMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.62, envMapIntensity: 0.25 });
  const edgeMat = new THREE.MeshStandardMaterial({ color: 0xd9d2c6, roughness: 0.8 });
  const sleeve = new THREE.Mesh(new THREE.BoxGeometry(0.315, 0.315, 0.004), [edgeMat, edgeMat, edgeMat, edgeMat, coverMat, edgeMat]);
  const sleeveGroup = new THREE.Group();
  sleeve.position.set(0, 0.1575, 0); sleeve.castShadow = true; sleeve.receiveShadow = true;
  sleeveGroup.add(sleeve);
  sleeveGroup.position.set(-0.6, DESK_Y, 0.07); sleeveGroup.rotation.x = -0.13; sleeveGroup.rotation.y = 0.07;
  scene.add(sleeveGroup);
  // a couple of records lying flat behind it
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Mesh(new THREE.BoxGeometry(0.315, 0.006, 0.315), new THREE.MeshStandardMaterial({ color: [0x231f1b, 0x5a4636, 0x2b2420][i], roughness: 0.7 }));
    s.position.set(-1.02 + i * 0.004, DESK_Y + 0.003 + i * 0.0065, 0.3 + i * 0.006); s.rotation.y = 0.18 - i * 0.07;
    s.castShadow = s.receiveShadow = true; scene.add(s);
  }

  /* ---------- turntable ---------- */
  const tt = new THREE.Group(); tt.position.set(0.2, DESK_Y, 0.34); tt.rotation.y = -0.06; scene.add(tt);
  const plinthMat = new THREE.MeshStandardMaterial({ map: oak, color: 0x8a5a3e, roughness: 0.38, envMapIntensity: 0.5 });   // lacquered walnut
  const plinth = new THREE.Mesh(new RoundedBoxGeometry(0.45, 0.075, 0.355, 4, 0.012), plinthMat);
  plinth.position.y = 0.045; plinth.castShadow = plinth.receiveShadow = true; tt.add(plinth);
  for (const [x, z] of [[-0.19, -0.14], [0.19, -0.14], [-0.19, 0.14], [0.19, 0.14]]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.008, 24), new THREE.MeshStandardMaterial({ color: 0x2b2b2b, roughness: 0.6 }));
    foot.position.set(x, 0.004, z); tt.add(foot);
  }
  const alu = new THREE.MeshStandardMaterial({ color: 0xcfd2d6, metalness: 1, roughness: 0.28, envMapIntensity: 1 });
  const platter = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.018, 96), alu);
  platter.position.set(-0.045, 0.092, 0); platter.castShadow = true; tt.add(platter);
  const spin = new THREE.Group(); spin.position.set(-0.045, 0.1025, 0); tt.add(spin);
  const vinylMat = new THREE.MeshPhysicalMaterial({ map: grooves, color: 0xffffff, roughness: 0.42, metalness: 0, clearcoat: 0.55, clearcoatRoughness: 0.22, envMapIntensity: 0.22 });
  const vinylSide = new THREE.MeshStandardMaterial({ color: 0x0b0a0a, roughness: 0.4 });
  const record = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.0025, 128), [vinylSide, vinylMat, vinylSide]);
  record.castShadow = true; record.receiveShadow = true; spin.add(record);
  const labelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const label = new THREE.Mesh(new THREE.CircleGeometry(0.05, 64), labelMat);
  label.rotation.x = -Math.PI / 2; label.position.y = 0.0014; spin.add(label);
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.018, 16), alu);
  spindle.position.y = 0.008; spin.add(spindle);

  // tonearm: pivot, counterweight, tube, headshell
  const arm = new THREE.Group(); arm.position.set(0.16, 0.085, -0.12); tt.add(arm);
  const dark = new THREE.MeshStandardMaterial({ color: 0x1e1e1e, metalness: 0.6, roughness: 0.4 });
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.026, 0.02, 32), alu); base.position.y = 0.01; base.castShadow = true; arm.add(base);
  const post = new THREE.Mesh(new THREE.CylinderGeometry(0.007, 0.007, 0.03, 16), alu); post.position.y = 0.035; arm.add(post);
  const swing = new THREE.Group(); swing.position.y = 0.045; arm.add(swing);
  const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.0038, 0.0038, 0.235, 16), alu);
  tube.rotation.x = Math.PI / 2; tube.position.z = 0.1; tube.castShadow = true; swing.add(tube);
  const weight = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.03, 32), dark);
  weight.rotation.x = Math.PI / 2; weight.position.z = -0.035; weight.castShadow = true; swing.add(weight);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.018, 0.008, 0.038), dark);
  head.position.set(-0.004, -0.004, 0.225); head.rotation.y = 0.35; head.castShadow = true; swing.add(head);
  const rest = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.035, 12), alu); rest.position.set(0.035, 0.02, 0.13); arm.add(rest);
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 32), alu); knob.position.set(-0.19, 0.088, 0.145); tt.add(knob);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.003, 12, 12), new THREE.MeshStandardMaterial({ color: 0x331a00, emissive: 0xff8a2a, emissiveIntensity: 0 }));
  led.position.set(-0.16, 0.085, 0.152); tt.add(led);
  const ARM_REST = 0.05, ARM_PLAY = -0.42;
  swing.rotation.y = ARM_REST;

  /* ---------- lamp ---------- */
  const lamp = new THREE.Group(); lamp.position.set(LX, DESK_Y, 0.2); scene.add(lamp);
  const brass = new THREE.MeshStandardMaterial({ color: 0x8c6a3f, metalness: 1, roughness: 0.35, envMapIntensity: 0.8 });
  const lbase = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.085, 0.022, 48), brass); lbase.position.y = 0.011; lbase.castShadow = true; lamp.add(lbase);
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.44, 16), brass); stem.position.y = 0.24; stem.castShadow = true; lamp.add(stem);
  // linen shade: a woven texture, and light through the fabric that is strongest near the bulb and the lower rim
  const linen = canvasTex(512, 512, (g, w, h) => {
    g.fillStyle = '#d9c4a4'; g.fillRect(0, 0, w, h);
    for (let y = 0; y < h; y += 2) { g.fillStyle = `rgba(90,70,50,${0.04 + rand() * 0.05})`; g.fillRect(0, y, w, 1); }
    for (let x = 0; x < w; x += 2) { g.fillStyle = `rgba(255,250,240,${0.03 + rand() * 0.05})`; g.fillRect(x, 0, 1, h); }
  });
  linen.wrapS = THREE.RepeatWrapping; linen.repeat.set(3, 1);
  const glowMap = canvasTex(64, 256, (g, w, h) => {
    const gr = g.createLinearGradient(0, 0, 0, h);
    gr.addColorStop(0, '#5a4a3a'); gr.addColorStop(0.55, '#d8c0a0'); gr.addColorStop(0.92, '#fff2dc'); gr.addColorStop(1, '#8a7056');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
  const shadeMat = new THREE.MeshStandardMaterial({ map: linen, color: 0xffffff, roughness: 0.95, emissive: 0xff9f4a, emissiveMap: glowMap, emissiveIntensity: 0.6 });
  const shade = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.15, 0.19, 64, 1, true), shadeMat);
  shade.position.y = 0.5; lamp.add(shade);
  const shadeIn = new THREE.Mesh(new THREE.CylinderGeometry(0.084, 0.149, 0.19, 64, 1, true), new THREE.MeshBasicMaterial({ color: 0xffc88e, side: THREE.BackSide }));
  shadeIn.position.y = 0.5; lamp.add(shadeIn);
  for (const [r, y] of [[0.085, 0.595], [0.15, 0.405]]) {   // thin brass rims top and bottom
    const rim = new THREE.Mesh(new THREE.TorusGeometry(r, 0.0018, 8, 96), brass); rim.rotation.x = Math.PI / 2; rim.position.y = y; lamp.add(rim);
  }
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.03, 24, 24), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffd2a0, emissiveIntensity: 6 }));
  bulb.position.y = 0.45; lamp.add(bulb);

  /* ---------- a mug and a couple of books ---------- */
  const glaze = new THREE.MeshPhysicalMaterial({ color: 0x2e3d37, roughness: 0.3, clearcoat: 0.8, clearcoatRoughness: 0.15, envMapIntensity: 0.6 });
  const mug = new THREE.Group(); mug.position.set(-0.2, DESK_Y, 0.52); mug.rotation.y = 0.9; scene.add(mug);
  const prof = [[0, 0], [0.033, 0], [0.036, 0.004], [0.038, 0.088], [0.035, 0.09], [0.033, 0.01], [0, 0.01]].map(([x, y]) => new THREE.Vector2(x, y));
  const cup = new THREE.Mesh(new THREE.LatheGeometry(prof, 48), glaze); cup.castShadow = true; mug.add(cup);
  const handle = new THREE.Mesh(new THREE.TorusGeometry(0.022, 0.0055, 12, 32, Math.PI), glaze);
  handle.rotation.z = -Math.PI / 2; handle.position.set(0.037, 0.047, 0); handle.castShadow = true; mug.add(handle);
  const coffee = new THREE.Mesh(new THREE.CircleGeometry(0.034, 32), new THREE.MeshStandardMaterial({ color: 0x1a0e07, roughness: 0.12 }));
  coffee.rotation.x = -Math.PI / 2; coffee.position.y = 0.072; mug.add(coffee);

  const pages = new THREE.MeshStandardMaterial({ color: 0xe2d6bf, roughness: 0.9 });
  [[0x5b2420, 0.036, 0.25, 0.18, 0.12], [0x1f2a3a, 0.028, 0.22, 0.16, -0.05]].reduce((y, [col, th, w, d, ry]) => {
    const cloth = new THREE.MeshStandardMaterial({ color: col, roughness: 0.75 });
    const book = new THREE.Mesh(new THREE.BoxGeometry(w, th, d), [pages, pages, cloth, cloth, cloth, pages]);
    book.position.set(0.66, y + th / 2, 0.3); book.rotation.y = ry; book.castShadow = book.receiveShadow = true; scene.add(book);
    return y + th;
  }, DESK_Y);

  /* ---------- soft contact shadows: what a real room has where things touch ---------- */
  const blob = canvasTex(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.5, 'rgba(0,0,0,0.55)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }, false);
  function contact(x, z, w, d, o = 0.55, ry = 0) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: blob, color: 0x000000, transparent: true, opacity: o, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = ry; m.position.set(x, DESK_Y + 0.0006, z); m.renderOrder = 1; scene.add(m);
  }
  contact(0.2, 0.34, 0.62, 0.5, 0.6, 0.06); contact(LX, 0.2, 0.26, 0.26, 0.6); contact(-0.2, 0.52, 0.12, 0.12, 0.7);
  contact(0.66, 0.3, 0.36, 0.28, 0.5); contact(-0.6, 0.08, 0.42, 0.1, 0.55); contact(-1.0, 0.31, 0.45, 0.45, 0.45);
  // the wall darkens just above the desk, and the desk just in front of the wall
  const fadeUp = canvasTex(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
  const aoWall = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.22), new THREE.MeshBasicMaterial({ map: fadeUp, transparent: true, depthWrite: false }));
  aoWall.position.set(0, DESK_Y + 0.11, 0.001); scene.add(aoWall);
  const fadeIn = canvasTex(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(0,0,0,0.55)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
  const aoDesk = new THREE.Mesh(new THREE.PlaneGeometry(6, 0.14), new THREE.MeshBasicMaterial({ map: fadeIn, transparent: true, depthWrite: false, opacity: 0.8 }));
  aoDesk.rotation.x = -Math.PI / 2; aoDesk.position.set(0, DESK_Y + 0.0005, 0.07); scene.add(aoDesk);

  /* ---------- light ---------- */
  const warm = new THREE.Color(0xffb36b);
  const lampLight = new THREE.PointLight(warm, 3.4, 0, 2);
  lampLight.position.set(LX, DESK_Y + 0.45, 0.2); lampLight.castShadow = true;
  lampLight.shadow.mapSize.set(1024, 1024); lampLight.shadow.bias = -0.0006; lampLight.shadow.radius = 4; lampLight.shadow.camera.near = 0.05;
  scene.add(lampLight);
  const pool = new THREE.SpotLight(warm, 9, 3, 0.9, 0.85, 2);   // the downward pool of light under the shade
  pool.position.set(LX, DESK_Y + 0.46, 0.2); pool.target.position.set(LX - 0.2, DESK_Y, 0.3); pool.castShadow = true;
  pool.shadow.mapSize.set(1024, 1024); pool.shadow.bias = -0.0005;
  scene.add(pool, pool.target);
  const wash = new THREE.SpotLight(0xffc68a, 5, 6, 0.6, 1, 2);   // a soft wash on the wall where the lyrics are
  wash.position.set(0.7, 2.1, 2.2); wash.target.position.set(-0.3, 1.45, 0); scene.add(wash, wash.target);
  const hemi = new THREE.HemisphereLight(0xbfa88f, 0x1a120d, 0.22); scene.add(hemi);
  const fill = new THREE.DirectionalLight(0x8aa0c8, 0.12); fill.position.set(-3, 2, 3); scene.add(fill);   // faint cool light from a window
  const sun = new THREE.DirectionalLight(0xfff1dc, 0); sun.position.set(-3.5, 3.2, 2.2); sun.castShadow = false;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2, bottom: -1 }); sun.shadow.bias = -0.0004;
  scene.add(sun);

  /* ---------- dust in the lamp light ---------- */
  const N = 260, dustGeo = new THREE.BufferGeometry(), dustPos = new Float32Array(N * 3), dustSeed = new Float32Array(N);
  for (let i = 0; i < N; i++) { dustPos[i * 3] = 0.25 + rand() * 1.1; dustPos[i * 3 + 1] = DESK_Y + rand() * 1.4; dustPos[i * 3 + 2] = 0.1 + rand() * 1.2; dustSeed[i] = rand() * 100; }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.006, map: dot, transparent: true, opacity: 0.45, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffd9b0 }));
  scene.add(dust);

  /* ---------- lyrics, painted on the wall by light ---------- */
  const LW = 2048, LH = 1152;
  const lyrCanvas = document.createElement('canvas'); lyrCanvas.width = LW; lyrCanvas.height = LH;
  const lg = lyrCanvas.getContext('2d');
  const lyrTex = new THREE.CanvasTexture(lyrCanvas); lyrTex.colorSpace = THREE.SRGBColorSpace; lyrTex.anisotropy = maxAniso;
  const lyrMat = new THREE.MeshStandardMaterial({ map: lyrTex, transparent: true, roughness: 1, emissive: 0xffffff, emissiveMap: lyrTex, emissiveIntensity: 0.18, depthWrite: false });
  const lyrPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.8, 1.8 * LH / LW), lyrMat);
  lyrPlane.position.set(-0.16, 1.3, 0.003); lyrPlane.receiveShadow = true; scene.add(lyrPlane);

  const L = { lines: [], head: { title: '', artist: '' }, idx: -1, scroll: 0, target: 0, dirty: true, layout: null, ink: '#f4e9da', plain: false, note: '' };
  const FONT = '"Instrument Serif", Georgia, serif';
  function layout() {
    const size = L.plain ? 92 : 118, lh = size * 1.06, maxW = LW - 120;
    lg.font = `${size}px ${FONT}`;
    const blocks = [];
    const items = [{ i: -1, text: L.head.title || '', sub: L.head.artist || '' }, ...L.lines.map((l, i) => ({ i, text: l.text || '♪', rest: !l.text }))];
    let y = 0;
    for (const it of items) {
      const words = it.text.split(/\s+/), rows = [];
      let row = '';
      for (const w of words) { const t = row ? row + ' ' + w : w; if (lg.measureText(t).width > maxW && row) { rows.push(row); row = w; } else row = t; }
      rows.push(row);
      const h = rows.length * lh + (it.sub ? 70 : 0) + 18;
      blocks.push({ ...it, rows, y, h, size, lh });
      y += h;
    }
    L.layout = blocks;
    cache.clear();
  }
  // Each line is drawn once into its own small bitmap (sharp, and a blurred copy for the lines around
  // the current one), so a scroll only copies bitmaps instead of re-rasterising blurred text every frame.
  const cache = new Map();
  function blockBitmap(b, blurred) {
    const key = b.i + (blurred ? 'b' : 's');
    let c = cache.get(key);
    if (c) return c;
    const pad = 24;
    c = document.createElement('canvas'); c.width = LW; c.height = Math.ceil(b.h + pad * 2);
    const g = c.getContext('2d');
    if (blurred) { g.filter = 'blur(3px)'; g.drawImage(blockBitmap(b, false), 0, 0); }
    else {
      g.fillStyle = L.ink;
      g.font = `${b.i < 0 || b.rest ? 'italic ' : ''}${b.rest ? Math.round(b.size * 0.6) : b.size}px ${FONT}`;
      b.rows.forEach((r, k) => g.fillText(r, 60, pad + b.lh * (k + 1) - b.lh * 0.22));
      if (b.sub) { g.font = '600 34px Inter, system-ui, sans-serif'; g.letterSpacing = '6px'; g.fillText(b.sub.toUpperCase(), 64, pad + b.lh * b.rows.length + 40); }
    }
    cache.set(key, c);
    return c;
  }
  function trimCache() {   // keep only the lines near the current one
    for (const k of cache.keys()) if (Math.abs(parseInt(k, 10) - L.idx) > 8) cache.delete(k);
  }
  function drawLyrics() {
    if (!L.layout) layout();
    lg.clearRect(0, 0, LW, LH);
    const anchor = LH * 0.3;
    for (const b of L.layout) {
      const top = anchor + b.y - L.scroll;
      if (top > LH + 40 || top + b.h < -40) continue;
      const d = b.i - L.idx;
      const a = d === 0 ? 1 : d === 1 ? 0.34 : d === -1 ? 0.24 : d === 2 ? 0.16 : 0.06;
      const edge = Math.min(1, Math.max(0, top / 300), Math.max(0, (LH * 0.74 - top) / 340));   // fade near the top and bottom
      if (a * edge < 0.01) continue;
      lg.globalAlpha = a * edge;
      lg.drawImage(blockBitmap(b, d !== 0), 0, top - 24);
    }
    if (L.note) { lg.globalAlpha = 0.55; lg.font = '30px Inter, system-ui, sans-serif'; lg.fillStyle = L.ink; lg.fillText(L.note, 64, LH - 40); }
    lg.globalAlpha = 1;
    lyrTex.needsUpdate = true;
  }
  function retarget() {
    if (!L.layout) layout();
    const b = L.layout.find(x => x.i === L.idx) || L.layout[0];
    L.target = b ? b.y : 0;
  }

  /* ---------- post: bloom, then grade, vignette and grain ---------- */
  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(512, 512), 0.2, 0.6, 0.9);
  composer.addPass(bloom);
  composer.addPass(new OutputPass());
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uTime: { value: 0 }, uVig: { value: 0.55 }, uGrain: { value: 0.045 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uTime, uVig, uGrain; varying vec2 vUv;
      float h(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      void main(){
        vec2 c = vUv - 0.5;
        float ca = 0.0012 * length(c);
        vec3 col = vec3(texture2D(tDiffuse, vUv + c * ca).r, texture2D(tDiffuse, vUv).g, texture2D(tDiffuse, vUv - c * ca).b);
        col *= 1.0 - uVig * smoothstep(0.25, 0.85, length(c * vec2(1.15, 1.0)));
        col = mix(col, col * vec3(1.04, 1.0, 0.94), 0.6);
        col += (h(vUv * 1024.0 + fract(uTime) * 61.0) - 0.5) * uGrain;
        gl_FragColor = vec4(col, 1.0);
      }`,
  });
  composer.addPass(grade);

  /* ---------- state from the page ---------- */
  const state = { playing: false, speed: 0, accent: new THREE.Color(0xd6a05c), day: false };
  let coverTex = null;
  let coverSeq = 0;
  function setCover(src) {
    const seq = ++coverSeq, img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      if (seq !== coverSeq) return;
      const c = document.createElement('canvas'); c.width = c.height = 1024;
      c.getContext('2d').drawImage(img, 0, 0, 1024, 1024);
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = maxAniso;
      if (coverTex) coverTex.dispose();
      coverTex = t; coverMat.map = t; labelMat.map = t; coverMat.needsUpdate = labelMat.needsUpdate = true;
    };
    img.src = src;
  }
  function setAccent(r, g, b) { state.accent.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace); }
  function setPlaying(p) { state.playing = !!p; }
  function setLyrics(lines, head, plain) { L.lines = lines || []; L.head = head || L.head; L.plain = !!plain; L.layout = null; L.idx = -1; retarget(); L.scroll = L.target; L.dirty = true; }
  function setIndex(i) { if (i !== L.idx) { L.idx = i; retarget(); trimCache(); L.dirty = true; } }
  function setNote(n) { if (n !== L.note) { L.note = n || ''; L.dirty = true; } }
  function setDay(day) {
    state.day = !!day;
    L.ink = day ? '#2a2119' : '#f4e9da'; cache.clear(); L.dirty = true;
    scene.background.set(day ? 0xcfc4b4 : 0x0c0a09);
    wallMat.color.set(day ? 0xf2ebe2 : 0xffffff);
    lyrMat.emissiveIntensity = day ? 0 : 0.18;
    hemi.intensity = day ? 1.1 : 0.22; sun.intensity = day ? 2.4 : 0; fill.intensity = day ? 0.3 : 0.12;
    lampLight.intensity = day ? 1 : 3.4; pool.intensity = day ? 2 : 9; wash.intensity = day ? 1.2 : 5;
    shadeMat.emissiveIntensity = day ? 0.2 : 0.6; shadeIn.material.color.set(day ? 0xb8a890 : 0xffc88e); bulb.material.emissiveIntensity = day ? 1.5 : 6;
    renderer.toneMappingExposure = day ? 0.95 : 1.0;
    grade.uniforms.uVig.value = day ? 0.3 : 0.55;
    dust.visible = !day; sun.castShadow = state.day; shadowsDirty = true;
  }

  /* ---------- size and loop ---------- */
  function resize() {
    const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h); composer.setSize(w, h);
    camera.aspect = w / h;
    // narrow screens: step back and centre on the wall so the lyrics still fit
    const narrow = Math.max(0, 1.78 - camera.aspect);   // 16:9 is the reference framing
    camera.fov = 34 + narrow * 22;
    CAM.set(0.02 - narrow * 0.25, 1.2 + narrow * 0.25, 2.45 + narrow * 1.6);
    LOOK.set(-0.1 * narrow, 1.1 + narrow * 0.2, 0);
    camera.updateProjectionMatrix();
  }
  window.addEventListener('resize', resize); resize();

  const clock = new THREE.Clock();
  let last = 0, running = true;
  const fpsCap = opts.fps || 60, idleFps = Math.min(fpsCap, 24);
  let dpr = renderer.getPixelRatio(), slow = 0;
  function loop() {
    if (!running) return;
    requestAnimationFrame(loop);
    const t = clock.getElapsedTime();
    // Even pacing: render on whole display frames. Paused and settled, the room only drifts, so it runs slower.
    const busy = state.playing || state.speed > 0.01 || L.target !== L.scroll;
    const interval = 1 / (busy ? fpsCap : idleFps);
    if (t - last < interval - 0.004) return;
    const dt = Math.min(0.1, t - last); last = t;
    // A GPU that cannot keep up gets fewer pixels rather than a stutter.
    if (busy && dt > interval * 1.6) { if (++slow > 45 && dpr > 1) { dpr = 1; renderer.setPixelRatio(1); resize(); slow = 0; } } else slow = Math.max(0, slow - 1);

    // record: spins up and down like a real platter (33 1/3 rpm)
    const want = state.playing ? (2 * Math.PI * 33.333) / 60 : 0;
    state.speed += (want - state.speed) * Math.min(1, dt * (state.playing ? 1.6 : 1.1));
    spin.rotation.y -= state.speed * dt;
    const armTo = state.playing ? ARM_PLAY : ARM_REST, armStep = (armTo - swing.rotation.y) * Math.min(1, dt * 1.2);
    if (Math.abs(armStep) > 0.00005) { swing.rotation.y += armStep; shadowsDirty = true; }
    led.material.emissiveIntensity += ((state.playing ? 3 : 0) - led.material.emissiveIntensity) * Math.min(1, dt * 4);

    // lamp colour leans a little towards the cover
    const target = new THREE.Color(0xffb36b).lerp(state.accent, 0.22);
    lampLight.color.lerp(target, dt); pool.color.copy(lampLight.color);

    // camera: a slow breathing drift
    camera.position.set(CAM.x + Math.sin(t * 0.21) * 0.025, CAM.y + Math.sin(t * 0.17 + 1) * 0.012, CAM.z + Math.sin(t * 0.13) * 0.03);
    camera.lookAt(LOOK);

    // dust drifts
    const p = dustGeo.attributes.position.array;
    for (let i = 0; i < N; i++) {
      p[i * 3] += Math.sin(t * 0.3 + dustSeed[i]) * 0.0004; p[i * 3 + 1] += 0.0003 + Math.cos(t * 0.2 + dustSeed[i]) * 0.0002;
      if (p[i * 3 + 1] > DESK_Y + 1.5) p[i * 3 + 1] = DESK_Y + 0.02;
    }
    dustGeo.attributes.position.needsUpdate = true;

    // lyrics glide to the current line
    const ds = L.target - L.scroll;
    if (Math.abs(ds) > 0.5) { L.scroll += ds * Math.min(1, dt * 5); L.dirty = true; } else if (ds) { L.scroll = L.target; L.dirty = true; }
    if (L.dirty) { drawLyrics(); L.dirty = false; }

    grade.uniforms.uTime.value = t;
    if (shadowsDirty) { renderer.shadowMap.needsUpdate = true; shadowsDirty = false; }
    composer.render();
  }
  loop();

  return {
    setCover, setAccent, setPlaying, setLyrics, setIndex, setNote, setDay,
    relayout() { L.layout = null; retarget(); L.scroll = L.target; L.dirty = true; },
    stop() { running = false; },
    renderer,
  };
}
