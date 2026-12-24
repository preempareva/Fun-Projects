/*
 * Puff Tracker numbers, kept separate from the UI so they can be unit-tested.
 * Days are local calendar days. `S` is the saved state: {devices, puffs, budget, taper, tags, resisted, price}.
 * UMD: window.PuffStats in the browser, module.exports in Node.
 */
(function () {
  const DAY = 86400000;
  const startOfDay = t => { const d = new Date(t); d.setHours(0, 0, 0, 0); return d.getTime(); };
  /** start of the day n days before `now` (n = 0 is today) */
  const dayStart = (n, now = Date.now()) => { const d = new Date(now); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - n); return d.getTime(); };
  const nextDay = ds => { const d = new Date(ds); d.setDate(d.getDate() + 1); return d.getTime(); };
  const countBetween = (S, a, b) => { let n = 0; for (const t of S.puffs) if (t >= a && t < b) n++; return n; };
  const countDay = (S, ds) => countBetween(S, ds, nextDay(ds));

  function budgetFor(S, ds) {
    if (S.taper && S.taper.on) {
      const t0 = new Date(S.taper.date + 'T00:00:00').getTime();
      const weeks = Math.max(0, Math.floor((ds - t0) / (7 * DAY)));
      return Math.max(+S.taper.goal || 0, (+S.taper.start || 0) - weeks * (+S.taper.step || 0));
    }
    return S.budget ? +S.budget : null;
  }
  /** completed days since the first puff, oldest first (today excluded) */
  function pastDays(S, now = Date.now()) {
    if (!S.puffs.length) return [];
    const first = startOfDay(S.puffs[0]), out = [];
    for (let ds = first; ds < dayStart(0, now); ds = nextDay(ds)) out.push(ds);
    return out;
  }
  function avg7(S, now = Date.now()) {
    const days = pastDays(S, now).slice(-7);
    if (!days.length) return countDay(S, dayStart(0, now));
    return days.reduce((a, ds) => a + countDay(S, ds), 0) / days.length;
  }
  /** average per day over the first 7 tracked days (needs at least 3 completed days) */
  function baseline(S, now = Date.now()) {
    const days = pastDays(S, now).slice(0, 7);
    if (days.length < 3) return null;
    return days.reduce((a, ds) => a + countDay(S, ds), 0) / days.length;
  }
  function longestStreak(S, now = Date.now()) {
    let best = 0, run = 0;
    for (const ds of pastDays(S, now)) {
      const b = budgetFor(S, ds);
      if (b != null && countDay(S, ds) <= b) { run++; best = Math.max(best, run); } else run = 0;
    }
    return best;
  }
  function longestGap(S) {
    let g = 0; for (let i = 1; i < S.puffs.length; i++) g = Math.max(g, S.puffs[i] - S.puffs[i - 1]);
    return g;
  }

  /** money: cost per puff from the device price; saved = puffs below the first-week baseline, priced */
  function money(S, now = Date.now()) {
    const dev = S.devices[S.devices.length - 1];
    if (!S.price || !dev || !dev.count) return null;
    const cpp = S.price / dev.count;
    const base = baseline(S, now);
    let saved = null;
    if (base != null) {
      // completed days only: a half-finished today would look like a big saving
      const after = pastDays(S, now).slice(7);
      saved = after.length ? after.reduce((a, ds) => a + Math.max(0, base - countDay(S, ds)), 0) * cpp : null;
    }
    return { cpp, today: countDay(S, dayStart(0, now)) * cpp, month: avg7(S, now) * 30 * cpp, saved, baseline: base };
  }

  const TAGS = ['stress', 'boredom', 'after food', 'coffee', 'social', 'driving', 'work break', 'habit'];
  function triggers(S, now = Date.now(), days = 30) {
    const from = dayStart(days - 1, now), counts = {};
    Object.entries(S.tags || {}).forEach(([t, tag]) => { if (+t >= from) counts[tag] = (counts[tag] || 0) + 1; });
    const tagged = Object.values(counts).reduce((a, b) => a + b, 0), total = countBetween(S, from, Infinity);
    return { list: Object.entries(counts).filter(([, n]) => n > 0).sort((a, b) => b[1] - a[1]), tagged, total };
  }
  function resisted(S, now = Date.now()) {
    const r = S.resisted || [];
    return { today: r.filter(x => x.t >= dayStart(0, now)).length, week: r.filter(x => x.t >= dayStart(6, now)).length, all: r.length };
  }

  /** last `days` days with a trailing 7-day average, oldest first */
  function trend(S, now = Date.now(), days = 30) {
    const first = S.puffs.length ? startOfDay(S.puffs[0]) : dayStart(0, now);
    const out = [];
    for (let i = days - 1; i >= 0; i--) {
      const ds = dayStart(i, now), n = countDay(S, ds);
      const win = []; for (let k = 0; k < 7; k++) { const d = dayStart(i + k, now); if (d >= first) win.push(countDay(S, d)); }
      out.push({ ds, n, avg: win.length ? win.reduce((a, b) => a + b, 0) / win.length : 0, tracked: ds >= first, budget: budgetFor(S, ds) });
    }
    return out;
  }

  function badges(S, now = Date.now()) {
    const ls = longestStreak(S, now), gapH = longestGap(S) / 3600000, res = (S.resisted || []).length;
    const base = baseline(S, now), a = avg7(S, now);
    const drop = base ? 1 - a / base : 0;
    const B = [
      ['start', 'Day one', 'Logged your first puff', S.puffs.length > 0, null],
      ['under', 'Under budget', 'Finished a day at or under budget', ls >= 1, null],
      ['streak3', '3-day streak', '3 days in a row under budget', ls >= 3, ls / 3],
      ['streak7', 'One week', '7 days in a row under budget', ls >= 7, ls / 7],
      ['streak30', 'One month', '30 days in a row under budget', ls >= 30, ls / 30],
      ['gap4', 'Four hours', '4 hours between two puffs', gapH >= 4, gapH / 4],
      ['gap8', 'Eight hours', '8 hours between two puffs', gapH >= 8, gapH / 8],
      ['gap24', 'A full day', '24 hours between two puffs', gapH >= 24, gapH / 24],
      ['resist10', 'Ten no-thanks', '10 cravings resisted', res >= 10, res / 10],
      ['resist50', 'Fifty no-thanks', '50 cravings resisted', res >= 50, res / 50],
      ['down25', 'Down a quarter', '7-day average 25% below your first week', drop >= 0.25, base ? Math.max(0, drop / 0.25) : 0],
      ['down50', 'Halfway there', '7-day average 50% below your first week', drop >= 0.5, base ? Math.max(0, drop / 0.5) : 0],
    ];
    return B.map(([id, label, desc, done, p]) => ({ id, label, desc, done, progress: done ? 1 : Math.max(0, Math.min(0.99, p || 0)) }));
  }

  /**
   * Pacing: spread what is left of today's budget evenly until the day ends (S.dayEnd, an hour, default 23).
   * Returns null with no budget or after the day ends; {left: 0} once the budget is used up. Otherwise the
   * gap between puffs that keeps you in budget, and the earliest next puff on that pace (now if no puff today).
   */
  function pace(S, now = Date.now()) {
    const today = dayStart(0, now), b = budgetFor(S, today);
    if (!b) return null;
    const left = b - countDay(S, today);
    if (left <= 0) return { left: 0 };
    const endH = Number.isFinite(+S.dayEnd) && +S.dayEnd > 0 ? Math.min(24, +S.dayEnd) : 23;
    const end = today + endH * 3600000;
    if (now >= end) return null;
    const interval = (end - now) / left;
    let last = null; for (let i = S.puffs.length - 1; i >= 0; i--) if (S.puffs[i] >= today && S.puffs[i] <= now) { last = S.puffs[i]; break; }
    const nextAt = last == null ? now : Math.max(now, last + interval);
    return { left, interval, end, nextAt, wait: nextAt - now };
  }

  /** box breathing for the craving timer: 4 s in, 4 s hold, 4 s out, 4 s hold. size 0..1 = how full the circle is */
  const BREATH = [['Breathe in', 4], ['Hold', 4], ['Breathe out', 4], ['Hold', 4]];
  function breathPhase(sec) {
    const cycle = BREATH.reduce((a, p) => a + p[1], 0);
    let t = ((sec % cycle) + cycle) % cycle, i = 0;
    while (t >= BREATH[i][1]) { t -= BREATH[i][1]; i++; }
    const f = t / BREATH[i][1], size = i === 0 ? f : i === 1 ? 1 : i === 2 ? 1 - f : 0;
    return { i, label: BREATH[i][0], left: Math.ceil(BREATH[i][1] - t), size };
  }

  const api = { DAY, TAGS, startOfDay, dayStart, countDay, budgetFor, pastDays, avg7, baseline, longestStreak, longestGap, money, triggers, resisted, trend, badges, pace, breathPhase };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.PuffStats = api;
})();
