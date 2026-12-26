// Shared helpers for the MarketLens data endpoints in api/.
// Plain Node (20+) built-ins only: global fetch, AbortSignal.timeout. No dependencies.
// Files starting with "_" are not deployed as Vercel functions and never routed by shared/run.mjs.
//
// Fetching etiquette is ported from the india-* skills (news.py, insiders.py, results.py,
// scan.py, entry.py):
//   - Yahoo gets the tool's own "compatible" UA (a fake Chrome UA gets HTTP 429), query1 then query2.
//   - www.nseindia.com/api/* needs cookies: visit a listing page first (the home page answers
//     403 to scripts at times), keep Set-Cookie, send Referer https://www.nseindia.com/,
//     retry once with fresh cookies on 401/403. A web page instead of JSON means blocked.
//   - nsearchives.nseindia.com needs no cookie: the browser UA first, then the compatible UA.
//   - A polite pause between NSE calls inside one request.

export const TOOL_UA = 'Mozilla/5.0 (compatible; india-day-trader-skill/1.0; +https://github.com/)';
export const BROWSER_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/130 Safari/537.36';
export const NSE = 'https://www.nseindia.com';
export const NSE_ARCHIVES = 'https://nsearchives.nseindia.com/content/';
export const NSE_WARM = [NSE + '/companies-listing/corporate-filings-insider-trading', NSE + '/'];
export const FETCH_TIMEOUT_MS = 8000;
export const WARM_TIMEOUT_MS = 6000;
export const NSE_PAUSE_MS = 600;
// Mutable so tests can shorten the polite pauses.
export const timing = { nsePauseMs: NSE_PAUSE_MS, now: () => Date.now() };
const COOKIE_TTL_MS = 5 * 60 * 1000;
const IST_OFFSET_S = 19800;

// ---------------------------------------------------------------- errors

export class ApiError extends Error {
  constructor(code, message, status) {
    super(message);
    this.code = code;          // BAD_INPUT | UPSTREAM | TIMEOUT | BLOCKED | NOT_FOUND
    this.status = status;      // upstream HTTP status, when there was one
  }
}

export function isTimeout(err) {
  return !!err && (err.name === 'TimeoutError' || err.name === 'AbortError' || err.code === 'TIMEOUT');
}

const HTTP_FOR = { BAD_INPUT: 400, NOT_FOUND: 404, UPSTREAM: 502, BLOCKED: 502, TIMEOUT: 504 };

// ---------------------------------------------------------------- responses

export function send(res, status, body, cache) {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', cache || 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.end(JSON.stringify(body));
}

export function ok(res, source, data, sMaxAge, swr) {
  const cache = `public, s-maxage=${sMaxAge}, stale-while-revalidate=${swr != null ? swr : sMaxAge}`;
  send(res, 200, { ok: true, source, fetchedAt: new Date().toISOString(), ...data }, cache);
}

export function fail(res, code, error, source, extra) {
  send(res, HTTP_FOR[code] || 502, { ok: false, error, code, source, ...(extra || {}) });
}

// Turns any thrown thing into a JSON error response.
export function failFrom(res, err, source) {
  if (err instanceof ApiError) return fail(res, err.code, err.message, source);
  if (isTimeout(err)) return fail(res, 'TIMEOUT', `${source} did not answer in time. Try again in a minute.`, source);
  return fail(res, 'UPSTREAM', `${source} could not be reached (${(err && err.message) || err}).`, source);
}

// ---------------------------------------------------------------- who may call (not an open proxy)
// A GET is served when it comes from this site's own pages (Origin or Referer on the same host), from
// localhost (shared/run.mjs, the smoke tests), or from an origin in MARKETLENS_ALLOWED_ORIGINS
// (comma-separated). A request with neither header is served only to a loopback caller. Each client IP
// gets RATE.max requests per RATE.windowMs per instance (in memory; loopback is not limited); more gets 429.
export const RATE = { max: 240, windowMs: 60 * 1000 };
const hits = new Map();
const LOOPBACK = /^(127\.|::1$|::ffff:127\.)/;
const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);

function header(req, name) {
  const h = req.headers || {};
  const v = typeof h.get === 'function' ? h.get(name) : h[name];
  return Array.isArray(v) ? v[0] : (v == null ? '' : String(v));
}
function originHost(url) { try { return new URL(url).host.toLowerCase(); } catch { return null; } }
function isLoopback(req) {
  if (process.env.VERCEL) return false; // behind Vercel's proxy the socket address says nothing about the caller
  const ra = req.socket && req.socket.remoteAddress;
  return !ra || LOOPBACK.test(ra); // no socket: called in-process (unit tests)
}
// On Vercel the platform sets x-forwarded-for (client first); elsewhere only the socket is trusted.
export function clientIp(req) {
  if (process.env.VERCEL) { const f = header(req, 'x-forwarded-for').split(',')[0].trim(); if (f) return f; }
  return (req.socket && req.socket.remoteAddress) || 'local';
}
export function allowedCaller(req) {
  const self = (header(req, 'x-forwarded-host') || header(req, 'host')).split(',')[0].trim().toLowerCase();
  const extra = String(process.env.MARKETLENS_ALLOWED_ORIGINS || '').split(',').map(s => originHost(s.trim())).filter(Boolean);
  const from = header(req, 'origin') || header(req, 'referer');
  if (!from && header(req, 'sec-fetch-site') === 'same-origin') return true; // browser, Referer stripped
  if (!from || from === 'null') return !from && isLoopback(req);
  const host = originHost(from);
  if (!host) return false;
  return host === self || LOCAL_HOSTS.has(host.replace(/:\d+$/, '')) || extra.includes(host);
}
// Returns true when the request was refused (403 or 429) and answered.
export function accessGuard(req, res, now = timing.now()) {
  if (!allowedCaller(req)) {
    send(res, 403, { ok: false, error: 'This data endpoint only serves the MarketLens pages on this site.', code: 'FORBIDDEN', source: 'MarketLens' });
    return true;
  }
  if (isLoopback(req)) return false;
  const ip = clientIp(req);
  let e = hits.get(ip);
  if (!e || now - e.start >= RATE.windowMs) { e = { start: now, n: 0 }; hits.set(ip, e); }
  e.n++;
  if (hits.size > 5000) for (const [k, v] of hits) if (now - v.start >= RATE.windowMs) hits.delete(k);
  if (e.n > RATE.max) {
    res.setHeader('Retry-After', String(Math.ceil((e.start + RATE.windowMs - now) / 1000)));
    send(res, 429, { ok: false, error: 'Too many requests from this address. Wait a minute and try again.', code: 'RATE_LIMITED', source: 'MarketLens' });
    return true;
  }
  return false;
}
export function resetRateLimit() { hits.clear(); }

// GET only. OPTIONS and HEAD are answered harmlessly without touching upstream. Returns true when handled.
// A GET also passes accessGuard (same site or localhost, and the per-IP rate limit).
export function methodGuard(req, res) {
  const m = (req.method || 'GET').toUpperCase();
  if (m === 'GET') return accessGuard(req, res);
  if (m === 'OPTIONS') {
    res.statusCode = 204;
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    res.setHeader('Cache-Control', 'no-store');
    res.end();
    return true;
  }
  if (m === 'HEAD') {
    res.statusCode = 200;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.end();
    return true;
  }
  res.setHeader('Allow', 'GET, HEAD, OPTIONS');
  send(res, 405, { ok: false, error: 'Only GET is supported here.', code: 'BAD_INPUT', source: 'MarketLens' });
  return true;
}

export function params(req) {
  return new URL(req.url || '/', 'http://localhost').searchParams;
}

// ---------------------------------------------------------------- symbols

const PLAIN = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;
const INDEX = /^\^[A-Z0-9]{2,15}$/;
export const ALIASES = { NIFTY50: '^NSEI', NIFTY: '^NSEI', BANKNIFTY: '^NSEBANK', SENSEX: '^BSESN' };

// 'reliance' -> { key:'RELIANCE', symbol:'RELIANCE', yahoo:'RELIANCE.NS', exchange:'NSE' }
// 'NIFTY50' -> { key:'NIFTY50', symbol:'^NSEI', yahoo:'^NSEI', exchange:'INDEX' }. null when not allowed.
export function parseSymbol(raw) {
  const key = String(raw == null ? '' : raw).trim().toUpperCase();
  if (!key) return null;
  if (ALIASES[key]) return { key, symbol: ALIASES[key], yahoo: ALIASES[key], exchange: 'INDEX' };
  if (INDEX.test(key)) return { key, symbol: key, yahoo: key, exchange: 'INDEX' };
  let base = key, exchange = 'NSE';
  if (key.endsWith('.NS')) base = key.slice(0, -3);
  else if (key.endsWith('.BO')) { base = key.slice(0, -3); exchange = 'BSE'; }
  if (!PLAIN.test(base)) return null;
  return { key, symbol: base, yahoo: base + (exchange === 'BSE' ? '.BO' : '.NS'), exchange };
}

// 'A,B,C' -> parsed list (deduplicated by key). Throws ApiError BAD_INPUT.
export function parseSymbolList(text, max = 60) {
  const parts = String(text || '').split(',').map(s => s.trim()).filter(Boolean);
  if (!parts.length) throw new ApiError('BAD_INPUT', 'Give at least one symbol, e.g. symbols=RELIANCE,TCS.');
  const seen = new Map();
  for (const p of parts) {
    const s = parseSymbol(p);
    if (!s) throw new ApiError('BAD_INPUT', `"${p.slice(0, 30)}" is not a valid NSE/BSE symbol or index.`);
    if (!seen.has(s.key)) seen.set(s.key, s);
  }
  if (seen.size > max) throw new ApiError('BAD_INPUT', `At most ${max} symbols per request (got ${seen.size}).`);
  return [...seen.values()];
}

// ---------------------------------------------------------------- time and numbers

// True from 09:00 to 15:45 IST on a weekday (pre-open to the end of the closing auction). Holidays are not
// known here; on a holiday this only means a shorter CDN cache, never wrong data.
export function nseSessionNow(now = timing.now()) {
  const t = new Date(now + IST_OFFSET_S * 1000);
  const wd = t.getUTCDay(), m = t.getUTCHours() * 60 + t.getUTCMinutes();
  return wd >= 1 && wd <= 5 && m >= 540 && m <= 945;
}

// CDN cache seconds for prices: short while NSE trades (so a refresh shows a new price), longer when closed.
export function priceCache(intraday, now = timing.now()) {
  if (nseSessionNow(now)) return [20, 20];
  return intraday ? [60, 60] : [300, 600];
}

export const sleep = ms => new Promise(r => setTimeout(r, ms));

// epoch seconds -> { d:'YYYY-MM-DD', time:'HH:MM' } in IST (UTC+05:30, no DST).
export function istParts(epochSec) {
  const iso = new Date((epochSec + IST_OFFSET_S) * 1000).toISOString();
  return { d: iso.slice(0, 10), time: iso.slice(11, 16) };
}

export function istToday(now = Date.now()) {
  return istParts(Math.floor(now / 1000)).d;
}

export function addDays(iso, n) {
  const t = Date.parse(iso + 'T00:00:00Z') + n * 86400000;
  return new Date(t).toISOString().slice(0, 10);
}

// '2026-10-22' -> '22-10-2026' (the form NSE's API takes)
export const nseDate = iso => `${iso.slice(8, 10)}-${iso.slice(5, 7)}-${iso.slice(0, 4)}`;

const MONTHS = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
const pad = n => String(n).padStart(2, '0');

// '13-Feb-2026', '22-OCT-2026', '13-02-2026', '2026-02-13', '13/02/2026', '18-Feb-2026 19:06' -> '2026-02-13'
export function parseDate(text) {
  const s = String(text == null ? '' : text).trim().split(/\s+/)[0];
  if (!s || s === '-' || /^(NA|Nil)$/i.test(s)) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})[-/ ]([A-Za-z]{3})[A-Za-z]*[-/ ](\d{4})$/);
  if (m && MONTHS[m[2].toUpperCase()]) return `${m[3]}-${pad(MONTHS[m[2].toUpperCase()])}-${pad(m[1])}`;
  m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) return `${m[3]}-${pad(m[2])}-${pad(m[1])}`;
  return null;
}

// NSE "21-Oct-2026 22:44:39" (IST), ISO 8601 or RFC 822 -> ISO string in UTC, or null.
export function parseTime(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})-([A-Za-z]{3})-(\d{4})(?:\s+(\d{1,2}):(\d{2})(?::(\d{2}))?)?$/)
    || s.match(/^(\d{4})-(\d{2})-(\d{2})\s+(\d{1,2}):(\d{2})(?::(\d{2}))?$/);
  if (m) {
    let y, mo, d;
    if (/^\d{4}$/.test(m[1])) { y = m[1]; mo = m[2]; d = m[3]; }
    else { y = m[3]; mo = pad(MONTHS[m[2].toUpperCase()] || 0); d = pad(m[1]); }
    if (mo === '00') return null;
    const t = Date.parse(`${y}-${mo}-${d}T${pad(m[4] || 0)}:${m[5] || '00'}:${m[6] || '00'}+05:30`);
    return Number.isFinite(t) ? new Date(t).toISOString() : null;
  }
  const t = Date.parse(s);
  return Number.isFinite(t) ? new Date(t).toISOString() : null;
}

// '1,23,456.50' -> 123456.5; '-', '', 'NA' -> null
export function num(text) {
  if (typeof text === 'number') return Number.isFinite(text) ? text : null;
  const s = String(text == null ? '' : text).replace(/,/g, '').trim();
  if (!s || /^(-|NA|Nil|None|null)$/i.test(s)) return null;
  const v = Number(s);
  return Number.isFinite(v) ? v : null;
}

export const r2 = v => (v == null || !Number.isFinite(v) ? null : Math.round(v * 100) / 100);

// ---------------------------------------------------------------- text parsing

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', rsquo: '’', lsquo: '‘', rdquo: '”', ldquo: '“', hellip: '…', rupee: '₹' };

export function decodeEntities(s) {
  return String(s || '').replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (all, e) => {
    if (e[0] === '#') {
      const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      try { return String.fromCodePoint(cp); } catch { return all; }
    }
    const v = NAMED[e.toLowerCase()];
    return v == null ? all : v;
  });
}

// The text of the first <tag> in an XML fragment: CDATA unwrapped, entities decoded, HTML tags stripped.
export function xmlText(xml, tag) {
  const m = String(xml).match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</${tag}>`, 'i'));
  if (!m) return '';
  return cleanText(m[1]);
}

export function cleanText(raw) {
  let s = String(raw || '').replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1');
  s = decodeEntities(s);
  s = s.replace(/<[^>]+>/g, ' ');
  return decodeEntities(s).replace(/''/g, "'").replace(/\s+/g, ' ').trim();
}

export function rssItems(xml) {
  return String(xml).match(/<item\b[\s\S]*?<\/item>/gi) || [];
}

// Minimal RFC 4180 CSV -> array of rows (arrays of strings). Handles quotes, "" and CRLF.
export function parseCsv(text) {
  const s = String(text || '').replace(/^﻿/, '');
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q) {
      if (ch === '"') { if (s[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.some(x => x.trim())) rows.push(row);
      row = [];
    } else field += ch;
  }
  row.push(field);
  if (row.some(x => x.trim())) rows.push(row);
  return rows;
}

// CSV text -> { hdr:[trimmed], rows:[{hdr: trimmed value}] } (NSE headers carry leading spaces).
export function csvObjects(text) {
  const all = parseCsv(text);
  if (!all.length) return { hdr: [], rows: [] };
  const hdr = all[0].map(h => h.trim());
  const rows = all.slice(1).map(r => Object.fromEntries(hdr.map((h, i) => [h, (r[i] || '').trim()])));
  return { hdr, rows };
}

// ---------------------------------------------------------------- HTTP

// GET with a timeout. Resolves { status, text, headers } for any HTTP status; rejects on network
// failure or timeout (err.name TimeoutError / AbortError).
export async function get(url, headers, timeoutMs = FETCH_TIMEOUT_MS) {
  const r = await fetch(url, { headers, redirect: 'follow', signal: AbortSignal.timeout(timeoutMs) });
  const text = await r.text();
  return { status: r.status, text, headers: r.headers };
}

const YAHOO_HOSTS = ['https://query1.finance.yahoo.com', 'https://query2.finance.yahoo.com'];

// GET a Yahoo path on query1, then query2 on 429 / 5xx / network trouble. A 404 returns its body
// (Yahoo says why: an unknown symbol). Throws ApiError.
export async function yahoo(path) {
  let last = null, timedOut = false;
  for (const host of YAHOO_HOSTS) {
    try {
      const r = await get(host + path, { 'User-Agent': TOOL_UA, Accept: 'application/json' });
      if (r.status === 200 || r.status === 404) return r;
      last = `HTTP ${r.status}`;
      if (r.status !== 429 && r.status < 500) break;
    } catch (err) {
      if (isTimeout(err)) timedOut = true;
      last = isTimeout(err) ? 'no answer in time' : `could not connect: ${err.message || err}`;
    }
  }
  if (timedOut) throw new ApiError('TIMEOUT', `Yahoo Finance did not answer in time (${last}).`);
  throw new ApiError('UPSTREAM', `Yahoo Finance did not answer (${last} on query1 and query2). Wait a minute and try again.`);
}

// nsearchives.nseindia.com: no cookie; the browser UA first, then the compatible UA. Returns text.
export async function nseArchive(url) {
  let last = null, timedOut = false;
  for (const [n, ua] of [BROWSER_UA, TOOL_UA].entries()) {
    if (n) await sleep(timing.nsePauseMs);
    try {
      const r = await get(url, { 'User-Agent': ua, Accept: 'text/csv,text/xml,*/*' });
      if (r.status === 200 && !/^\s*<!doctype html|^\s*<html/i.test(r.text)) return r.text;
      last = r.status === 200 ? 'a web page instead of the file' : `HTTP ${r.status}`;
      if (r.status === 404) throw new ApiError('NOT_FOUND', `NSE has no file at ${url.split('/').pop()} (HTTP 404).`, 404);
    } catch (err) {
      if (err instanceof ApiError) throw err;
      if (isTimeout(err)) timedOut = true;
      last = isTimeout(err) ? 'no answer in time' : (err.message || String(err));
    }
  }
  throw nseError(last, timedOut);
}

export function nseError(last, timedOut) {
  const m = String(last || '').match(/HTTP (\d+)/);
  const status = m ? Number(m[1]) : null;
  const blocked = status === 401 || status === 403 || /web page/.test(last || '');
  const what = timedOut ? 'in time' : `(${last || 'no answer'})`;
  return new ApiError(blocked ? 'BLOCKED' : 'UPSTREAM',
    `NSE did not answer this server ${what}. NSE often refuses requests from cloud servers; try again later or run MarketLens locally.`,
    status);
}

// ---- the NSE cookie session (module level: reused across warm invocations for ~5 minutes)
// Seen 2026-12-25: www.nseindia.com answers 301 to www.nseindia.in, and an API call to .com that
// carries the .in cookies hangs until the timeout. So redirects are followed by hand, the host
// they lead to is remembered, and later calls go straight to it with its own cookies.
const NSE_HOSTS = /^https:\/\/www\.nseindia\.(?:com|in)$/;
export const nseSession = { cookies: new Map(), at: 0, host: NSE };

export function resetNseSession() { nseSession.cookies.clear(); nseSession.at = 0; }

function keepCookies(headers) {
  let list = [];
  if (headers && typeof headers.getSetCookie === 'function') list = headers.getSetCookie();
  else if (headers && typeof headers.get === 'function' && headers.get('set-cookie')) list = [headers.get('set-cookie')];
  for (const c of list) {
    const pair = String(c).split(';')[0];
    const eq = pair.indexOf('=');
    if (eq > 0) nseSession.cookies.set(pair.slice(0, eq).trim(), pair.slice(eq + 1).trim());
  }
}

const cookieHeader = () => [...nseSession.cookies].map(([k, v]) => `${k}=${v}`).join('; ');

// Puts a www.nseindia.* URL on the host NSE currently answers from.
function onNseHost(url) {
  const u = new URL(url);
  return NSE_HOSTS.test(u.origin) ? nseSession.host + u.pathname + u.search : url;
}

// GET on www.nseindia.*, following up to 3 redirects by hand within NSE's own hosts.
async function nseGet(url, headers, timeoutMs) {
  let at = onNseHost(url);
  for (let hop = 0; hop < 4; hop++) {
    const h = { ...headers, Referer: nseSession.host + '/' };
    if (nseSession.cookies.size) h.Cookie = cookieHeader();
    const r = await fetch(at, { headers: h, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    keepCookies(r.headers);
    const loc = r.headers.get('location');
    if (r.status >= 300 && r.status < 400 && loc && hop < 3) {
      const next = new URL(loc, at);
      if (!NSE_HOSTS.test(next.origin)) return { status: r.status, text: '', headers: r.headers };
      if (next.origin !== nseSession.host) { nseSession.host = next.origin; nseSession.cookies.clear(); }
      try { await r.arrayBuffer(); } catch { /* drain */ }
      at = next.href;
      continue;
    }
    return { status: r.status, text: await r.text(), headers: r.headers };
  }
  return { status: 310, text: '', headers: new Headers() };
}

async function warmNse() {
  for (const page of NSE_WARM) {
    try {
      const r = await nseGet(page, { 'User-Agent': BROWSER_UA, Accept: 'text/html,*/*', 'Accept-Language': 'en-US,en;q=0.9' }, WARM_TIMEOUT_MS);
      if (r.status === 200) break;
    } catch { /* a refusal here is not fatal: the API sometimes answers without cookies */ }
  }
  nseSession.at = Date.now();
}

// GET a www.nseindia.com/api/* URL as JSON through the cookie session. Throws ApiError BLOCKED/UPSTREAM.
export async function nseJson(url) {
  if (!nseSession.at || Date.now() - nseSession.at > COOKIE_TTL_MS) { resetNseSession(); await warmNse(); await sleep(timing.nsePauseMs); }
  let last = null, timedOut = false;
  for (const attempt of [1, 2]) {
    try {
      const r = await nseGet(url, { 'User-Agent': BROWSER_UA, Accept: 'application/json, text/plain, */*', 'Accept-Language': 'en-US,en;q=0.9' }, FETCH_TIMEOUT_MS);
      if (r.status === 200) {
        const t = r.text.trimStart();
        if (t[0] === '{' || t[0] === '[') {
          try { return JSON.parse(t); } catch { last = 'a broken JSON answer'; }
        } else last = 'a web page instead of data';
      } else last = `HTTP ${r.status}`;
      if (attempt === 1 && (r.status === 401 || r.status === 403 || r.status === 200)) {
        resetNseSession(); await sleep(timing.nsePauseMs); await warmNse(); await sleep(timing.nsePauseMs);
        continue;
      }
      if (attempt === 1 && (r.status === 429 || r.status >= 500)) { await sleep(1000); continue; }
      break;
    } catch (err) {
      timedOut = isTimeout(err);
      last = timedOut ? 'no answer in time' : (err.message || String(err));
      if (attempt === 1 && timedOut && nseSession.cookies.size) {
        // A stale or mismatched cookie set can make NSE hang: one quick retry without any.
        resetNseSession(); nseSession.at = Date.now();
        continue;
      }
      break;
    }
  }
  throw nseError(last, timedOut);
}

// Runs fn over items with at most `limit` in flight. Keeps order.
export async function pool(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  const worker = async () => { while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); } };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}
