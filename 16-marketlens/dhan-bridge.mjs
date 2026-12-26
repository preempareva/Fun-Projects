#!/usr/bin/env node
/*
 * MarketLens Dhan bridge: real-time Dhan prices for the Live sim screen, run on YOUR computer.
 *
 *   node 16-marketlens/dhan-bridge.mjs            real Dhan data (needs your client id and access token)
 *   node 16-marketlens/dhan-bridge.mjs --mock     made-up ticks, to try the screen with no Dhan account
 *   options: --port 8790
 *
 * Credentials: environment variables DHAN_CLIENT_ID and DHAN_ACCESS_TOKEN, or the file
 * 16-marketlens/.dhan.local.json  { "clientId": "...", "accessToken": "..." }  (git ignores it).
 * Make the token on web.dhan.co > Profile > Trading & Data APIs (it lasts 24 hours; Dhan's Data API plan is needed).
 *
 * What it does: holds ONE Dhan Live Market Feed connection, parses the binary packets (dhan-feed.js) and passes the
 * prices to the browser on http://127.0.0.1 only. The token never leaves this process: the page gets prices, never
 * the token. It READS market data and nothing else: there is no order, position or funds call in this file, and the
 * unit tests check that it stays that way.
 *
 * Endpoints (GET only):
 *   /health                       mode, connection state, last tick time, the last error
 *   /resolve?symbols=A,B          NSE symbol -> Dhan security id (from Dhan's instrument list, cached a day)
 *   /stream?symbols=A,B           Server-Sent Events: one "tick" event per price update
 *   /intraday?symbol=A&interval=1&from=YYYY-MM-DD&to=YYYY-MM-DD    Dhan 1/5/15-minute bars (to is exclusive)
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const F = require('./dhan-feed.js');

const args = process.argv.slice(2);
const arg = (k, d) => { const i = args.indexOf(k); return i >= 0 && args[i + 1] ? args[i + 1] : d; };
const MOCK = args.includes('--mock');
const PORT = +arg('--port', process.env.DHAN_BRIDGE_PORT || 8790);
const CACHE = path.join(HERE, '.dhan-cache');
const ALLOWED = [/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/, /^https:\/\/preem-projects\.vercel\.app$/];
const INDEXES = { NIFTY50: { securityId: '13', segment: 'IDX_I', instrument: 'INDEX', name: 'NIFTY 50', tick: 0.05 }, NIFTY: { securityId: '13', segment: 'IDX_I', instrument: 'INDEX', name: 'NIFTY 50', tick: 0.05 }, BANKNIFTY: { securityId: '25', segment: 'IDX_I', instrument: 'INDEX', name: 'NIFTY BANK', tick: 0.05 } };

function loadCreds() {
  let id = process.env.DHAN_CLIENT_ID, tok = process.env.DHAN_ACCESS_TOKEN;
  const file = path.join(HERE, '.dhan.local.json');
  if ((!id || !tok) && fs.existsSync(file)) {
    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); id = id || j.clientId; tok = tok || j.accessToken; }
    catch (e) { throw new Error('.dhan.local.json is not valid JSON: ' + e.message); }
  }
  return { clientId: id ? String(id).trim() : '', accessToken: tok ? String(tok).trim() : '' };
}
const creds = MOCK ? { clientId: 'MOCK', accessToken: '' } : loadCreds();
if (!MOCK && (!creds.clientId || !creds.accessToken)) {
  console.error('No Dhan credentials. Set DHAN_CLIENT_ID and DHAN_ACCESS_TOKEN, or create 16-marketlens/.dhan.local.json\n  { "clientId": "1000000001", "accessToken": "eyJ..." }\nOr run with --mock to try the screen with made-up prices.');
  process.exit(2);
}
/** Never print the token: every message passes through this. */
const scrub = s => (creds.accessToken ? String(s).split(creds.accessToken).join('<token>') : String(s));
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), scrub(a.join(' ')));

const state = { mode: MOCK ? 'mock' : 'dhan', connected: false, lastTickAt: null, error: '', fatal: false, attempts: 0, everConnected: false, startedAt: Date.now() };

/* ---------------- instruments: NSE symbol -> security id ---------------- */
let instruments = null;
const buildInstrumentMap = F.buildInstrumentMap;
async function getInstruments() {
  if (instruments) return instruments;
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, 'nse-eq-instruments.txt');
  if (fs.existsSync(file) && Date.now() - fs.statSync(file).mtimeMs < 864e5) { instruments = buildInstrumentMap(fs.readFileSync(file, 'utf8')); return instruments; }
  let text = null, lastErr = null;
  for (const url of ['https://api.dhan.co/v2/instrument/NSE_EQ', 'https://images.dhan.co/api-data/api-scrip-master.csv']) {
    try { const r = await fetch(url, { signal: AbortSignal.timeout(60000) }); if (!r.ok) throw new Error('HTTP ' + r.status); text = await r.text(); buildInstrumentMap(text); break; }
    catch (e) { lastErr = e; text = null; }
  }
  if (!text) throw new Error('Could not download Dhan\'s instrument list: ' + (lastErr && lastErr.message));
  fs.writeFileSync(file, text);
  instruments = buildInstrumentMap(text);
  return instruments;
}
async function resolve(sym) {
  sym = String(sym || '').trim().toUpperCase().replace(/\.NS$/, '');
  if (INDEXES[sym]) return Object.assign({ symbol: sym }, INDEXES[sym]);
  if (MOCK) return { symbol: sym, securityId: String(mockId(sym)), segment: 'NSE_EQ', instrument: 'EQUITY', name: sym + ' (MOCK)', tick: null };
  const m = (await getInstruments())[sym];
  if (!m) throw new Error(sym + ' is not an NSE equity in Dhan\'s instrument list');
  return Object.assign({ symbol: sym }, m);
}

/* ---------------- Dhan REST (rate-limited: Data APIs allow 5 a second) ---------------- */
let restChain = Promise.resolve();
function dhanPost(url, body) {
  const run = async () => {
    const r = await fetch(url, { method: 'POST', signal: AbortSignal.timeout(20000), headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'access-token': creds.accessToken, 'client-id': creds.clientId }, body: JSON.stringify(body) });
    const text = await r.text(); let j = null; try { j = JSON.parse(text); } catch (e) { /* not JSON */ }
    if (!r.ok) throw new Error('Dhan ' + r.status + ': ' + scrub((j && (j.errorMessage || j.message || j.errorCode)) || text.slice(0, 200)));
    return j;
  };
  const p = restChain.then(run, run);
  restChain = p.then(() => new Promise(r => setTimeout(r, 250)), () => new Promise(r => setTimeout(r, 250)));
  return p;
}
async function intraday(sym, interval, from, to) {
  const ins = await resolve(sym);
  if (MOCK) return { bars: mockBars(sym, interval, from), source: 'MOCK ' + interval + '-minute bars (made up, not real)' };
  const j = await dhanPost('https://api.dhan.co/v2/charts/intraday', { securityId: ins.securityId, exchangeSegment: ins.segment, instrument: ins.instrument, interval: String(interval), oi: 'false', fromDate: from, toDate: to });
  const ts = (j && j.timestamp) || [];
  const bars = ts.map((t, i) => ({ t: +t, o: +j.open[i], h: +j.high[i], l: +j.low[i], c: +j.close[i], v: +(j.volume ? j.volume[i] : 0) }));
  return { bars, source: 'Dhan ' + interval + '-minute bars (exchange data)' };
}

/* ---------------- the live feed ---------------- */
const clients = new Set();                   // { res, syms:Set }
const bySec = new Map();                     // 'NSE_EQ:2885' -> { symbol, ins, last }
let ws = null, wsSubscribed = new Set(), reconnectTimer = null;
const keyOf = (seg, id) => seg + ':' + id;
function wanted() { const s = new Set(); clients.forEach(c => c.syms.forEach(x => s.add(x))); return s; }
function broadcast(sym, data, event = 'tick') {
  const line = 'event: ' + event + '\ndata: ' + JSON.stringify(data) + '\n\n';
  clients.forEach(c => { if (!sym || c.syms.has(sym)) c.res.write(line); });
}
function statusPush() { broadcast(null, health(), 'status'); }
function onPacket(p) {
  const rec = bySec.get(keyOf(p.segment, p.securityId)); if (!rec) return;
  const last = rec.last = rec.last || { symbol: rec.symbol };
  if (p.kind === 'prevClose') { last.prevClose = p.prevClose; return; }
  if (p.kind === 'disconnect') return;
  if (p.ltp == null) return;
  Object.assign(last, { t: p.ltt || Math.floor(Date.now() / 1000), ltp: p.ltp, ltq: p.ltq, atp: p.atp, volume: p.volume, open: p.open, high: p.high, low: p.low, bid: p.bid, ask: p.ask, depth: p.depth, totalBuyQty: p.totalBuyQty, totalSellQty: p.totalSellQty, recvAt: Date.now(), kind: p.kind });
  state.lastTickAt = Date.now();
  broadcast(rec.symbol, last);
}
function syncSubs() {
  const want = new Set([...wanted()].map(s => { const r = [...bySec.values()].find(x => x.symbol === s); return r ? keyOf(r.ins.segment, r.ins.securityId) : null; }).filter(Boolean));
  const add = [...want].filter(k => !wsSubscribed.has(k)), drop = [...wsSubscribed].filter(k => !want.has(k));
  if (MOCK) { wsSubscribed = want; return; }
  if (!ws || ws.readyState !== 1) return;
  const toList = keys => keys.map(k => { const [segment, securityId] = k.split(':'); return { segment, securityId }; });
  if (add.length) F.subscribeMessages(toList(add), 'full').forEach(m => ws.send(JSON.stringify(m)));
  if (drop.length) F.subscribeMessages(toList(drop), 'full', true).forEach(m => ws.send(JSON.stringify(m)));
  wsSubscribed = want;
}
function connect() {
  if (MOCK || state.fatal || ws) return;
  if (!wanted().size) return;                // connect only when a page is listening
  state.attempts++;
  log('Connecting to the Dhan feed (attempt ' + state.attempts + ')');
  ws = new WebSocket(F.feedUrl(creds.accessToken, creds.clientId));
  ws.binaryType = 'arraybuffer';
  ws.onopen = () => { state.connected = true; state.everConnected = true; state.attempts = 0; state.error = ''; wsSubscribed = new Set(); log('Dhan feed connected'); syncSubs(); statusPush(); };
  ws.onmessage = ev => {
    if (typeof ev.data === 'string') return;
    for (const p of F.parse(ev.data, Math.floor(Date.now() / 1000))) {
      if (p.kind === 'disconnect') {
        state.error = 'Dhan closed the feed: ' + (F.DISCONNECT[p.reason] || 'code ' + p.reason);
        if ([806, 807, 808, 809, 810].includes(p.reason)) state.fatal = true;
        log(state.error);
      } else onPacket(p);
    }
  };
  ws.onerror = e => { state.error = 'Feed error: ' + scrub((e && e.message) || 'connection failed'); };
  ws.onclose = ev => {
    state.connected = false; ws = null; wsSubscribed = new Set();
    if (!state.error) state.error = 'Feed closed (' + (ev.code || '?') + ')';
    log(state.error);
    statusPush();
    // Dhan blocks an IP after repeated bad attempts: give up after 5 failures that never connected
    if (!state.everConnected && state.attempts >= 5) { state.fatal = true; state.error += '. Gave up after 5 tries: check the client id, the token and your Data API plan, then restart the bridge.'; return; }
    if (state.fatal) return;
    const wait = Math.min(60000, 2000 * 2 ** Math.min(state.attempts, 5));
    clearTimeout(reconnectTimer); reconnectTimer = setTimeout(connect, wait);
  };
}

/* ---------------- the mock market (made-up prices, labelled MOCK everywhere) ---------------- */
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
function rng(seed) { let a = seed >>> 0; return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const mockId = sym => 100000 + (hash(sym) % 800000);
const mockBase = sym => sym === 'NIFTY50' || sym === 'NIFTY' ? 24000 : sym === 'BANKNIFTY' ? 52000 : 100 + (hash(sym) % 3900);
const mockPx = {};
function mockBars(sym, interval, from) {
  const day = from || new Date(Date.now() + 19800000).toISOString().slice(0, 10);
  const r = rng(hash(sym + day + interval)), out = [];
  const t0 = Date.parse(day + 'T03:45:00Z') / 1000, endT = Math.min(t0 + 375 * 60, Math.floor(Date.now() / 1000));
  let x = mockBase(sym);
  for (let t = t0; t + interval * 60 <= endT; t += interval * 60) {
    const o = x, c = Math.max(1, o * (1 + (r() - 0.48) * 0.004 * Math.sqrt(interval)));
    const h = Math.max(o, c) * (1 + r() * 0.0015), l = Math.min(o, c) * (1 - r() * 0.0015);
    out.push({ t, o: +o.toFixed(2), h: +h.toFixed(2), l: +l.toFixed(2), c: +c.toFixed(2), v: Math.round(5000 + r() * 40000) });
    x = c;
  }
  return out;
}
function mockTick() {
  const now = Math.floor(Date.now() / 1000);
  for (const rec of bySec.values()) {
    if (!wanted().has(rec.symbol)) continue;
    const r = rng(hash(rec.symbol) ^ now ^ Math.floor(Math.random() * 1e6));
    const prev = mockPx[rec.symbol] || { ltp: mockBase(rec.symbol), vol: 0, hi: mockBase(rec.symbol), lo: mockBase(rec.symbol) };
    const ltp = +Math.max(1, prev.ltp * (1 + (r() - 0.5) * 0.0012)).toFixed(2), tick = ltp < 250 ? 0.01 : ltp < 1000 ? 0.05 : 0.1;
    const depth = [0, 1, 2, 3, 4].map(i => ({ bid: +(ltp - tick * (i + 1)).toFixed(2), ask: +(ltp + tick * (i + 1)).toFixed(2), bidQty: Math.round(50 + r() * 900), askQty: Math.round(50 + r() * 900), bidOrders: 1 + Math.round(r() * 9), askOrders: 1 + Math.round(r() * 9) }));
    const vol = prev.vol + Math.round(r() * 500);
    mockPx[rec.symbol] = { ltp, vol, hi: Math.max(prev.hi, ltp), lo: Math.min(prev.lo, ltp) };
    // through the real encoder and parser, so the mock exercises the same byte layout as Dhan's feed
    const buf = F.encode({ kind: 'full', segment: rec.ins.segment === 'IDX_I' ? 'NSE_EQ' : rec.ins.segment, securityId: rec.ins.securityId, ltp, ltq: 10, ltt: now, atp: ltp, volume: vol, open: mockBase(rec.symbol), high: Math.max(prev.hi, ltp), low: Math.min(prev.lo, ltp), depth });
    F.parse(buf, now).forEach(p => { p.segment = rec.ins.segment; onPacket(p); });
  }
}
if (MOCK) setInterval(mockTick, 400);

/* ---------------- http ---------------- */
function health() {
  return { ok: true, mode: state.mode, connected: MOCK ? true : state.connected, lastTickAt: state.lastTickAt, error: state.error, fatal: state.fatal, symbols: [...wanted()], listeners: clients.size, since: state.startedAt, noOrders: 'This bridge reads prices only. It has no order, position or funds call.' };
}
function cors(req, res) {
  const o = req.headers.origin;
  if (o && ALLOWED.some(r => r.test(o))) { res.setHeader('Access-Control-Allow-Origin', o); res.setHeader('Vary', 'Origin'); res.setHeader('Access-Control-Allow-Private-Network', 'true'); res.setHeader('Access-Control-Allow-Methods', 'GET'); }
  return !o || ALLOWED.some(r => r.test(o));
}
const json = (res, code, body) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(body)); };
const symsOf = q => [...new Set(String(q || '').split(',').map(s => s.trim().toUpperCase().replace(/\.NS$/, '')).filter(s => /^[A-Z0-9&_-]{1,20}$/.test(s)))].slice(0, 50);

const server = http.createServer(async (req, res) => {
  const okOrigin = cors(req, res);
  if (req.method === 'OPTIONS') { res.writeHead(okOrigin ? 204 : 403); return res.end(); }
  if (!okOrigin) return json(res, 403, { ok: false, error: 'This origin may not read the bridge.' });
  if (req.method !== 'GET') return json(res, 405, { ok: false, error: 'GET only: the bridge reads prices and never sends orders.' });
  const u = new URL(req.url, 'http://127.0.0.1');
  try {
    if (u.pathname === '/health') return json(res, 200, health());
    if (u.pathname === '/resolve') {
      const items = {}, errors = {};
      for (const s of symsOf(u.searchParams.get('symbols'))) { try { items[s] = await resolve(s); } catch (e) { errors[s] = e.message; } }
      return json(res, 200, { ok: true, items, errors });
    }
    if (u.pathname === '/intraday') {
      const sym = symsOf(u.searchParams.get('symbol'))[0]; if (!sym) return json(res, 400, { ok: false, error: 'symbol is needed' });
      const interval = ['1', '5', '15', '25', '60'].includes(u.searchParams.get('interval')) ? +u.searchParams.get('interval') : 1;
      const day = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get('from') || '') ? u.searchParams.get('from') : new Date(Date.now() + 19800000).toISOString().slice(0, 10);
      const to = /^\d{4}-\d{2}-\d{2}$/.test(u.searchParams.get('to') || '') ? u.searchParams.get('to') : new Date(Date.parse(day + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);
      const r = await intraday(sym, interval, day, to);
      return json(res, 200, Object.assign({ ok: true, symbol: sym, interval, from: day, to, mock: MOCK }, r));
    }
    if (u.pathname === '/stream') {
      const syms = symsOf(u.searchParams.get('symbols')); if (!syms.length) return json(res, 400, { ok: false, error: 'symbols is needed' });
      const resolved = [], errors = {};
      for (const s of syms) { try { const ins = await resolve(s); bySec.set(keyOf(ins.segment, ins.securityId), bySec.get(keyOf(ins.segment, ins.securityId)) || { symbol: s, ins, last: null }); resolved.push(s); } catch (e) { errors[s] = e.message; } }
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      const c = { res, syms: new Set(resolved) }; clients.add(c);
      res.write('retry: 3000\n\n');
      res.write('event: hello\ndata: ' + JSON.stringify({ mode: state.mode, symbols: resolved, errors, instruments: Object.fromEntries(resolved.map(s => { const r = [...bySec.values()].find(x => x.symbol === s); return [s, { securityId: r.ins.securityId, segment: r.ins.segment, tick: r.ins.tick, name: r.ins.name }]; })) }) + '\n\n');
      resolved.forEach(s => { const r = [...bySec.values()].find(x => x.symbol === s); if (r && r.last && r.last.ltp != null) res.write('event: tick\ndata: ' + JSON.stringify(r.last) + '\n\n'); });
      const beat = setInterval(() => res.write('event: status\ndata: ' + JSON.stringify(health()) + '\n\n'), 5000);
      req.on('close', () => { clearInterval(beat); clients.delete(c); syncSubs(); });
      if (MOCK) syncSubs(); else if (ws) syncSubs(); else connect();
      return;
    }
    json(res, 404, { ok: false, error: 'Unknown path. Try /health, /resolve, /stream or /intraday.' });
  } catch (e) { json(res, 502, { ok: false, error: scrub(e.message || String(e)) }); }
});
server.listen(PORT, '127.0.0.1', () => {
  log('MarketLens Dhan bridge on http://127.0.0.1:' + PORT + ' (' + (MOCK ? 'MOCK prices, made up' : 'Dhan client ' + creds.clientId) + ').');
  log('Open MarketLens > Day trade > Live sim. Reads prices only; never places an order. Ctrl+C to stop.');
});
