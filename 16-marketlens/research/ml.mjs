// MarketLens Auto trader: machine-learning research on two years of 60-minute bars (research/data/h60.json from
// fetch-hourly.mjs). Everything is walk-forward: a model only ever scores days after the last day it was trained on.
//   node 16-marketlens/research/ml.mjs [--dec=2] [--train=nifty100|nifty500]
// Decision after bar k closes (k=2: the 09:15 and 10:15 hourly bars, decided at 11:15). Entry at the next bar's open,
// exit at the 15:15 bar's open (about 15:15). Costs: 11 bps a round trip (Dhan intraday at these sizes, see the report).
// Writes research/results/ml.json and, for the final model, research/results/ml-model.json.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const arg = (k, d) => { const a = process.argv.find(x => x.startsWith('--' + k + '=')); return a ? a.split('=')[1] : d; };
const DEC = +arg('dec', 2), TRAIN_UNI = arg('train', 'nifty100'), TARGET = arg('target', 'raw'), COST = 11e-4, PICKS = 3;
const raw = JSON.parse(fs.readFileSync(path.join(HERE, 'data', 'h60.json'), 'utf8'));
const L = raw.lists, N50 = new Set(L.nifty50), NX = new Set(L.next50), N500 = new Set(L.nifty500);
const t0 = Date.now(), r4 = x => Math.round(x * 1e4) / 1e4, r2 = x => Math.round(x * 100) / 100;

// ------------------------------------------------------------ hourly bars -> days
const HOURS = ['09:15', '10:15', '11:15', '12:15', '13:15', '14:15', '15:15'];
function istParts(t) { const d = new Date((t + 19800) * 1000); return { day: d.toISOString().slice(0, 10), hm: d.toISOString().slice(11, 16), dow: d.getUTCDay() }; }
const DAYS = new Map();                                 // sym -> [{ day, dow, bars[7] }]
for (const [sym, arr] of Object.entries(raw.bars)) {
  if (!arr) continue; const byDay = new Map();
  for (const [t, o, h, l, c, v] of arr) {
    if (!(o > 0 && h > 0 && l > 0 && c > 0)) continue;
    const p = istParts(t), i = HOURS.indexOf(p.hm); if (i < 0) continue;
    if (!byDay.has(p.day)) byDay.set(p.day, { day: p.day, dow: p.dow, bars: new Array(7).fill(null) });
    byDay.get(p.day).bars[i] = { o, h, l, c, v: v || 0 };
  }
  DAYS.set(sym, [...byDay.values()].filter(d => d.bars.every(Boolean)).sort((a, b) => a.day < b.day ? -1 : 1));
}
const allDays = [...new Set([...DAYS.values()].flatMap(ds => ds.map(d => d.day)))].sort();

// ------------------------------------------------------------ features
const ALL_FEATURES = ['gap', 'retOpen', 'retLastBar', 'prevRet', 'ret5', 'ret20', 'vol20', 'rangeRatio', 'posInRange', 'vwapDist', 'rvol',
  'body', 'upWick', 'loWick', 'prevBody', 'prevClosePos', 'prevLastHour', 'dist20High', 'dist20Low', 'mkt', 'breadth', 'mktGap', 'rel',
  'retOpenZ', 'relZ', 'brkHigh', 'brkLow', 'dow'];
// with --target=rel the model ranks stocks against each other, so day-level (market) features are left out
const FEATURES = TARGET === 'rel' ? ALL_FEATURES.filter(k => !['mkt', 'breadth', 'mktGap', 'dow'].includes(k)) : ALL_FEATURES;
function rowsFor(sym) {
  const ds = DAYS.get(sym), out = [];
  for (let i = 21; i < ds.length; i++) {
    const d = ds[i], b = d.bars, prev = ds[i - 1], pb = prev.bars, seen = b.slice(0, DEC);
    const dc = k => ds[k].bars[6].c, pc = dc(i - 1);
    const rets = []; for (let k = i - 20; k < i; k++) rets.push(dc(k) / dc(k - 1) - 1);
    const mean = rets.reduce((a, x) => a + x, 0) / 20, vol20 = Math.sqrt(rets.reduce((a, x) => a + (x - mean) ** 2, 0) / 19) || 0.01;
    let hi20 = -Infinity, lo20 = Infinity, rng20 = 0, vol20v = 0;
    for (let k = i - 20; k < i; k++) { const bb = ds[k].bars; const H = Math.max(...bb.map(x => x.h)), Lo = Math.min(...bb.map(x => x.l)); hi20 = Math.max(hi20, H); lo20 = Math.min(lo20, Lo); rng20 += (H - Lo) / bb[0].o; vol20v += bb.slice(0, DEC).reduce((a, x) => a + x.v, 0); }
    rng20 /= 20; vol20v /= 20;
    const o = b[0].o, c = seen[DEC - 1].c, H = Math.max(...seen.map(x => x.h)), Lo = Math.min(...seen.map(x => x.l));
    const pv = seen.reduce((a, x) => a + x.v, 0), vwap = pv > 0 ? seen.reduce((a, x) => a + (x.h + x.l + x.c) / 3 * x.v, 0) / pv : seen.reduce((a, x) => a + (x.h + x.l + x.c) / 3, 0) / DEC;
    const lb = seen[DEC - 1], lr = (lb.h - lb.l) || 1e-9;
    const pH = Math.max(...pb.map(x => x.h)), pL = Math.min(...pb.map(x => x.l)), pO = pb[0].o, pr = (pH - pL) || 1e-9;
    const firstH = b[0].h, firstL = b[0].l;
    out.push({ sym, day: d.day, dow: d.dow,
      f: { gap: o / pc - 1, retOpen: c / o - 1, retLastBar: lb.c / lb.o - 1, prevRet: pc / dc(i - 2) - 1, ret5: pc / dc(i - 6) - 1, ret20: pc / dc(i - 21) - 1, vol20,
        rangeRatio: ((H - Lo) / o) / (rng20 || 1e-9), posInRange: (c - Lo) / ((H - Lo) || 1e-9), vwapDist: c / vwap - 1, rvol: vol20v > 0 ? pv / vol20v : 1,
        body: (lb.c - lb.o) / lr, upWick: (lb.h - Math.max(lb.o, lb.c)) / lr, loWick: (Math.min(lb.o, lb.c) - lb.l) / lr,
        prevBody: (pc - pO) / pr, prevClosePos: (pc - pL) / pr, prevLastHour: pc / pb[6].o - 1, dist20High: c / hi20 - 1, dist20Low: c / lo20 - 1,
        brkHigh: DEC > 1 ? c / firstH - 1 : 0, brkLow: DEC > 1 ? c / firstL - 1 : 0, dow: d.dow },
      entry: b[DEC].o, exit: b[6].o, stopLow: Lo, stopHigh: H, path: b.slice(DEC, 6), c, vwap });
  }
  return out;
}
const ROWS = []; for (const sym of DAYS.keys()) ROWS.push(...rowsFor(sym));
// market features: equal-weight over the NIFTY 50 (what the rider uses)
const byDay = new Map(); for (const r of ROWS) { if (!byDay.has(r.day)) byDay.set(r.day, []); byDay.get(r.day).push(r); }
for (const [day, rs] of byDay) {
  const m = rs.filter(r => N50.has(r.sym)); if (m.length < 30) { rs.forEach(r => r.skip = true); continue; }
  const mkt = m.reduce((a, r) => a + r.f.retOpen, 0) / m.length, breadth = m.filter(r => r.c > r.vwap).length / m.length, mktGap = m.reduce((a, r) => a + r.f.gap, 0) / m.length;
  for (const r of rs) { r.f.mkt = mkt; r.f.breadth = breadth; r.f.mktGap = mktGap; r.f.rel = r.f.retOpen - mkt; r.f.retOpenZ = r.f.retOpen / r.f.vol20; r.f.relZ = r.f.rel / r.f.vol20; r.y = r.exit / r.entry - 1; }
  const my = m.reduce((a, r) => a + (r.exit / r.entry - 1), 0) / m.length;
  for (const r of rs) { r.mktY = my; r.yRel = r.y - my; }
}
const DATA = ROWS.filter(r => !r.skip && isFinite(r.y) && FEATURES.every(k => isFinite(r.f[k])));
const trainSet = u => u === 'nifty500' ? (r => N500.has(r.sym) || N50.has(r.sym) || NX.has(r.sym)) : (r => N50.has(r.sym) || NX.has(r.sym));
const DAYLIST = [...new Set(DATA.map(r => r.day))].sort();
console.log('rows', DATA.length, 'days', DAYLIST.length, DAYLIST[0], 'to', DAYLIST[DAYLIST.length - 1], 'decision after', DEC, 'bars', ((Date.now() - t0) / 1000).toFixed(1) + 's');

// ------------------------------------------------------------ gradient-boosted regression trees (histogram splits)
function makeBins(X, nb = 32) {
  return FEATURES.map((_, j) => { const v = X.map(x => x[j]).sort((a, b) => a - b), cuts = []; for (let q = 1; q < nb; q++) { const c = v[Math.floor(v.length * q / nb)]; if (!cuts.length || c > cuts[cuts.length - 1]) cuts.push(c); } return cuts; });
}
const binOf = (cuts, x) => { let lo = 0, hi = cuts.length; while (lo < hi) { const m = (lo + hi) >> 1; if (x > cuts[m]) lo = m + 1; else hi = m; } return lo; };
function trainGBM(X, y, o = {}) {
  const { trees: NT = 250, depth = 3, lr = 0.03, minLeaf = 300, sub = 0.5, seed = 1, clip = 0.04 } = o;
  const n = X.length, F = FEATURES.length, cuts = makeBins(X), B = X.map(x => x.map((v, j) => binOf(cuts[j], v)));
  const yc = y.map(v => Math.max(-clip, Math.min(clip, v))), base = yc.reduce((a, v) => a + v, 0) / n, pred = new Float64Array(n).fill(base);
  let s = seed >>> 0; const rnd = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
  const trees = [], gain = new Float64Array(F);
  for (let t = 0; t < NT; t++) {
    const idx = []; for (let i = 0; i < n; i++) if (rnd() < sub) idx.push(i);
    const res = idx.map(i => yc[i] - pred[i]);
    const tree = grow(idx, res, 0);
    trees.push(tree);
    for (let i = 0; i < n; i++) pred[i] += lr * evalTree(tree, B[i], true);
  }
  function grow(idx, res, d) {
    const sum = res.reduce((a, v) => a + v, 0), cnt = idx.length;
    if (d >= depth || cnt < 2 * minLeaf) return { leaf: sum / cnt };
    let best = null;
    for (let j = 0; j < F; j++) {
      const nb = cuts[j].length + 1, hs = new Float64Array(nb), hc = new Float64Array(nb);
      for (let k = 0; k < cnt; k++) { const b = B[idx[k]][j]; hs[b] += res[k]; hc[b]++; }
      let ls = 0, lc = 0;
      for (let b = 0; b < nb - 1; b++) { ls += hs[b]; lc += hc[b]; const rc = cnt - lc; if (lc < minLeaf || rc < minLeaf) continue; const g = ls * ls / lc + (sum - ls) ** 2 / rc - sum * sum / cnt; if (!best || g > best.g) best = { g, j, b }; }
    }
    if (!best || best.g <= 0) return { leaf: sum / cnt };
    gain[best.j] += best.g;
    const li = [], lr_ = [], ri = [], rr = [];
    for (let k = 0; k < cnt; k++) (B[idx[k]][best.j] <= best.b ? (li.push(idx[k]), lr_.push(res[k])) : (ri.push(idx[k]), rr.push(res[k])));
    return { j: best.j, b: best.b, thr: cuts[best.j][best.b], l: grow(li, lr_, d + 1), r: grow(ri, rr, d + 1) };
  }
  return { base, lr, trees, gain: Array.from(gain), predict: x => trees.reduce((a, tr) => a + lr * evalTree(tr, x, false), base) };
}
function evalTree(t, x, binned) { while (t.leaf === undefined) t = (binned ? x[t.j] <= t.b : x[t.j] <= t.thr) ? t.l : t.r; return t.leaf; }
// ridge regression on standardised features (a linear baseline for the trees)
function trainRidge(X, y, lambda = 50) {
  const F = FEATURES.length, n = X.length, mu = new Array(F).fill(0), sd = new Array(F).fill(0);
  X.forEach(x => x.forEach((v, j) => mu[j] += v / n)); X.forEach(x => x.forEach((v, j) => sd[j] += (v - mu[j]) ** 2 / n)); for (let j = 0; j < F; j++) sd[j] = Math.sqrt(sd[j]) || 1;
  const yc = y.map(v => Math.max(-0.04, Math.min(0.04, v))), ym = yc.reduce((a, v) => a + v, 0) / n;
  const A = Array.from({ length: F }, () => new Array(F).fill(0)), bv = new Array(F).fill(0);
  X.forEach((x, i) => { const z = x.map((v, j) => Math.max(-5, Math.min(5, (v - mu[j]) / sd[j]))); for (let a = 0; a < F; a++) { bv[a] += z[a] * (yc[i] - ym); for (let c = 0; c < F; c++) A[a][c] += z[a] * z[c]; } });
  for (let a = 0; a < F; a++) A[a][a] += lambda;
  const w = solve(A, bv);
  return { predict: x => ym + x.reduce((a, v, j) => a + w[j] * Math.max(-5, Math.min(5, (v - mu[j]) / sd[j])), 0), w, mu, sd, ym };
}
function solve(A, b) { const n = b.length, M = A.map((r, i) => [...r, b[i]]); for (let c = 0; c < n; c++) { let p = c; for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r; [M[c], M[p]] = [M[p], M[c]]; for (let r = 0; r < n; r++) if (r !== c) { const f = M[r][c] / M[c][c]; for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k]; } } return M.map((r, i) => r[n] / r[i]); }

// ------------------------------------------------------------ walk-forward
const X = r => FEATURES.map(k => r.f[k]);
const START = 150, STEP = 20, inTrain = trainSet(TRAIN_UNI);
const preds = new Map();                                // row -> { gbm, ridge }
const importance = new Float64Array(FEATURES.length);
for (let s = START; s < DAYLIST.length; s += STEP) {
  const trainDays = new Set(DAYLIST.slice(0, s)), testDays = new Set(DAYLIST.slice(s, s + STEP));
  const tr = DATA.filter(r => trainDays.has(r.day) && inTrain(r)), te = DATA.filter(r => testDays.has(r.day));
  const T = r => TARGET === 'rel' ? r.yRel : r.y;
  const g = trainGBM(tr.map(X), tr.map(T)), rg = trainRidge(tr.map(X), tr.map(T));
  g.gain.forEach((v, j) => importance[j] += v);
  te.forEach(r => preds.set(r, { gbm: g.predict(X(r)), ridge: rg.predict(X(r)) }));
  console.log('fold', DAYLIST[s], 'train', tr.length, 'test', te.length, ((Date.now() - t0) / 1000).toFixed(0) + 's');
}

// ------------------------------------------------------------ evaluation
const testRows = DATA.filter(r => preds.has(r)); let testDays = [...new Set(testRows.map(r => r.day))].sort();
function spearman(a, b) { const rk = v => { const o = v.map((x, i) => [x, i]).sort((p, q) => p[0] - q[0]), r = new Array(v.length); o.forEach((p, i) => r[p[1]] = i); return r; }; const ra = rk(a), rb = rk(b), n = a.length, ma = (n - 1) / 2; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (ra[i] - ma) * (rb[i] - ma); da += (ra[i] - ma) ** 2; db += (rb[i] - ma) ** 2; } return num / Math.sqrt(da * db); }
function ic(model, uni) {
  const v = []; for (const d of testDays) { const rs = testRows.filter(r => r.day === d && uni.has(r.sym)); if (rs.length > 20) v.push(spearman(rs.map(r => preds.get(r)[model]), rs.map(r => r.y))); /* ranking within a day: raw and relative give the same IC */ }
  const m = v.reduce((a, x) => a + x, 0) / v.length, sd = Math.sqrt(v.reduce((a, x) => a + (x - m) ** 2, 0) / (v.length - 1));
  return { meanIC: r4(m), t: r2(m / (sd / Math.sqrt(v.length))), days: v.length };
}
// trade outcome with an optional stop at the decision-time range (checked on the hourly bars after entry)
function outcome(r, side, useStop) {
  let exit = r.exit;
  if (useStop) {
    const stop = side > 0 ? Math.max(r.stopLow, r.entry * (1 - 0.025)) : Math.min(r.stopHigh, r.entry * (1 + 0.025));
    for (const b of r.path) { if (side > 0 && b.l <= stop) { exit = Math.min(stop, b.o); break; } if (side < 0 && b.h >= stop) { exit = Math.max(stop, b.o); break; } }
  }
  return side * (exit / r.entry - 1) - COST;
}
function summarise(trades) {
  const n = trades.length, net = trades.reduce((a, t) => a + t.ret, 0), wins = trades.filter(t => t.ret > 0).length;
  const half = testDays[Math.floor(testDays.length / 2)], h1 = trades.filter(t => t.day < half), h2 = trades.filter(t => t.day >= half);
  const bps = x => x.length ? Math.round(x.reduce((a, t) => a + t.ret, 0) / x.length * 1e4) : null;
  const m = n ? net / n : 0, sd = n > 1 ? Math.sqrt(trades.reduce((a, t) => a + (t.ret - m) ** 2, 0) / (n - 1)) : 0;
  const days = new Map(); trades.forEach(t => days.set(t.day, (days.get(t.day) || 0) + t.ret / PICKS));   // each pick = a third of the account
  let eq = 1, peak = 1, dd = 0; for (const d of testDays) { eq *= 1 + (days.get(d) || 0); peak = Math.max(peak, eq); dd = Math.max(dd, 1 - eq / peak); }
  return { trades: n, winRate: n ? Math.round(wins / n * 100) : null, netBpsPerTrade: bps(trades), t: sd ? r2(m / (sd / Math.sqrt(n))) : null, firstHalfBps: bps(h1), secondHalfBps: bps(h2), firstHalfN: h1.length, secondHalfN: h2.length, accountRetPct: r2((eq - 1) * 100), maxDDPct: r2(dd * 100), longs: trades.filter(t => t.side > 0).length, shorts: trades.filter(t => t.side < 0).length, longBps: bps(trades.filter(t => t.side > 0)), shortBps: bps(trades.filter(t => t.side < 0)) };
}
// strategies, all on the same test days
function riderPicks(rs, o = {}) {                       // the trend rider, hourly version
  const m = rs[0].f, side = m.mkt > 0.003 && m.breadth >= 0.65 ? 1 : m.mkt < -0.003 && (1 - m.breadth) >= 0.65 ? -1 : 0;
  if (!side) return [];
  if (o.gapMax != null && side * m.mktGap > o.gapMax) return [];
  const ok = r => DEC === 1 ? (side > 0 ? r.c > r.vwap : r.c < r.vwap) : side > 0 ? r.f.brkHigh > 0 && r.c > r.vwap : r.f.brkLow < 0 && r.c < r.vwap;
  if (o.rankBy) { const pool = rs.slice().sort((a, b) => side * (b.f.retOpen - a.f.retOpen)).slice(0, o.pool || 8).filter(ok); return pool.sort((a, b) => side * (o.rankBy(b) - o.rankBy(a))).slice(0, PICKS).map(r => ({ r, side })); }
  const top = rs.slice().sort((a, b) => side * (b.f.retOpen - a.f.retOpen)).slice(0, PICKS);
  return top.filter(r => DEC === 1 ? (side > 0 ? r.c > r.vwap : r.c < r.vwap) : side > 0 ? r.f.brkHigh > 0 && r.c > r.vwap : r.f.brkLow < 0 && r.c < r.vwap).filter(r => !o.filter || o.filter(r, side)).map(r => ({ r, side }));
}
function mlPicks(rs, model, hurdle, longOnly) {
  const sc = rs.map(r => ({ r, p: preds.get(r)[model] })).sort((a, b) => b.p - a.p), out = [];
  sc.slice(0, PICKS).filter(x => x.p > hurdle).forEach(x => out.push({ r: x.r, side: 1, p: x.p }));
  if (!longOnly) sc.slice(-PICKS).filter(x => x.p < -hurdle).forEach(x => out.push({ r: x.r, side: -1, p: x.p }));
  return out.sort((a, b) => Math.abs(b.p) - Math.abs(a.p)).slice(0, PICKS);
}
function run(uni, pickFn, useStop = true) {
  const trades = [];
  for (const d of testDays) { const rs = testRows.filter(r => r.day === d && uni.has(r.sym)); if (rs.length < 20) continue; pickFn(rs).forEach(({ r, side }) => trades.push({ day: d, sym: r.sym, side, ret: outcome(r, side, useStop) })); }
  return summarise(trades);
}
const results = { decisionAfterBars: DEC, trainUniverse: TRAIN_UNI, costBps: COST * 1e4, days: { all: DAYLIST.length, test: testDays.length, from: testDays[0], to: testDays[testDays.length - 1] }, rows: DATA.length, strategies: {} };
for (const [uname, uni] of [['nifty50', N50], ['next50', NX]]) {
  results[uname] = { ic: { gbm: ic('gbm', uni), ridge: ic('ridge', uni) } };
  const S = results.strategies[uname] = {};
  S.riderHourly = run(uni, rs => riderPicks(rs));
  S.riderNoStop = run(uni, rs => riderPicks(rs), false);
  for (const model of ['gbm', 'ridge']) for (const h of [0, 0.0011, 0.002, 0.003]) {
    S[model + '_h' + Math.round(h * 1e4)] = run(uni, rs => mlPicks(rs, model, h, false));
    S[model + '_h' + Math.round(h * 1e4) + '_long'] = run(uni, rs => mlPicks(rs, model, h, true));
  }
  S.riderPlusGbm = run(uni, rs => riderPicks(rs, { filter: (r, side) => side * preds.get(r).gbm > 0 }));
  S.riderPlusGbm11 = run(uni, rs => riderPicks(rs, { filter: (r, side) => side * preds.get(r).gbm > 0.0011 }));
  for (const g of [0, 0.003, 0.006]) { S['riderGap' + Math.round(g * 1e4)] = run(uni, rs => riderPicks(rs, { gapMax: g })); }
  S.riderRankGbm8 = run(uni, rs => riderPicks(rs, { rankBy: r => preds.get(r).gbm, pool: 8 }));
  S.riderRankGbm5 = run(uni, rs => riderPicks(rs, { rankBy: r => preds.get(r).gbm, pool: 5 }));
  S.riderRankRidge8 = run(uni, rs => riderPicks(rs, { rankBy: r => preds.get(r).ridge, pool: 8 }));
  S.riderRankRelZ8 = run(uni, rs => riderPicks(rs, { rankBy: r => r.f.relZ, pool: 8 }));
  S.randomTrendSide = run(uni, rs => { const m = rs[0].f, side = m.mkt > 0.003 && m.breadth >= 0.65 ? 1 : m.mkt < -0.003 && (1 - m.breadth) >= 0.65 ? -1 : 0; if (!side) return []; let h = 0; for (const c of rs[0].day) h = (h * 31 + c.charCodeAt(0)) >>> 0; return rs.slice().sort((a, b) => ((a.sym.length * 7 + h) % 13) - ((b.sym.length * 7 + h) % 13)).slice(0, PICKS).map(r => ({ r, side })); });
}
{ const rowsD = DAYLIST.map(d => { const r = DATA.find(x => x.day === d && N50.has(x.sym)); return r ? { day: d, mkt: r.f.mkt, gap: r.f.mktGap, breadth: r.f.breadth, rest: r.mktY } : null; }).filter(Boolean);
  const corr = (a, b) => { const n = a.length, ma = a.reduce((x, y) => x + y, 0) / n, mb = b.reduce((x, y) => x + y, 0) / n; let num = 0, da = 0, db = 0; for (let i = 0; i < n; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; } return num / Math.sqrt(da * db); };
  const half = Math.floor(rowsD.length / 2), part = rs => ({ n: rs.length, corrMoveToRest: r4(corr(rs.map(x => x.mkt), rs.map(x => x.rest))), corrGapToRest: r4(corr(rs.map(x => x.gap), rs.map(x => x.rest))),
    trendDays: rs.filter(x => Math.abs(x.mkt) > 0.003 && (x.mkt > 0 ? x.breadth : 1 - x.breadth) >= 0.65).length,
    trendDayFollowBps: (() => { const t = rs.filter(x => Math.abs(x.mkt) > 0.003 && (x.mkt > 0 ? x.breadth : 1 - x.breadth) >= 0.65); return t.length ? Math.round(t.reduce((a, x) => a + Math.sign(x.mkt) * x.rest, 0) / t.length * 1e4) : null; })() });
  results.marketTiming = { all: part(rowsD), firstHalf: part(rowsD.slice(0, half)), secondHalf: part(rowsD.slice(half)), last60: part(rowsD.slice(-60)) }; }
{ const recent = new Set(testDays.slice(-60)); for (const [uname, uni] of [['nifty50', N50], ['next50', NX]]) { const tr = []; for (const d of testDays) { if (!recent.has(d)) continue; const rs = testRows.filter(r => r.day === d && uni.has(r.sym)); if (rs.length < 20) continue; riderPicks(rs).forEach(({ r, side }) => tr.push({ day: d, side, ret: outcome(r, side, true) })); } results.strategies[uname].riderLast60 = summarise(tr); } }
{ const daysAll = [...new Set(DATA.map(r => r.day))].sort(); for (const [uname, uni] of [['nifty50', N50], ['next50', NX]]) { const tr = []; for (const d of daysAll) { const rs = DATA.filter(r => r.day === d && uni.has(r.sym)); if (rs.length < 20) continue; riderPicks(rs).forEach(({ r, side }) => tr.push({ day: d, side, ret: outcome(r, side, true) })); }
  const tg = []; for (const d of daysAll) { const rs = DATA.filter(r => r.day === d && uni.has(r.sym)); if (rs.length < 20) continue; riderPicks(rs, { gapMax: 0.003 }).forEach(({ r, side }) => tg.push({ day: d, side, ret: outcome(r, side, true) })); }
  const keep = testDays; testDays = daysAll; results.strategies[uname].riderAllDays = summarise(tr); results.strategies[uname].riderGap30AllDays = summarise(tg); testDays = keep; } }
const imp = FEATURES.map((k, j) => ({ k, share: importance[j] })).sort((a, b) => b.share - a.share), tot = imp.reduce((a, x) => a + x.share, 0);
results.importance = imp.map(x => ({ feature: x.k, pct: r2(x.share / tot * 100) }));
// final model on all days (what the app would ship), for inspection
const allTrain = DATA.filter(inTrain), final = trainGBM(allTrain.map(X), allTrain.map(r => TARGET === 'rel' ? r.yRel : r.y));
fs.mkdirSync(path.join(HERE, 'results'), { recursive: true });
const TAG = 'dec' + DEC + (TARGET === 'rel' ? '-rel' : '');
fs.writeFileSync(path.join(HERE, 'results', 'ml-' + TAG + '.json'), JSON.stringify(results, null, 1));
fs.writeFileSync(path.join(HERE, 'results', 'ml-model-' + TAG + '.json'), JSON.stringify({ features: FEATURES, decisionAfterBars: DEC, trainedTo: DAYLIST[DAYLIST.length - 1], base: final.base, lr: final.lr, trees: final.trees }));

console.log('\nIC (daily rank correlation of prediction vs outcome, out of sample):', JSON.stringify({ nifty50: results.nifty50.ic, next50: results.next50.ic }));
const pad = (s, n) => String(s).padEnd(n);
for (const u of ['nifty50', 'next50']) {
  console.log('\n' + u.toUpperCase(), 'test', testDays[0], 'to', testDays[testDays.length - 1], testDays.length, 'days');
  console.log(pad('strategy', 18), pad('n', 5), pad('win%', 5), pad('bps', 5), pad('t', 6), pad('h1 bps(n)', 11), pad('h2 bps(n)', 11), pad('acct%', 7), pad('dd%', 6), 'long n/bps  short n/bps');
  for (const [k, s] of Object.entries(results.strategies[u])) console.log(pad(k, 18), pad(s.trades, 5), pad(s.winRate, 5), pad(s.netBpsPerTrade, 5), pad(s.t, 6), pad(s.firstHalfBps + '(' + s.firstHalfN + ')', 11), pad(s.secondHalfBps + '(' + s.secondHalfN + ')', 11), pad(s.accountRetPct, 7), pad(s.maxDDPct, 6), s.longs + '/' + s.longBps, ' ', s.shorts + '/' + s.shortBps);
}
console.log('\nmarket timing (does the NIFTY 50 move at the decision predict the rest of the day?):', JSON.stringify(results.marketTiming));
console.log('\nfeature importance (gain %):', results.importance.slice(0, 12).map(x => x.feature + ' ' + x.pct).join(', '));
console.log('done in', ((Date.now() - t0) / 1000).toFixed(0) + 's');
