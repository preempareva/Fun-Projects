// GET /api/chart/?symbols=RELIANCE,TCS,NIFTY50&interval=1d&range=1y
// Yahoo Finance v8 chart (unofficial, delayed), normalised to IST bars. See api/_lib.mjs.
//
// prevClose: meta.previousClose when Yahoo sends it (it does for range=1d); otherwise the last
// close on the trading day before the latest session found in the bars; otherwise
// meta.chartPreviousClose (the close before the first bar of the range). "prevCloseFrom" says which.
import { methodGuard, params, ok, fail, failFrom, parseSymbolList, yahoo, pool, istParts, r2, ApiError, priceCache } from './_lib.mjs';

const SOURCE = 'Yahoo Finance (unofficial, delayed)';
const INTERVALS = ['1m', '5m', '15m', '60m', '1d', '1wk'];
const RANGES = ['1d', '5d', '1mo', '3mo', '6mo', '1y', '2y', '5y', '60d'];
// Ranges Yahoo actually serves for each intraday interval (1m: 7 days, 5m/15m: 60 days, 60m: 730 days).
const ALLOWED = {
  '1m': ['1d', '5d'],
  '5m': ['1d', '5d', '1mo', '60d'],
  '15m': ['1d', '5d', '1mo', '60d'],
  '60m': ['1d', '5d', '1mo', '60d', '3mo', '6mo', '1y', '2y'],
};
const INTRADAY = new Set(['1m', '5m', '15m', '60m']);

export function normalise(doc, sym, interval, range) {
  const res = doc && doc.chart && doc.chart.result;
  if (!res || !res.length || !res[0]) {
    const e = (doc && doc.chart && doc.chart.error) || {};
    return { ok: false, error: `Yahoo has no data for ${sym.key}: ${e.description || 'unknown symbol'}.` };
  }
  const r = res[0];
  const meta = r.meta || {};
  const q = ((r.indicators && r.indicators.quote) || [{}])[0] || {};
  const at = (k, i) => (Array.isArray(q[k]) && i < q[k].length ? q[k][i] : null);
  const intraday = INTRADAY.has(interval);
  let bars = [];
  (r.timestamp || []).forEach((t, i) => {
    const o = at('open', i), h = at('high', i), l = at('low', i), c = at('close', i);
    if (t == null || o == null || h == null || l == null || c == null) return;
    const { d, time } = istParts(t);
    const bar = { t, d };
    if (intraday) bar.time = time;
    Object.assign(bar, { o: r2(o), h: r2(h), l: r2(l), c: r2(c), v: Math.round(at('volume', i) || 0) });
    bars.push(bar);
  });
  if (!intraday) {
    // Yahoo sometimes repeats the live session as a second bar with the same date: keep the later one.
    const byDay = new Map();
    for (const b of bars) byDay.set(b.d, b);
    bars = [...byDay.values()];
  }
  const ysym = String(meta.symbol || sym.yahoo).toUpperCase();
  const exchange = ysym.startsWith('^') ? 'INDEX' : ysym.endsWith('.BO') ? 'BSE' : 'NSE';
  const marketTime = meta.regularMarketTime ? new Date(meta.regularMarketTime * 1000).toISOString() : null;
  let prevClose = null, prevCloseFrom = null;
  if (meta.previousClose != null) { prevClose = meta.previousClose; prevCloseFrom = 'previousClose'; }
  else {
    const lastDay = meta.regularMarketTime ? istParts(meta.regularMarketTime).d : (bars.length ? bars[bars.length - 1].d : null);
    const before = lastDay ? bars.filter(b => b.d < lastDay) : [];
    if (before.length && interval !== '1wk') { prevClose = before[before.length - 1].c; prevCloseFrom = 'bars'; }
    else if (meta.chartPreviousClose != null) { prevClose = meta.chartPreviousClose; prevCloseFrom = 'chartPreviousClose'; }
  }
  const delay = Number(meta.exchangeDataDelayedBy);
  return {
    ok: true, symbol: sym.symbol, yahoo: ysym, exchange, currency: meta.currency || 'INR',
    name: meta.longName || meta.shortName || null,
    price: r2(meta.regularMarketPrice), prevClose: r2(prevClose), prevCloseFrom, marketTime,
    dayHigh: r2(meta.regularMarketDayHigh), dayLow: r2(meta.regularMarketDayLow),
    volume: meta.regularMarketVolume != null ? Math.round(meta.regularMarketVolume) : null,
    delayMin: Number.isFinite(delay) && meta.exchangeDataDelayedBy != null ? delay : 15,
    bars,
  };
}

async function one(sym, interval, range) {
  try {
    const path = `/v8/finance/chart/${encodeURIComponent(sym.yahoo)}?range=${range}&interval=${interval}&includePrePost=false`;
    const r = await yahoo(path);
    let doc;
    try { doc = JSON.parse(r.text); } catch { return { ok: false, error: `Yahoo sent something unexpected for ${sym.key}.`, code: 'UPSTREAM' }; }
    const out = normalise(doc, sym, interval, range);
    if (!out.ok) out.code = 'NOT_FOUND';
    return out;
  } catch (err) {
    const code = err instanceof ApiError ? err.code : (err && (err.name === 'TimeoutError' || err.name === 'AbortError') ? 'TIMEOUT' : 'UPSTREAM');
    return { ok: false, error: (err && err.message) || String(err), code };
  }
}

export default async function handler(req, res) {
  if (methodGuard(req, res)) return;
  try {
    const p = params(req);
    const interval = (p.get('interval') || '1d').trim();
    const range = (p.get('range') || '1y').trim();
    if (!INTERVALS.includes(interval)) return fail(res, 'BAD_INPUT', `interval must be one of ${INTERVALS.join(', ')}.`, SOURCE);
    if (!RANGES.includes(range)) return fail(res, 'BAD_INPUT', `range must be one of ${RANGES.join(', ')}.`, SOURCE);
    if (ALLOWED[interval] && !ALLOWED[interval].includes(range)) {
      return fail(res, 'BAD_INPUT', `Yahoo does not serve ${interval} bars for range=${range}; use one of ${ALLOWED[interval].join(', ')}.`, SOURCE);
    }
    const syms = parseSymbolList(p.get('symbols') || p.get('symbol'), 60);
    const got = await pool(syms, 8, s => one(s, interval, range));
    const results = {};
    syms.forEach((s, i) => { results[s.key] = got[i]; });
    if (got.every(g => !g.ok)) {
      const allTimeout = got.every(g => g.code === 'TIMEOUT');
      const first = got[0].error;
      return fail(res, allTimeout ? 'TIMEOUT' : 'UPSTREAM',
        syms.length === 1 ? first : `No symbol could be loaded (${first})`, SOURCE, { interval, range, results });
    }
    const [age, swr] = priceCache(INTRADAY.has(interval));
    return ok(res, SOURCE, { interval, range, results }, age, swr);
  } catch (err) {
    return failFrom(res, err, SOURCE);
  }
}
