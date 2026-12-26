/*
 * MarketLens core: the rules, with no DOM. Loaded by the page (window.MarketCore) and by the
 * unit tests (require). Nothing here places a real order or fetches a real price.
 *
 * Main ideas (from the product blueprint):
 *   - Every number carries where it came from and how old it is. Sample data says SAMPLE.
 *   - Signals are inspectable objects (rule, version, trigger time, data time, conditions,
 *     contrary evidence, invalidation, risk, limitations), never a bare BUY or SELL.
 *   - Strategies are written in a tiny rule language that is parsed, never executed as code.
 *   - Backtests decide on a bar's close and fill at the next bar's open, so they cannot peek.
 *   - Paper trading is SIMULATED, goes through risk checks, and a kill switch stops new orders.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MarketCore = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ---------- clock, dates, formatting ---------- */
  let clock = () => new Date();
  function setClock(fn) { clock = fn || (() => new Date()); }
  const now = () => clock().toISOString();
  const pad = n => String(n).padStart(2, '0');
  const localDay = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const today = () => localDay(clock());
  const dayMs = 864e5;
  const toUtc = iso => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
  const fromUtc = t => { const d = new Date(t); return d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate()); };
  const addDays = (iso, n) => fromUtc(toUtc(iso) + n * dayMs);
  const daysBetween = (a, b) => Math.round((toUtc(b) - toUtc(a)) / dayMs);
  const isWeekday = iso => { const w = new Date(toUtc(iso)).getUTCDay(); return w !== 0 && w !== 6; };
  /** Last weekday strictly before the given day: daily bars are complete only after the close. */
  function lastCompleteDay(iso) { let d = addDays(iso, -1); while (!isWeekday(d)) d = addDays(d, -1); return d; }
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const niceDate = iso => iso ? (+iso.slice(8, 10)) + ' ' + MONTHS[+iso.slice(5, 7) - 1] + ' ' + iso.slice(0, 4) : '';
  /** Sign of a value after rounding to dp decimals: -0.004 at 2 dp is 0, so it never shows as "-0.00". */
  const signOf = (v, dp = 2) => v == null || !isFinite(v) ? 0 : Math.abs(v) < 0.5 * 10 ** -dp ? 0 : v > 0 ? 1 : -1;
  const num = (v, dp = 2) => v == null || !isFinite(v) ? '-' : (signOf(+v, dp) === 0 ? 0 : Number(v)).toLocaleString('en-IN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
  /** Rupees. plus=true adds "+" to gains. Never prints "-₹0". */
  const money = (v, dp = 2, plus = false) => { if (v == null || !isFinite(v)) return '-'; const sg = signOf(v, dp); return (sg < 0 ? '-₹' : sg > 0 && plus ? '+₹' : '₹') + num(Math.abs(v), dp); };
  const pct = (v, dp = 1, sign = true) => v == null || !isFinite(v) ? '-' : (sign && signOf(v * 100, dp) > 0 ? '+' : '') + num(v * 100, dp) + '%';
  const round = (v, dp = 2) => Math.round(v * 10 ** dp) / 10 ** dp;

  /* ---------- plain-English glossary (tooltips and the Ask box use it) ---------- */
  const GLOSSARY = {
    'beta': 'Beta: how much a stock moved, on average, when the index moved 1% in a day. 1 means like the index; above 1, bigger swings; below 1, smaller.',
    'volatility': 'Volatility: how widely the price swings, as the standard deviation of daily returns scaled to a year. Higher means bumpier.',
    'drawdown': 'Drawdown: how far the value fell from its previous high, in %. A 20% drawdown means it dropped to 80% of its best value.',
    'max drawdown': 'Max drawdown: the worst fall from a high to a later low over the whole period.',
    'sharpe': 'Sharpe ratio: return per unit of ups and downs (daily returns, yearly scale, no risk-free rate). Above 1 is good, below 0 lost money.',
    'cagr': 'CAGR: the steady yearly growth rate that turns the starting value into the ending value.',
    'win rate': 'Win rate: the share of closed trades that made money after costs.',
    'profit factor': 'Profit factor: money made on winning trades divided by money lost on losing trades. Above 1 means winners outweighed losers.',
    'exposure': 'Exposure: the share of days the strategy held a position. The rest of the time the money sat in cash.',
    'stop loss': 'Stop loss: the price where you accept you were wrong and exit, decided before you enter.',
    'position size': 'Position size: how many shares to buy so that hitting your stop loses only the amount you chose to risk.',
    'risk per trade': 'Risk per trade: the most you are willing to lose on one trade, as a % of your capital. 1% is a common starting point.',
    'reward to risk': 'Reward to risk: distance to target divided by distance to stop. 2 means you aim to make twice what you risk.',
    'rsi': 'RSI (14): a 0 to 100 gauge of recent up days against down days. Below 30 is often called oversold, above 70 overbought.',
    'golden cross': 'Golden cross: the 50-day average rises above the 200-day average. A death cross is the opposite. Both describe what prices already did.',
    'trend': 'Trend, as used here: Uptrend when the close is above both its 50-day and 200-day averages, Downtrend when below both, Sideways when between them. It describes the past only.',
    'moving average': 'Moving average: the average closing price of the last N days. sma(50) is the 50-day simple average.',
    'pe': 'P/E: price divided by the last four quarters of earnings per share. Higher means the market pays more for each rupee of profit.',
    'roe': 'ROE: yearly profit as a % of shareholders\' money.',
    'debt to equity': 'Debt to equity: borrowings divided by shareholders\' money. Above 1 means more debt than equity.',
    'slippage': 'Slippage: the difference between the price you expected and the price you would really get.',
    'stt': 'STT: Securities Transaction Tax, charged by the government on share trades in India.',
    'out of sample': 'Out-of-sample: a stretch of data the rules were not tuned on. A strategy that only works on the tuned stretch is probably overfitted.',
    'paper trading': 'Paper trading: practice orders with pretend money. Nothing is sent to a broker.',
    'kill switch': 'Kill switch: one button that blocks every new order until you turn it off.',
    'benchmark': 'Benchmark: what you would have got by simply holding the index (or the stock) over the same days.',
    'xirr': 'XIRR: the yearly return that fits your actual dated buys and sales (money paid in, money taken out, and what you hold today). Unlike "since first buy" it counts when each rupee went in.',
    'atr': 'ATR (average true range): the average size of a day’s range over the last 14 days, gaps included. Traders size stops from it.',
    'vwap': 'VWAP: the average price of the day weighted by volume, restarting each session. Price above VWAP means most of today’s volume traded lower.',
    'supertrend': 'SuperTrend (10, 3): a line three ATRs from the middle of each bar that flips sides when a close crosses it. Below the price: up-trend; above: down-trend.',
    'pivot': 'Pivot points: levels from the previous session (pivot = (high + low + close) / 3, with R1-R3 above and S1-S3 below). CPR is the band between (high + low) / 2 and its mirror around the pivot.',
    'breadth': 'Market breadth: how many stocks rose against how many fell. A rising index with most stocks falling is a narrow rally.',
  };

  /* ---------- sample universe (made-up prices, real well-known names) ---------- */
  const UNIVERSE = [
    { symbol: 'RELIANCE', name: 'Reliance Industries', sector: 'Energy', base: 1280, drift: 0.06, vol: 0.22 },
    { symbol: 'TCS', name: 'Tata Consultancy Services', sector: 'IT', base: 3900, drift: 0.04, vol: 0.20 },
    { symbol: 'HDFCBANK', name: 'HDFC Bank', sector: 'Banks', base: 1650, drift: 0.08, vol: 0.18 },
    { symbol: 'INFY', name: 'Infosys', sector: 'IT', base: 1550, drift: 0.05, vol: 0.24 },
    { symbol: 'ICICIBANK', name: 'ICICI Bank', sector: 'Banks', base: 1000, drift: 0.12, vol: 0.20 },
    { symbol: 'HINDUNILVR', name: 'Hindustan Unilever', sector: 'FMCG', base: 2500, drift: 0.02, vol: 0.17 },
    { symbol: 'ITC', name: 'ITC', sector: 'FMCG', base: 430, drift: 0.07, vol: 0.18 },
    { symbol: 'SBIN', name: 'State Bank of India', sector: 'Banks', base: 620, drift: 0.13, vol: 0.27 },
    { symbol: 'BHARTIARTL', name: 'Bharti Airtel', sector: 'Telecom', base: 1050, drift: 0.18, vol: 0.22 },
    { symbol: 'LT', name: 'Larsen & Toubro', sector: 'Construction', base: 3300, drift: 0.10, vol: 0.23 },
    { symbol: 'KOTAKBANK', name: 'Kotak Mahindra Bank', sector: 'Banks', base: 1800, drift: 0.03, vol: 0.21 },
    { symbol: 'AXISBANK', name: 'Axis Bank', sector: 'Banks', base: 1050, drift: 0.06, vol: 0.24 },
    { symbol: 'MARUTI', name: 'Maruti Suzuki', sector: 'Auto', base: 10200, drift: 0.09, vol: 0.22 },
    { symbol: 'SUNPHARMA', name: 'Sun Pharmaceutical', sector: 'Pharma', base: 1250, drift: 0.14, vol: 0.20 },
    { symbol: 'TITAN', name: 'Titan Company', sector: 'Consumer', base: 3400, drift: 0.05, vol: 0.25 },
  ];
  const INDEX = { symbol: 'NIFTY50', name: 'Nifty 50 (sample index)', sector: 'Index', base: 21500, drift: 0.09, vol: 0.14 };
  const SAMPLE_START = '2024-01-01';
  const EXTRA = new Map();
  const meta = sym => UNIVERSE.find(u => u.symbol === sym) || (sym === INDEX.symbol ? INDEX : null) || EXTRA.get(sym) || null;
  /**
   * SAMPLE mode only: lets any NSE symbol the user picks get generated SAMPLE prices (labelled SAMPLE like the rest),
   * so every screen works on it offline. Base price and volatility come from a hash of the symbol. Never used on live data.
   */
  function registerSample(symbol, name, sector) {
    if (meta(symbol)) return meta(symbol);
    const h = hashStr('extra:' + symbol);
    const m = { symbol, name: name || symbol, sector: sector || 'Unknown', base: 60 + h % 2900, drift: 0.03 + (h % 9) / 100, vol: 0.2 + (h % 13) / 100, extra: true };
    EXTRA.set(symbol, m); return m;
  }

  /* ---------- deterministic random numbers ---------- */
  function hashStr(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

  /** How strongly a SAMPLE stock follows the SAMPLE Nifty 50 (correlation 0.45 to 0.75, fixed per symbol), so betas look like real large caps. */
  function marketLink(symbol) { return symbol === INDEX.symbol ? 0 : 0.45 + (hashStr('beta:' + symbol) % 1000) / 1000 * 0.30; }
  const shockCache = {};
  /** The SAMPLE index's daily random shocks, one per weekday (the same draws sampleBars uses for it). */
  function marketShocks(endDay) { if (!shockCache[endDay]) sampleBars(INDEX.symbol, endDay); return shockCache[endDay]; }

  /**
   * SAMPLE daily bars: a random walk with a few regime changes, the same every time for a symbol (and the same as the
   * real app's generator). Each stock's daily shock mixes its own draw with the index's shock that day, so stocks move
   * with the market. Weekdays only; exchange holidays are not modelled. Not real prices.
   */
  function sampleBars(symbol, endDay) {
    const m = meta(symbol); if (!m) throw new Error('No sample data for ' + symbol);
    const isIndex = symbol === INDEX.symbol;
    const shocks = isIndex ? [] : marketShocks(endDay);
    const rho = marketLink(symbol), rest = Math.sqrt(1 - rho * rho);
    const rnd = mulberry32(hashStr('ml:' + symbol));
    const out = []; let close = m.base, regime = 0, regimeLeft = 0, n = 0;
    for (let d = SAMPLE_START; d <= endDay; d = addDays(d, 1)) {
      if (!isWeekday(d)) continue;
      if (regimeLeft <= 0) { regime = (rnd() - 0.45) * 0.9; regimeLeft = 40 + Math.floor(rnd() * 80); }
      regimeLeft--;
      const dailyVol = m.vol / Math.sqrt(252), mu = (m.drift + regime * m.vol) / 252;
      let z = gauss(rnd);
      if (isIndex) shocks.push(z); else z = rho * shocks[n] + rest * z;
      n++;
      const r = mu + dailyVol * z;
      const open = close * (1 + dailyVol * 0.35 * gauss(rnd));
      const c = Math.max(1, close * Math.exp(r));
      const hi = Math.max(open, c) * (1 + Math.abs(gauss(rnd)) * dailyVol * 0.5);
      const lo = Math.min(open, c) * (1 - Math.abs(gauss(rnd)) * dailyVol * 0.5);
      const vol = Math.round((2e6 + rnd() * 3e6) * (1 + Math.abs(r) * 40) * (m.symbol === 'NIFTY50' ? 0 : 1));
      out.push({ d, o: round(open), h: round(hi), l: round(lo), c: round(c), v: vol });
      close = c;
    }
    if (isIndex) shockCache[endDay] = shocks;
    return out;
  }

  /* SAMPLE quarterly results, ₹ crore. Indian financial year: Q1 = Apr-Jun. */
  function quarterLabels(endDay, n) {
    // the latest reported quarter is the one that ended at least 45 days ago
    const d = new Date(toUtc(addDays(endDay, -45)));
    let y = d.getUTCFullYear(), q = Math.floor(d.getUTCMonth() / 3); // calendar quarter 0..3
    q -= 1; if (q < 0) { q = 3; y -= 1; } // the quarter before the one we are in
    const out = [];
    for (let i = 0; i < n; i++) {
      const fyQ = ((q + 3) % 4) + 1; // Apr-Jun (cal q=1) is FY Q1
      const fy = q >= 1 ? y + 1 : y;
      const endMonth = q * 3 + 3;
      out.unshift({ label: 'Q' + fyQ + ' FY' + String(fy).slice(2), periodEnd: fromUtc(Date.UTC(y, endMonth, 0)) });
      q -= 1; if (q < 0) { q = 3; y -= 1; }
    }
    return out;
  }
  function sampleFundamentals(symbol, endDay) {
    const m = meta(symbol); if (!m || m.sector === 'Index') return null;
    const rnd = mulberry32(hashStr('fund:' + symbol));
    const qs = quarterLabels(endDay, 8);
    let rev = 2000 + rnd() * 60000; const growth = 0.02 + rnd() * 0.04 - (symbol === 'HINDUNILVR' ? 0.03 : 0);
    const margin = m.sector === 'Banks' ? 0.30 + rnd() * 0.1 : 0.12 + rnd() * 0.18;
    const shares = (rev * 4 * margin / (40 + rnd() * 60)); // crore shares, chosen so EPS lands in a believable range
    const de = m.sector === 'Banks' ? 0 : round(rnd() * 1.4, 2);
    const rows = qs.map(q => {
      rev = rev * (1 + growth + (rnd() - 0.5) * 0.05);
      const opm = margin + (rnd() - 0.5) * 0.04;
      const profit = rev * opm * 0.72;
      return { period: q.label, periodEnd: q.periodEnd, revenue: round(rev, 0), netProfit: round(profit, 0), opMarginPct: round(opm * 100, 1), eps: round(profit / shares, 2) };
    });
    return { symbol, source: 'SAMPLE', unit: '₹ crore (EPS in ₹)', quarters: rows, debtToEquity: de, roePct: round(10 + rnd() * 18, 1) };
  }
  /** Latest-quarter facts, each with its period, for the research page, screener and theses. */
  function fundamentalFacts(f, price) {
    if (!f || !f.quarters.length) return null;
    const q = f.quarters, last = q[q.length - 1], yearAgo = q.length >= 5 ? q[q.length - 5] : null;
    const ttmEps = q.length >= 4 ? q.slice(-4).reduce((a, r) => a + r.eps, 0) : null;
    return {
      period: last.period, periodEnd: last.periodEnd, source: f.source, unit: f.unit,
      revenue: last.revenue, netProfit: last.netProfit, opMarginPct: last.opMarginPct,
      revenueGrowthYoY: yearAgo ? last.revenue / yearAgo.revenue - 1 : null,
      profitGrowthYoY: yearAgo ? last.netProfit / yearAgo.netProfit - 1 : null,
      ttmEps, pe: ttmEps && ttmEps > 0 && price ? price / ttmEps : null,
      debtToEquity: f.debtToEquity, roePct: f.roePct,
    };
  }

  /* ---------- indicators (each value uses only that bar and earlier ones) ---------- */
  function sma(vals, n) { const out = new Array(vals.length).fill(NaN); let s = 0; for (let i = 0; i < vals.length; i++) { s += vals[i]; if (i >= n) s -= vals[i - n]; if (i >= n - 1) out[i] = s / n; } return out; }
  function ema(vals, n) { const out = new Array(vals.length).fill(NaN); const k = 2 / (n + 1); let e = NaN; for (let i = 0; i < vals.length; i++) { if (i === n - 1) { e = vals.slice(0, n).reduce((a, b) => a + b, 0) / n; } else if (i >= n) e = vals[i] * k + e * (1 - k); if (i >= n - 1) out[i] = e; } return out; }
  function rsi(vals, n = 14) {
    const out = new Array(vals.length).fill(NaN); let g = 0, l = 0;
    for (let i = 1; i < vals.length; i++) {
      const ch = vals[i] - vals[i - 1], up = Math.max(ch, 0), dn = Math.max(-ch, 0);
      if (i <= n) { g += up; l += dn; if (i === n) { g /= n; l /= n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); } }
      else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; out[i] = l === 0 ? 100 : 100 - 100 / (1 + g / l); }
    }
    return out;
  }
  // highest high / lowest low of the n bars BEFORE this one, so "close > highest(20)" is a real breakout
  function highestPrev(vals, n) { const out = new Array(vals.length).fill(NaN); for (let i = n; i < vals.length; i++) { let m = -Infinity; for (let j = i - n; j < i; j++) m = Math.max(m, vals[j]); out[i] = m; } return out; }
  function lowestPrev(vals, n) { const out = new Array(vals.length).fill(NaN); for (let i = n; i < vals.length; i++) { let m = Infinity; for (let j = i - n; j < i; j++) m = Math.min(m, vals[j]); out[i] = m; } return out; }
  function changePct(vals, n) { return vals.map((v, i) => i >= n ? v / vals[i - n] - 1 : NaN); }
  function atr(bars, n = 14) {
    const tr = bars.map((b, i) => i === 0 ? b.h - b.l : Math.max(b.h - b.l, Math.abs(b.h - bars[i - 1].c), Math.abs(b.l - bars[i - 1].c)));
    const out = new Array(bars.length).fill(NaN); let a = NaN;
    for (let i = 0; i < bars.length; i++) { if (i === n - 1) a = tr.slice(0, n).reduce((x, y) => x + y, 0) / n; else if (i >= n) a = (a * (n - 1) + tr[i]) / n; if (i >= n - 1) out[i] = a; }
    return out;
  }

  /* ---------- CSV ---------- */
  function parseCsv(text) {
    const rows = []; let row = [], cell = '', q = false;
    const t = String(text || '').replace(/^\uFEFF/, '');
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
      else if (ch === '"') q = true;
      else if (ch === ',') { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') { if (ch === '\r' && t[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
      else cell += ch;
    }
    if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
    return rows.map(r => r.map(c => c.trim())).filter(r => r.some(c => c !== ''));
  }
  const header = h => h.toLowerCase().replace(/[^a-z]/g, '');
  /** Accepts 2026-12-01, 01-12-2026, 01/12/2026 (day first, as written in India) and 1-Dec-2026. */
  function parseDay(s) {
    const t = String(s || '').trim(); let m;
    if ((m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) return check(+m[1], +m[2], +m[3]);
    if ((m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/))) return check(+m[3], +m[2], +m[1]);
    if ((m = t.match(/^(\d{1,2})[ -]([A-Za-z]{3})[a-z]*[ -](\d{4})$/))) { const mo = MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase()); return mo < 0 ? null : check(+m[3], mo + 1, +m[1]); }
    return null;
    function check(y, mo, d) { const dt = new Date(Date.UTC(y, mo - 1, d)); return dt.getUTCMonth() === mo - 1 && dt.getUTCDate() === d ? fromUtc(dt.getTime()) : null; }
  }
  const toNum = s => { const v = Number(String(s == null ? '' : s).replace(/[₹,\s]/g, '')); return String(s).trim() === '' ? NaN : v; };

  /** Daily bars: date, open, high, low, close[, volume]. Bad rows are reported, never guessed. */
  function parseBarsCsv(text) {
    const rows = parseCsv(text); const errors = [];
    if (!rows.length) return { bars: [], errors: ['The file is empty.'] };
    const h = rows[0].map(header);
    const col = names => h.findIndex(x => names.includes(x));
    const ix = { d: col(['date', 'day', 'timestamp']), o: col(['open']), hi: col(['high']), l: col(['low']), c: col(['close', 'closeprice', 'adjclose', 'last']), v: col(['volume', 'vol', 'qty']) };
    const missing = ['d', 'o', 'hi', 'l', 'c'].filter(k => ix[k] < 0);
    if (missing.length) return { bars: [], errors: ['Columns needed: date, open, high, low, close (volume optional). Found: ' + rows[0].join(', ')] };
    const seen = new Map();
    rows.slice(1).forEach((r, i) => {
      const line = i + 2, d = parseDay(r[ix.d]);
      const o = toNum(r[ix.o]), hi = toNum(r[ix.hi]), l = toNum(r[ix.l]), c = toNum(r[ix.c]), v = ix.v >= 0 ? toNum(r[ix.v]) : 0;
      if (!d) { errors.push('Line ' + line + ': date "' + r[ix.d] + '" not understood'); return; }
      if (![o, hi, l, c].every(x => isFinite(x) && x > 0)) { errors.push('Line ' + line + ': prices must be positive numbers'); return; }
      if (hi < Math.max(o, c, l) || l > Math.min(o, c, hi)) { errors.push('Line ' + line + ': high/low do not contain open and close'); return; }
      if (seen.has(d)) errors.push('Line ' + line + ': ' + d + ' appears twice; the later row is used');
      seen.set(d, { d, o, h: hi, l, c, v: isFinite(v) ? v : 0 });
    });
    return { bars: [...seen.values()].sort((a, b) => a.d < b.d ? -1 : 1), errors };
  }

  /**
   * Transactions: date, symbol, side (buy/sell), qty, price[, fees]. Also reads a Zerodha tradebook
   * (trade_date, tradingsymbol, trade_type, quantity, price, trade_id; extra columns ignored).
   * opts.existing: transactions already held; rows matching one (same trade_id, or same date, symbol,
   * side, qty and price) are skipped and counted in `duplicates`. Future-dated rows are rejected.
   */
  function parseTransactionsCsv(text, opts = {}) {
    const rows = parseCsv(text); const errors = [], out = [];
    if (!rows.length) return { rows: [], errors: ['The file is empty.'], duplicates: 0 };
    const h = rows[0].map(header);
    const col = names => h.findIndex(x => names.includes(x));
    const ix = { d: col(['date', 'tradedate']), s: col(['symbol', 'tradingsymbol', 'stock', 'ticker', 'scrip']), side: col(['side', 'tradetype', 'type', 'action', 'buysell']), q: col(['qty', 'quantity', 'shares']), p: col(['price', 'rate', 'avgprice']), f: col(['fees', 'charges', 'brokerage']), id: col(['tradeid']) };
    const missing = ['d', 's', 'side', 'q', 'p'].filter(k => ix[k] < 0);
    if (missing.length) return { rows: [], errors: ['Columns needed: date, symbol, side, qty, price (fees optional). Found: ' + rows[0].join(', ')] };
    const SIDES = { b: 'buy', buy: 'buy', bought: 'buy', s: 'sell', sell: 'sell', sold: 'sell' };
    const todayD = opts.today || today();
    const fkey = t => [t.date, String(t.symbol).toUpperCase(), t.side, +t.qty, +t.price].join('|');
    const ex = opts.existing || [];
    const haveId = new Set(ex.filter(t => t.tradeId).map(t => String(t.tradeId)));
    const haveAll = new Set(ex.map(fkey)), haveNoId = new Set(ex.filter(t => !t.tradeId).map(fkey));
    let duplicates = 0;
    rows.slice(1).forEach((r, i) => {
      const line = i + 2, d = parseDay(r[ix.d]), side = SIDES[String(r[ix.side] || '').trim().toLowerCase()] || null;
      const tradeId = ix.id >= 0 ? String(r[ix.id] || '').trim() : '';
      const qty = toNum(r[ix.q]), price = toNum(r[ix.p]), fees = ix.f >= 0 && r[ix.f] !== '' ? toNum(r[ix.f]) : 0;
      const symbol = String(r[ix.s] || '').toUpperCase().replace(/\.(NS|BO)$/, '').trim();
      if (!d) return errors.push('Line ' + line + ': date not understood');
      if (!symbol) return errors.push('Line ' + line + ': symbol missing');
      if (!side) return errors.push('Line ' + line + ': side must be buy or sell');
      if (!(qty > 0) || !Number.isInteger(qty)) return errors.push('Line ' + line + ': quantity must be a whole number above 0');
      if (!(price > 0)) return errors.push('Line ' + line + ': price must be above 0');
      if (!(fees >= 0)) return errors.push('Line ' + line + ': fees cannot be negative');
      if (d > todayD) return errors.push('Line ' + line + ': date ' + d + ' is in the future');
      const t = { date: d, symbol, side, qty, price, fees };
      if (tradeId) t.tradeId = tradeId;
      const k = fkey(t);
      if (tradeId ? haveId.has(tradeId) || haveNoId.has(k) : haveAll.has(k)) { duplicates++; return; }
      if (tradeId) haveId.add(tradeId);
      out.push(t);
    });
    return { rows: out, errors, duplicates };
  }
  function toCsv(rows) { if (!rows.length) return ''; const h = Object.keys(rows[0]); const q = v => { const t = v == null ? '' : String(v); return /[",\n]/.test(t) ? '"' + t.replace(/"/g, '""') + '"' : t; }; return [h.join(',')].concat(rows.map(r => h.map(k => q(r[k])).join(','))).join('\n'); }

  /* ---------- costs (approximate, delivery equity in India) ---------- */
  const DEFAULT_COSTS = {
    brokeragePct: 0.03, brokerageMax: 20, // % of value, capped per order (a typical discount broker)
    sttPct: 0.1,                          // delivery: both buy and sell
    exchangePct: 0.00297,                 // exchange transaction charge
    sebiPerCrore: 10,
    stampBuyPct: 0.015,                   // buy side only
    gstPct: 18,                           // on brokerage + exchange + SEBI fees
    slippageBps: 5,                       // 0.05% worse than the reference price
  };
  function tradeCosts(side, value, cfg = DEFAULT_COSTS) {
    const brokerage = Math.min(value * cfg.brokeragePct / 100, cfg.brokerageMax);
    const stt = value * cfg.sttPct / 100;
    const exchange = value * cfg.exchangePct / 100;
    const sebi = value * cfg.sebiPerCrore / 1e7;
    const stamp = side === 'buy' ? value * cfg.stampBuyPct / 100 : 0;
    const gst = (brokerage + exchange + sebi) * cfg.gstPct / 100;
    const total = brokerage + stt + exchange + sebi + stamp + gst;
    return { brokerage, stt, exchange, sebi, stamp, gst, total: round(total, 2) };
  }
  const slipped = (price, side, cfg = DEFAULT_COSTS) => price * (1 + (side === 'buy' ? 1 : -1) * cfg.slippageBps / 1e4);

  /* ---------- position sizing ---------- */
  /** Long only: shares so that a stop-out loses about riskPct of capital, capped by maxPositionPct. */
  function positionSize({ capital, riskPct, entry, stop, target, maxPositionPct = 100, costs = DEFAULT_COSTS }) {
    if (!(capital > 0)) throw new Error('Capital must be above 0');
    if (!(entry > 0)) throw new Error('Entry price must be above 0');
    if (!(stop > 0) || stop >= entry) throw new Error('For a buy, the stop loss must be below the entry price');
    if (!(riskPct > 0) || riskPct > 10) throw new Error('Risk per trade must be between 0 and 10% of capital');
    const riskBudget = capital * riskPct / 100, perShare = entry - stop;
    const byRisk = Math.floor(riskBudget / perShare);
    const byCap = Math.floor(capital * maxPositionPct / 100 / entry);
    const qty = Math.max(0, Math.min(byRisk, byCap));
    const value = qty * entry;
    const costIn = qty ? tradeCosts('buy', value, costs).total : 0, costOut = qty ? tradeCosts('sell', qty * stop, costs).total : 0;
    const out = {
      qty, value, cappedBy: byCap < byRisk ? 'position cap' : 'risk', riskBudget,
      lossAtStop: qty * perShare + costIn + costOut, lossAtStopPct: capital ? (qty * perShare + costIn + costOut) / capital : 0,
      // a gap down can open below the stop: show what twice the stop distance would cost
      lossIfGap: qty * perShare * 2 + costIn + costOut, positionPct: value / capital,
      stopPct: perShare / entry,
    };
    if (target != null && target !== '') {
      if (!(target > entry)) throw new Error('For a buy, the target must be above the entry price');
      out.rewardToRisk = (target - entry) / perShare;
      out.gainAtTarget = qty * (target - entry) - costIn - (qty ? tradeCosts('sell', qty * target, costs).total : 0);
    }
    return out;
  }

  /* ---------- portfolio (average cost) ---------- */
  function sortTx(txns) { return txns.map((t, i) => [t, i]).sort((a, b) => a[0].date < b[0].date ? -1 : a[0].date > b[0].date ? 1 : a[1] - b[1]).map(x => x[0]); }
  /** Positions after applying transactions in date order. Selling more than you hold is refused. */
  function positionsFrom(txns) {
    const pos = new Map(); let realized = 0, cashFlow = 0, fees = 0;
    for (const t of sortTx(txns)) {
      const p = pos.get(t.symbol) || { symbol: t.symbol, qty: 0, cost: 0, realized: 0 };
      const f = +t.fees || 0; fees += f;
      if (t.side === 'buy') { p.qty += t.qty; p.cost += t.qty * t.price + f; cashFlow -= t.qty * t.price + f; }
      else {
        if (t.qty > p.qty + 1e-9) throw new Error('Cannot sell ' + t.qty + ' ' + t.symbol + ' on ' + t.date + ': only ' + p.qty + ' held');
        const avg = p.cost / p.qty, gain = t.qty * t.price - f - avg * t.qty;
        p.realized += gain; realized += gain; p.cost -= avg * t.qty; p.qty -= t.qty; cashFlow += t.qty * t.price - f;
        if (p.qty === 0) p.cost = 0;
      }
      pos.set(t.symbol, p);
    }
    return { positions: [...pos.values()], realized, cashFlow, fees };
  }
  /**
   * Holdings valued at the latest close. startCash is the money the account started with;
   * deposits and withdrawals are not modelled, so all buys come out of it.
   * startCash 0 (or unset) means "cash not tracked": account value = holdings only, never a made-up cash pile.
   */
  function portfolioSummary(txns, startCash, priceOf, sectorOf, limits = { stockPct: 25, sectorPct: 40 }) {
    const { positions, realized, cashFlow, fees } = positionsFrom(txns);
    const cashTracked = +startCash > 0;
    const cash = cashTracked ? +startCash + cashFlow : 0;
    const holdings = positions.filter(p => p.qty > 0).map(p => {
      const px = priceOf(p.symbol); const value = px == null ? null : px * p.qty;
      return { symbol: p.symbol, qty: p.qty, avgCost: p.cost / p.qty, cost: p.cost, price: px, value, unrealized: value == null ? null : value - p.cost, unrealizedPct: value == null ? null : value / p.cost - 1, realized: p.realized, sector: sectorOf(p.symbol) || 'Unknown' };
    });
    const invested = holdings.reduce((a, h) => a + (h.value || 0), 0);
    const total = invested + cash;
    holdings.forEach(h => { h.weight = total > 0 && h.value != null ? h.value / total : null; });
    const sectors = {};
    holdings.forEach(h => { sectors[h.sector] = (sectors[h.sector] || 0) + (h.value || 0); });
    const sectorRows = Object.entries(sectors).map(([sector, value]) => ({ sector, value, weight: total ? value / total : 0 })).sort((a, b) => b.value - a.value);
    const warnings = [];
    holdings.forEach(h => { if (h.weight > limits.stockPct / 100) warnings.push({ code: 'STOCK_CONCENTRATION', text: h.symbol + ' is ' + pct(h.weight, 0, false) + ' of the account (your limit ' + limits.stockPct + '%)' }); if (h.price == null) warnings.push({ code: 'NO_PRICE', text: 'No price for ' + h.symbol + ': import its daily prices (CSV) to value it' }); });
    sectorRows.forEach(s => { if (s.weight > limits.sectorPct / 100) warnings.push({ code: 'SECTOR_CONCENTRATION', text: s.sector + ' is ' + pct(s.weight, 0, false) + ' of the account (your limit ' + limits.sectorPct + '%)' }); });
    if (cash < -0.005) warnings.push({ code: 'NEGATIVE_CASH', text: 'Cash is below zero (' + money(cash) + '): raise the starting cash in Settings so it covers your buys' });
    const unrealized = holdings.reduce((a, h) => a + (h.unrealized || 0), 0);
    return { holdings: holdings.sort((a, b) => (b.value || 0) - (a.value || 0)), cash, invested, total, realized, unrealized, fees, sectors: sectorRows, warnings, startCash, cashTracked };
  }
  /** Account value each trading day (cash + holdings at that day's close), for drawdown and benchmark. */
  function accountSeries(txns, startCash, barsOf, days) {
    const tracked = +startCash > 0;
    const sorted = sortTx(txns); let k = 0; const qty = {}; let cash = tracked ? +startCash : 0;
    const lastPx = {}; const idx = {};
    return days.map(d => {
      while (k < sorted.length && sorted[k].date <= d) { const t = sorted[k++]; const sgn = t.side === 'buy' ? 1 : -1; qty[t.symbol] = (qty[t.symbol] || 0) + sgn * t.qty; if (tracked) cash -= sgn * t.qty * t.price + (+t.fees || 0); }
      let v = cash;
      for (const s of Object.keys(qty)) {
        if (!qty[s]) continue;
        const bars = barsOf(s) || []; let i = idx[s] || 0;
        while (i < bars.length && bars[i].d <= d) { lastPx[s] = bars[i].c; i++; }
        idx[s] = i; v += qty[s] * (lastPx[s] || 0);
      }
      return { d, v };
    });
  }
  function drawdownSeries(vals) { let peak = -Infinity; return vals.map(v => { peak = Math.max(peak, v); return peak > 0 ? v / peak - 1 : 0; }); }
  function maxDrawdown(vals) { let peak = -Infinity, worst = 0, pi = 0, pk = 0, ti = 0; vals.forEach((v, i) => { if (v > peak) { peak = v; pk = i; } const dd = v / peak - 1; if (dd < worst) { worst = dd; pi = pk; ti = i; } }); return { maxDd: worst, peakIndex: pi, troughIndex: ti }; }

  /* ---------- the rule language ---------- */
  // Grammar (one condition): operand OP operand
  //   operand = number | close | open | high | low | volume | NAME(n)
  //   NAME = sma | ema | rsi | highest | lowest | change | avgvolume
  //   OP = > | < | >= | <= | crosses above | crosses below
  // It is parsed into data and evaluated by the functions above. Nothing is ever run as code.
  const FUNCS = { sma: 'Simple moving average of closes', ema: 'Exponential moving average of closes', rsi: 'Relative strength index', highest: 'Highest high of the previous n days', lowest: 'Lowest low of the previous n days', change: 'Change in % over n days', avgvolume: 'Average volume of n days' };
  const FIELDS = ['close', 'open', 'high', 'low', 'volume'];
  const OPS = ['crosses above', 'crosses below', '>=', '<=', '>', '<'];
  function parseOperand(s) {
    const t = s.trim().toLowerCase(); let m;
    if (/^-?\d+(\.\d+)?$/.test(t)) return { kind: 'num', value: +t };
    if (FIELDS.includes(t)) return { kind: 'field', name: t };
    if ((m = t.match(/^([a-z]+)\s*\(\s*(\d+)\s*\)$/))) {
      if (!FUNCS[m[1]]) throw new Error('Unknown indicator "' + m[1] + '". Use one of: ' + Object.keys(FUNCS).join(', '));
      const n = +m[2]; if (n < 1 || n > 400) throw new Error(m[1] + '(' + n + '): the period must be 1 to 400 days');
      return { kind: 'fn', name: m[1], n };
    }
    throw new Error('Not understood: "' + s.trim() + '". Examples: close, sma(50), rsi(14), 30');
  }
  function parseCondition(text) {
    const t = String(text || '').trim().replace(/\s+/g, ' ');
    if (!t) throw new Error('Empty rule');
    if (t.length > 120) throw new Error('Rule too long');
    const low = t.toLowerCase();
    for (const op of OPS) {
      const i = low.indexOf(op);
      if (i > 0) {
        const left = parseOperand(t.slice(0, i)), right = parseOperand(t.slice(i + op.length));
        if (left.kind === 'num' && right.kind === 'num') throw new Error('Compare a price or indicator, not two numbers');
        return { left, op, right, text: opText(left) + ' ' + op + ' ' + opText(right) };
      }
    }
    throw new Error('Missing a comparison in "' + t + '". Use >, <, >=, <=, crosses above or crosses below');
  }
  const opText = o => o.kind === 'num' ? String(o.value) : o.kind === 'field' ? o.name : o.name + '(' + o.n + ')';
  /** Build the series a rule needs, once, so evaluation is a lookup. */
  function seriesFor(bars, operand, cache) {
    if (operand.kind === 'num') return null;
    const key = opText(operand); if (cache[key]) return cache[key];
    const closes = cache._c || (cache._c = bars.map(b => b.c));
    let s;
    if (operand.kind === 'field') s = bars.map(b => ({ close: b.c, open: b.o, high: b.h, low: b.l, volume: b.v })[operand.name]);
    else switch (operand.name) {
      case 'sma': s = sma(closes, operand.n); break;
      case 'ema': s = ema(closes, operand.n); break;
      case 'rsi': s = rsi(closes, operand.n); break;
      case 'highest': s = highestPrev(bars.map(b => b.h), operand.n); break;
      case 'lowest': s = lowestPrev(bars.map(b => b.l), operand.n); break;
      case 'change': s = changePct(closes, operand.n).map(v => v * 100); break;
      case 'avgvolume': s = sma(bars.map(b => b.v), operand.n); break;
    }
    return (cache[key] = s);
  }
  function compileConditions(bars, texts, cache = {}) {
    return texts.map(t => {
      const c = typeof t === 'string' ? parseCondition(t) : t;
      const L = seriesFor(bars, c.left, cache), R = seriesFor(bars, c.right, cache);
      const at = (o, S, i) => o.kind === 'num' ? o.value : S[i];
      const test = i => {
        const a = at(c.left, L, i), b = at(c.right, R, i);
        if (!isFinite(a) || !isFinite(b)) return false;
        switch (c.op) {
          case '>': return a > b; case '<': return a < b; case '>=': return a >= b; case '<=': return a <= b;
          case 'crosses above': { if (i < 1) return false; const pa = at(c.left, L, i - 1), pb = at(c.right, R, i - 1); return isFinite(pa) && isFinite(pb) && pa <= pb && a > b; }
          case 'crosses below': { if (i < 1) return false; const pa = at(c.left, L, i - 1), pb = at(c.right, R, i - 1); return isFinite(pa) && isFinite(pb) && pa >= pb && a < b; }
        }
        return false;
      };
      return { cond: c, test, values: i => ({ left: at(c.left, L, i), right: at(c.right, R, i) }) };
    });
  }
  function validateStrategy(st) {
    const errors = [];
    if (!st.entry || !st.entry.length) errors.push('Add at least one entry rule');
    if (!st.exit || !st.exit.length) { if (!(st.stopLossPct > 0) && !(st.takeProfitPct > 0)) errors.push('Add an exit rule, a stop loss or a target'); }
    if ((st.entry || []).length + (st.exit || []).length > 8) errors.push('At most 8 rules in total');
    [...(st.entry || []), ...(st.exit || [])].forEach(t => { try { parseCondition(t); } catch (e) { errors.push(e.message); } });
    if (st.stopLossPct != null && st.stopLossPct !== '' && !(st.stopLossPct > 0 && st.stopLossPct < 50)) errors.push('Stop loss must be between 0 and 50%');
    if (st.takeProfitPct != null && st.takeProfitPct !== '' && !(st.takeProfitPct > 0 && st.takeProfitPct <= 500)) errors.push('Target must be between 0 and 500%');
    if (st.positionPct != null && !(st.positionPct > 0 && st.positionPct <= 100)) errors.push('Position size must be 1 to 100% of the money');
    return errors;
  }

  const TEMPLATES = {
    ma_cross: {
      name: 'Moving-average crossover', plain: 'Buy when the short average crosses above the long average; sell when it crosses back below.',
      params: { fast: 20, slow: 50 }, grid: { fast: [10, 20, 30, 50], slow: [50, 100, 150, 200] },
      build: p => ({ entry: ['sma(' + p.fast + ') crosses above sma(' + p.slow + ')'], exit: ['sma(' + p.fast + ') crosses below sma(' + p.slow + ')'] }),
      valid: p => p.fast < p.slow,
    },
    breakout: {
      name: 'Breakout', plain: 'Buy when the close beats the highest high of the last N days; sell when it drops below the lowest low of the last M days.',
      params: { entryDays: 20, exitDays: 10 }, grid: { entryDays: [10, 20, 40, 55], exitDays: [5, 10, 20] },
      build: p => ({ entry: ['close > highest(' + p.entryDays + ')'], exit: ['close < lowest(' + p.exitDays + ')'] }),
      valid: () => true,
    },
    rsi_revert: {
      name: 'RSI mean reversion', plain: 'Buy when RSI(14) falls below a low level (sold off); sell when it recovers above a higher level.',
      params: { buyBelow: 30, sellAbove: 55 }, grid: { buyBelow: [20, 25, 30, 35], sellAbove: [50, 55, 60, 70] },
      build: p => ({ entry: ['rsi(14) < ' + p.buyBelow], exit: ['rsi(14) > ' + p.sellAbove] }),
      valid: p => p.buyBelow < p.sellAbove,
    },
  };
  function fromTemplate(key, params, extra = {}) {
    const t = TEMPLATES[key]; const p = Object.assign({}, t.params, params);
    return Object.assign({ template: key, params: p, stopLossPct: 8, takeProfitPct: null, positionPct: 100 }, t.build(p), extra);
  }

  /* ---------- backtest ---------- */
  /**
   * One symbol, long only, daily bars.
   *   - Rules are checked on a bar's close; the order fills at the NEXT bar's open, worse by slippage.
   *   - A signal on the last bar cannot fill, so it is reported as pending, not traded.
   *   - Stop loss and target are checked against each bar's low and high from the fill bar on.
   *     If the bar opens beyond the stop, the fill is the open (a gap). If both could trigger in
   *     one bar, the stop is assumed first (the cautious choice).
   *   - Costs (brokerage, STT, exchange, SEBI, stamp duty, GST) are paid on both sides.
   *   - An open position at the end is closed at the last close and marked "end of test".
   */
  function backtest(bars, st, opts = {}) {
    const errs = validateStrategy(st); if (errs.length) throw new Error(errs[0]);
    const capital = opts.capital || 100000, costs = opts.costs || DEFAULT_COSTS;
    const start = Math.max(0, opts.startIndex || 0), end = Math.min(bars.length - 1, opts.endIndex == null ? bars.length - 1 : opts.endIndex);
    if (end - start < 2) throw new Error('Not enough bars to test (need at least 3)');
    const cache = {};
    const entry = compileConditions(bars, st.entry || [], cache), exit = compileConditions(bars, st.exit || [], cache);
    const sizePct = (st.positionPct || 100) / 100;
    let cash = capital, pos = null, pending = null; const trades = [], equity = []; let inMarket = 0, costsPaid = 0, pendingAtEnd = null;
    const closeTrade = (i, px, reason) => {
      const value = pos.qty * px, c = tradeCosts('sell', value, costs).total; costsPaid += c;
      cash += value - c;
      const pnl = value - c - pos.outlay;
      trades.push({ entryDate: pos.date, entryPrice: round(pos.price), exitDate: bars[i].d, exitPrice: round(px), qty: pos.qty, pnl: round(pnl), returnPct: pnl / pos.outlay, reason, signalDate: pos.signalDate, exitSignalDate: reason === 'rule' ? bars[i - 1].d : null, bars: i - pos.index });
      pos = null;
    };
    for (let i = start; i <= end; i++) {
      const b = bars[i];
      if (pending) {
        if (pending.side === 'buy') {
          const px = slipped(b.o, 'buy', costs); let q = Math.floor(cash * sizePct / px);
          while (q > 0 && q * px + tradeCosts('buy', q * px, costs).total > cash) q--;
          if (q > 0) { const c = tradeCosts('buy', q * px, costs).total; costsPaid += c; cash -= q * px + c; pos = { qty: q, price: px, outlay: q * px + c, date: b.d, index: i, signalDate: bars[pending.index].d }; }
        } else if (pos) closeTrade(i, slipped(b.o, 'sell', costs), 'rule');
        pending = null;
      }
      if (pos) {
        const stop = st.stopLossPct > 0 ? pos.price * (1 - st.stopLossPct / 100) : null;
        const tp = st.takeProfitPct > 0 ? pos.price * (1 + st.takeProfitPct / 100) : null;
        if (stop != null && b.l <= stop) closeTrade(i, slipped(Math.min(b.o, stop), 'sell', costs), 'stop loss');
        else if (tp != null && b.h >= tp) closeTrade(i, slipped(Math.max(b.o, tp), 'sell', costs), 'target');
      }
      if (pos) inMarket++;
      if (!pending) {
        const wantIn = !pos && entry.length && entry.every(c => c.test(i));
        const wantOut = pos && exit.length && exit.some(c => c.test(i));
        if (wantIn || wantOut) { if (i < end) pending = { side: wantIn ? 'buy' : 'sell', index: i }; else pendingAtEnd = { side: wantIn ? 'buy' : 'sell', date: b.d }; }
      }
      equity.push({ d: b.d, v: cash + (pos ? pos.qty * b.c : 0) });
    }
    if (pos) { closeTrade(end, bars[end].c, 'end of test'); equity[equity.length - 1].v = cash; }
    const m = metrics(equity, trades, inMarket, capital);
    m.costsPaid = costsPaid;
    return { trades, equity, metrics: m, pendingAtEnd, capital, from: bars[start].d, to: bars[end].d, bars: end - start + 1, startIndex: start, endIndex: end };
  }
  function metrics(equity, trades, inMarketBars, capital) {
    const vals = equity.map(e => e.v), first = capital, last = vals[vals.length - 1];
    const years = daysBetween(equity[0].d, equity[equity.length - 1].d) / 365.25;
    const rets = []; for (let i = 1; i < vals.length; i++) rets.push(vals[i] / vals[i - 1] - 1);
    const mean = rets.reduce((a, b) => a + b, 0) / (rets.length || 1);
    const sd = Math.sqrt(rets.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, rets.length - 1));
    const wins = trades.filter(t => t.pnl > 0), losses = trades.filter(t => t.pnl <= 0);
    const gw = wins.reduce((a, t) => a + t.pnl, 0), gl = -losses.reduce((a, t) => a + t.pnl, 0);
    return {
      totalReturn: last / first - 1, cagr: years > 0 && last > 0 ? Math.pow(last / first, 1 / years) - 1 : null, years,
      maxDrawdown: maxDrawdown(vals).maxDd, sharpe: sd > 0 ? mean / sd * Math.sqrt(252) : 0, volatility: sd * Math.sqrt(252),
      trades: trades.length, winRate: trades.length ? wins.length / trades.length : null,
      profitFactor: gl > 0 ? gw / gl : (gw > 0 ? Infinity : null), avgWin: wins.length ? gw / wins.length : null, avgLoss: losses.length ? -gl / losses.length : null,
      expectancy: trades.length ? (gw - gl) / trades.length : null, exposure: vals.length ? inMarketBars / vals.length : 0, endValue: last,
    };
  }
  /** Buy at the first day's open, hold to the last close, costs included. */
  function buyAndHold(bars, opts = {}) {
    const capital = opts.capital || 100000, costs = opts.costs || DEFAULT_COSTS;
    const start = Math.max(0, opts.startIndex || 0), end = Math.min(bars.length - 1, opts.endIndex == null ? bars.length - 1 : opts.endIndex);
    const px = slipped(bars[start].o, 'buy', costs); let q = Math.floor(capital / px);
    while (q > 0 && q * px + tradeCosts('buy', q * px, costs).total > capital) q--;
    const c = tradeCosts('buy', q * px, costs).total, cash = capital - q * px - c;
    const equity = []; for (let i = start; i <= end; i++) equity.push({ d: bars[i].d, v: cash + q * bars[i].c });
    const exitC = tradeCosts('sell', q * bars[end].c, costs).total; equity[equity.length - 1].v -= exitC;
    const pnl = equity[equity.length - 1].v - capital;
    return { equity, metrics: metrics(equity, [{ pnl }], equity.length, capital) };
  }
  /** In-sample (first part) and out-of-sample (the rest) runs of the same rules. */
  function splitTest(bars, st, opts = {}) {
    const frac = opts.split || 0.7; const s = opts.startIndex || 0, e = bars.length - 1;
    const cut = s + Math.floor((e - s + 1) * frac);
    if (cut - s < 30 || e - cut < 30) throw new Error('Need at least 30 days on each side of the split');
    const a = backtest(bars, st, Object.assign({}, opts, { startIndex: s, endIndex: cut - 1 }));
    const b = backtest(bars, st, Object.assign({}, opts, { startIndex: cut, endIndex: e }));
    return { inSample: a, outOfSample: b, splitDate: bars[cut].d, holdIn: buyAndHold(bars, Object.assign({}, opts, { startIndex: s, endIndex: cut - 1 })).metrics, holdOut: buyAndHold(bars, Object.assign({}, opts, { startIndex: cut, endIndex: e })).metrics };
  }
  /** Re-run a template across a grid of its two parameters: a good idea should not hinge on one exact setting. */
  function sensitivity(bars, templateKey, baseParams, opts = {}, extra = {}) {
    const t = TEMPLATES[templateKey]; const [a, b] = Object.keys(t.grid);
    const rows = t.grid[a].map(va => ({ [a]: va, cells: t.grid[b].map(vb => {
      const p = Object.assign({}, baseParams, { [a]: va, [b]: vb });
      if (!t.valid(p)) return { [b]: vb, skip: true };
      const r = backtest(bars, fromTemplate(templateKey, p, extra), opts);
      return { [b]: vb, cagr: r.metrics.cagr, totalReturn: r.metrics.totalReturn, maxDrawdown: r.metrics.maxDrawdown, trades: r.metrics.trades };
    }) }));
    const flat = rows.flatMap(r => r.cells.filter(c => !c.skip));
    const positive = flat.filter(c => c.totalReturn > 0).length;
    return { rowParam: a, colParam: b, cols: t.grid[b], rows, positive, total: flat.length };
  }

  /* ---------- signals: inspectable objects, never bare BUY/SELL ---------- */
  const SIGNAL_RULES = [
    { id: 'breakout-20', version: 2, name: 'New 20-day high', kind: 'setup', when: ['close > highest(20)'],
      contrary: [['rsi(14) > 75', 'RSI above 75: the move is already stretched'], ['close < sma(200)', 'Still below the 200-day average: the long trend is down'], ['volume < avgvolume(20)', 'Volume below its 20-day average: weak participation']],
      invalidation: b => 'A close back below the old 20-day high (' + money(b.level) + ') would undo the breakout.' },
    { id: 'trend-cross', version: 1, name: 'Price crossed above its 50-day average', kind: 'setup', when: ['close crosses above sma(50)'],
      contrary: [['sma(50) < sma(200)', '50-day average is below the 200-day: the bigger trend is still down'], ['rsi(14) > 70', 'RSI above 70: overbought in the short term']],
      invalidation: b => 'A close back below the 50-day average (' + money(b.level) + ').' },
    { id: 'rsi-oversold', version: 1, name: 'RSI below 30 (sold off)', kind: 'setup', when: ['rsi(14) < 30'],
      contrary: [['close < sma(200)', 'Below the 200-day average: falling stocks can keep falling'], ['change(5) < -8', 'Down more than 8% in 5 days: something may have changed']],
      invalidation: b => 'A close below the recent 10-day low (' + money(b.level) + ').' },
    { id: 'trend-break', version: 1, name: 'Price fell below its 50-day average', kind: 'warning', when: ['close crosses below sma(50)'],
      contrary: [['close > sma(200)', 'Still above the 200-day average: the long trend is intact']],
      invalidation: b => 'A close back above the 50-day average (' + money(b.level) + ') cancels the warning.' },
  ];
  /** Evaluate every rule on the latest complete bar. Each signal records exactly what it saw. */
  function signalsFor(symbol, bars, dataLabel) {
    if (!bars || bars.length < 210) return [];
    const i = bars.length - 1, cache = {}, b = bars[i], out = [];
    const a = atr(bars, 14)[i];
    for (const rule of SIGNAL_RULES) {
      const conds = compileConditions(bars, rule.when, cache);
      if (!conds.every(c => c.test(i))) continue;
      const shown = c => { const v = c.values(i); return c.cond.text + ': ' + fmtOperand(c.cond.left, v.left) + ' vs ' + fmtOperand(c.cond.right, v.right); };
      const contrary = rule.contrary.map(([t, why]) => { const c = compileConditions(bars, [t], cache)[0]; return c.test(i) ? { rule: t, text: why, detail: shown(c) } : null; }).filter(Boolean);
      const level = rule.id === 'breakout-20' ? seriesFor(bars, { kind: 'fn', name: 'highest', n: 20 }, cache)[i]
        : rule.id === 'rsi-oversold' ? seriesFor(bars, { kind: 'fn', name: 'lowest', n: 10 }, cache)[i] : seriesFor(bars, { kind: 'fn', name: 'sma', n: 50 }, cache)[i];
      const stop = rule.kind === 'setup' ? Math.min(b.c - 2 * a, rule.id === 'rsi-oversold' ? level : b.c - 2 * a) : null;
      out.push({
        id: symbol + ':' + rule.id + ':' + b.d, symbol, ruleId: rule.id, ruleVersion: rule.version, name: rule.name, kind: rule.kind,
        triggeredAt: now(), dataTime: b.d, close: b.c,
        conditions: conds.map(c => ({ text: shown(c), met: true })),
        contrary, invalidation: rule.invalidation({ level }),
        risk: stop ? { stop: round(stop), stopPct: (b.c - stop) / b.c, atr: a, note: 'Example stop two average daily ranges (ATR 14) below the close. Size the position in Plan a trade.' } : { note: 'A warning, not a setup: review your reason for holding.' },
        limitations: ['Daily bars only; nothing about today\'s live price.', 'No news, results or announcements are checked by this rule.', dataLabel],
        evidenceScore: { supporting: conds.length, contrary: contrary.length },
      });
    }
    return out;
  }
  const fmtOperand = (o, v) => o.kind === 'num' ? String(o.value) : (o.name === 'rsi' ? num(v, 1) : o.name === 'change' ? num(v, 1) + '%' : (o.name === 'volume' || o.name === 'avgvolume') ? num(v, 0) : money(v));

  /* ---------- thesis tracker ---------- */
  const THESIS_METRICS = {
    revenueGrowthYoY: { label: 'Revenue growth vs a year ago', unit: '%', scale: 100 },
    profitGrowthYoY: { label: 'Profit growth vs a year ago', unit: '%', scale: 100 },
    opMarginPct: { label: 'Operating margin', unit: '%', scale: 1 },
    roePct: { label: 'Return on equity', unit: '%', scale: 1 },
    debtToEquity: { label: 'Debt to equity', unit: 'x', scale: 1 },
    pe: { label: 'P/E', unit: 'x', scale: 1 },
    aboveSma200: { label: 'Price vs 200-day average (% above)', unit: '%', scale: 100 },
  };
  /** Checks each measurable assumption against the latest data. Free-text assumptions stay for you to judge. */
  function checkThesis(thesis, facts, extra = {}) {
    const results = (thesis.assumptions || []).map(a => {
      if (!a.metric) return { text: a.text, status: 'manual', detail: 'Not measurable here: review it yourself' };
      const m = THESIS_METRICS[a.metric];
      const raw = a.metric === 'aboveSma200' ? extra.aboveSma200 : facts ? facts[a.metric] : null;
      if (raw == null || !isFinite(raw)) return { text: a.text, status: 'no data', detail: 'No data for ' + m.label };
      const v = raw * m.scale; const ok = a.op === '>=' ? v >= a.value : v <= a.value;
      return { text: a.text, status: ok ? 'holds' : 'challenged', value: v, detail: m.label + ' is ' + num(v, 1) + m.unit + ' (' + (facts && a.metric !== 'aboveSma200' ? facts.period + ', ' + facts.source : 'latest close') + '); your line: ' + (a.op === '>=' ? 'at least ' : 'at most ') + a.value + m.unit };
    });
    const overdue = thesis.reviewDate && thesis.reviewDate < today();
    const challenged = results.filter(r => r.status === 'challenged');
    return { results, challenged: challenged.length, overdue, status: challenged.length ? 'Challenged by new data' : overdue ? 'Review overdue' : 'On track' };
  }

  /* ---------- screener ---------- */
  const SCREEN_FIELDS = {
    price: { label: 'Price', unit: '₹', fmt: v => money(v) },
    chg1d: { label: 'Change, 1 day', unit: '%', scale: 100, fmt: v => pct(v) },
    chg1m: { label: 'Change, 1 month (21 days)', unit: '%', scale: 100, fmt: v => pct(v) },
    aboveSma200: { label: 'Above 200-day average', unit: '%', scale: 100, fmt: v => pct(v) },
    rsi14: { label: 'RSI (14)', unit: '', fmt: v => num(v, 1) },
    pe: { label: 'P/E', unit: 'x', fmt: v => num(v, 1) },
    revenueGrowthYoY: { label: 'Revenue growth vs a year ago', unit: '%', scale: 100, fmt: v => pct(v) },
    opMarginPct: { label: 'Operating margin', unit: '%', fmt: v => num(v, 1) + '%' },
    roePct: { label: 'ROE', unit: '%', fmt: v => num(v, 1) + '%' },
    debtToEquity: { label: 'Debt to equity', unit: 'x', fmt: v => num(v, 2) },
  };
  /** Each row says which filters it passed, with the value it was judged on. */
  function screen(rows, filters, sortBy) {
    const out = rows.map(r => {
      const checks = filters.map(f => {
        const def = SCREEN_FIELDS[f.field]; const raw = r[f.field];
        if (raw == null || !isFinite(raw)) return { field: f.field, ok: false, text: def.label + ': no data' };
        const v = raw * (def.scale || 1);
        const ok = f.op === '>=' ? v >= f.value : f.op === '<=' ? v <= f.value : f.op === '>' ? v > f.value : v < f.value;
        return { field: f.field, ok, text: def.label + ' ' + def.fmt(raw) + (ok ? ' passes ' : ' fails ') + f.op + ' ' + f.value + (def.unit === '₹' ? '' : def.unit) };
      });
      return Object.assign({}, r, { checks, passed: checks.every(c => c.ok) });
    });
    const key = sortBy || 'chg1m';
    return out.sort((a, b) => (b.passed - a.passed) || ((b[key] == null ? -Infinity : b[key]) - (a[key] == null ? -Infinity : a[key])));
  }
  const PRESET_SCREENS = [
    { id: 'quality', name: 'Quality at a fair price', filters: [{ field: 'roePct', op: '>=', value: 15 }, { field: 'debtToEquity', op: '<=', value: 1 }, { field: 'pe', op: '<=', value: 40 }], sortBy: 'roePct' },
    { id: 'uptrend', name: 'In an uptrend', filters: [{ field: 'aboveSma200', op: '>', value: 0 }, { field: 'chg1m', op: '>', value: 0 }], sortBy: 'chg1m' },
    { id: 'oversold', name: 'Sold off recently', filters: [{ field: 'rsi14', op: '<', value: 40 }], sortBy: 'rsi14' },
  ];

  const OP_WORDS = { '>=': 'at least', '<=': 'at most', '>': 'above', '<': 'below' };
  /** Which rule removed the most stocks: the count failing each rule, and how many fail only that one. */
  function screenSummary(res, filters) {
    if (!filters.length || !res.length) return null;
    const per = filters.map((f, i) => {
      const def = SCREEN_FIELDS[f.field] || { label: f.field, unit: '' };
      const failed = res.filter(r => r.checks[i] && !r.checks[i].ok).length;
      const onlyThis = res.filter(r => r.checks[i] && !r.checks[i].ok && r.checks.filter(c => !c.ok).length === 1).length;
      return { index: i, field: f.field, label: def.label + ' ' + (OP_WORDS[f.op] || f.op) + ' ' + f.value + (def.unit === '₹' || !def.unit ? '' : def.unit), failed, onlyThis };
    });
    const top = per.slice().sort((a, b) => b.failed - a.failed || b.onlyThis - a.onlyThis)[0];
    const passed = res.filter(r => r.passed).length;
    const text = top.failed === 0 ? 'Every stock passes every rule.'
      : '"' + top.label + '" removed the most: ' + top.failed + ' of ' + res.length + ' stocks fail it' + (top.onlyThis ? ' (' + top.onlyThis + ' fail only that rule, so loosening it would add them)' : '') + '.';
    return { top, per, passed, total: res.length, text };
  }

  /* ---------- plain-English reads (descriptive only, never advice) ---------- */
  const fin = v => v != null && isFinite(v);
  function median(vals) { const a = vals.filter(fin).sort((x, y) => x - y); if (!a.length) return null; const m = a.length >> 1; return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2; }
  /** Uptrend: close above both the 50- and 200-day averages; Downtrend: below both; Sideways: in between. */
  function trendWord(close, sma50, sma200) {
    if (!fin(close) || (!fin(sma50) && !fin(sma200))) return { word: 'Not enough data', key: 'none', text: 'Needs at least 50 days of prices.' };
    const parts = [];
    if (fin(sma50)) parts.push({ above: close > sma50, name: '50-day', v: sma50 });
    if (fin(sma200)) parts.push({ above: close > sma200, name: '200-day', v: sma200 });
    const key = parts.every(p => p.above) ? 'up' : parts.every(p => !p.above) ? 'down' : 'side';
    const word = { up: 'Uptrend', down: 'Downtrend', side: 'Sideways' }[key];
    const text = 'Close ' + money(close) + ' is ' + parts.map(p => (p.above ? 'above' : 'below') + ' its ' + p.name + ' average (' + money(p.v) + ')').join(' and ') + '.';
    return { word, key, text };
  }
  /** The most recent cross of the 50-day over the 200-day average in the last `lookback` bars. */
  function recentCross(closes, lookback = 30) {
    const a = sma(closes, 50), b = sma(closes, 200), n = closes.length;
    for (let i = n - 1; i >= Math.max(1, n - lookback); i--) {
      if (![a[i], b[i], a[i - 1], b[i - 1]].every(fin)) break;
      const now = a[i] - b[i], before = a[i - 1] - b[i - 1];
      if (now > 0 && before <= 0) return { kind: 'golden', index: i, barsAgo: n - 1 - i };
      if (now < 0 && before >= 0) return { kind: 'death', index: i, barsAgo: n - 1 - i };
    }
    return null;
  }
  function rsiBand(v) {
    if (!fin(v)) return { band: 'none', word: 'no reading', text: 'Needs at least 15 days of prices.' };
    if (v < 30) return { band: 'oversold', word: 'oversold', text: 'Below 30: recent down days have far outweighed up days. Traders call this oversold.' };
    if (v > 70) return { band: 'overbought', word: 'overbought', text: 'Above 70: recent up days have far outweighed down days. Traders call this overbought.' };
    return { band: 'neutral', word: 'neutral', text: 'Between 30 and 70: up days and down days have been roughly balanced lately.' };
  }
  /**
   * Four plain-English lines for a stock: trend, momentum, valuation against its sector in this
   * dataset, quality. Each says what it is, why it matters, and the numbers it used.
   * f: { symbol, sector, price, sma50, sma200, rsi14, pe, roePct, debtToEquity, cross }
   * peers: every stock in the dataset as { symbol, sector, pe }.
   */
  function plainRead(f, peers = []) {
    const lines = [];
    const tr = trendWord(f.price, f.sma50, f.sma200);
    let crossTxt = '';
    if (f.cross) crossTxt = ' The 50-day average crossed ' + (f.cross.kind === 'golden' ? 'above' : 'below') + ' the 200-day ' + (f.cross.barsAgo === 0 ? 'on the last close' : f.cross.barsAgo + ' trading day' + (f.cross.barsAgo === 1 ? '' : 's') + ' ago') + ' (a "' + (f.cross.kind === 'golden' ? 'golden' : 'death') + ' cross").';
    lines.push({ key: 'trend', title: 'Trend', tone: tr.key === 'up' ? 'up' : tr.key === 'down' ? 'down' : '', headline: tr.word, text: tr.text + crossTxt, why: 'Moving averages smooth out daily noise. Price above its long averages means it has been rising on balance; below, falling. It describes the past, not the future.' });
    const rb = rsiBand(f.rsi14);
    lines.push({ key: 'momentum', title: 'Momentum', tone: '', headline: fin(f.rsi14) ? 'RSI ' + num(f.rsi14, 0) + ': ' + rb.word : 'No RSI yet', text: rb.text, why: 'RSI shows how one-sided recent trading was. Extreme readings can last for weeks, so on their own they do not time anything.' });
    if (fin(f.pe)) {
      const same = peers.filter(p => p.sector === f.sector && fin(p.pe));
      const useSector = same.length >= 2;
      const group = useSector ? same : peers.filter(p => fin(p.pe));
      const med = median(group.map(p => p.pe));
      const groupName = useSector ? 'the ' + f.sector + ' stocks here' : 'all ' + group.length + ' stocks here';
      const rel = med == null ? null : f.pe / med - 1;
      const where = rel == null ? '' : Math.abs(rel) < 0.1 ? 'close to' : rel > 0 ? 'above' : 'below';
      lines.push({ key: 'valuation', title: 'Valuation', tone: '', headline: 'P/E ' + num(f.pe, 1) + 'x, ' + where + ' the median ' + (med == null ? '-' : num(med, 1) + 'x'),
        text: 'Compared with ' + groupName + ' (' + (useSector ? group.length + ' stocks, ' : '') + 'median P/E ' + num(med, 1) + 'x).' + (useSector ? '' : ' ' + f.sector + ' has only ' + same.length + ' stock in this dataset, so the whole list is used.'),
        why: 'P/E is the price paid for each rupee of yearly profit. A higher one usually means buyers expect faster growth or steadier profits; a lower one, the opposite. It is a comparison, not a verdict.', median: med, group: group.length });
    } else lines.push({ key: 'valuation', title: 'Valuation', tone: '', headline: 'No P/E', text: 'No company results for this stock, so there is nothing to compare.', why: 'P/E needs earnings figures.' });
    if (fin(f.roePct) || fin(f.debtToEquity)) {
      const roeW = !fin(f.roePct) ? 'no ROE figure' : f.roePct >= 15 ? 'high' : f.roePct >= 10 ? 'moderate' : 'low';
      const debtW = !fin(f.debtToEquity) ? 'no debt figure' : f.debtToEquity < 0.5 ? 'low debt' : f.debtToEquity <= 1 ? 'moderate debt' : 'more debt than equity';
      lines.push({ key: 'quality', title: 'Quality', tone: '', headline: 'ROE ' + num(f.roePct, 1) + '% (' + roeW + '), debt ' + num(f.debtToEquity, 2) + 'x equity (' + debtW + ')',
        text: 'Return on equity of 15% or more is usually called high, under 10% low. Debt to equity under 0.5 is low; above 1 means the company owes more than its shareholders own.',
        why: 'A company that earns well on its own money and borrows little has more room to get through a bad year.' });
    }
    return lines;
  }
  /** One line about a watchlist: how many rose, the biggest move, how many sit far below their 200-day average. */
  function watchSummary(rows, farBelow = -0.10) {
    const r = rows.filter(x => fin(x.chg1d));
    if (!r.length) return { up: 0, total: 0, text: 'No prices yet for your watchlist.' };
    const up = r.filter(x => signOf(x.chg1d * 100, 1) > 0).length;
    const big = r.slice().sort((a, b) => Math.abs(b.chg1d) - Math.abs(a.chg1d))[0];
    const far = rows.filter(x => fin(x.aboveSma200) && x.aboveSma200 < farBelow);
    const farTxt = far.length === 0 ? 'None is more than ' + num(-farBelow * 100, 0) + '% below its 200-day average.'
      : far.length + ' stock' + (far.length === 1 ? ' is' : 's are') + ' more than ' + num(-farBelow * 100, 0) + '% below ' + (far.length === 1 ? 'its' : 'their') + ' 200-day average.';
    return { up, total: r.length, biggest: big, far: far.map(x => x.symbol), text: up + ' of ' + r.length + ' up today. Biggest move: ' + big.symbol + ' ' + pct(big.chg1d, 1) + '. ' + farTxt };
  }
  /** Top contributors and drags by rupee gain or loss. items: [{ symbol, gain }]. */
  function movers(items, n = 3) {
    const ok = items.filter(x => fin(x.gain));
    return { up: ok.filter(x => x.gain > 0).sort((a, b) => b.gain - a.gain).slice(0, n), down: ok.filter(x => x.gain < 0).sort((a, b) => a.gain - b.gain).slice(0, n), total: ok.reduce((a, x) => a + x.gain, 0) };
  }
  /** Account vs index over the same dates, in words. mine and bench are total returns (0.1 = 10%). */
  function vsIndex(mine, bench, fromIso, indexName = 'the index') {
    if (!fin(mine) || !fin(bench)) return null;
    const pp = (mine - bench) * 100, sg = signOf(pp, 1);
    const verb = v => (signOf(v * 100, 1) >= 0 ? 'up ' : 'down ') + pct(Math.abs(v), 1, false);
    return { pp, text: 'Since ' + niceDate(fromIso) + ' your account is ' + verb(mine) + '; the same money in ' + indexName + ' would be ' + verb(bench) + '. ' +
      (sg === 0 ? 'That is level with the index.' : 'That puts you ' + num(Math.abs(pp), 1) + ' percentage points ' + (sg > 0 ? 'ahead of' : 'behind') + ' the index.') };
  }
  /** Strategy against simply holding the stock over the same dates. m, hold: backtest metrics. */
  function backtestVerdict(m, hold, symbol) {
    if (!m) return '';
    const word = (v, a, b) => signOf(v * 100, 1) >= 0 ? a : b;
    let t = word(m.totalReturn, 'Made ', 'Lost ') + pct(Math.abs(m.totalReturn), 1, false);
    if (hold && fin(hold.totalReturn)) {
      t += ' while simply holding ' + symbol + ' ' + word(hold.totalReturn, 'made ', 'lost ') + pct(Math.abs(hold.totalReturn), 1, false) + '. ';
      const gap = (m.totalReturn - hold.totalReturn) * 100;
      t += signOf(gap, 1) === 0 ? 'That is about the same as holding. ' : 'The rules did ' + num(Math.abs(gap), 1) + ' points ' + (gap > 0 ? 'better' : 'worse') + ' than holding. ';
    } else t += '. ';
    if (!m.trades) t += 'No trades were made.';
    else if (fin(m.winRate)) t += 'Win rate ' + pct(m.winRate, 0, false) + (m.winRate < 0.5 ? ', so most trades lost.' : m.winRate > 0.5 ? ', so most trades made money.' : ', half the trades made money.');
    return t.trim();
  }

  /* ---------- research snapshot: performance vs the index, 52-week range, peers, checklist ---------- */
  const PERF_PERIODS = [{ key: '1M', label: '1 month', n: 21 }, { key: '3M', label: '3 months', n: 63 }, { key: '1Y', label: '1 year', n: 252 }];
  /**
   * Stock against the index over the same dates. For each period the start is the stock's close n
   * bars ago; the index return uses its own close on that same date (or the last one before it).
   */
  function relativePerformance(bars, idxBars, symbol, indexName = 'the index') {
    const idx = (idxBars || []).filter(b => fin(b.c));
    const idxAt = d => { let v = null; for (const b of idx) { if (b.d <= d) v = b.c; else break; } return v; };
    const last = bars && bars.length ? bars[bars.length - 1] : null, idxLast = idx.length ? idx[idx.length - 1].c : null;
    const rows = PERF_PERIODS.map(p => {
      if (!last || bars.length <= p.n) return { key: p.key, label: p.label, stock: null, index: null, gap: null };
      const start = bars[bars.length - 1 - p.n], st = last.c / start.c - 1, i0 = idxAt(start.d);
      const ix = i0 && idxLast ? idxLast / i0 - 1 : null;
      return { key: p.key, label: p.label, from: start.d, stock: st, index: ix, gap: ix == null ? null : st - ix };
    });
    const best = rows.slice().reverse().find(r => fin(r.stock) && fin(r.index));
    let text = 'Not enough price history to compare with ' + indexName + '.';
    if (best) {
      const verb = v => (signOf(v * 100, 1) >= 0 ? 'up ' : 'down ') + pct(Math.abs(v), 1, false), g = best.gap * 100, sg = signOf(g, 1);
      text = 'Over ' + best.label + ' ' + symbol + ' is ' + verb(best.stock) + '; ' + indexName + ' is ' + verb(best.index) + ' over the same days. ' +
        (sg === 0 ? 'That is level with the index.' : symbol + ' ' + (sg > 0 ? 'beat' : 'trailed') + ' it by ' + num(Math.abs(g), 1) + ' percentage points.');
    }
    return { rows, text, basis: best ? best.key : null };
  }
  /** Where the last close sits between the 52-week low (0) and high (1), from the last 252 daily bars. */
  function rangePosition(bars) {
    const b = (bars || []).slice(-252); if (!b.length) return null;
    const hi = Math.max(...b.map(x => fin(x.h) ? x.h : x.c)), lo = Math.min(...b.map(x => fin(x.l) ? x.l : x.c)), price = b[b.length - 1].c;
    const pos = hi === lo ? 0.5 : Math.max(0, Math.min(1, (price - lo) / (hi - lo)));
    const fromHigh = price / hi - 1, fromLow = price / lo - 1;
    const where = pos >= 0.8 ? 'near the top of' : pos <= 0.2 ? 'near the bottom of' : 'in the middle of';
    return { low: lo, high: hi, price, pos, fromHigh, fromLow, days: b.length,
      text: 'The last close is ' + where + ' its ' + (b.length >= 250 ? '52-week' : b.length + '-day') + ' range: ' + pct(Math.abs(fromHigh), 1, false) + ' below the high and ' + pct(fromLow, 1, false) + ' above the low.' };
  }
  /** Average size of a week's move (up or down) over the last n daily bars: non-overlapping 5-day steps back from the last close. */
  function avgWeeklyMove(bars, n = 252) {
    const c = (bars || []).slice(-(n + 1)).map(b => b.c).filter(fin), w = [];
    for (let i = c.length - 1; i - 5 >= 0; i -= 5) if (c[i - 5] > 0) w.push(Math.abs(c[i] / c[i - 5] - 1));
    return w.length >= 8 ? w.reduce((a, b) => a + b, 0) / w.length : null;
  }
  /**
   * How bumpy the price has been over the last year (or the history there is): typical weekly move next to the index and
   * the median stock here, yearly volatility, beta against the index, worst fall from a peak and worst day. Same maths as
   * the real app's risk_profile. Describes the past only. Needs 60+ daily bars.
   */
  function riskProfile(bars, idxBars, symbol, indexName = 'the index', othersWeekly = []) {
    const b = (bars || []).slice(-253).filter(x => fin(x.c) && x.c > 0); if (b.length < 60) return null;
    const closes = b.map(x => x.c), rets = closes.slice(1).map((c, i) => c / closes[i] - 1);
    const mean = rets.reduce((a, x) => a + x, 0) / rets.length;
    const vol = Math.sqrt(rets.reduce((a, x) => a + (x - mean) ** 2, 0) / (rets.length - 1)) * Math.sqrt(252);
    const weekly = avgWeeklyMove(b, b.length);
    let beta = null, idxWeekly = null;
    if (idxBars && idxBars.length) {
      const ic = new Map(idxBars.filter(x => fin(x.c) && x.c > 0).map(x => [x.d, x.c])), pairs = [];
      for (let i = 1; i < b.length; i++) if (ic.has(b[i].d) && ic.has(b[i - 1].d)) pairs.push([b[i].c / b[i - 1].c - 1, ic.get(b[i].d) / ic.get(b[i - 1].d) - 1]);
      if (pairs.length >= 40) {
        const ms = pairs.reduce((a, p) => a + p[0], 0) / pairs.length, mi = pairs.reduce((a, p) => a + p[1], 0) / pairs.length;
        const varI = pairs.reduce((a, p) => a + (p[1] - mi) ** 2, 0);
        if (varI > 0) beta = pairs.reduce((a, p) => a + (p[0] - ms) * (p[1] - mi), 0) / varI;
      }
      idxWeekly = avgWeeklyMove(idxBars.filter(x => x.d >= b[0].d), b.length);
    }
    let peak = closes[0], peakD = b[0].d, worst = 0, from = null, to = null;
    for (const x of b) { if (x.c > peak) { peak = x.c; peakD = x.d; } const dd = x.c / peak - 1; if (dd < worst) { worst = dd; from = peakD; to = x.d; } }
    let wi = 0; rets.forEach((r, i) => { if (r < rets[wi]) wi = i; });
    const others = (othersWeekly || []).filter(fin), med = others.length >= 3 ? median(others) : null;
    let text = 'Over ' + (b.length >= 250 ? 'the last year' : 'the last ' + b.length + ' trading days') + ' ' + symbol + ' moved about ' + pct(weekly, 1, false) + ' in a typical week';
    if (fin(idxWeekly)) {
      const ratio = idxWeekly ? weekly / idxWeekly : null;
      const word = fin(ratio) ? (ratio < 0.8 ? 'calmer than' : ratio <= 1.25 ? 'about as bumpy as' : 'bumpier than') : '';
      text += '; ' + indexName + ' moved about ' + pct(idxWeekly, 1, false) + (word ? ', so ' + symbol + ' has been ' + word + ' the index' : '');
    }
    text += '.';
    if (fin(beta)) text += ' Beta ' + num(beta, 2) + ': on days ' + indexName + ' moved 1%, ' + symbol + ' moved about ' + num(Math.abs(beta), 2) + '% on average' + (beta < 0 ? ' the other way.' : '.');
    const level = fin(med) && med > 0 ? (weekly / med < 0.8 ? 'low' : weekly / med > 1.25 ? 'high' : 'medium') : null;
    return { weekly, indexWeekly: idxWeekly, medianWeekly: med, volatility: vol, beta, level, maxDrawdown: worst, drawdownFrom: from, drawdownTo: to,
      worstDay: rets[wi], worstDayDate: b[wi + 1].d, days: b.length, text };
  }
  const PEER_FIELDS = [
    { key: 'ret1y', label: '1-year return', fmt: v => pct(v), higher: 'higher 1-year return', lower: 'lower 1-year return' },
    { key: 'pe', label: 'P/E', fmt: v => num(v, 1) + 'x', higher: 'higher P/E', lower: 'lower P/E' },
    { key: 'roePct', label: 'ROE', fmt: v => num(v, 1) + '%', higher: 'higher ROE', lower: 'lower ROE' },
    { key: 'opMarginPct', label: 'Op. margin', fmt: v => num(v, 1) + '%', higher: 'wider operating margin', lower: 'narrower operating margin' },
    { key: 'revenueGrowthYoY', label: 'Revenue growth', fmt: v => pct(v), higher: 'faster revenue growth', lower: 'slower revenue growth' },
    { key: 'debtToEquity', label: 'Debt/equity', fmt: v => num(v, 2) + 'x', higher: 'more debt', lower: 'less debt' },
  ];
  /**
   * Side-by-side numbers for a stock and the others in its sector, with the sector median and the
   * median of every stock here. rows: [{ symbol, name, sector, ret1y, pe, roePct, opMarginPct, revenueGrowthYoY, debtToEquity }].
   * Each field is compared with the sector median when the sector has 2+ stocks, else the whole list.
   */
  function peerCompare(symbol, rows) {
    const self = rows.find(r => r.symbol === symbol); if (!self) return null;
    const sector = rows.filter(r => r.sector === self.sector);
    const med = list => Object.fromEntries(PEER_FIELDS.map(f => [f.key, median(list.map(r => r[f.key]))]));
    const sectorMedian = sector.length >= 2 ? med(sector) : null, allMedian = med(rows);
    const base = sectorMedian || allMedian, baseName = sectorMedian ? 'the ' + sector.length + ' ' + self.sector + ' stocks here' : 'all ' + rows.length + ' stocks here';
    const fields = PEER_FIELDS.map(f => {
      const v = self[f.key], m = base[f.key];
      let vs = null;
      if (fin(v) && fin(m)) { const scale = Math.max(Math.abs(m), f.key === 'debtToEquity' ? 0.1 : f.key === 'ret1y' || f.key === 'revenueGrowthYoY' ? 0.02 : 1e-9); vs = Math.abs(v - m) / scale < 0.1 ? 'close' : v > m ? 'above' : 'below'; }
      return { key: f.key, label: f.label, value: v, median: m, vs };
    });
    const ab = fields.filter(f => f.vs === 'above').map(f => PEER_FIELDS.find(p => p.key === f.key).higher);
    const be = fields.filter(f => f.vs === 'below').map(f => PEER_FIELDS.find(p => p.key === f.key).lower);
    const list = xs => xs.length <= 1 ? xs.join('') : xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
    const text = !ab.length && !be.length ? symbol + ' is close to the median of ' + baseName + ' on every number shown.'
      : 'Against the median of ' + baseName + ', ' + symbol + ' has ' + list(ab.concat(be)) + '.' + (sectorMedian ? '' : ' ' + self.sector + ' has no other stock in this list, so the whole list is used.');
    return { symbol, sector: self.sector, peers: sector.slice().sort((a, b) => (b.symbol === symbol) - (a.symbol === symbol) || a.symbol.localeCompare(b.symbol)), sectorMedian, allMedian, fields, text, group: sectorMedian ? 'sector' : 'all', groupSize: sectorMedian ? sector.length : rows.length, FIELDS: PEER_FIELDS };
  }
  /**
   * Strengths and things to check, each from a fixed, stated rule on the latest data. A checklist to
   * start reading from, not a score and not advice.
   * f: { sector, roePct, debtToEquity, revenueGrowthYoY, profitGrowthYoY, opMargins (oldest first), pe, peMedian, peGroup, fromHigh }
   */
  function checklist(f) {
    const good = [], check = [], notes = [];
    const add = (list, key, text, rule) => list.push({ key, text, rule });
    if (fin(f.roePct)) { if (f.roePct >= 15) add(good, 'roe', 'Return on equity is ' + num(f.roePct, 1) + '%', 'ROE of 15% or more'); else if (f.roePct < 10) add(check, 'roe', 'Return on equity is only ' + num(f.roePct, 1) + '%', 'ROE under 10%'); }
    if (f.sector === 'Banks') notes.push('Debt to equity is not used for banks: borrowing and lending is their business.');
    else if (fin(f.debtToEquity)) { if (f.debtToEquity < 0.5) add(good, 'debt', 'Low debt: ' + num(f.debtToEquity, 2) + 'x equity', 'debt to equity under 0.5'); else if (f.debtToEquity > 1) add(check, 'debt', 'Owes more than shareholders own: debt ' + num(f.debtToEquity, 2) + 'x equity', 'debt to equity above 1'); }
    if (fin(f.revenueGrowthYoY)) { if (f.revenueGrowthYoY >= 0.10) add(good, 'rev', 'Revenue grew ' + pct(f.revenueGrowthYoY, 1, false) + ' on a year ago', 'revenue growth of 10% or more'); else if (f.revenueGrowthYoY < 0) add(check, 'rev', 'Revenue fell ' + pct(-f.revenueGrowthYoY, 1, false) + ' on a year ago', 'revenue lower than a year ago'); }
    if (fin(f.profitGrowthYoY)) { if (f.profitGrowthYoY >= 0.10) add(good, 'profit', 'Profit grew ' + pct(f.profitGrowthYoY, 1, false) + ' on a year ago', 'profit growth of 10% or more'); else if (f.profitGrowthYoY < 0) add(check, 'profit', 'Profit fell ' + pct(-f.profitGrowthYoY, 1, false) + ' on a year ago', 'profit lower than a year ago'); }
    const m = (f.opMargins || []).filter(fin);
    if (m.length >= 5) { const d = m[m.length - 1] - m[m.length - 5]; if (d >= 1) add(good, 'margin', 'Operating margin widened ' + num(d, 1) + ' points on the same quarter a year ago', 'margin up 1 point or more'); else if (d <= -1) add(check, 'margin', 'Operating margin narrowed ' + num(-d, 1) + ' points on the same quarter a year ago', 'margin down 1 point or more'); }
    if (fin(f.pe) && fin(f.peMedian) && f.pe > 1.5 * f.peMedian) add(check, 'pe', 'P/E ' + num(f.pe, 1) + 'x is more than 1.5 times the median of ' + (f.peGroup || 'its peers') + ' (' + num(f.peMedian, 1) + 'x): the price already expects a lot', 'P/E above 1.5x the peer median');
    if (fin(f.fromHigh) && f.fromHigh <= -0.20) add(check, 'drawdown', 'Price is ' + pct(-f.fromHigh, 1, false) + ' below its 52-week high', 'more than 20% below the 52-week high');
    const n = (k, w) => k + ' ' + w + (k === 1 ? '' : 's');
    return { strengths: good, checks: check, notes, text: n(good.length, 'strength') + ', ' + n(check.length, 'thing') + ' to check.' };
  }

  /* ---------- alerts ---------- */
  const ALERT_KINDS = {
    above: { label: 'Price closes above', unit: '₹' }, below: { label: 'Price closes below', unit: '₹' },
    move: { label: 'Moves more than (1 day, either way)', unit: '%' }, rsi_below: { label: 'RSI (14) falls below', unit: '' }, rsi_above: { label: 'RSI (14) rises above', unit: '' },
  };
  /** The rule in plain words: "close above ₹1,250", "a 1-day move of 2% or more, either way", "RSI (14) below 30". */
  function alertRuleText(a) {
    if (a.kind === 'above' || a.kind === 'below') return 'close ' + a.kind + ' ' + money(a.value);
    if (a.kind === 'move') return 'a 1-day move of ' + a.value + '% or more, either way';
    return 'RSI (14) ' + (a.kind === 'rsi_below' ? 'below ' : 'above ') + a.value;
  }
  /** Fires each alert at most once per bar, so a refresh never repeats a notification. */
  function checkAlerts(alerts, barsOf) {
    const fired = [];
    for (const a of alerts) {
      if (!a.active) continue;
      const bars = barsOf(a.symbol); if (!bars || bars.length < 2) continue;
      const i = bars.length - 1, b = bars[i]; if (a.lastBar === b.d) continue;
      let hit = false, detail = '';
      if (a.kind === 'above') { hit = b.c > a.value; detail = 'closed at ' + money(b.c); }
      if (a.kind === 'below') { hit = b.c < a.value; detail = 'closed at ' + money(b.c); }
      if (a.kind === 'move') { const ch = b.c / bars[i - 1].c - 1; hit = Math.abs(ch) * 100 >= a.value; detail = 'moved ' + pct(ch); }
      if (a.kind === 'rsi_below' || a.kind === 'rsi_above') { const r = rsi(bars.map(x => x.c), 14)[i]; hit = a.kind === 'rsi_below' ? r < a.value : r > a.value; detail = 'RSI ' + num(r, 1); }
      if (hit) { a.lastBar = b.d; fired.push({ id: a.id + ':' + b.d, alertId: a.id, symbol: a.symbol, text: a.symbol + ' ' + detail + ' (your alert: ' + alertRuleText(a) + ')', dataTime: b.d, at: now() }); }
    }
    return fired;
  }

  /* ---------- paper trading (SIMULATED) and the risk engine ---------- */
  const DEFAULT_RISK = { maxPositionPct: 20, maxExposurePct: 90, dailyLossPct: 3, staleDays: 4, killSwitch: false, killReason: '' };
  function newPaper(cash = 1000000) { return { cash, startCash: cash, orders: [], fills: [], dayStart: null, seq: 1 }; }
  function paperPositions(p) { const r = positionsFrom(p.fills.map(f => ({ date: f.date, symbol: f.symbol, side: f.side, qty: f.qty, price: f.price, fees: f.costs }))); return r.positions.filter(x => x.qty > 0); }
  function paperEquity(p, priceOf) { return p.cash + paperPositions(p).reduce((a, x) => a + x.qty * (priceOf(x.symbol) || 0), 0); }
  /** Remember the account value at the start of each market day; the daily loss limit is measured from it. */
  function rollDay(p, dataDay, equity) { if (!p.dayStart || p.dayStart.date !== dataDay) p.dayStart = { date: dataDay, equity }; return p.dayStart; }
  /**
   * Pre-trade checks. Every check is recorded on the order, passed or not.
   * mkt = { price, dataDay, today, priceOf }
   */
  function preTradeChecks(p, risk, req, mkt) {
    const checks = []; const add = (name, ok, detail) => checks.push({ name, ok, detail });
    add('Kill switch off', !risk.killSwitch, risk.killSwitch ? 'Kill switch is ON' + (risk.killReason ? ' (' + risk.killReason + ')' : '') + ': no new orders' : 'new orders allowed');
    const age = mkt.dataDay ? daysBetween(mkt.dataDay, mkt.today) : Infinity;
    add('Price data is fresh', age <= risk.staleDays, 'last price from ' + niceDate(mkt.dataDay) + ' (' + age + (age === 1 ? ' day' : ' days') + ' old, limit ' + risk.staleDays + ')');
    add('Whole number of shares', Number.isInteger(req.qty) && req.qty > 0, 'qty ' + req.qty);
    const px = req.type === 'limit' ? Math.min(req.limit, mkt.price) : mkt.price;
    const held = (paperPositions(p).find(x => x.symbol === req.symbol) || { qty: 0 }).qty;
    const equity = paperEquity(p, mkt.priceOf);
    if (req.side === 'buy') {
      const value = req.qty * slipped(px, 'buy'), need = value + tradeCosts('buy', value).total;
      add('Enough cash', need <= p.cash + 1e-6, 'needs ' + money(need) + ', cash ' + money(p.cash));
      const after = (held + req.qty) * px;
      add('Position cap', after <= equity * risk.maxPositionPct / 100 + 1e-6, req.symbol + ' would be ' + pct(after / equity, 1, false) + ' of the account (cap ' + risk.maxPositionPct + '%)');
      const exposure = paperPositions(p).reduce((a, x) => a + x.qty * (mkt.priceOf(x.symbol) || 0), 0) + req.qty * px;
      add('Total exposure cap', exposure <= equity * risk.maxExposurePct / 100 + 1e-6, 'invested would be ' + pct(exposure / equity, 1, false) + ' (cap ' + risk.maxExposurePct + '%)');
      const ds = p.dayStart && p.dayStart.date === mkt.dataDay ? p.dayStart.equity : equity;
      const dayPnl = (equity - ds) / ds;
      add('Daily loss limit', dayPnl > -risk.dailyLossPct / 100, 'today ' + pct(dayPnl, 2) + ' (limit -' + risk.dailyLossPct + '%)');
    } else add('Have the shares', req.qty <= held, 'holding ' + held);
    return checks;
  }
  /**
   * Place a SIMULATED order. The same client order id always returns the same order, so a retry or
   * a double click never makes two. Market orders fill at the last close, worse by slippage.
   */
  function placePaperOrder(p, risk, req, mkt) {
    if (!req.clientOrderId) throw new Error('Every order needs a client order id');
    const existing = p.orders.find(o => o.clientOrderId === req.clientOrderId);
    if (existing) {
      if (existing.symbol !== req.symbol || existing.side !== req.side || existing.qty !== req.qty) throw new Error('Client order id ' + req.clientOrderId + ' was already used for a different order');
      return { order: existing, duplicate: true };
    }
    if (!['buy', 'sell'].includes(req.side)) throw new Error('Side must be buy or sell');
    if (req.type === 'limit' && !(req.limit > 0)) throw new Error('A limit order needs a limit price above 0');
    rollDay(p, mkt.dataDay, paperEquity(p, mkt.priceOf));
    const checks = preTradeChecks(p, risk, req, mkt);
    const failed = checks.filter(c => !c.ok);
    const order = { id: 'PO-' + String(p.seq++).padStart(4, '0'), clientOrderId: req.clientOrderId, symbol: req.symbol, side: req.side, qty: req.qty, type: req.type || 'market', limit: req.limit || null,
      status: failed.length ? 'rejected' : 'open', reason: failed.map(c => c.name + ': ' + c.detail).join('; '), checks, createdAt: now(), dataDay: mkt.dataDay, simulated: true, source: req.source || 'manual', strategyId: req.strategyId || null, planId: req.planId || null, note: req.note || '' };
    p.orders.push(order);
    if (order.status === 'open') tryFill(p, order, mkt.price, mkt.dataDay);
    return { order, duplicate: false };
  }
  function tryFill(p, o, price, dataDay) {
    if (o.status !== 'open') return null;
    if (o.type === 'limit' && (o.side === 'buy' ? price > o.limit : price < o.limit)) return null;
    const px = slipped(price, o.side), value = o.qty * px, c = tradeCosts(o.side, value).total;
    if (o.side === 'buy' && value + c > p.cash + 1e-6) { o.status = 'rejected'; o.reason = 'Not enough cash at fill time'; return null; }
    p.cash += o.side === 'buy' ? -(value + c) : value - c;
    const fill = { id: 'PF-' + String(p.fills.length + 1).padStart(4, '0'), orderId: o.id, symbol: o.symbol, side: o.side, qty: o.qty, price: round(px, 2), costs: c, date: dataDay, at: now(), simulated: true, basis: 'last close ' + money(price) + ' ± ' + DEFAULT_COSTS.slippageBps + ' bps slippage' };
    p.fills.push(fill); o.status = 'filled'; o.filledAt = fill.at; o.fillId = fill.id;
    return fill;
  }
  /** Re-check open limit orders against new prices. The kill switch freezes them for review. */
  function processOpenOrders(p, risk, priceOf, dataDay) {
    if (risk.killSwitch) return [];
    return p.orders.filter(o => o.status === 'open').map(o => tryFill(p, o, priceOf(o.symbol), dataDay)).filter(Boolean);
  }
  function cancelPaperOrder(p, id) { const o = p.orders.find(x => x.id === id); if (!o) throw new Error('No such order'); if (o.status !== 'open') throw new Error('Only open orders can be cancelled'); o.status = 'cancelled'; o.cancelledAt = now(); return o; }

  /* ---------- strategy lifecycle ---------- */
  const LIFECYCLE = { Draft: ['Tested'], Tested: ['Paper', 'Draft'], Paper: ['Paused'], Paused: ['Paper', 'Draft'] };
  function moveStrategy(s, to) {
    if (!(LIFECYCLE[s.status] || []).includes(to)) throw new Error('A ' + s.status + ' strategy cannot move to ' + to);
    const v = s.versions[s.versions.length - 1];
    if (to === 'Tested' && !v.results) throw new Error('Run a backtest on this version first');
    if (to === 'Paper' && !(v.results && v.results.split)) throw new Error('Run the out-of-sample check on this version before paper trading');
    s.status = to; s.history = (s.history || []).concat({ to, at: now(), version: v.v });
    return s;
  }
  /** Editing rules never overwrites: it adds a version and sends the strategy back to Draft. */
  function newVersion(s, rules) {
    const errs = validateStrategy(rules); if (errs.length) throw new Error(errs[0]);
    const v = { v: s.versions.length + 1, rules: JSON.parse(JSON.stringify(rules)), createdAt: now(), results: null };
    s.versions.push(v); s.status = 'Draft'; s.history = (s.history || []).concat({ to: 'Draft', at: now(), version: v.v, note: 'new version' });
    return v;
  }

  /* ---------- freshness labels ---------- */
  function freshness(series, todayIso) {
    if (!series || !series.bars || !series.bars.length) return { text: 'No prices', stale: true, sample: false };
    const last = series.bars[series.bars.length - 1].d, age = daysBetween(last, todayIso);
    const stale = age > 4;
    const src = series.source === 'sample' ? 'SAMPLE prices (generated, not real)' : series.source === 'csv' ? 'Your CSV import' : series.source;
    return { text: src + ' · last close ' + niceDate(last) + (stale ? ' · ' + age + ' days old' : ''), stale, sample: series.source === 'sample', last, age };
  }

  return {
    setClock, now, today, localDay, addDays, daysBetween, isWeekday, lastCompleteDay, niceDate, num, money, pct, round, signOf,
    median, trendWord, recentCross, rsiBand, plainRead, watchSummary, movers, vsIndex, backtestVerdict, screenSummary,
    PERF_PERIODS, relativePerformance, rangePosition, avgWeeklyMove, riskProfile, marketLink, PEER_FIELDS, peerCompare, checklist,
    GLOSSARY, UNIVERSE, INDEX, SAMPLE_START, meta, registerSample, hashStr, mulberry32, sampleBars, quarterLabels, sampleFundamentals, fundamentalFacts,
    sma, ema, rsi, highestPrev, lowestPrev, changePct, atr,
    parseCsv, parseDay, parseBarsCsv, parseTransactionsCsv, toCsv,
    DEFAULT_COSTS, tradeCosts, slipped, positionSize,
    positionsFrom, portfolioSummary, accountSeries, drawdownSeries, maxDrawdown,
    FUNCS, parseCondition, compileConditions, validateStrategy, TEMPLATES, fromTemplate,
    backtest, metrics, buyAndHold, splitTest, sensitivity,
    SIGNAL_RULES, signalsFor, THESIS_METRICS, checkThesis, SCREEN_FIELDS, screen, PRESET_SCREENS, ALERT_KINDS, alertRuleText, checkAlerts,
    DEFAULT_RISK, newPaper, paperPositions, paperEquity, rollDay, preTradeChecks, placePaperOrder, processOpenOrders, cancelPaperOrder,
    LIFECYCLE, moveStrategy, newVersion, freshness,
  };
});
