/*
 * MarketLens "Live sim" screen: real-time Dhan prices (through dhan-bridge.mjs on this computer) or a replay of a real
 * past session, the coach that says what the day-trade rules would have you do right now, and a simulator that plays
 * each plan on every tick the way your own orders in Dhan would fill. It shows what WOULD happen if you placed the
 * orders yourself. It never places an order: there is no broker order code in MarketLens.
 * app.js draws it through window.MLViews.livesim(ctx, element).
 */
(function () {
  'use strict';
  const S = window.LiveSim;
  const DEFAULT_BRIDGE = 'http://127.0.0.1:8790';
  const st = {
    source: 'replay',            // 'live' (Dhan bridge) | 'replay'
    es: null, health: null, bridgeErr: '', connecting: false,
    syms: [], focus: null, sym: {},                 // sym[X] = { builder, quote, coach, coachAt, seeded, source, sample }
    trades: [], shadow: true, shadowed: {},
    replay: { day: '', speed: 60, playing: false, clock: null, ticks: [], i: 0, loading: false, error: '', source: '', sample: false, raf: 0, lastWall: 0 },
    beat: 0, paintQueued: false, ctx: null, form: { side: 'BUY', type: 'close-above', price: '', qty: '', stop: '', target: '' },
  };
  const pad = n => String(n).padStart(2, '0');
  const nowSec = () => (st.source === 'replay' ? st.replay.clock : Math.floor(Date.now() / 1000));
  const cfgOf = ctx => { const r = ctx.s.dayRisk || {}; return { budget: r.budget, maxLoss: r.max_loss_per_trade_inr, maxPositionPct: r.max_position_pct, maxOrder: r.max_order_inr, cashBufferPct: r.cash_buffer_pct, minRR: r.min_reward_risk, targetR: 2, stopMode: 'mid', orMinutes: 15, interval: 5, flatBy: ctx.s.liveSim.flatBy || '15:10', noEntryAfter: '14:45' }; };
  function store(ctx) {
    const s = ctx.s;
    if (!s.liveSim) s.liveSim = { bridge: DEFAULT_BRIDGE, symbols: '', history: [], flatBy: '15:10', squareOff: '15:15', slipTicks: 1 };
    return s.liveSim;
  }

  /* ---------------- per-symbol state and ticks ---------------- */
  function symState(x) { return st.sym[x] || (st.sym[x] = { builder: S.BarBuilder(1), quote: null, coach: null, coachAt: 0, seeded: false }); }
  function onTick(x, tk) {
    const ss = symState(x);
    const closed = ss.builder.add(tk);
    if (tk.ltp != null) ss.quote = Object.assign({}, ss.quote, tk);
    st.trades.filter(t => t.plan.symbol === x).forEach(t => S.step(t, tk));
    if (closed.length || !ss.coach || nowSec() - ss.coachAt >= 15) runCoach(x);
    queuePaint();
  }
  function beat() {               // the clock: closes bars and runs the time rules even when a stock does not trade
    const t = nowSec(); if (t == null) return;
    st.syms.forEach(x => { const ss = symState(x); if (ss.builder.close(t).length) runCoach(x); });
    st.trades.forEach(tr => S.step(tr, { t }));
    queuePaint();
  }
  function runCoach(x) {
    const ctx = st.ctx; if (!ctx) return;
    const ss = symState(x), t = nowSec(); if (t == null) return;
    ss.coachAt = t;
    ss.coach = S.coach({ T: ctx.T, symbol: x, bars1m: ss.builder.bars(), ltp: ss.quote && ss.quote.ltp, nowSec: t, cfg: cfgOf(ctx) });
    if (st.shadow && ss.coach.plan && (ss.coach.state === 'armed' || ss.coach.state === 'go') && !st.shadowed[x + ':' + S.ist(t).d]) {
      st.shadowed[x + ':' + S.ist(t).d] = true;
      addTrade(Object.assign({}, ss.coach.plan, { note: 'Shadow: the rules\' plan, as the coach said it at ' + S.ist(t).hhmm }), true);
    }
  }
  function addTrade(plan, quiet) {
    const ls = store(st.ctx);
    const tr = S.createTrade(Object.assign({ id: 'sim-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), squareOff: ls.squareOff, slipTicks: +ls.slipTicks }, plan));
    st.trades.push(tr);
    const q = symState(plan.symbol).quote; if (q && q.t) S.step(tr, Object.assign({}, q, { t: Math.max(q.t, nowSec() || q.t) }));
    if (!quiet) FP.toast('Simulating ' + plan.symbol + ': nothing is sent to Dhan.', 3500);
    queuePaint();
    return tr;
  }

  /* ---------------- live: the Dhan bridge ---------------- */
  async function bridgeGet(ctx, p) {
    const base = store(ctx).bridge.replace(/\/+$/, '');
    const r = await fetch(base + p, { signal: AbortSignal.timeout(p.startsWith('/intraday') ? 30000 : 6000) });
    const j = await r.json().catch(() => null);
    if (!j || !j.ok) throw new Error((j && j.error) || 'HTTP ' + r.status);
    return j;
  }
  async function connect(ctx) {
    disconnect();
    st.connecting = true; st.bridgeErr = ''; ctx.render();
    try {
      st.health = await bridgeGet(ctx, '/health');
      const today = ctx.T.ist(new Date()).day;
      for (const x of st.syms) {               // today's bars first, so the opening range is known even if you start late
        const ss = symState(x);
        if (!ss.seeded) {
          try { const b = await bridgeGet(ctx, '/intraday?symbol=' + encodeURIComponent(x) + '&interval=1&from=' + today); ss.builder.seed(b.bars); ss.source = b.source; ss.seeded = true; }
          catch (e) { ss.source = 'today\'s bars could not load: ' + e.message; }
        }
      }
      const es = new EventSource(store(ctx).bridge.replace(/\/+$/, '') + '/stream?symbols=' + encodeURIComponent(st.syms.join(',')));
      st.es = es;
      es.addEventListener('hello', e => { const h = JSON.parse(e.data); if (Object.keys(h.errors || {}).length) st.bridgeErr = Object.entries(h.errors).map(([k, v]) => k + ': ' + v).join('; '); queuePaint(); });
      es.addEventListener('status', e => { st.health = JSON.parse(e.data); queuePaint(); });
      es.addEventListener('tick', e => { const tk = JSON.parse(e.data); onTick(tk.symbol, tk); });
      es.onerror = () => { st.bridgeErr = 'Lost the bridge: is dhan-bridge.mjs still running? Retrying…'; queuePaint(); };
      clearInterval(st.beat); st.beat = setInterval(beat, 1000);
      st.syms.forEach(runCoach);
    } catch (e) { st.bridgeErr = 'The bridge did not answer at ' + store(ctx).bridge + ' (' + e.message + '). Start it on this computer: see the steps below.'; }
    st.connecting = false; ctx.render();
  }
  function disconnect() { if (st.es) { st.es.close(); st.es = null; } clearInterval(st.beat); st.beat = 0; }

  /* ---------------- replay: a real past session, tick by tick ---------------- */
  async function loadReplay(ctx) {
    const rp = st.replay, { L, T } = ctx;
    stopReplay(); rp.loading = true; rp.finished = false; rp.error = ''; rp.ticks = []; rp.i = 0; st.trades = []; st.shadowed = {}; st.sym = {};
    ctx.render();
    try {
      const day = rp.day || T.marketStatus(new Date(), { extraHolidays: L.holidays }).lastSession;
      rp.day = day;
      let all = [], src = '', sample = false, bridgeOk = false;
      try { await bridgeGet(ctx, '/health'); bridgeOk = true; } catch (e) { /* no bridge: Yahoo or SAMPLE */ }
      for (const x of st.syms) {
        let bars = null, interval = 1;
        if (bridgeOk) {
          try { const b = await bridgeGet(ctx, '/intraday?symbol=' + encodeURIComponent(x) + '&interval=1&from=' + day); bars = b.bars; src = b.source; sample = !!b.mock; } catch (e) { rp.error = x + ': ' + e.message; }
        }
        if (!bars || !bars.length) {
          const r = ctx.LIVE ? await L.intraday(x, { interval: '1m', range: '5d' }).catch(() => L.intraday(x, { interval: '5m', range: '5d' })) : await L.intraday(x, { interval: '5m', range: '5d' });
          bars = (r.bars || []).filter(b => S.ist(b.t).d === day && b.c != null);
          interval = r.source && /1m/.test(r.source) ? 1 : 5; src = r.source; sample = !!r.sample;
          if (!bars.length && r.bars && r.bars.length) {                                     // that day is not in the data: take the latest day it has
            const last = S.ist(r.bars[r.bars.length - 1].t).d; rp.day = last; bars = r.bars.filter(b => S.ist(b.t).d === last && b.c != null);
          }
        }
        if (!bars.length) { rp.error = (rp.error ? rp.error + '; ' : '') + 'no bars for ' + x; continue; }
        all = all.concat(S.ticksFromBars(bars, interval).map(t => Object.assign(t, { symbol: x })));
      }
      if (!all.length) throw new Error(rp.error || 'No bars came back for that day.');
      all.sort((a, b) => a.t - b.t);
      rp.ticks = all; rp.source = src; rp.sample = sample;
      rp.clock = S.ist(all[0].t).min >= 555 ? Date.parse(rp.day + 'T09:15:00+05:30') / 1000 : all[0].t;
    } catch (e) { rp.error = e.message; }
    rp.loading = false; ctx.render();
  }
  function stepReplay(toSec) {
    const rp = st.replay;
    while (rp.i < rp.ticks.length && rp.ticks[rp.i].t <= toSec) { const tk = rp.ticks[rp.i++]; rp.clock = tk.t; onTick(tk.symbol, tk); }
    rp.clock = toSec; beat();
    if (!rp.finished && rp.i >= rp.ticks.length && toSec >= Date.parse(rp.day + 'T15:31:00+05:30') / 1000) { rp.finished = true; stopReplay(); finishSession(st.ctx, 'replay ' + rp.day); }
  }
  function playReplay() {
    const rp = st.replay; if (!rp.ticks.length) return;
    rp.playing = true; rp.lastWall = performance.now();
    const loop = now => {
      if (!rp.playing) return;
      const dt = (now - rp.lastWall) / 1000; rp.lastWall = now;
      stepReplay(rp.clock + Math.max(1, Math.round(dt * rp.speed)));
      rp.raf = requestAnimationFrame(loop);
    };
    rp.raf = requestAnimationFrame(loop);
  }
  function stopReplay() { const rp = st.replay; rp.playing = false; cancelAnimationFrame(rp.raf); }

  function finishSession(ctx, label) {
    const done = st.trades.filter(t => t.fill);
    if (!done.length) return;
    const ls = store(ctx), rows = done.map(t => Object.assign(S.result(t), { note: t.plan.note || '', events: t.events.map(e => e.time + ' ' + e.text) }));
    ls.history.unshift({ at: new Date().toISOString(), label, mode: st.source === 'live' ? (st.health && st.health.mode) || 'dhan' : (st.replay.sample ? 'sample replay' : 'replay'), net: Math.round(rows.reduce((a, r) => a + (r.net || 0), 0) * 100) / 100, trades: rows });
    ls.history = ls.history.slice(0, 60);
    ctx.save();
    if (ctx.view === 'livesim') ctx.softRender();
  }

  /* ---------------- drawing ---------------- */
  function queuePaint() { if (st.paintQueued) return; st.paintQueued = true; setTimeout(() => { st.paintQueued = false; paint(); }, 250); }
  function chart(ctx, x) {
    const ss = symState(x), bars = S.rollup(ss.builder.all().filter(b => S.ist(b.t).d === S.ist(nowSec() || b.t).d), 5);
    if (bars.length < 2) return '<div class="empty">Waiting for prices for ' + ctx.E(x) + '…</div>';
    const W = 760, H = 230, P = 40;
    const tr = st.trades.filter(t => t.plan.symbol === x);
    const lines = [];
    const or = ss.coach && ss.coach.ec && ss.coach.ec.or;
    if (or) lines.push({ v: or.high, c: 'var(--s3, #d29922)', l: 'range high' }, { v: or.low, c: 'var(--muted, #888)', l: 'range low' });
    tr.filter(t => t.state !== 'cancelled' && t.state !== 'expired').forEach(t => { if (t.plan.stop) lines.push({ v: t.plan.stop, c: 'var(--down, #e5534b)', l: 'stop' }); if (t.plan.target) lines.push({ v: t.plan.target, c: 'var(--up, #3fb950)', l: 'target' }); });
    const vals = bars.flatMap(b => [b.h, b.l]).concat(lines.map(l => l.v));
    let lo = Math.min(...vals), hi = Math.max(...vals); if (hi - lo < 0.01) { hi += 1; lo -= 1; }
    const t0 = Date.parse(S.ist(bars[0].t).d + 'T09:15:00+05:30') / 1000, t1 = t0 + 375 * 60;
    const X = t => P + (t - t0) / (t1 - t0) * (W - P - 8), Y = v => 8 + (hi - v) / (hi - lo) * (H - 28);
    const bw = Math.max(2, (W - P) / 75 * 0.7);
    let svg = '<svg viewBox="0 0 ' + W + ' ' + H + '" class="ls-chart" role="img" aria-label="' + ctx.E(x) + ' 5-minute chart">';
    [hi, (hi + lo) / 2, lo].forEach(v => { svg += '<text x="2" y="' + (Y(v) + 4) + '" font-size="10" fill="currentColor" opacity=".6">' + v.toFixed(2) + '</text>'; });
    ['09:15', '11:00', '13:00', '15:30'].forEach(h => { const t = Date.parse(S.ist(bars[0].t).d + 'T' + h + ':00+05:30') / 1000; svg += '<text x="' + X(t) + '" y="' + (H - 4) + '" font-size="10" fill="currentColor" opacity=".6" text-anchor="middle">' + h + '</text>'; });
    lines.forEach(l => { svg += '<line x1="' + P + '" x2="' + (W - 8) + '" y1="' + Y(l.v) + '" y2="' + Y(l.v) + '" stroke="' + l.c + '" stroke-dasharray="4 3" stroke-width="1"/><text x="' + (W - 10) + '" y="' + (Y(l.v) - 3) + '" font-size="10" fill="' + l.c + '" text-anchor="end">' + ctx.E(l.l) + ' ' + l.v.toFixed(2) + '</text>'; });
    bars.forEach(b => { const up = b.c >= b.o, c = up ? 'var(--up, #3fb950)' : 'var(--down, #e5534b)'; svg += '<line x1="' + X(b.t) + '" x2="' + X(b.t) + '" y1="' + Y(b.h) + '" y2="' + Y(b.l) + '" stroke="' + c + '"/><rect x="' + (X(b.t) - bw / 2) + '" width="' + bw + '" y="' + Y(Math.max(b.o, b.c)) + '" height="' + Math.max(1, Math.abs(Y(b.o) - Y(b.c))) + '" fill="' + c + '"/>'; });
    tr.forEach(t => {
      if (t.fill) svg += '<circle cx="' + X(t.fill.t) + '" cy="' + Y(t.fill.price) + '" r="5" fill="none" stroke="var(--accent, #338ced)" stroke-width="2"><title>Entry ' + t.fill.price + '</title></circle>';
      if (t.exit) svg += '<rect x="' + (X(t.exit.t) - 4) + '" y="' + (Y(t.exit.price) - 4) + '" width="8" height="8" fill="none" stroke="var(--accent, #338ced)" stroke-width="2"><title>' + t.exit.type + ' ' + t.exit.price + '</title></rect>';
    });
    return svg + '</svg>';
  }
  const pnl = (ctx, v) => '<b class="' + (v > 0 ? 'up' : v < 0 ? 'down' : '') + '">' + (v > 0 ? '+' : '') + ctx.money(v) + '</b>';
  const pillOf = s => ({ skip: ['SKIP', 'muted'], go: ['GO', 'ok'], armed: ['GET READY', 'warn'], late: ['LATE', 'blocked'], forming: ['WAIT', 'muted'], waiting: ['WATCH', 'muted'], expired: ['DONE', 'muted'], closed: ['CLOSED', 'muted'], 'not-open': ['NOT OPEN', 'muted'] })[s] || [String(s || '…').toUpperCase(), 'muted'];

  function paint() {
    const ctx = st.ctx; if (!ctx || ctx.view !== 'livesim') return;
    const el = document.getElementById('ls-live'); if (!el) return;
    const { E } = ctx, t = nowSec();
    const clock = t ? S.ist(t) : null;
    let h = '';
    // the clock and the source
    if (st.source === 'replay') {
      const rp = st.replay;
      h += '<p class="small muted src">' + (rp.sample ? '<span class="tag-sample">SAMPLE</span> ' : '<span class="tag-live">REAL BARS</span> ') + E(rp.source || '') + (clock ? ' · replay clock <b>' + E(clock.time) + ' IST</b> on ' + E(ctx.niceDate(rp.day)) : '') + ' · ' + (rp.playing ? 'playing at ' + rp.speed + 'x' : 'paused') + '. Bars are replayed as open, low/high, close ticks inside each bar: an estimate of the path, not the real tick order.</p>';
    } else {
      const hl = st.health, age = hl && hl.lastTickAt ? Math.round((Date.now() - hl.lastTickAt) / 1000) : null;
      h += '<p class="small muted src">' + (hl && hl.mode === 'mock' ? '<span class="tag-sample">MOCK</span> made-up prices from the bridge\'s --mock mode' : '<span class="tag-live">LIVE</span> Dhan Live Market Feed (real time, exchange data)') + (hl ? ' · ' + (hl.connected ? 'connected' : 'not connected') + (age != null ? ' · last tick ' + age + ' s ago' : '') : '') + (hl && hl.error ? ' · <span class="down">' + E(hl.error) + '</span>' : '') + (clock ? ' · ' + E(clock.time) + ' IST' : '') + '</p>';
    }
    if (st.bridgeErr) h += '<div class="empty err-box">' + E(st.bridgeErr) + '</div>';
    // the watch list
    h += '<div class="table-wrap"><table class="tbl" id="ls-watch"><thead><tr><th>Stock</th><th class="num">LTP ₹</th><th class="num">Bid / ask</th><th>Rules say</th><th></th></tr></thead><tbody>' +
      st.syms.map(x => {
        const ss = symState(x), q = ss.quote || {}, c = ss.coach, pl = pillOf(c && c.state);
        return '<tr class="' + (x === st.focus ? 'binds' : '') + '"><td><b>' + E(x) + '</b></td><td class="num">' + (q.ltp != null ? ctx.money(q.ltp) : '-') + '</td><td class="num"><small>' + (q.bid ? q.bid.toFixed(2) + ' / ' + (q.ask || 0).toFixed(2) : '-') + '</small></td>' +
          '<td><span class="stp stp-' + pl[1] + '">' + pl[0] + '</span> <small>' + E(c ? c.headline : 'waiting for bars') + '</small></td><td><button class="small-btn" data-ls-focus="' + E(x) + '">Focus</button></td></tr>';
      }).join('') + '</tbody></table></div>';
    // the focused stock: coach, steps, chart
    const f = st.focus && symState(st.focus);
    if (f) {
      const c = f.coach, pl = pillOf(c && c.state), inHours = clock && clock.min >= 555 && clock.min < 885;
      h += '<div class="ls-focus"><div class="row"><h3 style="margin:0">' + E(st.focus) + '</h3><span class="stp stp-' + pl[1] + '">' + pl[0] + '</span><span class="spacer"></span>' + (f.source ? '<small class="muted">' + E(f.source) + '</small>' : '') + '</div>' +
        '<p class="insight" id="ls-headline">' + E(c ? c.headline : 'Waiting for prices.') + '</p>' +
        (c && c.detail && c.detail.length ? '<ol class="lines" id="ls-steps">' + c.detail.map(d => '<li>' + E(d) + '</li>').join('') + '</ol>' : '') +
        chart(ctx, st.focus) +
        '<div class="row" style="margin-top:.5rem"><button class="primary" data-ls-sim="coach"' + (c && c.plan ? '' : ' disabled') + '>Simulate the rules\' plan</button><button data-ls-sim="market"' + (f.quote && inHours ? '' : ' disabled') + '>What if I buy at market now?</button>' + (inHours ? '' : '<small class="muted">Market orders can be simulated 09:15 to 14:45 IST' + (st.source === 'live' ? '; outside those hours use Replay' : '') + '.</small>') + '</div></div>';
    }
    // the simulated trades
    const rows = st.trades.map(tr => ({ tr, r: S.result(tr) }));
    const tot = rows.reduce((a, x) => a + (x.r.net || 0), 0), filled = rows.filter(x => x.tr.fill), closed = filled.filter(x => x.tr.state === 'closed');
    h += '<h3>Simulated trades ' + ctx.SIM + '</h3>' + (rows.length ? '<p class="small">Net after Dhan charges: ' + pnl(ctx, Math.round(tot * 100) / 100) + ' · ' + filled.length + ' filled, ' + closed.length + ' closed' + (closed.length ? ', ' + closed.filter(x => x.r.net > 0).length + ' won' : '') + '. Open trades are marked at the price you could exit at now.</p>' : '') +
      (rows.length ? '<div class="table-wrap"><table class="tbl" id="ls-trades"><thead><tr><th>Stock</th><th>State</th><th class="num">Qty</th><th class="num">Entry</th><th class="num">Stop / target</th><th class="num">Now / exit</th><th class="num">Net ₹</th><th class="num">R</th><th></th></tr></thead><tbody>' +
        rows.slice().reverse().map(({ tr, r }) => '<tr><td><b>' + E(tr.plan.symbol) + '</b> <small class="muted">' + (tr.plan.side === 'SELL' ? 'short' : 'long') + '</small></td><td>' + E(tr.state + (tr.exit ? ' · ' + tr.exit.type : '')) + '</td><td class="num">' + tr.plan.qty + '</td><td class="num">' + (tr.fill ? ctx.money(tr.fill.price) : '<small>' + E(tr.plan.entry.type + (tr.plan.entry.price ? ' ' + tr.plan.entry.price : '')) + '</small>') + '</td>' +
          '<td class="num"><small>' + (tr.plan.stop != null ? tr.plan.stop.toFixed(2) : '-') + ' / ' + (tr.plan.target != null ? tr.plan.target.toFixed(2) : '-') + '</small></td><td class="num">' + (r.exit != null ? ctx.money(r.exit) : r.mark != null ? ctx.money(r.mark) : '-') + '</td><td class="num">' + (tr.fill ? pnl(ctx, r.net) : '-') + '</td><td class="num">' + (r.rMultiple != null ? r.rMultiple.toFixed(2) : '-') + '</td>' +
          '<td class="nowrap">' + (tr.state === 'open' ? '<button class="small-btn" data-ls-close="' + E(tr.plan.id) + '">Exit now</button>' : tr.state === 'waiting' ? '<button class="small-btn" data-ls-cancel="' + E(tr.plan.id) + '">Cancel</button>' : '') + '</td></tr>' +
          '<tr class="ls-ev"><td colspan="9"><small>' + E(tr.plan.note || '') + (tr.events.length ? ' ' + tr.events.map(e => e.time + ' ' + e.text).join(' → ') : '') + (tr.fill ? ' · charges ' + ctx.money(r.charges) + ', worst point ' + ctx.money(r.maeInr) + ', best point ' + ctx.money(r.mfeInr) : '') + '</small></td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">No simulated trades yet. With “Shadow every setup” on, each plan the rules make is simulated by itself; or press “Simulate the rules\' plan”.</div>');
    el.innerHTML = h;
  }

  function render(ctx, el) {
    st.ctx = ctx;
    const ls = store(ctx), { E, T, L } = ctx;
    if (!st.syms.length) st.syms = (ls.symbols ? ls.symbols.split(/[\s,]+/) : [ctx.day.symbol || (ctx.s.watchlist || [])[0]].concat(ctx.s.watchlist || [])).map(x => String(x || '').trim().toUpperCase()).filter(x => x && x !== ctx.C.INDEX.symbol).filter((x, i, a) => a.indexOf(x) === i).slice(0, 8);
    if (!st.focus || !st.syms.includes(st.focus)) st.focus = st.syms[0] || null;
    const ms = T.marketStatus(new Date(), { extraHolidays: L.holidays });
    const rp = st.replay; if (!rp.day) rp.day = ms.state === 'open' ? ms.lastSession : ms.lastSession || ms.day;
    const f = st.form;
    el.innerHTML = '<h2 class="view-title">Live sim ' + ctx.SIM + '</h2><p class="view-sub">Real-time prices from your Dhan account (or a replay of a real past session). The coach runs the opening-range breakout rules on the live bars and says what to do right now, with the exact orders to type into Dhan. Every plan is then played on each tick the way those orders would fill, so you see what would happen if you did it yourself. <b>MarketLens never places an order.</b></p>' +
      '<div class="card"><div class="row"><label class="inline"><input type="radio" name="ls-src" value="live"' + (st.source === 'live' ? ' checked' : '') + '> Live (Dhan, real time)</label><label class="inline"><input type="radio" name="ls-src" value="replay"' + (st.source === 'replay' ? ' checked' : '') + '> Replay a past session</label><span class="spacer"></span><span class="pill">' + E(ms.label || ms.state) + '</span></div>' +
      '<div class="form-grid" style="margin-top:.5rem"><div><label for="ls-syms">Stocks to watch (up to 8)</label><input id="ls-syms" value="' + E(st.syms.join(', ')) + '" spellcheck="false" style="text-transform:uppercase"></div>' +
      (st.source === 'live' ? '<div><label for="ls-bridge">Bridge address</label><input id="ls-bridge" value="' + E(ls.bridge) + '"></div>'
        : '<div><label for="ls-day">Session</label><input id="ls-day" type="date" value="' + E(rp.day) + '"></div><div><label for="ls-speed">Speed</label><select id="ls-speed">' + [10, 60, 300, 1800].map(n => '<option value="' + n + '"' + (rp.speed === n ? ' selected' : '') + '>' + n + 'x</option>').join('') + '</select></div>') +
      '<div><label for="ls-flat">Flat by (IST)</label><input id="ls-flat" type="time" value="' + E(ls.flatBy) + '" min="09:30" max="15:30"></div>' +
      '<div><label for="ls-sq">Dhan auto square-off (IST)</label><input id="ls-sq" type="time" value="' + E(ls.squareOff) + '" title="Sources differ (3:15 or 3:20 PM): check Dhan\'s risk policy"></div>' +
      '<div><label for="ls-slip">Slippage without depth (ticks)</label><input id="ls-slip" type="number" min="0" step="1" value="' + E(ls.slipTicks) + '"></div></div>' +
      '<div class="row" style="margin-top:.5rem">' +
      (st.source === 'live' ? '<button class="primary" id="ls-connect"' + (st.connecting ? ' disabled' : '') + '>' + (st.connecting ? 'Connecting…' : st.es ? 'Reconnect' : 'Connect to the bridge') + '</button>' + (st.es ? '<button id="ls-disconnect">Disconnect</button>' : '')
        : '<button class="primary" id="ls-load"' + (rp.loading ? ' disabled' : '') + '>' + (rp.loading ? 'Loading bars…' : 'Load the session') + '</button><button id="ls-play"' + (rp.ticks.length ? '' : ' disabled') + '>' + (rp.playing ? 'Pause' : 'Play') + '</button><button id="ls-jump"' + (rp.ticks.length ? '' : ' disabled') + ' title="Play 15 replay minutes at once">+15 min</button>') +
      '<label class="inline"><input type="checkbox" id="ls-shadow"' + (st.shadow ? ' checked' : '') + '> Shadow every setup (simulate each plan the rules make)</label>' +
      (st.trades.some(t => t.fill) ? '<button class="ghost" id="ls-save">Save this session to history</button>' : '') + '</div>' +
      (rp.error && st.source === 'replay' ? '<div class="empty err-box">' + E(rp.error) + '</div>' : '') +
      '<p class="small muted">Sizes come from your limits in Day trade › Exit, size &amp; risk (budget ₹' + E(ctx.s.dayRisk.budget) + ', max loss a trade ₹' + E(ctx.s.dayRisk.max_loss_per_trade_inr) + '). Charges: Dhan intraday ₹20 or 0.03% an order (whichever is lower) plus STT, exchange, SEBI, stamp and GST; ₹20 + GST for each order the broker squares off.</p></div>' +
      '<div class="card" id="ls-live"></div>' +
      '<div class="card"><details class="fold"' + (st.trades.length ? '' : '') + '><summary>Your own plan <span class="muted">(simulate any idea)</span></summary><div class="form-grid">' +
      '<div><label for="lf-sym">Stock</label><select id="lf-sym">' + st.syms.map(x => '<option' + (x === st.focus ? ' selected' : '') + '>' + E(x) + '</option>').join('') + '</select></div>' +
      '<div><label for="lf-side">Side</label><select id="lf-side"><option value="BUY"' + (f.side === 'BUY' ? ' selected' : '') + '>Buy (long)</option><option value="SELL"' + (f.side === 'SELL' ? ' selected' : '') + '>Sell first (short, intraday)</option></select></div>' +
      '<div><label for="lf-type">Entry</label><select id="lf-type">' + [['close-above', 'Bar closes past my level (5-min)'], ['stop', 'SL-M trigger'], ['limit', 'Limit'], ['market', 'Market now']].map(o => '<option value="' + o[0] + '"' + (f.type === o[0] ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select></div>' +
      '<div><label for="lf-price">Level / trigger / limit ₹</label><input id="lf-price" type="number" step="any" value="' + E(f.price) + '"></div>' +
      '<div><label for="lf-qty">Quantity</label><input id="lf-qty" type="number" step="1" min="1" value="' + E(f.qty) + '"></div>' +
      '<div><label for="lf-stop">Stop-loss ₹</label><input id="lf-stop" type="number" step="any" value="' + E(f.stop) + '"></div>' +
      '<div><label for="lf-target">Target ₹</label><input id="lf-target" type="number" step="any" value="' + E(f.target) + '"></div></div>' +
      '<div class="row" style="margin-top:.5rem"><button class="primary" id="lf-go">Simulate my plan</button></div><p class="small muted" id="lf-steps"></p></details></div>' +
      '<div class="card"><details class="fold"><summary>Start the Dhan bridge on this computer <span class="muted">(once a day)</span></summary><ol class="lines">' +
      '<li>Dhan needs its Data API plan for live prices. On web.dhan.co open Profile › Trading &amp; Data APIs and make an access token (it lasts 24 hours).</li>' +
      '<li>Create the file <code>16-marketlens/.dhan.local.json</code> with <code>{ "clientId": "your client id", "accessToken": "the token" }</code>. Git ignores it; it never leaves this computer.</li>' +
      '<li>Run <code>run.cmd live</code> in <code>16-marketlens</code> (or <code>node 16-marketlens/dhan-bridge.mjs</code>). No Dhan account yet? <code>node 16-marketlens/dhan-bridge.mjs --mock</code> sends made-up prices so you can try this screen.</li>' +
      '<li>Choose Live above and press Connect. The bridge only reads prices: it has no order call at all, and the page never sees your token.</li></ol></details></div>' +
      '<div class="card"><h3>History</h3>' + (ls.history.length ? '<div class="table-wrap"><table class="tbl" id="ls-history"><thead><tr><th>When</th><th>Session</th><th class="num">Trades</th><th class="num">Net ₹</th></tr></thead><tbody>' +
        ls.history.slice(0, 15).map(x => '<tr title="' + E(x.trades.map(r => r.symbol + ' ' + (r.exitType || r.state) + ' ' + r.net).join('\n')) + '"><td>' + E(x.at.slice(0, 16).replace('T', ' ')) + '</td><td>' + E(x.label + ' · ' + x.mode) + '</td><td class="num">' + x.trades.length + '</td><td class="num">' + pnl(ctx, x.net) + '</td></tr>').join('') + '</tbody></table></div>'
        : '<div class="empty">Finished sessions land here: a replay saves itself at the close; a live session saves when you press Save.</div>') + '</div>';
    paint();
    wire(ctx, el);
  }

  function wire(ctx, el) {
    const ls = store(ctx), rp = st.replay, $ = s => el.querySelector(s);
    el.querySelectorAll('input[name=ls-src]').forEach(r => r.onchange = () => { st.source = r.value; stopReplay(); disconnect(); st.trades = []; st.sym = {}; st.shadowed = {}; ctx.render(); });
    $('#ls-syms').onchange = e => { st.syms = e.target.value.toUpperCase().split(/[\s,;]+/).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, 8); ls.symbols = st.syms.join(','); ctx.save(); if (st.es) connect(ctx); else ctx.render(); };
    const br = $('#ls-bridge'); if (br) br.onchange = () => { ls.bridge = br.value.trim() || DEFAULT_BRIDGE; ctx.save(); };
    const dy = $('#ls-day'); if (dy) dy.onchange = () => { rp.day = dy.value; rp.ticks = []; ctx.render(); };
    const sp = $('#ls-speed'); if (sp) sp.onchange = () => { rp.speed = +sp.value; };
    $('#ls-flat').onchange = e => { if (/^\d\d:\d\d$/.test(e.target.value)) { ls.flatBy = e.target.value; ctx.save(); } };
    $('#ls-sq').onchange = e => { if (/^\d\d:\d\d$/.test(e.target.value)) { ls.squareOff = e.target.value; ctx.save(); } };
    $('#ls-slip').onchange = e => { ls.slipTicks = Math.max(0, Math.round(+e.target.value || 0)); ctx.save(); };
    $('#ls-shadow').onchange = e => { st.shadow = e.target.checked; };
    const c = $('#ls-connect'); if (c) c.onclick = () => connect(ctx);
    const d = $('#ls-disconnect'); if (d) d.onclick = () => { disconnect(); ctx.render(); };
    const ld = $('#ls-load'); if (ld) ld.onclick = () => loadReplay(ctx);
    const pl = $('#ls-play'); if (pl) pl.onclick = () => { if (rp.playing) stopReplay(); else playReplay(); ctx.render(); };
    const jp = $('#ls-jump'); if (jp) jp.onclick = () => stepReplay(rp.clock + 900);
    const sv = $('#ls-save'); if (sv) sv.onclick = () => { if (st.source === 'replay') st.replay.finished = true; finishSession(ctx, (st.source === 'live' ? 'live ' : 'replay ') + S.ist(nowSec() || Date.now() / 1000).d); FP.toast('Saved to history', 2500); ctx.render(); };
    const live = $('#ls-live');
    live.onclick = e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.lsFocus) { st.focus = b.dataset.lsFocus; paint(); }
      else if (b.dataset.lsClose) { const tr = st.trades.find(t => t.plan.id === b.dataset.lsClose); if (tr) S.closeNow(tr); paint(); }
      else if (b.dataset.lsCancel) { const tr = st.trades.find(t => t.plan.id === b.dataset.lsCancel); if (tr) S.cancel(tr); paint(); }
      else if (b.dataset.lsSim === 'coach') { const cc = symState(st.focus).coach; if (cc && cc.plan) ctx.act(() => addTrade(Object.assign({}, cc.plan, { note: 'The rules\' plan, armed by you' }))); }
      else if (b.dataset.lsSim === 'market') {
        const ss = symState(st.focus), cc = ss.coach, q = ss.quote;
        ctx.act(() => {
          const tick = S.tickSize(q.ltp), risk = cc && cc.plan ? Math.abs(q.ltp - cc.plan.stop) : q.ltp * 0.005;
          const stop = cc && cc.plan && cc.plan.stop < q.ltp ? cc.plan.stop : S.onGrid(q.ltp - risk, tick, 'down');
          const qty = Math.max(1, Math.floor((ctx.s.dayRisk.max_loss_per_trade_inr || 500) / Math.max(q.ltp - stop, tick)));
          addTrade({ symbol: st.focus, qty: Math.min(qty, Math.floor((ctx.s.dayRisk.max_order_inr || 40000) / q.ltp)) || 1, entry: { type: 'market' }, stop, target: S.onGrid(q.ltp + 2 * (q.ltp - stop), tick, 'down'), flatBy: ls.flatBy, note: 'Your market buy at ' + S.ist(nowSec()).hhmm + ' (stop and 2R target worked out for you)' });
        });
      }
    };
    const fv = () => Object.assign(st.form, { side: $('#lf-side').value, type: $('#lf-type').value, price: $('#lf-price').value, qty: $('#lf-qty').value, stop: $('#lf-stop').value, target: $('#lf-target').value });
    ['#lf-side', '#lf-type', '#lf-price', '#lf-qty', '#lf-stop', '#lf-target'].forEach(s => { $(s).onchange = () => { fv(); showSteps(); }; });
    const plan = () => { const f = fv(); return { symbol: $('#lf-sym').value, side: f.side, qty: Math.round(+f.qty), entry: { type: f.type, price: f.price === '' ? undefined : +f.price, intervalMin: 5 }, stop: f.stop === '' ? undefined : +f.stop, target: f.target === '' ? undefined : +f.target, flatBy: ls.flatBy, note: 'Your plan' }; };
    const showSteps = () => { try { const p = plan(); S.createTrade(p); $('#lf-steps').textContent = S.dhanSteps(p).join(' '); } catch (e) { $('#lf-steps').textContent = e.message; } };
    $('#lf-go').onclick = () => ctx.act(() => addTrade(plan()));
  }

  window.MLViews = window.MLViews || {};
  window.MLViews.livesim = render;
  window.MLLiveSim = { state: st, paint };
})();
