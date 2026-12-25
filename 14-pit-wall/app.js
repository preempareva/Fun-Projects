{
const $ = s => document.querySelector(s);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const sum = a => a.reduce((x, y) => x + y, 0);
const secs = s => { if (!s) return null; const p = String(s).split(':'); return p.length > 1 ? +p[0] * 60 + +p[1] : +p[0]; };
const fmtLap = t => { if (t == null || !isFinite(t)) return '–'; const m = Math.floor(t / 60); return m + ':' + (t - m * 60).toFixed(3).padStart(6, '0'); };
const fmtD = d => (d > 0 ? '+' : d < 0 ? '−' : '±') + Math.abs(d).toFixed(3) + ' s';
const fmtRace = t => { const h = Math.floor(t / 3600), m = Math.floor(t % 3600 / 60), s = (t % 60).toFixed(1).padStart(4, '0'); return h + ':' + String(m).padStart(2, '0') + ':' + s; };
const G = (x, m, s) => Math.exp(-(((x - m) / s) ** 2));

// Approximate circuit character: length km, straight share, slow/medium/fast corners, bump height mm, kerb use 0-1, pit lane loss s.
const TRACKS = {
  'Albert Park Grand Prix Circuit': [5.278, .55, 3, 7, 4, 30, .4, 19],
  'Shanghai International Circuit': [5.451, .5, 5, 6, 5, 32, .4, 23],
  'Suzuka Circuit': [5.807, .45, 3, 6, 9, 30, .5, 22],
  'Miami International Autodrome': [5.412, .55, 5, 6, 5, 32, .4, 20],
  'Circuit Gilles Villeneuve': [4.361, .62, 7, 4, 3, 34, .8, 18],
  'Circuit de Monaco': [3.337, .3, 12, 5, 2, 38, .6, 20],
  'Circuit de Barcelona-Catalunya': [4.657, .45, 4, 6, 6, 30, .5, 22],
  'Red Bull Ring': [4.318, .6, 4, 3, 3, 30, .7, 20],
  'Silverstone Circuit': [5.891, .45, 3, 5, 10, 32, .4, 20],
  'Circuit de Spa-Francorchamps': [7.004, .58, 4, 6, 9, 30, .5, 18],
  'Hungaroring': [4.381, .38, 6, 6, 2, 30, .6, 20],
  'Circuit Park Zandvoort': [4.259, .42, 4, 6, 4, 30, .5, 21],
  'Autodromo Nazionale di Monza': [5.793, .75, 4, 2, 5, 30, .9, 24],
  'Madring': [5.47, .5, 6, 8, 6, 33, .5, 22],
  'Baku City Circuit': [6.003, .62, 12, 6, 2, 34, .3, 20],
  'Sepang International Circuit': [5.543, .5, 5, 6, 4, 32, .5, 21],
  'Marina Bay Street Circuit': [4.927, .4, 14, 6, 1, 35, .7, 28],
  'Circuit of the Americas': [5.513, .48, 6, 6, 6, 36, .6, 20],
  'Autódromo Hermanos Rodríguez': [4.304, .58, 7, 6, 4, 32, .6, 22],
  'Autódromo José Carlos Pace': [4.309, .48, 4, 5, 6, 36, .5, 21],
  'Las Vegas Strip Street Circuit': [6.201, .7, 7, 4, 3, 30, .2, 20],
  'Lusail International Circuit': [5.419, .45, 3, 6, 7, 30, .6, 25],
  'Yas Marina Circuit': [5.281, .55, 8, 5, 3, 30, .4, 21]
};
const GENERIC = [5.3, .5, 5, 6, 5, 32, .5, 21];
const DEF = { fw: 6, rw: 6, rh: 34, st: 6, bb: 56.5, tp: 23 };
const SL = [
  ['fw', 'Front wing', 1, 11, 1, '', 'More front grip, a little more drag'],
  ['rw', 'Rear wing', 1, 11, 1, '', 'Rear grip and stability; the biggest source of drag'],
  ['rh', 'Ride height', 20, 50, 1, ' mm', 'Lower makes more downforce until the floor hits the bumps'],
  ['st', 'Suspension stiffness', 1, 11, 1, '', 'Stiff holds the aero platform; soft rides the kerbs'],
  ['bb', 'Brake bias, front', 52, 62, .5, '%', 'Too far forward locks the front tyres'],
  ['tp', 'Tyre pressure', 20, 26, .1, ' psi', 'Grip peaks in a narrow window around 23 psi']
];
const TY = { S: { n: 'Soft', off: -.6, deg: .06, cliff: 20 }, M: { n: 'Medium', off: 0, deg: .035, cliff: 32 }, H: { n: 'Hard', off: .4, deg: .02, cliff: 46 } };
const PCOL = ['var(--red)', 'var(--p2)', 'var(--flow)', 'var(--mute)', '#9b59b6', '#1a9c55'];

let DATA = null, SEASONS = [];
let S = { setup: { ...DEF }, track: null, ws: 250, plans: null, season: null };
let hist = [], last = { ...DEF };

const save = () => { try { localStorage.setItem('pitwall', JSON.stringify(S)); } catch (e) {} };

/* ---------- track and car model ---------- */
function races() {
  const cal = DATA.calendar || [], done = new Map(DATA.races.map(r => [+r.round, r]));
  return cal.length ? cal.map(r => done.get(+r.round) || { ...r, ferrari: [], sprint: [] }) : DATA.races;
}
function trk() {
  const rs = races(), r = rs.find(x => x.round == S.track) || rs[rs.length - 1];
  const p = TRACKS[r.circuit] || GENERIC;
  const fl = r.ferrari.map(f => ({ t: secs(f.fastestLapTime), c: f.code })).filter(x => x.t).sort((a, b) => a.t - b.t)[0];
  // race distance: the laps of a Ferrari that finished; if both retired or were lapped, the laps that first pass 305 km
  // (taking the max Ferrari laps alone would make a double retirement a 20-lap race)
  const fin = r.ferrari.filter(f => f.status === 'Finished').map(f => +f.laps || 0);
  const laps = fin.length ? Math.max(...fin) : Math.max(0, ...r.ferrari.map(f => +f.laps || 0), Math.ceil(305 / p[0]));
  return { r, km: p[0], share: p[1], slow: p[2], med: p[3], fast: p[4], bump: p[5], kerb: p[6], pit: p[7], laps, best: fl ? fl.t : null, bestBy: fl ? fl.c : null, known: !!TRACKS[r.circuit] };
}
function car(su, t) {
  let df = .84 + .01 * su.fw + .017 * su.rw, drag = .67 + .022 * su.fw + .033 * su.rw, mu = 1.45;
  const w = [];
  df *= 1 + (36 - su.rh) * .008;
  if (su.rh < t.bump) { const b = t.bump - su.rh; df *= 1 - .03 * b; mu *= 1 - .01 * b; w.push(`The floor hits the track: ride height is ${b} mm under what this circuit's bumps allow. Raise it.`); }
  df *= 1 + (su.st - 6) * .006;
  const harsh = t.kerb * Math.max(0, su.st - 6);
  mu *= 1 - harsh * .012 - Math.max(0, 6 - su.st) * .004;
  if (harsh > 2.4) w.push('Too stiff for these kerbs: the car skips over them and loses grip.');
  mu *= 1 - .01 * (su.tp - 23) ** 2;
  if (su.tp < 21.5) w.push('Low pressures: the tyres will overheat over a stint.');
  if (su.tp > 24.5) w.push('High pressures: a small contact patch and less grip.');
  const bal = .42 + .018 * (su.fw - 6) - .015 * (su.rw - 6);
  const muc = mu * (1 - 3 * (bal - .42) ** 2);
  if (bal < .385) w.push('Understeer: the front washes out in corners. Add front wing or take some rear wing off.');
  if (bal > .455) w.push('Oversteer: the rear steps out. Add rear wing or take some front wing off.');
  const mub = mu * 1.05 * (1 - .01 * (su.bb - 56.5) ** 2);
  if (su.bb > 59) w.push('Brake bias far forward: front lock-ups into the slow corners.');
  if (su.bb < 54) w.push('Brake bias far back: the rear gets nervous under braking.');
  return { cdf: .00515 * df, k: .00113 * drag, mu: muc, mub, df, drag, bal, w };
}
function rng(str) { let h = 2166136261; for (const ch of str) h = Math.imul(h ^ ch.charCodeAt(0), 16777619); return () => ((h = Math.imul(h ^ (h >>> 15), 2246822507) ^ Math.imul(h ^ (h >>> 13), 3266489909)) >>> 0) / 4294967296; }
const LAY = {}, GEO = {};
let CIRC = null;
// Real circuit outline (data/circuits.json): corners sit where the real ones are. Their speed class
// (slow, medium, fast) comes from the circuit's corner mix in TRACKS, sharpest bends slowest.
function geoLayout(t) {
  const c = CIRC && CIRC[t.r.circuit]; if (!c) return null;
  const dx = 5, P = c.pts, n = P.length, d = [];
  for (let i = 0; i < n; i++) { // closed Catmull-Rom spline through the outline points
    const a = P[(i - 1 + n) % n], b = P[i], e = P[(i + 1) % n], f = P[(i + 2) % n];
    const m = Math.max(2, Math.ceil(Math.hypot(e[0] - b[0], e[1] - b[1]) / 2));
    for (let k = 0; k < m; k++) {
      const u = k / m, u2 = u * u, u3 = u2 * u;
      d.push([0, 1].map(j => .5 * (2 * b[j] + (e[j] - a[j]) * u + (2 * a[j] - 5 * b[j] + 4 * e[j] - f[j]) * u2 + (3 * b[j] - a[j] - 3 * e[j] + f[j]) * u3)));
    }
  }
  const cl = [0]; for (let i = 1; i <= d.length; i++) { const p = d[i % d.length], q = d[i - 1]; cl.push(cl[i - 1] + Math.hypot(p[0] - q[0], p[1] - q[1])); }
  const tot = cl[d.length], N = Math.round(c.length / dx), xy = [];
  for (let i = 0, j = 0; i < N; i++) {
    const s = i / N * tot; while (cl[j + 1] < s) j++;
    const u = (s - cl[j]) / (cl[j + 1] - cl[j] || 1), A = d[j], B = d[(j + 1) % d.length];
    xy.push([A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u]);
  }
  const h = xy.map((p, i) => { const q = xy[(i + 1) % N]; return Math.atan2(q[1] - p[1], q[0] - p[0]); });
  const dt = h.map((x, i) => { let y = h[(i + 1) % N] - x; while (y > Math.PI) y -= 2 * Math.PI; while (y < -Math.PI) y += 2 * Math.PI; return y; });
  const sm = dt.map((_, i) => { let s = 0; for (let k = -3; k <= 3; k++) s += dt[(i + k + N) % N]; return s / 7; });
  const th = dx / 500, runs = [];
  let s0 = sm.findIndex(x => Math.abs(x) < th * .5); if (s0 < 0) s0 = 0;
  for (let i = 0; i < N;) {
    const p = (s0 + i) % N; if (Math.abs(sm[p]) < th) { i++; continue; }
    const sg = Math.sign(sm[p]); let j = i, ang = 0;
    while (j < N && Math.sign(sm[(s0 + j) % N]) === sg && Math.abs(sm[(s0 + j) % N]) >= th * .5) { ang += dt[(s0 + j) % N]; j++; }
    if (Math.abs(ang) > .14) runs.push({ i0: p, n: j - i, a: Math.abs(ang) });
    i = Math.max(j, i + 1);
  }
  const tc = t.slow + t.med + t.fast, K = Math.min(runs.length, tc);
  const keep = [...runs].sort((x, y) => y.a - x.a).slice(0, K).sort((x, y) => y.a / y.n - x.a / x.n);
  const ns = Math.round(t.slow * K / tc), nm = Math.round(t.med * K / tc), r = new Array(N).fill(Infinity);
  keep.forEach((q, k) => { const rr = k < ns ? 22 : k < ns + nm ? 55 : 115; for (let z = 0; z < q.n; z++) r[(q.i0 + z) % N] = rr; });
  return { xy, segs: r.map(x => ({ len: dx, r: x })) };
}
function layout(t) {
  const key = t.r.circuit; if (LAY[key]) return LAY[key];
  const g = geoLayout(t); if (g) { GEO[key] = g.xy; return (LAY[key] = g.segs); }
  const rnd = rng(key), C = { s: [22, 1.6], m: [55, 1], f: [115, .7] };
  const ty = [...Array(t.slow).fill('s'), ...Array(t.med).fill('m'), ...Array(t.fast).fill('f')];
  for (let i = ty.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [ty[i], ty[j]] = [ty[j], ty[i]]; }
  const cs = ty.map(x => ({ r: C[x][0], len: C[x][0] * C[x][1] }));
  const L = t.km * 1000, st = Math.max(L - sum(cs.map(c => c.len)), L * .3);
  const wt = ty.map(() => .3 + rnd() * .7); wt[0] += ty.length * t.share * .35;
  const W = sum(wt), segs = [];
  cs.forEach((c, i) => { segs.push({ len: st * wt[i] / W, r: Infinity }); segs.push(c); });
  return (LAY[key] = segs);
}
function sim(su, t) {
  const c = car(su, t), g = 9.81, P = 937.5, dx = 5, lim = [], rad = [];
  const vtop = Math.cbrt(P / c.k);
  for (const s of layout(t)) {
    let vc = Infinity;
    if (s.r !== Infinity) { const d = 1 - s.r * c.mu * c.cdf; vc = d <= 0 ? Infinity : Math.sqrt(s.r * c.mu * g / d); }
    const n = Math.max(1, Math.round(s.len / dx));
    for (let i = 0; i < n; i++) { lim.push(Math.min(vc, vtop)); rad.push(s.r); }
  }
  const N = lim.length, v = new Float64Array(N), br = new Uint8Array(N);
  let cur = Math.min(lim[0], 50);
  for (let pass = 0; pass < 2; pass++) for (let i = 0; i < N; i++) {
    if (!(pass === 0 && i === 0)) { const a = Math.min(P / Math.max(cur, 5), c.mu * (g + c.cdf * cur * cur)) - c.k * cur * cur - .15; cur = Math.sqrt(Math.max(0, cur * cur + 2 * a * dx)); }
    cur = Math.min(lim[i], cur); v[i] = cur;
  }
  for (let pass = 0; pass < 2; pass++) for (let i = N - 1; i >= 0; i--) {
    const nx = v[(i + 1) % N], b = c.mub * (g + c.cdf * nx * nx) + c.k * nx * nx, vb = Math.sqrt(nx * nx + 2 * b * dx);
    if (vb < v[i]) { v[i] = vb; br[i] = 1; }
  }
  let time = 0; const cum = new Float64Array(N);
  for (let i = 0; i < N; i++) { time += dx / v[i]; cum[i] = time; }
  const st = Array.from(v, (x, i) => br[i] ? 'b' : (lim[i] < vtop - .5 && x >= lim[i] - .05 ? 'c' : 't'));
  return { time, v, st, cum, dx, N, vtop, c, rad, P };
}
function lapOf(su, t) { const a = sim(su, t).time; if (!t.best) return a; return t.best * a / sim(DEF, t).time; }

/* ---------- garage ---------- */
function drawCar() {
  const su = S.setup, t = trk(), c = car(su, t), V = S.ws / 3.6, lift = (su.rh - 34) * .6;
  const kg = x => Math.round(x * 800 * V * V / 9.81);
  const SS = (x, a, b) => { const k = Math.max(0, Math.min(1, (x - a) / (b - a))); return k * k * (3 - 2 * k); };
  // flow speed relative to free stream, from the car's shape and setup
  const vel = (x, y0) => 1
    + .5 * G(x, 400, 170) * G(y0, 130, 60)
    - .6 * G(x, 70, 40) * G(y0, 205, 25)
    + (y0 > 232 ? (.35 + .6 * (c.df - .9)) * G(x, 420, 220) : 0)
    + .45 * (su.rw / 11) * G(x, 712, 26) * G(y0, 90, 30)
    - .55 * (su.rw / 11) * SS(x, 735, 820) * G(y0, 110, 60);
  const STOPS = [[28, 66, 190], [41, 120, 255], [40, 205, 200], [250, 210, 60], [255, 70, 50]];
  const col = u => { const k = Math.max(0, Math.min(.999, (u - .45) / 1.25)) * (STOPS.length - 1), i = Math.floor(k), f = k - i, A = STOPS[i], B = STOPS[i + 1]; return `rgb(${A.map((v, j) => Math.round(v + (B[j] - v) * f)).join(',')})`; };
  const lines = [[20, 0], [34, 0], [48, 0], [62, 0], [76, 0], [90, 0], [104, 0], [118, 0], [196, 1], [208, 1], [240, 2], [245, 2]];
  let flow = '', smoke = '';
  const pace = S.ws / 250, rnd = rng('smoke' + S.ws);
  for (const [y0, kind] of lines) {
    let px = null, py = null, d = '';
    for (let x = -10; x <= 810; x += 12) {
      let y = y0;
      if (kind === 0) y -= 56 * G(x, 420, 190) * G(y0, 120, 70) + su.rw * 2.6 * G(x, 700, 55) * G(y0, 90, 40) - su.rw * 1.8 * SS(x, 720, 800) * G(y0, 90, 60);
      if (kind === 1) { y -= (y0 - 128 + su.fw * 1.2) * SS(x, 30, 300); y += (y0 - 128) * .55 * SS(x, 720, 810); y -= 30 * G(x, 430, 150); }
      if (kind === 2) y -= (7 - lift * .5) * G(x, 420, 230) - 9 * SS(x, 650, 720);
      if (px !== null) flow += `<line x1="${px}" y1="${py.toFixed(1)}" x2="${x}" y2="${y.toFixed(1)}" stroke="${col(vel(x - 6, y0))}"/>`;
      d += (px === null ? 'M' : 'L') + x + ' ' + y.toFixed(1);
      px = x; py = y;
    }
    // smoke particles riding the streamline; a full cycle moves them 435 units
    smoke += `<path d="${d}" style="animation-duration:${(1.1 / pace).toFixed(2)}s;animation-delay:-${(rnd() * 1.1).toFixed(2)}s"/>`;
  }
  const fa = -(su.fw - 1) * 1.6, ra = -(su.rw - 1) * 2.2, o = -lift;
  // surface pressure view: 0 = strong suction (blue), 1 = stagnation pressure (red)
  const cp = S.viz === 'cp', dfs = Math.max(0, Math.min(1, (c.df - .8) / .5));
  const pc = u => col(.45 + 1.25 * Math.max(0, Math.min(1, u)));
  const fwF = cp ? pc(.4 - su.fw * .035) : '#111216', rwF = cp ? pc(.38 - su.rw * .034) : '#0d0e10', flF = cp ? pc(.32 - dfs * .32) : '#0d0e10';
  const BODY = 'M66 222 C110 219 160 214 214 204 C250 196 280 186 300 180 L318 172 C330 168 344 167 356 167 L392 166 C396 150 400 136 406 128 C412 122 432 120 444 124 C452 128 458 134 464 140 C520 150 600 158 664 168 C680 171 692 176 698 184 L700 204 C680 210 660 214 640 216 L470 220 L420 222 L300 224 C230 226 150 226 66 226 Z';
  const cpLayer = !cp ? '' : `<g clip-path="url(#bodyc)"><rect x="60" y="118" width="660" height="112" fill="${pc(.56)}"/>
      <ellipse cx="300" cy="186" rx="150" ry="20" fill="${pc(.32)}" opacity=".75"/><ellipse cx="575" cy="166" rx="135" ry="13" fill="${pc(.3)}" opacity=".65"/>
      <ellipse cx="66" cy="224" rx="80" ry="34" fill="url(#cpN)"/><ellipse cx="412" cy="128" rx="34" ry="20" fill="url(#cpN)"/><ellipse cx="690" cy="196" rx="30" ry="22" fill="${pc(.7)}" opacity=".6"/></g>`;
  // turbulent wake behind the rear wing: more wing, more and bigger vortices
  const wr = rng('wake' + su.rw);
  let wake = '';
  if (!cp) for (let k = 0; k < 4 + Math.round(su.rw / 2); k++) {
    const r = (4 + wr() * 9) * (.5 + su.rw / 11), cx = 752 + k * 8 + wr() * 10, cy = 88 + wr() * 100;
    wake += `<circle cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${r.toFixed(1)}" class="spin${k % 2 ? ' cw' : ''}" style="transform-origin:${cx.toFixed(1)}px ${cy.toFixed(1)}px;animation-duration:${((.5 + wr() * .7) / pace).toFixed(2)}s"/>`;
  }
  const W = x => `<g><circle cx="${x}" cy="214" r="34" fill="#0b0b0c"/><circle cx="${x}" cy="214" r="30" fill="none" stroke="#ffc400" stroke-width="1.2" opacity=".75"/>
    <circle cx="${x}" cy="214" r="24" fill="#202328" stroke="#3a3e46"/><circle cx="${x}" cy="214" r="17" fill="none" stroke="#2c3038"/>
    <g class="spin" style="transform-origin:${x}px 214px;animation-duration:${(.45 / pace).toFixed(2)}s">${[0, 72, 144, 216, 288].map(a => `<line x1="${x}" y1="214" x2="${(x + 16 * Math.cos(a * Math.PI / 180)).toFixed(1)}" y2="${(214 + 16 * Math.sin(a * Math.PI / 180)).toFixed(1)}" stroke="#3a3f48" stroke-width="3"/>`).join('')}</g>
    <circle cx="${x}" cy="214" r="4.5" fill="#4a4f58"/>
    <path d="M${x - 22} 204 A24 24 0 0 1 ${x + 6} 190" fill="none" stroke="#fff" stroke-opacity=".12" stroke-width="2"/></g>`;
  const svgHTML = `
    <defs>
      <linearGradient id="rb" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e01b35"/><stop offset=".55" stop-color="#a5001a"/><stop offset="1" stop-color="#5e000e"/></linearGradient>
      <linearGradient id="rb2" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#b8001e"/><stop offset="1" stop-color="#4a000b"/></linearGradient>
      <linearGradient id="cf" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#2a2d33"/><stop offset="1" stop-color="#0d0e10"/></linearGradient>
      <linearGradient id="cb">${STOPS.map((s, i) => `<stop offset="${i / (STOPS.length - 1)}" stop-color="rgb(${s.join(',')})"/>`).join('')}</linearGradient>
      <radialGradient id="cpN"><stop offset="0" stop-color="${pc(1)}"/><stop offset=".55" stop-color="${pc(.78)}" stop-opacity=".8"/><stop offset="1" stop-color="${pc(.6)}" stop-opacity="0"/></radialGradient>
      <clipPath id="bodyc"><path d="${BODY}"/></clipPath>
    </defs>
    <line x1="0" y1="248.5" x2="800" y2="248.5" stroke="#2b3038"/>
    <line class="road" x1="0" y1="251" x2="800" y2="251" stroke="#3a3f48" stroke-width="2" stroke-dasharray="14 10" style="animation-duration:${(.06 / pace).toFixed(3)}s"/>
    <ellipse cx="420" cy="250" rx="330" ry="5" fill="#000" opacity=".6"/>
    <g stroke-width="1.3" stroke-linecap="round" opacity="${cp ? .14 : .85}">${flow}</g>
    ${cp ? '' : `<g class="smoke" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-dasharray="0.1 43.4">${smoke}</g>`}
    <g class="wake" fill="none" stroke="#9fd8ff" stroke-width="1.2" stroke-dasharray="5 7" opacity="${(.18 + .3 * su.rw / 11).toFixed(2)}">${wake}</g>
    <g transform="translate(0,${o.toFixed(1)})">
      <path d="M250 212 L180 202 M250 222 L180 216 M232 206 L196 190 M598 206 L616 200 M598 220 L616 216 M606 196 L628 210" stroke="#2c3038" stroke-width="2.2" fill="none"/>
      <path d="M160 228 L640 226 C670 224 690 218 712 206 L716 214 C700 224 680 230 640 232 L160 233 Z" fill="${flF}"/>
      <path d="${BODY}" fill="url(#rb)"/>
      <path d="M412 216 L414 186 C416 178 424 174 436 174 L470 174 C520 176 590 190 640 208 L640 218 Z" fill="url(#rb2)"/>
      ${cpLayer}
      <path d="M414 186 C418 179 426 176 436 176 L438 200 L414 206 Z" fill="#060607"/>
      <path d="M404 132 C410 124 426 121 438 124 L437 137 L408 139 Z" fill="#060607"/>
      <path d="M470 196 C530 200 590 206 636 214" stroke="#fff" stroke-opacity=".9" stroke-width="1.6" fill="none"/>
      <path d="M214 206 C260 194 300 180 330 173 L392 169" stroke="#fff" stroke-opacity=".28" stroke-width="1.4" fill="none"/>
      <path d="M466 143 C540 153 610 161 664 171" stroke="#fff" stroke-opacity=".2" stroke-width="1.4" fill="none"/>
      <circle cx="362" cy="160" r="10.5" fill="#d9dce1"/><path d="M353 158 L371 157 L371 161 L353 162 Z" fill="#14161a"/>
      <path d="M316 172 C326 146 352 134 382 134 C394 134 402 138 406 144" stroke="#121317" stroke-width="5" fill="none" stroke-linecap="round"/>
      <path d="M318 170 C328 146 352 136 382 136" stroke="#4a4f58" stroke-width="1" fill="none"/>
      <path d="M326 160 L344 157 L345 163 L327 165 Z M336 165 L338 172" fill="#121317" stroke="#121317"/>
      <path d="M708 198 L714 122" stroke="#15171b" stroke-width="5"/>
      <path d="M686 86 L744 81 L747 202 L704 198 Z" fill="url(#cf)" stroke="#2b2f36"/>
      <g transform="rotate(${ra.toFixed(1)} 714 100)"><path d="M684 104 L744 98 L744 105 L684 111 Z" fill="${rwF}" stroke="#30343b"/><path d="M690 91 L742 85 L742 91 L690 97 Z" fill="${rwF}" stroke="#30343b"/><path d="M690 91 L742 85" stroke="var(--red)" stroke-width="1.2"/></g>
      <path d="M700 182 L740 178 L740 184 L700 188 Z" fill="#0d0e10" stroke="#30343b"/>
      <rect x="698" y="190" width="8" height="5" fill="#ff2a2a"/>
      <g transform="rotate(${fa.toFixed(1)} 86 234)">
        <path d="M30 238 L142 233 L143 238 L30 243 Z" fill="${fwF}" stroke="#30343b"/>
        <path d="M40 229 L134 222 L135 227 L40 234 Z" fill="${fwF}" stroke="#30343b"/>
        <path d="M52 220 L126 212 L127 217 L52 225 Z" fill="${fwF}" stroke="#30343b"/>
        <path d="M52 220 L126 212" stroke="var(--red)" stroke-width="1"/>
      </g>
      <path d="M26 202 L42 201 L46 243 L26 245 Z" fill="url(#cf)" stroke="#2b2f36"/>
    </g>
    ${W(176)}${W(612)}
    <g fill="#8b929c" font-size="12" font-family="Barlow,sans-serif">
      <text x="30" y="270">Front wing ${su.fw}</text><text x="370" y="270">Floor · ride height ${su.rh} mm</text><text x="650" y="270">Rear wing ${su.rw}</text>
    </g>
    <g font-size="11" font-family="Barlow,sans-serif" fill="#8b929c"><rect x="552" y="4" width="236" height="34" fill="#0b0d11" opacity=".85"/><text x="560" y="18">${cp ? 'Pressure' : 'Flow speed'}</text>
      <rect x="622" y="9" width="150" height="8" fill="url(#cb)"/><text x="622" y="32">${cp ? 'suction' : 'slow'}</text><text x="${cp ? 728 : 752}" y="32">${cp ? 'pressure' : 'fast'}</text></g>`;
  if (window.Car3D && Car3D.ok) {
    Car3D.update({ su: { ...su }, ws: S.ws, mode: cp ? 'cp' : 'flow', df: c.df });
    $('#c3leg').innerHTML = cp ? '<span>suction</span><i class="cpg"></i><span>pressure</span>' : '<span>slow</span><i class="flg"></i><span>fast · flow speed</span>';
  } else $('#car').innerHTML = svgHTML;
  const cs = car(DEF, t), sg = x => (x > 0 ? '+' : x < 0 ? '−' : '±') + Math.abs(x).toLocaleString('en');
  $('#rake').textContent = `vs standard at ${S.ws} km/h: ${sg(kg(c.cdf) - kg(cs.cdf))} kg downforce, ${sg(kg(c.k) - kg(cs.k))} kg drag`;
  $('#aero').innerHTML = [
    ['Downforce', kg(c.cdf).toLocaleString('en') + ' kg'],
    ['Drag', kg(c.k).toLocaleString('en') + ' kg'],
    ['Efficiency', (c.cdf / c.k).toFixed(2) + ' L/D'],
    ['Aero balance', (c.bal * 100).toFixed(1) + '% F'],
    ['Front / rear axle', kg(c.cdf * c.bal).toLocaleString('en') + ' / ' + kg(c.cdf * (1 - c.bal)).toLocaleString('en')],
    ['Top speed', Math.round(Math.cbrt(937.5 / c.k) * 3.6) + ' km/h']
  ].map(([k, v]) => `<div><span class="k">${k}</span><b>${v}</b></div>`).join('');
  $('#wsv').textContent = S.ws + ' km/h';
  tyreTemps(t, c);
}
function tyreTemps(t, c) {
  const su = S.setup, n = t.slow + t.med + t.fast;
  const base = 92 + 14 * t.fast / n + (c.df - 1) * 25 + (23 - su.tp) * 3 + Math.max(0, su.st - 6) * 1.2;
  const shift = (.42 - c.bal) * 110;
  const T = { FL: base + shift, FR: base + shift, RL: base - shift * .6, RR: base - shift * .6 };
  T.FL += 2.5; T.RL += 1.5; // the outside tyres of a mostly clockwise lap work harder
  // continuous scale: 75 °C blue, 100 °C green (the working window), 125 °C red
  const band = v => `hsl(${Math.round(Math.max(0, Math.min(225, 140 - (v - 100) * (v < 100 ? 3.4 : 5.6))))} 85% 48%)`;
  const tyre = (k, left) => {
    const m = T[k], d = (su.tp - 23) * 3, cam = 4 + Math.max(0, 6 - su.st) * .4; // camber heats the inner shoulder
    const io = [m + cam - d * .5, m + d, m - cam - d * .5]; // inner, middle, outer
    const z = left ? [io[2], io[1], io[0]] : io; // draw outer edge on the outside of the car
    return `<div class="ty"><span class="k">${k}</span><div class="tz">${z.map(v => `<i style="background:${band(v)}" title="${Math.round(v)} °C"></i>`).join('')}</div><b>${Math.round(m)}°</b><small>${z.map(v => Math.round(v)).join(' ')}</small></div>`;
  };
  $('#temps').innerHTML = `<div class="axle">${tyre('FL', 1)}${tyre('FR')}</div><div class="axle">${tyre('RL', 1)}${tyre('RR')}</div><div class="tscale"><span>75°</span><i></i><span>125°</span></div>`;
}
function drawSliders() {
  $('#sliders').innerHTML = SL.map(([k, l, mn, mx, st, u, h]) => `<div class="sl"><label for="s-${k}">${l}</label><output id="o-${k}">${S.setup[k]}${u}</output><input id="s-${k}" type="range" min="${mn}" max="${mx}" step="${st}" value="${S.setup[k]}" data-k="${k}"><small>${h}</small></div>`).join('');
}
function syncSliders() { SL.forEach(([k, , , , , u]) => { const i = $('#s-' + k); if (i) { i.value = S.setup[k]; $('#o-' + k).textContent = (+S.setup[k]).toFixed(k === 'tp' ? 1 : k === 'bb' ? 1 : 0) + u; } }); }
// Session bar on every tab: round, date, laps, length, Ferrari's result there, and a small outline
function sessBar(t) {
  const r = t.r, d = r.date ? new Date(r.date + 'T12:00:00Z').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  const res = r.ferrari.map(f => `${f.code} ${dnf(f) ? 'DNF' : 'P' + f.positionText}`).join(' · ');
  $('#sessInfo').textContent = [`R${r.round}`, r.country, d, `${t.laps} laps`, `${t.km.toFixed(3)} km`, res ? `Ferrari ${res}` : 'Not run yet'].filter(Boolean).join('  ·  ');
  const xy = GEO[r.circuit], mini = $('#mini');
  if (!xy) { mini.innerHTML = ''; mini.style.display = 'none'; return; }
  mini.style.display = '';
  const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]), x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, h = Math.max(...ys) - y0, pad = Math.max(w, h) * .06;
  mini.setAttribute('viewBox', `${x0 - pad} ${y0 - pad} ${w + 2 * pad} ${h + 2 * pad}`);
  mini.innerHTML = `<polygon points="${xy.filter((_, i) => i % 4 === 0).map(p => p[0].toFixed(0) + ',' + p[1].toFixed(0)).join(' ')}" fill="none" stroke="var(--ink)" stroke-width="${Math.max(w, h) / 28}" stroke-linejoin="round"/><circle cx="${xy[0][0]}" cy="${xy[0][1]}" r="${Math.max(w, h) / 16}" fill="var(--red)"/>`;
}
// Setup check: one traffic light per area, worded like an engineer's sheet
function checks(su, t, c) {
  const out = [], gap = su.rh - t.bump;
  out.push(['Aero platform', gap < 0 ? 'r' : gap > 8 ? 'a' : 'g', gap < 0 ? `Floor strikes: ${-gap} mm under what the bumps allow.` : gap > 8 ? `${gap} mm clear of the bumps: running high costs floor downforce.` : `Clear of the bumps by ${gap} mm.`]);
  const b = c.bal * 100;
  out.push(['Balance', c.bal < .385 || c.bal > .455 ? 'r' : c.bal < .4 || c.bal > .44 ? 'a' : 'g', c.bal < .4 ? `${b.toFixed(1)}% front: understeer in the fast corners.` : c.bal > .44 ? `${b.toFixed(1)}% front: the rear is light at speed.` : `${b.toFixed(1)}% front: in the window.`]);
  const harsh = t.kerb * Math.max(0, su.st - 6);
  out.push(['Kerbs and ride', harsh > 2.4 ? 'r' : harsh > 1.2 || su.st < 4 ? 'a' : 'g', harsh > 1.2 ? 'Stiff for these kerbs: the car will skip over them.' : su.st < 4 ? 'Soft: the platform moves and the floor loses load.' : 'Rides the kerbs without unsettling the platform.']);
  const dp = Math.abs(su.tp - 23);
  out.push(['Tyres', dp > 1.5 ? 'r' : dp > .7 ? 'a' : 'g', su.tp < 22.3 ? `${su.tp.toFixed(1)} psi: soft carcass, the tyres will overheat.` : su.tp > 23.7 ? `${su.tp.toFixed(1)} psi: small contact patch, the centre runs hot.` : `${su.tp.toFixed(1)} psi: in the working window.`]);
  out.push(['Brakes', su.bb > 59 || su.bb < 54 ? 'r' : su.bb > 58 || su.bb < 55 ? 'a' : 'g', su.bb > 58 ? `${su.bb}% front: watch front lock-ups into the slow corners.` : su.bb < 55 ? `${su.bb}% front: the rear gets nervous on entry.` : `${su.bb}% front: stable on entry.`]);
  return out;
}
// Balance index against corner speed: mechanical terms dominate slow corners, aero balance fast ones
function balance(t, c) {
  const svg = $('#bal'), W = svg.clientWidth || 420, H = 170, pl = 34, pr = 10, pt = 10, pb = 22;
  const U = (su, cc) => { const mech = .015 * (su.st - 6) / 5 + .012 * (su.tp - 23) + .004 * (su.bb - 56.5), aero = (.42 - cc.bal) * 3;
    return v => { const k = cc.cdf * v * v, a = k / (9.81 + k); return Math.max(-.15, Math.min(.15, mech * (1 - a) + aero * a)); }; };
  const ua = U(S.setup, c), ub = U(DEF, car(DEF, t)), sp = [];
  for (let k = 80; k <= 330; k += 10) sp.push(k);
  const X = k => pl + (W - pl - pr) * (k - 80) / 250, Y = u => pt + (H - pt - pb) * (.15 - u) / .3;
  const line = f => sp.map(k => X(k).toFixed(1) + ',' + Y(f(k / 3.6)).toFixed(1)).join(' ');
  let g = `<rect x="${pl}" y="${Y(.02)}" width="${W - pl - pr}" height="${Y(-.02) - Y(.02)}" fill="rgba(0,210,106,.07)"/><line x1="${pl}" x2="${W - pr}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--zero)"/>`;
  for (const k of [100, 200, 300]) g += `<text x="${X(k)}" y="${H - 6}" text-anchor="middle" fill="var(--dim)" font-size="11" font-family="JetBrains Mono,monospace">${k}</text>`;
  g += `<text x="${pl + 4}" y="${pt + 11}" fill="var(--mute)" font-size="11" font-family="Barlow,sans-serif">understeer</text><text x="${pl + 4}" y="${H - pb - 5}" fill="var(--mute)" font-size="11" font-family="Barlow,sans-serif">oversteer</text><text x="${W - pr}" y="${H - 6}" text-anchor="end" fill="var(--dim)" font-size="11" font-family="Barlow,sans-serif">km/h</text>`;
  g += `<polyline points="${line(ub)}" fill="none" stroke="var(--std)" stroke-dasharray="3 3"/><polyline points="${line(ua)}" fill="none" stroke="var(--red)" stroke-width="2"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
}
let shownLap = null, twId = 0;
function tweenLap(v) { // the predicted lap rolls to its new value, like a timing screen
  const el = $('#lapT'); cancelAnimationFrame(twId);
  if (shownLap === null || Math.abs(v - shownLap) < 1e-4 || matchMedia('(prefers-reduced-motion: reduce)').matches) { shownLap = v; el.textContent = fmtLap(v); return; }
  const from = shownLap, t0 = performance.now();
  el.classList.remove('tick'); void el.offsetWidth; el.classList.add('tick');
  const st = now => { const k = Math.min(1, (now - t0) / 320); shownLap = from + (v - from) * (1 - (1 - k) ** 3); el.textContent = fmtLap(shownLap); if (k < 1) twId = requestAnimationFrame(st); };
  twId = requestAnimationFrame(st);
}
function garage() {
  const t = trk(), c = car(S.setup, t), lap = lapOf(S.setup, t), std = lapOf(DEF, t);
  $('#trackName').textContent = t.r.locality || t.r.name;
  document.querySelectorAll('.tn').forEach(e => (e.textContent = t.r.locality || t.r.name));
  $('#meta').textContent = [t.r.name, t.km.toFixed(3) + ' km', t.laps + ' laps', t.r.date].join(' · ');
  tweenLap(lap);
  $('#lapD').textContent = fmtD(lap - std);
  $('#lapD').className = lap - std < -.0005 ? 'gain' : lap - std > .0005 ? 'loss' : '';
  $('#lapNote').textContent = t.best
    ? `Scaled to Ferrari's fastest race lap here in ${DATA.season}: ${fmtLap(t.best)} by ${t.bestBy === 'LEC' ? 'Leclerc' : t.bestBy === 'HAM' ? 'Hamilton' : t.bestBy}. The standard setup is mid-downforce, everything at its centre.`
    : `No ${DATA.season} lap here yet, so this is the model's own lap time.` + (t.known ? '' : ' Circuit character is a generic guess.');
  $('#checks').innerHTML = checks(S.setup, t, c).map(([k, s, x]) => `<li class="${s}"><i></i><b>${k}</b><span>${esc(x)}</span></li>`).join('');
  sessBar(t);
  syncSliders(); drawCar(); balance(t, c);
  $('#undo').disabled = !hist.length;
}
// Setup sheet as a link: ?setup=fw_rw_rh_st_bb_tp&season=&round= (values clamped and snapped to the slider steps)
const encSetup = su => SL.map(([k]) => su[k]).join('_');
function decSetup(str) {
  const p = String(str || '').split('_'); if (p.length !== SL.length) return null;
  const out = {};
  for (let i = 0; i < SL.length; i++) {
    const [k, , mn, mx, st] = SL[i], v = parseFloat(p[i]); if (!isFinite(v)) return null;
    out[k] = Math.round(Math.min(mx, Math.max(mn, Math.round((v - mn) / st) * st + mn)) * 10) / 10;
  }
  return out;
}
function shareLink() {
  const u = new URL(location.href); u.search = ''; u.hash = 'garage';
  u.searchParams.set('setup', encSetup(S.setup)); u.searchParams.set('season', S.season); u.searchParams.set('round', S.track);
  return u.href;
}
function bestSetup() {
  const t = trk(); let su = { ...S.setup }, bestT = sim(su, t).time;
  for (let round = 0; round < 3; round++) for (const [k, , mn, mx, st] of SL) {
    const step = k === 'tp' ? .2 : st;
    for (let x = mn; x <= mx + 1e-9; x += step) {
      const tr = { ...su, [k]: Math.round(x * 10) / 10 }, tt = sim(tr, t).time;
      if (tt < bestT - 1e-6) { bestT = tt; su = tr; }
    }
  }
  return su;
}

/* ---------- telemetry ---------- */
const TEL = { on: false, raf: 0, x: 4, frame: () => false, reset: () => {} };
function stopLap() { cancelAnimationFrame(TEL.raf); TEL.on = false; const b = $('#play'); if (b) b.textContent = 'Play lap'; }
function playLap() {
  if (TEL.on) return stopLap();
  TEL.on = true; $('#play').textContent = 'Stop';
  let tau = 0, last = performance.now();
  const step = now => {
    tau += Math.min(.1, (now - last) / 1000) * TEL.x; last = now;
    if (TEL.frame(tau)) TEL.raf = requestAnimationFrame(step);
    else { TEL.on = false; $('#play').textContent = 'Replay'; }
  };
  TEL.reset(); TEL.raf = requestAnimationFrame(step);
}
function channels(s) {
  const n = s.N, o = { v: [], thr: [], brk: [], gear: [], lat: [] };
  for (let i = 0; i < n; i++) {
    const v = s.v[i], vn = s.v[(i + 1) % n], a = (vn * vn - v * v) / (2 * s.dx);
    let thr = 0, brk = 0;
    if (s.st[i] === 'b') { const mx = s.c.mub * (9.81 + s.c.cdf * v * v); brk = Math.max(15, Math.min(100, (-a - s.c.k * v * v) / mx * 100)); }
    else if (a > .3) thr = 100;
    else thr = Math.max(0, Math.min(100, (s.c.k * v * v + .15) * v / s.P * 100));
    o.v.push(v * 3.6); o.thr.push(thr); o.brk.push(brk);
    o.gear.push(Math.max(1, Math.min(8, Math.ceil(8 * Math.pow(v / s.vtop, .8)))));
    o.lat.push(isFinite(s.rad[i]) ? Math.min(6, v * v / s.rad[i] / 9.81) : 0);
  }
  return o;
}
function telemetry() {
  const t = trk(), a = sim(S.setup, t), b = sim(DEF, t), svg = $('#speed');
  const scale = t.best ? t.best / b.time : 1;
  const N = Math.min(a.N, b.N), A = channels(a), B = channels(b);
  const delta = []; for (let i = 0; i < N; i++) delta.push((a.cum[i] - b.cum[i]) * scale);
  const dm = Math.max(.1, ...delta.map(Math.abs));
  const W = svg.clientWidth || 900, pl = 74, pr = 14, gap = 6;
  const ROWS = [
    ['Speed', 'km/h', 150, 0, 360, 'v', [100, 200, 300]],
    ['Delta', 's', 70, -dm, dm, null, [0]],
    ['Throttle', '%', 50, 0, 100, 'thr', [50]],
    ['Brake', '%', 40, 0, 100, 'brk', []],
    ['Gear', '', 52, 0, 8.5, 'gear', [4, 8]],
    ['Lateral', 'g', 56, 0, 6, 'lat', [2, 4]]
  ];
  const H = sum(ROWS.map(r => r[2] + gap)) + 24;
  const X = i => pl + (W - pl - pr) * i / (N - 1);
  let y0 = 4, g = '';
  const step = 3, path = (arr, Y) => { const p = []; for (let i = 0; i < N; i += step) p.push(X(i).toFixed(1) + ',' + Y(arr[i]).toFixed(1)); return p.join(' '); };
  for (const [name, unit, h, lo, hi, key, ticks] of ROWS) {
    const Y = v => y0 + h * (1 - (v - lo) / (hi - lo));
    g += `<rect x="${pl}" y="${y0}" width="${W - pl - pr}" height="${h}" fill="var(--plot)"/>`;
    for (const tk of ticks) g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(tk)}" y2="${Y(tk)}" stroke="var(--grid)"/><text x="${pl - 6}" y="${Y(tk) + 4}" text-anchor="end" fill="var(--dim)" font-size="11" font-family="JetBrains Mono,monospace">${tk}</text>`;
    g += `<text x="6" y="${y0 + 14}" fill="var(--mute)" font-size="12" font-family="Barlow,sans-serif">${name}</text>${unit ? `<text x="6" y="${y0 + 28}" fill="var(--dim)" font-size="11" font-family="Barlow,sans-serif">${unit}</text>` : ''}`;
    if (key) {
      g += `<polyline points="${path(B[key], Y)}" fill="none" stroke="var(--std)" stroke-width="1" ${key === 'gear' ? '' : 'stroke-dasharray="3 3"'}/>`;
      g += `<polyline points="${path(A[key], Y)}" fill="none" stroke="var(--red)" stroke-width="1.4"/>`;
    } else {
      const pts = path(delta, Y);
      g += `<polygon points="${X(0)},${Y(0)} ${pts} ${X(N - 1)},${Y(0)}" fill="${delta[N - 1] <= 0 ? 'var(--best-a)' : 'var(--loss-a)'}"/>`;
      g += `<polyline points="${pts}" fill="none" stroke="${delta[N - 1] <= 0 ? 'var(--best)' : 'var(--loss)'}" stroke-width="1.4"/>`;
      g += `<text x="${W - pr - 4}" y="${y0 + 12}" text-anchor="end" fill="var(--dim)" font-size="11" font-family="Barlow,sans-serif">below zero = you are ahead</text>`;
    }
    y0 += h + gap;
  }
  for (let km = 1; km < N * a.dx / 1000; km++) g += `<line x1="${X(km * 1000 / a.dx)}" x2="${X(km * 1000 / a.dx)}" y1="4" y2="${y0 - gap}" stroke="var(--km)"/><text x="${X(km * 1000 / a.dx)}" y="${y0 + 12}" text-anchor="middle" fill="var(--dim)" font-size="11" font-family="JetBrains Mono,monospace">${km} km</text>`;
  g += `<line id="cur" x1="-10" x2="-10" y1="4" y2="${y0 - gap}" stroke="var(--ink)" stroke-width="1" opacity=".7"/>`;
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.style.height = H + 'px'; svg.innerHTML = g;
  const ro = $('#readout'), xy = GEO[t.r.circuit], map = $('#map');
  // track map: the racing line coloured by your speed, sector marks, the start line and both cars
  let place = () => {};
  $('.mapbox').hidden = !xy; $('.tmrow').classList.toggle('nomap', !xy);
  if (xy) {
    const xs = xy.map(p => p[0]), ys = xy.map(p => p[1]);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0m = Math.min(...ys), y1 = Math.max(...ys), span = Math.max(x1 - x0, y1 - y0m), pad = span * .08, sw = span / 110;
    const vmin = Math.min(...A.v), vmax = Math.max(...A.v);
    const VC = [[68, 44, 140], [42, 120, 190], [31, 158, 137], [150, 200, 60], [253, 231, 37]];
    const vcol = v => { const k = Math.max(0, Math.min(.999, (v - vmin) / (vmax - vmin || 1))) * (VC.length - 1), i = Math.floor(k), f = k - i; return `rgb(${VC[i].map((c, j) => Math.round(c + (VC[i + 1][j] - c) * f)).join(',')})`; };
    const P = i => xy[Math.min(i, xy.length - 1)];
    let m = `<polygon points="${xy.map(p => p.join(',')).join(' ')}" fill="none" stroke="var(--trk)" stroke-width="${sw * 3.2}" stroke-linejoin="round"/>`;
    for (let i = 0; i < N; i += 2) { const p = P(i), q = P(Math.min(i + 3, N)); m += `<line x1="${p[0].toFixed(1)}" y1="${p[1].toFixed(1)}" x2="${q[0].toFixed(1)}" y2="${q[1].toFixed(1)}" stroke="${vcol(A.v[i])}"/>`; }
    const tick = (i, lab, col) => { const p = P(i), q = P(i + 2), a = Math.atan2(q[1] - p[1], q[0] - p[0]) + Math.PI / 2, L = sw * 3.2, c = Math.cos(a) * L, s = Math.sin(a) * L;
      return `<line x1="${p[0] - c}" y1="${p[1] - s}" x2="${p[0] + c}" y2="${p[1] + s}" stroke="${col}" stroke-width="${sw * .7}"/><text x="${p[0] + c * 2.1}" y="${p[1] + s * 2.1 + sw * 1.4}" text-anchor="middle" fill="var(--mute)" font-size="${sw * 4}" font-family="Barlow,sans-serif">${lab}</text>`; };
    const cutM = [Math.floor(N / 3), Math.floor(2 * N / 3)];
    m = `<g stroke-width="${sw * 1.6}" stroke-linecap="round">${m}</g>${tick(0, 'Start', 'var(--ink)')}${tick(cutM[0], 'S2', 'var(--dim)')}${tick(cutM[1], 'S3', 'var(--dim)')}`;
    m += `<g id="carB"><circle r="${sw * 2.3}" fill="var(--carb)" stroke="var(--bg)" stroke-width="${sw * .7}"/></g><g id="carA"><circle r="${sw * 3.2}" fill="var(--red)" opacity=".25" class="halo"/><circle r="${sw * 2.3}" fill="var(--red)" stroke="var(--bg)" stroke-width="${sw * .7}"/></g>`;
    map.setAttribute('viewBox', `${(x0 - pad).toFixed(0)} ${(y0m - pad).toFixed(0)} ${(x1 - x0 + 2 * pad).toFixed(0)} ${(y1 - y0m + 2 * pad).toFixed(0)}`);
    map.innerHTML = m;
    $('#mapleg').innerHTML = `<span>slow</span><i style="background:linear-gradient(90deg,${VC.map(c => `rgb(${c.join(',')})`).join(',')})"></i><span>fast · your speed, ${Math.round(vmin)}–${Math.round(vmax)} km/h</span>`;
    const cA = $('#carA'), cB = $('#carB');
    place = (ia, ib) => { const p = P(ia), q = P(ib); cA.setAttribute('transform', `translate(${p[0].toFixed(1)},${p[1].toFixed(1)})`); cB.setAttribute('transform', `translate(${q[0].toFixed(1)},${q[1].toFixed(1)})`); };
  }
  const read = (i, ib) => {
    i = Math.max(0, Math.min(N - 1, i));
    place(i, ib === undefined ? i : ib);
    $('#cur').setAttribute('x1', X(i)); $('#cur').setAttribute('x2', X(i));
    ro.innerHTML = [
      ['Distance', (i * a.dx).toLocaleString('en') + ' m', ''],
      ['Speed', A.v[i].toFixed(0), B.v[i].toFixed(0)],
      ['Throttle', A.thr[i].toFixed(0) + '%', B.thr[i].toFixed(0) + '%'],
      ['Brake', A.brk[i].toFixed(0) + '%', B.brk[i].toFixed(0) + '%'],
      ['Gear', A.gear[i], B.gear[i]],
      ['Lateral', A.lat[i].toFixed(1) + ' g', B.lat[i].toFixed(1) + ' g'],
      ['Delta', fmtD(delta[i]), '']
    ].map(([k, x, y]) => `<div><span class="k">${k}</span><b>${x}</b>${y !== '' ? `<em>${y}</em>` : ''}</div>`).join('');
  };
  stopLap();
  let curI = Math.floor(N * .3);
  const point = e => { if (TEL.on) return; const r = svg.getBoundingClientRect(), x = (e.clientX - r.left) * W / r.width; curI = Math.max(0, Math.min(N - 1, Math.round((x - pl) / (W - pl - pr) * (N - 1)))); read(curI); };
  svg.onpointermove = point; svg.onpointerdown = point; // a tap reads the traces on a phone
  svg.onkeydown = e => { // arrow keys walk the cursor: 50 m a press, 500 m with Shift
    const d = { ArrowRight: 1, ArrowLeft: -1, Home: -N, End: N }[e.key]; if (!d || TEL.on) return; e.preventDefault();
    curI = Math.max(0, Math.min(N - 1, curI + d * (Math.abs(d) === 1 ? (e.shiftKey ? 100 : 10) : 1))); read(curI);
    $('#teleSr').textContent = `${(curI * a.dx).toLocaleString('en')} m: ${A.v[curI].toFixed(0)} km/h, standard ${B.v[curI].toFixed(0)}, gear ${A.gear[curI]}, delta ${fmtD(delta[curI])}`; };
  // replay: both cars run on their own simulated times, so the standard car falls behind (or ahead) for real
  const at = (s, tau) => { let lo = 0, hi = s.N - 1; while (lo < hi) { const md = (lo + hi) >> 1; if (s.cum[md] < tau) lo = md + 1; else hi = md; } return Math.min(lo, N - 1); };
  const lapA = a.time * scale, lapB = b.time * scale, end = Math.max(lapA, lapB);
  const clock = $('#clock');
  TEL.frame = tau => {
    const ia = tau >= lapA ? N - 1 : at(a, tau / scale), ib = tau >= lapB ? N - 1 : at(b, tau / scale);
    read(ia, ib); clock.textContent = fmtLap(Math.min(tau, lapA));
    return tau < end;
  };
  TEL.reset = () => { clock.textContent = fmtLap(0); read(0, 0); };
  read(curI);
  clock.textContent = fmtLap(lapA);
  // timing tower: sector times, purple for the faster of the two, yellow for the slower
  const cut = [0, Math.floor(N / 3), Math.floor(2 * N / 3), N - 1];
  const sec = s => [0, 1, 2].map(k => (s.cum[cut[k + 1]] - (k ? s.cum[cut[k]] : 0)) * scale);
  const sa = sec(a), sb = sec(b), la = a.time * scale, lb = b.time * scale;
  const cls = (x, y) => Math.abs(x - y) < .0005 ? 'pb' : x < y ? 'ob' : 'slow';
  const fs = x => x >= 60 ? fmtLap(x) : x.toFixed(3);
  $('#tower').innerHTML = `<table><thead><tr><th></th><th>Sector 1</th><th>Sector 2</th><th>Sector 3</th><th>Lap</th><th>Top speed</th></tr></thead><tbody>
    <tr><td class="who"><i class="you"></i>Your setup</td>${sa.map((x, k) => `<td class="${cls(x, sb[k])}">${fs(x)}</td>`).join('')}<td class="${cls(la, lb)}">${fmtLap(la)}</td><td>${Math.round(Math.max(...A.v))}</td></tr>
    <tr><td class="who"><i></i>Standard</td>${sb.map((x, k) => `<td class="${cls(x, sa[k])}">${fs(x)}</td>`).join('')}<td class="${cls(lb, la)}">${fmtLap(lb)}</td><td>${Math.round(Math.max(...B.v))}</td></tr>
    <tr class="dl"><td class="who">Gap</td>${sa.map((x, k) => `<td>${fmtD(x - sb[k])}</td>`).join('')}<td>${fmtD(la - lb)}</td><td>${Math.round(Math.max(...A.v) - Math.max(...B.v))}</td></tr></tbody></table>`;
  const full = a.st.filter(s => s === 't').length / a.N;
  let bz = 0, shifts = 0; for (let i = 1; i < a.N; i++) { if (a.st[i] === 'b' && a.st[i - 1] !== 'b') bz++; if (A.gear[i] !== A.gear[i - 1]) shifts++; }
  $('#tkpi').innerHTML = [
    ['Slowest corner', Math.round(Math.min(...A.v)) + ' km/h'], ['Full throttle', Math.round(full * 100) + '%'], ['Braking zones', bz],
    ['Peak lateral', Math.max(...A.lat).toFixed(1) + ' g'], ['Gear changes', shifts]
  ].map(([k, v]) => `<div><span class="k">${k}</span><b>${v}</b></div>`).join('');
}

/* ---------- strategy ---------- */
const longest = st => st.reduce((m, s, i) => (s.len > st[m].len ? i : m), 0);
const MAXPLANS = 6;
function defPlans(L) {
  const r = f => Math.round(L * f);
  return [
    { stints: [{ c: 'M', len: r(.42) }, { c: 'H', len: L - r(.42) }] },
    { stints: [{ c: 'S', len: r(.3) }, { c: 'H', len: L - r(.3) }] },
    { stints: [{ c: 'S', len: r(.28) }, { c: 'M', len: r(.4) }, { c: 'S', len: L - r(.28) - r(.4) }] },
    { stints: [{ c: 'M', len: r(.3) }, { c: 'H', len: r(.42) }, { c: 'M', len: L - r(.3) - r(.42) }] }
  ];
}
const SCL = 4, SCX = 1.4, SCPIT = .45, STAT = 2.4, WARM = { S: .3, M: .5, H: .8 }; // safety-car laps, SC pace factor, SC pit-loss share, stationary time, out-lap warm-up
const tyreDelta = (c, a, ds) => { const y = TY[c]; return y.off + y.deg * ds * a + (a > y.cliff ? .25 * (a - y.cliff) : 0); };
const underSC = (lap, sc) => sc > 0 && lap >= sc && lap < sc + SCL;
function raceRun(stints, t, base, ds, sc = 0) {
  let lap = 0, tot = 0; const arr = [], lt = [], pits = [];
  stints.forEach((s, si) => {
    for (let a = 0; a < s.len; a++) {
      lap++;
      const u = underSC(lap, sc);
      let x = u ? base * SCX : base + tyreDelta(s.c, a, ds) + .035 * (t.laps - lap) + (a === 0 && si > 0 ? WARM[s.c] : 0);
      if (a === 0 && si > 0) { x += u ? t.pit * SCPIT : t.pit; pits.push({ lap, sc: u }); }
      tot += x; arr.push(tot); lt.push(x);
    }
  });
  return { tot, arr, lt, pits, legal: new Set(stints.map(s => s.c)).size > 1 && sum(stints.map(s => s.len)) === t.laps };
}
function bunch(res, sc, L) { // the field closes up behind the safety car: gaps reset to about 0.8 s a place
  const e = Math.min(sc + SCL - 1, L) - 1; if (!(sc > 0) || e < 0) return;
  const ord = res.map((r, i) => [r.arr[e], i]).sort((a, b) => a[0] - b[0]), lead = ord[0][0];
  ord.forEach(([v, i], rk) => { const off = lead + rk * .8 - v, r = res[i]; for (let k = e; k < r.arr.length; k++) r.arr[k] += off; r.tot += off; });
}
function windowCurve(t, base, ds, sc) { // best one-stop compound pair, race time for every pit lap
  const L = t.laps, m = 6, C = ['S', 'M', 'H']; let best = null;
  for (const a of C) for (const b of C) if (a !== b) {
    const pts = []; for (let p = m; p <= L - m; p++) pts.push([p, raceRun([{ c: a, len: p }, { c: b, len: L - p }], t, base, ds, sc).tot]);
    const mn = Math.min(...pts.map(x => x[1])); if (!best || mn < best.mn) best = { a, b, pts, mn };
  }
  const inW = best.pts.filter(x => x[1] - best.mn <= 1);
  best.lo = inW[0][0]; best.hi = inW[inW.length - 1][0]; best.at = best.pts.find(x => x[1] === best.mn)[0];
  return best;
}
const lapStr = s => Math.floor(s / 60) + ':' + (s % 60).toFixed(1).padStart(4, '0');
function stratBase(t) { return (t.best || lapOf(DEF, t)) + 1.2; }
function degScale(t) { return .8 + .8 * t.fast / (t.slow + t.med + t.fast); }
function strategy() {
  const t = trk(), base = stratBase(t), ds = degScale(t);
  // saved plans must all add up to this race's laps (an empty or hand-edited save used to crash the tab)
  const okPlan = p => p && Array.isArray(p.stints) && p.stints.length > 0 && p.stints.every(s => s && TY[s.c] && s.len > 0) && sum(p.stints.map(s => s.len)) === t.laps;
  if (!Array.isArray(S.plans) || !S.plans.length || !S.plans.every(okPlan)) S.plans = defPlans(t.laps);
  const L = t.laps, sc = S.sc > 0 && S.sc <= L - 1 ? S.sc : 0;
  const scSel = $('#sc'); if (scSel) { if (scSel.options.length !== L - 1) scSel.innerHTML = '<option value="0">No safety car</option>' + Array.from({ length: L - 2 }, (_, i) => `<option value="${i + 2}">Lap ${i + 2}</option>`).join(''); scSel.value = String(sc); }
  const res = S.plans.map(p => raceRun(p.stints, t, base, ds, sc));
  bunch(res, sc, L);
  const legal = res.map((r, i) => [r, i]).filter(x => x[0].legal);
  const bi = legal.length ? legal.sort((a, b) => a[0].tot - b[0].tot)[0][1] : 0, best = res[bi];
  const win = windowCurve(t, base, ds, sc), ageA = win.at;
  const undercut = tyreDelta(win.a, ageA, ds) - tyreDelta(win.b, 0, ds) - WARM[win.b];
  $('#stratLede').textContent = `${L} laps. A stop costs about ${t.pit} s here, a car gets 0.035 s a lap quicker as fuel burns off, and new tyres need a lap to warm up. Tap a tyre to change compound, type the lap you pit on, and try a safety car: stops under it cost less than half, and the field closes up behind it. No overtaking or traffic in this model, so at track-position circuits like Monaco it favours more stops than teams make.`;
  $('#stkpi').innerHTML = [
    ['Pit stop loss', t.pit.toFixed(1) + ' s', `${(t.pit - STAT).toFixed(1)} s in the lane + ${STAT} s stationary`],
    ['Stop under safety car', (t.pit * SCPIT).toFixed(1) + ' s', `saves ${(t.pit * (1 - SCPIT)).toFixed(1)} s on a green-flag stop`],
    ['Undercut, first lap', (undercut > 0 ? '+' : '') + undercut.toFixed(2) + ' s', `new ${TY[win.b].n.toLowerCase()} vs ${ageA}-lap-old ${TY[win.a].n.toLowerCase()}`],
    ['One-stop window', win.lo === win.hi ? `Lap ${win.lo}` : `L${win.lo}–L${win.hi}`, `${TY[win.a].n} → ${TY[win.b].n}, within 1 s of the best lap ${win.at}`],
    legal.length ? ['Fastest plan', fmtRace(best.tot), `Plan ${String.fromCharCode(65 + bi)}, race time${sc ? `, safety car lap ${sc}` : ''}`] : ['Fastest plan', '–', 'No plan uses two compounds yet: tap a stint to change its tyre']
  ].map(([k, v, n]) => `<div><span class="k">${k}</span><b>${v}</b><small>${n}</small></div>`).join('');
  // the real race, from the season data: grid to flag for both Ferraris, the winner and Ferrari's fastest lap
  const rr = t.r, drv = { LEC: 'Leclerc', HAM: 'Hamilton' };
  const rline = f => `<b>${esc(drv[f.code] || f.code)}</b> P${esc(f.grid || '–')} → ${dnf(f) ? `out on lap ${esc(f.laps)} (${esc(f.status)})` : 'P' + esc(f.positionText)}${f.points ? `, ${esc(f.points)} pts` : ''}`;
  $('#realRace').innerHTML = rr.ferrari && rr.ferrari.length
    ? `<span class="k">The real ${esc(rr.name)}, ${esc(rr.date)}</span> ${rr.ferrari.map(rline).join(' · ')}${rr.winner ? ` · won by ${esc(rr.winner)}${rr.winnerTeam ? ' (' + esc(rr.winnerTeam) + ')' : ''}` : ''}${t.best ? ` · Ferrari fastest lap ${fmtLap(t.best)} (${esc(t.bestBy)})` : ''}. Pit stop data is not in the results feed, so the plans below are the model's, not what Ferrari ran.`
    : `<span class="k">${esc(rr.name)}, ${esc(rr.date)}</span> Not run yet. The plans use the model's race distance of ${L} laps.`;
  $('#addPlan').disabled = S.plans.length >= MAXPLANS; $('#addPlan').title = S.plans.length >= MAXPLANS ? `Up to ${MAXPLANS} plans: delete one first` : '';
  $('#plans').innerHTML = S.plans.map((p, i) => {
    const r = res[i]; let lap = 0;
    const bar = p.stints.map((s, j) => `<button class="seg ${s.c}" style="flex:${s.len}" data-p="${i}" data-s="${j}" aria-label="Stint ${j + 1}: ${TY[s.c].n}, ${s.len} laps. Tap to change compound"><b>${TY[s.c].n}</b><span>${s.len} laps</span></button>`).join('');
    const pits = p.stints.slice(0, -1).map((s, j) => { lap += s.len; return `<span class="pitl">Stop ${j + 1}, lap <input type="number" min="1" max="${t.laps - 1}" value="${lap}" data-p="${i}" data-s="${j + 1}" aria-label="Plan ${i + 1}, pit stop ${j + 1} lap">${r.pits[j] && r.pits[j].sc ? ' <em class="scf">under SC</em>' : ''}</span>`; }).join('');
    const st = `</div><div class="stintbar">${bar}</div><div class="stints">${pits}`;
    const out = !r.legal ? '<span class="res bad">Needs two different compounds</span>' : i === bi && legal.length ? `<span class="res">Fastest · ${fmtRace(r.tot)}</span>` : `<span class="res">+${(r.tot - best.tot).toFixed(1)} s</span>`;
    return `<div class="plan ${i === bi && r.legal ? 'best' : ''}"><div class="ptop"><b style="color:${PCOL[i % PCOL.length]}">Plan ${String.fromCharCode(65 + i)} · ${p.stints.length - 1} stop${p.stints.length > 2 ? 's' : ''}</b>${out}</div>
      <div class="stints">${st}</div>
      <div class="row" style="margin:0"><button class="btn ghost sm" data-add="${i}"${p.stints[longest(p.stints)].len < 4 ? ' disabled' : ''}>Add a stop</button>${p.stints.length > 2 ? `<button class="btn ghost sm" data-rem="${i}">Remove a stop</button>` : ''}${S.plans.length > 1 ? `<button class="btn ghost sm" data-del="${i}">Delete plan</button>` : ''}</div></div>`;
  }).join('');
  const svg = $('#gap'), W = svg.clientWidth || 800, H = 320, pl = 46, pr = 40, pt = 14, pb = 28;
  const gaps = res.map(r => r.arr.map((x, k) => x - best.arr[k]));
  const mx = Math.max(5, ...gaps.flat().map(Math.abs).filter(isFinite));
  const X = k => pl + (W - pl - pr) * k / (t.laps - 1), Y = g => pt + (H - pt - pb) * (g + mx) / (2 * mx);
  const scBand = (X, top, bot) => sc ? `<rect class="scband" x="${X(sc - 1).toFixed(1)}" y="${top}" width="${Math.max(4, X(Math.min(sc + SCL - 1, L - 1)) - X(sc - 1)).toFixed(1)}" height="${bot - top}"/><text x="${X(sc - 1) + 4}" y="${top + 13}" class="sct">SC</text>` : '';
  let g = scBand(X, pt, H - pb) + `<line x1="${pl}" x2="${W - pr}" y1="${Y(0)}" y2="${Y(0)}" stroke="var(--line)"/><text x="4" y="${Y(0) + 4}" fill="var(--mute)" font-size="13">0 s</text>`;
  g += `<text x="4" y="${Y(-mx) + 12}" fill="var(--mute)" font-size="13">ahead</text><text x="4" y="${Y(mx) - 4}" fill="var(--mute)" font-size="13">behind</text>`;
  for (let k = 10; k < t.laps; k += 10) g += `<text x="${X(k - 1) - 8}" y="${H - 8}" fill="var(--mute)" font-size="13">L${k}</text>`;
  gaps.forEach((gp, i) => {
    const pts = gp.map((v, k) => X(k).toFixed(1) + ',' + Y(v).toFixed(1)).join(' '); // positive gap = behind, drawn below the line
    g += `<polyline class="draw" pathLength="1" style="animation-delay:${i * 90}ms" points="${pts}" fill="none" stroke="${PCOL[i % PCOL.length]}" stroke-width="${i === bi ? 3 : 2}"/><text x="${W - pr + 6}" y="${Y(gp[gp.length - 1]) + 4}" fill="${PCOL[i % PCOL.length]}" font-size="14" font-weight="700">${String.fromCharCode(65 + i)}</text>`;
  });
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`); svg.innerHTML = g;
  stratCharts(t, base, ds, sc, res, bi, win, scBand);
  $('#tyreInfo').innerHTML = Object.entries(TY).map(([k, y]) => `<div><button class="tyre ${k}" tabindex="-1" aria-hidden="true">${k}</button> <b>${y.n}</b><br>${y.off < 0 ? (-y.off).toFixed(2) + ' s faster than the medium' : y.off > 0 ? y.off.toFixed(2) + ' s slower than the medium' : 'The reference pace'} · loses ${(y.deg * ds).toFixed(3)} s a lap here · falls off after about ${y.cliff} laps</div>`).join('');
}
function stratCharts(t, base, ds, sc, res, bi, win, scBand) {
  const L = t.laps, TC = { S: 'var(--tS)', M: 'var(--tM)', H: 'var(--tH)' }, txt = (x, y, s, a = '') => `<text x="${x}" y="${y}" fill="var(--mute)" font-size="12"${a}>${s}</text>`;
  const frame = (svg, H) => { const W = svg.clientWidth || 600; svg.setAttribute('viewBox', `0 0 ${W} ${H}`); return W; };
  { // lap-time trace: pit and safety-car laps run off the top of the scale
    const svg = $('#ltrace'), H = 260, W = frame(svg, H), pl = 50, pr = 12, pt = 12, pb = 26;
    const green = res.flatMap(r => r.lt.filter((x, k) => !underSC(k + 1, sc) && !r.pits.some(p => p.lap === k + 1)));
    const lo = Math.min(...green) - .3, hi = Math.max(...green) + .8;
    const X = k => pl + (W - pl - pr) * k / (L - 1), Y = v => pt + (H - pt - pb) * (1 - (Math.min(v, hi) - lo) / (hi - lo));
    let g = scBand(X, pt, H - pb);
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4; g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-dasharray="2 4"/>` + txt(2, Y(v) + 4, lapStr(v)); }
    for (let k = 10; k < L; k += 10) g += txt(X(k - 1) - 8, H - 7, 'L' + k);
    res.forEach((r, i) => {
      g += `<polyline points="${r.lt.map((v, k) => X(k).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}" fill="none" stroke="${PCOL[i % PCOL.length]}" stroke-width="${i === bi ? 2.2 : 1.3}" opacity="${i === bi ? 1 : .7}" stroke-linejoin="round"/>`;
      r.pits.forEach(p => (g += `<circle cx="${X(p.lap - 1).toFixed(1)}" cy="${pt + 3}" r="3.5" fill="${PCOL[i % PCOL.length]}"><title>Plan ${String.fromCharCode(65 + i)} pits, lap ${p.lap}</title></circle>`));
    });
    svg.innerHTML = g;
  }
  { // tyre degradation: delta to a new medium, by tyre age
    const svg = $('#deg'), H = 260, W = frame(svg, H), pl = 50, pr = 12, pt = 12, pb = 26, A = Math.min(55, L);
    const curves = Object.keys(TY).map(c => [c, Array.from({ length: A + 1 }, (_, a) => tyreDelta(c, a, ds))]);
    const lo = Math.min(...curves.flatMap(c => c[1])) - .2, hi = Math.min(Math.max(...curves.flatMap(c => c[1])), lo + 5);
    const X = a => pl + (W - pl - pr) * a / A, Y = v => pt + (H - pt - pb) * (1 - (Math.min(v, hi) - lo) / (hi - lo));
    let g = '';
    for (let i = 0; i <= 4; i++) { const v = lo + (hi - lo) * i / 4; g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-dasharray="2 4"/>` + txt(2, Y(v) + 4, (v >= 0 ? '+' : '') + v.toFixed(1) + ' s'); }
    for (let a = 10; a <= A; a += 10) g += txt(X(a) - 10, H - 7, a + ' laps');
    curves.forEach(([c, ys]) => {
      g += `<polyline class="draw" pathLength="1" points="${ys.map((v, a) => X(a).toFixed(1) + ',' + Y(v).toFixed(1)).join(' ')}" fill="none" stroke="${TC[c]}" stroke-width="2"/>`;
      const cl = TY[c].cliff; if (cl <= A) g += `<circle cx="${X(cl)}" cy="${Y(ys[cl])}" r="4" fill="var(--bg)" stroke="${TC[c]}" stroke-width="2"/>` + `<text x="${X(cl) - 14}" y="${Y(ys[cl]) - 9}" fill="${TC[c]}" font-size="11">cliff</text>`;
      g += `<text x="${X(Math.min(A, 3))}" y="${Y(ys[Math.min(A, 3)]) - 6}" fill="${TC[c]}" font-size="12" font-weight="700">${TY[c].n}</text>`;
    });
    svg.innerHTML = g;
  }
  { // pit window for the best one-stop compound pair
    const svg = $('#win'), H = 220, W = frame(svg, H), pl = 50, pr = 12, pt = 16, pb = 26, P = win.pts;
    const top = Math.min(30, Math.max(5, ...P.map(p => p[1] - win.mn)));
    const X = p => pl + (W - pl - pr) * (p - P[0][0]) / (P[P.length - 1][0] - P[0][0]), Y = v => pt + (H - pt - pb) * Math.min(v, top) / top;
    let g = scBand(X, pt, H - pb) + `<rect class="winband" x="${X(win.lo) - 2}" y="${pt}" width="${Math.max(4, X(win.hi) - X(win.lo) + 4)}" height="${H - pt - pb}"/>`;
    for (let i = 0; i <= 3; i++) { const v = top * i / 3; g += `<line x1="${pl}" x2="${W - pr}" y1="${Y(v)}" y2="${Y(v)}" stroke="var(--line)" stroke-dasharray="2 4"/>` + txt(2, Y(v) + 4, i ? '+' + v.toFixed(0) + ' s' : 'best'); }
    for (let k = Math.ceil(P[0][0] / 5) * 5; k <= P[P.length - 1][0]; k += 5) g += txt(X(k) - 8, H - 7, 'L' + k);
    g += `<polyline class="draw" pathLength="1" points="${P.map(([p, v]) => X(p).toFixed(1) + ',' + Y(v - win.mn).toFixed(1)).join(' ')}" fill="none" stroke="var(--ink)" stroke-width="2"/>`;
    g += `<circle cx="${X(win.at)}" cy="${Y(0)}" r="5" fill="var(--gain)"/><text x="${Math.min(X(win.at) + 8, W - 120)}" y="${Y(0) + 16}" fill="var(--gain)" font-size="12" font-weight="700">Box lap ${win.at}</text>`;
    g += `<text x="${pl + 6}" y="${pt + 12}" fill="var(--mute)" font-size="12">${TY[win.a].n} → ${TY[win.b].n} · shaded laps within 1 s</text>`;
    svg.innerHTML = g;
  }
}
function optimise() {
  const t = trk(), base = stratBase(t), ds = degScale(t), L = t.laps, C = ['S', 'M', 'H'], m = 6, sc = S.sc > 0 ? S.sc : 0;
  let b1 = null, b2 = null;
  for (const a of C) for (const b of C) for (let p = m; p <= L - m; p++) {
    const st = [{ c: a, len: p }, { c: b, len: L - p }], r = raceRun(st, t, base, ds, sc);
    if (r.legal && (!b1 || r.tot < b1.r.tot)) b1 = { st, r };
  }
  for (const a of C) for (const b of C) for (const c of C) for (let p = m; p <= L - 2 * m; p++) for (let q = p + m; q <= L - m; q++) {
    const st = [{ c: a, len: p }, { c: b, len: q - p }, { c, len: L - q }], r = raceRun(st, t, base, ds, sc);
    if (r.legal && (!b2 || r.tot < b2.r.tot)) b2 = { st, r };
  }
  const best = b1.r.tot <= b2.r.tot ? b1 : b2, other = best === b1 ? b2 : b1;
  const desc = x => x.st.map(s => TY[s.c].n).join(' → ') + ', pit on lap ' + x.st.slice(0, -1).reduce((a, s) => (a.push((a.length ? a[a.length - 1] : 0) + s.len), a), []).join(' and ');
  $('#optOut').textContent = `Fastest found: ${desc(best)}. Best ${other === b2 ? 'two' : 'one'}-stop is ${(other.r.tot - best.r.tot).toFixed(1)} s slower (${desc(other)}). Both added as new plans.`;
  S.plans = [...(S.plans || []), { stints: best.st }, { stints: other.st }].slice(-MAXPLANS);
  strategy(); save();
}

/* ---------- season ---------- */
const NM = { LEC: 'Leclerc', HAM: 'Hamilton' };
const dnf = f => f && !/^(Finished|Lapped|\+)/.test(f.status);
function season() {
  const D = DATA, rs = D.races.filter(r => r.ferrari.length), fer = D.constructors.find(c => /ferrari/i.test(c.name));
  const codes = [...new Set(rs.flatMap(r => r.ferrari.map(f => f.code)))];
  const pts = r => sum(r.ferrari.map(f => +f.points || 0)) + sum((r.sprint || []).map(s => +s.points || 0));
  const per = (r, c) => { const f = r.ferrari.find(x => x.code === c), s = (r.sprint || []).find(x => x.code === c); return (f ? +f.points : 0) + (s ? +s.points : 0); };
  const total = sum(rs.map(pts));
  const wins = rs.flatMap(r => r.ferrari.filter(f => f.pos == 1).map(f => [f.code, r]));
  const podium = f => f && +f.pos >= 1 && +f.pos <= 3; // a retired car can have no position at all
  const pods = rs.flatMap(r => r.ferrari.filter(podium)).length;
  const dn = rs.flatMap(r => r.ferrari.filter(dnf));
  const fls = rs.flatMap(r => r.ferrari.filter(f => f.fastestLapRank == 1)).length;
  $('#sTitle').textContent = !rs.length ? `${D.season}: no races yet` : fer ? `Ferrari ${D.roundsCompleted < (D.calendar || []).length ? 'are' : 'finished'} P${fer.pos} in ${D.season}, ${fer.points} points` : `Ferrari in ${D.season}`;
  $('#seasonTag').textContent = D.season + ' season';
  $('#skpi').innerHTML = [
    ['Constructors', fer ? 'P' + fer.pos : '–'], ['Points', fer ? fer.points : total], ['Wins', wins.length], ['Podiums', pods], ['Retirements', dn.length], ['Fastest laps', fls]
  ].map(([k, v]) => `<div><span class="k">${k}</span><b>${esc(v)}</b></div>`).join('');
  const cs = D.constructors.slice(0, 6), cmax = Math.max(1, ...cs.map(c => +c.points));
  $('#cons').innerHTML = cs.map(c => `<div class="br ${/ferrari/i.test(c.name) ? 'me' : ''}"><span>${esc(c.name)}</span><div class="tr"><i style="left:0;width:${(c.points / cmax * 100).toFixed(1)}%"></i></div><span class="v">${esc(c.points)}</span></div>`).join('');
  const ins = [];
  if (fer) {
    const lead = D.constructors[0], nxt = D.constructors[fer.pos] || null, prv = D.constructors[fer.pos - 2];
    const over = !(D.calendar || []).length || D.roundsCompleted >= D.calendar.length;
    ins.push(fer.pos === 1 ? `<b>${over ? 'Champions' : 'Leading'}</b>${nxt ? `, ${fer.points - nxt.points} points clear of ${esc(nxt.name)}` : ''}.` : `<b>P${fer.pos}</b>, ${prv.points - fer.points} points behind ${esc(prv.name)}${prv !== lead ? ` and ${lead.points - fer.points} off the lead` : ''}${nxt ? `, ${fer.points - nxt.points} ahead of ${esc(nxt.name)}` : ''}.`);
  }
  if (wins.length) ins.push(`<b>${wins.length} win${wins.length > 1 ? 's' : ''}</b>: ${wins.map(([c, r]) => `${NM[c] || esc(c)} at the ${esc(r.name)}`).join(', ')}.`);
  const dr = codes.map(c => D.drivers.find(d => d.code === c)).filter(Boolean).sort((a, b) => a.pos - b.pos);
  if (dr.length === 2) ins.push(`Drivers' standings: ${esc(dr[0].name.split(' ').pop())} P${dr[0].pos} on ${dr[0].points}, ${esc(dr[1].name.split(' ').pop())} P${dr[1].pos} on ${dr[1].points}: <b>${dr[0].points - dr[1].points} points</b> apart.`);
  if (rs.length > 3) {
    const h = Math.ceil(rs.length / 2), a = sum(rs.slice(0, h).map(pts)), b = sum(rs.slice(h).map(pts));
    ins.push(`${a} points in the first ${h} rounds, ${b} in the last ${rs.length - h}: <b>${b >= a ? 'stronger' : 'weaker'}</b> in the second half.`);
    const srt = [...rs].sort((x, y) => pts(y) - pts(x));
    ins.push(`Best weekend: <b>${esc(srt[0].name)}</b>, ${pts(srt[0])} points. Weakest: ${esc(srt[srt.length - 1].name)}, ${pts(srt[srt.length - 1])}.`);
  }
  if (dn.length) ins.push(`<b>${dn.length} retirement${dn.length > 1 ? 's' : ''}</b>: ${codes.map(c => `${NM[c] || esc(c)} ${dn.filter(f => f.code === c).length}`).join(', ')}.`);
  codes.forEach(c => {
    const fin = rs.map(r => r.ferrari.find(f => f.code === c)).filter(f => f && !dnf(f) && +f.grid > 0);
    if (fin.length) { const g = sum(fin.map(f => f.grid - f.pos)) / fin.length; ins.push(`${NM[c] || esc(c)} made up <b>${g >= 0 ? '+' : ''}${g.toFixed(1)} places</b> on average from grid to flag when he finished.`); }
  });
  if (fer && total !== +fer.points) ins.push(`Race and sprint results add up to ${total} points; the official table says ${fer.points}.`);
  $('#insights').innerHTML = ins.map(x => `<li>${x}</li>`).join('');
  const pmax = Math.max(1, ...rs.map(pts));
  $('#weekends').innerHTML = rs.map(r => `<button type="button" class="col${r.round == S.track ? ' sel' : ''}" data-round="${esc(r.round)}" title="${esc(r.name)}: Leclerc ${per(r, 'LEC')}, Hamilton ${per(r, 'HAM')}. Open in Strategy" aria-label="Round ${esc(r.round)}, ${esc(r.name)}: Leclerc ${per(r, 'LEC')}, Hamilton ${per(r, 'HAM')} points. Open in Strategy"><i class="h" style="height:calc((100% - 20px) * ${(per(r, 'HAM') / pmax).toFixed(3)})"></i><i class="l" style="height:calc((100% - 20px) * ${(per(r, 'LEC') / pmax).toFixed(3)})"></i><small>${r.round}</small></button>`).join('');
  if (codes.includes('LEC') && codes.includes('HAM')) {
    const both = rs.map(r => [r.ferrari.find(f => f.code === 'LEC'), r.ferrari.find(f => f.code === 'HAM')]).filter(x => x[0] && x[1]);
    const q = both.filter(([l, h]) => +l.grid && +h.grid);
    const race = both.filter(([l, h]) => !(dnf(l) && dnf(h)));
    const ahead = ([l, h]) => dnf(h) ? true : dnf(l) ? false : +l.pos < +h.pos;
    const rows = [
      ['Started ahead', q.filter(([l, h]) => +l.grid < +h.grid).length, q.filter(([l, h]) => +h.grid < +l.grid).length],
      ['Finished ahead', race.filter(ahead).length, race.filter(x => !ahead(x)).length],
      ['Points', rs.reduce((a, r) => a + per(r, 'LEC'), 0), rs.reduce((a, r) => a + per(r, 'HAM'), 0)],
      ['Podiums', rs.filter(r => podium(r.ferrari.find(f => f.code === 'LEC'))).length, rs.filter(r => podium(r.ferrari.find(f => f.code === 'HAM'))).length],
      ['Retirements', dn.filter(f => f.code === 'LEC').length, dn.filter(f => f.code === 'HAM').length]
    ];
    $('#h2h').innerHTML = rows.map(([k, a, b]) => { const t = Math.max(1, a + b); return `<div class="br"><span class="lbl">${k}</span><span class="v">${a}</span><div class="tr"><i style="width:${(a / t * 100).toFixed(1)}%;background:var(--lec)"></i><i style="width:${(b / t * 100).toFixed(1)}%;background:var(--ham)"></i></div><span class="v">${b}</span></div>`; }).join('') + '<p class="note">Leclerc on the left, Hamilton on the right. Grid positions include penalties.</p>';
  } else $('#h2h').innerHTML = '<p class="note">Head-to-head appears once both drivers have raced.</p>';
  const cell = f => !f ? '' : `P${esc(f.grid)} → ${dnf(f) ? 'DNF, lap ' + esc(f.laps) : 'P' + esc(f.positionText)}`;
  $('#races').innerHTML = '<thead><tr><th>Rd</th><th>Race</th><th>Winner</th><th>Leclerc</th><th>Hamilton</th><th>Ferrari pts</th></tr></thead><tbody>' +
    races().map(r => `<tr class="${r.round == S.track ? 'sel' : ''}" data-round="${esc(r.round)}" tabindex="0" title="Open ${esc(r.name)} in Strategy" aria-label="Round ${esc(r.round)}, ${esc(r.name)}: open in Strategy"><td>${esc(r.round)}</td><td>${esc(r.name)}</td><td class="${/ferrari/i.test(r.winnerTeam || '') ? 'w' : ''}">${esc(r.winner || 'Not run yet')}</td><td>${cell(r.ferrari.find(f => f.code === 'LEC'))}</td><td>${cell(r.ferrari.find(f => f.code === 'HAM'))}</td><td>${r.ferrari.length ? pts(r) : ''}</td></tr>`).join('') + '</tbody>';
  const latest = SEASONS[SEASONS.length - 1];
  $('#srcNote').textContent = `Results from the ${D.source}, fetched ${D.fetched}: ${D.roundsCompleted} rounds.` + (latest && latest.year === D.season && !(D.calendar || []).length ? ` The next season's calendar wasn't in the data source when this was fetched.` : '');
}

/* ---------- views ---------- */
const VIEWS = ['garage', 'telemetry', 'strategy', 'season'];
function show() {
  const v = VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'garage';
  stopLap();
  if (window.Car3D && Car3D.ok) Car3D.setLive(v === 'garage');
  VIEWS.forEach(x => { $('#v-' + x).hidden = x !== v; });
  document.querySelectorAll('.tabs a').forEach(a => { if (a.getAttribute('href') === '#' + v) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current'); });
  render(v);
}
function render(v) {
  v = v || (VIEWS.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'garage');
  garage();
  if (v === 'telemetry') telemetry();
  if (v === 'strategy') strategy();
  if (v === 'season') season();
}
function fillTracks() {
  $('#track').innerHTML = races().map(r => `<option value="${esc(r.round)}">${esc(r.round)} · ${esc(r.name)}</option>`).join('');
  if (!races().some(r => r.round == S.track)) S.track = (DATA.races[DATA.races.length - 1] || races()[0]).round; // latest race run, else the opener
  $('#track').value = S.track;
}
async function loadSeason(year) {
  const s = SEASONS.find(x => x.year === year) || SEASONS[SEASONS.length - 1];
  DATA = await (await fetch('data/' + s.file)).json();
  S.season = s.year; $('#seasonTag').textContent = s.year + ' season'; fillTracks();
}

function bind() {
  $('#sliders').addEventListener('input', e => { const k = e.target.dataset.k; if (!k) return; S.setup[k] = +e.target.value; render(); });
  $('#sliders').addEventListener('change', () => { hist.push(last); last = { ...S.setup }; $('#undo').disabled = false; save(); });
  $('#undo').onclick = () => { if (!hist.length) return; S.setup = hist.pop(); last = { ...S.setup }; render(); save(); };
  $('#reset').onclick = () => { hist.push({ ...S.setup }); S.setup = { ...DEF }; last = { ...DEF }; render(); save(); };
  $('#share').onclick = async () => {
    const link = shareLink(), out = $('#shareMsg');
    try { await navigator.clipboard.writeText(link); out.textContent = 'Link copied. Anyone who opens it gets this setup at this circuit.'; }
    catch (e) { out.innerHTML = `Copy this link: <input readonly value="${esc(link)}" aria-label="Setup link" onfocus="this.select()">`; out.querySelector('input').focus(); }
  };
  $('#best').onclick = () => { $('#best').textContent = 'Working…'; setTimeout(() => { hist.push({ ...S.setup }); S.setup = bestSetup(); last = { ...S.setup }; $('#best').textContent = 'Find a good setup'; render(); save(); }, 20); };
  $('#ws').oninput = e => { S.ws = +e.target.value; drawCar(); save(); };
  $('#track').onchange = e => { S.track = +e.target.value; S.plans = null; $('#optOut').textContent = ''; render(); save(); };
  $('#seasonSel').onchange = async e => { await loadSeason(e.target.value); S.plans = null; render(); save(); };
  $('#plans').addEventListener('click', e => {
    const b = e.target.closest('button'); if (!b) return;
    if (b.classList.contains('seg')) { const s = S.plans[b.dataset.p].stints[b.dataset.s]; s.c = { S: 'M', M: 'H', H: 'S' }[s.c]; }
    else if (b.dataset.add) { const st = S.plans[b.dataset.add].stints, k = longest(st), l = st[k]; if (l.len < 4) return; const h = Math.floor(l.len / 2); l.len -= h; st.splice(k + 1, 0, { c: l.c === 'H' ? 'M' : 'H', len: h }); }
    else if (b.dataset.rem) { const st = S.plans[b.dataset.rem].stints, l = st.pop(); st[st.length - 1].len += l.len; }
    else if (b.dataset.del) S.plans.splice(+b.dataset.del, 1);
    else return;
    strategy(); save();
  });
  $('#plans').addEventListener('change', e => {
    const i = e.target; if (i.tagName !== 'INPUT') return;
    const st = S.plans[i.dataset.p].stints, j = +i.dataset.s, t = trk();
    const before = sum(st.slice(0, j - 1).map(s => s.len)), after = sum(st.slice(0, j + 1).map(s => s.len));
    const lap = Math.max(before + 1, Math.min(after - 1, Math.round(+i.value) || 0));
    st[j - 1].len = lap - before; st[j].len = after - lap;
    if (sum(st.map(s => s.len)) !== t.laps) st[st.length - 1].len += t.laps - sum(st.map(s => s.len));
    strategy(); save();
  });
  $('#sc').onchange = e => { S.sc = +e.target.value; strategy(); save(); };
  // a race row in the season table opens that circuit's strategy
  const openRound = tr => { if (!tr) return; S.track = +tr.dataset.round; S.plans = null; S.sc = 0; $('#track').value = S.track; $('#optOut').textContent = ''; save(); if (location.hash === '#strategy') render('strategy'); else location.hash = 'strategy'; };
  $('#races').addEventListener('click', e => openRound(e.target.closest('tr[data-round]')));
  $('#weekends').addEventListener('click', e => openRound(e.target.closest('[data-round]')));
  $('#races').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { const tr = e.target.closest('tr[data-round]'); if (tr) { e.preventDefault(); openRound(tr); } } });
  $('#addPlan').onclick = () => { if (S.plans.length >= MAXPLANS) return; const t = trk(); S.plans.push(defPlans(t.laps)[S.plans.length % 4]); strategy(); save(); };
  $('#opt').onclick = () => { $('#opt').textContent = 'Working…'; setTimeout(() => { optimise(); $('#opt').textContent = 'Find the fastest strategy'; }, 20); };
  $('#play').onclick = playLap;
  document.querySelectorAll('.mapctl .seg-sw button').forEach(b => (b.onclick = () => {
    TEL.x = +b.dataset.x; document.querySelectorAll('.mapctl .seg-sw button').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
  }));
  const vz = document.querySelectorAll('#viz button'), syncViz = () => vz.forEach(o => o.setAttribute('aria-pressed', String(o.dataset.m === (S.viz || 'flow'))));
  vz.forEach(b => (b.onclick = () => { S.viz = b.dataset.m; syncViz(); drawCar(); save(); }));
  document.querySelectorAll('#c3views button').forEach(b => (b.onclick = () => {
    Car3D.view(b.dataset.v); document.querySelectorAll('#c3views button').forEach(o => o.setAttribute('aria-pressed', String(o === b)));
  }));
  syncViz();
  addEventListener('hashchange', show);
  let lastW = 0; // redraw charts on width changes only, so a running replay is not cut short by height changes
  const ro = new ResizeObserver(() => { const w = $('main').clientWidth; if (w === lastW) return; lastW = w; const v = location.hash.slice(1); if (v === 'telemetry') telemetry(); else if (v === 'strategy') strategy(); else if (!$('#v-garage').hidden) { const t = trk(); balance(t, car(S.setup, t)); } });
  ro.observe($('main'));
}

let sharedNote = false;
async function start(saved) {
  try { const ls = JSON.parse(localStorage.getItem('pitwall') || 'null'); if (ls) Object.assign(S, ls); } catch (e) {}
  if (saved && saved.setup) Object.assign(S, saved);
  S.setup = { ...DEF, ...S.setup }; last = { ...S.setup };
  try {
    const cf = fetch('data/circuits.json').then(r => r.ok ? r.json() : null).catch(() => null); // optional: without it the model draws its own layout
    SEASONS = await (await fetch('data/seasons.json')).json();
    CIRC = await cf;
    const newest = SEASONS[SEASONS.length - 1].year; // a newly added season opens first, once
    if (S.latestSeen !== newest) { S.season = newest; S.latestSeen = newest; S.track = null; S.plans = null; }
    const qs = new URLSearchParams(location.search), shared = decSetup(qs.get('setup')); // opened from a setup link
    if (shared) {
      hist.push({ ...S.setup }); S.setup = { ...DEF, ...shared }; last = { ...S.setup };
      if (SEASONS.some(x => x.year === qs.get('season'))) S.season = qs.get('season');
      if (+qs.get('round') > 0) { S.track = +qs.get('round'); S.plans = null; }
      ['setup', 'season', 'round'].forEach(k => qs.delete(k));
      history.replaceState(null, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);
      sharedNote = true;
    }
    if (SEASONS.length > 1) { $('#seasonPick').hidden = false; $('#seasonSel').innerHTML = SEASONS.map(s => `<option>${esc(s.year)}</option>`).join(''); }
    await loadSeason(S.season);
    $('#seasonSel').value = S.season;
    if (sharedNote) save();
  } catch (e) {
    document.querySelector('main').insertAdjacentHTML('afterbegin', `<p class="band note" role="alert">Season data could not load${location.protocol === 'file:' ? ': this page was opened straight from disk, and browsers block its data files there. Open it with run.cmd (it starts a small local server).' : ` (${esc(e.message || e)}). Reload to try again.`}</p>`);
    return;
  }
  $('#ws').value = S.ws;
  if (window.Car3D && Car3D.init($('#c3'))) { $('#c3wrap').hidden = false; $('#car').setAttribute('hidden', ''); } // 3D wind tunnel; the drawing stays as the fallback
  drawSliders(); bind(); show();
  if (sharedNote) $('#shareMsg').textContent = 'Setup loaded from a link. Undo brings back your own.';
  window.claude?.hot?.snapshot?.(() => S);
}
window.claude?.hot?.ready ? window.claude.hot.ready(start) : start(window.claude?.hot?.data ?? {});
}
