/*
 * MarketLens live simulator: plays a day-trade plan against live ticks (or a replay of real bars) exactly the way
 * the orders would behave if you placed them yourself in Dhan, and says what you would have made or lost.
 *
 * It NEVER places an order. There is no broker order code anywhere in MarketLens: this file only reads prices.
 *
 * Fill rules (long side; a short mirrors them):
 *   - MARKET buy fills at the ask. With market depth (Dhan full packets) the order walks the 5 levels, so a big
 *     order pays more than the best ask. Without depth it fills at LTP plus `slipTicks` ticks.
 *   - STOP entry (an SL-M buy with a trigger) fires when LTP reaches the trigger and then fills like a market order,
 *     so a gap through the trigger fills at the gap price, not at the trigger.
 *   - CLOSE-ABOVE entry (india-entry's rule) waits for a completed bar (5 or 1 minute) to CLOSE above the level,
 *     then buys at market on the next price. A wick above does not count.
 *   - LIMIT entry fills only when the ask is at or under the limit (depth), or the LTP trades THROUGH it (no depth):
 *     touching a limit is not a fill, because your order may be behind others in the queue.
 *   - The stop-loss is an SL-M sell: once LTP is at or under the stop it sells at market (the bid, or LTP minus slip).
 *   - The target is a resting LIMIT sell: it fills at the target price once the bid reaches it, or the LTP trades
 *     through it when there is no depth.
 *   - Flat-by: at your flat-by time any open position is sold at market. If your flat-by is later than the broker's
 *     auto square-off, the broker squares it off at its time and charges its fee.
 *   - No new entry after `noEntryAfter`.
 * Charges are Dhan's published list (intraday brokerage ₹20 or 0.03% per executed order, whichever is lower;
 * delivery ₹0) plus the statutory ones, the same way as trading.js's Zerodha table. See dhanCharges.
 * Loaded by the page (window.LiveSim) and by the unit tests (require).
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.LiveSim = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  const r2 = x => (x == null || !isFinite(x) ? null : Math.round((+x + (x >= 0 ? 1e-9 : -1e-9)) * 100) / 100);
  const IST_MS = 5.5 * 3600 * 1000;
  const pad = n => String(n).padStart(2, '0');
  /** { d: 'YYYY-MM-DD', time: 'HH:MM:SS', hhmm, min (minutes since midnight IST) } for epoch seconds. */
  function ist(sec) {
    const z = new Date(sec * 1000 + IST_MS);
    const h = z.getUTCHours(), m = z.getUTCMinutes(), s = z.getUTCSeconds();
    return { d: z.getUTCFullYear() + '-' + pad(z.getUTCMonth() + 1) + '-' + pad(z.getUTCDate()), hhmm: pad(h) + ':' + pad(m), time: pad(h) + ':' + pad(m) + ':' + pad(s), min: h * 60 + m, sec: h * 3600 + m * 60 + s };
  }
  const hm = s => { const m = /^(\d{1,2}):(\d{2})/.exec(String(s || '')); return m ? +m[1] * 60 + +m[2] : null; };
  /** NSE tick size table (from Apr 2025), same as trading.js. */
  function tickSize(p) { if (p < 250) return 0.01; if (p < 1000) return 0.05; if (p < 5000) return 0.10; if (p < 10000) return 0.50; if (p < 20000) return 1.00; return 5.00; }
  function onGrid(p, tick, mode) {
    const t = Math.round(tick * 100), n = Math.round(p * 10000) / 100 / t;
    const k = mode === 'up' ? Math.ceil(n - 1e-9) : mode === 'down' ? Math.floor(n + 1e-9) : Math.round(n);
    return Math.round(k * t) / 100;
  }

  /* ======================================================================= charges */
  const DHAN = {
    asOf: '2026-12 (dhan.co/pricing)',
    intradayBrokeragePct: 0.0003, intradayBrokerageMax: 20, deliveryBrokerage: 0,
    autoSquareOffFee: 20,          // ₹ per order the broker squares off for you, plus GST
    gstPct: 0.18,
  };
  /**
   * dhanCharges({ buyValue, sellValue, product='MIS'|'CNC', exchange='NSE'|'BSE', orders, autoSquareOff })
   * -> { brokerage, stt, exchange, sebi, stamp, gst, squareOffFee, total }
   * Intraday brokerage min(₹20, 0.03%) per executed order (delivery ₹0); STT 0.025% on the intraday sell (0.1% both
   * sides delivery); exchange NSE 0.00297% / BSE 0.00375% plus IPFT 0.0001%; SEBI ₹10 a crore; stamp 0.003% intraday buy (0.015% delivery);
   * GST 18% on brokerage + exchange + SEBI (+ the square-off fee). `orders` = executed orders per side value, when
   * one side filled in more than one order (default one each).
   */
  /**
   * Cost schedules (rates as fractions of value). `dhan` is the default. Intraday sales of equity ETFs pay the same 0.025%
   * STT as shares (0.001% applies only to ETF delivery/BTST sales), so `etf` differs from `dhan` only on delivery.
   * `impactBps` is execution cost (spread and impact) per side, on top of the tick slippage the fill engine applies.
   */
  const SCHEDULES = {};
  SCHEDULES.dhan = { name: 'Dhan, shares (Dec 2026)', brokeragePct: 0.0003, brokerageMax: 20, deliveryBrokerage: 0, sttIntradaySell: 0.00025, sttDelivery: 0.001, sttDeliverySellOnly: false,
    exchNSE: 0.0000297, exchBSE: 0.0000375, ipft: 0.000001, sebi: 0.000001, stampIntraday: 0.00003, stampDelivery: 0.00015, gst: 0.18, autoSquareOffFee: 20, impactBps: 0 };
  SCHEDULES.etf = Object.assign({}, SCHEDULES.dhan, { name: 'Dhan, equity ETF', sttDelivery: 0.00001, sttDeliverySellOnly: true });
  SCHEDULES.flat20 = Object.assign({}, SCHEDULES.dhan, { name: 'Flat ₹20 an order', brokeragePct: 1, brokerageMax: 20 });
  SCHEDULES.stress = Object.assign({}, SCHEDULES.dhan, { name: 'Stress: Dhan + 5 bps impact a side', impactBps: 5 });
  const schedOf = s => Object.assign({}, SCHEDULES.dhan, typeof s === 'string' ? SCHEDULES[s] : (s || {}));
  function dhanCharges({ buyValue = 0, sellValue = 0, product = 'MIS', exchange = 'NSE', autoSquareOff = false, schedule } = {}) {
    const R = schedOf(schedule), intraday = String(product).toUpperCase() !== 'CNC';
    const turnover = buyValue + sellValue;
    let brokerage = 0;
    if (intraday) { for (const v of [buyValue, sellValue]) if (v > 0) brokerage += Math.min(R.brokerageMax, R.brokeragePct * v); }
    else brokerage = (buyValue > 0 ? R.deliveryBrokerage : 0) + (sellValue > 0 ? R.deliveryBrokerage : 0);
    const stt = intraday ? R.sttIntradaySell * sellValue : R.sttDelivery * (R.sttDeliverySellOnly ? sellValue : turnover);
    const exch = ((String(exchange).toUpperCase() === 'BSE' ? R.exchBSE : R.exchNSE) + R.ipft) * turnover;
    const sebi = R.sebi * turnover;
    const stamp = (intraday ? R.stampIntraday : R.stampDelivery) * buyValue;
    const sq = autoSquareOff ? R.autoSquareOffFee : 0;
    const gst = R.gst * (brokerage + exch + sebi + sq);
    const impact = R.impactBps / 1e4 * turnover;
    const total = brokerage + stt + exch + sebi + stamp + sq + gst + impact;
    return { brokerage: r2(brokerage), stt: r2(stt), exchange: r2(exch), sebi: r2(sebi), stamp: r2(stamp), squareOffFee: r2(sq), gst: r2(gst), impact: r2(impact), total: r2(total), schedule: R.name };
  }

  /* ======================================================================= bars from ticks */
  /**
   * BarBuilder(intervalMin): feed ticks { t (epoch sec), ltp, volume (the day's cumulative volume, optional) }.
   * add() returns the bars that CLOSED because of this tick (a tick in a later slot closes the open bar).
   * close(nowSec) closes the open bar once the clock has passed its end, even if no tick came.
   * Bars use trading.js's shape: { t: start sec, d, time: 'HH:MM', o, h, l, c, v }.
   */
  function BarBuilder(intervalMin = 1) {
    const step = intervalMin * 60, out = [];
    let cur = null, lastVol = null;
    function open(slot, tk) {
      const z = ist(slot);
      cur = { t: slot, d: z.d, time: z.hhmm, o: tk.ltp, h: tk.ltp, l: tk.ltp, c: tk.ltp, v: 0, ticks: 0 };
    }
    return {
      intervalMin,
      add(tk) {
        const closed = [];
        if (tk == null || tk.t == null) return closed;
        const slot = Math.floor(tk.t / step) * step;
        if (cur && slot > cur.t) { out.push(cur); closed.push(cur); cur = null; }
        if (tk.ltp == null || !isFinite(tk.ltp)) return closed;
        if (cur && slot < cur.t) return closed;                       // an old tick after a newer one: ignored
        if (!cur) open(slot, tk);
        cur.h = Math.max(cur.h, tk.ltp); cur.l = Math.min(cur.l, tk.ltp); cur.c = tk.ltp; cur.ticks++;
        if (tk.volume != null) { if (lastVol != null && tk.volume >= lastVol) cur.v += tk.volume - lastVol; lastVol = tk.volume; }
        else if (tk.ltq) cur.v += tk.ltq;
        return closed;
      },
      close(nowSec) { if (cur && nowSec >= cur.t + step) { const b = cur; out.push(b); cur = null; return [b]; } return []; },
      bars: () => out.slice(),
      forming: () => (cur ? Object.assign({}, cur) : null),
      all: () => out.concat(cur ? [cur] : []),
      /** Start from bars you already have (today's 1-minute history from the bridge), oldest first. */
      seed(bars) { (bars || []).forEach(b => { if (!out.length || b.t > out[out.length - 1].t) out.push(Object.assign({}, b)); }); },
    };
  }
  /** Roll 1-minute bars up into N-minute bars on the 09:15 grid. */
  function rollup(bars, n) {
    const by = new Map();
    for (const b of bars) {
      const z = ist(b.t), slotMin = 555 + Math.floor((z.min - 555) / n) * n;
      const key = z.d + ' ' + slotMin;
      const x = by.get(key);
      if (!x) by.set(key, { t: b.t - (z.min - slotMin) * 60 - (z.sec % 60), d: z.d, time: pad(Math.floor(slotMin / 60)) + ':' + pad(slotMin % 60), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v || 0 });
      else { x.h = Math.max(x.h, b.h); x.l = Math.min(x.l, b.l); x.c = b.c; x.v += b.v || 0; }
    }
    return [...by.values()].sort((a, b) => a.t - b.t);
  }
  /**
   * Turn bars into the ticks a replay feeds the simulator: open, then the nearer extreme, then the other, then close
   * (a rising bar goes O-L-H-C, a falling one O-H-L-C: the usual cautious guess, because the bars do not say which
   * extreme came first). Each tick is stamped inside its own bar, so bar-close rules see the right minute.
   */
  function ticksFromBars(bars, intervalMin = 1) {
    const out = [], span = intervalMin * 60;
    for (const b of bars) {
      const path = b.c >= b.o ? [b.o, b.l, b.h, b.c] : [b.o, b.h, b.l, b.c];
      path.forEach((p, i) => out.push({ t: b.t + Math.floor(i * (span - 1) / 3), ltp: p, replay: true, open: i === 0 }));
    }
    return out;
  }

  /* ======================================================================= fills */
  /** Walk the book for a market order of qty. side 'BUY' takes asks, 'SELL' takes bids. Returns { price, levels, short }. */
  function walk(depth, side, qty) {
    const key = side === 'BUY' ? 'ask' : 'bid', qk = side === 'BUY' ? 'askQty' : 'bidQty';
    let left = qty, cost = 0, used = 0, last = null;
    for (const lv of depth || []) {
      if (!(lv[key] > 0) || !(lv[qk] > 0)) continue;
      const take = Math.min(left, lv[qk]);
      cost += take * lv[key]; left -= take; used++; last = lv[key];
      if (left <= 0) break;
    }
    if (last == null) return null;
    if (left > 0) cost += left * last;                 // past the 5 visible levels: at least the last visible price
    return { price: cost / qty, levels: used, short: left > 0 ? left : 0 };
  }
  function marketFill(side, qty, tk, plan) {
    const tick = plan.tick || tickSize(tk.ltp);
    const w = tk.depth ? walk(tk.depth, side, qty) : null;
    if (w) return { price: r2(w.price), how: (side === 'BUY' ? 'ask' : 'bid') + (w.levels > 1 ? ' (walked ' + w.levels + ' depth levels)' : '') + (w.short ? ' · book showed ' + (qty - w.short) + ' of ' + qty : ''), thin: !!w.short };
    const best = side === 'BUY' ? tk.ask : tk.bid;
    if (best > 0) return { price: r2(best), how: side === 'BUY' ? 'best ask' : 'best bid' };
    const slip = (plan.slipTicks == null ? 1 : plan.slipTicks) * tick;
    return { price: r2(onGrid(side === 'BUY' ? tk.ltp + slip : tk.ltp - slip, tick, side === 'BUY' ? 'up' : 'down')), how: 'LTP ' + (side === 'BUY' ? '+' : '-') + ' ' + (plan.slipTicks == null ? 1 : plan.slipTicks) + ' tick slippage (no depth)' };
  }

  /* ======================================================================= one simulated trade */
  /**
   * createTrade(plan) -> trade. plan: { id, symbol, side 'BUY' (long) | 'SELL' (short), qty,
   *   entry: { type: 'market'|'stop'|'limit'|'close-above', price (trigger / limit / level), intervalMin (close-above: 5 or 1) },
   *   stop, target, flatBy 'HH:MM' (default 15:10), squareOff 'HH:MM' (broker auto square-off, default 15:15),
   *   noEntryAfter 'HH:MM' (default 14:45), tick, slipTicks (default 1), product 'MIS', exchange 'NSE', note }
   */
  function createTrade(plan) {
    const p = Object.assign({ side: 'BUY', flatBy: '15:10', squareOff: '15:15', noEntryAfter: '14:45', slipTicks: 1, product: 'MIS', exchange: 'NSE' }, plan);
    p.entry = Object.assign({ type: 'market' }, plan.entry || {});
    const errs = [];
    if (!(p.qty > 0) || p.qty !== Math.floor(p.qty)) errs.push('quantity must be a whole number above 0');
    const long = p.side === 'BUY';
    if (p.stop != null && p.target != null && (long ? !(p.stop < p.target) : !(p.stop > p.target))) errs.push(long ? 'the stop must be under the target' : 'for a short the stop must be above the target');
    if (p.entry.type !== 'market' && !(p.entry.price > 0)) errs.push('a ' + p.entry.type + ' entry needs a price');
    if (p.entry.price > 0 && p.stop != null && (long ? p.stop >= p.entry.price : p.stop <= p.entry.price)) errs.push('the stop is on the wrong side of the entry');
    if (errs.length) throw new Error('Plan refused: ' + errs.join('; '));
    return { plan: p, state: 'waiting', events: [], fill: null, exit: null, lastTick: null, mae: 0, mfe: 0, bars: p.entry.type === 'close-above' ? BarBuilder(p.entry.intervalMin || 5) : null, pendingMarket: false };
  }
  function ev(tr, tk, type, text, price) { const z = ist(tk.t); const e = { t: tk.t, time: z.time, type, text, price: price == null ? null : r2(price) }; tr.events.push(e); return e; }
  const money = x => '₹' + (Math.round(x * 100) / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

  function enter(tr, tk, why) {
    const p = tr.plan, f = marketFill(p.side, p.qty, tk, p);
    tr.state = 'open'; tr.fill = { t: tk.t, price: f.price, how: f.how };
    return [ev(tr, tk, 'entry', (p.side === 'BUY' ? 'Bought ' : 'Sold short ') + p.qty + ' ' + p.symbol + ' at ' + money(f.price) + ' (' + f.how + ') · ' + why, f.price)];
  }
  function leave(tr, tk, type, price, how) {
    const p = tr.plan, long = p.side === 'BUY';
    tr.state = 'closed'; tr.exit = { t: tk.t, price: r2(price), how, type };
    const words = { stop: 'Stop-loss hit', target: 'Target hit', flat: 'Flat-by time', squareoff: 'Broker auto square-off', manual: 'Closed by you' }[type];
    return [ev(tr, tk, type, words + ': ' + (long ? 'sold ' : 'bought back ') + p.qty + ' at ' + money(price) + ' (' + how + ')', price)];
  }

  /**
   * step(trade, tick) -> events (also appended to trade.events). tick: { t (epoch sec, required), ltp, bid, ask, depth, volume }.
   * A tick without ltp is a clock beat: it closes bars and runs the time rules (flat-by, no-entry-after).
   */
  function step(tr, tk) {
    const p = tr.plan, long = p.side === 'BUY', out = [];
    if (!tk || tk.t == null || tr.state === 'closed' || tr.state === 'expired' || tr.state === 'cancelled') return out;
    if (tr.lastTick && tk.t < tr.lastTick.t) return out;          // out of order: ignored
    const z = ist(tk.t), hasPx = tk.ltp != null && isFinite(tk.ltp);
    const flatM = hm(p.flatBy), sqM = hm(p.squareOff), noEntryM = hm(p.noEntryAfter);
    const exitAt = Math.min(flatM == null ? 9999 : flatM, sqM == null ? 9999 : sqM);
    const prevLtp = tr.lastTick && tr.lastTick.ltp;               // for a replay: the price just before this tick
    if (hasPx) tr.lastTick = { t: tk.t, ltp: tk.ltp, bid: tk.bid, ask: tk.ask, depth: tk.depth };
    else tr.lastTick = Object.assign({}, tr.lastTick || {}, { t: tk.t });
    const px = tr.lastTick;

    if (tr.state === 'waiting') {
      if (z.min >= noEntryM || z.min >= exitAt) { tr.state = 'expired'; out.push(ev(tr, tk, 'expired', 'No entry by ' + p.noEntryAfter + ' IST: the plan lapsed, nothing was bought.')); return out; }
      const e = p.entry;
      if (e.type === 'close-above') {
        const closed = hasPx ? tr.bars.add(tk) : tr.bars.close(tk.t);
        for (const b of closed) {
          const z2 = ist(b.t);
          if (z2.min < 555 + (e.orMinutes || 0)) continue;
          if (long ? b.c > e.price : b.c < e.price) { tr.pendingMarket = true; out.push(ev(tr, tk, 'trigger', 'The ' + b.time + ' bar closed at ' + money(b.c) + (long ? ' above ' : ' below ') + money(e.price) + ': entry signal, buying at market now.', b.c)); break; }
        }
        if (tr.pendingMarket && hasPx) { tr.pendingMarket = false; out.push(...enter(tr, tk, 'after the bar closed')); }
      } else if (hasPx) {
        if (e.type === 'market') out.push(...enter(tr, tk, 'market order'));
        else if (e.type === 'stop') {
          if (long ? tk.ltp >= e.price : tk.ltp <= e.price) { out.push(ev(tr, tk, 'trigger', 'LTP ' + money(tk.ltp) + ' reached the trigger ' + money(e.price) + '.', tk.ltp)); out.push(...enter(tr, tk, 'SL-M entry triggered')); }
        } else if (e.type === 'limit') {
          const book = long ? (tk.ask > 0 ? tk.ask <= e.price : tk.ltp < e.price) : (tk.bid > 0 ? tk.bid >= e.price : tk.ltp > e.price);
          if (book) {
            const best = long ? (tk.ask > 0 ? Math.min(tk.ask, e.price) : Math.min(tk.ltp, e.price)) : (tk.bid > 0 ? Math.max(tk.bid, e.price) : Math.max(tk.ltp, e.price));
            tr.state = 'open'; tr.fill = { t: tk.t, price: r2(best), how: 'limit ' + money(e.price) };
            out.push(ev(tr, tk, 'entry', (long ? 'Bought ' : 'Sold short ') + p.qty + ' ' + p.symbol + ' at ' + money(best) + ' (limit order filled)', best));
          }
        }
      }
      if (tr.state !== 'open') return out;
    }

    if (tr.state === 'open') {
      if (hasPx && tr.fill) {
        const move = long ? tk.ltp - tr.fill.price : tr.fill.price - tk.ltp;
        tr.mfe = Math.max(tr.mfe, move); tr.mae = Math.min(tr.mae, move);
      }
      // time exits first: at flat-by (yours) or the broker's square-off, whichever is earlier
      if (z.min >= exitAt) {
        if (!px || px.ltp == null) return out;
        const broker = sqM != null && (flatM == null || flatM > sqM);
        const f = marketFill(long ? 'SELL' : 'BUY', p.qty, px, p);
        out.push(...leave(tr, tk, broker ? 'squareoff' : 'flat', f.price, f.how));
        tr.exit.autoSquareOff = broker;
        return out;
      }
      if (!hasPx) return out;
      if (p.stop != null && (long ? tk.ltp <= p.stop : tk.ltp >= p.stop)) {
        let f = marketFill(long ? 'SELL' : 'BUY', p.qty, tk, p);
        // In a replay the price walks through the bar, so a stop crossed inside the bar fills at the stop (plus slippage),
        // not at the bar's low or high. Only a bar that opens past the stop fills at the gapped price.
        if (tk.replay && !tk.open && prevLtp != null && (long ? prevLtp > p.stop : prevLtp < p.stop)) {
          const tick = p.tick || tickSize(p.stop), slip = (p.slipTicks != null ? p.slipTicks : 1) * tick;
          f = { price: onGrid(long ? p.stop - slip : p.stop + slip, tick, long ? 'down' : 'up'), how: 'stop price' + (slip ? ' with ' + (p.slipTicks != null ? p.slipTicks : 1) + ' tick slippage' : '') };
        }
        out.push(...leave(tr, tk, 'stop', f.price, 'SL-M at ' + money(p.stop) + ', filled at the ' + f.how + (Math.abs(f.price - p.stop) >= (p.tick || tickSize(p.stop)) * 2 ? ': slipped past the stop' : '')));
        return out;
      }
      if (p.target != null) {
        const hit = long ? (tk.bid > 0 ? tk.bid >= p.target : tk.ltp > p.target) : (tk.ask > 0 ? tk.ask <= p.target : tk.ltp < p.target);
        if (hit) { out.push(...leave(tr, tk, 'target', p.target, 'limit at ' + money(p.target))); return out; }
      }
    }
    return out;
  }
  /** Close an open trade by hand at the current price (what "I would exit now" means). */
  function closeNow(tr) {
    if (tr.state !== 'open' || !tr.lastTick || tr.lastTick.ltp == null) return [];
    const p = tr.plan, f = marketFill(p.side === 'BUY' ? 'SELL' : 'BUY', p.qty, tr.lastTick, p);
    return leave(tr, tr.lastTick, 'manual', f.price, f.how);
  }
  function cancel(tr) { if (tr.state === 'waiting') { tr.state = 'cancelled'; if (tr.lastTick) ev(tr, tr.lastTick, 'cancelled', 'Plan cancelled before entry.'); } }

  /**
   * result(trade) -> { state, qty, entry, exit, mark, gross, charges, net, perShare, rMultiple, riskInr, maeInr, mfeInr, minutes, exitType }
   * An open trade is marked at the price you could sell at now (bid, or LTP) and the charges assume you exit there.
   */
  function result(tr) {
    const p = tr.plan, long = p.side === 'BUY';
    const out = { state: tr.state, symbol: p.symbol, side: p.side, qty: p.qty, entry: tr.fill ? tr.fill.price : null, exit: tr.exit ? tr.exit.price : null, exitType: tr.exit ? tr.exit.type : null };
    if (!tr.fill) return Object.assign(out, { gross: 0, charges: 0, net: 0 });
    let exitPx = tr.exit ? tr.exit.price : null;
    if (exitPx == null && tr.lastTick && tr.lastTick.ltp != null) exitPx = long ? (tr.lastTick.bid > 0 ? tr.lastTick.bid : tr.lastTick.ltp) : (tr.lastTick.ask > 0 ? tr.lastTick.ask : tr.lastTick.ltp);
    out.mark = exitPx;
    const buy = long ? tr.fill.price : exitPx, sell = long ? exitPx : tr.fill.price;
    const perShare = r2(sell - buy);
    const gross = r2(perShare * p.qty);
    const ch = dhanCharges({ buyValue: buy * p.qty, sellValue: sell * p.qty, product: p.product, exchange: p.exchange, autoSquareOff: !!(tr.exit && tr.exit.autoSquareOff), schedule: p.schedule });
    const riskPs = p.stop != null ? Math.abs(tr.fill.price - p.stop) : null;
    return Object.assign(out, { perShare, gross, chargeDetail: ch, charges: ch.total, net: r2(gross - ch.total),
      riskInr: riskPs != null ? r2(riskPs * p.qty) : null, rMultiple: riskPs ? r2(perShare / riskPs) : null,
      maeInr: r2(tr.mae * p.qty), mfeInr: r2(tr.mfe * p.qty), minutes: Math.round(((tr.exit ? tr.exit.t : (tr.lastTick ? tr.lastTick.t : tr.fill.t)) - tr.fill.t) / 60) });
  }

  /* ======================================================================= the orders to type into Dhan */
  /** What you would type into Dhan yourself to make this trade, step by step. */
  function dhanSteps(plan) {
    const p = Object.assign({ side: 'BUY', flatBy: '15:10' }, plan), long = p.side === 'BUY', e = p.entry || { type: 'market' };
    const S = long ? 'BUY' : 'SELL', X = long ? 'SELL' : 'BUY';
    const steps = [];
    if (e.type === 'close-above') steps.push('Watch the ' + (e.intervalMin || 5) + '-minute chart. Only when a bar CLOSES ' + (long ? 'above ' : 'below ') + money(e.price) + ', place a ' + S + ' order: ' + p.symbol + ', qty ' + p.qty + ', product INTRADAY, order type MARKET.');
    else if (e.type === 'stop') steps.push('Place a ' + S + ' order now: ' + p.symbol + ', qty ' + p.qty + ', product INTRADAY, order type SL-M, trigger ' + money(e.price) + '. It waits and buys at market once the price reaches the trigger.');
    else if (e.type === 'limit') steps.push('Place a ' + S + ' order: ' + p.symbol + ', qty ' + p.qty + ', product INTRADAY, order type LIMIT, price ' + money(e.price) + '.');
    else steps.push('Place a ' + S + ' order: ' + p.symbol + ', qty ' + p.qty + ', product INTRADAY, order type MARKET.');
    if (p.stop != null) steps.push('As soon as it fills, place the stop-loss: ' + X + ' ' + p.qty + ', INTRADAY, SL-M, trigger ' + money(p.stop) + '.');
    if (p.target != null) steps.push('And the target: ' + X + ' ' + p.qty + ', INTRADAY, LIMIT, price ' + money(p.target) + '. When one of the two fills, cancel the other at once.');
    steps.push('Or do steps 2 and 3 in one go with a Dhan Super Order (entry, target and stop-loss legs; check the leg prices before you send it).');
    steps.push('If neither has filled by ' + p.flatBy + ' IST, exit at market yourself. Do not leave it for the broker\'s auto square-off: it costs ₹' + DHAN.autoSquareOffFee + ' + GST per order.');
    return steps;
  }

  /* ======================================================================= the coach: what to do right now */
  /**
   * coach({ T, bars1m (today's 1-minute bars, oldest first), ltp, nowSec, cfg: { budget, maxLoss, maxPositionPct, maxOrder,
   *   cashBufferPct, minRR, targetR, stopMode, orMinutes, interval: 5|1, flatBy, noEntryAfter }, symbol, cas })
   * Runs the opening-range breakout rules (trading.js entryCheck, exitPlan, sizePosition: the india-* skills) on the live bars
   * and says, in plain words, what to do now. Returns { state, headline, detail[], plan (a createTrade plan, or null), ec, ex, size }.
   * It names a setup that matches the rules; it is not a recommendation.
   */
  function coach(o) {
    const T = o.T, cfg = Object.assign({ budget: 50000, maxLoss: 500, maxPositionPct: 75, maxOrder: 40000, cashBufferPct: 10, minRR: 1, targetR: 2, stopMode: 'mid', orMinutes: 15, interval: 5, flatBy: '15:10', noEntryAfter: '14:45' }, o.cfg || {});
    const now = new Date(o.nowSec * 1000), day = ist(o.nowSec).d;
    const bars = cfg.interval === 1 ? o.bars1m : rollup(o.bars1m || [], cfg.interval);
    let ec;
    try { ec = T.entryCheck(bars, { setup: 'orb', orMinutes: cfg.orMinutes, intervalMin: cfg.interval, now, day, noEntriesAfter: cfg.noEntryAfter, cas: o.cas !== false }); }
    catch (e) { return { state: 'error', headline: 'Could not read the setup: ' + e.message, detail: [], plan: null }; }
    const base = { ec, state: ec.status };
    if (ec.status === 'closed' || ec.status === 'not-open') return Object.assign(base, { headline: ec.status === 'closed' ? 'NSE is closed today. Nothing to do; use Replay to practise on a past session.' : 'Not open yet. NSE opens at 09:15 and the ' + cfg.orMinutes + '-minute opening range forms first. Wait.', detail: ec.lines || [], plan: null });
    if (ec.status === 'forming') return Object.assign(base, { headline: 'WAIT. The opening range is still forming (' + ec.reason + '). Do nothing yet.', detail: ec.lines || [], plan: null });
    if (!ec.or) return Object.assign(base, { headline: 'No bars yet for the opening range. Wait for prices.', detail: ec.lines || [], plan: null });
    const tick = tickSize(ec.or.high);
    const level = ec.or.high;
    const clean = a => a.map(x => String(x).replace(/\.+$/, '')).join('; ');
    if (ec.status === 'triggered' && ec.minutesSince > cfg.interval) return Object.assign(base, { state: 'late', headline: 'LATE. The breakout confirmed at ' + ec.trigger.timeLabel + ' (' + ec.minutesSince + ' min ago). Chasing it now is a different, worse trade: skip it, or plan a new trade at today\'s price.', detail: ec.lines || [], plan: null });
    const entryRef = ec.trigger ? (o.ltp || ec.trigger.price) : onGrid(level + tick, tick, 'up');
    const ex = T.exitPlan({ entry: entryRef, or: { high: ec.or.high, low: ec.or.low }, stopMode: cfg.stopMode, targetR: cfg.targetR, day, cas: o.cas !== false, flatBy: cfg.flatBy });
    if (!ex.ok) return Object.assign(base, { ex, state: 'skip', headline: 'SKIP. Setup found but the exit plan is refused: ' + clean(ex.errors) + '.', detail: ec.lines || [], plan: null });
    const size = T.sizePosition({ entry: entryRef, stop: ex.stop, target: ex.target, budget: cfg.budget, cash: cfg.budget, maxLossPerTrade: cfg.maxLoss, maxPositionPct: cfg.maxPositionPct, maxOrder: cfg.maxOrder, cashBufferPct: cfg.cashBufferPct, minRewardRisk: cfg.minRR, product: 'MIS', symbol: o.symbol });
    if (!size.ok || !(size.qty > 0)) return Object.assign(base, { ex, size, state: 'skip', headline: 'SKIP. Setup found but no position fits your limits: ' + (size.refusal ? clean([size.refusal]) : clean(size.errors) || 'size is 0') + '.', detail: ec.lines || [], plan: null });
    const plan = { symbol: o.symbol, side: 'BUY', qty: size.qty, stop: ex.stop, target: ex.target, flatBy: cfg.flatBy, noEntryAfter: cfg.noEntryAfter, tick,
      entry: ec.trigger ? { type: 'market' } : { type: 'close-above', price: level, intervalMin: cfg.interval, orMinutes: cfg.orMinutes } };
    const lossTxt = money(size.lossAtStop), gainTxt = money(size.gainAtTarget);
    if (ec.status === 'triggered') {
      return Object.assign(base, { ex, size, plan, state: 'go',
        headline: 'GO, if you take it: ' + o.symbol + ' closed above the range high ' + money(level) + ' at ' + ec.trigger.timeLabel + '. Buy ' + size.qty + ' at market, stop ' + money(ex.stop) + ', target ' + money(ex.target) + '.',
        detail: ['Risk at the stop ' + lossTxt + ' (charges included); gain at the target ' + gainTxt + ' after charges.'].concat(dhanSteps(plan)) });
    }
    if (ec.status === 'expired') return Object.assign(base, { ex, size, headline: 'DONE for today on this stock: no close above ' + money(level) + ' by ' + cfg.noEntryAfter + '. No trade.', detail: ec.lines || [], plan: null });
    const dist = o.ltp ? r2(level - o.ltp) : null;
    return Object.assign(base, { ex, size, plan, state: 'armed',
      headline: 'GET READY. Trigger: a ' + cfg.interval + '-minute bar closing above ' + money(level) + (dist != null ? ' (' + (dist > 0 ? money(dist) + ' away' : 'price is above it now: wait for the bar to CLOSE') + ')' : '') + '. Then buy ' + size.qty + ', stop ' + money(ex.stop) + ', target ' + money(ex.target) + '.',
      detail: ['If it triggers: risk ' + lossTxt + ' at the stop, ' + gainTxt + ' at the target, after Dhan charges.'].concat(dhanSteps(plan)) });
  }

  return { DHAN, SCHEDULES, dhanCharges, BarBuilder, rollup, ticksFromBars, walk, createTrade, step, closeNow, cancel, result, dhanSteps, coach, ist, tickSize, onGrid };
});
