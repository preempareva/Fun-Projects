// MarketLens Auto trader research harness. Every experiment runs the SAME engine as the paper account
// (AutoTrader.runDay with LiveSim fills and charges), one parameter changed at a time from the baseline.
// Usage: node 16-marketlens/research/experiments.mjs [--quick]
// Input: research/data/*.json (node research/fetch-data.mjs). Output: research/results/experiments.json + a printed summary.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const A = require('../autotrader.js'), S = require('../livesim.js');
const DATA = path.join(HERE, 'data'), OUT = path.join(HERE, 'results');
fs.mkdirSync(OUT, { recursive: true });
const load = f => JSON.parse(fs.readFileSync(path.join(DATA, f)));
const r2 = x => Math.round(x * 100) / 100;

// ---------------------------------------------------------------- data
const toResults = obj => Object.fromEntries(Object.entries(obj).map(([k, v]) => [k, { ok: !!v, bars: v || [] }]));
const UNI = { nifty50: A.byDay(toResults(load('nifty50.json'))), next50: A.byDay(toResults(load('next50.json'))) };
const IND = Object.fromEntries(load('nifty500-list.json').map(x => [x.symbol, x.industry]));
const DAYS = Object.keys(UNI.nifty50).filter(d => Object.keys(UNI.nifty50[d]).length >= 40).sort();
const BASE = { trend: Object.assign({}, A.DEFAULTS.trend) };

// ---------------------------------------------------------------- one run = the account's path over the days
function run(uni, cfgFor, days = DAYS, startCash = 5000) {
  const trades = [], daily = []; let cash = startCash;
  for (const day of days) {
    const bars = UNI[uni][day]; if (!bars) continue;
    const cfg = typeof cfgFor === 'function' ? cfgFor(day) : cfgFor;
    const r = A.runDay({ day, barsBySym: bars, startCash: cash, cfg, prior: trades });
    if (!r.symbols) continue;
    r.trades.forEach(t => trades.push(Object.assign({ day }, t)));
    daily.push({ day, start: cash, end: r.endCash, pnl: r2(r.endCash - cash), n: r.trades.length, market: r.market, decision: r.decision });
    cash = r.endCash;
  }
  return { trades, daily };
}
function metrics(res, startCash = 5000) {
  const sc = A.scorecard(res.daily, res.trades, startCash), t = res.trades;
  const wins = t.filter(x => x.net > 0), losses = t.filter(x => x.net <= 0);
  const thirds = [0, 1, 2].map(k => { const n = res.daily.length, a = Math.floor(n * k / 3), b = Math.floor(n * (k + 1) / 3); const ds = res.daily.slice(a, b);
    const set = new Set(ds.map(d => d.day)), tt = t.filter(x => set.has(x.day));
    return { from: ds[0] && ds[0].day, to: ds[ds.length - 1] && ds[ds.length - 1].day, trades: tt.length, net: r2(tt.reduce((s, x) => s + x.net, 0)) }; });
  const bps = t.map(x => x.net / (x.entry * x.qty) * 1e4);
  return { eligibleDays: res.daily.filter(d => d.market && d.market.side).length, days: res.daily.length, trades: t.length, winRate: sc.winRate,
    gross: r2(t.reduce((s, x) => s + x.gross, 0)), charges: sc.charges, net: sc.net, retPct: sc.retPct, pf: sc.pf,
    avgWin: wins.length ? r2(wins.reduce((s, x) => s + x.net, 0) / wins.length) : null, avgLoss: losses.length ? r2(losses.reduce((s, x) => s + x.net, 0) / losses.length) : null,
    avgNetBps: bps.length ? Math.round(bps.reduce((s, x) => s + x, 0) / bps.length) : null, maxDDPct: sc.maxDDPct, sharpe: sc.sharpe, sortino: sc.sortino, windows: thirds,
    sides: ['BUY', 'SELL'].map(side => { const tt = t.filter(x => x.side === side), w = tt.filter(x => x.net > 0).length; return { side, trades: tt.length, winRate: tt.length ? Math.round(w / tt.length * 100) : null, net: r2(tt.reduce((a, x) => a + x.net, 0)) }; }) };
}

// ---------------------------------------------------------------- statistics
function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
function bootstrapMean(xs, n = 10000, seed = 7) {
  if (xs.length < 2) return null; const R = rng(seed), means = [];
  for (let i = 0; i < n; i++) { let s = 0; for (let j = 0; j < xs.length; j++) s += xs[Math.floor(R() * xs.length)]; means.push(s / xs.length); }
  means.sort((a, b) => a - b); const mean = xs.reduce((a, b) => a + b, 0) / xs.length;
  return { mean: r2(mean), lo: r2(means[Math.floor(n * 0.025)]), hi: r2(means[Math.floor(n * 0.975)]), pPositive: r2(means.filter(m => m > 0).length / n) };
}
function blockBootstrapTotal(dailyPnl, block = 5, n = 10000, seed = 11) {   // keeps runs of days together
  if (dailyPnl.length < block * 2) return null; const R = rng(seed), totals = [];
  for (let i = 0; i < n; i++) { let s = 0, len = 0; while (len < dailyPnl.length) { const st = Math.floor(R() * (dailyPnl.length - block + 1)); for (let k = 0; k < block && len < dailyPnl.length; k++, len++) s += dailyPnl[st + k]; } totals.push(s); }
  totals.sort((a, b) => a - b);
  return { lo: r2(totals[Math.floor(n * 0.025)]), hi: r2(totals[Math.floor(n * 0.975)]), pPositive: r2(totals.filter(x => x > 0).length / n) };
}

// ---------------------------------------------------------------- experiments (each changes ONE thing from the baseline)
const T = o => ({ trend: Object.assign({}, BASE.trend, o) });
const EXPERIMENTS = [
  { id: 'base', group: 'baseline', label: 'Baseline: move 0.30%, breadth 65%, top 3, rank by move', cfg: {} },
  ...[0.2, 0.25, 0.35].map(v => ({ id: 'move' + v, group: 'movement threshold', label: 'move ' + v.toFixed(2) + '%', cfg: T({ minMove: v }) })),
  ...[55, 60, 70].map(v => ({ id: 'breadth' + v, group: 'breadth threshold', label: 'breadth ' + v + '%', cfg: T({ minBreadth: v }) })),
  ...[2, 4, 5].map(v => ({ id: 'top' + v, group: 'stocks selected', label: 'top ' + v + ' (max open ' + Math.max(3, v) + ')', cfg: Object.assign(T({ picks: v }), { maxOpen: Math.max(3, v) }) })),
  { id: 'rankBreakouts', group: 'selection order', label: 'top 3 among the breakouts (not top 3 movers then breakouts)', cfg: T({ rank: 'breakouts' }) },
  { id: 'longOnly', group: 'sides', label: 'shorts off', cfg: { shorts: false } },
  { id: 'noAdaptive', group: 'sizing', label: 'adaptive risk off', cfg: { adaptive: false } },
  { id: 'slip2', group: 'costs', label: '2 ticks slippage a side', cfg: { slipTicks: 2 } },
  { id: 'slip3', group: 'costs', label: '3 ticks slippage a side', cfg: { slipTicks: 3 } },
  { id: 'flat20', group: 'costs', label: 'flat ₹20 brokerage an order', cfg: { costs: 'flat20' } },
  { id: 'stress', group: 'costs', label: 'Dhan + 5 bps impact a side', cfg: { costs: 'stress' } },
  { id: 'stress10', group: 'costs', label: 'Dhan + 10 bps impact a side', cfg: { costs: { impactBps: 10 } } },
  { id: 'cash50k', group: 'order size', label: '₹50,000 account (orders about ₹16,700)', cfg: {}, startCash: 50000 },
  { id: 'affordable', group: 'order size', label: 'skip picks one share of which costs more than the cash for one trade, take the next mover', cfg: T({ affordable: true }) },
  { id: 'affNoAdapt', group: 'order size', label: 'affordable picks + adaptive risk off', cfg: Object.assign(T({ affordable: true }), { adaptive: false }) },
  { id: 'cash50kNoAd', group: 'order size', label: '₹50,000 account + adaptive risk off', cfg: { adaptive: false }, startCash: 50000 },
  { id: 'cash50kAff', group: 'order size', label: '₹50,000 account + affordable picks + adaptive risk off', cfg: Object.assign(T({ affordable: true }), { adaptive: false }), startCash: 50000 },
  { id: 'cash5L', group: 'order size', label: '₹5,00,000 account (orders about ₹1.67 lakh: brokerage capped at ₹20)', cfg: {}, startCash: 500000 },
];
// volatility-adjusted movement threshold: k x the median |market move at 10:15| over the previous 15 sessions
function marketMoves(uni) {
  const out = {};
  for (const day of Object.keys(UNI[uni]).sort()) {
    const rows = Object.values(UNI[uni][day]).map(b => { const p = A.prepare(b); const i = p.slot.indexOf(12); return i >= 0 && p.slot[0] === 0 ? p.bars[i].c / p.bars[0].o - 1 : null; }).filter(x => x != null);
    if (rows.length >= 10) out[day] = rows.reduce((a, x) => a + x, 0) / rows.length * 100;
  }
  return out;
}
function volAdjusted(uni, k) {
  const mv = marketMoves(uni), days = Object.keys(mv).sort();
  return day => { const i = days.indexOf(day), past = days.slice(Math.max(0, i - 15), i).map(d => Math.abs(mv[d])).sort((a, b) => a - b);
    const med = past.length >= 8 ? past[Math.floor(past.length / 2)] : null;
    return T({ minMove: med == null ? BASE.trend.minMove : r2(k * med) }); };
}

// ---------------------------------------------------------------- a separate strategy: VWAP pullback on a confirmed trend day
// trend-pullback v0 (study only, NOT in the engine): on a day the rider's market filter passes, a stock that closed beyond
// its 30-minute range by 10:15 and later (10:25-13:00) dips to VWAP and closes back on the trend side. Entry next open + 1
// tick, stop beyond the pullback bar or VWAP (max 1.5%), exit 15:10 open, ₹1,667 a trade, Dhan charges, max 3 a day.
function pullbackStudy(uni, schedule = 'dhan') {
  const out = [];
  for (const day of DAYS) {
    const P = {}; Object.entries(UNI[uni][day] || {}).forEach(([s, b]) => { const p = A.prepare(b); if (p.bars.length) P[s] = p; });
    const td = A.trendSignals(P, 12, Object.assign({}, A.DEFAULTS, { algos: { trend: true } }));
    if (!td.market || !td.market.side) continue;
    const long = td.market.side === 'BUY', taken = [];
    for (const [sym, p] of Object.entries(P)) {
      const i12 = p.slot.indexOf(12); if (i12 < 0 || !p.or30) continue;
      const brk = long ? p.bars[i12].c > p.or30.high : p.bars[i12].c < p.or30.low; if (!brk) continue;
      for (let i = i12 + 2; i < p.bars.length - 1 && p.slot[i] <= 45; i++) {
        const x = p.bars[i], vw = p.vwap[i];
        const touch = long ? x.l <= vw * 1.001 && x.c > vw && x.c > x.o : x.h >= vw * 0.999 && x.c < vw && x.c < x.o;
        if (!touch) continue;
        const e = p.bars[i + 1], tick = S.tickSize(e.o), entry = long ? e.o + tick : e.o - tick;
        let stop = long ? Math.min(x.l, vw) - tick : Math.max(x.h, vw) + tick;
        if (Math.abs(entry - stop) / entry > 0.015) stop = long ? entry * 0.985 : entry * 1.015;
        let exit = null, type = 'flat';
        for (let k = i + 1; k < p.bars.length; k++) {
          if (p.slot[k] >= 71) { exit = long ? p.bars[k].o - tick : p.bars[k].o + tick; break; }
          const b = p.bars[k];
          if (long ? b.l <= stop : b.h >= stop) { exit = long ? Math.min(b.o, stop) - tick : Math.max(b.o, stop) + tick; type = 'stop'; break; }
        }
        if (exit == null) break;
        const qty = Math.floor(1667 / entry); if (qty < 1) break;
        const buy = (long ? entry : exit) * qty, sell = (long ? exit : entry) * qty;
        const ch = S.dhanCharges({ buyValue: buy, sellValue: sell, schedule });
        taken.push({ day, sym, slot: p.slot[i], gross: r2(sell - buy), charges: ch.total, net: r2(sell - buy - ch.total), bps: (sell - buy - ch.total) / (entry * qty) * 1e4, type, alsoRider: td.picks.some(c => c.symbol === sym) });
        break;
      }
    }
    taken.sort((a, b) => a.slot - b.slot).slice(0, 3).forEach(t => out.push(t));
  }
  return out;
}

// ---------------------------------------------------------------- rejected opportunities (baseline)
// What the stocks the rider looked at and did not take would have done (10:20 open to 15:10 open, its usual stop), and
// what the near-miss days (one market condition failed) would have done with the rider's picks.
function counterfactual(uni) {
  const rows = [];
  for (const day of DAYS) {
    const P = {}; Object.entries(UNI[uni][day] || {}).forEach(([s, b]) => { const p = A.prepare(b); if (p.bars.length) P[s] = p; });
    const loose = Object.assign({}, A.DEFAULTS, { algos: { trend: true }, trend: Object.assign({}, BASE.trend, { minMove: 0, minBreadth: 0 }) });
    const tdStrict = A.trendSignals(P, 12, Object.assign({}, A.DEFAULTS, { algos: { trend: true } }));
    const td = A.trendSignals(P, 12, loose);                       // what it would pick with the market filter off
    if (!td.market) continue;
    const side = td.market.move >= 0 ? 1 : -1, eligible = !!(tdStrict.market && tdStrict.market.side);
    const sim = (sym, stop) => { const p = P[sym], i = p.slot.indexOf(13), j = p.slot.indexOf(71); if (i < 0 || j < 0) return null;
      const e = p.bars[i].o; let x = p.bars[j].o; for (let k = i; k < j; k++) { const b = p.bars[k]; if (side > 0 ? b.l <= stop : b.h >= stop) { x = side > 0 ? Math.min(b.o, stop) : Math.max(b.o, stop); break; } }
      return Math.round(side * (x / e - 1) * 1e4 - 12); };
    (td.considered || []).forEach(c => {
      const p = P[c.symbol]; if (!p || !p.or30) return;
      const stop = side > 0 ? Math.max(p.or30.low, c.price * 0.975) : Math.min(p.or30.high, c.price * 1.025);
      rows.push({ day, eligible, failed: (tdStrict.market || {}).failed || [], symbol: c.symbol, picked: !c.reason, reason: c.reason || 'taken', netBps: sim(c.symbol, stop) });
    });
  }
  return rows;
}

// ---------------------------------------------------------------- universe comparison
function universeProfile(uni) {
  let turn = 0, n = 0, rng = 0, rn = 0; const sectors = {};
  for (const day of DAYS) for (const [s, b] of Object.entries(UNI[uni][day] || {})) {
    const first = b.slice(1, 13); turn += first.reduce((a, x) => a + (x.v || 0) * x.c, 0); n++;
    const hi = Math.max(...b.map(x => x.h)), lo = Math.min(...b.map(x => x.l)); rng += (hi - lo) / b[b.length - 1].c; rn++;
  }
  Object.keys(UNI[uni][DAYS[DAYS.length - 1]] || {}).forEach(s => { const k = IND[s] || 'unknown'; sectors[k] = (sectors[k] || 0) + 1; });
  const top = Object.entries(sectors).sort((a, b) => b[1] - a[1]).slice(0, 3);
  return { avgFirstHourTurnoverCr: r2(turn / n / 1e7), avgDayRangePct: r2(rng / rn * 100), topSectors: top };
}

// ---------------------------------------------------------------- walk-forward: choose one parameter on the past, test on the next block
function walkForward(uni, grid, key, train = 20, test = 10) {
  const per = {}; grid.forEach(v => { per[v] = Object.fromEntries(run(uni, T({ [key]: v })).daily.map(d => [d.day, d.pnl])); });
  const folds = [];
  for (let a = 0; a + train + test <= DAYS.length; a += test) {
    const tr = DAYS.slice(a, a + train), te = DAYS.slice(a + train, a + train + test);
    const sum = (v, ds) => ds.reduce((s, d) => s + (per[v][d] || 0), 0);
    const best = grid.slice().sort((x, y) => sum(y, tr) - sum(x, tr))[0];
    folds.push({ train: tr[0] + '..' + tr[tr.length - 1], test: te[0] + '..' + te[te.length - 1], chosen: best, testNet: r2(sum(best, te)), baselineTestNet: r2(sum(BASE.trend[key], te)) });
  }
  return { key, grid, folds, chosenTotal: r2(folds.reduce((s, f) => s + f.testNet, 0)), baselineTotal: r2(folds.reduce((s, f) => s + f.baselineTestNet, 0)) };
}

// ---------------------------------------------------------------- run everything
const t0 = Date.now(), results = { generated: new Date().toISOString(), engineVersion: A.VERSION, days: { from: DAYS[0], to: DAYS[DAYS.length - 1], n: DAYS.length }, baselineParams: BASE.trend, experiments: [] };
for (const uni of ['nifty50', 'next50']) {
  for (const ex of EXPERIMENTS) {
    const res = run(uni, ex.cfg, DAYS, ex.startCash || 5000);
    const m = metrics(res, ex.startCash || 5000);
    const tb = res.trades.map(x => x.net / (x.entry * x.qty) * 1e4);
    results.experiments.push(Object.assign({ universe: uni, id: ex.id, group: ex.group, label: ex.label, params: ex.cfg, startCash: ex.startCash || 5000 }, m,
      { ciNetBpsPerTrade: bootstrapMean(tb), ciTotal: blockBootstrapTotal(res.daily.map(d => d.pnl)) }));
  }
  for (const k of [1.0, 1.5, 2.0]) {
    const res = run(uni, volAdjusted(uni, k)); const m = metrics(res);
    results.experiments.push(Object.assign({ universe: uni, id: 'volAdj' + k, group: 'volatility-adjusted move', label: 'move > ' + k + ' x median |market move at 10:15| of the last 15 sessions', params: { volAdjusted: k } }, m,
      { ciNetBpsPerTrade: bootstrapMean(res.trades.map(x => x.net / (x.entry * x.qty) * 1e4)), ciTotal: blockBootstrapTotal(res.daily.map(d => d.pnl)) }));
  }
}
results.walkForward = {
  nifty50: [walkForward('nifty50', [0.2, 0.25, 0.3, 0.35], 'minMove'), walkForward('nifty50', [55, 60, 65, 70], 'minBreadth'), walkForward('nifty50', [2, 3, 4, 5], 'picks')],
};
const pb = { nifty50: pullbackStudy('nifty50'), next50: pullbackStudy('next50') };
results.pullback = Object.fromEntries(Object.entries(pb).map(([u, t]) => [u, { trades: t.length, net: r2(t.reduce((s, x) => s + x.net, 0)), charges: r2(t.reduce((s, x) => s + x.charges, 0)),
  winRate: t.length ? r2(100 * t.filter(x => x.net > 0).length / t.length) : null, ciNetBpsPerTrade: bootstrapMean(t.map(x => x.bps)), overlapWithRider: t.filter(x => x.alsoRider).length,
  firstHalfNet: r2(t.filter(x => x.day < DAYS[Math.floor(DAYS.length / 2)]).reduce((s, x) => s + x.net, 0)), secondHalfNet: r2(t.filter(x => x.day >= DAYS[Math.floor(DAYS.length / 2)]).reduce((s, x) => s + x.net, 0)) }]));
const cf = counterfactual('nifty50');
const group = (rows, key) => Object.entries(rows.reduce((m, r) => { const k = key(r); (m[k] ||= []).push(r.netBps); return m; }, {})).map(([k, xs]) => ({ group: k, n: xs.length, avgNetBps: Math.round(xs.reduce((a, b) => a + b, 0) / xs.length), positive: Math.round(100 * xs.filter(x => x > 0).length / xs.length) })).sort((a, b) => b.n - a.n);
results.rejected = {
  onEligibleDays: group(cf.filter(r => r.eligible), r => r.picked ? 'taken' : r.reason.replace(/ [\d.]+$/, '')),
  ineligibleDaysTopPicks: group(cf.filter(r => !r.eligible && !r.reason.startsWith('breaking out') && (r.picked || !/30-minute|VWAP|range/.test(r.reason))), r => (r.failed.length > 1 ? 'both conditions failed' : /average move/.test(r.failed[0] || '') ? 'move too small' : /VWAP/.test(r.failed[0] || '') ? 'breadth too low' : r.failed[0] || 'other')),
};
results.universes = { nifty50: universeProfile('nifty50'), next50: universeProfile('next50') };
results.costPerTrade = [1667, 16667, 50000, 166667].map(v => { const c = S.dhanCharges({ buyValue: v, sellValue: v }), e = S.dhanCharges({ buyValue: v, sellValue: v, schedule: 'etf' }), d = S.dhanCharges({ buyValue: v, sellValue: v, product: 'CNC' }), de = S.dhanCharges({ buyValue: v, sellValue: v, product: 'CNC', schedule: 'etf' });
  return { orderValue: v, intradayShares: c, intradayEtf: e, deliveryShares: d, deliveryEtf: de, bps: { intradayShares: r2(c.total / v * 1e4), intradayEtf: r2(e.total / v * 1e4), deliveryShares: r2(d.total / v * 1e4), deliveryEtf: r2(de.total / v * 1e4) } }; });
results.experimentCount = results.experiments.length + 3 * 4 + 2;
fs.writeFileSync(path.join(OUT, 'experiments.json'), JSON.stringify(results, null, 1));

// ---------------------------------------------------------------- summary
const pad = (x, n) => String(x).padEnd(n);
console.log('days', results.days, 'in', ((Date.now() - t0) / 1000).toFixed(1) + 's');
for (const uni of ['nifty50', 'next50']) {
  console.log('\n' + uni.toUpperCase());
  console.log(pad('id', 14), pad('elig', 5), pad('n', 4), pad('win%', 6), pad('gross', 8), pad('chg', 7), pad('net', 8), pad('pf', 5), pad('avgW', 7), pad('avgL', 7), pad('bps', 5), pad('dd%', 5), pad('shp', 6), pad('srt', 6), 'windows net | bps/trade 95% CI');
  results.experiments.filter(e => e.universe === uni).forEach(e => console.log(pad(e.id, 14), pad(e.eligibleDays, 5), pad(e.trades, 4), pad(e.winRate, 6), pad(e.gross, 8), pad(e.charges, 7), pad(e.net, 8), pad(e.pf, 5), pad(e.avgWin, 7), pad(e.avgLoss, 7), pad(e.avgNetBps, 5), pad(e.maxDDPct, 5), pad(e.sharpe, 6), pad(e.sortino, 6),
    e.windows.map(w => w.net).join(' / '), '|', e.ciNetBpsPerTrade ? e.ciNetBpsPerTrade.mean + ' [' + e.ciNetBpsPerTrade.lo + ', ' + e.ciNetBpsPerTrade.hi + '] p+ ' + e.ciNetBpsPerTrade.pPositive : '-', '| L ' + e.sides[0].trades + '/' + e.sides[0].net + ' S ' + e.sides[1].trades + '/' + e.sides[1].net));
}
console.log('\nwalk-forward (nifty50):'); results.walkForward.nifty50.forEach(w => console.log(' ', w.key, 'chosen', w.folds.map(f => f.chosen).join(','), 'test net', w.chosenTotal, 'vs baseline', w.baselineTotal));
console.log('\npullback study:', JSON.stringify(results.pullback));
console.log('\nrejected on eligible days:', JSON.stringify(results.rejected.onEligibleDays));
console.log('near-miss days (rider picks with the market filter off):', JSON.stringify(results.rejected.ineligibleDaysTopPicks));
console.log('\nuniverses:', JSON.stringify(results.universes));
console.log('cost bps (shares intraday / ETF intraday / shares delivery / ETF delivery):', results.costPerTrade.map(c => c.orderValue + ': ' + Object.values(c.bps).join(' / ')).join(' | '));
