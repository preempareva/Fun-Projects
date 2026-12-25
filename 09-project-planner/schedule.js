/*
 * Scheduling engine for Project Planner (pure functions, no DOM).
 *  - Working-day calendar (Mon-Fri minus holidays)
 *  - Dependencies, critical path (forward and backward pass), slack
 *  - Part-time capacity (days per week) and leave stretch task durations
 *  - Weekly load per person vs capacity
 *  - Slip simulation and baseline comparison
 */
(function (root) {
  const DAY = 864e5;
  const toUTC = s => { const [y, m, d] = s.split('-').map(Number); return Date.UTC(y, m - 1, d); };
  const fromUTC = t => new Date(t).toISOString().slice(0, 10);
  const addDays = (s, n) => fromUTC(toUTC(s) + n * DAY);
  const weekday = s => new Date(toUTC(s)).getUTCDay();
  const weekKey = s => { const t = toUTC(s); const d = new Date(t); const dow = (d.getUTCDay() + 6) % 7; return fromUTC(t - dow * DAY); }; // Monday of the week

  function calendar(start, holidays, len = 1200) {
    const hol = new Set(holidays || []);
    const days = []; let s = start;
    while (days.length < len) { const w = weekday(s); if (w !== 0 && w !== 6 && !hol.has(s)) days.push(s); s = addDays(s, 1); }
    const index = new Map(days.map((d, i) => [d, i]));
    // first working index on or after a date
    const idxOf = date => {
      if (!date || date <= start) return 0;
      let s2 = date; for (let k = 0; k < 14; k++) { if (index.has(s2)) return index.get(s2); s2 = addDays(s2, 1); }
      return days.length - 1;
    };
    return { days, idxOf };
  }

  function topo(tasks) {
    const byId = new Map(tasks.map(t => [t.id, t]));
    const indeg = new Map(tasks.map(t => [t.id, 0]));
    const succ = new Map(tasks.map(t => [t.id, []]));
    tasks.forEach(t => (t.deps || []).forEach(d => { if (byId.has(d) && d !== t.id) { indeg.set(t.id, indeg.get(t.id) + 1); succ.get(d).push(t.id); } }));
    const q = tasks.filter(t => indeg.get(t.id) === 0).map(t => t.id);
    const order = [];
    while (q.length) { const id = q.shift(); order.push(id); succ.get(id).forEach(s => { indeg.set(s, indeg.get(s) - 1); if (indeg.get(s) === 0) q.push(s); }); }
    const cyclic = tasks.filter(t => !order.includes(t.id)).map(t => t.id);
    return { order: order.concat(cyclic), succ, cyclic: new Set(cyclic) };
  }

  // working days the calendar must hold: enough for the latest "start after" date plus every task run back to back
  // at its slowest (part-time, leave). 1,200 days (~4.6 years) was a fixed cap, so a long personal timeline ran off the end.
  function calendarLength(p) {
    let span = 0, work = 0;
    (p.tasks || []).forEach(t => {
      if (t.startAfter && p.start && t.startAfter > p.start) span = Math.max(span, Math.ceil((toUTC(t.startAfter) - toUTC(p.start)) / DAY));
      work += t.duration > 0 ? Math.ceil(t.duration * 10) : 0; // 0.5 days/week stretches a task 10x
    });
    (p.members || []).forEach(m => (m.leave || []).forEach(l => { if (l.from) work += Math.ceil((toUTC(l.to || l.from) - toUTC(l.from)) / DAY) + 1; }));
    return Math.max(1200, span + work + 30);
  }

  /** Working days from a to b, both included (at least 1). Used to turn a date range into a duration. */
  function workdaysInclusive(a, b, holidays) {
    if (!a || !b || b < a) return 1;
    const hol = new Set(holidays || []); let n = 0;
    for (let s = a; s <= b; s = addDays(s, 1)) { const w = weekday(s); if (w !== 0 && w !== 6 && !hol.has(s)) n++; }
    return Math.max(1, n);
  }

  function compute(p) {
    const cal = calendar(p.start, p.holidays, calendarLength(p));
    const members = new Map((p.members || []).map(m => [m.id, m]));
    const leaveIdx = new Map();
    (p.members || []).forEach(m => {
      const set = new Set();
      (m.leave || []).forEach(l => { if (!l.from) return; let s = l.from; const to = l.to || l.from; while (s <= to) { if (cal.days.includes(s)) set.add(cal.idxOf(s)); s = addDays(s, 1); } });
      leaveIdx.set(m.id, set);
    });
    const { order, succ, cyclic } = topo(p.tasks);
    const byId = new Map(p.tasks.map(t => [t.id, t]));
    const S = {};

    for (const id of order) {
      const t = byId.get(id);
      let es = t.startAfter ? cal.idxOf(t.startAfter) : 0;
      if (!cyclic.has(id)) (t.deps || []).forEach(d => { if (S[d]) es = Math.max(es, S[d].ef); });
      const m = members.get(t.ownerId);
      const dpw = m ? Math.max(0.5, Math.min(5, +m.daysPerWeek || 5)) : 5;
      let dur = t.duration > 0 ? Math.ceil(t.duration * 5 / dpw) : 0;
      let ef = es + dur;
      const leave = m ? leaveIdx.get(m.id) : null;
      if (leave && leave.size && dur > 0) {
        // stretch the task by any leave days it overlaps, until stable
        for (let k = 0; k < 6; k++) { let n = 0; for (let i = es; i < ef; i++) if (leave.has(i)) n++; const nef = es + dur + n; if (nef === ef) break; ef = nef; }
      }
      S[id] = { es, ef, effDur: ef - es, dpw };
    }
    const end = Math.max(0, ...Object.values(S).map(s => s.ef));
    // backward pass
    for (let i = order.length - 1; i >= 0; i--) {
      const id = order[i], s = S[id];
      let lf = end;
      (succ.get(id) || []).forEach(x => { if (S[x] && S[x].ls != null) lf = Math.min(lf, S[x].ls); });
      s.lf = lf; s.ls = lf - s.effDur; s.slack = s.ls - s.es; s.critical = s.slack <= 0;
    }
    const dateAt = i => cal.days[Math.max(0, Math.min(cal.days.length - 1, i))];
    Object.entries(S).forEach(([id, s]) => {
      s.dur0 = !(byId.get(id).duration > 0);
      // a milestone lands on the day its predecessors finish
      if (s.dur0) { s.start = s.end = dateAt(Math.max(0, s.es - 1)); }
      else { s.start = dateAt(s.es); s.end = dateAt(s.ef - 1); }
    });
    const endDate = dateAt(Math.max(0, end - 1));

    // weekly load vs capacity per person (open tasks only)
    const load = {}; // memberId -> weekKey -> {load, cap}
    (p.members || []).forEach(m => {
      load[m.id] = {};
      const leave = leaveIdx.get(m.id);
      for (let i = 0; i < Math.max(end, 5); i++) {
        const wk = weekKey(cal.days[i]);
        const cell = load[m.id][wk] = load[m.id][wk] || { load: 0, cap: 0 };
        if (!leave.has(i)) cell.cap += (+m.daysPerWeek || 5) / 5;
      }
    });
    p.tasks.forEach(t => {
      const s = S[t.id]; const m = members.get(t.ownerId);
      if (!m || t.status === 'done' || !t.duration) return;
      const perDay = t.duration / Math.max(1, s.effDur);
      for (let i = s.es; i < s.ef; i++) { const wk = weekKey(cal.days[i]); const c = load[m.id][wk]; if (c) c.load += perDay; }
    });
    const overloads = [];
    Object.entries(load).forEach(([mid, weeks]) => Object.entries(weeks).forEach(([wk, c]) => { if (c.load > c.cap * 1.05 + 0.01) overloads.push({ memberId: mid, week: wk, load: c.load, cap: c.cap }); }));

    return { tasks: S, end, endDate, load, overloads, cyclic: [...cyclic], cal, critical: Object.keys(S).filter(id => S[id].critical) };
  }

  /** Compare two schedules: which tasks moved and by how many working days. */
  function diff(before, after) {
    const moved = [];
    Object.keys(after.tasks).forEach(id => {
      const a = before.tasks[id], b = after.tasks[id];
      if (!a) return;
      const shift = b.ef - a.ef;
      if (shift !== 0) moved.push({ id, shift, from: a.end, to: b.end });
    });
    return { moved: moved.sort((x, y) => y.shift - x.shift), endShift: after.end - before.end, from: before.endDate, to: after.endDate };
  }

  /** What if task `id` takes `days` longer? */
  function simulateSlip(p, id, days) {
    const clone = JSON.parse(JSON.stringify(p));
    const t = clone.tasks.find(x => x.id === id);
    if (t) t.duration = Math.max(0, (+t.duration || 0) + days);
    return diff(compute(p), compute(clone));
  }

  /** Working days between today and a date (negative = past). */
  function workdaysBetween(a, b, holidays) {
    if (a === b) return 0;
    const sign = a < b ? 1 : -1; let s = a, n = 0; const hol = new Set(holidays || []);
    while (s !== b && Math.abs(n) < 5000) { s = addDays(s, sign); const w = weekday(s); if (w !== 0 && w !== 6 && !hol.has(s)) n += sign; }
    return n;
  }

  const api = { compute, diff, simulateSlip, calendar, calendarLength, addDays, toUTC, fromUTC, weekKey, workdaysBetween, workdaysInclusive };
  root.Schedule = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
