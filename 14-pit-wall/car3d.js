// Car3D: a small WebGL wind tunnel. Lofted bodywork, airfoil wings, lathed tyres, a studio light rig,
// a rolling road, streamlines from a potential-flow field (sources, sinks and their ground images)
// with particles riding them, and a surface pressure view. No libraries. Units are metres; +x is forward.
(() => {
  const C3 = { ok: false };
  window.Car3D = C3;
  let gl, cv, progM, progG, progL, meshes = [], ground, flow = null, raf = 0, live = false, visible = true;
  let yaw = -0.62, pitch = 0.2, dist = 7.4, tYaw = yaw, tPitch = pitch, tDist = dist;
  const st = { su: { fw: 6, rw: 6, rh: 34, st: 6, bb: 56.5, tp: 23 }, ws: 250, mode: 'flow', df: 1, comp: 'M' };
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const t0 = performance.now();

  /* ---------- small vector and matrix helpers (column-major, like GL) ---------- */
  const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const norm = a => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
  const I4 = () => new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const mul = (a, b) => { const r = new Float32Array(16); for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) { let s = 0; for (let k = 0; k < 4; k++) s += a[i + 4 * k] * b[k + 4 * j]; r[i + 4 * j] = s; } return r; };
  const T = (x, y, z) => { const m = I4(); m[12] = x; m[13] = y; m[14] = z; return m; };
  const Rz = a => { const m = I4(), c = Math.cos(a), s = Math.sin(a); m[0] = c; m[1] = s; m[4] = -s; m[5] = c; return m; };
  const persp = (f, a, n, fa) => { const t = 1 / Math.tan(f / 2); return new Float32Array([t / a, 0, 0, 0, 0, t, 0, 0, 0, 0, (fa + n) / (n - fa), -1, 0, 0, 2 * fa * n / (n - fa), 0]); };
  const look = (e, c, u) => { const z = norm(sub(e, c)), x = norm(cross(u, z)), y = cross(z, x); return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, e), -dot(y, e), -dot(z, e), 1]); };
  const nm3 = m => new Float32Array([m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]);

  /* ---------- geometry builders ---------- */
  class Geo { constructor() { this.p = []; this.i = []; } v(x, y, z) { this.p.push(x, y, z); return this.p.length / 3 - 1; } q(a, b, c, d) { this.i.push(a, b, c, a, c, d); } t(a, b, c) { this.i.push(a, b, c); } }
  function normals(g) {
    const p = g.p, n = new Float32Array(p.length);
    for (let k = 0; k < g.i.length; k += 3) {
      const a = g.i[k] * 3, b = g.i[k + 1] * 3, c = g.i[k + 2] * 3;
      const f = cross([p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]);
      for (const v of [a, b, c]) { n[v] += f[0]; n[v + 1] += f[1]; n[v + 2] += f[2]; }
    }
    for (let v = 0; v < n.length; v += 3) { const l = Math.hypot(n[v], n[v + 1], n[v + 2]) || 1; n[v] /= l; n[v + 1] /= l; n[v + 2] /= l; }
    return n;
  }
  const crm = (a, b, c, d, t) => .5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
  // loft: stations [x, width, height, centre y, squareness, centre z] joined by a smooth spline
  function loft(stn, M = 40, K = 5, caps = true) {
    const g = new Geo(), S = [];
    for (let i = 0; i < stn.length - 1; i++) for (let k = 0; k < K; k++) {
      const a = stn[Math.max(0, i - 1)], b = stn[i], c = stn[i + 1], d = stn[Math.min(stn.length - 1, i + 2)];
      S.push(b.map((_, j) => crm(a[j], b[j], c[j], d[j], k / K)));
    }
    S.push(stn[stn.length - 1]);
    for (const [x, w, h, yc, n, zc = 0] of S) for (let m = 0; m < M; m++) {
      const a = 2 * Math.PI * m / M, c = Math.cos(a), s = Math.sin(a), e = 2 / n;
      g.v(x, yc + h / 2 * Math.sign(s) * Math.abs(s) ** e, zc + w / 2 * Math.sign(c) * Math.abs(c) ** e);
    }
    for (let r = 0; r < S.length - 1; r++) for (let m = 0; m < M; m++) g.q(r * M + m, r * M + (m + 1) % M, (r + 1) * M + (m + 1) % M, (r + 1) * M + m);
    if (caps) for (const r of [0, S.length - 1]) {
      const [x, , , yc, , zc = 0] = S[r], c = g.v(x, yc, zc);
      for (let m = 0; m < M; m++) g.t(c, r * M + m, r * M + (m + 1) % M);
    }
    return g;
  }
  // airfoil extruded along z; leading edge at the origin, chord along -x; camber bows the suction side down
  function wing(chord, thick, camber, z0, z1, P = 14) {
    const g = new Geo(), pr = [];
    for (let i = 0; i <= P; i++) {
      const x = (1 - Math.cos(Math.PI * i / P)) / 2, yt = 5 * thick * (.2969 * Math.sqrt(x) - .126 * x - .3516 * x * x + .2843 * x ** 3 - .1036 * x ** 4), yc = -camber * 4 * x * (1 - x);
      pr.push([x, yc + yt], [x, yc - yt]);
    }
    const up = pr.filter((_, k) => k % 2 === 0), lo = pr.filter((_, k) => k % 2 === 1);
    const ring = [...up.slice().reverse(), ...lo.slice(1)].map(([x, y]) => [-x * chord, y * chord]), R = ring.length;
    for (const z of [z0, z1]) for (const [x, y] of ring) g.v(x, y, z);
    for (let k = 0; k < R - 1; k++) g.q(k, k + 1, R + k + 1, R + k);
    for (const z of [z0, z1]) { const b = g.p.length / 3; for (const [x, y] of ring) g.v(x, y, z); for (let k = 1; k < R - 1; k++) g.t(b, b + k, b + k + 1); }
    return g;
  }
  function box(x0, x1, y0, y1, z0, z1) {
    const g = new Geo(), F = [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]], [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]], [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]]];
    for (const f of F) { const b = g.p.length / 3; f.forEach(p => g.v(...p)); g.q(b, b + 1, b + 2, b + 3); }
    return g;
  }
  function tube(pts, r, S = 10) {
    const g = new Geo();
    pts.forEach((p, i) => {
      const t = norm(sub(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]));
      let a = cross(t, [0, 1, 0]); if (Math.hypot(...a) < .1) a = cross(t, [1, 0, 0]); a = norm(a); const b = cross(t, a);
      for (let k = 0; k < S; k++) { const q = 2 * Math.PI * k / S, c = Math.cos(q) * r, s = Math.sin(q) * r; g.v(p[0] + a[0] * c + b[0] * s, p[1] + a[1] * c + b[1] * s, p[2] + a[2] * c + b[2] * s); }
    });
    for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < S; k++) g.q(i * S + k, i * S + (k + 1) % S, (i + 1) * S + (k + 1) % S, (i + 1) * S + k);
    return g;
  }
  // lathe around the z axis: profile [[radius, z], ...]
  function lathe(pr, S = 56) {
    const g = new Geo();
    for (const [r, z] of pr) for (let k = 0; k < S; k++) { const q = 2 * Math.PI * k / S; g.v(r * Math.cos(q), r * Math.sin(q), z); }
    for (let i = 0; i < pr.length - 1; i++) for (let k = 0; k < S; k++) g.q(i * S + k, i * S + (k + 1) % S, (i + 1) * S + (k + 1) % S, (i + 1) * S + k);
    return g;
  }
  function plate(outline, y0, y1) { // convex outline in x-z, extruded in y
    const g = new Geo(), n = outline.length;
    for (const y of [y0, y1]) { const c = g.v(0, y, 0), b = g.p.length / 3; outline.forEach(([x, z]) => g.v(x, y, z)); for (let k = 0; k < n; k++) g.t(c, b + k, b + (k + 1) % n); }
    for (let k = 0; k < n; k++) { const [xa, za] = outline[k], [xb, zb] = outline[(k + 1) % n], b = g.p.length / 3; g.v(xa, y0, za); g.v(xb, y0, zb); g.v(xb, y1, zb); g.v(xa, y1, za); g.q(b, b + 1, b + 2, b + 3); }
    return g;
  }
  const mirrorZ = g => { const h = new Geo(); h.p = g.p.map((v, k) => k % 3 === 2 ? -v : v); h.i = g.i.slice(); return h; };

  /* ---------- materials: base colour (linear), clearcoat, shininess, specular, emissive, pressure-coloured ---------- */
  const MAT = {
    paint: [[.55, .012, .03], .9, 90, .5, 0, 1],
    paintDark: [[.24, .004, .012], .8, 70, .4, 0, 1],
    carbon: [[.03, .032, .036], .45, 50, .35, 0, 1],
    tyre: [[.022, .022, .024], .05, 10, .05, 0, 0],
    rim: [[.09, .09, .1], .5, 60, .6, 0, 0],
    helmet: [[.8, .78, .74], .8, 90, .5, 0, 0],
    visor: [[.01, .012, .02], 1, 120, .8, 0, 0],
    inlet: [[.004, .004, .005], .1, 10, .05, 0, 0],
    white: [[.75, .75, .73], .7, 80, .4, 0, 1],
    light: [[1, .05, .05], 0, 10, 0, 1.6, 0],
    comp: [[.9, .62, .02], .1, 20, .1, 0, 0]
  };

  /* ---------- the car ---------- */
  const HUBS = [[1.72, .36, .8, .3], [1.72, .36, -.8, .3], [-1.72, .36, .78, .38], [-1.72, .36, -.78, .38]];
  function buildCar() {
    const L = [];
    const add = (g, mat, grp = 'body', extra = {}) => L.push({ g, mat, grp, ...extra });
    // monocoque, nose and engine cover
    add(loft([
      [2.8, .05, .04, .26, 2], [2.62, .15, .1, .27, 2.4], [2.25, .25, .16, .3, 2.6], [1.75, .33, .23, .35, 3], [1.25, .43, .33, .41, 3.2],
      [.8, .55, .43, .47, 3.4], [.3, .65, .5, .5, 3.6], [-.1, .72, .62, .52, 3.6], [-.42, .62, .84, .55, 3.1], [-.9, .5, .66, .5, 3],
      [-1.5, .36, .46, .44, 2.8], [-2.0, .25, .31, .4, 2.6], [-2.36, .15, .19, .38, 2.4], [-2.46, .05, .07, .38, 2]
    ], 48, 6), 'paint');
    // cockpit opening and driver
    add(loft([[.95, .02, .02, .74, 2], [.85, .3, .08, .745, 2.4], [.45, .46, .1, .75, 2.6], [.05, .44, .1, .75, 2.6], [-.05, .02, .02, .75, 2]], 32, 4), 'inlet');
    add(loft([[.42, .02, .02, .84, 2], [.36, .2, .2, .84, 2], [.22, .27, .27, .83, 2], [.08, .2, .2, .82, 2], [.02, .02, .02, .82, 2]], 24, 4), 'helmet');
    add(loft([[.42, .02, .02, .86, 2], [.39, .19, .06, .86, 2.4], [.33, .25, .07, .86, 2.4], [.29, .02, .02, .86, 2]], 20, 3, true), 'visor');
    // airbox inlet and the white roll-hoop accent
    add(loft([[-.12, .02, .02, .95, 2], [-.15, .2, .14, .93, 2.6], [-.2, .02, .02, .93, 2]], 20, 3), 'inlet');
    add(tube([[-.2, .96, 0], [-.6, .9, 0], [-1.2, .73, 0], [-1.8, .56, 0]], .012, 6), 'white');
    // sidepods, mirrored, with dark inlets
    const pod = [[.55, .3, .28, .42, 4, .56], [.15, .4, .34, .4, 4, .57], [-.45, .37, .3, .36, 3.6, .53], [-1.05, .26, .22, .3, 3, .45], [-1.55, .13, .14, .26, 2.6, .35], [-1.8, .04, .06, .24, 2, .3]];
    const pg = loft(pod, 36, 5); add(pg, 'paint'); add(mirrorZ(pg), 'paint');
    const ig = loft([[.56, .27, .25, .42, 4, .56], [.555, .02, .02, .42, 4, .56]], 36, 2, false); add(ig, 'inlet'); add(mirrorZ(ig), 'inlet');
    // floor, plank and diffuser upsweep
    add(plate([[1.3, .28], [.75, .9], [-1.35, .9], [-1.95, .55], [-1.95, -.55], [-1.35, -.9], [.75, -.9], [1.3, -.28]], .045, .07), 'carbon');
    add(box(-2.25, -1.9, .07, .3, -.5, .5), 'carbon');
    // halo
    const hp = []; for (let k = 0; k <= 24; k++) { const f = -Math.PI * .82 + Math.PI * 1.64 * k / 24; hp.push([.28 + .42 * Math.cos(f), .95 - .05 * (1 - Math.cos(f)), .27 * Math.sin(f)]); }
    add(tube([[hp[0][0] - .05, .7, hp[0][2] * 1.2], ...hp, [hp[24][0] - .05, .7, hp[24][2] * 1.2]], .024), 'carbon');
    add(tube([[.7, .95, 0], [.78, .85, 0], [.84, .74, 0]], .028), 'carbon');
    // mirrors
    for (const s of [1, -1]) { add(tube([[.72, .7, .3 * s], [.7, .8, .42 * s]], .012, 6), 'carbon'); add(box(.62, .74, .78, .84, .38 * s - .07, .38 * s + .07), 'paint'); }
    // front wing: three elements, endplates, nose pillars; flaps pivot with the setting
    add(wing(.36, .1, .035, -.96, .96), 'carbon', 'fw0', { le: [2.95, .09, 0] });
    add(wing(.22, .09, .03, -.96, .96), 'carbon', 'fw1', { le: [2.6, .16, 0] });
    add(wing(.16, .09, .02, -.96, .96), 'paint', 'fw2', { le: [2.38, .23, 0] });
    for (const s of [1, -1]) { add(box(2.2, 2.98, .05, .3, .955 * s - .008, .955 * s + .008), 'carbon'); add(box(2.45, 2.62, .1, .26, .11 * s - .02, .11 * s + .02), 'carbon'); }
    // rear wing: main plane and flap, endplates, beam wing, swan-neck pillar, rain light
    add(wing(.34, .1, .04, -.5, .5), 'carbon', 'rw0', { le: [-2.18, .82, 0] });
    add(wing(.22, .09, .03, -.5, .5), 'paint', 'rw1', { le: [-2.48, .93, 0] });
    add(wing(.15, .1, .02, -.42, .42), 'carbon', 'bw', { le: [-2.22, .5, 0] });
    for (const s of [1, -1]) add(box(-2.75, -2.12, .42, 1.02, .505 * s - .008, .505 * s + .008), 'carbon');
    add(tube([[-2.2, .42, 0], [-2.32, .62, 0], [-2.36, .84, 0]], .025, 8), 'carbon');
    add(box(-2.5, -2.44, .36, .42, -.05, .05), 'light');
    // suspension wishbones and push/pull rods
    for (const [hx, hy, hz] of HUBS) {
      const s = Math.sign(hz), f = hx > 0, cx = f ? hx : hx, w = .26 * s;
      for (const [dx, y] of [[-.22, .48], [.22, .48], [-.22, .28], [.22, .28]]) add(tube([[cx + dx, y + (f ? .05 : 0), w], [hx, hy + (y > .4 ? .1 : -.08), hz - .16 * s]], .013, 6), 'carbon');
    }
    // wheels: slick, rim, compound band; built at the origin and placed by a matrix
    HUBS.forEach(([x, y, z, w], k) => {
      const s = Math.sign(z), h = w / 2;
      const tp = [[.23, -h], [.3, -h - .002], [.345, -h + .012], [.36, -h + .05], [.362, 0], [.36, h - .05], [.345, h - .012], [.3, h + .002], [.23, h]].map(([r, a]) => [r, a * s]);
      L.push({ g: lathe(tp), mat: 'tyre', grp: 'wheel', hub: [x, y, z] });
      L.push({ g: lathe([[.31, (h + .004) * s], [.325, (h + .004) * s]].map(([r, a]) => [r, a])), mat: 'comp', grp: 'wheel', hub: [x, y, z] });
      L.push({ g: lathe([[.23, (h - .01) * s], [.2, (h - .04) * s], [.06, (h - .06) * s], [.02, (h - .03) * s]]), mat: 'rim', grp: 'wheel', hub: [x, y, z] });
      for (let k2 = 0; k2 < 5; k2++) { const q = k2 * 2 * Math.PI / 5; L.push({ g: tube([[.05 * Math.cos(q), .05 * Math.sin(q), (h - .05) * s], [.2 * Math.cos(q + .2), .2 * Math.sin(q + .2), (h - .03) * s]], .014, 5), mat: 'rim', grp: 'wheel', hub: [x, y, z] }); }
    });
    return L;
  }

  /* ---------- flow field: freestream plus sources/sinks (with ground images) plus wing downwash ---------- */
  let SRC = [];
  function sources() {
    const s = [], pair = (x0, x1, y, z, R) => { const m = Math.PI * R * R; s.push([x0, y, z, m], [x1, y, z, -m]); };
    pair(2.7, -2.4, .34, 0, .14); pair(1.8, -2.0, .42, 0, .2); pair(1.0, -1.4, .5, 0, .23); pair(.05, -.9, .74, 0, .2);
    for (const z of [.55, -.55]) pair(.5, -1.6, .38, z, .2);
    for (const [x, y, z] of HUBS) { const d = .24, m = 2 * Math.PI * .37 ** 3 / d; s.push([x + d / 2, y, z, m], [x - d / 2, y, z, -m]); }
    SRC = [...s, ...s.map(([x, y, z, m]) => [x, -y, z, m])];
  }
  const Gs = (d, w) => Math.exp(-(d * d) / (w * w));
  function vel(x, y, z) {
    let vx = -1, vy = 0, vz = 0;
    for (const [sx, sy, sz, m] of SRC) {
      const dx = x - sx, dy = y - sy, dz = z - sz, r2 = dx * dx + dy * dy + dz * dz + .004, k = m / (4 * Math.PI * r2 * Math.sqrt(r2));
      vx += dx * k; vy += dy * k; vz += dz * k;
    }
    const su = st.su, inZ = (w) => 1 / (1 + Math.exp((Math.abs(z) - w) * 30));
    vy += (.2 + su.fw * .035) * Gs(x - 2.3, .45) * Gs(y - .2, .16) * inZ(.95);
    vy += (.2 + su.rw * .05) * (Gs(x + 2.55, .4) * Gs(y - .88, .28) + .5 * (x < -2.6 ? Gs(y - 1, .45) * Math.exp((x + 2.6) / 2) : 0)) * inZ(.52);
    vy += (.15 + .25 * st.df) * Gs(x + 2.05, .35) * Gs(y - .15, .14) * inZ(.8);
    const sp = Math.hypot(vx, vy, vz); if (sp > 2.2) { vx *= 2.2 / sp; vy *= 2.2 / sp; vz *= 2.2 / sp; }
    return [vx, vy, vz];
  }
  function streamlines() {
    sources();
    const P = [], A = [], idx = [];
    const ys = [.06, .2, .38, .6, .85, 1.12], zs = [-1.05, -.7, -.42, -.16, .16, .42, .7, 1.05];
    for (const y0 of ys) for (const z0 of zs) {
      let p = [4.6, y0, z0], s = 0, n0 = P.length / 5;
      for (let k = 0; k < 330; k++) {
        const v = vel(...p), sp = Math.hypot(...v);
        P.push(p[0], p[1], p[2], Math.min(1, Math.max(0, (sp - .55) / 1))); P.push(s);
        if (k > 0) idx.push(n0 + k - 1, n0 + k);
        const h = .035, m = [p[0] + v[0] / sp * h / 2, p[1] + v[1] / sp * h / 2, p[2] + v[2] / sp * h / 2], v2 = vel(...m), s2 = Math.hypot(...v2);
        p = [p[0] + v2[0] / s2 * h, Math.max(.015, p[1] + v2[1] / s2 * h), p[2] + v2[2] / s2 * h]; s += h;
        if (p[0] < -6) break;
      }
    }
    const big = P.length / 5 > 65000;
    return { data: new Float32Array(P), idx: big ? new Uint32Array(idx) : new Uint16Array(idx), n: P.length / 5, big };
  }
  // pressure coefficient per vertex: stagnation on forward faces, suction round shoulders and under wings and floor
  function pressure(m) {
    const p = m.g.p, n = m.n, c = new Float32Array(p.length / 3), su = st.su;
    const wingLoad = m.grp.startsWith('fw') ? .6 + su.fw * .12 : m.grp.startsWith('rw') ? .6 + su.rw * .14 : m.grp === 'bw' ? .9 : 0;
    for (let k = 0; k < c.length; k++) {
      const nx = n[3 * k], ny = n[3 * k + 1], y = p[3 * k + 1] + (m.le ? m.le[1] : 0);
      let cp = nx > 0 ? 1 - (1 - nx * nx) * 2.2 : -1.1 * (1 - nx * nx) - .25 * nx * nx;
      if (ny > .4) cp -= .5 * ny;
      if (wingLoad) cp = ny < -.2 ? -1.2 - wingLoad * (-ny) : ny > .2 ? .2 + .4 * wingLoad * ny : cp;
      if (!wingLoad && ny < -.5 && y < .2) cp -= st.df * 1.8 * (1 - y / .2);
      c[k] = Math.max(-3.5, Math.min(1, cp));
    }
    return c;
  }

  /* ---------- GL plumbing ---------- */
  function sh(type, src) { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; }
  function prog(vs, fs) { const p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p); if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p)); const u = {}, n = gl.getProgramParameter(p, gl.ACTIVE_UNIFORMS); for (let i = 0; i < n; i++) { const a = gl.getActiveUniform(p, i).name.replace('[0]', ''); u[a] = gl.getUniformLocation(p, a); } return { p, u, a: k => gl.getAttribLocation(p, k) }; }
  const buf = (d, t = gl.ARRAY_BUFFER, u = gl.STATIC_DRAW) => { const b = gl.createBuffer(); gl.bindBuffer(t, b); gl.bufferData(t, d, u); return b; };
  const TONE = `vec3 tone(vec3 c){c=c*1.6/(1.+c*1.6);return pow(c,vec3(1./2.2));}`;
  const CPC = `vec3 cpCol(float c){float t=clamp((c+3.)/4.,0.,1.);vec3 a=vec3(.02,.06,.6),b=vec3(.02,.45,.75),m=vec3(.1,.7,.2),d=vec3(.9,.7,.03),e=vec3(.85,.04,.02);
    return t<.25?mix(a,b,t*4.):t<.5?mix(b,m,(t-.25)*4.):t<.75?mix(m,d,(t-.5)*4.):mix(d,e,(t-.75)*4.);}`;
  function initGL() {
    progM = prog(`attribute vec3 aP;attribute vec3 aN;attribute float aC;uniform mat4 uM,uVP;uniform mat3 uNM;varying vec3 vW,vN;varying float vC;
      void main(){vec4 w=uM*vec4(aP,1.);vW=w.xyz;vN=uNM*aN;vC=aC;gl_Position=uVP*w;}`,
      `precision highp float;varying vec3 vW,vN;varying float vC;uniform vec3 uEye,uBase;uniform float uCoat,uShin,uSpec,uEmis,uCp;
      ${TONE}${CPC}
      vec3 env(vec3 r){float k=clamp(r.y*.5+.5,0.,1.);vec3 c=mix(vec3(.012,.013,.016),vec3(.07,.075,.09),k);
        c+=vec3(2.2)*smoothstep(.86,.93,r.y)*smoothstep(.75,.35,abs(r.x));
        c+=vec3(.9,.95,1.)*.8*smoothstep(.8,.9,abs(r.z))*smoothstep(-.05,.25,r.y)*smoothstep(.7,.2,abs(r.x));
        c+=vec3(1.)*.6*smoothstep(.9,.97,r.x)*smoothstep(-.1,.2,r.y);return c;}
      void main(){vec3 N=normalize(vN),V=normalize(uEye-vW);if(dot(N,V)<0.)N=-N;
        vec3 L=normalize(vec3(.3,.9,.4)),L2=normalize(vec3(-.6,.35,-.7)),H=normalize(L+V);
        vec3 base=uCp>.5?cpCol(vC):uBase;float coat=uCp>.5?.15:uCoat;
        vec3 amb=mix(vec3(.02,.02,.025),vec3(.12,.13,.15),N.y*.5+.5);
        float d=max(dot(N,L),0.)*1.15+max(dot(N,L2),0.)*.25;
        float sp=pow(max(dot(N,H),0.),uShin)*uSpec;float fr=pow(1.-max(dot(N,V),0.),5.);
        vec3 c=base*(amb+d)+sp+env(reflect(-V,N))*coat*(.05+.95*fr);
        c*=mix(.35,1.,smoothstep(.0,.22,vW.y));c+=uBase*uEmis;gl_FragColor=vec4(tone(c),1.);}`);
    progG = prog(`attribute vec3 aP;uniform mat4 uVP;varying vec3 vW;void main(){vW=aP;gl_Position=uVP*vec4(aP,1.);}`,
      `precision highp float;varying vec3 vW;uniform float uT,uV;uniform vec3 uH[4];${TONE}
      void main(){vec2 p=vW.xz;vec3 c=vec3(.016,.017,.02);
        vec2 g=abs(fract(p)-.5);c+=smoothstep(.485,.5,max(g.x,g.y))*.018;
        float belt=step(abs(p.y),1.25)*step(abs(p.x),3.6);
        float s=smoothstep(.42,.5,abs(fract((p.x+uT*uV)*1.4)-.5));
        c=mix(c,vec3(.03,.032,.037)+s*.02,belt);
        c+=belt*vec3(.012)*smoothstep(1.2,1.25,abs(p.y));
        float d=length(vec2(p.x/2.8,p.y/1.05));c*=mix(.18,1.,smoothstep(.45,1.2,d));
        for(int i=0;i<4;i++){c*=mix(.25,1.,smoothstep(.05,.42,length(p-uH[i].xz)));}
        c*=smoothstep(16.,4.,length(p));gl_FragColor=vec4(tone(c),1.);}`);
    progL = prog(`attribute vec3 aP;attribute float aS,aL;uniform mat4 uVP;uniform float uPt;varying float vS,vL;
      void main(){vS=aS;vL=aL;gl_PointSize=uPt;gl_Position=uVP*vec4(aP,1.);}`,
      `precision highp float;varying float vS,vL;uniform float uT,uF,uPts,uA;
      vec3 sc(float t){vec3 a=vec3(.1,.25,.9),b=vec3(.1,.8,.85),m=vec3(.95,.85,.2),e=vec3(1.,.25,.15);return t<.33?mix(a,b,t*3.):t<.66?mix(b,m,(t-.33)*3.):mix(m,e,(t-.66)*3.);}
      void main(){vec3 c=sc(vS);float a=uA;
        if(uPts>.5){float ph=fract(vL*.55-uT*uF*.6);if(ph>.022)discard;a=.9;c=mix(c,vec3(1.),.25);
          vec2 q=gl_PointCoord-.5;if(dot(q,q)>.25)discard;}
        gl_FragColor=vec4(c*a,a);}`);
  }
  function upload() {
    meshes = buildCar().map(m => {
      m.n = normals(m.g);
      return { ...m, cnt: m.g.i.length, pb: buf(new Float32Array(m.g.p)), nb: buf(m.n), cb: buf(new Float32Array(m.g.p.length / 3), gl.ARRAY_BUFFER, gl.DYNAMIC_DRAW), ib: buf(new Uint16Array(m.g.i), gl.ELEMENT_ARRAY_BUFFER) };
    });
    const G = 40; ground = buf(new Float32Array([-G, 0, -G, G, 0, -G, G, 0, G, -G, 0, -G, G, 0, G, -G, 0, G]));
  }
  function setFlow() {
    const f = streamlines();
    if (flow) { gl.deleteBuffer(flow.vb); gl.deleteBuffer(flow.ib); }
    flow = { vb: buf(f.data), ib: buf(f.idx, gl.ELEMENT_ARRAY_BUFFER), cnt: f.idx.length, n: f.n, big: f.big };
    for (const m of meshes) { gl.bindBuffer(gl.ARRAY_BUFFER, m.cb); gl.bufferData(gl.ARRAY_BUFFER, pressure(m), gl.DYNAMIC_DRAW); }
  }

  /* ---------- per-frame drawing ---------- */
  const ANG = { fw0: () => 3, fw1: () => 8 + st.su.fw * 2.6, fw2: () => 14 + st.su.fw * 3.4, rw0: () => 5 + st.su.rw * 1.2, rw1: () => 14 + st.su.rw * 3.4, bw: () => 6 };
  function frame(now) {
    raf = 0;
    const t = (now - t0) / 1000, w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(2, devicePixelRatio || 1);
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    yaw += (tYaw - yaw) * .15; pitch += (tPitch - pitch) * .15; dist += (tDist - dist) * .15;
    gl.viewport(0, 0, cv.width, cv.height); gl.clearColor(.008, .009, .011, 1); gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    const tgt = [-.05, .42, 0], eye = [tgt[0] + dist * Math.cos(pitch) * Math.cos(yaw), tgt[1] + dist * Math.sin(pitch), tgt[2] + dist * Math.cos(pitch) * Math.sin(yaw)];
    const VP = mul(persp(.62, w / h, .1, 80), look(eye, tgt, [0, 1, 0]));
    const vis = reduced ? 0 : 1.6 * st.ws / 250, lift = (st.su.rh - 34) * .004;
    // ground
    gl.enable(gl.DEPTH_TEST); gl.depthMask(true); gl.disable(gl.BLEND);
    gl.useProgram(progG.p); gl.uniformMatrix4fv(progG.u.uVP, false, VP); gl.uniform1f(progG.u.uT, t); gl.uniform1f(progG.u.uV, vis);
    gl.uniform3fv(progG.u.uH, new Float32Array(HUBS.flatMap(([x, y, z]) => [x, y, z])));
    gl.bindBuffer(gl.ARRAY_BUFFER, ground); const ga = progG.a('aP'); gl.enableVertexAttribArray(ga); gl.vertexAttribPointer(ga, 3, gl.FLOAT, false, 0, 0); gl.drawArrays(gl.TRIANGLES, 0, 6);
    // car
    gl.useProgram(progM.p); gl.uniformMatrix4fv(progM.u.uVP, false, VP); gl.uniform3fv(progM.u.uEye, eye);
    const aP = progM.a('aP'), aN = progM.a('aN'), aC = progM.a('aC'), cp = st.mode === 'cp';
    const body = T(0, lift, 0), spin = -t * vis / .36;
    for (const m of meshes) {
      let M = body;
      if (m.le) M = mul(body, mul(T(...m.le), Rz(-(ANG[m.grp] ? ANG[m.grp]() : 0) * Math.PI / 180)));
      if (m.hub) M = mul(T(...m.hub), Rz(spin));
      const mt = MAT[m.mat];
      gl.uniformMatrix4fv(progM.u.uM, false, M); gl.uniformMatrix3fv(progM.u.uNM, false, nm3(M));
      gl.uniform3fv(progM.u.uBase, m.mat === 'comp' ? ({ S: [.85, .02, .02], M: [.9, .62, .02], H: [.8, .8, .78] })[st.comp] : mt[0]);
      gl.uniform1f(progM.u.uCoat, mt[1]); gl.uniform1f(progM.u.uShin, mt[2]); gl.uniform1f(progM.u.uSpec, mt[3]); gl.uniform1f(progM.u.uEmis, mt[4]); gl.uniform1f(progM.u.uCp, cp && mt[5] ? 1 : 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.pb); gl.enableVertexAttribArray(aP); gl.vertexAttribPointer(aP, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.nb); gl.enableVertexAttribArray(aN); gl.vertexAttribPointer(aN, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, m.cb); gl.enableVertexAttribArray(aC); gl.vertexAttribPointer(aC, 1, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ib); gl.drawElements(gl.TRIANGLES, m.cnt, gl.UNSIGNED_SHORT, 0);
    }
    gl.disableVertexAttribArray(aN); gl.disableVertexAttribArray(aC);
    // streamlines and particles
    if (flow) {
      gl.useProgram(progL.p); gl.uniformMatrix4fv(progL.u.uVP, false, VP); gl.uniform1f(progL.u.uT, t); gl.uniform1f(progL.u.uF, vis * .9);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE); gl.depthMask(false);
      gl.bindBuffer(gl.ARRAY_BUFFER, flow.vb);
      const lp = progL.a('aP'), ls = progL.a('aS'), ll = progL.a('aL');
      gl.enableVertexAttribArray(lp); gl.vertexAttribPointer(lp, 3, gl.FLOAT, false, 20, 0);
      gl.enableVertexAttribArray(ls); gl.vertexAttribPointer(ls, 1, gl.FLOAT, false, 20, 12);
      gl.enableVertexAttribArray(ll); gl.vertexAttribPointer(ll, 1, gl.FLOAT, false, 20, 16);
      gl.uniform1f(progL.u.uPts, 0); gl.uniform1f(progL.u.uA, cp ? .05 : .32); gl.uniform1f(progL.u.uPt, 1);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, flow.ib); gl.drawElements(gl.LINES, flow.cnt, flow.big ? gl.UNSIGNED_INT : gl.UNSIGNED_SHORT, 0);
      if (!cp && !reduced) { gl.uniform1f(progL.u.uPts, 1); gl.uniform1f(progL.u.uPt, 2.6 * dpr); gl.drawArrays(gl.POINTS, 0, flow.n); }
      gl.disableVertexAttribArray(ls); gl.disableVertexAttribArray(ll);
      gl.depthMask(true); gl.disable(gl.BLEND);
    }
    if (live && visible && !reduced) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf && gl) raf = requestAnimationFrame(frame); };

  /* ---------- public API ---------- */
  C3.init = canvas => {
    try {
      cv = canvas;
      gl = cv.getContext('webgl', { antialias: true, alpha: false }) || cv.getContext('experimental-webgl');
      if (!gl) return false;
      gl.getExtension('OES_element_index_uint');
      initGL(); upload(); setFlow();
      let drag = null;
      cv.addEventListener('pointerdown', e => { drag = [e.clientX, e.clientY, e.pointerType]; });
      addEventListener('pointerup', () => { drag = null; });
      cv.addEventListener('pointermove', e => {
        if (!drag) return; const dx = e.clientX - drag[0], dy = e.clientY - drag[1]; drag[0] = e.clientX; drag[1] = e.clientY;
        tYaw += dx * .008; if (drag[2] !== 'touch') tPitch = Math.max(.03, Math.min(1.35, tPitch + dy * .006)); kick();
      });
      cv.addEventListener('wheel', e => { e.preventDefault(); tDist = Math.max(4.2, Math.min(12, tDist * (1 + e.deltaY * .001))); kick(); }, { passive: false });
      cv.addEventListener('dblclick', () => C3.view('34'));
      new IntersectionObserver(es => { visible = es[0].isIntersecting; if (visible) kick(); }).observe(cv);
      document.addEventListener('visibilitychange', () => { visible = !document.hidden; if (visible) kick(); });
      cv.addEventListener('webglcontextlost', e => e.preventDefault());
      C3.ok = true; live = true; kick();
      return true;
    } catch (err) { console.warn('3D view unavailable:', err.message); C3.ok = false; return false; }
  };
  let pend = 0;
  C3.update = o => {
    const prev = JSON.stringify([st.su.fw, st.su.rw, st.df]);
    Object.assign(st, o);
    if (JSON.stringify([st.su.fw, st.su.rw, st.df]) !== prev) { clearTimeout(pend); pend = setTimeout(() => { setFlow(); kick(); }, 60); }
    kick();
  };
  C3.view = v => { const V = { '34': [-.62, .2, 7.4], side: [-Math.PI / 2, .06, 7.6], front: [0, .12, 7.2], rear: [Math.PI, .16, 7.2], top: [-Math.PI / 2, 1.3, 7.8] }[v]; if (!V) return; [tYaw, tPitch, tDist] = V; kick(); };
  C3.setLive = on => { live = on; kick(); };
})();
