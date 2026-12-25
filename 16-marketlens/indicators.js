/*
 * MarketLens indicators and market statistics, with no DOM. Loaded by the page (window.MarketInd) and by
 * tests/unit/marketlens-markets.test.js (require). Free-data versions of what Indian traders and the open
 * dashboards use most: VWAP, SuperTrend (10, 3), classic floor pivots and the central pivot range (CPR),
 * ATR, relative volume, 52-week proximity, market breadth, sector heat, gainers and losers, XIRR, and the
 * local symbol search behind Ctrl+K. Every function describes the past; none of them says buy or sell.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MarketInd = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const fin = x => typeof x === 'number' && isFinite(x);
  const r2 = x => (fin(x) ? Math.round(x * 100) / 100 : null);

  /** Exponential moving average; the first value is the simple average of the first n. */
  function ema(values, n) {
    const out = new Array(values.length).fill(null); if (values.length < n) return out;
    let s = 0; for (let i = 0; i < n; i++) s += values[i];
    let e = s / n; out[n - 1] = e; const k = 2 / (n + 1);
    for (let i = n; i < values.length; i++) { e = values[i] * k + e * (1 - k); out[i] = e; }
    return out;
  }

  /** Wilder's average true range for every bar (null while warming up). bars: [{h,l,c}] */
  function atrSeries(bars, n = 14) {
    const out = new Array(bars.length).fill(null); if (bars.length <= n) return out;
    const tr = bars.map((b, i) => i ? Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)) : b.h - b.l);
    let a = 0; for (let i = 1; i <= n; i++) a += tr[i]; a /= n; out[n] = a;
    for (let i = n + 1; i < bars.length; i++) { a = (a * (n - 1) + tr[i]) / n; out[i] = a; }
    return out;
  }

  /**
   * SuperTrend (period, multiplier): the classic ATR band on (high+low)/2 that flips when a close crosses it.
   * -> [{ v, dir }] per bar: dir 1 = the line sits below the price (up-trend), -1 = above (down-trend). null while warming up.
   */
  function superTrend(bars, period = 10, mult = 3) {
    const atr = atrSeries(bars, period), out = new Array(bars.length).fill(null);
    let up = null, dn = null, dir = 1;
    for (let i = 0; i < bars.length; i++) {
      if (atr[i] == null) continue;
      const b = bars[i], mid = (b.h + b.l) / 2, bu = mid - mult * atr[i], bd = mid + mult * atr[i], pc = i ? bars[i - 1].c : b.c;
      const nu = up == null || pc < up ? bu : Math.max(bu, up);
      const nd = dn == null || pc > dn ? bd : Math.min(bd, dn);
      if (up != null) { if (dir === -1 && b.c > dn) dir = 1; else if (dir === 1 && b.c < up) dir = -1; }
      up = nu; dn = nd;
      out[i] = { v: r2(dir === 1 ? up : dn), dir };
    }
    return out;
  }

  /** Session VWAP for intraday bars [{d,h,l,c,v}], restarting each day; null where no volume has traded yet (indices have none). */
  function vwap(bars) {
    const out = []; let day = null, pv = 0, vol = 0;
    for (const b of bars) {
      if (b.d !== day) { day = b.d; pv = 0; vol = 0; }
      const v = b.v || 0; pv += (b.h + b.l + b.c) / 3 * v; vol += v;
      out.push(vol > 0 ? r2(pv / vol) : null);
    }
    return out;
  }

  /**
   * Classic floor pivots and the central pivot range from the previous session's high, low and close.
   * -> { p, r1, r2, r3, s1, s2, s3, tc, bc, widthPct, cpr:'narrow'|'normal'|'wide', text }
   */
  function pivots(prev) {
    if (!prev || !fin(prev.h) || !fin(prev.l) || !fin(prev.c) || prev.h < prev.l) return null;
    const { h, l, c } = prev, p = (h + l + c) / 3, bc0 = (h + l) / 2, tc0 = 2 * p - bc0;
    const tc = Math.max(tc0, bc0), bc = Math.min(tc0, bc0), widthPct = p ? (tc - bc) / p * 100 : 0;
    const cpr = widthPct < 0.25 ? 'narrow' : widthPct > 0.75 ? 'wide' : 'normal';
    return { p: r2(p), r1: r2(2 * p - l), r2: r2(p + (h - l)), r3: r2(h + 2 * (p - l)), s1: r2(2 * p - h), s2: r2(p - (h - l)), s3: r2(l - 2 * (h - p)),
      tc: r2(tc), bc: r2(bc), widthPct: r2(widthPct), cpr,
      text: 'From the previous session (high ' + h + ', low ' + l + ', close ' + c + '). CPR width ' + r2(widthPct) + '% of the pivot: ' + cpr + '.' };
  }

  /** Where the last price sits against the levels: the nearest level above and below. */
  function nearestLevels(price, pv) {
    if (!pv || !fin(price)) return null;
    const lv = [['S3', pv.s3], ['S2', pv.s2], ['S1', pv.s1], ['BC', pv.bc], ['Pivot', pv.p], ['TC', pv.tc], ['R1', pv.r1], ['R2', pv.r2], ['R3', pv.r3]]
      .filter(x => fin(x[1])).sort((a, b) => a[1] - b[1]);
    let below = null, above = null;
    for (const x of lv) { if (x[1] <= price) below = x; else if (!above) above = x; }
    return { below, above };
  }

  /** Last bar's volume against the average of the `n` bars before it (1 = normal, 2 = twice the usual). */
  function relVolume(bars, n = 20) {
    if (!bars || bars.length < n + 1) return null;
    const last = bars[bars.length - 1].v, prev = bars.slice(-n - 1, -1).map(b => b.v || 0);
    const avg = prev.reduce((a, b) => a + b, 0) / n;
    return avg > 0 ? r2(last / avg) : null;
  }

  /** 52-week (252 sessions) high and low, and how far the last close is from each. */
  function near52w(bars) {
    if (!bars || bars.length < 20) return null;
    const yr = bars.slice(-252), last = yr[yr.length - 1].c, prior = yr.slice(0, -1);
    const high = Math.max(...yr.map(b => b.h)), low = Math.min(...yr.map(b => b.l));
    const priorHigh = Math.max(...prior.map(b => b.h)), priorLow = Math.min(...prior.map(b => b.l));
    return { high, low, last, fromHigh: last / high - 1, fromLow: last / low - 1, newHigh: yr[yr.length - 1].h >= priorHigh, newLow: yr[yr.length - 1].l <= priorLow, days: yr.length };
  }

  /** One row of market statistics for a stock's daily bars. */
  function statRow(symbol, bars, extra) {
    if (!bars || bars.length < 2) return Object.assign({ symbol, ok: false }, extra || {});
    const i = bars.length - 1, b = bars[i], closes = bars.map(x => x.c);
    const sma = n => closes.length >= n ? closes.slice(-n).reduce((a, x) => a + x, 0) / n : null;
    const s50 = sma(50), s200 = sma(200), y = near52w(bars);
    return Object.assign({ symbol, ok: true, price: b.c, date: b.d, chg1d: b.c / bars[i - 1].c - 1, chg5d: i >= 5 ? b.c / bars[i - 5].c - 1 : null,
      chg1m: i >= 21 ? b.c / bars[i - 21].c - 1 : null, volume: b.v || 0, turnover: (b.v || 0) * b.c, relVol: relVolume(bars),
      aboveSma50: s50 ? b.c > s50 : null, aboveSma200: s200 ? b.c > s200 : null,
      fromHigh: y ? y.fromHigh : null, fromLow: y ? y.fromLow : null, newHigh: !!(y && y.newHigh && y.days >= 200), newLow: !!(y && y.newLow && y.days >= 200) }, extra || {});
  }

  /** Advance / decline and how many stocks sit above their 50- and 200-day averages. rows from statRow. */
  function breadth(rows) {
    const ok = rows.filter(r => r.ok && fin(r.chg1d));
    const adv = ok.filter(r => r.chg1d > 0.0005).length, dec = ok.filter(r => r.chg1d < -0.0005).length, unch = ok.length - adv - dec;
    const share = key => { const x = ok.filter(r => r[key] != null); return x.length ? x.filter(r => r[key]).length / x.length : null; };
    const p50 = share('aboveSma50'), p200 = share('aboveSma200');
    const highs = ok.filter(r => r.newHigh).length, lows = ok.filter(r => r.newLow).length;
    const avg = ok.length ? ok.reduce((a, r) => a + r.chg1d, 0) / ok.length : null;
    const pc = x => x == null ? '-' : Math.round(x * 100) + '%';
    const tone = !ok.length ? 'no data' : adv > dec * 1.5 ? 'broad gains' : dec > adv * 1.5 ? 'broad losses' : 'mixed';
    return { n: ok.length, adv, dec, unch, ratio: dec ? r2(adv / dec) : null, pctAbove50: p50, pctAbove200: p200, highs, lows, avgChg: avg, tone,
      text: ok.length ? adv + ' up, ' + dec + ' down' + (unch ? ', ' + unch + ' flat' : '') + ' (' + tone + '). ' + pc(p50) + ' above their 50-day average, ' + pc(p200) + ' above their 200-day. ' + highs + ' at a 52-week high, ' + lows + ' at a 52-week low.' : 'No prices yet.' };
  }

  /** Average one-day change by sector (or industry), with up and down counts, best first. */
  function sectorHeat(rows, key = 'sector') {
    const g = new Map();
    rows.filter(r => r.ok && fin(r.chg1d)).forEach(r => { const k = r[key] || 'Other'; if (!g.has(k)) g.set(k, []); g.get(k).push(r); });
    return [...g.entries()].map(([name, xs]) => ({ name, n: xs.length, avg: xs.reduce((a, r) => a + r.chg1d, 0) / xs.length,
      up: xs.filter(r => r.chg1d > 0).length, down: xs.filter(r => r.chg1d < 0).length, symbols: xs.slice().sort((a, b) => b.chg1d - a.chg1d).map(r => r.symbol) }))
      .sort((a, b) => b.avg - a.avg);
  }

  /** Top gainers, losers, most traded (by rupee turnover), unusual volume, nearest 52-week highs and lows. */
  function marketMovers(rows, k = 5) {
    const ok = rows.filter(r => r.ok && fin(r.chg1d));
    const by = (f, dir) => ok.slice().filter(r => fin(f(r))).sort((a, b) => dir * (f(b) - f(a)));
    return {
      gainers: by(r => r.chg1d, 1).filter(r => r.chg1d > 0).slice(0, k),
      losers: by(r => r.chg1d, -1).filter(r => r.chg1d < 0).slice(0, k),
      active: by(r => r.turnover, 1).filter(r => r.turnover > 0).slice(0, k),
      volume: by(r => r.relVol, 1).filter(r => r.relVol >= 1.5).slice(0, k),
      nearHigh: by(r => r.fromHigh, 1).filter(r => r.fromHigh != null && r.fromHigh > -0.03).slice(0, k),
      nearLow: by(r => r.fromLow, -1).filter(r => r.fromLow != null && r.fromLow < 0.03).slice(0, k),
    };
  }

  /**
   * XIRR: the yearly rate that makes the dated cash flows add up to zero (money paid in is negative, money
   * received and today's value positive). flows: [{ date:'YYYY-MM-DD', amount }]. -> rate (0.12 = 12% a year) or null.
   */
  function xirr(flows) {
    const f = (flows || []).filter(x => fin(x.amount) && x.amount !== 0 && /^\d{4}-\d\d-\d\d/.test(x.date));
    if (f.length < 2 || !f.some(x => x.amount < 0) || !f.some(x => x.amount > 0)) return null;
    const t0 = Date.parse(f.reduce((a, x) => x.date < a ? x.date : a, f[0].date));
    const yrs = f.map(x => (Date.parse(x.date) - t0) / 864e5 / 365);
    if (Math.max(...yrs) < 1 / 365) return null;
    const npv = r => f.reduce((a, x, i) => a + x.amount / Math.pow(1 + r, yrs[i]), 0);
    let lo = -0.9999, hi = 100, flo = npv(lo), fhi = npv(hi);
    if (!fin(flo) || !fin(fhi) || flo * fhi > 0) return null;
    for (let i = 0; i < 200; i++) {
      const mid = (lo + hi) / 2, fm = npv(mid);
      if (Math.abs(fm) < 1e-7) return mid;
      if (flo * fm < 0) { hi = mid; fhi = fm; } else { lo = mid; flo = fm; }
    }
    return (lo + hi) / 2;
  }

  /* ---------- symbols ---------- */
  /** NSE companies that changed symbol: Yahoo knows only the new one. Kept in step with api/search.mjs. */
  const RENAMED = { ZOMATO: 'ETERNAL', TATAMOTORS: 'TMPV', MOTHERSUMI: 'MOTHERSON', ADANITRANS: 'ADANIENSOL', MINDTREE: 'LTIM', LTI: 'LTIM',
    CADILAHC: 'ZYDUSLIFE', PVR: 'PVRINOX', GMRINFRA: 'GMRAIRPORT', SRTRANSFIN: 'SHRIRAMFIN', INFRATEL: 'INDUSTOWER', IBULHSGFIN: 'SAMMAANCAP',
    AMARAJABAT: 'ARE&M', HDFC: 'HDFCBANK', MCDOWELL: 'UNITDSPR', 'MCDOWELL-N': 'UNITDSPR' };
  const SYM_RX = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;
  /** 'zomato.ns' -> 'ETERNAL'; anything that cannot be an NSE symbol -> null. */
  function normSymbol(raw) {
    let x = String(raw || '').trim().toUpperCase().replace(/^NSE:/, '').replace(/\.NS$/, '');
    if (RENAMED[x]) x = RENAMED[x];
    return SYM_RX.test(x) ? x : null;
  }
  /**
   * Rank a list of { symbol, name } against what the user typed: exact symbol, symbol prefix, name word prefix,
   * then anywhere in the name. A renamed symbol (ZOMATO) finds its new one (ETERNAL). -> up to `limit` items.
   */
  function searchSymbols(list, q, limit = 8) {
    const raw = String(q || '').trim().toUpperCase(); if (!raw) return [];
    const target = RENAMED[raw] || null, words = raw.split(/\s+/).filter(Boolean);
    const scored = [];
    const seen = new Set();
    for (const it of list) {
      if (!it || !it.symbol || seen.has(it.symbol)) continue;
      const s = it.symbol.toUpperCase(), n = String(it.name || '').toUpperCase();
      let score = 0;
      if (s === raw || s === target) score = 100;
      else if (s.startsWith(raw)) score = 80 - Math.min(20, s.length - raw.length);
      else if (words.every(w => new RegExp('(^|[^A-Z0-9])' + w.replace(/[^A-Z0-9&]/g, '')).test(n))) score = 50;
      else if (raw.length >= 3 && n.includes(raw)) score = 30;
      else if (raw.length >= 3 && s.includes(raw)) score = 25;
      if (score) { seen.add(it.symbol); scored.push([score, it]); }
    }
    return scored.sort((a, b) => b[0] - a[0] || a[1].symbol.localeCompare(b[1].symbol)).slice(0, limit).map(x => x[1]);
  }

  return { ema, atrSeries, superTrend, vwap, pivots, nearestLevels, relVolume, near52w, statRow, breadth, sectorHeat, marketMovers, xirr, RENAMED, normSymbol, searchSymbols };
});
