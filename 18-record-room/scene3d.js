// Record Room 3D: a real room, rendered with physically based light. A painted wall with the lyrics on it,
// a walnut desk, an arm lamp throwing a pool of light, the album cover framed on the wall with a backlight in its own colour, a turntable
// whose record turns while the song plays, a row of old books and a plant. The wall, desk, lamp, books,
// plant and vase are photo-scanned CC0 assets from Poly Haven (polyhaven.com), kept in ./assets.
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const DESK_Y = 0.74;                          // desk height
const ASSETS = new URL('./assets/', import.meta.url).href;
const LAMP = { x: 1.38, z: 0.16, turn: Math.PI / 2 + 0.35 };   // the arm lamp on the right, reaching over the desk
const rand = (() => { let s = 7; return () => ((s = (s * 16807) % 2147483647) / 2147483647); })();   // repeatable noise

export function createScene(container, opts = {}) {
  const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance', preserveDrawingBuffer: !!opts.preserve });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, opts.maxDpr || 1.5));
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  renderer.shadowMap.autoUpdate = false;   // the scene barely moves: shadows are redrawn only when something that casts one moves
  let shadowsDirty = true;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  container.appendChild(renderer.domElement);
  const maxAniso = Math.min(8, renderer.capabilities.getMaxAnisotropy());

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0b0908);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(renderer), 0.04).texture;

  // A three-quarter view from the right, at the eye height of someone sitting at the desk: the desk runs away
  // from you and the wall is seen at an angle, like a photo of a real corner of a room.
  const camera = new THREE.PerspectiveCamera(36, 16 / 9, 0.05, 30);
  const CAM = new THREE.Vector3(), LOOK = new THREE.Vector3();

  /* ---------- materials from photo-scanned textures ---------- */
  const tl = new THREE.TextureLoader();
  const loaded = () => { shadowsDirty = true; };
  function tex(name, repX, repY, srgb = false, rot = 0) {
    const t = tl.load(ASSETS + 'textures/' + name, loaded);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(repX, repY); t.anisotropy = maxAniso;
    if (rot) { t.center.set(0.5, 0.5); t.rotation = rot; }
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  }
  function canvasTex(w, h, draw, srgb = true) {
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    draw(c.getContext('2d'), w, h);
    const t = new THREE.CanvasTexture(c);
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = maxAniso;
    return t;
  }

  /* ---------- the room ---------- */
  const wallMat = new THREE.MeshStandardMaterial({
    map: tex('beige_wall_001_diff_1k.jpg', 1, 1, true), normalMap: tex('beige_wall_001_nor_gl_1k.jpg', 1, 1), normalScale: new THREE.Vector2(0.35, 0.35),
    roughnessMap: tex('beige_wall_001_rough_1k.jpg', 1, 1), color: 0xd8cbbb, envMapIntensity: 0.12,
  });
  // The back wall is built around a window opening on the left. UVs come from world position, so the plaster
  // runs on across the pieces without seams.
  const WIN = { x0: -1.42, x1: -0.96, y0: 1.12, y1: 1.84, depth: 0.15 };
  const TILE = 2.2;
  function wallPiece(x0, x1, y0, y1) {
    const g = new THREE.PlaneGeometry(x1 - x0, y1 - y0), p = g.attributes.position, uv = g.attributes.uv, cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
    for (let i = 0; i < p.count; i++) uv.setXY(i, (p.getX(i) + cx) / TILE, (p.getY(i) + cy) / TILE);
    const m = new THREE.Mesh(g, wallMat); m.position.set(cx, cy, 0); m.receiveShadow = true; scene.add(m); return m;
  }
  wallPiece(-5.5, WIN.x0, -0.4, 4.4); wallPiece(WIN.x1, 4.5, -0.4, 4.4);
  wallPiece(WIN.x0, WIN.x1, -0.4, WIN.y0); wallPiece(WIN.x0, WIN.x1, WIN.y1, 4.4);

  /* ---------- the window: a recessed opening, a dark frame, a sill, glass, and the city at night outside.
     The view sits two metres behind the wall, so it shifts against the frame as the camera drifts. ---------- */
  const winW = WIN.x1 - WIN.x0, winH = WIN.y1 - WIN.y0, winX = (WIN.x0 + WIN.x1) / 2, winY = (WIN.y0 + WIN.y1) / 2;
  const reveal = new THREE.MeshStandardMaterial({ color: 0xcfc2b2, roughness: 0.9 });
  for (const [w, h, x, y, ry, rx] of [[WIN.depth, winH, WIN.x0, winY, Math.PI / 2, 0], [WIN.depth, winH, WIN.x1, winY, -Math.PI / 2, 0], [winW, WIN.depth, winX, WIN.y1, 0, Math.PI / 2], [winW, WIN.depth, winX, WIN.y0, 0, -Math.PI / 2]]) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, h), reveal);
    m.position.set(x, y, -WIN.depth / 2); m.rotation.set(rx, ry, 0); m.receiveShadow = true; scene.add(m);
  }
  const winFrame = new THREE.MeshStandardMaterial({ color: 0x1b1917, roughness: 0.45, metalness: 0.3 });
  const fz = -WIN.depth + 0.03;
  for (const [w, h, x, y] of [[winW, 0.035, winX, WIN.y1 - 0.0175], [winW, 0.035, winX, WIN.y0 + 0.0175], [0.035, winH, WIN.x0 + 0.0175, winY], [0.035, winH, WIN.x1 - 0.0175, winY], [0.022, winH, winX, winY], [winW, 0.022, winX, winY + 0.08]]) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, 0.03), winFrame); m.position.set(x, y, fz); m.castShadow = true; scene.add(m);
  }
  const sill = new THREE.Mesh(new RoundedBoxGeometry(winW + 0.1, 0.03, WIN.depth + 0.06, 2, 0.006), reveal);
  sill.position.set(winX, WIN.y0 - 0.015, -WIN.depth / 2 + 0.03); sill.castShadow = sill.receiveShadow = true; scene.add(sill);
  const pane = new THREE.Mesh(new THREE.PlaneGeometry(winW, winH), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.1, roughness: 0.04, metalness: 0, envMapIntensity: 1.4, depthWrite: false }));
  pane.position.set(winX, winY, fz - 0.005); scene.add(pane);
  const night = canvasTex(1024, 768, (g, w, h) => {
    const sky = g.createLinearGradient(0, 0, 0, h); sky.addColorStop(0, '#060912'); sky.addColorStop(0.55, '#141a33'); sky.addColorStop(1, '#2a1f33');
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 26; i++) {   // buildings with lit windows
      const bw = 40 + rand() * 90, bh = 120 + rand() * 380, bx = rand() * w, by = h - bh;
      g.fillStyle = `rgb(${8 + rand() * 10},${9 + rand() * 10},${16 + rand() * 12})`; g.fillRect(bx, by, bw, bh);
      for (let yy = by + 8; yy < h - 6; yy += 14) for (let xx = bx + 6; xx < bx + bw - 6; xx += 12) if (rand() < 0.22) {
        g.fillStyle = rand() < 0.75 ? `rgba(255,${190 + rand() * 50},${120 + rand() * 60},0.85)` : 'rgba(170,200,255,0.8)'; g.fillRect(xx, yy, 5, 7);
      }
    }
    g.filter = 'blur(7px)';   // out of focus, like a photo focused on the room
    for (let i = 0; i < 70; i++) {
      const r = 6 + rand() * 18; g.globalAlpha = 0.25 + rand() * 0.5;
      g.fillStyle = ['#ffb35c', '#ff6a4d', '#fff1c9', '#8fb7ff', '#ff4fa3'][Math.floor(rand() * 5)];
      g.beginPath(); g.arc(rand() * w, h * 0.45 + rand() * h * 0.55, r, 0, 7); g.fill();
    }
    g.globalAlpha = 1; g.filter = 'blur(2px)'; g.drawImage(g.canvas, 0, 0); g.filter = 'none';
  });
  const outsideMat = new THREE.MeshBasicMaterial({ map: night, color: 0xb0b0b0 });
  const outside = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 2.4), outsideMat);
  outside.position.set(winX - 0.3, winY + 0.1, -2.2); scene.add(outside);
  const moon = new THREE.SpotLight(0x8fb0ff, 2.2, 5, 0.5, 1, 2);   // cool light from the window onto the desk
  moon.position.set(winX, WIN.y1 + 0.3, -1.2); moon.target.position.set(winX + 0.4, DESK_Y, 0.5); scene.add(moon, moon.target);
  // the side wall on the left, where the room turns a corner
  const side = new THREE.Mesh(new THREE.PlaneGeometry(4, 4.8), wallMat.clone());
  side.rotation.y = Math.PI / 2; side.position.set(-3.2, 2.0, 2); side.receiveShadow = true; scene.add(side);
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 6), new THREE.MeshStandardMaterial({ color: 0x1b1410, roughness: 0.8 }));
  floor.rotation.x = -Math.PI / 2; floor.position.set(-0.5, 0, 2.5); floor.receiveShadow = true; scene.add(floor);

  // walnut desk: grain runs along the length; a slightly rounded edge catches the light
  const walnut = (rep) => ({
    map: tex('walnut_veneer_diff_1k.jpg', rep[0], rep[1], true, Math.PI / 2), normalMap: tex('walnut_veneer_nor_gl_1k.jpg', rep[0], rep[1], false, Math.PI / 2),
    roughnessMap: tex('walnut_veneer_rough_1k.jpg', rep[0], rep[1], false, Math.PI / 2),
  });
  const deskMat = new THREE.MeshStandardMaterial({ ...walnut([0.9, 4.2]), color: 0xb58f72, roughness: 0.9, envMapIntensity: 0.55 });
  const desk = new THREE.Mesh(new RoundedBoxGeometry(5.6, 0.045, 0.86, 4, 0.01), deskMat);
  desk.position.set(-0.7, DESK_Y - 0.0225, 0.43); desk.receiveShadow = true; desk.castShadow = true; scene.add(desk);
  const apron = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.09, 0.02), new THREE.MeshStandardMaterial({ ...walnut([0.2, 4.2]), color: 0x6e5240, roughness: 0.9 }));
  apron.position.set(-0.7, DESK_Y - 0.09, 0.83); apron.castShadow = true; scene.add(apron);

  /* ---------- the album cover, framed on the wall: a thin black frame standing off the wall on hidden
     posts, with a soft LED backlight in the cover's own colour spilling onto the plaster behind it ---------- */
  const ART = { x: 0.85, y: 1.62, size: 0.3 };
  const coverMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, envMapIntensity: 0.35 });
  const frameMat = new THREE.MeshStandardMaterial({ color: 0x111112, roughness: 0.35, metalness: 0.6, envMapIntensity: 0.6 });
  const art = new THREE.Group(); art.position.set(ART.x, ART.y, 0.035); scene.add(art);
  const frame = new THREE.Mesh(new RoundedBoxGeometry(ART.size + 0.05, ART.size + 0.05, 0.022, 3, 0.004), frameMat);
  frame.castShadow = true; frame.receiveShadow = true; art.add(frame);
  const coverFace = new THREE.Mesh(new THREE.PlaneGeometry(ART.size, ART.size), coverMat);
  coverFace.position.z = 0.0115; coverFace.receiveShadow = true; art.add(coverFace);
  const glass = new THREE.Mesh(new THREE.PlaneGeometry(ART.size, ART.size), new THREE.MeshPhysicalMaterial({ color: 0xffffff, transparent: true, opacity: 0.06, roughness: 0.05, metalness: 0, envMapIntensity: 1.2, depthWrite: false }));
  glass.position.z = 0.0125; art.add(glass);
  const haloTex = canvasTex(256, 256, (g) => {
    const r = g.createRadialGradient(128, 128, 40, 128, 128, 128); r.addColorStop(0, 'rgba(255,255,255,0.9)'); r.addColorStop(0.45, 'rgba(255,255,255,0.35)'); r.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = r; g.fillRect(0, 0, 256, 256);
  }, false);
  const haloMat = new THREE.MeshBasicMaterial({ map: haloTex, color: 0xd6a05c, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false });
  const halo = new THREE.Mesh(new THREE.PlaneGeometry(ART.size * 2.8, ART.size * 2.8), haloMat);
  halo.position.set(ART.x, ART.y, 0.002); scene.add(halo);

  /* ---------- turntable: walnut plinth, aluminium platter, black vinyl ---------- */
  const tt = new THREE.Group(); tt.position.set(0.22, DESK_Y, 0.4); tt.rotation.y = -0.18; scene.add(tt);
  const plinthMat = new THREE.MeshStandardMaterial({ ...walnut([0.5, 0.5]), color: 0x7b5a44, roughness: 0.6, envMapIntensity: 0.7 });
  const plinth = new THREE.Mesh(new RoundedBoxGeometry(0.45, 0.07, 0.355, 4, 0.008), plinthMat);
  plinth.position.y = 0.043; plinth.castShadow = plinth.receiveShadow = true; tt.add(plinth);
  const deck = new THREE.Mesh(new THREE.BoxGeometry(0.44, 0.002, 0.345), new THREE.MeshStandardMaterial({ color: 0x141414, roughness: 0.45, metalness: 0.2 }));
  deck.position.y = 0.0785; deck.receiveShadow = true; tt.add(deck);
  for (const [x, z] of [[-0.19, -0.14], [0.19, -0.14], [-0.19, 0.14], [0.19, 0.14]]) {
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.02, 0.008, 24), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6 }));
    foot.position.set(x, 0.004, z); tt.add(foot);
  }
  const alu = new THREE.MeshStandardMaterial({ color: 0xc9ccd0, metalness: 1, roughness: 0.3, envMapIntensity: 0.9 });
  const platter = new THREE.Mesh(new THREE.CylinderGeometry(0.152, 0.152, 0.016, 96), alu);
  platter.position.set(-0.045, 0.088, 0); platter.castShadow = true; tt.add(platter);
  const spin = new THREE.Group(); spin.position.set(-0.045, 0.0975, 0); tt.add(spin);
  // grooves: fine rings, a matte gap between tracks and the run-out area
  const grooves = canvasTex(1024, 1024, (g, w, h) => {
    g.fillStyle = '#0a0909'; g.fillRect(0, 0, w, h);
    for (let r = 512; r > 170; r -= 1.4) {
      const v = 12 + rand() * 10 + (Math.abs(r - 400) < 4 || Math.abs(r - 320) < 4 || Math.abs(r - 250) < 3 ? 10 : 0);
      g.strokeStyle = `rgb(${v},${v},${v})`; g.lineWidth = 1; g.beginPath(); g.arc(w / 2, h / 2, r, 0, 7); g.stroke();
    }
  });
  const vinylMat = new THREE.MeshPhysicalMaterial({ map: grooves, color: 0xffffff, roughness: 0.38, metalness: 0, clearcoat: 0.6, clearcoatRoughness: 0.2, envMapIntensity: 0.3 });
  const vinylSide = new THREE.MeshStandardMaterial({ color: 0x0a0909, roughness: 0.4 });
  const record = new THREE.Mesh(new THREE.CylinderGeometry(0.15, 0.15, 0.0025, 128), [vinylSide, vinylMat, vinylSide]);
  record.castShadow = true; record.receiveShadow = true; spin.add(record);
  const labelMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.7 });
  const label = new THREE.Mesh(new THREE.CircleGeometry(0.05, 64), labelMat);
  label.rotation.x = -Math.PI / 2; label.position.y = 0.0014; spin.add(label);
  const spindle = new THREE.Mesh(new THREE.CylinderGeometry(0.0035, 0.0035, 0.018, 16), alu);
  spindle.position.y = 0.008; spin.add(spindle);

  // tonearm: pivot, counterweight, tube, headshell
  const arm = new THREE.Group(); arm.position.set(0.16, 0.08, -0.12); tt.add(arm);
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
  const knob = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 32), alu); knob.position.set(-0.19, 0.084, 0.145); tt.add(knob);
  const led = new THREE.Mesh(new THREE.SphereGeometry(0.003, 12, 12), new THREE.MeshStandardMaterial({ color: 0x331a00, emissive: 0xff8a2a, emissiveIntensity: 0 }));
  led.position.set(-0.16, 0.08, 0.152); tt.add(led);
  const ARM_REST = 0.05, ARM_PLAY = -0.42;
  swing.rotation.y = ARM_REST;

  /* ---------- light ---------- */
  const warm = new THREE.Color(0xffb46e);
  // the lamp's bulb: a spot pointing down from the lamp head (placed once the model has loaded) and a little glow
  const pool = new THREE.SpotLight(warm, 8, 4, 0.95, 0.75, 2);
  pool.castShadow = true; pool.shadow.mapSize.set(2048, 2048); pool.shadow.bias = -0.0004; pool.shadow.normalBias = 0.01; pool.shadow.camera.near = 0.03;
  pool.position.set(LAMP.x - 0.25, DESK_Y + 0.68, LAMP.z + 0.05); pool.target.position.set(LAMP.x - 0.45, DESK_Y, 0.3);
  scene.add(pool, pool.target);
  const glow = new THREE.PointLight(warm, 0.9, 0, 2); glow.position.copy(pool.position); scene.add(glow);
  const wash = new THREE.SpotLight(0xffc690, 6, 7, 0.6, 1, 2);   // soft light on the wall where the lyrics are, in the cover's colour
  wash.position.set(0.4, 2.4, 2.6); wash.target.position.set(-0.2, 1.4, 0); scene.add(wash, wash.target);
  const hemi = new THREE.HemisphereLight(0xbfa88f, 0x140e0a, 0.3); scene.add(hemi);
  // a coloured side light from the upper left, like a neon sign or a screen out of shot: the main mood light
  const side2 = new THREE.SpotLight(0xffb27a, 7, 8, 0.85, 1, 2);
  side2.position.set(-2.2, 2.7, 1.7); side2.target.position.set(-0.2, 1.2, 0.2); scene.add(side2, side2.target);
  // a second coloured light from the upper right, the cover's other colour, catching the objects on the desk
  const rim = new THREE.SpotLight(0xffc690, 0, 7, 0.75, 1, 2);
  rim.position.set(2.0, 2.4, 1.7); rim.target.position.set(0.2, 0.95, 0.3); scene.add(rim, rim.target);
  const fill = new THREE.DirectionalLight(0x8aa0c8, 0.16); fill.position.set(-3, 2, 3); scene.add(fill);   // faint cool light from a window
  const sun = new THREE.DirectionalLight(0xfff1dc, 0); sun.position.set(-3.5, 3.2, 2.2); sun.castShadow = false;
  sun.shadow.mapSize.set(2048, 2048); Object.assign(sun.shadow.camera, { left: -2.5, right: 2.5, top: 2, bottom: -1 }); sun.shadow.bias = -0.0004;
  scene.add(sun);

  /* ---------- photo-scanned objects ---------- */
  const gltf = new GLTFLoader();
  let lampLightMat = null;
  function place(name, setup) {
    gltf.load(ASSETS + `models/${name}/${name}.gltf`, (g) => {
      const root = g.scene;
      root.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = true; o.receiveShadow = true;
        const m = o.material; m.envMapIntensity = 0.45;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) if (m[k]) m[k].anisotropy = maxAniso;
        if (/_light$/.test(m.name)) { lampLightMat = m; m.emissive.set(0xffd9a8); m.emissiveIntensity = 6; o.castShadow = false; }
      });
      setup(root);
      scene.add(root);
      shadowsDirty = true;
    }, undefined, (e) => console.warn('Record Room: could not load', name, e && e.message));
  }
  place('desk_lamp_arm_01', (o) => {
    o.position.set(LAMP.x, DESK_Y, LAMP.z); o.rotation.y = LAMP.turn;
    // aim the light from where the model's bulb is
    o.updateMatrixWorld(true);
    const bulb = o.localToWorld(new THREE.Vector3(-0.005, 0.69, -0.177));
    pool.position.copy(bulb); glow.position.copy(bulb).add(new THREE.Vector3(0, 0.02, 0)); bulbGlow.position.copy(bulb).add(new THREE.Vector3(0, -0.03, 0));
    pool.target.position.set(bulb.x - 0.12, DESK_Y, bulb.z + 0.08); pool.target.updateMatrixWorld();
  });
  place('book_encyclopedia_set_01', (o) => { o.position.set(-1.42, DESK_Y, 0.02); o.rotation.y = 0; });
  place('potted_plant_04', (o) => { o.position.set(0.78, DESK_Y, 0.14); o.rotation.y = 0.6; o.scale.setScalar(1.15); });
  place('ceramic_vase_02', (o) => { o.position.set(-0.72, DESK_Y, 0.13); o.scale.setScalar(0.7); });

  /* ---------- soft contact shadows where things touch ---------- */
  const blob = canvasTex(128, 128, (g) => {
    const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(0.5, 'rgba(0,0,0,0.5)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
  }, false);
  function contact(x, z, w, d, o = 0.5, ry = 0) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), new THREE.MeshBasicMaterial({ map: blob, color: 0x000000, transparent: true, opacity: o, depthWrite: false }));
    m.rotation.x = -Math.PI / 2; m.rotation.z = ry; m.position.set(x, DESK_Y + 0.0006, z); m.renderOrder = 1; scene.add(m);
  }
  contact(0.22, 0.4, 0.6, 0.48, 0.55, 0.18); contact(LAMP.x, LAMP.z, 0.3, 0.3, 0.5); contact(0.78, 0.14, 0.26, 0.26, 0.55);
  contact(-0.72, 0.13, 0.2, 0.2, 0.6); contact(-1.16, 0.04, 0.66, 0.22, 0.5);
  // the wall darkens just above the desk, and the desk just in front of the wall
  const fadeUp = canvasTex(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, h, 0, 0); gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
  const fadeIn = canvasTex(8, 128, (g, w, h) => { const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(0,0,0,0.5)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, w, h); }, false);
  const aoWall = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.2), new THREE.MeshBasicMaterial({ map: fadeUp, transparent: true, depthWrite: false }));
  aoWall.position.set(-0.7, DESK_Y + 0.1, 0.001); scene.add(aoWall);
  const aoDesk = new THREE.Mesh(new THREE.PlaneGeometry(5.6, 0.12), new THREE.MeshBasicMaterial({ map: fadeIn, transparent: true, depthWrite: false, opacity: 0.8 }));
  aoDesk.rotation.x = -Math.PI / 2; aoDesk.position.set(-0.7, DESK_Y + 0.0005, 0.06); scene.add(aoDesk);

  /* ---------- dust in the lamp light ---------- */
  const dot = canvasTex(64, 64, (g) => {
    const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(255,240,220,1)'); r.addColorStop(1, 'rgba(255,240,220,0)');
    g.fillStyle = r; g.fillRect(0, 0, 64, 64);
  });
  const N = 140, dustGeo = new THREE.BufferGeometry(), dustPos = new Float32Array(N * 3), dustSeed = new Float32Array(N);
  for (let i = 0; i < N; i++) { dustPos[i * 3] = 0.2 + rand() * 0.8; dustPos[i * 3 + 1] = DESK_Y + rand() * 0.8; dustPos[i * 3 + 2] = 0.1 + rand() * 0.8; dustSeed[i] = rand() * 100; }
  dustGeo.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
  const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ size: 0.004, map: dot, transparent: true, opacity: 0.35, depthWrite: false, blending: THREE.AdditiveBlending, color: 0xffd9b0 }));
  scene.add(dust);

  /* ---------- lyrics, painted on the wall by light ---------- */
  const LW = 2048, LH = 1152;
  const lyrCanvas = document.createElement('canvas'); lyrCanvas.width = LW; lyrCanvas.height = LH;
  const lg = lyrCanvas.getContext('2d');
  const lyrTex = new THREE.CanvasTexture(lyrCanvas); lyrTex.colorSpace = THREE.SRGBColorSpace; lyrTex.anisotropy = maxAniso;
  const lyrMat = new THREE.MeshStandardMaterial({ map: lyrTex, transparent: true, roughness: 1, emissive: 0xffffff, emissiveMap: lyrTex, emissiveIntensity: 0.18, depthWrite: false });
  const lyrPlane = new THREE.Mesh(new THREE.PlaneGeometry(1.55, 1.55 * LH / LW), lyrMat);
  lyrPlane.position.set(-0.08, 1.38, 0.003); lyrPlane.receiveShadow = true; scene.add(lyrPlane);

  const L = { lines: [], head: { title: '', artist: '' }, idx: -1, scroll: 0, target: 0, dirty: true, layout: null, ink: '#f4e9da', plain: false, note: '' };
  const FONT = '"Instrument Serif", Georgia, serif';
  function layout() {
    const size = L.plain ? 118 : 150, lh = size * 1.06, maxW = LW - 120;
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

  /* ---------- no post-processing passes (they cost more than the room itself on a laptop GPU): the lens
     vignette is a page overlay and the bulb's glow is a halo sprite ---------- */
  const vignette = document.createElement('div');
  Object.assign(vignette.style, { position: 'absolute', inset: '0', pointerEvents: 'none', background: 'radial-gradient(ellipse 75% 70% at 50% 48%, transparent 55%, rgba(0,0,0,0.42) 100%)' });
  if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
  // a colour grade over the whole frame in the cover's two colours (soft light keeps the lyrics readable);
  // two layers cross-fade so a song change eases from one grade to the next
  const grades = [0, 1].map(() => {
    const d = document.createElement('div');
    Object.assign(d.style, { position: 'absolute', inset: '0', pointerEvents: 'none', mixBlendMode: 'soft-light', opacity: '0', transition: 'opacity 2.5s ease' });
    container.appendChild(d); return d;
  });
  let gradeOn = 0, gradeLevel = 0.5;
  function setGrade(a, b) {
    const next = grades[1 - gradeOn];
    next.style.background = a ? `radial-gradient(ellipse 90% 90% at 18% 22%, #${a.getHexString()} 0%, transparent 70%), radial-gradient(ellipse 90% 90% at 85% 80%, #${b.getHexString()} 0%, transparent 70%)` : 'none';
    next.style.opacity = String(gradeLevel); grades[gradeOn].style.opacity = '0'; gradeOn = 1 - gradeOn;
  }
  container.appendChild(vignette);
  const bulbGlow = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffd6a0, transparent: true, opacity: 0.85, blending: THREE.AdditiveBlending, depthWrite: false }));
  bulbGlow.scale.setScalar(0.32); bulbGlow.position.copy(glow.position); scene.add(bulbGlow);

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
      setMood(paletteOf(img));
    };
    img.src = src;
  }
  // The room's mood follows the cover: its strongest colour tints the lamp and the backlight, a second
  // colour tints the light on the wall and the window, and the shadows pick up a dark shade of both.
  function paletteOf(img) {
    const n = 32, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, n, n);
    const d = g.getImageData(0, 0, n, n).data, bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let lum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const col = new THREE.Color().setRGB(d[i] / 255, d[i + 1] / 255, d[i + 2] / 255, THREE.SRGBColorSpace), hsl = {};
      col.getHSL(hsl); lum += hsl.l;
      const w = hsl.s * Math.min(1, hsl.l * 2.2) * (1 - Math.abs(hsl.l - 0.5));   // vivid mid-tones count most
      const bn = bins[Math.floor(hsl.h * 12) % 12]; bn.w += w; bn.r += col.r * w; bn.g += col.g * w; bn.b += col.b * w;
    }
    const order = bins.map((b, i) => ({ ...b, i })).filter(b => b.w > 0).sort((x, y) => y.w - x.w);
    const pick = (b) => new THREE.Color(b.r / b.w, b.g / b.w, b.b / b.w);
    const first = order[0], second = order.find(b => Math.min(Math.abs(b.i - first.i), 12 - Math.abs(b.i - first.i)) >= 2 && b.w > first.w * 0.15) || first;
    const total = order.reduce((s, b) => s + b.w, 0) / (n * n);
    return first && total > 0.03 ? { main: pick(first), second: pick(second), lum: lum / (n * n) } : null;   // a black-and-white cover keeps the warm lamp
  }
  const WARM = new THREE.Color(0xffb46e);
  const mood = { lamp: WARM.clone(), wash: new THREE.Color(0xffc690), halo: new THREE.Color(0xd6a05c), sky: new THREE.Color(0xbfa88f), ground: new THREE.Color(0x140e0a), fill: new THREE.Color(0x8aa0c8), side: new THREE.Color(0xffb27a), wall: new THREE.Color(0xd8cbbb), rim: new THREE.Color(0xffc690), rimOn: 0, desk: new THREE.Color(0xb58f72), exposure: 1 };
  function vivid(c, l) { const h = {}; c.getHSL(h); return new THREE.Color().setHSL(h.h, Math.min(1, h.s * 1.2 + 0.1), l); }
  function setMood(p) {
    if (!p) { mood.lamp.copy(WARM); mood.wash.set(0xffc690); mood.halo.set(0xd6a05c); mood.sky.set(0xbfa88f); mood.ground.set(0x140e0a); mood.fill.set(0x8aa0c8); mood.side.set(0xffb27a); mood.wall.set(0xd8cbbb); mood.rimOn = 0; mood.desk.set(0xb58f72); mood.exposure = 1; setGrade(null); return; }
    mood.lamp.copy(WARM).lerp(vivid(p.main, 0.7), 0.75);               // still a lamp: warm, but in the cover's key
    mood.wash.copy(vivid(p.second, 0.66));
    mood.side.copy(vivid(p.main, 0.6));
    mood.wall.set(0xd8cbbb).lerp(vivid(p.main, 0.55), 0.5);
    mood.desk.set(0xb58f72).lerp(vivid(p.main, 0.5), 0.3);
    mood.rim.copy(vivid(p.second, 0.6)); mood.rimOn = 5;
    mood.exposure = 0.86 + 0.3 * Math.min(1, p.lum / 0.6);   // dark covers make a darker room
    setGrade(vivid(p.main, 0.5), vivid(p.second, 0.5));
    mood.halo.copy(vivid(p.main, 0.6));
    mood.sky.copy(vivid(p.second, 0.45)); mood.ground.copy(vivid(p.main, 0.06));
    mood.fill.copy(vivid(p.second, 0.6));
  }
  function setAccent(r, g, b) { state.accent.setRGB(r / 255, g / 255, b / 255, THREE.SRGBColorSpace); }
  function setPlaying(p) { state.playing = !!p; }
  function setLyrics(lines, head, plain) { L.lines = lines || []; L.head = head || L.head; L.plain = !!plain; L.layout = null; L.idx = -1; retarget(); L.scroll = L.target; L.dirty = true; }
  function setIndex(i) { if (i !== L.idx) { L.idx = i; retarget(); trimCache(); L.dirty = true; } }
  function setNote(n) { if (n !== L.note) { L.note = n || ''; L.dirty = true; } }
  function setDay(day) {
    state.day = !!day;
    L.ink = day ? '#2a2119' : '#f4e9da'; cache.clear(); L.dirty = true;
    scene.background.set(day ? 0xcfc4b4 : 0x0b0908);
    wallMat.color.set(day ? 0xf2ebe2 : 0xd8cbbb); side.material.color.copy(wallMat.color);
    lyrMat.emissiveIntensity = day ? 0 : 0.18;
    side2.intensity = day ? 0 : 7; if (day) { rim.intensity = 0; deskMat.color.set(0xb58f72); } gradeLevel = day ? 0.25 : 0.5; outsideMat.color.set(day ? 0xffffff : 0xb0b0b0); moon.intensity = day ? 0 : 2.2; grades[gradeOn].style.opacity = String(gradeLevel); hemi.intensity = day ? 1.1 : 0.3; sun.intensity = day ? 2.4 : 0; fill.intensity = day ? 0.3 : 0.16;
    haloMat.opacity = day ? 0.25 : 0.85; pool.intensity = day ? 3 : 8; glow.intensity = day ? 0.25 : 0.6; wash.intensity = day ? 1.2 : 6;
    if (lampLightMat) lampLightMat.emissiveIntensity = day ? 1.5 : 6;
    renderer.toneMappingExposure = day ? 0.95 : 1.0;
    vignette.style.opacity = day ? '0.5' : '1'; bulbGlow.material.opacity = day ? 0.2 : 0.85;
    dust.visible = !day; sun.castShadow = state.day; sun.visible = state.day; shadowsDirty = true;
  }

  /* ---------- size and loop ---------- */
  function resize() {
    const w = container.clientWidth || window.innerWidth, h = container.clientHeight || window.innerHeight;
    renderer.setSize(w, h);
    camera.aspect = w / h;
    // narrow screens: step back and turn more square to the wall so the lyrics still fit
    const narrow = Math.max(0, 1.78 - camera.aspect);   // 16:9 is the reference framing
    camera.fov = 33 + narrow * 20;
    CAM.set(0.32 - narrow * 0.3, 1.3 + narrow * 0.15, 2.35 + narrow * 1.4);
    LOOK.set(-0.08, 1.2 + narrow * 0.1, 0.05);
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

    // the mood eases towards the cover's colours over a couple of seconds
    const k = Math.min(1, dt * 0.9);
    pool.color.lerp(mood.lamp, k); glow.color.copy(pool.color);
    wash.color.lerp(mood.wash, k); haloMat.color.lerp(mood.halo, k);
    hemi.color.lerp(mood.sky, k); hemi.groundColor.lerp(mood.ground, k); fill.color.lerp(mood.fill, k); side2.color.lerp(mood.side, k);
    if (!state.day) {
      wallMat.color.lerp(mood.wall, k); side.material.color.copy(wallMat.color); deskMat.color.lerp(mood.desk, k);
      rim.color.lerp(mood.rim, k); rim.intensity += (mood.rimOn - rim.intensity) * k;
      renderer.toneMappingExposure += (mood.exposure - renderer.toneMappingExposure) * k;
    }

    // camera: a slow, small drift, like a camera on a breathing tripod
    camera.position.set(CAM.x + Math.sin(t * 0.21) * 0.02, CAM.y + Math.sin(t * 0.17 + 1) * 0.008, CAM.z + Math.sin(t * 0.13) * 0.02);
    camera.lookAt(LOOK);

    // dust drifts
    if (dust.visible) {
      const p = dustGeo.attributes.position.array;
      for (let i = 0; i < N; i++) {
        p[i * 3] += Math.sin(t * 0.3 + dustSeed[i]) * 0.0003; p[i * 3 + 1] += 0.0002 + Math.cos(t * 0.2 + dustSeed[i]) * 0.00015;
        if (p[i * 3 + 1] > DESK_Y + 0.85) p[i * 3 + 1] = DESK_Y + 0.02;
      }
      dustGeo.attributes.position.needsUpdate = true;
    }

    // lyrics glide to the current line
    const ds = L.target - L.scroll;
    if (Math.abs(ds) > 0.5) { L.scroll += ds * Math.min(1, dt * 9); L.dirty = true; } else if (ds) { L.scroll = L.target; L.dirty = true; }
    if (L.dirty) { drawLyrics(); L.dirty = false; }

    if (shadowsDirty) { renderer.shadowMap.needsUpdate = true; shadowsDirty = false; }
    renderer.render(scene, camera);
  }
  loop();

  return {
    setCover, setAccent, setPlaying, setLyrics, setIndex, setNote, setDay,
    relayout() { L.layout = null; retarget(); L.scroll = L.target; L.dirty = true; },
    stop() { running = false; },
    // average milliseconds for one full frame on this GPU (for tuning): renders n frames and waits for the GPU
    bench(n = 30) {
      const gl = renderer.getContext(), px = new Uint8Array(4);
      renderer.render(scene, camera); gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const t = performance.now();
      for (let i = 0; i < n; i++) renderer.render(scene, camera);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return (performance.now() - t) / n;
    },
    renderer, scene, _dbg: { pool, wash, glow, sun },
  };
}
