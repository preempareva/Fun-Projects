/*
 * DhanHQ v2 Live Market Feed: the binary packet parser, the subscribe messages and test encoders.
 * Byte layouts are copied from Dhan's own docs (docs.dhanhq.co, "Live Market Feed" and "Annexure"):
 *   - every response starts with an 8-byte header: [0] feed response code (uint8), [1-2] message length
 *     (int16), [3] exchange segment (uint8), [4-7] security id (int32). Little endian throughout.
 *   - code 2 Ticker: [8-11] LTP float32, [12-15] LTT int32 (epoch seconds).
 *   - code 6 Prev Close: [8-11] previous close float32, [12-15] previous OI int32.
 *   - code 4 Quote: LTP, LTQ int16, LTT, ATP, volume, total sell qty, total buy qty, day open, close, high, low.
 *   - code 5 OI: [8-11] open interest int32.
 *   - code 8 Full: as Quote but OI, OI high, OI low come before open/close/high/low, then 5 depth levels of
 *     20 bytes: bid qty int32, ask qty int32, bid orders int16, ask orders int16, bid price float32, ask price float32.
 *   - code 50 Disconnect: [8-9] reason code int16.
 *   - code 1 Index and code 7 Market Status are listed in the annexure without a layout. An index packet is read
 *     like a ticker (LTP and LTT) when it is long enough; a market status packet is passed on as the header only.
 * Loaded by the bridge (node), the unit tests (require) and the page (window.DhanFeed). It places no orders.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.DhanFeed = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const SEGMENTS = { IDX_I: 0, NSE_EQ: 1, NSE_FNO: 2, BSE_EQ: 4, MCX_COMM: 5, BSE_FNO: 8 };
  const SEGMENT_NAME = Object.fromEntries(Object.entries(SEGMENTS).map(([k, v]) => [v, k]));
  const REQUEST = { CONNECT: 11, DISCONNECT: 12, SUB_TICKER: 15, UNSUB_TICKER: 16, SUB_QUOTE: 17, UNSUB_QUOTE: 18, SUB_FULL: 21, UNSUB_FULL: 22 };
  const RESPONSE = { 1: 'index', 2: 'ticker', 4: 'quote', 5: 'oi', 6: 'prevClose', 7: 'marketStatus', 8: 'full', 50: 'disconnect' };
  const MODE_SUB = { ticker: REQUEST.SUB_TICKER, quote: REQUEST.SUB_QUOTE, full: REQUEST.SUB_FULL };
  const IST_SEC = 19800;

  /** float32 prices carry binary noise (1402.3 arrives as 1402.300048828125): back to the paisa. */
  const px = x => Math.round(x * 100) / 100;

  /**
   * Dhan's LTT is documented as epoch seconds; some accounts see it shifted by +5:30 (IST written as if UTC).
   * Given the packet's LTT and the machine's clock, return true UTC epoch seconds.
   */
  function fixEpoch(ltt, nowSec) {
    if (!ltt) return ltt;
    if (nowSec != null && Math.abs(ltt - IST_SEC - nowSec) < Math.abs(ltt - nowSec) && Math.abs(ltt - IST_SEC - nowSec) < 4 * 3600) return ltt - IST_SEC;
    return ltt;
  }

  function view(buf) {
    if (buf instanceof DataView) return buf;
    if (buf instanceof ArrayBuffer) return new DataView(buf);
    if (ArrayBuffer.isView(buf)) return new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    throw new Error('DhanFeed.parse needs an ArrayBuffer, a typed array or a Buffer');
  }

  /** Parse ONE packet starting at `off`. Returns { packet, next } (next = offset of the following packet). */
  function parseAt(dv, off, nowSec) {
    if (dv.byteLength - off < 8) return { packet: null, next: dv.byteLength };
    const code = dv.getUint8(off), len = dv.getInt16(off + 1, true), seg = dv.getUint8(off + 3), id = dv.getInt32(off + 4, true);
    const kind = RESPONSE[code] || 'unknown';
    const p = { kind, code, segment: SEGMENT_NAME[seg] || String(seg), securityId: String(id) };
    const has = n => dv.byteLength - off >= n;
    const f32 = o => px(dv.getFloat32(off + o, true)), i32 = o => dv.getInt32(off + o, true), i16 = o => dv.getInt16(off + o, true);
    let size = 8;
    if ((code === 2 || code === 1) && has(16)) { p.ltp = f32(8); p.ltt = fixEpoch(i32(12), nowSec); size = 16; }
    else if (code === 6 && has(16)) { p.prevClose = f32(8); p.prevOi = i32(12); size = 16; }
    else if (code === 5 && has(12)) { p.oi = i32(8); size = 12; }
    else if (code === 4 && has(50)) {
      Object.assign(p, { ltp: f32(8), ltq: i16(12), ltt: fixEpoch(i32(14), nowSec), atp: f32(18), volume: i32(22), totalSellQty: i32(26), totalBuyQty: i32(30), open: f32(34), close: f32(38), high: f32(42), low: f32(46) });
      size = 50;
    } else if (code === 8 && has(162)) {
      Object.assign(p, { ltp: f32(8), ltq: i16(12), ltt: fixEpoch(i32(14), nowSec), atp: f32(18), volume: i32(22), totalSellQty: i32(26), totalBuyQty: i32(30), oi: i32(34), oiHigh: i32(38), oiLow: i32(42), open: f32(46), close: f32(50), high: f32(54), low: f32(58) });
      p.depth = [];
      for (let i = 0; i < 5; i++) {
        const b = 62 + i * 20;
        p.depth.push({ bidQty: i32(b), askQty: i32(b + 4), bidOrders: i16(b + 8), askOrders: i16(b + 10), bid: f32(b + 12), ask: f32(b + 16) });
      }
      p.bid = p.depth[0].bid; p.ask = p.depth[0].ask;
      size = 162;
    } else if (code === 50 && has(10)) { p.reason = i16(8); size = 10; }
    // the header's length, when it is sane, says where the next packet starts (several can share one message)
    const next = len >= size && off + len <= dv.byteLength ? off + len : off + size;
    return { packet: p, next };
  }

  /** Parse one WebSocket message (which may hold several packets) into an array of packets. */
  function parse(buf, nowSec) {
    const dv = view(buf), out = [];
    let off = 0;
    while (off < dv.byteLength) {
      const r = parseAt(dv, off, nowSec);
      if (r.packet) out.push(r.packet);
      if (r.next <= off) break;
      off = r.next;
    }
    return out;
  }

  /** The JSON subscribe messages for a list of { segment, securityId }: at most 100 instruments per message. */
  function subscribeMessages(list, mode = 'full', unsubscribe = false) {
    const code = MODE_SUB[mode]; if (!code) throw new Error('mode must be ticker, quote or full');
    const msgs = [];
    for (let i = 0; i < list.length; i += 100) {
      const part = list.slice(i, i + 100);
      msgs.push({ RequestCode: unsubscribe ? code + 1 : code, InstrumentCount: part.length, InstrumentList: part.map(x => ({ ExchangeSegment: x.segment, SecurityId: String(x.securityId) })) });
    }
    return msgs;
  }
  const feedUrl = (token, clientId) => 'wss://api-feed.dhan.co?version=2&token=' + encodeURIComponent(token) + '&clientId=' + encodeURIComponent(clientId) + '&authType=2';

  /* ---------- encoders: the same layouts written out, for the mock feed and the tests ---------- */
  function header(dv, code, len, segment, securityId) {
    dv.setUint8(0, code); dv.setInt16(1, len, true); dv.setUint8(3, SEGMENTS[segment] != null ? SEGMENTS[segment] : +segment); dv.setInt32(4, +securityId, true);
  }
  function encode(p) {
    let dv;
    const mk = n => { dv = new DataView(new ArrayBuffer(n)); return dv; };
    if (p.kind === 'ticker' || p.kind === 'index') { mk(16); header(dv, p.kind === 'index' ? 1 : 2, 16, p.segment, p.securityId); dv.setFloat32(8, p.ltp, true); dv.setInt32(12, p.ltt, true); }
    else if (p.kind === 'prevClose') { mk(16); header(dv, 6, 16, p.segment, p.securityId); dv.setFloat32(8, p.prevClose, true); dv.setInt32(12, p.prevOi || 0, true); }
    else if (p.kind === 'oi') { mk(12); header(dv, 5, 12, p.segment, p.securityId); dv.setInt32(8, p.oi, true); }
    else if (p.kind === 'quote') {
      mk(50); header(dv, 4, 50, p.segment, p.securityId);
      dv.setFloat32(8, p.ltp, true); dv.setInt16(12, p.ltq || 0, true); dv.setInt32(14, p.ltt, true); dv.setFloat32(18, p.atp || p.ltp, true); dv.setInt32(22, p.volume || 0, true);
      dv.setInt32(26, p.totalSellQty || 0, true); dv.setInt32(30, p.totalBuyQty || 0, true); dv.setFloat32(34, p.open || p.ltp, true); dv.setFloat32(38, p.close || 0, true); dv.setFloat32(42, p.high || p.ltp, true); dv.setFloat32(46, p.low || p.ltp, true);
    } else if (p.kind === 'full') {
      mk(162); header(dv, 8, 162, p.segment, p.securityId);
      dv.setFloat32(8, p.ltp, true); dv.setInt16(12, p.ltq || 0, true); dv.setInt32(14, p.ltt, true); dv.setFloat32(18, p.atp || p.ltp, true); dv.setInt32(22, p.volume || 0, true);
      dv.setInt32(26, p.totalSellQty || 0, true); dv.setInt32(30, p.totalBuyQty || 0, true); dv.setInt32(34, p.oi || 0, true); dv.setInt32(38, p.oiHigh || 0, true); dv.setInt32(42, p.oiLow || 0, true);
      dv.setFloat32(46, p.open || p.ltp, true); dv.setFloat32(50, p.close || 0, true); dv.setFloat32(54, p.high || p.ltp, true); dv.setFloat32(58, p.low || p.ltp, true);
      (p.depth || []).slice(0, 5).forEach((d, i) => {
        const b = 62 + i * 20;
        dv.setInt32(b, d.bidQty || 0, true); dv.setInt32(b + 4, d.askQty || 0, true); dv.setInt16(b + 8, d.bidOrders || 0, true); dv.setInt16(b + 10, d.askOrders || 0, true); dv.setFloat32(b + 12, d.bid || 0, true); dv.setFloat32(b + 16, d.ask || 0, true);
      });
    } else if (p.kind === 'disconnect') { mk(10); header(dv, 50, 10, p.segment || 'NSE_EQ', p.securityId || 0); dv.setInt16(8, p.reason, true); }
    else throw new Error('cannot encode ' + p.kind);
    return new Uint8Array(dv.buffer);
  }
  const concat = parts => { const n = parts.reduce((a, x) => a + x.length, 0), out = new Uint8Array(n); let o = 0; parts.forEach(x => { out.set(x, o); o += x.length; }); return out; };

  /* ---------- Dhan instrument list (CSV): NSE symbol -> security id ---------- */
  function parseCsv(text) {
    const lines = text.split(/\r?\n/).filter(Boolean);
    const split = l => { const out = []; let cur = '', q = false; for (let i = 0; i < l.length; i++) { const c = l[i]; if (q) { if (c === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c; } else if (c === '"') q = true; else if (c === ',') { out.push(cur); cur = ''; } else cur += c; } out.push(cur); return out; };
    const head = split(lines[0]).map(h => h.trim().toUpperCase());
    return { head, rows: lines.slice(1).map(split) };
  }
  /** Build the NSE equity map from either Dhan CSV (detailed or compact column names). */
  function buildInstrumentMap(text) {
    const { head, rows } = parseCsv(text);
    const col = (...names) => names.map(n => head.indexOf(n)).find(i => i >= 0);
    const iId = head.findIndex(h => /SECURITY_ID$/.test(h) && !/UNDERLYING/.test(h));
    const iEx = col('EXCH_ID', 'SEM_EXM_EXCH_ID'), iSeg = col('SEGMENT', 'SEM_SEGMENT'), iSym = col('UNDERLYING_SYMBOL', 'SEM_TRADING_SYMBOL', 'SYMBOL_NAME', 'SM_SYMBOL_NAME');
    const iInst = col('INSTRUMENT', 'SEM_INSTRUMENT_NAME'), iSer = col('SERIES', 'SEM_SERIES'), iTick = col('TICK_SIZE', 'SEM_TICK_SIZE'), iName = col('DISPLAY_NAME', 'SEM_CUSTOM_SYMBOL', 'SYMBOL_NAME');
    if (iId < 0 || iSym == null) throw new Error('Dhan instrument list: no security id or symbol column (got ' + head.slice(0, 12).join(',') + ')');
    const map = {};
    for (const r of rows) {
      if (iEx != null && r[iEx] !== 'NSE') continue;
      if (iSeg != null && r[iSeg] !== 'E') continue;
      if (iInst != null && r[iInst] && r[iInst] !== 'EQUITY') continue;
      const sym = String(r[iSym] || '').trim().toUpperCase(); if (!sym) continue;
      const series = iSer != null ? r[iSer] : 'EQ';
      if (map[sym] && map[sym].series === 'EQ') continue;          // prefer the EQ series when a symbol has several
      let tick = iTick != null ? +r[iTick] : null; if (tick > 1 && tick % 1 === 0) tick = tick / 100;   // some lists give paise
      map[sym] = { securityId: String(r[iId]).trim(), segment: 'NSE_EQ', instrument: 'EQUITY', series, tick: tick > 0 ? tick : null, name: iName != null ? r[iName] : sym };
    }
    return map;
  }

  /** Disconnect reasons Dhan documents (Annexure, Data API errors). */
  const DISCONNECT = { 800: 'Dhan internal server error', 804: 'Too many instruments requested', 805: 'Too many requests or connections (more than 5 feeds: the oldest is closed)', 806: 'Data APIs not subscribed on this Dhan account', 807: 'Access token expired: make a new one on web.dhan.co', 808: 'Authentication failed: check the client id and access token', 809: 'Access token invalid', 810: 'Client id invalid', 813: 'Invalid security id', 814: 'Invalid request' };

  return { SEGMENTS, SEGMENT_NAME, REQUEST, RESPONSE, DISCONNECT, parse, subscribeMessages, buildInstrumentMap, parseCsv, feedUrl, encode, concat, fixEpoch, px };
});
