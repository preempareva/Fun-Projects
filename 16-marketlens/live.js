/*
 * MarketLens data client. Decides once, at start-up, whether the page runs on LIVE data (the site's own
 * /api/ functions: Yahoo prices, NSE filings, Google News) or on SAMPLE data, and never mixes the two:
 *   - ?data=sample in the URL, or opening the page from a file, means SAMPLE.
 *   - LIVE needs the first price call (daily bars for the whole universe) to answer. If it fails, the
 *     page runs on SAMPLE with a banner that says why.
 * Later calls (intraday bars, news, filings) that fail show their own error on their own card; they never
 * fall back to made-up numbers while the page is LIVE.
 * Also holds the SAMPLE stand-ins the day-trading screens need in SAMPLE mode: 5-minute bars and a few
 * made-up announcements and deals, every one labelled SAMPLE.
 */
(function (root) {
  'use strict';
  const C = root.MarketCore, T = root.MarketTrade;
  const qs = new URLSearchParams(root.location ? root.location.search : '');
  const API = '/api/';
  const L = {
    mode: 'sample', reason: '', forced: false,
    bars: {}, quotes: {}, names: {}, fetchedAt: null, source: 'Yahoo Finance (unofficial, delayed)',
    holidays: [], results: {}, errors: {},
  };

  /** GET one of the site's /api/ functions. Resolves to the JSON body; rejects with a readable Error. */
  /** One retry for a 502/504 (Yahoo and NSE refuse now and then); a 400 is never retried. */
  async function api(name, params, timeoutMs = 15000) {
    try { return await api1(name, params, timeoutMs); }
    catch (e) { if (e.status === 502 || e.status === 504) { await new Promise(r => setTimeout(r, 800)); return api1(name, params, timeoutMs); } throw e; }
  }
  async function api1(name, params, timeoutMs) {
    const url = API + name + '/?' + new URLSearchParams(params).toString();
    let r;
    try { r = await fetch(url, { signal: AbortSignal.timeout(timeoutMs), headers: { Accept: 'application/json' } }); }
    catch (e) { throw new Error(e && e.name === 'TimeoutError' ? 'The data server did not answer in time.' : 'Could not reach the data server (' + (e.message || e) + ').'); }
    let body = null; try { body = await r.json(); } catch (e) { /* not JSON */ }
    if (!body) throw new Error('The data server sent no data (HTTP ' + r.status + ').');
    if (!body.ok) { const err = new Error(body.error || ('HTTP ' + r.status)); err.code = body.code; err.status = r.status; err.body = body; throw err; }
    return body;
  }
  L.api = api;

  const istHHMM = iso => { if (!iso) return ''; const t = T.ist(new Date(iso)); return t.hhmm + ' IST ' + C.niceDate(t.day).replace(/ \d{4}$/, ''); };
  L.istHHMM = istHHMM;
  /** "Yahoo · delayed ~15 min · 15:29 IST 24 Dec" for one symbol. */
  L.label = sym => { const q = L.quotes[sym]; if (!q) return 'Yahoo · no live price'; return 'Yahoo · delayed ~' + (q.delayMin || 15) + ' min · ' + istHHMM(q.marketTime); };

  function take(results) {
    let n = 0;
    Object.entries(results || {}).forEach(([k, x]) => {
      if (!x || !x.ok || !x.bars || !x.bars.length) { L.errors[k] = (x && x.error) || 'no bars'; return; }
      n++;
      const old = L.bars[k];
      if (old && old.length > x.bars.length) {           // a short refresh: merge on the date
        const m = new Map(old.map(b => [b.d, b])); x.bars.forEach(b => m.set(b.d, b));
        L.bars[k] = [...m.values()].sort((a, b) => a.d < b.d ? -1 : 1);
      } else L.bars[k] = x.bars.map(b => ({ d: b.d, o: b.o, h: b.h, l: b.l, c: b.c, v: b.v }));
      L.quotes[k] = { price: x.price, prevClose: x.prevClose, marketTime: x.marketTime, delayMin: x.delayMin, name: x.name, yahoo: x.yahoo, exchange: x.exchange };
      if (x.name) L.names[k] = x.name;
    });
    return n;
  }

  /**
   * Start-up: pick LIVE or SAMPLE. symbols: the NSE symbols to load (NIFTY50 is the index).
   * Resolves to L (L.mode is 'live' or 'sample', L.reason says why when SAMPLE).
   */
  L.boot = async function (symbols) {
    if (qs.get('data') === 'sample') { L.forced = true; L.reason = 'You opened MarketLens with ?data=sample.'; return L; }
    if (!root.location || root.location.protocol === 'file:') { L.reason = 'The page was opened from a file, so there is no data server. Run it with run.cmd or use the website for live prices.'; return L; }
    try {
      const body = await api('chart', { symbols: symbols.join(','), interval: '1d', range: '2y' }, 25000);
      const n = take(body.results);
      if (!n || !L.bars.NIFTY50) throw new Error('No live prices came back.');
      L.mode = 'live'; L.fetchedAt = body.fetchedAt;
      api('nse', { kind: 'holidays' }).then(b => { L.holidays = b.items || []; }).catch(() => { /* the built-in 2026 list is used */ });
    } catch (e) { L.mode = 'sample'; L.reason = 'Live prices could not be loaded: ' + e.message + ' Showing SAMPLE data instead.'; }
    return L;
  };
  /** Add symbols to the live set (daily bars). Resolves to the number that loaded. */
  L.load = async function (symbols) { const body = await api('chart', { symbols: symbols.join(','), interval: '1d', range: '2y' }, 25000); return take(body.results); };
  /** Refresh the last few daily bars (the current session's bar carries the latest delayed price). */
  L.refresh = async function (symbols) { const body = await api('chart', { symbols: symbols.join(','), interval: '1d', range: '5d' }); take(body.results); L.fetchedAt = body.fetchedAt; return body; };
  /** Intraday bars for one symbol (5m or 1m), with the label to show next to them. */
  L.intraday = async function (symbol, { interval = '5m', range = '5d' } = {}) {
    if (L.mode !== 'live') return { bars: sampleIntraday(symbol, range === '60d' ? 60 : 5), source: 'SAMPLE 5-minute bars (generated, not real)', sample: true };
    const body = await api('chart', { symbols: symbol, interval, range }, 25000);
    const x = body.results[symbol] || Object.values(body.results)[0];
    if (!x || !x.ok) throw new Error((x && x.error) || 'No intraday bars for ' + symbol);
    return { bars: x.bars, source: 'Yahoo ' + interval + ' bars · delayed ~' + (x.delayMin || 15) + ' min · ' + istHHMM(x.marketTime), quote: x, sample: false };
  };
  /** Intraday bars for many symbols at once (the scanner). */
  L.intradayMany = async function (symbols, { interval = '5m', range = '5d' } = {}) {
    if (L.mode !== 'live') return { results: Object.fromEntries(symbols.map(s => [s, { ok: true, bars: sampleIntraday(s, 5) }])), source: 'SAMPLE 5-minute bars (generated, not real)', sample: true };
    const out = {};
    for (let i = 0; i < symbols.length; i += 50) Object.assign(out, (await api('chart', { symbols: symbols.slice(i, i + 50).join(','), interval, range }, 30000)).results);
    return { results: out, source: 'Yahoo ' + interval + ' bars (unofficial, delayed)', sample: false };
  };
  L.dailyMany = async function (symbols, range = '6mo') {
    if (L.mode !== 'live') return { results: Object.fromEntries(symbols.map(s => [s, C.meta(s) ? { ok: true, bars: C.sampleBars(s, C.lastCompleteDay(C.today())).slice(-130) } : { ok: false, error: 'no SAMPLE data' }])), source: 'SAMPLE daily bars', sample: true };
    const out = {};
    for (let i = 0; i < symbols.length; i += 50) Object.assign(out, (await api('chart', { symbols: symbols.slice(i, i + 50).join(','), interval: '1d', range }, 30000)).results);
    return { results: out, source: 'Yahoo daily bars (unofficial, delayed)', sample: false };
  };

  /** NSE quarterly results (XBRL) in the shape core.fundamentalFacts reads, oldest quarter first. Cached per page. */
  L.fundamentals = async function (symbol) {
    if (L.results[symbol]) return L.results[symbol];
    const p = api('nse', { kind: 'results', symbol }, 30000).then(b => {
      const q = (b.quarters || []).slice().sort((x, y) => x.periodEnd < y.periodEnd ? -1 : 1);
      return { symbol, source: 'NSE XBRL · ' + ((q[0] && q[0].basis) || 'filed results'), unit: '₹ crore (EPS in ₹)', fetchedAt: b.fetchedAt,
        quarters: q.map(r => ({ period: r.label, periodEnd: r.periodEnd, revenue: r.revenue, netProfit: r.netProfit, opMarginPct: r.opProfit != null && r.revenue ? C.round(r.opProfit / r.revenue * 100, 1) : null, eps: r.eps, ebitda: r.ebitda, basis: r.basis })),
        debtToEquity: null, roePct: null, filings: b.filings || [], note: b.note || '' };
    });
    L.results[symbol] = p;
    p.catch(() => { delete L.results[symbol]; });
    return p;
  };

  /* ---------- SAMPLE stand-ins (only ever used in SAMPLE mode) ---------- */
  const IST_MS = 5.5 * 3600 * 1000;
  /** SAMPLE 5-minute bars for the last `days` trading days: a seeded walk inside each SAMPLE daily bar. */
  function sampleIntraday(symbol, days = 5) {
    const m = C.meta(symbol); if (!m) return [];
    const daily = C.sampleBars(symbol, C.lastCompleteDay(C.today())).filter(b => T.isTradingDay(b.d)).slice(-days);
    const out = [];
    daily.forEach(b => {
      const rnd = C.mulberry32(C.hashStr('5m:' + symbol + b.d));
      const n = 75, path = [b.o];
      let x = b.o; for (let i = 1; i < n; i++) { x = x + (b.c - x) / (n - i) + (rnd() - 0.5) * (b.h - b.l) * 0.18; path.push(Math.min(b.h, Math.max(b.l, x))); }
      path.push(b.c);
      const t0 = Date.UTC(+b.d.slice(0, 4), +b.d.slice(5, 7) - 1, +b.d.slice(8, 10), 9, 15) - IST_MS;
      for (let i = 0; i < n; i++) {
        const o = C.round(path[i], 2), c = C.round(path[i + 1], 2), w = Math.abs(c - o) + (b.h - b.l) * 0.04 * rnd();
        const mins = 9 * 60 + 15 + i * 5;
        out.push({ t: (t0 + i * 300000) / 1000, d: b.d, time: String(Math.floor(mins / 60)).padStart(2, '0') + ':' + String(mins % 60).padStart(2, '0'),
          o, h: C.round(Math.min(b.h, Math.max(o, c) + w * rnd()), 2), l: C.round(Math.max(b.l, Math.min(o, c) - w * rnd()), 2), c, v: i === 0 ? 0 : Math.round(b.v / n * (0.4 + rnd() * 1.4)) });
      }
    });
    return out;
  }
  L.sampleIntraday = sampleIntraday;
  /** A few SAMPLE announcements, deals and insider rows so the screens can be tried offline. Not real. */
  L.sampleFilings = function (symbols) {
    const day = C.lastCompleteDay(C.today()), subj = ['Outcome of Board Meeting', 'Financial Results', 'Record Date for dividend', 'Credit Rating', 'Resignation of Company Secretary', 'Analysts/Institutional Investor Meet'];
    const ann = [], deals = [], pit = [];
    symbols.forEach((s, i) => {
      const r = C.mulberry32(C.hashStr('fil:' + s));
      ann.push({ symbol: s, company: (C.meta(s) || {}).name || s, subject: subj[Math.floor(r() * subj.length)] + ' (SAMPLE)', detail: 'Made-up announcement to show how this screen works. Not a real filing.', time: C.addDays(day, -Math.floor(r() * 6)) + 'T0' + (4 + i % 5) + ':30:00.000Z', attachment: null });
      if (i % 3 === 0) deals.push({ date: day, symbol: s, company: (C.meta(s) || {}).name || s, client: 'SAMPLE FUND ' + (i + 1), side: r() > 0.5 ? 'BUY' : 'SELL', qty: Math.round(2e5 + r() * 8e5), price: C.round((C.meta(s) || {}).base || 100, 2), kind: i % 2 ? 'block' : 'bulk' });
      if (i % 4 === 1) pit.push({ symbol: s, company: (C.meta(s) || {}).name || s, person: 'SAMPLE PROMOTER ' + (i + 1), category: i % 8 === 1 ? 'Promoter' : 'Director', type: r() > 0.4 ? 'Buy' : 'Sell', qty: Math.round(1000 + r() * 50000), value: Math.round(1e6 + r() * 5e7), from: C.addDays(day, -10), to: C.addDays(day, -9), intimated: C.addDays(day, -8), mode: 'Market Sale' });
    });
    return { ann, deals, pit };
  };

  root.MarketLive = L;
})(typeof self !== 'undefined' ? self : this);
