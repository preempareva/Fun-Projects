/*
 * MarketLens price alerts and paper tickets: the india-alerts and india-broker skills in JavaScript, with no DOM.
 * Loaded by the page (window.MarketAlerts) and by tests/unit/marketlens-markets.test.js (require).
 *
 * india-alerts: rule types above / below / stop / target / pct_move / circuit / time / pre_open / opening_bell /
 * mis_reminder, each ringing ONCE (a price rule until it is reset, a daily rule once per IST day). A rule with a
 * `date` is watched on that IST day only, so yesterday's plan stop never rings today. "From the plan" makes the
 * three alerts at once: the stop, the target and "flat by" (15:00 for closing-auction F&O stocks, 15:10 others).
 * An alert is a fact about a price or the clock. It never places, cancels or changes an order.
 *
 * india-broker (paper only): the plain ticket (entry, stop-loss, target, max loss at the stop with Zerodha charges,
 * flat-by) and the flatten ticket that closes a day trade. MarketLens has no broker connection: every ticket is
 * SIMULATED and goes to the app's own paper account.
 */
(function (root, factory) {
  const m = factory(typeof module === 'object' && module.exports ? require('./trading.js') : root.MarketTrade);
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MarketAlerts = m;
})(typeof self !== 'undefined' ? self : this, function (T) {
  'use strict';
  const fin = x => typeof x === 'number' && isFinite(x);
  const rupees = x => T.money(x);

  const TYPES = {
    above: { label: 'Price at or above', unit: '₹', price: true },
    below: { label: 'Price at or below', unit: '₹', price: true },
    stop: { label: 'Stop (at or below)', unit: '₹', price: true },
    target: { label: 'Target (at or above)', unit: '₹', price: true },
    pct_move: { label: 'Moves % from the previous close', unit: '%', daily: true },
    circuit: { label: 'Within % of a circuit limit', unit: '%', daily: true },
    time: { label: 'At a time of day (IST)', unit: 'HH:MM', daily: true, clock: true },
    pre_open: { label: 'Pre-open starts (09:00)', unit: '', daily: true, clock: true, noSymbol: true },
    opening_bell: { label: 'Opening bell (09:15)', unit: '', daily: true, clock: true, noSymbol: true },
    mis_reminder: { label: 'MIS square-off reminder', unit: '', daily: true, clock: true },
  };

  /** Zerodha's MIS auto square-off for a stock, and the reminder 3 minutes before it. */
  function misTimes(cas = true, day = '2026-12-24') {
    const r = T.sessionRules(cas, day), [h, m] = r.squareOff.split(':').map(Number), t = h * 60 + m - 3;
    return { squareOff: r.squareOff, reminder: String(Math.floor(t / 60)).padStart(2, '0') + ':' + String(t % 60).padStart(2, '0'), close: r.close };
  }

  const slug = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '-');

  /**
   * The three alerts from an exit plan (india-alerts add --from-plan). plan: { symbol, stop, target, flatBy, day, cas, stopLabel }
   * -> [rule, rule, rule], each with a stable id so adding the same plan twice replaces rather than duplicates.
   */
  function planAlerts(plan) {
    if (!plan || !plan.symbol || !fin(plan.stop) || !fin(plan.target)) throw new Error('A plan needs a symbol, a stop and a target');
    const day = plan.day || null, base = slug(plan.symbol) + '-plan';
    const r = T.sessionRules(plan.cas !== false, day || '2026-12-24');
    const fb = T.resolveFlatBy(plan.flatBy || 'auto', r).flatBy;
    return [
      { id: base + '-stop', type: 'stop', symbol: plan.symbol, price: plan.stop, date: day, note: 'plan stop' + (plan.stopLabel ? ': ' + plan.stopLabel : ''), fromPlan: true },
      { id: base + '-target', type: 'target', symbol: plan.symbol, price: plan.target, date: day, note: 'plan target', fromPlan: true },
      { id: slug(plan.symbol) + '-flat-by', type: 'time', symbol: plan.symbol, at: fb, label: 'flat by', mis: true, cas: plan.cas !== false, date: day, fromPlan: true },
    ];
  }

  /** Checks a new rule and fills its defaults. Throws a readable Error. */
  function makeRule(x) {
    const t = TYPES[x.type]; if (!t) throw new Error('Unknown alert type ' + x.type);
    const r = Object.assign({ active: true }, x);
    if (!t.noSymbol && !r.symbol) throw new Error('Pick a stock');
    if (t.price && !(fin(+r.price) && +r.price > 0)) throw new Error('Give a price above 0');
    if (t.price) r.price = +r.price;
    if (x.type === 'pct_move') { r.pct = +r.pct; if (!(r.pct > 0)) throw new Error('Give a percent above 0'); }
    if (x.type === 'circuit') r.within = fin(+r.within) && +r.within > 0 ? +r.within : 1;
    if (x.type === 'time' && !/^([01]\d|2[0-3]):[0-5]\d$/.test(r.at || '')) throw new Error('Give a time like 15:10');
    if (x.type === 'mis_reminder') r.at = misTimes(r.cas !== false).reminder;
    if (!r.id) r.id = slug((r.symbol || 'nse') + '-' + r.type + '-' + (r.price || r.pct || r.at || '') + '-' + Math.random().toString(36).slice(2, 6));
    return r;
  }

  function describe(r) {
    const t = TYPES[r.type] || { label: r.type };
    if (t.price) return t.label + ' ' + rupees(r.price) + (r.note ? ' (' + r.note + ')' : '');
    if (r.type === 'pct_move') return 'Moves ' + r.pct + '%' + (r.direction ? ' ' + r.direction : ' either way') + ' from the previous close';
    if (r.type === 'circuit') return 'Within ' + (r.within || 1) + '% of the upper or lower circuit';
    if (r.type === 'time') return (r.label ? '"' + r.label + '" at ' : 'At ') + r.at + ' IST';
    if (r.type === 'mis_reminder') return 'MIS square-off reminder at ' + r.at + ' IST';
    return t.label;
  }

  /**
   * Check every active rule once. ctx: { now: Date, prices: { SYM: { price, prevClose, source } }, bands: { SYM: { band, series } }, extraHolidays }
   * Mutates each rule's ring state (rang / rangDay) and returns [{ id, symbol, type, text, important }] for what rang now.
   */
  function checkRules(rules, ctx = {}) {
    const now = ctx.now || new Date(), z = T.ist(now), day = z.day, hhmm = z.hhmm;
    const trading = T.isTradingDay(day, ctx.extraHolidays);
    const out = [];
    for (const r of rules || []) {
      if (!r.active) continue;
      if (r.date && r.date !== day) continue;
      const t = TYPES[r.type]; if (!t) continue;
      if (t.daily && r.rangDay === day) continue;
      if (t.price && r.rang) continue;
      const q = r.symbol ? (ctx.prices || {})[r.symbol] : null;
      const src = q && q.source ? ' (' + q.source + ')' : '';
      let hit = false, text = '';
      if (t.price) {
        if (!q || !fin(q.price)) continue;
        const up = r.type === 'above' || r.type === 'target';
        hit = up ? q.price >= r.price : q.price <= r.price;
        text = r.symbol + ' is ' + rupees(q.price) + src + ': at or ' + (up ? 'above' : 'below') + ' your ' + (r.type === 'stop' || r.type === 'target' ? r.type : 'level') + ' ' + rupees(r.price) + (r.note ? ' (' + r.note + ')' : '') + '.';
      } else if (r.type === 'pct_move') {
        if (!q || !fin(q.price) || !fin(q.prevClose) || !trading) continue;
        const ch = (q.price / q.prevClose - 1) * 100;
        hit = Math.abs(ch) >= r.pct && (!r.direction || (r.direction === 'up' ? ch > 0 : ch < 0));
        text = r.symbol + ' moved ' + (ch > 0 ? '+' : '') + ch.toFixed(2) + '% from the previous close ' + rupees(q.prevClose) + ' to ' + rupees(q.price) + src + '.';
      } else if (r.type === 'circuit') {
        const b = (ctx.bands || {})[r.symbol];
        if (!q || !fin(q.price) || !fin(q.prevClose) || !b || !/^\d/.test(String(b.band)) || !trading) continue;
        const band = +b.band, { upper, lower } = T.circuits(q.prevClose, band);
        const w = (r.within || 1) / 100;
        if (q.price >= upper * (1 - w)) { hit = true; text = r.symbol + ' ' + rupees(q.price) + src + ' is within ' + (r.within || 1) + '% of its upper circuit ' + rupees(upper) + ' (' + band + '% band).'; }
        else if (q.price <= lower * (1 + w)) { hit = true; text = r.symbol + ' ' + rupees(q.price) + src + ' is within ' + (r.within || 1) + '% of its lower circuit ' + rupees(lower) + ' (' + band + '% band).'; }
      } else if (r.type === 'time' || r.type === 'mis_reminder') {
        if (!trading || hhmm < r.at) continue;
        hit = true;
        const m = misTimes(r.cas !== false, day);
        text = (r.label === 'flat by' ? 'Flat by: it is ' + hhmm + ' IST (set for ' + r.at + ')' : r.type === 'mis_reminder' ? 'MIS reminder: Zerodha squares off MIS at ' + m.squareOff : 'It is ' + hhmm + ' IST (set for ' + r.at + ')') +
          (r.symbol ? '. Continuous trading in ' + r.symbol + ' ends at ' + m.close + (r.mis || r.type === 'mis_reminder' ? '; Zerodha squares off MIS positions at ' + m.squareOff + '. If ' + r.symbol + ' is still open, close it (a SIMULATED flatten ticket in Paper trades).' : '.') : '.');
      } else if (r.type === 'pre_open') {
        if (!trading || hhmm < '09:00' || hhmm >= '09:15') continue;
        hit = true; text = 'NSE pre-open has started (09:00 IST). The normal session opens at 09:15.';
      } else if (r.type === 'opening_bell') {
        if (!trading || hhmm < '09:15' || hhmm >= '15:30') continue;
        hit = true; text = 'Opening bell: the NSE normal session is open (from 09:15 IST).';
      }
      if (!hit) continue;
      if (t.daily) r.rangDay = day; else r.rang = now.toISOString();
      r.lastText = text;
      out.push({ id: r.id, symbol: r.symbol || null, type: r.type, text, important: r.type === 'stop' || r.type === 'target' || r.label === 'flat by' || r.type === 'mis_reminder', at: now.toISOString() });
    }
    return out;
  }

  /** Re-arms a rule so it can ring again (india-alerts reset). */
  function resetRule(r) { delete r.rang; delete r.rangDay; delete r.lastText; return r; }

  /**
   * india-broker paper ticket for a long day trade. o: { symbol, qty, entry, stop, target, flatBy, product='MIS', exchange='NSE' }
   * -> { ok, lines:[...], maxLoss, chargesAtStop, gainAtTarget, text }. Always SIMULATED.
   */
  function paperTicket(o) {
    const errs = [];
    if (!o || !o.symbol) errs.push('no symbol');
    if (!(o && o.qty > 0 && Number.isInteger(o.qty))) errs.push('quantity must be a whole number above 0');
    if (!(o && o.entry > 0)) errs.push('no entry price');
    if (!(o && o.stop > 0 && o.stop < o.entry)) errs.push('the stop must be below the entry');
    if (o && o.target != null && !(o.target > o.entry)) errs.push('the target must be above the entry');
    if (errs.length) return { ok: false, lines: [], text: 'No ticket: ' + errs.join('; ') + '.' };
    const product = o.product || 'MIS', ls = T.lossAtStop(o.qty, o.entry, o.stop, product, o.exchange || 'NSE');
    const chT = o.target ? T.zerodhaCharges({ buyValue: o.qty * o.entry, sellValue: o.qty * o.target, product }) : null;
    const gain = o.target ? Math.round((o.qty * (o.target - o.entry) - chT.total) * 100) / 100 : null;
    const lines = [
      'SIMULATED ticket (paper, no broker): BUY ' + o.qty + ' ' + o.symbol + ' (NSE, ' + product + ') at about ' + rupees(o.entry),
      'Stop-loss ' + rupees(o.stop) + (o.target ? ' · target ' + rupees(o.target) : '') + (o.flatBy ? ' · flat by ' + o.flatBy + ' IST' : ''),
      'Max loss at the stop: ' + rupees(ls.loss) + ' (charges ' + rupees(ls.charges.total) + ' included)' + (gain != null ? ' · gain at the target after charges: ' + rupees(gain) : ''),
      'Value ' + rupees(o.qty * o.entry) + '. MarketLens never sends this to a broker.',
    ];
    return { ok: true, lines, maxLoss: ls.loss, chargesAtStop: ls.charges.total, gainAtTarget: gain, text: lines.join('\n') };
  }

  /** The SIMULATED sell that closes a day trade (india-broker flatten). */
  function flattenTicket({ symbol, qty, price, flatBy, cas = true, now = new Date() }) {
    if (!symbol || !(qty > 0)) return { ok: false, text: 'Nothing to flatten.' };
    const m = misTimes(cas, T.ist(now).day), hh = T.ist(now).hhmm;
    const late = flatBy && hh >= flatBy;
    return { ok: true, side: 'sell', symbol, qty, price,
      text: 'SIMULATED flatten: SELL ' + qty + ' ' + symbol + (fin(price) ? ' at about ' + rupees(price) : '') + '. ' + (late ? 'It is past your flat-by time ' + flatBy + ' IST. ' : '') + 'Zerodha would square off MIS at ' + m.squareOff + '.' };
  }

  return { TYPES, misTimes, planAlerts, makeRule, describe, checkRules, resetRule, paperTicket, flattenTicket };
});
