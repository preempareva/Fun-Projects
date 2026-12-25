/*
 * MarketLens trading rules: a pure-JavaScript port of the india-* day-trading skills
 * (india-entry, india-exit, india-budget, india-risk, india-timemachine, india-scanner,
 * india-alerts, india-news, india-insiders; github.com/niftytrader36/india-day-trader-skill @ 7417a8f).
 *
 * Long side only. Nothing here places an order, fetches anything or reads the clock:
 * every time-dependent function takes `now` (a Date or epoch milliseconds). All times are
 * IST (UTC+05:30, no daylight saving), worked out from the epoch, never from the machine's zone.
 * Loaded by the page (window.MarketTrade) and by the unit tests (require).
 *
 * Bars: { t: epochSeconds (bar START), d: "YYYY-MM-DD" (IST), time: "HH:MM" (IST, intraday), o, h, l, c, v },
 * ascending. The 09:45 5-minute bar closes at 09:50.
 */
(function (root, factory) {
  const m = factory();
  if (typeof module === 'object' && module.exports) module.exports = m; else root.MarketTrade = m;
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ======================================================================= numbers and money */

  /** Python's round(x, n): correct decimal rounding of the binary value, half-to-even on exact ties. */
  function pyRound(x, n = 0) {
    if (x == null || !isFinite(x)) return x;
    if (Math.abs(x) >= 1e21) return x;
    const ext = Math.abs(x).toFixed(100);                       // the exact decimal value of the double
    const dot = ext.indexOf('.');
    if (/^50*$/.test(ext.slice(dot + 1 + n))) {                 // an exact tie: half to even
      const digits = ext.slice(0, dot) + ext.slice(dot + 1, dot + 1 + n);
      let v = Number(digits); if (v % 2) v += 1;
      return (x < 0 ? -1 : 1) * v / Math.pow(10, n) + 0;
    }
    return Number(x.toFixed(n)) + 0;
  }
  const r2 = (x) => (x == null ? null : pyRound(Number(x), 2));
  const fx = (x, n = 2) => pyRound(Number(x), n).toFixed(n);           // Python "%.2f"
  const paise = (x) => pyRound(Number(x) * 100, 0);                    // int(round(x * 100))
  const num = (x) => (typeof x === 'number' && isFinite(x) ? x : (x == null || x === '' ? null : (isFinite(+x) ? +x : null)));
  function group(whole) {                                              // Indian digit grouping of a digit string
    if (whole.length <= 3) return whole;
    let head = whole.slice(0, -3); const tail = whole.slice(-3); const parts = [];
    while (head.length > 2) { parts.unshift(head.slice(-2)); head = head.slice(0, -2); }
    if (head) parts.unshift(head);
    return parts.concat([tail]).join(',');
  }
  /** 123456.78 -> "₹1,23,456.78" (Indian digit grouping, as the skills print it). */
  function inr(x) {
    const v = pyRound(Number(x), 2) + 0;
    const [whole, frac] = Math.abs(v).toFixed(2).split('.');
    return (v < 0 ? '-' : '') + '₹' + group(whole) + '.' + frac;
  }
  /** ₹50,000 for whole rupees, ₹413.84 otherwise (size.py / check.py money()). */
  function money(x) { const s = inr(x); return s.endsWith('.00') ? s.slice(0, -3) : s; }
  function numTxt(x) { x = Number(x); return x === Math.trunc(x) ? String(x) : x.toFixed(4).replace(/0+$/, ''); }  // check.py _num
  function pctTxt(x) { x = Number(x); return x === Math.trunc(x) ? String(x) : x.toFixed(2); }                       // check.py _pct
  function sizeNum(x) { x = pyRound(Number(x), 2); return Math.abs(x - Math.round(x)) < 0.005 ? String(Math.round(x)) : x.toFixed(2); } // size.py _num
  function gfmt(x) { return String(pyRound(Number(x), 6)); }           // "%g" for small R values
  function ratioTxt(x) { const s = fx(x, 2); return s.endsWith('0') ? s.slice(0, -1) : s; } // exit.py ratio()
  const sum = (a) => { let s = 0; for (const x of a) s += x; return s; };
  /** Python math.fsum (Shewchuk): the correctly rounded sum, so means match statistics.mean. */
  function fsum(a) {
    const partials = [];
    for (let x of a) {
      let i = 0;
      for (let y of partials) { if (Math.abs(x) < Math.abs(y)) { const t = x; x = y; y = t; } const hi = x + y; const lo = y - (hi - x); if (lo) partials[i++] = lo; x = hi; }
      partials.length = i; partials.push(x);
    }
    return partials.reduce((s, v) => s + v, 0);
  }
  const mean = (a) => (a.length ? fsum(a) / a.length : null);
  const meanCents = (a) => (a.length ? a.reduce((s, x) => s + Math.round(x * 100), 0) / (100 * a.length) : null);  // mean of 2-decimal values, exact

  /* ======================================================================= IST clock */

  const IST_OFFSET_MS = 330 * 60 * 1000;
  const OPEN_MIN = 9 * 60 + 15;
  const CLOSE_MIN = 15 * 60 + 30;
  const PRE_OPEN_MIN = 9 * 60;
  const CAS_START = '2026-08-03';     // NSE closing auction session (CAS) 15:15-15:35 for F&O stocks
  const PREOPEN_NEW = '2026-09-07';   // pre-open order entry 09:00-09:10 from this day (09:00-09:08 before)
  const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const pad2 = (n) => String(n).padStart(2, '0');
  const toMs = (now) => (now instanceof Date ? now.getTime() : Number(now));
  const hmToMin = (s) => { const m = /^\s*(\d{1,2}):(\d{2})/.exec(String(s)); return m ? (+m[1]) * 60 + (+m[2]) : null; };
  const minToHm = (m) => pad2(Math.floor(m / 60)) + ':' + pad2(m % 60);
  const shortClock = (m) => Math.floor(m / 60) + ':' + pad2(m % 60);                     // 9:45
  const ampm = (m) => { const h = Math.floor(m / 60); return ((h % 12) || 12) + ':' + pad2(m % 60) + (h < 12 ? ' AM' : ' PM'); };

  /** ist(now) -> { day:"YYYY-MM-DD", hhmm:"HH:MM", minutes (since IST midnight), weekday 0-6 (0 Sunday), seconds }. */
  function ist(now) {
    const d = new Date(toMs(now) + IST_OFFSET_MS);
    return { day: d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate()),
      hhmm: pad2(d.getUTCHours()) + ':' + pad2(d.getUTCMinutes()),
      minutes: d.getUTCHours() * 60 + d.getUTCMinutes(), weekday: d.getUTCDay(), seconds: d.getUTCSeconds() };
  }
  /** Epoch ms of an IST wall-clock time: istToMs("2026-10-19", "09:50"). */
  function istToMs(day, hhmm = '00:00') {
    const [y, mo, dd] = day.split('-').map(Number); const m = hmToMin(hhmm) || 0;
    return Date.UTC(y, mo - 1, dd, Math.floor(m / 60), m % 60) - IST_OFFSET_MS;
  }
  function addDays(day, n) {
    const [y, mo, dd] = day.split('-').map(Number); const d = new Date(Date.UTC(y, mo - 1, dd + n));
    return d.getUTCFullYear() + '-' + pad2(d.getUTCMonth() + 1) + '-' + pad2(d.getUTCDate());
  }
  function weekdayOf(day) { const [y, mo, dd] = day.split('-').map(Number); return new Date(Date.UTC(y, mo - 1, dd)).getUTCDay(); }

  /* ======================================================================= the NSE calendar */

  /** NSE capital-market trading holidays 2026, as built into india-entry/entry.py (NSE CM list, read 2026-10-23). */
  const NSE_HOLIDAYS = [
    ['2026-01-15', 'NSE trading holiday'], ['2026-01-26', 'Republic Day'], ['2026-02-15', 'Mahashivratri'],
    ['2026-03-03', 'Holi'], ['2026-03-21', 'Id-ul-Fitr (Ramzan Id)'], ['2026-03-26', 'Shri Ram Navami'],
    ['2026-03-31', 'Shri Mahavir Jayanti'], ['2026-04-03', 'Good Friday'], ['2026-04-14', 'Dr. Baba Saheb Ambedkar Jayanti'],
    ['2026-05-01', 'Maharashtra Day'], ['2026-05-28', 'Bakri Id'], ['2026-06-26', 'Muharram'],
    ['2026-08-15', 'Independence Day'], ['2026-09-14', 'Ganesh Chaturthi'], ['2026-10-02', 'Mahatma Gandhi Jayanti'],
    ['2026-10-20', 'Dussehra'], ['2026-11-08', 'Diwali Laxmi Pujan (Muhurat trading session only)'],
    ['2026-11-10', 'Diwali Balipratipada'], ['2026-11-24', 'Guru Nanak Jayanti'], ['2026-12-25', 'Christmas'],
  ].map(([date, name]) => ({ date, name }));
  /** Years the built-in list covers. The skills have no 2027 list: NSE had not published it (read 2026-10-23). */
  const HOLIDAY_YEARS = [2026];
  /** 2027: nothing built in (the skills fetch NSE's live holiday-master list instead). */
  const NSE_HOLIDAYS_2027 = [];
  const NSE_2027_PUBLISHED = false;
  /** Plain note for the UI when a date falls outside HOLIDAY_YEARS (india-alerts calendar_warning wording). */
  const HOLIDAYS_NOTE = 'NSE has not published a 2027 holiday list that these tools could read (2027 was not out on 2026-10-23): weekends are known, holidays are not. Check nseindia.com before trading.';
  /** Muhurat (special evening) sessions the skills know of: not covered by any rule here. */
  const MUHURAT = { '2026-11-08': 'Diwali Laxmi Pujan' };
  const HOL_MAP = Object.fromEntries(NSE_HOLIDAYS.map((h) => [h.date, h.name]));

  function extraMap(extra) {
    if (!extra) return {};
    if (Array.isArray(extra)) { const o = {}; for (const x of extra) { if (typeof x === 'string') o[x] = 'NSE trading holiday'; else if (x && x.date) o[x.date] = x.name || 'NSE trading holiday'; } return o; }
    return extra;
  }
  /** holidayName(day, extraHolidays?) -> the NSE holiday name, or null. */
  function holidayName(day, extraHolidays) { return extraMap(extraHolidays)[day] || HOL_MAP[day] || null; }
  /** calendarKnown(day) -> true when the built-in list covers that year. */
  function calendarKnown(day, extraHolidays) {
    const y = +String(day).slice(0, 4);
    return HOLIDAY_YEARS.includes(y) || Object.keys(extraMap(extraHolidays)).some((d) => +d.slice(0, 4) === y);
  }
  /** isTradingDay(day, extraHolidays?) -> false on weekends and NSE holidays. extraHolidays: [date] | [{date,name}] | {date:name}. */
  function isTradingDay(day, extraHolidays) { const w = weekdayOf(day); return w !== 0 && w !== 6 && !holidayName(day, extraHolidays); }
  function tradingDayReason(day, extraHolidays) {
    const w = weekdayOf(day); if (w === 0 || w === 6) return 'weekend';
    const n = holidayName(day, extraHolidays); return n ? 'NSE holiday: ' + n : '';
  }
  /** nextTradingDay(day) -> the first trading day strictly after day (null if none within 15 days, as entry.py). */
  function nextTradingDay(day, extraHolidays) { let d = addDays(day, 1); for (let i = 0; i < 15; i++, d = addDays(d, 1)) if (isTradingDay(d, extraHolidays)) return d; return null; }
  /** prevTradingDay(day) -> the last trading day strictly before day. */
  function prevTradingDay(day, extraHolidays) { let d = addDays(day, -1); for (let i = 0; i < 15; i++, d = addDays(d, -1)) if (isTradingDay(d, extraHolidays)) return d; return null; }

  /** sessionRules(cas, day): the skills' session_rules. cas true / false / null (unknown -> the stricter CAS rules). */
  function sessionRules(cas, day) {
    const strict = cas !== false && day >= CAS_START;
    return {
      open: '09:15', close: strict ? '15:15' : '15:30', squareOff: strict ? '15:12' : '15:25',
      flatByDefault: strict ? '15:00' : '15:10', noEntriesAfterDefault: '14:45', bars5m: strict ? 72 : 75,
      preOpen: day >= PREOPEN_NEW ? '09:00-09:10' : '09:00-09:08', cas, strict,
      label: strict && cas ? 'CAS stock (F&O): continuous trading ends 15:15, Zerodha squares off MIS at 15:12'
        : strict ? 'F&O list unknown: using the stricter CAS rules (continuous trading ends 15:15, Zerodha squares off MIS at 15:12)'
          : 'non-CAS stock: trades to 15:30, Zerodha squares off MIS at 15:25',
    };
  }
  /** resolveFlatBy(value, rules) -> { flatBy, warning|null }: "auto" = 15:00 CAS / 15:10 non-CAS; at or after the square-off is pulled back. */
  function resolveFlatBy(value, rules) {
    const v = String(value || 'auto').trim();
    if (v.toLowerCase() === 'auto') return { flatBy: rules.flatByDefault, warning: null };
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) return { flatBy: rules.flatByDefault, warning: `flat_by ${JSON.stringify(value)} is not HH:MM: using ${rules.flatByDefault}` };
    if (v >= rules.squareOff) return { flatBy: rules.flatByDefault, warning: `flat_by ${v} is at or after Zerodha's ${rules.squareOff} MIS square-off for this stock: using ${rules.flatByDefault}` };
    return { flatBy: v, warning: null };
  }

  function preOpenPhase(day, t) {   // india-alerts pre_open_phase
    if (!(t >= PRE_OPEN_MIN && t < OPEN_MIN)) return null;
    if (day >= PREOPEN_NEW) {
      if (t < 9 * 60 + 5) return 'pre-open order entry: market and limit orders (09:00-09:05)';
      if (t < 9 * 60 + 10) return 'pre-open order entry: limit orders only (09:05-09:10)';
      if (t < 9 * 60 + 12) return 'pre-open price discovery and matching (09:10-09:12)';
      return 'pre-open buffer, the normal session opens at 09:15 (09:12-09:15)';
    }
    if (t < 9 * 60 + 8) return 'pre-open session (orders 09:00-09:07, matching to 09:08)';
    return 'pre-open matching done, the normal session opens at 09:15';
  }

  /**
   * marketStatus(now, { cas = true, extraHolidays }) -> { state, label, day, weekday, hhmm, holiday, sessionClose, flatBy, squareOff,
   *   noEntriesBefore:'09:30', noEntriesAfter:'14:45', preOpen, nextOpen:"YYYY-MM-DD 09:15", lastSession, calendarKnown, calendarNote, muhurat, rules }
   * state: 'weekend'|'holiday'|'pre-open'(09:00-09:15)|'before-open'|'open'|'closing-auction'|'closed'. india-alerts market_status for one stock.
   */
  function marketStatus(now, { cas = true, extraHolidays } = {}) {
    const z = ist(now); const d = z.day; const t = z.minutes;
    const rules = sessionRules(cas, d);
    const why = tradingDayReason(d, extraHolidays); const ok = !why;
    const hol = holidayName(d, extraHolidays);
    let state, label;
    const close = hmToMin(rules.close);
    if (!ok) {
      state = why === 'weekend' ? 'weekend' : 'holiday';
      label = why === 'weekend' ? `Weekend (${WEEKDAYS[z.weekday]}): the NSE is closed` : `NSE holiday (${hol}): the market is closed`;
    } else if (t < PRE_OPEN_MIN) {
      state = 'before-open'; label = 'Before the pre-open (pre-open 09:00, normal session 09:15)';
    } else if (t < OPEN_MIN) {
      state = 'pre-open'; label = 'Pre-open: ' + preOpenPhase(d, t);
    } else if (t < close) {
      state = 'open'; label = `Normal session: continuous trading to ${rules.close} IST`;
    } else if (d >= CAS_START && t < 15 * 60 + 35 && cas !== false) {
      state = 'closing-auction'; label = 'Continuous trading over: closing auction session 15:15-15:35 (CAS stocks)';
    } else {
      state = 'closed';
      label = (t >= 15 * 60 + 40 && t < 16 * 60) ? 'After the close (closing session 15:40-16:00, at the closing price)' : 'After the close';
    }
    let nd = (ok && t < OPEN_MIN) ? d : addDays(d, 1); let nextOpen = null;
    for (let i = 0; i < 15; i++, nd = addDays(nd, 1)) if (isTradingDay(nd, extraHolidays)) { nextOpen = nd + ' 09:15'; break; }
    const lastSession = (ok && t >= OPEN_MIN) ? d : prevTradingDay(d, extraHolidays);
    const known = calendarKnown(d, extraHolidays);
    return { state, label, day: d, weekday: WEEKDAYS[z.weekday], hhmm: z.hhmm, holiday: hol, sessionClose: rules.close,
      flatBy: rules.flatByDefault, squareOff: rules.squareOff, noEntriesBefore: '09:30', noEntriesAfter: '14:45',
      preOpen: rules.preOpen, nextOpen, lastSession, calendarKnown: known,
      calendarNote: known ? '' : HOLIDAYS_NOTE.replace('a 2027', 'a ' + d.slice(0, 4)),
      muhurat: MUHURAT[d] ? `Muhurat trading today (${MUHURAT[d]}): a special evening session; NSE announces its timing in a circular. Not covered here: check nseindia.com.` : null,
      rules };
  }

  /* ======================================================================= ticks */

  /** tickSize(price, day?) -> NSE tick (from Apr 15 2025, the table every skill uses; `day` is accepted but the skills use one table). */
  function tickSize(price, day) { // eslint-disable-line no-unused-vars
    if (price < 250) return 0.01; if (price < 1000) return 0.05; if (price < 5000) return 0.10;
    if (price < 10000) return 0.50; if (price < 20000) return 1.00; return 5.00;
  }
  /** roundTick(price, tick?, mode='nearest'|'down'|'up') — in paise like size.py, so 1215.35 stays exact. tick defaults to the table's. */
  function roundTick(price, tick, mode = 'nearest') {
    const t = Math.round((tick || tickSize(price)) * 100);
    const p = pyRound(price * 100, 4);
    const n = p / t;
    const k = mode === 'down' ? Math.floor(n + 1e-9) : mode === 'up' ? Math.ceil(n - 1e-9) : Math.floor(n + 0.5);
    return pyRound(k * t / 100, 2);
  }
  /** roundDownTick(p, tick?) — e.g. 1215.35 at 0.10 -> 1215.30. */
  const roundDownTick = (p, tick) => roundTick(p, tick, 'down');
  /** roundUpTick(p, tick?). */
  const roundUpTick = (p, tick) => roundTick(p, tick, 'up');
  /** onTick(price, tick?) -> true when the price already sits on the tick grid. */
  const onTick = (price, tick) => Math.abs(roundTick(price, tick, 'nearest') - Number(price)) < 0.001;
  /** circuits(prevClose, bandPct) -> { upper (rounded down), lower (rounded up) } or nulls. */
  function circuits(prevClose, band) {
    if (prevClose == null || band == null) return { upper: null, lower: null };
    return { upper: roundTick(prevClose * (1 + band / 100), null, 'down'), lower: roundTick(prevClose * (1 - band / 100), null, 'up') };
  }

  /* ======================================================================= bars */

  function barStartSec(b) {
    if (b.t != null) { const t = Number(b.t); return t > 1e11 ? Math.floor(t / 1000) : t; }
    if (b.d && b.time) return Math.floor(istToMs(b.d, b.time) / 1000);
    return null;
  }
  function inferInterval(bars) {
    let best = null;
    for (let i = 1; i < bars.length; i++) {
      const a = barStartSec(bars[i - 1]), b = barStartSec(bars[i]);
      if (a != null && b != null && b > a && (best == null || b - a < best)) best = b - a;
    }
    return best && best <= 60 ? 1 : 5;
  }
  /** One IST session's bars on the grid: [{ ...bar, start (sec), startMin, slot, endMin }], de-duplicated by slot, ascending. */
  function dayBars(bars, day, stepMin, closeMin = CLOSE_MIN) {
    const step = stepMin * 60; const by = {};
    for (const b of bars || []) {
      const t = barStartSec(b); if (t == null || t % step) continue;          // the live tick (11:24:35) is not a bar
      if (b.c == null || !isFinite(b.c)) continue;                            // empty bars are skipped, never fatal
      const z = ist(t * 1000); if (z.day !== day) continue;
      if (z.minutes < OPEN_MIN || z.minutes >= closeMin) continue;
      const slot = Math.floor((z.minutes - OPEN_MIN) / stepMin);
      by[slot] = Object.assign({}, b, { start: t, startMin: z.minutes, endMin: z.minutes + stepMin, slot, v: Number(b.v) || 0 });
    }
    return Object.keys(by).map(Number).sort((a, b) => a - b).map((k) => by[k]);
  }

  /** openingRange(bars, { orMinutes=15, day, intervalMin, now }) -> { high, low, mid, bars, expected, complete, from:'09:15', to:'09:30', avgVolume } | null. */
  function openingRange(bars, { orMinutes = 15, day, intervalMin, now } = {}) {
    const step = intervalMin || inferInterval(bars || []);
    if (!day) { const last = (bars || []).length ? barStartSec(bars[bars.length - 1]) : null; if (last == null) return null; day = ist(last * 1000).day; }
    const n = orMinutes / step;
    let rows = dayBars(bars, day, step).filter((b) => b.slot < n);
    if (now != null) { const ns = toMs(now) / 1000; rows = rows.filter((b) => b.start + step * 60 <= ns); }
    if (!rows.length) return null;
    const high = Math.max(...rows.map((b) => b.h)), low = Math.min(...rows.map((b) => b.l));
    const vb = rows.filter((b) => b.v > 0);
    const orEnd = OPEN_MIN + orMinutes;
    let complete = rows.length === n;
    if (now != null) { const z = ist(now); complete = z.day > day || (z.day === day && z.minutes >= orEnd); }
    return { high: r2(high), low: r2(low), mid: pyRound((high + low) / 2, 4), bars: rows.length, expected: n, complete,
      from: '09:15', to: minToHm(orEnd), avgVolume: vb.length ? Math.round(sum(vb.map((b) => b.v)) / vb.length) : null };
  }

  /* ======================================================================= entry (india-entry evaluate) */

  /**
   * entryCheck(bars, { setup='orb'|'level', level, orMinutes=15, intervalMin=5, minVolumeX=0, now, day, noEntriesBefore='09:30',
   *   noEntriesAfter='14:45', cas=true, extraHolidays })
   * -> { status:'not-open'|'closed'|'forming'|'waiting'|'triggered'|'expired'|'no-data', phase, text, lines, reason, day, level,
   *      or:{high,low,mid,bars,expected,complete,from,to,avgVolume}|null, trigger:{time:'HH:MM' (close), timeLabel:'9:50 AM', barStart, price,
   *      barIndex, volume, volX, pctOver}|null, last:{barStart, close}|null, gapPct (last close vs level, %), forming:{barStart, price, closes}|null,
   *      minutesSince, sessionClose, squareOff, nextOpen, noEntriesBefore, noEntriesAfter }
   * `day` (optional) replays a past session: with now on a later day it is read as after that day's close.
   */
  function entryCheck(bars, opts = {}) {
    const { setup = 'orb', level, orMinutes = 15, intervalMin = 5, minVolumeX = 0, cas = true, extraHolidays } = opts;
    const noBefore = opts.noEntriesBefore || '09:30', noAfter = opts.noEntriesAfter || '14:45';
    if (intervalMin !== 5 && intervalMin !== 1) throw new Error('intervalMin is 5 or 1');
    if (!(orMinutes > 0) || orMinutes % intervalMin) throw new Error(`orMinutes must be a whole number of ${intervalMin}m bars`);
    if (setup !== 'orb' && setup !== 'level') throw new Error('setup is orb or level');
    if (setup === 'level' && (level == null || !isFinite(level))) throw new Error('a level setup needs a level (for example a 20-day high)');
    if (opts.now == null) throw new Error('entryCheck needs now (a Date or epoch ms)');
    const step = intervalMin; const nOr = orMinutes / step;
    let z = ist(opts.now); let nowSec = Math.floor(toMs(opts.now) / 1000);
    if (opts.day && opts.day < z.day) { z = { day: opts.day, minutes: 24 * 60 - 1 }; nowSec = Math.floor(istToMs(opts.day, '23:59') / 1000); }
    const day = z.day; const local = z.minutes;
    const rules = sessionRules(cas, day);
    const res = { status: 'waiting', phase: '', reason: '', day, setup, orMinutes, intervalMin, level: null, or: null, trigger: null,
      last: null, gapPct: null, forming: null, minutesSince: null, sessionClose: rules.close, squareOff: rules.squareOff,
      sessionLabel: rules.label, nextOpen: null, noEntriesBefore: noBefore, noEntriesAfter: noAfter, calendarKnown: calendarKnown(day, extraHolidays) };
    const why = tradingDayReason(day, extraHolidays);
    const finish = () => { res.lines = describeEntry(res, local); res.text = res.lines.join('\n'); return res; };
    if (why) {
      res.status = 'closed'; res.phase = 'closed'; res.reason = `the NSE is closed today (${why})`;
      res.nextOpen = (nextTradingDay(day, extraHolidays) || '?') + ' 09:15';
      return finish();
    }
    const openM = OPEN_MIN, closeM = hmToMin(rules.close);
    const before = hmToMin(noBefore), cutoff = Math.min(hmToMin(noAfter), closeM);
    const orEnd = openM + orMinutes;
    res.noEntriesAfter = minToHm(cutoff);
    const all = dayBars(bars, day, step, closeM);
    const closed = [];
    for (const b of all) {
      if (b.start + step * 60 <= nowSec) closed.push(b);
      else if (b.startMin <= local) res.forming = { barStart: minToHm(b.startMin), price: r2(b.c), closes: ampm(b.endMin) };
    }
    res.barsClosed = closed.length;
    if (local < openM) {
      res.status = 'not-open'; res.phase = 'pre-open';
      const pre = local >= PRE_OPEN_MIN ? ` (pre-open order entry ${rules.preOpen})` : '';
      res.reason = `the NSE opens at 9:15${setup === 'orb' ? ` and the ${orMinutes}-minute range is set at ${shortClock(orEnd)}` : ''}${pre}; continuous trading ends ${rules.close} today (${rules.strict ? 'CAS stock' : 'non-CAS stock'})`;
      return finish();
    }
    const orBars = closed.filter((b) => b.slot < nOr);
    const volBars = orBars.filter((b) => b.v > 0);                      // Yahoo books 0 on most NSE 09:15 bars
    const avgVol = volBars.length ? sum(volBars.map((b) => b.v)) / volBars.length : null;
    if (orBars.length) {
      const hi = Math.max(...orBars.map((b) => b.h)), lo = Math.min(...orBars.map((b) => b.l));
      res.or = { high: r2(hi), low: r2(lo), mid: pyRound((hi + lo) / 2, 4), bars: orBars.length, expected: nOr, complete: local >= orEnd,
        from: '09:15', to: minToHm(orEnd), avgVolume: avgVol != null ? Math.round(avgVol) : null };
    }
    let lvl;
    if (setup === 'orb') {
      if (local < orEnd) {
        res.status = 'forming'; res.phase = 'forming';
        res.reason = `${orBars.length} of ${nOr} range bars closed; the range is set at ${shortClock(orEnd)}`;
        return finish();
      }
      if (!orBars.length) { res.status = 'no-data'; res.phase = 'open'; res.reason = 'no bars for the opening range'; return finish(); }
      lvl = Math.max(...orBars.map((b) => b.h));
    } else lvl = Number(level);
    res.level = r2(lvl);
    const firstSlot = setup === 'orb' ? nOr : 0;
    let trig = null; const thin = [];
    for (const b of closed) {
      if (b.slot < firstSlot || b.endMin < before || b.endMin > cutoff) continue;
      if (b.c > lvl) {
        const vx = avgVol ? b.v / avgVol : null;
        if (minVolumeX && (vx == null || vx < minVolumeX)) { thin.push(b); continue; }
        trig = b; break;                                                  // one trigger a day: the first close above
      }
    }
    const last = closed.length ? closed[closed.length - 1] : null;
    if (last) { res.last = { barStart: minToHm(last.startMin), close: r2(last.c) }; res.gapPct = r2(100 * (last.c / lvl - 1)); }
    const what = setup === 'orb' ? 'the range high' : 'the level';
    if (trig) {
      const vx = avgVol ? trig.v / avgVol : null;
      res.status = 'triggered'; res.phase = local < closeM ? 'open' : 'after-close';
      res.reason = `the ${shortClock(trig.startMin)} bar closed above ${what}`;
      res.trigger = { time: minToHm(trig.endMin), timeLabel: ampm(trig.endMin), barStart: minToHm(trig.startMin), barIndex: trig.slot,
        price: r2(trig.c), volume: trig.v, volX: vx == null ? null : r2(vx), pctOver: r2(100 * (trig.c / lvl - 1)) };
      res.minutesSince = local - trig.endMin;
      return finish();
    }
    if (!closed.length) { res.status = 'no-data'; res.phase = 'open'; res.reason = `no bars for ${day} yet`; return finish(); }
    const whatP = setup === 'orb' ? `close above the range high ${inr(lvl)}` : `close above ${inr(lvl)}`;
    if (local >= cutoff) {
      res.status = 'expired'; res.phase = local >= closeM ? 'after-close' : 'after-cutoff';
      res.reason = `no ${whatP} by ${shortClock(cutoff)}, the last time for a new entry` +
        (local >= closeM ? `; continuous trading ended at ${rules.close} (${rules.strict ? 'CAS stock' : 'non-CAS stock'})` : '');
      return finish();
    }
    res.phase = 'open';
    if (last.c > lvl && thin.includes(last)) {
      res.reason = `the ${shortClock(last.startMin)} bar closed above at ${inr(last.c)} but on ${fx(avgVol ? last.v / avgVol : 0)}x the range's volume, under your ${fx(minVolumeX)}x`;
    } else if (last.c > lvl && last.endMin < before) {
      res.reason = `the ${shortClock(last.startMin)} bar closed above at ${inr(last.c)}, but no entries before ${shortClock(before)} (config)`;
    } else {
      const gap = lvl - last.c;
      res.reason = `last close ${inr(last.c)} (${shortClock(last.startMin)} bar), ${inr(Math.abs(gap))} ${gap >= 0 ? 'under' : 'over'} ` +
        `${setup === 'orb' ? 'the range high ' + inr(lvl) : 'the level ' + inr(lvl)} (${(100 * (last.c / lvl - 1) >= 0 ? '+' : '') + fx(100 * (last.c / lvl - 1))}%)`;
    }
    return finish();
  }
  function describeEntry(res, local) {
    const LABEL = { triggered: 'TRIGGERED', waiting: 'WAITING', expired: 'EXPIRED', 'no-data': 'NO DATA', closed: 'MARKET CLOSED', 'not-open': 'NOT OPEN YET', forming: 'RANGE FORMING' };
    const out = [];
    if (res.or) out.push(`Opening range 9:15-${shortClock(hmToMin(res.or.to))}: high ${inr(res.or.high)}, low ${inr(res.or.low)} (${res.or.bars} of ${res.or.expected} bars${res.or.complete ? '' : ', still forming'}).`);
    const t = res.trigger;
    if (t) {
      out.push(`TRIGGERED ${t.timeLabel} at ${inr(t.price)}: the ${t.barStart.replace(/^0/, '')} bar (bar ${t.barIndex}) closed above ${res.setup === 'orb' ? 'the range high' : 'the level'} ${inr(res.level)} (${(t.pctOver >= 0 ? '+' : '') + fx(t.pctOver)}%).`);
      if (res.minutesSince > res.intervalMin && res.last) out.push(`That was ${res.minutesSince} minutes ago; the last close is ${inr(res.last.close)} (${res.last.barStart} bar). A late entry is a different trade: the price, the stop distance and the odds have moved.`);
      out.push(res.minutesSince > res.intervalMin ? 'Nothing was placed.' : 'This is the moment to get in, if you take the trade. Nothing was placed.');
      out.push('Next: set the stop and the target BEFORE you buy.');
    } else {
      out.push(`${LABEL[res.status] || res.status.toUpperCase()}  ${res.reason}.`);
      const f = res.forming;
      if (f && res.status === 'waiting' || f && res.status === 'forming') out.push(`The ${f.barStart.replace(/^0/, '')} bar is still forming (${inr(f.price)} so far, closes ${f.closes}): it does not count until it closes.`);
      if (res.status === 'expired') out.push('No entry on this setup today. Nothing was placed.');
      if (res.nextOpen) out.push(`Next open: ${res.nextOpen} IST.`);
    }
    if (!res.calendarKnown) out.push(`No NSE holiday list for ${res.day.slice(0, 4)} here (NSE has not published it): check nseindia.com for this date.`);
    return out;
  }

  /* ======================================================================= exit plan (india-exit compute) */

  const ATR_BARS = 14;
  /** atrOf(bars, n=14) -> { atr, bars }: average true range of the last n bars; the first bar uses its own high - low. */
  function atrOf(bars, n = ATR_BARS) {
    const trs = []; let prev = null;
    for (const b of bars) { let tr = b.h - b.l; if (prev != null) tr = Math.max(tr, Math.abs(b.h - prev), Math.abs(b.l - prev)); trs.push(tr); prev = b.c; }
    const use = trs.slice(-n); return { atr: use.length ? sum(use) / use.length : null, bars: use.length };
  }
  const STOP_MODES = { mid: 'or_mid', 'or-mid': 'or_mid', or_mid: 'or_mid', low: 'or_low', 'or-low': 'or_low', or_low: 'or_low', price: 'price', pct: 'pct', atr: 'atr' };
  const R_WORDS = { 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five' };

  /**
   * exitPlan({ entry, or:{high,low}, stopMode='mid'|'low'|'price'|'pct'|'atr', stopValue, atr, atrMult, atrBars, targetR=2, targetPrice, tick,
   *   lowerCircuit, upperCircuit, minRewardRisk=1, day, cas=true, flatBy='auto', entryTime })
   * -> { ok, entry, stop, risk (per share), riskPct, target1R, target, targetR, rr, tick, stopLabel, stopDetail, targetLabel, flatBy, squareOff,
   *      errors:[], warnings:[], text }   (exit.py compute: stop rounded DOWN to the tick, targets rounded DOWN, refusals as exit.py words them)
   */
  function exitPlan(o = {}) {
    const errors = [], warnings = [];
    const fail = (msg) => { errors.push(msg); return { ok: false, entry: null, stop: null, risk: null, riskPct: null, target1R: null, target: null, targetR: null, rr: null, tick: null, errors, warnings, text: 'Refused: ' + msg }; };
    const tk = o.tick != null ? Number(o.tick) : null;
    const rt = (p, mode) => roundTick(p, tk, mode);
    const mode = STOP_MODES[String(o.stopMode || 'mid').toLowerCase()];
    if (!mode) return fail(`stopMode is mid, low, price, pct or atr (got ${JSON.stringify(o.stopMode)})`);
    if (o.entry == null || !(Number(o.entry) > 0)) return fail('the entry price must be above ₹0');
    const e = rt(Number(o.entry), 'nearest');
    if (!(e > 0)) return fail('the entry price must be above ₹0');
    let raw, label, detail = '';
    const orr = o.or || {};
    if (mode === 'or_mid' || mode === 'or_low') {
      if (orr.high == null || orr.low == null) return fail(`an ${mode.replace('_', '-')} stop needs the opening range (high and low)`);
      const ohP = paise(orr.high), olP = paise(orr.low);
      if (ohP <= olP) return fail(`the opening-range high ${inr(orr.high)} must be above its low ${inr(orr.low)}`);
      if (mode === 'or_mid') { raw = (ohP + olP) / 200; label = 'opening-range midpoint'; detail = `(${inr(ohP / 100)} + ${inr(olP / 100)}) / 2 = ${inr(raw)}`; }
      else { raw = olP / 100; label = 'opening-range low'; }
    } else if (mode === 'price') {
      if (!(Number(o.stopValue) > 0)) return fail('a price stop needs a number above 0');
      raw = Number(o.stopValue); label = 'your price';
    } else if (mode === 'pct') {
      const pv = Number(o.stopValue);
      if (!(pv > 0)) return fail('a pct stop needs a number above 0');
      if (pv >= 100) return fail('a pct stop needs X under 100');
      raw = e * (1 - pv / 100); label = `${numTxt(pv)}% under the entry`; detail = `${inr(e)} x (1 - ${numTxt(pv)}%) = ${String(pyRound(raw, 6))}`;
    } else {
      const k = Number(o.atrMult != null ? o.atrMult : o.stopValue);
      if (o.atr == null) return fail("an atr stop needs the session's bars");
      if (!(k > 0)) return fail('an atr stop needs a multiple above 0');
      const a = pyRound(Number(o.atr), 6); const nb = o.atrBars || ATR_BARS;
      raw = e - k * a; label = `${numTxt(k)} x ATR(${nb}) under the entry`;
      detail = `ATR ₹${numTxt(pyRound(a, 4))} over the ${nb} bars to the entry${nb < ATR_BARS ? ' (fewer than 14 so far)' : ''}`;
    }
    const stop = rt(raw, 'down');
    if (Math.abs(stop - raw) > 1e-9) {
      const tt = `rounded down to the ${inr(tk != null ? tk : tickSize(stop))} tick`;
      detail = detail ? detail + ', ' + tt : `${inr(raw)} ${tt}`;
    }
    if (stop >= e) return fail(`the stop ${inr(stop)} (${label}) is at or above the entry ${inr(e)}: a long's stop goes under the entry`);
    if (stop <= 0) return fail(`the stop works out to ${inr(stop)}: pick a stop above ₹0`);
    if (o.lowerCircuit != null && stop < Number(o.lowerCircuit)) return fail(`the stop ${inr(stop)} is below today's lower circuit ${inr(o.lowerCircuit)}: the price cannot trade there, so the stop would never fill at that price. Tighten it to ${inr(o.lowerCircuit)} or above, or skip the trade.`);
    const riskP = paise(e) - paise(stop); const risk = riskP / 100;
    const floorRisk = e * 0.05 / 100;
    if (risk < floorRisk - 1e-9 || riskP < Math.round((tk != null ? tk : tickSize(e)) * 100)) return fail(`the stop is ${inr(risk)} under the entry, less than 0.05% of the price (${inr(floorRisk)} on ${inr(e)}) or one tick: too tight to survive the spread, normal wiggle would stop you out. Widen it.`);
    let target, targetR, tLabel;
    if (o.targetPrice != null) {
      target = rt(Number(o.targetPrice), 'down'); tLabel = null;
    } else {
      targetR = Number(o.targetR != null ? o.targetR : 2);
      if (!(targetR > 0)) return fail('the target needs an R multiple above 0, like 1R or 2R');
      const rawT = (paise(e) + targetR * riskP) / 100;
      target = rt(rawT, 'down');
      tLabel = `${numTxt(targetR)}R (${Number.isInteger(targetR) && R_WORDS[targetR] ? R_WORDS[targetR] : numTxt(targetR)} times the risk)` + (Math.abs(target - rawT) > 1e-9 ? ', rounded down to the tick' : '');
    }
    if (target <= e) return fail(`the target ${inr(target)} is at or below the entry ${inr(e)}: a long's target goes above it`);
    const numr = (paise(target) - paise(e)) * 100;
    const rr = Math.floor((2 * numr + riskP) / (2 * riskP)) / 100;          // Decimal ROUND_HALF_UP to 0.01
    if (tLabel == null) { tLabel = `your price (${ratioTxt(rr)}R)`; targetR = rr; }
    const target1R = rt((paise(e) + riskP) / 100, 'down');
    // flat-by (exit.py resolve_flat_by), only when the plan's day is given
    let flatBy = null, squareOff = null;
    if (o.day) {
      const rules = sessionRules(o.cas === undefined ? true : o.cas, o.day); squareOff = rules.squareOff;
      let fb = String(o.flatBy || 'auto').trim(); if (fb.toLowerCase() === 'auto') fb = rules.flatByDefault;
      if (hmToMin(fb) == null) return fail(`flat-by ${JSON.stringify(o.flatBy)} is not a time like 15:10`);
      if (hmToMin(fb) <= OPEN_MIN) return fail(`flat-by ${fb} is before the 9:15 AM open`);
      if (fb >= rules.squareOff) {
        warnings.push(`Flat-by ${fb} is at or after Zerodha's ${rules.squareOff} MIS auto square-off for this stock (${rules.strict ? 'CAS stock' : 'non-CAS stock'}; ₹50 + GST per order it squares off): moved to ${rules.flatByDefault}.`);
        fb = rules.flatByDefault;
      }
      if (o.entryTime && hmToMin(o.entryTime) >= hmToMin(fb)) return fail(`the entry at ${ampm(hmToMin(o.entryTime))} is at or after your flat-by ${fb}: there is no time left to hold it`);
      flatBy = fb;
    }
    if (o.upperCircuit != null && e >= Number(o.upperCircuit) * 0.99) warnings.push(`The entry ${inr(e)} is within 1% of the upper circuit ${inr(o.upperCircuit)}: it can lock there with no sellers, and india-risk blocks entries at or near it.`);
    if (o.upperCircuit != null && target > Number(o.upperCircuit)) warnings.push(`The target ${inr(target)} is above today's upper circuit ${inr(o.upperCircuit)}: it cannot fill today.`);
    const mrr = o.minRewardRisk != null ? Number(o.minRewardRisk) : 1.0;
    if (mrr && rr < mrr) warnings.push(`Reward:risk ${ratioTxt(rr)} is under your min_reward_risk ${numTxt(mrr)} in the config: india-risk checks that.`);
    const riskPct = Math.floor((2 * riskP * 10000 / paise(e) + 1) / 2) / 100;   // (risk / e * 100) half-up to 0.01
    const tick = tk != null ? tk : tickSize(e);
    const lines = [
      `  Entry         ${inr(e)}${o.entryTime ? ' at ' + ampm(hmToMin(o.entryTime)) : ''}`,
      `  Stop          ${inr(stop)}  ${label}${detail ? ': ' + detail : ''}`,
      `  Target        ${inr(target)}  ${tLabel}`,
      `  Risk a share  ${inr(risk)} (${riskPct.toFixed(2)}% of the entry)`,
      `  Reward:risk   ${ratioTxt(rr)}`,
    ];
    if (flatBy) lines.push(`  Flat by       ${flatBy} IST, win or lose: no overnight hold (Zerodha squares off MIS at ${squareOff})`);
    lines.push(`  Tick          ${inr(tick)} (${tk != null ? 'broker instrument' : 'NSE tick-size table'})`);
    lines.push('A stop is a plan, not a guarantee: a gap or a fast market can fill past it.');
    return { ok: true, entry: e, stop, risk, riskPct, target1R, target, targetR, rr, tick, stopLabel: label, stopDetail: detail, targetLabel: tLabel,
      flatBy, squareOff, errors, warnings, text: lines.concat(warnings).join('\n') };
  }

  /* ======================================================================= charges and sizing (india-budget) */

  /**
   * zerodhaCharges({ buyValue, sellValue, product='MIS'|'CNC', exchange='NSE'|'BSE' }) -> { brokerage, stt, exchange, sebi, stamp, gst, total }
   * Zerodha's list as of 2026-10 (size.py): intraday brokerage min(₹20, 0.03%) per executed order (delivery 0); STT 0.025% on the intraday
   * sell (0.1% both sides delivery); NSE 0.00297% / BSE 0.00375%; SEBI ₹10 a crore; stamp 0.003% intraday buy (0.015% delivery);
   * GST 18% on brokerage + exchange + SEBI. Each part rounded to the paisa; total = the unrounded sum, rounded. (No IPFT line in size.py.)
   */
  function zerodhaCharges({ buyValue = 0, sellValue = 0, product = 'MIS', exchange = 'NSE' } = {}) {
    const intraday = String(product).toUpperCase() !== 'CNC';
    const turnover = buyValue + sellValue;
    let brokerage = 0;
    if (intraday) for (const v of [buyValue, sellValue]) if (v > 0) brokerage += Math.min(20.0, 0.0003 * v);
    const stt = intraday ? 0.00025 * sellValue : 0.001 * turnover;
    const exch = (String(exchange).toUpperCase() === 'BSE' ? 0.0000375 : 0.0000297) * turnover;
    const sebi = 0.000001 * turnover;
    const stamp = (intraday ? 0.00003 : 0.00015) * buyValue;
    const gst = 0.18 * (brokerage + exch + sebi);
    const total = ((((brokerage + stt) + exch) + sebi) + stamp) + gst;
    return { brokerage: r2(brokerage), stt: r2(stt), exchange: r2(exch), sebi: r2(sebi), stamp: r2(stamp), gst: r2(gst), total: r2(total) };
  }
  /** lossAtStop(qty, entry, stop, product, exchange) -> { loss, charges }: rupees lost if the stop fills at the stop, round-trip charges included. */
  function lossAtStop(qty, entry, stop, product = 'MIS', exchange = 'NSE') {
    if (qty <= 0) return { loss: 0, charges: zerodhaCharges({ buyValue: 0, sellValue: 0, product, exchange }) };
    const ch = zerodhaCharges({ buyValue: qty * entry, sellValue: qty * stop, product, exchange });
    return { loss: r2(qty * (paise(entry) - paise(stop)) / 100 + ch.total), charges: ch };
  }
  function maxLossShares(cap, entry, stop, product, exchange) {
    const risk = (paise(entry) - paise(stop)) / 100;
    if (cap == null || cap <= 0 || risk <= 0) return 0;
    let n = Math.floor(cap / risk + 1e-9);
    while (n > 0 && lossAtStop(n, entry, stop, product, exchange).loss > cap + 0.005) n--;
    return n;
  }
  function sharesFor(amount, per) { const u = paise(amount), p = paise(per); return p <= 0 || u <= 0 ? 0 : Math.floor(u / p); }

  /**
   * sizePosition({ entry, stop, target, budget=50000, maxLossPerTrade=500, maxPositionPct=75, positionCap (₹, overrides the pct),
   *   maxOrder=40000, minOrder=100, cash (portfolio cash, optional), cashBufferPct=10, cashBuffer (₹, overrides the pct), minRewardRisk=1,
   *   product='MIS', exchange='NSE', limit (LIMIT price), price (a FRESH last price), tick, series, symbol, blocked:[] })
   * -> { ok, qty, decidedBy (label), decidedByKey, limits:[{ key:'maxLoss'|'positionCap'|'maxOrder'|'cash', label, maxQty, inr, per, text, binds }],
   *      entry, entryFrom:'plan'|'price'|'limit', stop, target, risk, rewardRisk, value, charges (at the stop), lossAtStop, priceLoss,
   *      chargesAtTarget, gainAtTarget (net), cashBuffer, cashAvailable, refusal, errors:[], warnings:[], text }
   */
  function sizePosition(o = {}) {
    const errors = [], warnings = [];
    const product = String(o.product || 'MIS').toUpperCase(), exchange = String(o.exchange || 'NSE').toUpperCase();
    const out = (extra) => Object.assign({ ok: false, qty: 0, decidedBy: null, decidedByKey: null, limits: [], errors, warnings, text: errors.join(' ') }, extra || {});
    if (!['MIS', 'CNC'].includes(product)) { errors.push(`product must be MIS (intraday) or CNC (delivery), got ${JSON.stringify(o.product)}`); return out(); }
    if (!['NSE', 'BSE'].includes(exchange)) { errors.push(`this pack trades NSE and BSE equities only; the plan says ${JSON.stringify(o.exchange)}`); return out(); }
    for (const k of ['entry', 'stop', 'target']) if (!(num(o[k]) > 0)) { errors.push(`the plan needs a positive ${k} (run the exit planner); an order needs entry, stop and target`); return out(); }
    const sym = String(o.symbol || '').toUpperCase();
    if (sym && (o.blocked || []).map((b) => String(b).toUpperCase()).includes(sym)) { errors.push(`${sym} is on your blocked list`); return out(); }
    const series = String(o.series || '').toUpperCase();
    if (product === 'MIS' && (series === 'BE' || series === 'BZ')) { errors.push(`${sym || 'this stock'} is series ${series} (trade-to-trade): no intraday (MIS) allowed, delivery only`); return out(); }
    const budget = Number(o.budget != null ? o.budget : (o.cash != null ? o.cash : 0));
    if (!(budget > 0)) { errors.push('no budget: set the budget in your rules'); return out(); }
    const bufPct = o.cashBufferPct != null ? Number(o.cashBufferPct) : 10;
    if (!(bufPct >= 0 && bufPct < 100)) { errors.push('cash_buffer_pct must be between 0 and 100'); return out(); }
    const tk = o.tick || null;
    let ref, refFrom;
    if (o.limit != null) { ref = roundTick(Number(o.limit), tk, 'nearest'); refFrom = 'limit'; }
    else if (o.price != null && roundTick(Number(o.price), tk) > roundTick(Number(o.entry), tk)) { ref = roundTick(Number(o.price), tk); refFrom = 'price'; }
    else { ref = roundTick(Number(o.entry), tk); refFrom = 'plan'; }
    const stop = roundTick(Number(o.stop), tk, 'down'), target = roundTick(Number(o.target), tk, 'down');
    if (stop >= ref) { errors.push(`the stop ${fx(stop)} is not below the entry ${fx(ref)}; a long trade needs its stop underneath`); return out(); }
    if (target <= ref) { errors.push(`the target ${fx(target)} is not above the entry ${fx(ref)}: the move has already happened. Skip it or make a new plan`); return out(); }
    const riskC = paise(ref) - paise(stop), rewardC = paise(target) - paise(ref), risk = riskC / 100;
    const cashBuffer = o.cashBuffer != null ? r2(Number(o.cashBuffer)) : r2(budget * bufPct / 100);
    let available = budget - cashBuffer;
    let cashNote = `budget ${money(budget)} minus the ${money(cashBuffer)} cash buffer`;
    if (o.cash != null && o.cash - cashBuffer < available - 0.005) { available = o.cash - cashBuffer; cashNote = `cash ${money(o.cash)} minus the ${money(cashBuffer)} buffer`; }
    available = Math.max(r2(available), 0);
    const limits = [];
    const maxLoss = o.maxLossPerTrade !== undefined ? num(o.maxLossPerTrade) : 500;
    if (maxLoss) {
      const n = maxLossShares(maxLoss, ref, stop, product, exchange);
      limits.push({ key: 'maxLoss', label: 'max loss', inr: maxLoss, per: risk, maxQty: n,
        text: `${money(maxLoss)} max loss, ${fx(risk)} risk a share + charges (${n} -> ${money(lossAtStop(n, ref, stop, product, exchange).loss)})` });
    }
    const capPct = o.maxPositionPct !== undefined ? num(o.maxPositionPct) : 75;
    if (o.positionCap != null || capPct) {
      const cap = o.positionCap != null ? r2(Number(o.positionCap)) : r2(budget * capPct / 100);
      limits.push({ key: 'positionCap', label: 'position cap', inr: cap, per: ref, maxQty: sharesFor(cap, ref),
        text: o.positionCap != null ? `${money(cap)} / ${fx(ref)}` : `${sizeNum(capPct)}% of ${money(budget)} = ${money(cap)} / ${fx(ref)}` });
    }
    const maxOrder = o.maxOrder !== undefined ? num(o.maxOrder) : 40000;
    if (maxOrder) limits.push({ key: 'maxOrder', label: 'max order', inr: maxOrder, per: ref, maxQty: sharesFor(maxOrder, ref), text: `${money(maxOrder)} / ${fx(ref)}` });
    limits.push({ key: 'cash', label: 'cash', inr: available, per: ref, maxQty: sharesFor(available, ref), text: `${cashNote} = ${money(available)} / ${fx(ref)}` });
    const qty = Math.max(0, Math.min(...limits.map((l) => l.maxQty)));
    const bound = limits.find((l) => l.maxQty === qty);
    for (const l of limits) l.binds = l === bound;
    const value = r2(qty * ref);
    const ls = lossAtStop(qty, ref, stop, product, exchange);
    const chT = qty > 0 ? zerodhaCharges({ buyValue: qty * ref, sellValue: qty * target, product, exchange }) : zerodhaCharges({ product, exchange });
    const gainAtTarget = r2(qty * rewardC / 100 - (qty > 0 ? chT.total : 0));
    const mrr = o.minRewardRisk !== undefined ? num(o.minRewardRisk) : 1.0;
    let refusal = null;
    if (qty === 0) {
      if (bound.key === 'maxLoss') refusal = `one share loses ${money(lossAtStop(1, ref, stop, product, exchange).loss)} at the stop (entry ${fx(ref)} minus stop ${fx(stop)}, plus charges), more than your ${money(maxLoss)} max loss per trade. No order. Skip this trade, or plan a closer stop.`;
      else refusal = `one share of ${sym || 'this stock'} costs ${money(ref)}, more than your ${bound.label} limit (${bound.text}). No order.`;
    } else if (mrr && rewardC < mrr * riskC - 1e-9) {
      refusal = `reward:risk ${fx(rewardC / riskC)} (target ${fx(target)}, entry ${fx(ref)}, stop ${fx(stop)}) is under your minimum ${sizeNum(mrr)}, so the risk check would block it. No order. Skip it, or make a new plan.`;
    } else if (o.upperCircuit != null && ref >= o.upperCircuit * 0.99 - 0.005) {
      refusal = `the entry ${fx(ref)} is at or within 1% of today's upper circuit ${fx(o.upperCircuit)}: the risk check would block it. No order.`;
    } else if (value < Number(o.minOrder != null ? o.minOrder : 100) - 0.005) {
      refusal = `${qty} share${qty === 1 ? '' : 's'} of ${sym || 'this stock'} is ${money(value)}, under your ${money(o.minOrder != null ? o.minOrder : 100)} minimum order. No order.`;
    }
    if (refusal) errors.push(refusal);
    const text = refusal || `${qty} shares, bound by your ${bound.label} (${qty} x ${fx(risk)} + ${money(ls.charges.total)} charges = ${money(ls.loss)} at the stop). ${qty} shares = ${money(value)}.`;
    return { ok: !refusal, qty, decidedBy: bound.label, decidedByKey: bound.key, limits, entry: ref, entryFrom: refFrom, stop, target, risk,
      rewardRisk: r2(rewardC / riskC), value, charges: ls.charges, lossAtStop: ls.loss, priceLoss: r2(qty * riskC / 100),
      chargesAtTarget: chT, gainAtTarget, cashBuffer, cashAvailable: available, refusal, errors, warnings, text };
  }

  /* ======================================================================= risk (india-risk check, day-trade entry rules) */

  /** check.py DEFAULTS (= india-budget config.example.json with budget 50000). */
  const DEFAULT_RISK_CONFIG = Object.freeze({
    budget: 50000, cash_buffer_pct: 10, max_position_pct: 75, max_order_inr: 40000, min_order_inr: 100,
    max_loss_per_trade_inr: 500, max_daily_loss_inr: 1500, max_trades_per_day: 3, max_orders_per_day: 10,
    min_reward_risk: 1.0, require_stop: true, no_entries_before: '09:30', no_entries_after: '14:45', flat_by: 'auto',
    product: 'MIS', exchange: 'NSE', broker: 'zerodha', paper: true, blocked: [], allow_options: false, allow_margin: false,
    allow_short: false, cas_symbols_extra: [], non_cas_symbols: [],
  });
  const SYMBOL_RX = /^[A-Z0-9][A-Z0-9&-]{0,19}$/;
  const DERIV_RX = /(\d{2}[A-Z]{3}FUT|\d+(CE|PE))$/;
  const PAISA = 0.005;

  /**
   * riskCheck(order, config = DEFAULT_RISK_CONFIG, day = {})
   *   order: { symbol, exchange='NSE', side='BUY', qty, entry, stop, target, product='MIS', orderType='MARKET'|'LIMIT', limitPrice,
   *            freshPrice (a FRESH last price, under 15 min old), series, band (%), prevClose, upperCircuit, lowerCircuit (broker limits, win),
   *            flatBy, tick, now (required), cas=true, extraHolidays }
   *   day:   { trades (entries placed today), orders (orders placed today; default = trades), riskUsed (sum of the max losses of today's
   *            entries; else realisedLoss + openRisk), placedSymbols:[symbols bought today], cash (default config.budget), positionValue (₹ held in this symbol), accountValue }
   * -> { pass, checks:[{ rule, ok, text }], blocked:[reasons], warnings:[], entry, entryFrom, risk, charges, maxLoss, rr, upperCircuit, lowerCircuit, text }
   * Every rule check.py applies to a long day-trade entry; an exit (a sell of shares held) is not modelled here.
   */
  function riskCheck(order = {}, config = DEFAULT_RISK_CONFIG, day = {}) {
    const c = Object.assign({}, DEFAULT_RISK_CONFIG, config || {});
    const checks = [], warnings = [], info = [];
    const add = (rule, ok, text) => { checks.push({ rule, ok: !!ok, text }); };
    if (order.now == null) throw new Error('riskCheck needs order.now (a Date or epoch ms)');
    const z = ist(order.now); const today = z.day; const hmNow = z.hhmm;
    const sym = String(order.symbol || '').trim().toUpperCase();
    const exch = String(order.exchange || 'NSE').toUpperCase();
    const side = String(order.side || 'BUY').toLowerCase();
    const product = String(order.product || c.product || 'MIS').toUpperCase();
    const typ = String(order.orderType || (order.limitPrice != null ? 'LIMIT' : 'MARKET')).toUpperCase();
    const cas = order.cas === undefined ? true : order.cas;
    const rules = sessionRules(cas, today);
    const tk = order.tick || null;
    const q = num(order.qty);
    // format
    const fmt = [];
    if (!sym) fmt.push('format: no tradingsymbol');
    if (!['NSE', 'BSE'].includes(exch)) fmt.push(['NFO', 'BFO', 'MCX', 'CDS'].includes(exch) ? `asset: ${exch} is a derivatives exchange; this pack trades NSE / BSE equities only` : `format: exchange must be NSE or BSE, got ${JSON.stringify(order.exchange)}`);
    if (side !== 'buy' && side !== 'sell') fmt.push(`format: transaction_type must be BUY or SELL, got ${JSON.stringify(order.side)}`);
    if (q == null || q <= 0 || Math.abs(q - Math.round(q)) > 1e-9) fmt.push(`format: quantity must be a whole number of shares, got ${JSON.stringify(order.qty)}`);
    if (product === 'NRML' || product === 'MTF') fmt.push(`asset: product ${product} is margin / derivatives; this pack uses MIS (intraday) or CNC (delivery) only`);
    else if (!['MIS', 'CNC'].includes(product)) fmt.push(`format: product must be MIS or CNC, got ${JSON.stringify(order.product)}`);
    if (typ === 'LIMIT' && !(num(order.limitPrice) > 0)) fmt.push('format: a LIMIT order needs a price');
    if (typ === 'LIMIT' && num(order.limitPrice) > 0 && !onTick(order.limitPrice, tk)) fmt.push(`format: price ${order.limitPrice} is not on the tick (${numTxt(tk || tickSize(order.limitPrice))}); Kite rejects it, use ${fx(roundTick(order.limitPrice, tk))}`);
    add('format', !fmt.length, fmt.length ? fmt.join('; ') : 'a whole-share NSE/BSE equity order');
    const asset = [];
    if (sym && DERIV_RX.test(sym)) { if (!c.allow_options) asset.push(`asset: ${sym} looks like a future or an option; derivatives are off ("allow_options": false)`); }
    else if (sym && !SYMBOL_RX.test(sym)) asset.push(`asset: ${sym} does not look like an NSE / BSE equity symbol`);
    add('asset', !asset.length, asset.length ? asset.join('; ') : 'cash equity');
    if (side === 'sell') add('short', false, `short: selling more ${sym} than you hold (0 shares); short selling is off. This pack plans longs only`);
    // the reference price
    let ref = null, refFrom = null;
    if (typ === 'LIMIT') { ref = num(order.limitPrice); refFrom = 'limit'; }
    if (ref == null) {
      const cands = [[num(order.entry), 'plan'], [num(order.freshPrice), 'price']].filter(([p]) => p);
      if (cands.length) {
        const best = cands.reduce((a, b) => (b[0] > a[0] ? b : a));
        ref = roundTick(best[0], tk); refFrom = best[1];
        if (refFrom === 'price' && num(order.entry) && order.freshPrice > order.entry + PAISA) info.push(`${sym} last ${fx(order.freshPrice)} is above the plan's entry ${fx(order.entry)}: the risk is measured from ${fx(ref)}`);
      }
    }
    const value = q && ref ? q * ref : null;
    if (value == null && q) add('price', false, `price: no price for ${sym} to value a ${numTxt(q)}-share order`);
    // session: square-off, flat-by, closing auction
    const known = calendarKnown(today, order.extraHolidays);
    if (!known) warnings.push(`the built-in holiday list covers ${HOLIDAY_YEARS.join(', ')} only and ${today.slice(0, 4)} is not published in it: fetch NSE's list`);
    const openDay = isTradingDay(today, order.extraHolidays);
    if (cas === null) warnings.push(`CAS status of ${sym} unknown: the stricter CAS rules apply (square-off ${rules.squareOff})`);
    const sq = product === 'MIS' && openDay && hmNow >= rules.squareOff;
    add('square-off', !sq, sq ? `square-off: it is ${hmNow} IST, at or after Zerodha's ${rules.squareOff} MIS auto square-off for ${sym} (${rules.label}); Zerodha closes open MIS positions itself (₹50 + GST an order)` : `before Zerodha's ${rules.squareOff} MIS square-off`);
    if (product === 'MIS') {
      const rawFb = String(order.flatBy || c.flat_by || 'auto');
      const bad = rawFb.toLowerCase() !== 'auto' && /^\d{2}:\d{2}$/.test(rawFb) && rawFb >= rules.squareOff;
      add('flat-by', !bad, bad ? `flat_by: ${rawFb} is at or after Zerodha's ${rules.squareOff} MIS square-off for ${sym}: plan to be out earlier ("auto" = ${rules.flatByDefault})` : `flat by ${resolveFlatBy(rawFb, rules).flatBy}`);
    }
    if (openDay && rules.close <= hmNow && hmNow < '15:30') add('window', false, `window: continuous trading in ${sym} ended at ${rules.close} IST (closing auction); no new entries`);
    // blocked, series, circuit, size
    const blocked = (c.blocked || []).map((b) => String(b).toUpperCase()).includes(sym);
    add('blocked', !blocked, blocked ? `blocked: ${sym} is on your blocked list` : 'not on your blocked list');
    const series = String(order.series || '').toUpperCase();
    if ((series === 'BE' || series === 'BZ') && product === 'MIS') add('series', false, `series: ${sym} is series ${series} (trade-to-trade): no intraday (MIS) allowed, every trade must be delivered (CNC)`);
    else { add('series', true, series ? `series ${series}` : 'series not given: not checked'); if (series && series !== 'EQ' && series !== 'BE' && series !== 'BZ') warnings.push(`series ${series} for ${sym}: this pack is built for EQ shares`); if (!series) warnings.push('no series given: BE/BZ (trade-to-trade) not checked'); }
    let upper = null, lower = null, circuitSrc = null;
    if (order.upperCircuit != null) {
      upper = Number(order.upperCircuit); lower = order.lowerCircuit != null ? Number(order.lowerCircuit) : null; circuitSrc = 'broker instrument limits';
      const near = ref && ref >= upper * 0.99 - PAISA;
      add('circuit', !near, near ? `circuit: the entry ${fx(ref)} is ${ref >= upper - PAISA ? 'at' : 'within 1% of'} today's upper circuit ${fx(upper)} (${circuitSrc} ${fx(lower || 0)}-${fx(upper)}); at the circuit there are no sellers and you may not get out` : `circuit ${fx(lower || 0)} to ${fx(upper)} (${circuitSrc})`);
    } else if (order.band && order.prevClose) {
      const cc = circuits(Number(order.prevClose), Number(order.band)); upper = cc.upper; lower = cc.lower;
      circuitSrc = `NSE sec_list ${numTxt(order.band)}% band on the ${fx(order.prevClose)} previous close`;
      const near = ref && ref >= upper * 0.99 - PAISA;
      add('circuit', !near, near ? `circuit: the entry ${fx(ref)} is ${ref >= upper - PAISA ? 'at' : 'within 1% of'} the upper circuit ${fx(upper)} (${numTxt(order.band)}% band on the ${fx(order.prevClose)} previous close); at the circuit there are no sellers and you may not get out` : `circuit ${fx(lower)} to ${fx(upper)} (${circuitSrc})`);
    } else {
      add('circuit', true, 'no price band to check (No Band / F&O stock, or no band and previous close given)');
      if (order.band && !order.prevClose) warnings.push(`${sym} has a ${numTxt(order.band)}% price band but no previous close to measure it from: circuit not checked`);
    }
    if (value != null) {
      const sz = [];
      if (value < Number(c.min_order_inr || 0) - PAISA) sz.push(`size: ${money(value)} is under your ${money(c.min_order_inr)} minimum order`);
      if (c.max_order_inr && value > Number(c.max_order_inr) + PAISA) sz.push(`size: ${money(value)} is over your ${money(c.max_order_inr)} max order`);
      add('size', !sz.length, sz.length ? sz.join('; ') : `${money(value)} order`);
    }
    // account
    const cash = day.cash != null ? Number(day.cash) : num(c.budget);
    if (cash == null) add('account', false, 'account: no portfolio cash and no budget in the config: nothing to check the order against');
    else if (value != null && side === 'buy') {
      const held = Number(day.positionValue || 0);
      const total = day.accountValue != null ? Number(day.accountValue) : cash + held;
      const bufferInr = total * Number(c.cash_buffer_pct || 0) / 100;
      const after = cash - value;
      if (after < -PAISA && !c.allow_margin) add('cash', false, `cash: needs ${money(value)} but only ${money(cash)} cash; that would be margin (MIS leverage, borrowed money)`);
      else if (after < bufferInr - PAISA) add('cash', false, `cash: leaves ${money(Math.max(after, 0))} cash, under your ${pctTxt(c.cash_buffer_pct)}% buffer of ${money(bufferInr)}`);
      else add('cash', true, `leaves ${money(after)} cash (buffer ${money(bufferInr)})`);
      const posAfter = held + value; const lim = total * Number(c.max_position_pct || 100) / 100;
      const over = total > 0 && posAfter > lim + PAISA;
      add('position', !over, over ? `position: ${sym} would be ${money(posAfter)}, ${(100 * posAfter / total).toFixed(1)}% of the ${money(total)} account, over your ${pctTxt(c.max_position_pct)}% cap` : `${sym} would be ${(100 * posAfter / total).toFixed(1)}% of the account`);
    }
    // stop, loss, reward:risk
    let maxLoss = null, riskPs = null, rr = null, ch = null;
    const stop = num(order.stop), target = num(order.target);
    if (side === 'buy') {
      if (!stop) {
        if (c.require_stop !== false) add('stop', false, 'stop: no stop. Every entry needs one ("require_stop": true): a stop from the exit plan');
        else warnings.push('no stop: the max loss is not capped, so it is not counted in the daily loss');
      } else if (ref) {
        if (stop >= ref - PAISA) add('stop', false, `stop: the stop ${fx(stop)} must be below the entry ${fx(ref)} for a BUY`);
        else {
          add('stop', true, `stop ${fx(stop)} under the entry ${fx(ref)}`);
          if (lower != null && stop < lower - PAISA) warnings.push(`the stop ${fx(stop)} is below the lower circuit ${fx(lower)}: if the stock locks at the circuit the stop cannot fill`);
          const riskC = Math.round(Math.abs(ref - stop) * 100); riskPs = riskC / 100;
          const shares = q || 0;
          ch = zerodhaCharges({ buyValue: shares * ref, sellValue: shares * stop, product, exchange: exch });
          maxLoss = r2(shares * riskC / 100 + ch.total);
          const cap = num(c.max_loss_per_trade_inr);
          const overL = cap && maxLoss > cap + PAISA;
          add('loss', !overL, overL ? `loss: ${numTxt(shares)} shares x ${fx(riskPs)} risk a share = ${money(shares * riskC / 100)} + ${money(ch.total)} charges = ${money(maxLoss)} at the stop, over your ${money(cap)} max loss per trade`
            : `max loss ${money(maxLoss)} incl. ${money(ch.total)} charges${cap ? ' (limit ' + money(cap) + ')' : ''}`);
          const minRr = num(c.min_reward_risk);
          if (target) {
            if (target <= ref + PAISA) add('target', false, `target: the target ${fx(target)} must be above the entry ${fx(ref)}`);
            else {
              rr = pyRound(Math.round(Math.abs(target - ref) * 100) / riskC, 2);
              const lowRr = minRr && rr < minRr - 1e-9;
              add('reward:risk', !lowRr, lowRr ? `reward:risk: ${fx(rr)} (target ${fx(target)}, entry ${fx(ref)}, stop ${fx(stop)}) is under your minimum ${numTxt(minRr)}` : `reward:risk ${fx(rr)}${minRr ? ' (min ' + numTxt(minRr) + ')' : ''}`);
            }
          } else if (minRr) add('reward:risk', false, `reward:risk: no target to measure it against (min_reward_risk ${numTxt(minRr)})`);
        }
      }
      const daily = num(c.max_daily_loss_inr);
      const used = day.riskUsed != null ? Number(day.riskUsed) : day.lossAtRisk != null ? Number(day.lossAtRisk) : Number(day.realisedLoss || 0) + Number(day.openRisk || 0);
      if (daily && maxLoss != null) {
        const overD = used + maxLoss > daily + PAISA;
        add('daily loss', !overD, overD ? `daily loss: ${money(used)} already at risk today plus ${money(maxLoss)} for this one = ${money(used + maxLoss)}, over your ${money(daily)} daily loss limit` : `${money(used + maxLoss)} of ${money(daily)} daily loss`);
      }
      const capT = Math.trunc(Number(c.max_trades_per_day || 0)); const trades = Number(day.trades || 0);
      if (capT) add('trades', trades < capT, trades >= capT ? `trades: ${trades} entries placed today plus 0 passed earlier in this batch, your limit is ${capT} a day` : `${trades} of ${capT} trades before this`);
      // entry window (check.py window_check)
      const bef = c.no_entries_before || null, aft = c.no_entries_after || null;
      if (bef || aft) {
        const stamp = `${WEEKDAYS[z.weekday].slice(0, 3)} ${today} ${hmNow}`;
        let w = null;
        if (!openDay) w = `window: the market is closed today (${tradingDayReason(today, order.extraHolidays)}, ${stamp} IST)`;
        else if (z.minutes < OPEN_MIN || z.minutes >= CLOSE_MIN) w = `window: the market is closed (${stamp} IST; the normal session is 09:15 to 15:30)`;
        else if (bef && hmNow < bef) w = `window: no new entries before ${bef} IST (it is ${hmNow})`;
        else if (aft && hmNow > aft) w = `window: no new entries after ${aft} IST (it is ${hmNow})`;
        add('window', !w, w || `inside ${bef || '09:15'}-${aft || rules.close} IST`);
      }
    }
    const placed = (day.placedSymbols || []).map((s) => String(s).toUpperCase());
    if (placed.includes(sym)) add('duplicate', false, `duplicate: a ${side.toUpperCase()} ${sym} was already placed today`);
    const capN = Math.trunc(Number(c.max_orders_per_day || 0)); const ordersToday = day.orders != null ? Number(day.orders) : Number(day.trades || 0);
    if (capN && ordersToday >= capN) add('daily limit', false, `daily limit: ${ordersToday} placed today plus 0 passed earlier in this batch, your limit is ${capN} a day`);
    if (!c.paper) warnings.push('LIVE account ("paper": false): these orders use real money');
    const blockedReasons = checks.filter((x) => !x.ok).map((x) => x.text);
    const pass = !blockedReasons.length;
    const head = `${pass ? 'PASS ' : 'BLOCK'} ${side.toUpperCase()} ${exch}:${sym} ${q != null ? numTxt(q) : order.qty} shares ${product}, entry`;
    const lines = [head];
    if (stop && ref && riskPs) lines.push(`  entry ${fx(ref)} (${{ plan: "the plan's entry", price: 'the latest price', limit: 'the limit price' }[refFrom]}), stop ${fx(stop)}, target ${target ? fx(target) : 'none'}: risk ${fx(riskPs)} a share`,
      `  max loss ${money(maxLoss)} incl. ${money(ch.total)} charges${num(c.max_loss_per_trade_inr) ? ' (limit ' + money(c.max_loss_per_trade_inr) + ')' : ''}, reward:risk ${rr != null ? fx(rr) : 'n/a'}${num(c.min_reward_risk) ? ' (min ' + numTxt(c.min_reward_risk) + ')' : ''}`);
    lines.push(...info.map((x) => '  ' + x));
    lines.push(...blockedReasons.map((x) => '  BLOCK: ' + x));
    lines.push(...warnings.map((x) => '  warning: ' + x));
    return { pass, checks, blocked: blockedReasons, warnings, entry: ref, entryFrom: refFrom, risk: riskPs, charges: ch, maxLoss, rr,
      upperCircuit: upper, lowerCircuit: lower, circuitSource: circuitSrc, squareOff: rules.squareOff, sessionClose: rules.close, text: lines.join('\n') };
  }

  /* ======================================================================= time machine (india-timemachine) */

  /** Python's random.Random (MT19937, init_by_array seeding, getrandbits-based randbelow): seed 19 matches timemachine.py's draws. */
  function PyRandom(seed) {
    const N = 624, M = 397; const mt = new Uint32Array(N); let mti = N + 1;
    function initGenrand(s) { mt[0] = s >>> 0; for (mti = 1; mti < N; mti++) { const p = mt[mti - 1] ^ (mt[mti - 1] >>> 30); mt[mti] = (Math.imul(1812433253, p) + mti) >>> 0; } }
    function initByArray(key) {
      initGenrand(19650218); let i = 1, j = 0; let k = N > key.length ? N : key.length;
      for (; k; k--) { const p = mt[i - 1] ^ (mt[i - 1] >>> 30); mt[i] = ((mt[i] ^ Math.imul(p, 1664525)) + key[j] + j) >>> 0; i++; j++; if (i >= N) { mt[0] = mt[N - 1]; i = 1; } if (j >= key.length) j = 0; }
      for (k = N - 1; k; k--) { const p = mt[i - 1] ^ (mt[i - 1] >>> 30); mt[i] = ((mt[i] ^ Math.imul(p, 1566083941)) - i) >>> 0; i++; if (i >= N) { mt[0] = mt[N - 1]; i = 1; } }
      mt[0] = 0x80000000;
    }
    function u32() {
      let y;
      if (mti >= N) {
        let kk;
        for (kk = 0; kk < N - M; kk++) { y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff); mt[kk] = mt[kk + M] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); }
        for (; kk < N - 1; kk++) { y = (mt[kk] & 0x80000000) | (mt[kk + 1] & 0x7fffffff); mt[kk] = mt[kk + (M - N)] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); }
        y = (mt[N - 1] & 0x80000000) | (mt[0] & 0x7fffffff); mt[N - 1] = mt[M - 1] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0); mti = 0;
      }
      y = mt[mti++]; y ^= y >>> 11; y ^= (y << 7) & 0x9d2c5680; y ^= (y << 15) & 0xefc60000; y ^= y >>> 18; return y >>> 0;
    }
    let s = Math.abs(Math.trunc(Number(seed) || 0)); const key = [];
    do { key.push(s % 4294967296); s = Math.floor(s / 4294967296); } while (s > 0);
    initByArray(key);
    const getrandbits = (k) => (k <= 0 ? 0 : u32() >>> (32 - k));
    const randbelow = (n) => { if (!n) return 0; const k = Math.floor(Math.log2(n)) + 1; let r = getrandbits(k); while (r >= n) r = getrandbits(k); return r; };
    return { random: () => ((u32() >>> 5) * 67108864 + (u32() >>> 6)) / 9007199254740992, randint: (a, b) => a + randbelow(b - a + 1),
      choice: (arr) => arr[randbelow(arr.length)], randbelow };
  }

  const TM_SESSION_BARS = 75, TM_MAX_FILL = 3, TM_MIN_SESSIONS = 20, TM_SAMPLE_PATHS = 160;
  /** Full past sessions as timemachine.py full_sessions: per day's rules (75 bars, 72 for a CAS day), up to 3 gaps filled flat, 09:15 bar required. */
  function tmSessions(sessions, before, cas) {
    const days = {};
    for (const s of sessions || []) for (const b of s || []) {
      const t = barStartSec(b); if (t == null || t % 300) continue;
      if ([b.o, b.h, b.l, b.c].some((x) => x == null || !isFinite(x))) continue;
      const z = ist(t * 1000); const mins = z.minutes - OPEN_MIN;
      if (mins < 0 || mins >= TM_SESSION_BARS * 5) continue;
      (days[z.day] = days[z.day] || {})[mins / 5] = { o: +b.o, h: +b.h, l: +b.l, c: +b.c, v: +b.v || 0, slot: mins / 5 };
    }
    const full = [], short = [], filled = {}, auction = {};
    for (const d of Object.keys(days).sort()) {
      if (before && d >= before) continue;
      const nb = sessionRules(cas, d).bars5m;
      const s = {}; let cnt = 0; for (const k of Object.keys(days[d])) if (+k < nb) { s[k] = days[d][k]; cnt++; }
      if (nb < TM_SESSION_BARS) auction[d] = TM_SESSION_BARS - nb;
      const gaps = nb - cnt;
      if (s[0] && gaps <= TM_MAX_FILL) {
        const rows = [];
        for (let i = 0; i < nb; i++) { if (s[i]) rows.push(s[i]); else { const pc = rows[rows.length - 1].c; rows.push({ o: pc, h: pc, l: pc, c: pc, v: 0, slot: i, filled: true }); } }
        if (gaps) filled[d] = gaps;
        full.push([d, rows]);
      } else short.push({ date: d, bars: cnt });
    }
    return { full, short, filled, auction };
  }
  function tmUntil(flatBy, cas, day, product, warn) {
    const rules = sessionRules(cas, day || '2099-01-01');
    let until = flatBy && flatBy !== 'auto' ? flatBy : rules.flatByDefault;
    if (product === 'MIS' && until >= rules.squareOff) { warn.push(`the plan's flat_by ${until} is at or after Zerodha's ${rules.squareOff} MIS square-off: replaying to ${rules.flatByDefault} instead`); until = rules.flatByDefault; }
    const um = hmToMin(until);
    if ((um - OPEN_MIN) % 5 || um > hmToMin(rules.close)) throw new Error(`flatBy must be on the 5-minute grid and no later than ${rules.close}, the end of continuous trading (${rules.label})`);
    return { until, last: (um - OPEN_MIN) / 5 - 1, rules };
  }
  function tmCharges(buyV, sellV, product, exchange) { return zerodhaCharges({ buyValue: buyV, sellValue: sellV, product, exchange }).total; }
  const pctile = (a, q) => a[Math.min(a.length - 1, Math.trunc(q * a.length))];
  function tmVerdict(m) {
    const pt = m.pTarget, ps = m.pStop, until = m.until;
    if (pt + ps <= 0) return { line: `No replay reached the target or the stop by ${until}: the price at ${until} decides every one.`, lean: null };
    const r = m.rAtTarget || 1.0; const share = pt / (pt + ps), even = 1 / (1 + r), d = share - even;
    const oneR = Math.abs(r - 1) < 0.005;
    const head = Math.abs(d) < 0.05 ? (oneR ? 'Close to a coin flip' : 'Close to break-even') : Math.abs(d) < 0.15 ? (d > 0 ? 'Leans toward the target' : 'Leans toward the stop') : (d > 0 ? 'Strongly toward the target' : 'Strongly toward the stop');
    const odds = `target first ${(100 * pt).toFixed(1)} % vs stop first ${(100 * ps).toFixed(1)} %`;
    return { line: oneR ? `${head}: ${odds}.` : `${head}: at ${gfmt(pyRound(r, 2))}R the target has to come first in ${(100 * even).toFixed(0)} % of the replays that hit one side; it did in ${(100 * share).toFixed(0)} % (${odds}).`, lean: d };
  }

  /**
   * monteCarlo({ sessions, entry, stop, target, entryTime (the entry bar's CLOSE, e.g. '09:50'; default '09:30'), flatBy ('auto' = 15:00 CAS / 15:10),
   *   n=10000, seed=19, window=2, day (plan date: only sessions before it are used; its rules set the session length), cas=true,
   *   qty, riskInr (default 500 of risk), product='MIS', exchange='NSE' })
   *   sessions: past sessions, each an array of that day's 5-minute bars.
   * -> { n, seed, window, targetFirst, stopFirst, flat (counts), pTarget, pStop, pFlat, pGreen, avgR, avgRNet, rAtTarget, medianClose, p5Close,
   *      p95Close, until, barsLeft, poolSessions, poolFrom, poolTo, qty, qtyFrom, chargesRoundTrip, chargesR, filledBars, auctionSessions,
   *      shortSessions, samplePaths (first 160), verdict, verdictNotes, warnings, text, method }
   */
  function monteCarlo(o = {}) {
    const n = o.n != null ? o.n : 10000, seed = o.seed != null ? o.seed : 19, window = o.window != null ? o.window : 2;
    const cas = o.cas === undefined ? true : o.cas, product = String(o.product || 'MIS').toUpperCase(), exchange = String(o.exchange || 'NSE').toUpperCase();
    if (!(n >= 1 && n <= 1000000)) throw new Error('n must be between 1 and 1,000,000');
    if (!(window >= 0 && window <= 10)) throw new Error('window must be between 0 and 10 bars');
    const entry = Number(o.entry), stop = Number(o.stop), target = Number(o.target);
    if (!(stop < entry && entry < target)) throw new Error(`a buy needs stop < entry < target (got stop ${stop}, entry ${entry}, target ${target})`);
    const et = hmToMin(o.entryTime || '09:30');
    if ((et - OPEN_MIN) % 5) throw new Error(`entryTime ${o.entryTime} is not on the 5-minute grid (use the bar's close, e.g. 09:50)`);
    const k = (et - OPEN_MIN) / 5 - 1;
    if (!(k >= 0 && k <= TM_SESSION_BARS - 2)) throw new Error('the entry must close between 09:20 and 15:25 IST to leave bars to replay');
    const warn = [];
    const { until, last, rules } = tmUntil(o.flatBy, cas, o.day, product, warn);
    const nbars = rules.bars5m;
    if (k > nbars - 2) throw new Error(`the entry at ${o.entryTime} leaves no bars to replay: continuous trading ends at ${rules.close}`);
    if (last <= k) throw new Error(`flatBy ${until} leaves nothing to replay after the ${minToHm(et)} entry`);
    const ss = tmSessions(o.sessions, o.day, cas);
    if (ss.full.length < TM_MIN_SESSIONS) throw new Error(`only ${ss.full.length} full session(s) before ${o.day || 'the plan day'} in the data; the time machine needs at least ${TM_MIN_SESSIONS}`);
    const risk = entry - stop;
    let qty, qtyFrom;
    if (o.qty != null) { qty = o.qty; qtyFrom = `${qty} shares (the plan's size)`; }
    else { const b = o.riskInr != null ? o.riskInr : 500; const q = Math.floor(b / pyRound(risk, 2) + 1e-9); qty = Math.max(1, q); qtyFrom = q >= 1 ? `${q} shares (${inr(b)} risk at the stop / ${inr(pyRound(risk, 2))} a share)` : `1 share (${inr(b)} of risk does not cover one share's ${inr(risk)} risk)`; }
    const pool = Array.from({ length: TM_SESSION_BARS }, () => []);
    for (const [, D] of ss.full) for (let i = 1; i < D.length; i++) { const pc = D[i - 1].c; pool[i].push([D[i].o / pc, D[i].h / pc, D[i].l / pc, D[i].c / pc]); }
    const rTarget = pyRound((target - entry) / risk, 4);
    const rng = PyRandom(seed);
    const slot = (i) => (window === 0 ? i : Math.min(nbars - 1, Math.max(1, i + rng.randint(-window, window))));
    const outcomes = new Array(n), closes = new Array(n), paths = [];
    for (let r = 0; r < n; r++) {
      let p = entry, outcome = null; const keep = r < TM_SAMPLE_PATHS; const path = keep ? [entry] : null;
      for (let i = k + 1; i <= last; i++) {
        const bar = rng.choice(pool[slot(i)]);
        const hi = p * bar[1], lo = p * bar[2], cl = p * bar[3];
        if (outcome === null) { if (lo <= stop) outcome = 'stop'; else if (hi >= target) outcome = 'target'; }   // both in one bar: the stop
        p = cl; if (keep) path.push(pyRound(p, 2));
      }
      outcomes[r] = outcome || 'close'; closes[r] = p; if (keep) paths.push(path);
    }
    let cT = 0, cS = 0, cF = 0, green = 0; const Rs = [], Rn = [];
    for (let r = 0; r < n; r++) {
      const oc = outcomes[r], p = closes[r];
      if (oc === 'target') cT++; else if (oc === 'stop') cS++; else cF++;
      if (oc === 'target' || (oc === 'close' && p > entry)) green++;
      const R = oc === 'target' ? rTarget : oc === 'stop' ? -1.0 : (p - entry) / risk;
      const x = oc === 'target' ? target : oc === 'stop' ? stop : p;
      Rs.push(R); Rn.push(R - tmCharges(entry * qty, x * qty, product, exchange) / (risk * qty));
    }
    const srt = closes.slice().sort((a, b) => a - b);
    const flatCh = zerodhaCharges({ buyValue: entry * qty, sellValue: entry * qty, product, exchange });
    const m = { n, seed, window, targetFirst: cT, stopFirst: cS, flat: cF, pTarget: pyRound(cT / n, 4), pStop: pyRound(cS / n, 4), pFlat: pyRound(cF / n, 4),
      pGreen: pyRound(green / n, 4), avgR: pyRound(mean(Rs), 3), avgRNet: pyRound(mean(Rn), 3), rAtTarget: rTarget,
      medianClose: pyRound(pctile(srt, 0.5), 2), p5Close: pyRound(pctile(srt, 0.05), 2), p95Close: pyRound(pctile(srt, 0.95), 2),
      until, barsLeft: last - k, poolSessions: ss.full.length, poolFrom: ss.full[0][0], poolTo: ss.full[ss.full.length - 1][0],
      qty, qtyFrom, chargesRoundTrip: flatCh.total, chargesR: pyRound(flatCh.total / (pyRound(risk, 2) * qty), 3),
      filledBars: sum(Object.values(ss.filled)), filledSessions: Object.keys(ss.filled).length, auctionSessions: Object.keys(ss.auction).length,
      shortSessions: ss.short, samplePaths: paths, warnings: warn,
      method: `Each of ${n.toLocaleString('en-US')} replays starts at the entry and draws every remaining bar to ${until} whole from the stock's own 5-minute bars at the same time of day (+-${window} bars) over its last ${ss.full.length} full sessions, as ratios to the bar before, scaled to the current price (Python random.Random(seed) draws, same order as timemachine.py). Bar by bar the stop is checked first, then the target: a bar that touches both counts as the stop. Neither by ${until} is flat at that bar's close.` };
    const v = tmVerdict(m); m.verdict = v.line;
    const notes = [];
    if (m.pFlat > 0.40 && v.lean !== null) notes.push(`${(100 * m.pFlat).toFixed(1)} % of the replays hit neither by ${until}; the price at ${until} decides those.`);
    if (v.lean !== null && Math.abs(v.lean) >= 0.05 && m.avgR !== 0 && (m.avgR > 0) !== (v.lean > 0)) notes.push(`Average R is ${(m.avgR >= 0 ? '+' : '') + m.avgR.toFixed(3)} all the same: the replays that hit neither pull it the other way.`);
    if (m.avgR > 0 && m.avgRNet <= 0) notes.push(`After charges the average R is ${(m.avgRNet >= 0 ? '+' : '') + m.avgRNet.toFixed(3)}: on ${qty} shares the round trip costs about ${m.chargesR.toFixed(2)}R a trade.`);
    m.verdictNotes = notes;
    const sg = (x) => (x >= 0 ? '+' : '') + x.toFixed(3);
    m.text = [
      `${n.toLocaleString('en-US')} replays of the rest of the session, ${minToHm(et)} to ${until} IST (${last - k} five-minute bars), seed ${seed}.`,
      `  target first   ${(100 * m.pTarget).toFixed(1)} %`, `  stop first     ${(100 * m.pStop).toFixed(1)} %`,
      `  neither        ${(100 * m.pFlat).toFixed(1)} %   still open at ${until}`, `  green          ${(100 * m.pGreen).toFixed(1)} %   target first, or above the entry at ${until}`,
      `  Price at ${until}: median ${m.medianClose.toFixed(2)}, 90 % of replays between ${m.p5Close.toFixed(2)} and ${m.p95Close.toFixed(2)}.`,
      `  Average R: ${sg(m.avgR)} gross (R = the ${inr(risk)} risk: +${gfmt(rTarget)}R at the target, -1R at the stop).`,
      `  Average R: ${sg(m.avgRNet)} net of charges, for ${qtyFrom}: about ${inr(m.chargesRoundTrip)} a round trip (${product}, ${exchange}) = ${m.chargesR.toFixed(3)}R.`,
      m.verdict, ...notes, ...warn.map((w) => 'Note: ' + w + '.'),
      `A simulation built from the stock's own last ${ss.full.length} full sessions. It is not a prediction. Same seed, same numbers.`,
    ].join('\n');
    return m;
  }

  /**
   * replay({ sessions, setup:'orb', orMinutes=15, stopMode='mid'|'low'|'pct', stopPct, targetR=2, flatBy, day, cas=true, qty, riskInr=500, product, exchange })
   * -> { trades:[{ day, entryTime (bar close), entry, stop, target, outcome:'target'|'stop'|'flat', exitTime, exitPrice, r, rNet, qty }],
   *      sessions, triggered, target, stop, flat, green, avgR, avgRNet, until, text }   (timemachine.py history_replay on every full past session)
   */
  function replay(o = {}) {
    if ((o.setup || 'orb') !== 'orb') return { trades: [], sessions: 0, triggered: 0, target: 0, stop: 0, flat: 0, green: 0, avgR: null, avgRNet: null, text: 'skipped: the history replay knows the opening-range breakout (orb) only' };
    const orMinutes = o.orMinutes || 15; const n = orMinutes / 5;
    if (n < 1 || orMinutes % 5) throw new Error('orMinutes must be a multiple of 5');
    const cas = o.cas === undefined ? true : o.cas, product = String(o.product || 'MIS').toUpperCase(), exchange = String(o.exchange || 'NSE').toUpperCase();
    const targetR = o.targetR != null ? Number(o.targetR) : 2;
    const mode = STOP_MODES[String(o.stopMode || 'mid').toLowerCase()];
    if (!['or_mid', 'or_low', 'pct'].includes(mode)) throw new Error('replay stopMode is mid, low or pct');
    const warn = [];
    const { until, last } = tmUntil(o.flatBy, cas, o.day, product, warn);
    const ss = tmSessions(o.sessions, o.day, cas);
    const qtyRule = (e, risk) => (o.qty != null ? o.qty : Math.max(1, Math.floor((o.riskInr != null ? o.riskInr : 500) / risk + 1e-9)));
    const trades = [];
    for (const [d, D] of ss.full) {
      const rng = D.slice(0, n); const oh = Math.max(...rng.map((b) => b.h)), ol = Math.min(...rng.map((b) => b.l));
      const L = Math.min(last, D.length - 1);
      let kk = null; for (let i = n; i <= L; i++) if (D[i].c > oh) { kk = i; break; }
      if (kk === null) continue;
      const e = roundTick(D[kk].c);
      const s = mode === 'or_mid' ? roundTick((oh + ol) / 2, null, 'down') : mode === 'or_low' ? roundTick(ol, null, 'down') : roundTick(e * (1 - Number(o.stopPct) / 100), null, 'down');
      const risk = e - s; if (risk <= 0) continue;
      const t = roundTick(e + targetR * risk, null, 'down');
      let oc = null, xi = L;
      for (let i = kk + 1; i <= L; i++) { const b = D[i]; if (b.l <= s) { oc = 'stop'; xi = i; break; } if (b.h >= t) { oc = 'target'; xi = i; break; } }
      const cl = D[L].c;
      const R = oc === 'target' ? (t - e) / risk : oc === 'stop' ? -1.0 : (cl - e) / risk;
      const x = oc === 'target' ? t : oc === 'stop' ? s : cl;
      const q = qtyRule(e, risk);
      trades.push({ day: d, entryTime: minToHm(OPEN_MIN + 5 * (kk + 1)), entry: e, stop: s, target: t, outcome: oc || 'flat',
        exitTime: minToHm(OPEN_MIN + 5 * (xi + 1)), exitPrice: pyRound(x, 2), r: pyRound(R, 2), qty: q,
        rNet: pyRound(R - tmCharges(e * q, x * q, product, exchange) / (risk * q), 2) });
    }
    const cnt = (w) => trades.filter((x) => x.outcome === w).length;
    const out = { trades, sessions: ss.full.length, triggered: trades.length, target: cnt('target'), stop: cnt('stop'), flat: cnt('flat'),
      green: trades.filter((x) => x.r > 0).length, avgR: trades.length ? pyRound(meanCents(trades.map((x) => x.r)), 3) : null,
      avgRNet: trades.length ? pyRound(meanCents(trades.map((x) => x.rNet)), 3) : null, until, warnings: warn };
    const sw = { or_mid: 'opening-range midpoint', or_low: 'opening-range low', pct: `${fx(o.stopPct)} % below the entry` }[mode];
    const sg = (x) => (x >= 0 ? '+' : '') + x.toFixed(3);
    out.text = trades.length ? `History: the same rule (${orMinutes}-min opening range, stop at the ${sw}, ${gfmt(targetR)}R target) on each of those ${out.sessions} real sessions fired ${out.triggered} times: ${out.target} target, ${out.stop} stop, ${out.flat} neither. Average R ${sg(out.avgR)} gross, ${sg(out.avgRNet)} net of charges.`
      : `History: the same rule never fired in those ${out.sessions} sessions.`;
    return out;
  }

  /* ======================================================================= scanner (india-scanner) */

  /** scan.py CLI defaults: min price ₹20, min daily turnover ₹5 crore, 30 daily bars needed. */
  const SCAN_DEFAULTS = Object.freeze({ minPrice: 20, minVolume: 0, minTurnover: 5e7, minDailyBars: 30, maxEmpty: 3 });
  const SETUP_LABELS = { breakout_20d: '20-day closing-high breakout', bull_flag: 'bull flag', reclaim_ma20: 'reclaimed the 20-day average', oversold: 'oversold (RSI under 30)', oversold_bounce: 'oversold bounce' };
  /** rsi(closes, n=14) — Wilder's RSI (scan.py). */
  function rsi(closes, n = 14) {
    if (closes.length < n + 1) return null;
    const g = [], lo = [];
    for (let i = 1; i < closes.length; i++) { g.push(Math.max(0, closes[i] - closes[i - 1])); lo.push(Math.max(0, closes[i - 1] - closes[i])); }
    let ag = sum(g.slice(0, n)) / n, al = sum(lo.slice(0, n)) / n;
    for (let i = n; i < g.length; i++) { ag = (ag * (n - 1) + g[i]) / n; al = (al * (n - 1) + lo[i]) / n; }
    return al ? 100 - 100 / (1 + ag / al) : 100.0;
  }
  /** findSetups(closes) -> { tags:[keys], nums:{ rsi, rsiPrev, high20, ma20, runPct, range5Pct } } (closes oldest first, >= 30). */
  function findSetups(c) {
    const L = c.length, last = c[L - 1];
    const hi20 = Math.max(...c.slice(L - 21, L - 1));
    const ma20 = sum(c.slice(L - 20)) / 20, ma20Prev = sum(c.slice(L - 21, L - 1)) / 20;
    const run = c[L - 6] / c[L - 16] - 1;
    const l5 = c.slice(L - 5); const rng5 = (Math.max(...l5) - Math.min(...l5)) / last;
    const r = rsi(c), rPrev = rsi(c.slice(0, -1));
    const tags = [];
    if (last > hi20) tags.push('breakout_20d');
    if (run > 0.10 && rng5 < 0.05) tags.push('bull_flag');
    if (c[L - 2] < ma20Prev && last > ma20) tags.push('reclaim_ma20');
    if (r != null && r < 30) tags.push('oversold');
    if (rPrev != null && rPrev < 30 && last > c[L - 2]) tags.push('oversold_bounce');
    return { tags, nums: { rsi: r, rsiPrev: rPrev, high20: hi20, ma20, ma20Prev, runPct: run * 100, range5Pct: rng5 * 100 } };
  }
  /**
   * scanDaily(bars, { now, minPrice=0, minVolume=0, minTurnover=0, volume, series, band, includeT2T=false })
   *   bars: daily bars { d, c, v? } ascending. With `now`, today's bar is dropped until the 15:30 close (scan.py daily_closes).
   * -> [{ setup, label, detail, level? , price, closeDate, rsi, nearUpperCircuit? }]  ([] when filtered out; .skipped says why)
   */
  function scanDaily(bars, opts = {}) {
    const out = []; out.skipped = null;
    const series = String(opts.series || 'EQ').toUpperCase();
    if ((series === 'BE' || series === 'BZ') && !opts.includeT2T) { out.skipped = 't2t'; return out; }
    let today = null, done = true;
    if (opts.now != null) { const z = ist(opts.now); today = z.day; done = !isTradingDay(today) || z.minutes >= CLOSE_MIN; }
    const byDay = {};
    for (const b of bars || []) {
      if (b.c == null || !isFinite(b.c)) continue;
      const d = b.d || (b.t != null ? ist(barStartSec(b) * 1000).day : null); if (!d) continue;
      if (today && (d > today || (d === today && !done))) continue;
      byDay[d] = { c: Number(b.c), v: b.v };
    }
    const days = Object.keys(byDay).sort(); const closes = days.map((d) => byDay[d].c);
    const price = closes.length ? closes[closes.length - 1] : null;
    const vol = opts.volume != null ? opts.volume : (days.length ? byDay[days[days.length - 1]].v : null);
    const minPrice = opts.minPrice || 0, minVolume = opts.minVolume || 0, minTurnover = opts.minTurnover || 0;
    if (price == null || price < minPrice || (minVolume > 0 && (vol == null || vol < minVolume)) || (minTurnover > 0 && (vol == null || price * vol < minTurnover))) { out.skipped = 'illiquid'; return out; }
    if (closes.length < SCAN_DEFAULTS.minDailyBars) { out.skipped = 'short'; return out; }
    const { tags, nums } = findSetups(closes);
    const L = closes.length, last = closes[L - 1], prev = closes[L - 2];
    const cc = circuits(prev, opts.band != null ? Number(opts.band) : null);
    const nearUC = cc.upper != null && last >= cc.upper * (1 - 0.01);
    const base = { price: r2(last), closeDate: days[L - 1], rsi: nums.rsi == null ? null : pyRound(nums.rsi, 1), nearUpperCircuit: nearUC };
    const detail = {
      breakout_20d: `closed ${inr(last)}, above every close of the 20 sessions before it (high ${inr(nums.high20)})`,
      bull_flag: `up ${fx(nums.runPct, 1)}% over the 10 sessions before the last 5, then the last 5 closes inside a ${fx(nums.range5Pct, 1)}% range (under 5%)`,
      reclaim_ma20: `the close before (${inr(prev)}) was under its 20-day average ${inr(nums.ma20Prev)}; the last close ${inr(last)} is above it (${inr(nums.ma20)})`,
      oversold: `RSI 14 (Wilder) ${fx(nums.rsi, 1)}, under 30`,
      oversold_bounce: `RSI 14 was ${fx(nums.rsiPrev, 1)} yesterday (under 30) and today closed up, ${inr(prev)} to ${inr(last)}`,
    };
    const level = { breakout_20d: r2(nums.high20), reclaim_ma20: r2(nums.ma20) };
    for (const t of tags) out.push(Object.assign({ setup: t, label: SETUP_LABELS[t], detail: detail[t] }, level[t] != null ? { level: level[t] } : {}, base));
    return out;
  }
  /**
   * scanOrb(intradayBars, { now, orMinutes=15, noEntriesAfter='14:45', cas=true, minPrice=0, day })
   * -> { usable, reason, hit:{ price, at:'9:50 AM', time:'09:50', barStart, barIndex, orHigh, orLow, pctOver } | null, check: entryCheck(...) }
   * usable = scan.py usable(): every range bar there and at most 3 empty 5-minute slots from the range to the cutoff.
   */
  function scanOrb(intradayBars, opts = {}) {
    const orMinutes = opts.orMinutes || 15, cas = opts.cas === undefined ? true : opts.cas;
    const check = entryCheck(intradayBars, { setup: 'orb', orMinutes, intervalMin: 5, now: opts.now, day: opts.day, cas,
      noEntriesBefore: minToHm(OPEN_MIN + orMinutes), noEntriesAfter: opts.noEntriesAfter || '14:45' });
    const day = check.day; const nR = orMinutes / 5;
    const rules = sessionRules(cas, day);
    let z = ist(opts.now); if (opts.day && opts.day < z.day) z = { day: opts.day, minutes: 24 * 60 - 1 };
    const cutoffMin = Math.min(z.minutes, hmToMin(rules.close));
    const bars = dayBars(intradayBars, day, 5, hmToMin(rules.close)).filter((b) => b.endMin <= cutoffMin);
    const want = Math.max(0, Math.floor((cutoffMin - OPEN_MIN) / 5));
    let usable = true, reason = '';
    if (want < nR || bars.length < nR || bars.length > want) { usable = false; reason = 'the opening range is not complete yet'; }
    else if (bars.slice(0, nR).some((b, i) => b.slot !== i)) { usable = false; reason = 'an opening-range bar is missing'; }
    else if (want - bars.length > SCAN_DEFAULTS.maxEmpty) { usable = false; reason = `${want - bars.length} empty 5-minute bars: a halt or a thin stock`; }
    if (usable && opts.minPrice && bars[bars.length - 1].c < opts.minPrice) { usable = false; reason = 'under the minimum price'; }
    let hit = null;
    if (usable && check.trigger) hit = { price: check.trigger.price, at: check.trigger.timeLabel, time: check.trigger.time, barStart: check.trigger.barStart,
      barIndex: check.trigger.barIndex, orHigh: check.or.high, orLow: check.or.low, pctOver: check.trigger.pctOver };
    return { usable, reason, hit, check };
  }

  /** NIFTY 50 constituents (hardcoded: the skills download NSE's ind_nifty50list.csv live). See NIFTY50_AS_OF. */
  const NIFTY50 = ['ADANIENT', 'ADANIPORTS', 'APOLLOHOSP', 'ASIANPAINT', 'AXISBANK', 'BAJAJ-AUTO', 'BAJFINANCE', 'BAJAJFINSV', 'BEL', 'BHARTIARTL',
    'CIPLA', 'COALINDIA', 'DRREDDY', 'EICHERMOT', 'ETERNAL', 'GRASIM', 'HCLTECH', 'HDFCBANK', 'HDFCLIFE', 'HINDALCO',
    'HINDUNILVR', 'ICICIBANK', 'INDIGO', 'INFY', 'ITC', 'JIOFIN', 'JSWSTEEL', 'KOTAKBANK', 'LT', 'M&M',
    'MARUTI', 'MAXHEALTH', 'NESTLEIND', 'NTPC', 'ONGC', 'POWERGRID', 'RELIANCE', 'SBILIFE', 'SBIN', 'SHRIRAMFIN',
    'SUNPHARMA', 'TATACONSUM', 'TMPV', 'TATASTEEL', 'TCS', 'TECHM', 'TITAN', 'TRENT', 'ULTRACEMCO', 'WIPRO'];
  /** Note on NIFTY50: from the September 2025 rebalance (INDIGO, MAXHEALTH in), with TATAMOTORS listed as TMPV after the Oct 2025 demerger. Later reviews are not reflected: check NSE's ind_nifty50list.csv. */
  const NIFTY50_AS_OF = '2025-10 (Sep 2025 rebalance; TATAMOTORS -> TMPV). Not verified against NSE after that: the skills fetch ind_nifty50list.csv live.';

  /* ======================================================================= news (india-news) */

  const ANN_TAGS = [
    ['results', /financial result|integrated filing.{0,3}financ|results? update|limited review/i],
    ['board meeting', /board meeting|outcome of (?:the )?board/i],
    ['dividend/bonus/split', /\bdividend\b|\bbonus\b|sub-?division|stock split|split of|record date|book closure/i],
    ['buyback', /\bbuy-?back\b/i],
    ['deal', /acquisition|amalgamation|merger|demerger|scheme of arrangement|sale or disposal|divest|disinvest|joint venture|restructuring|\bstake\b|binding agreement/i],
    ['rating', /credit rating|\bCRISIL\b|\bICRA\b|\bCARE Ratings\b|India Ratings/i],
    ['management', /change in director|appointment|resignation|cessation|\bKMP\b|key managerial|change in management|managing director|\bCEO\b|\bCFO\b|company secretary|auditor/i],
    ['regulatory', /action\(s\) taken or orders passed|\bSEBI\b.{0,40}(?:order|notice|penalt)|show cause|penalt|\border(?:s)? passed\b|\bNCLT\b|\bCCI\b|regulator|GST demand|tax demand/i],
    ['capital', /allotment|preferential|\bQIP\b|rights issue|debenture|\bNCD\b|fund rais|initial public offer|\bIPO\b|\bESOP|\bESOS|warrants/i],
    ['insider/SAST', /insider trading|takeover|\bSAST\b|regulation 31|\bpledge|encumbrance/i],
    ['clarification', /news verification|clarification/i],
    ['meeting/call', /analysts?\/institutional|con\.? call|earnings call|investor meet|investor presentation/i],
    ['risk', /\bdefault\b|insolvency|\bIBC\b|\bfraud\b|forensic|\braid\b|search and seizure|winding up|delay in (?:payment|servicing)|suspension/i],
  ];
  const IMPORTANT_TAGS = new Set(['results', 'dividend/bonus/split', 'buyback', 'deal', 'rating', 'regulatory', 'risk']);
  const ROUTINE = /loss of share certificate|duplicate share|copy of newspaper|newspaper publication|trading window|certificate under sebi|declaration of nav|compliance certificate|reg\.? ?74/i;
  // headline keywords: case-sensitive, exactly as news.py (no re.I)
  const KEYWORDS = [
    ['results', /\bQ[1-4]\b|\bresults?\b|\bearnings\b|\bnet profit\b|\bprofit (?:rises|falls|jumps|drops|up|down)|\brevenue\b|\bPAT\b|\bEBITDA\b|\bguidance\b/],
    ['analyst', /\bupgrade[sd]?\b|\bdowngrade[sd]?\b|target price|price target|\bbuy rating\b|\bsell rating\b|\boverweight\b|\bunderweight\b|\boutperform\b|\bbrokerage[s]?\b|\bJefferies\b|\bCLSA\b|\bMorgan Stanley\b|\bGoldman\b|\bBernstein\b|\bMacquarie\b|\bNomura\b/],
    ['deal', /\bacqui(?:re|res|red|sition)\b|\bmerger\b|\bdemerger\b|\btakeover\b|\bdeal\b|\bstake\b|\bbuyout\b/],
    ['dividend/bonus/split', /\bdividend\b|\bbonus\b|\bstock split\b|\bsplit\b|\brecord date\b|\bbuy-?back\b/],
    ['rating', /\bcredit rating\b|\bCRISIL\b|\bICRA\b|\bMoody['’]?s\b|\bFitch\b|\bS&P\b/],
    ['management', /\bCEO\b|\bCFO\b|\bMD\b|\bchairman\b|\bresign|\bsteps down\b|\bappoint|\bsuccession\b/],
    ['regulatory', /\bSEBI\b|\bNCLT\b|\bCCI\b|\bpenalty\b|\bshow[- ]cause\b|\bprobe\b|\binvestigation\b|\b[Cc]ourt\b|\b[Tt]ribunal\b|\bED\b|\b[Ii]ncome [Tt]ax\b|\bGST\b|\bban\b/],
    ['block/bulk deal', /\bblock deal\b|\bbulk deal\b|\bOFS\b|\boffer for sale\b|\bstake sale\b|\bpromoters? (?:sell|buy)/],
    ['capital', /\bIPO\b|\bQIP\b|\brights issue\b|\bfund ?rais|\bNCD\b|\bpreferential\b/],
    ['risk', /\bdefault\b|\binsolvency\b|\bfraud\b|\braid\b|\bpledge\b|\bleak(?:ed|s)?\b|\bdowngrade\b/],
    ['circuit', /\bupper circuit\b|\blower circuit\b|\bcircuit\b|\btrading halt\b|\bsuspen/],
    ['macro', /\bRBI\b|\brepo rate\b|\bMPC\b|\binflation\b|\bCPI\b|\bGDP\b|\bFIIs?\b|\bFPIs?\b|\bDIIs?\b|\brupee\b|\bcrude\b|\bSensex\b|\bNifty\b|\btariffs?\b|\bbudget\b/],
  ];
  /** news.py MOVE_PCT: a stock this far (%) from yesterday's close is flagged MOVING. */
  const MOVE_PCT = 3.0;
  /**
   * tagNews(text, { kind='filing'|'headline', subject }) -> { tags:[...], important, routine }
   * filing: NSE announcement tags (case-insensitive, checked on subject + text); headline: news.py KEYWORDS (case-sensitive as in news.py).
   * important = a filing with results / dividend/bonus/split / buyback / deal / rating / regulatory / risk that is not routine.
   */
  function tagNews(text, { kind = 'filing', subject = '' } = {}) {
    const hay = (subject ? subject + ' ' : '') + String(text || '');
    if (kind === 'headline') { const tags = KEYWORDS.filter(([, rx]) => rx.test(hay)).map(([l]) => l); return { tags, important: false, routine: false }; }
    const tags = ANN_TAGS.filter(([, rx]) => rx.test(hay)).map(([l]) => l);
    const routine = ROUTINE.test(hay);
    return { tags, important: tags.some((t) => IMPORTANT_TAGS.has(t)) && !routine, routine };
  }

  /* ======================================================================= insiders (india-insiders) */

  const insNum = (t) => { const s = String(t == null ? '' : t).replace(/,/g, '').trim(); if (['', '-', 'NA', 'Nil', 'None'].includes(s)) return null; const v = Number(s); return isFinite(v) ? v : null; };
  const MON = { JAN: 1, FEB: 2, MAR: 3, APR: 4, MAY: 5, JUN: 6, JUL: 7, AUG: 8, SEP: 9, OCT: 10, NOV: 11, DEC: 12 };
  function insDate(text) {
    const s = String(text || '').trim().split(/\s+/)[0]; if (!s || ['-', 'NA', 'Nil'].includes(s)) return null;
    let m;
    if ((m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s)) && MON[m[2].toUpperCase()]) return `${m[3]}-${pad2(MON[m[2].toUpperCase()])}-${pad2(+m[1])}`;
    if ((m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(s))) return `${m[3]}-${pad2(+m[2])}-${pad2(+m[1])}`;
    if ((m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s))) return s;
    return null;
  }
  function insTradingDaysBetween(a, b) { if (b <= a) return 0; let n = 0, d = a; while (d < b) { d = addDays(d, 1); const w = weekdayOf(d); if (w !== 0 && w !== 6 && !HOL_MAP[d]) n++; } return n; }
  function pitAction(txn, mode) {
    const t = String(txn || '').toLowerCase(), m = String(mode || '').toLowerCase();
    if (t.includes('pledge') || m.includes('pledge') || m.includes('revok')) {
      if (t.includes('revok') || m.includes('revok')) return 'pledge revoked';
      if (m.includes('creation')) return 'pledge created';
      if (m.includes('invoc') || t.includes('invoke')) return 'pledge invoked';
      return 'pledge';
    }
    if (t.startsWith('buy')) return 'buy'; if (t.startsWith('sell')) return 'sell'; return t || '?';
  }
  function pitMode(mode) {
    const m = String(mode || '').toLowerCase();
    if (m.includes('esop') || m.includes('esos')) return 'ESOP'; if (m.startsWith('market')) return 'market';
    if (m.includes('off market') || m.includes('off-market')) return 'off-market'; if (m.includes('gift')) return 'gift';
    if (m.includes('pledge') || m.includes('revok')) return 'pledge'; if (m.includes('inter') && m.includes('se')) return 'inter-se transfer';
    if (m === 'others') return 'other'; return m || '?';
  }
  /** classifyPit(raw NSE corporates-pit row) -> { who, category, action ('buy'|'sell'|'pledge created'|...), mode ('market'|'off-market'|'gift'|'ESOP'|...), shares, valueInr (null when NSE has 0), avgPrice, tradeTo, disclosed, lagDays, lagTradingDays, late (> 4 trading days) }. */
  function classifyPit(raw = {}) {
    const tradeFrom = insDate(raw.acqfromDt), tradeTo = insDate(raw.acqtoDt) || tradeFrom, disclosed = insDate(raw.date);
    const row = { kind: 'pit', symbol: String(raw.symbol || '').toUpperCase(), company: raw.company || null, who: String(raw.acqName || '').split(/\s+/).filter(Boolean).join(' '),
      category: raw.personCategory || null, security: raw.secType || null, action: pitAction(raw.tdpTransactionType, raw.acqMode), mode: pitMode(raw.acqMode),
      shares: insNum(raw.secAcq), valueInr: insNum(raw.secVal), beforePct: insNum(raw.befAcqSharesPer), afterPct: insNum(raw.afterAcqSharesPer),
      tradeFrom, tradeTo, disclosed, lagDays: null, lagTradingDays: null, late: false };
    if (row.valueInr === 0) row.valueInr = null;     // gifts, pledges and off-market moves are filed with value 0
    if (row.shares && row.valueInr) row.avgPrice = r2(row.valueInr / row.shares);
    if (tradeTo && disclosed) { row.lagDays = Math.round((Date.parse(disclosed) - Date.parse(tradeTo)) / 86400000); row.lagTradingDays = insTradingDaysBetween(tradeTo, disclosed); row.late = row.lagTradingDays > 4; }
    row.promoter = /promoter/i.test(row.category || '');
    return row;
  }
  /** classifyDeal(row) -> normalised bulk/block deal { kind, date, symbol, client, side, action:'buy'|'sell', shares, price, valueInr, remarks }. Takes NSE CSV, NSE history (BD_*) or plain keys. */
  function classifyDeal(r = {}) {
    if (r.acqName != null) return classifyPit(r);
    const g = (...ks) => { for (const k of ks) if (r[k] != null) return r[k]; return null; };
    const kind = String(g('kind') || 'bulk').toLowerCase();
    const qty = insNum(g('shares', 'qty', 'Quantity Traded', 'BD_QTY_TRD')), price = insNum(g('price', 'Trade Price / Wght. Avg. Price', 'BD_TP_WATP'));
    const side = String(g('side', 'Buy/Sell', 'BD_BUY_SELL') || '').trim().toUpperCase();
    const rem = g('remarks', 'Remarks', 'BD_REMARKS');
    return { kind, date: insDate(g('date', 'Date', 'BD_DT_DATE')), symbol: String(g('symbol', 'Symbol', 'BD_SYMBOL') || '').trim().toUpperCase(),
      security: String(g('security', 'Security Name', 'BD_SCRIP_NAME') || '').trim(), client: String(g('client', 'Client Name', 'BD_CLIENT_NAME') || '').split(/\s+/).filter(Boolean).join(' '),
      side, action: { BUY: 'buy', SELL: 'sell' }[side] || side.toLowerCase(), shares: qty, price,
      valueInr: qty != null && price != null ? r2(qty * price) : null, remarks: ['-', '', null].includes(rem) ? null : rem };
  }
  /** markChurn(deals): flags sameDayBothSides on a client that bought AND sold the same stock the same day (trading, not a position). */
  function markChurn(rows) {
    const sides = {}; const key = (r) => [r.kind, r.date, r.symbol, r.client].join('|');
    for (const r of rows) (sides[key(r)] = sides[key(r)] || new Set()).add(r.action);
    for (const r of rows) r.sameDayBothSides = sides[key(r)].has('buy') && sides[key(r)].has('sell');
    return rows;
  }
  function seqRatio(a, b) {   // difflib.SequenceMatcher(None, a, b).ratio() for short strings (no autojunk below 200 chars)
    const b2j = {}; for (let j = 0; j < b.length; j++) (b2j[b[j]] = b2j[b[j]] || []).push(j);
    const longest = (alo, ahi, blo, bhi) => {
      let bi = alo, bj = blo, bs = 0; let j2 = {};
      for (let i = alo; i < ahi; i++) { const nj = {}; for (const j of b2j[a[i]] || []) { if (j < blo) continue; if (j >= bhi) break; const k = (j2[j - 1] || 0) + 1; nj[j] = k; if (k > bs) { bi = i - k + 1; bj = j - k + 1; bs = k; } } j2 = nj; }
      return [bi, bj, bs];
    };
    let matches = 0; const q = [[0, a.length, 0, b.length]];
    while (q.length) { const [alo, ahi, blo, bhi] = q.pop(); const [i, j, k] = longest(alo, ahi, blo, bhi); if (k) { matches += k; if (alo < i && blo < j) q.push([alo, i, blo, j]); if (i + k < ahi && j + k < bhi) q.push([i + k, ahi, j + k, bhi]); } }
    return a.length + b.length ? 2 * matches / (a.length + b.length) : 1;
  }
  const normName = (n) => String(n || '').toUpperCase().replace(/[^A-Z0-9]+/g, ' ').split(' ').filter(Boolean);
  /** nameMatch(client, query): every query word matches a name word (exact, a 3+ letter prefix, or a close spelling: AGARWAL ~ AGRAWAL). */
  function nameMatch(client, query) {
    const words = normName(client), q = normName(query);
    const ok = (t) => words.some((w) => w === t || (t.length >= 3 && w.startsWith(t)) || (t.length >= 5 && Math.abs(t.length - w.length) <= 2 && t[0] === w[0] && seqRatio(t, w) >= 0.85));
    return q.length > 0 && q.every(ok);
  }
  /**
   * summariseInsiders(rows, { investors:[names], symbols:[...], side }) -> { deals:[...newest first, then by value], pit:[...newest disclosure first], lines:[text] }
   * insiders.py has no net-per-person totals: this applies its own classification (churn flag, pledge/gift/ESOP modes, LATE filings) and order only.
   */
  function summariseInsiders(rows = [], opts = {}) {
    const all = rows.map((r) => (r && r.kind === 'pit' && r.who !== undefined ? Object.assign({}, r) : classifyDeal(r)));
    const deals = markChurn(all.filter((r) => r.kind !== 'pit')).filter((r) => {
      if (opts.side && r.action !== String(opts.side).toLowerCase()) return false;
      if (opts.symbols && !opts.symbols.includes(r.symbol)) return false;
      if (opts.investors && opts.investors.length) { const hit = opts.investors.filter((q) => nameMatch(r.client, q)); if (!hit.length) return false; r.matched = hit; }
      return true;
    }).sort((a, b) => (String(b.date || '').localeCompare(String(a.date || ''))) || ((b.valueInr || 0) - (a.valueInr || 0)));
    const pit = all.filter((r) => r.kind === 'pit').sort((a, b) => String(b.disclosed || '').localeCompare(String(a.disclosed || '')));
    const lines = deals.map((r) => `${r.date} ${r.kind} deal ${r.symbol}: ${r.client} ${r.action} ${r.shares != null ? group(String(Math.trunc(r.shares))) : '?'} shares at ₹${r.price != null ? r.price.toFixed(2) : '?'} = ${r.valueInr != null ? money(Math.round(r.valueInr)) : '?'}${r.sameDayBothSides ? ' (bought and sold the same day: trading, not a position)' : ''}`)
      .concat(pit.map((r) => `${r.who} (${String(r.category || '?').toLowerCase()}), ${r.action}${r.shares != null ? ' ' + group(String(Math.trunc(r.shares))) + ' shares' : ''} of ${r.symbol}${r.valueInr ? ', ' + money(Math.round(r.valueInr)) : ''}, ${r.mode}, traded ${r.tradeTo || '?'}${r.disclosed ? `, on NSE ${r.disclosed}` : ''}${r.lagDays != null ? ` (${r.lagDays} days, ${r.lagTradingDays} trading days later${r.late ? '; LATE: over 4 trading days' : ''})` : ''}`));
    return { deals, pit, lines };
  }

  return {
    // helpers
    pyRound, inr, money, istToMs, addDays, PyRandom,
    // calendar / clock
    NSE_HOLIDAYS, NSE_HOLIDAYS_2027, NSE_2027_PUBLISHED, HOLIDAY_YEARS, HOLIDAYS_NOTE, MUHURAT, CAS_START, PREOPEN_NEW,
    ist, isTradingDay, holidayName, calendarKnown, nextTradingDay, prevTradingDay, sessionRules, resolveFlatBy, marketStatus,
    // ticks / bars / entry / exit
    tickSize, roundTick, roundDownTick, roundUpTick, onTick, circuits, openingRange, entryCheck, atrOf, exitPlan,
    // costs / budget / risk
    zerodhaCharges, lossAtStop, sizePosition, DEFAULT_RISK_CONFIG, riskCheck,
    // time machine
    monteCarlo, replay,
    // scanner
    SCAN_DEFAULTS, rsi, findSetups, scanDaily, scanOrb, NIFTY50, NIFTY50_AS_OF,
    // news / insiders
    MOVE_PCT, tagNews, classifyDeal, classifyPit, markChurn, nameMatch, summariseInsiders,
  };
});
