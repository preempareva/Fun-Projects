/* Project Planner UI. State lives in localStorage; the schedule is recomputed on every change. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const SCH = window.Schedule, GEN = window.PlanGen;
  const KEY = 'project-planner.v2';
  const STATUSES = [['todo', 'To do'], ['doing', 'In progress'], ['review', 'Review'], ['done', 'Done']];
  const PHASE_COLORS = ['#5b9dff', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#22d3ee', '#fb923c', '#a3e635'];
  // the same hues, deep enough to read as text on the light theme (shared/theme.js)
  const PHASE_COLORS_LIGHT = ['#1d4ed8', '#6d28d9', '#047857', '#b45309', '#be185d', '#0e7490', '#c2410c', '#4d7c0f'];
  const today = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();

  let DB = load();
  let P = null, R = null; // current project, current schedule
  let tab = 'overview';
  AI.mountSettings();
  FP.help({ key: 'project-planner', title: 'How Project Planner works', steps: [
    'Press "New project" and describe it in one line, or add tasks with how long each takes and who does it.',
    'Overview shows how it is going: progress, what is late, and the tasks with no spare time (a delay there moves the end date).',
    'Gantt and Board show the plan; "What if it slips?" shows the new end date if a task takes longer.'],
    note: '"My projects" is your own timeline: fix a date marked ~ in the Plan tab. "New project" plans a team project, or opens a sample to explore. "Edit details" renames a project or moves its dates. Export saves a spreadsheet, a calendar file, a summary or a plan file you can import again.' });

  function load() {
    let db; try { db = JSON.parse(localStorage.getItem(KEY)); } catch { db = null; }
    if (!db || !Array.isArray(db.projects)) db = { projects: [], current: null };
    db.projects = db.projects.filter(p => p && typeof p === 'object').map(normalize);
    return db;
  }
  // a hand-edited or older plan file must not break the scheduler: fill in what is missing, drop what cannot be read
  function normalize(p) {
    const ymd = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '') && !isNaN(Date.parse(s));
    const ids = new Set();
    const id = (v, pre) => { let x = v != null && String(v) ? String(v) : GEN.uid(pre); while (ids.has(x)) x = GEN.uid(pre); ids.add(x); return x; };
    p.id = id(p.id, 'proj');
    p.name = String(p.name || 'Untitled project');
    p.start = ymd(p.start) ? p.start : today;
    p.deadline = ymd(p.deadline) ? p.deadline : '';
    p.holidays = (Array.isArray(p.holidays) ? p.holidays : []).filter(ymd);
    p.members = (Array.isArray(p.members) ? p.members : []).filter(m => m && typeof m === 'object').map(m => ({ ...m, id: id(m.id, 'p'), name: String(m.name || 'Person'), team: String(m.team || 'Team'),
      daysPerWeek: Math.max(0.5, Math.min(5, +m.daysPerWeek || 5)), leave: (Array.isArray(m.leave) ? m.leave : []).filter(l => l && ymd(l.from)).map(l => ({ from: l.from, to: ymd(l.to) && l.to >= l.from ? l.to : l.from })) }));
    p.phases = (Array.isArray(p.phases) ? p.phases : []).filter(ph => ph && typeof ph === 'object').map(ph => ({ ...ph, id: id(ph.id, 'ph'), name: String(ph.name || 'Phase') }));
    const okStatus = new Set(STATUSES.map(x => x[0])), memberIds = new Set(p.members.map(m => m.id));
    p.tasks = (Array.isArray(p.tasks) ? p.tasks : []).filter(t => t && typeof t === 'object').map(t => ({ ...t, id: id(t.id, 't'), title: String(t.title || 'Task'),
      duration: Math.max(0, Math.round(+t.duration || 0)), status: okStatus.has(t.status) ? t.status : 'todo', ownerId: memberIds.has(t.ownerId) ? t.ownerId : '' }));
    const taskIds = new Set(p.tasks.map(t => t.id));
    p.tasks.forEach(t => { t.deps = (Array.isArray(t.deps) ? t.deps : []).map(String).filter(d => taskIds.has(d) && d !== t.id); if (t.startAfter && !ymd(t.startAfter)) delete t.startAfter; });
    // tasks whose phase is missing go into one "Other" phase, so they still show in Plan
    if (p.tasks.some(t => !p.phases.some(ph => ph.id === t.phaseId))) { const ph = { id: id(null, 'ph'), name: 'Other' }; p.phases.push(ph); p.tasks.forEach(t => { if (!p.phases.some(x => x.id === t.phaseId)) t.phaseId = ph.id; }); }
    if (p.baseline && !(p.baseline.sched && p.baseline.tasks && ymd(p.baseline.endDate))) delete p.baseline;
    return p;
  }
  function persist() { localStorage.setItem(KEY, JSON.stringify(DB)); }
  function commit() { persist(); render(); }
  // phase colours and the Gantt are drawn from JS: draw again when the theme changes
  window.addEventListener('themechange', () => { if (P) render(); });

  /* ---------- helpers ---------- */
  const member = id => (P.members || []).find(m => m.id === id);
  const phase = id => P.phases.find(p => p.id === id);
  const phaseColor = id => (document.documentElement.dataset.theme === 'light' ? PHASE_COLORS_LIGHT : PHASE_COLORS)[Math.max(0, P.phases.findIndex(p => p.id === id)) % PHASE_COLORS.length];
  const fmt = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '-';
  const fmtY = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
  const fmtM = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', year: 'numeric' }) : '-';
  const isEst = t => /^~ /.test(t.title);
  const bare = t => t.title.replace(/^~ /, '');
  const validDate = s => /^\d{4}-\d{2}-\d{2}$/.test(s || '');
  const statusLabel = s => (STATUSES.find(x => x[0] === s) || [s, s || 'To do'])[1];
  const taskNo = () => { const m = new Map(); orderedTasks().forEach((t, i) => m.set(t.id, i + 1)); return m; };
  function orderedTasks() { const out = []; P.phases.forEach(ph => P.tasks.filter(t => t.phaseId === ph.id).forEach(t => out.push(t))); P.tasks.filter(t => !phase(t.phaseId)).forEach(t => out.push(t)); return out; }
  const isOverdue = t => t.status !== 'done' && R.tasks[t.id] && R.tasks[t.id].end < today;
  const teams = () => [...new Set((P.members || []).map(m => m.team))];

  function progress() {
    const work = P.tasks.filter(t => t.duration > 0);
    const total = work.reduce((a, t) => a + t.duration, 0);
    const done = work.filter(t => t.status === 'done').reduce((a, t) => a + t.duration, 0) + work.filter(t => t.status === 'review').reduce((a, t) => a + t.duration * 0.8, 0) + work.filter(t => t.status === 'doing').reduce((a, t) => a + t.duration * 0.4, 0);
    return total ? done / total : 0;
  }
  function status() {
    // a personal timeline has no deadline to miss; say what is running instead
    if (P.mine) {
      const n = P.tasks.filter(t => t.status === 'doing').length, left = P.tasks.filter(t => t.status !== 'done').length;
      return { cls: 'ok', text: n ? `${n} in progress` : left ? `${left} planned` : P.tasks.length ? 'All done' : 'Empty' };
    }
    const late = P.deadline && R.endDate > P.deadline;
    const overdueCrit = P.tasks.some(t => isOverdue(t) && R.tasks[t.id].critical);
    if (late) return { cls: 'late', text: 'Late: finishes ' + fmt(R.endDate) + ', deadline ' + fmt(P.deadline) };
    if (overdueCrit || R.overloads.length > 2) return { cls: 'risk', text: 'At risk' };
    return { cls: 'ok', text: 'On track' };
  }

  function risks() {
    const out = [];
    if (P.mine) {
      // personal timeline: team risks (overload, key person, scope creep) do not apply; show what matters to one person
      const doing = P.tasks.filter(t => t.status === 'doing'), est = P.tasks.filter(isEst);
      const thisYear = P.tasks.filter(t => t.status === 'done' && R.tasks[t.id] && R.tasks[t.id].end.slice(0, 4) === today.slice(0, 4));
      const pastEnd = P.tasks.filter(t => t.status !== 'done' && R.tasks[t.id] && R.tasks[t.id].end < today);
      if (doing.length) out.push({ sev: 'low', text: `In progress: ${doing.map(bare).join(', ')}.` });
      out.push({ sev: 'low', text: `${thisYear.length} finished in ${today.slice(0, 4)}, ${P.tasks.filter(t => t.status === 'done').length} in all.` });
      if (pastEnd.length) out.push({ sev: 'med', text: `Past the planned end but not marked done: ${pastEnd.map(bare).join(', ')}. Mark it done or move the end date in the Plan tab.` });
      if (est.length) out.push({ sev: 'med', text: `${est.length} have estimated dates (marked ~). Fix them in the Plan tab: set the start and end dates, then untick ~.` });
      return out;
    }
    if (P.deadline && R.endDate > P.deadline) {
      const days = SCH.workdaysBetween(P.deadline, R.endDate, P.holidays);
      out.push({ sev: 'high', text: `Plan ends ${fmt(R.endDate)}, ${days} working days after the ${fmt(P.deadline)} deadline. Cut scope on the critical path or add people to it.` });
    } else if (P.deadline) {
      const buffer = SCH.workdaysBetween(R.endDate, P.deadline, P.holidays);
      if (buffer < 3) out.push({ sev: 'med', text: `Only ${buffer} working days of buffer before the deadline.` });
    }
    const over = P.tasks.filter(isOverdue);
    if (over.length) out.push({ sev: over.some(t => R.tasks[t.id].critical) ? 'high' : 'med', text: `${over.length} overdue task${over.length > 1 ? 's' : ''}: ${over.slice(0, 3).map(t => t.title).join(', ')}${over.length > 3 ? '...' : ''}.` });
    const byMember = {};
    R.overloads.forEach(o => { byMember[o.memberId] = (byMember[o.memberId] || 0) + 1; });
    Object.entries(byMember).forEach(([mid, n]) => { const m = member(mid); if (m) out.push({ sev: n > 2 ? 'high' : 'med', text: `${m.name} (${m.team}) is overloaded in ${n} week${n > 1 ? 's' : ''}. Try Auto-balance or move a task.` }); });
    const crit = P.tasks.filter(t => R.tasks[t.id] && R.tasks[t.id].critical && t.duration > 0);
    const critBy = {}; crit.forEach(t => { if (t.ownerId) critBy[t.ownerId] = (critBy[t.ownerId] || 0) + t.duration; });
    const critTotal = crit.reduce((a, t) => a + t.duration, 0);
    let keyFlagged = false;
    Object.entries(critBy).forEach(([mid, d]) => { if (critTotal && d / critTotal > 0.45 && crit.length > 3) { const m = member(mid); if (m) { keyFlagged = true; out.push({ sev: 'med', text: `Key person unavailable: ${m.name} owns ${Math.round(d / critTotal * 100)}% of critical-path work. If they are out, the end date moves. Name a backup now.` }); } } });
    if (!keyFlagged && critTotal) {
      // standing risk: whoever carries the most critical-path work is the single point of failure
      const [topId, topD] = Object.entries(critBy).sort((a, b) => b[1] - a[1])[0] || [];
      const m = topId && member(topId);
      const n = crit.filter(t => t.ownerId === topId).length;
      if (m) out.push({ sev: 'low', text: `Key person unavailable: if ${m.name} is out, ${n} critical task${n > 1 ? 's' : ''} (${topD} working days) stall. Name a backup for each critical-path owner.` });
    }
    (P.members || []).forEach(m => (m.leave || []).forEach(l => {
      const hit = crit.filter(t => t.ownerId === m.id && R.tasks[t.id].start <= (l.to || l.from) && R.tasks[t.id].end >= l.from);
      if (hit.length) out.push({ sev: 'med', text: `${m.name} is on leave ${fmt(l.from)} to ${fmt(l.to || l.from)} during critical task "${hit[0].title}".` });
    }));
    const unowned = P.tasks.filter(t => !t.ownerId && t.duration > 0 && t.status !== 'done');
    if (unowned.length) out.push({ sev: 'med', text: `${unowned.length} task${unowned.length > 1 ? 's have' : ' has'} no owner.` });
    if (R.cyclic.length) out.push({ sev: 'high', text: `Circular dependencies between ${R.cyclic.length} tasks. Check the Plan tab.` });
    // standing rule against scope creep: one person decides, after seeing the date impact
    const lead = (P.members || []).find(m => /\b(pm|lead|manager|owner)\b/i.test(m.team + ' ' + m.name)) || (P.members || [])[0];
    out.push({ sev: 'low', text: `Scope creep: change requests go through the lead${lead ? ` (${lead.name})` : ''}. Check the date impact in What-if before saying yes.` });
    // team capacity shortfall across the whole project
    teams().forEach(team => {
      const ms = P.members.filter(m => m.team === team);
      let load = 0, cap = 0;
      ms.forEach(m => Object.values(R.load[m.id] || {}).forEach(c => { load += c.load; cap += c.cap; }));
      if (cap && load > cap) out.push({ sev: 'high', text: `${team} needs ${load.toFixed(0)} person-days but has ${cap.toFixed(0)} in the plan window.` });
    });
    return out.sort((a, b) => (a.sev === 'high' ? 0 : 1) - (b.sev === 'high' ? 0 : 1));
  }

  /* ---------- auto-balance ---------- */
  function autoBalance() {
    const open = P.tasks.filter(t => t.status === 'todo' && t.duration > 0);
    const load = new Map(P.members.map(m => [m.id, 0]));
    P.tasks.filter(t => t.status !== 'todo' && t.ownerId && t.status !== 'done').forEach(t => load.set(t.ownerId, (load.get(t.ownerId) || 0) + t.duration));
    let moved = 0;
    open.sort((a, b) => b.duration - a.duration).forEach(t => {
      const cur = member(t.ownerId);
      const team = (cur && cur.team) || t.team || '';
      let pool = P.members.filter(m => m.team === team);
      if (!pool.length) pool = P.members;
      pool.sort((a, b) => load.get(a.id) / a.daysPerWeek - load.get(b.id) / b.daysPerWeek);
      const best = pool[0];
      if (best && best.id !== t.ownerId) moved++;
      if (best) { t.ownerId = best.id; load.set(best.id, load.get(best.id) + t.duration); }
    });
    const before = R.endDate;
    commit();
    toast(`Reassigned ${moved} task${moved === 1 ? '' : 's'}. End date ${before === R.endDate ? 'unchanged' : fmt(before) + ' to ' + fmt(R.endDate)}.`, 4000);
  }

  /* ---------- render ---------- */
  function render() {
    $('proj-select').innerHTML = DB.projects.map(p => `<option value="${p.id}" ${p.id === DB.current ? 'selected' : ''}>${esc(p.name)}</option>`).join('');
    P = DB.projects.find(p => p.id === DB.current) || DB.projects[0] || null;
    $('no-project').classList.toggle('hidden', !!P);
    $('project').classList.toggle('hidden', !P);
    ['btn-delete'].forEach(id => { $(id).disabled = !P; });
    $('export-menu').classList.toggle('hidden', !P);
    if (!P) return;
    DB.current = P.id;
    if (P.mine && P.deadline) P.deadline = ''; // a personal timeline has no deadline; older saves set one to the last end date
    R = SCH.compute(P);
    const st = status();
    $('p-name').textContent = P.name;
    $('p-status').className = 'pill ' + st.cls; $('p-status').textContent = st.text;
    $('p-dates').textContent = P.mine ? `${fmtM(P.start)} to ${fmtM(R.endDate)}, ${P.tasks.length} projects`
      : `${fmtY(P.start)} to ${fmtY(R.endDate)}${P.deadline ? ' (deadline ' + fmtY(P.deadline) + ')' : ''}`;
    // team-only tabs (people, slips) mean nothing on a one-person timeline
    const hidden = P.mine ? ['people', 'whatif'] : [];
    document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('hidden', hidden.includes(b.dataset.tab)));
    if (hidden.includes(tab)) showTab('overview');
    $('btn-add-phase').textContent = P.mine ? 'Add area' : 'Add phase';
    $('plan-hint').innerHTML = P.mine ? 'Set the start and end dates to fix an estimate, then untick <span class="kbd">~</span>. "+ item" adds a project to an area.'
      : 'Dependencies: type task numbers, e.g. <span class="kbd">3, 5</span>. Duration is in working days; 0 = milestone. Red marks the critical path.';
    ({ overview: renderOverview, plan: renderPlan, gantt: renderGantt, board: renderBoard, people: renderPeople, whatif: renderWhatIf, report: renderReport })[tab]();
  }
  function showTab(name) {
    tab = name;
    document.querySelectorAll('#tabs button').forEach(x => { const on = x.dataset.tab === name; x.classList.toggle('active', on); x.setAttribute('aria-selected', on); });
    document.querySelectorAll('section[data-view]').forEach(s => s.classList.toggle('hidden', s.dataset.view !== name));
  }

  // overview of a personal timeline: what is finished, running and next, per area; no capacity or critical path
  function renderMineOverview() {
    const by = s => P.tasks.filter(t => t.status === s);
    const done = by('done'), doing = by('doing'), todo = P.tasks.filter(t => t.status !== 'done' && t.status !== 'doing');
    const yr = today.slice(0, 4), thisYear = done.filter(t => R.tasks[t.id].end.slice(0, 4) === yr).length, est = P.tasks.filter(isEst).length;
    $('kpis').innerHTML = [
      ['Finished', done.length, `<small class="muted">of ${P.tasks.length}</small>`],
      ['In progress', doing.length, '<small class="muted">running now</small>'],
      ['Planned', todo.length, '<small class="muted">not started</small>'],
      ['Finished in ' + yr, thisYear, ''],
      ['Dates to check', est, `<small class="muted">${est ? 'marked ~, fix in Plan' : 'all exact'}</small>`],
    ].map(([l, v, x]) => `<div class="card kpi"><div class="muted">${l}</div><b>${v}</b>${x}</div>`).join('');
    $('h-milestones').textContent = 'Recently finished';
    const recent = done.slice().sort((a, b) => R.tasks[b.id].end.localeCompare(R.tasks[a.id].end)).slice(0, 8);
    $('milestones').innerHTML = recent.length ? recent.map(t => `<div class="ms"><span class="d">${fmtM(R.tasks[t.id].end)}</span><span style="color:${phaseColor(t.phaseId)}" aria-hidden="true">&#9679;</span><span style="flex:1">${esc(bare(t))}${isEst(t) ? ' <small class="muted" title="estimated date">~</small>' : ''}</span></div>`).join('') : '<div class="muted">Nothing marked done yet.</div>';
    $('h-risks').textContent = 'Summary';
    $('risks').innerHTML = risks().map(r => `<li class="sev-${r.sev}"><span style="color:var(--text)">${esc(r.text)}</span></li>`).join('');
    $('h-capacity').textContent = 'By area';
    $('btn-balance').classList.add('hidden');
    $('capacity').innerHTML = P.phases.map(ph => {
      const ts = P.tasks.filter(t => t.phaseId === ph.id); if (!ts.length) return '';
      const d = ts.filter(t => t.status === 'done').length, run = ts.filter(t => t.status === 'doing').length;
      const span = `${fmtM(ts.map(t => R.tasks[t.id].start).sort()[0])} to ${fmtM(ts.map(t => R.tasks[t.id].end).sort().pop())}`;
      return `<div class="cap-row area" title="${esc(span)}"><span style="color:${phaseColor(ph.id)}">${esc(ph.name)}</span><div class="bar" role="img" aria-label="${d} of ${ts.length} done"><div style="width:${d / ts.length * 100}%;background:${phaseColor(ph.id)}"></div></div><small class="muted">${d}/${ts.length} done${run ? `, ${run} running` : ''}</small></div>`;
    }).join('') || '<div class="muted">No areas yet. Add one in the Plan tab.</div>';
    $('h-upcoming').textContent = 'Now and next';
    const next = doing.concat(todo).sort((a, b) => R.tasks[a.id].end.localeCompare(R.tasks[b.id].end)).slice(0, 10);
    $('upcoming').innerHTML = next.length ? next.map(t => {
      const s = R.tasks[t.id], late = s.end < today, upcoming = t.status !== 'doing' && s.start > today;
      return `<div class="ms"><span class="d" style="${late ? 'color:var(--bad)' : ''}">${late ? 'ended ' + fmt(s.end) : upcoming ? 'starts ' + fmt(s.start) : 'ends ' + fmtM(s.end)}</span><span style="flex:1">${esc(bare(t))}</span><span class="pill">${statusLabel(t.status)}</span></div>`;
    }).join('') : '<div class="muted">Nothing running or planned. Add the next project with "+ item" in the Plan tab.</div>';
  }

  function renderOverview() {
    if (P.mine) return renderMineOverview();
    $('h-milestones').textContent = 'Milestones'; $('h-risks').textContent = 'Risks'; $('h-capacity').textContent = 'Capacity by team'; $('h-upcoming').textContent = 'Overdue and next 7 days';
    $('btn-balance').classList.remove('hidden');
    const pr = progress();
    const over = P.tasks.filter(isOverdue).length;
    const done = P.tasks.filter(t => t.status === 'done' && t.duration > 0).length, all = P.tasks.filter(t => t.duration > 0).length;
    const buffer = P.deadline ? SCH.workdaysBetween(R.endDate, P.deadline, P.holidays) : null;
    $('kpis').innerHTML = [
      ['Complete', Math.round(pr * 100) + '%', `<div class="bar"><div style="width:${pr * 100}%"></div></div>`],
      ['Tasks done', `${done}/${all}`, ''],
      ['Overdue', over, over ? '<small style="color:var(--bad)">needs attention</small>' : '<small class="muted">none</small>'],
      ['Open tasks with no spare time', R.critical.filter(id => P.tasks.find(t => t.id === id && t.duration > 0 && t.status !== 'done')).length, '<small class="muted">a delay here moves the end date</small>'],
      ['Spare days before deadline', buffer == null ? '-' : buffer + 'd', '<small class="muted">working days</small>'],
    ].map(([l, v, x]) => `<div class="card kpi"><div class="muted">${l}</div><b>${v}</b>${x}</div>`).join('');

    const ms = orderedTasks().filter(t => t.milestone || t.duration === 0);
    $('milestones').innerHTML = ms.length ? ms.map(t => {
      const s = R.tasks[t.id]; const late = P.deadline && s.end > P.deadline;
      const work = P.tasks.filter(x => x.phaseId === t.phaseId && x.duration > 0);
      const allDone = t.status === 'done' || (work.length > 0 && work.every(x => x.status === 'done'));
      return `<div class="ms"><span class="d">${fmt(s.end)}</span><span style="color:${phaseColor(t.phaseId)}">&#9670;</span><span style="flex:1">${esc(t.title)}</span>${allDone ? '<span class="pill ok">done</span>' : late ? '<span class="pill late">after deadline</span>' : s.critical ? '<span class="pill risk">critical</span>' : ''}</div>`;
    }).join('') : '<div class="muted">No milestones.</div>';

    const rs = risks();
    $('risks').innerHTML = rs.length ? rs.map(r => `<li class="sev-${r.sev}"><span style="color:var(--text)">${esc(r.text)}</span></li>`).join('') : '<li class="muted">No risks detected.</li>';

    $('capacity').innerHTML = teams().map(team => {
      let load = 0, cap = 0;
      P.members.filter(m => m.team === team).forEach(m => Object.values(R.load[m.id] || {}).forEach(c => { load += c.load; cap += c.cap; }));
      const pct = cap ? load / cap : 0;
      return `<div class="cap-row"><span>${esc(team)}</span><div class="bar"><div style="width:${Math.min(100, pct * 100)}%;background:${pct > 1 ? 'var(--bad)' : pct > 0.85 ? 'var(--warn)' : 'var(--good)'}"></div></div><small class="muted">${load.toFixed(0)} / ${cap.toFixed(0)} days</small></div>`;
    }).join('') || '<div class="muted">Add people in the People tab.</div>';

    const in7 = SCH.addDays(today, 7);
    const up = orderedTasks().filter(t => t.status !== 'done' && t.duration > 0 && (isOverdue(t) || (R.tasks[t.id].start <= in7 && R.tasks[t.id].end >= today)));
    $('upcoming').innerHTML = up.length ? up.slice(0, 12).map(t => `<div class="ms"><span class="d ${isOverdue(t) ? 'late' : ''}" style="${isOverdue(t) ? 'color:var(--bad)' : ''}">${isOverdue(t) ? 'overdue' : 'due ' + fmt(R.tasks[t.id].end)}</span><span style="flex:1">${esc(t.title)}</span><small class="muted">${esc((member(t.ownerId) || {}).name || 'unassigned')}</small></div>`).join('') : '<div class="muted">Nothing due in the next 7 days.</div>';
  }

  // personal timeline: each row is a dated project, edited by its start and end dates (no owners, dependencies or slack)
  function renderMinePlan() {
    const no = taskNo();
    const stat = t => `<select data-f="status" aria-label="Status">${STATUSES.map(([k, l]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${l}</option>`).join('')}</select>`;
    let html = '<tr><th>#</th><th>Project</th><th title="Ticked = the dates are an estimate">~</th><th>Start</th><th>End</th><th>Work days</th><th>Status</th><th></th></tr>';
    P.phases.forEach(ph => {
      html += `<tr class="phase-row"><td colspan="8"><span style="color:${phaseColor(ph.id)}" aria-hidden="true">&#9632;</span> <input value="${esc(ph.name)}" data-phase="${ph.id}" aria-label="Area name" class="phase-name" size="${Math.max(12, ph.name.length + 2)}">
        <span style="float:right"><button data-addtask="${ph.id}">+ item</button> <button data-delphase="${ph.id}" class="ghost" title="Delete this area and its items" aria-label="Delete area ${esc(ph.name)}">&times;</button></span></td></tr>`;
      P.tasks.filter(t => t.phaseId === ph.id).forEach(t => {
        const s = R.tasks[t.id], late = t.status !== 'done' && s.end < today;
        html += `<tr data-id="${t.id}" class="${isEst(t) ? 'est' : ''}">
          <td class="muted">${no.get(t.id)}</td>
          <td><input class="title" data-f="title" value="${esc(bare(t))}" aria-label="Project name"></td>
          <td><input type="checkbox" data-f="est" ${isEst(t) ? 'checked' : ''} aria-label="Dates are an estimate" title="Ticked = the dates are an estimate"></td>
          <td><input type="date" data-f="startAfter" value="${t.startAfter || s.start}" aria-label="Start date"></td>
          <td><input type="date" data-f="endDate" value="${s.end}" aria-label="End date" style="${late ? 'color:var(--bad)' : ''}"></td>
          <td class="muted">${t.duration}</td>
          <td>${stat(t)}</td>
          <td><button data-del="${t.id}" class="ghost" title="Delete" aria-label="Delete ${esc(bare(t))}">&times;</button></td></tr>`;
      });
    });
    $('plan-table').innerHTML = html;
  }
  // the timeline starts at its earliest project, so moving a start earlier must move the plan start too
  function syncMineStart() { const s = P.tasks.map(t => t.startAfter).filter(validDate).sort()[0]; if (s) P.start = s; }

  function renderPlan() {
    if (P.mine) return renderMinePlan();
    const no = taskNo();
    const opts = sel => '<option value="">-</option>' + P.members.map(m => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    let html = '<tr><th>#</th><th>Task</th><th>Owner</th><th>Days</th><th>Depends on</th><th>Status</th><th>Start</th><th>End</th><th>Slack</th><th></th></tr>';
    P.phases.forEach(ph => {
      html += `<tr class="phase-row"><td colspan="10"><span style="color:${phaseColor(ph.id)}">&#9632;</span> <input value="${esc(ph.name)}" data-phase="${ph.id}" aria-label="Phase name" class="phase-name" size="${Math.max(12, ph.name.length + 2)}">
        <span style="float:right"><button data-addtask="${ph.id}">+ task</button> <button data-delphase="${ph.id}" class="ghost" title="Delete this phase and its tasks" aria-label="Delete phase ${esc(ph.name)}">&times;</button></span></td></tr>`;
      P.tasks.filter(t => t.phaseId === ph.id).forEach(t => {
        const s = R.tasks[t.id];
        html += `<tr data-id="${t.id}" class="${s.critical ? 'crit' : ''} ${t.duration === 0 ? 'ms-row' : ''}">
          <td class="muted">${no.get(t.id)}</td>
          <td><input class="title" data-f="title" value="${esc(t.title)}" aria-label="Task name"></td>
          <td><select data-f="ownerId" aria-label="Owner">${opts(t.ownerId)}</select></td>
          <td><input class="num" type="number" min="0" data-f="duration" value="${t.duration}" aria-label="Working days"></td>
          <td><input data-f="deps" value="${(t.deps || []).map(d => no.get(d)).filter(Boolean).join(', ')}" style="width:6rem" aria-label="Depends on task numbers"></td>
          <td><select data-f="status" aria-label="Status">${STATUSES.map(([k, l]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
          <td class="${isOverdue(t) ? '' : ''}">${fmt(s.start)}</td><td style="${isOverdue(t) ? 'color:var(--bad)' : ''}">${fmt(s.end)}</td>
          <td>${s.critical ? '<b style="color:var(--crit)">0</b>' : s.slack + 'd'}</td>
          <td><button data-del="${t.id}" class="ghost" title="Delete" aria-label="Delete ${esc(t.title)}">&times;</button></td></tr>`;
      });
    });
    $('plan-table').innerHTML = html;
  }
  $('plan-table').addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.phase) { phase(el.dataset.phase).name = el.value.trim() || phase(el.dataset.phase).name; return commit(); }
    const row = el.closest('tr[data-id]'); if (!row) return;
    const t = P.tasks.find(x => x.id === row.dataset.id); const f = el.dataset.f;
    if (P.mine && f === 'title') { const v = el.value.trim().replace(/^~\s*/, ''); if (v) t.title = (isEst(t) ? '~ ' : '') + v; }
    else if (f === 'est') t.title = (el.checked ? '~ ' : '') + bare(t);
    else if (f === 'startAfter') {
      if (!validDate(el.value)) return render();
      const end = R.tasks[t.id].end; // keep the end date, so fixing a start does not move where the bar ends
      t.startAfter = el.value; t.duration = SCH.workdaysInclusive(el.value, end >= el.value ? end : el.value, P.holidays);
      if (P.mine) syncMineStart();
    } else if (f === 'endDate') {
      const st = t.startAfter || R.tasks[t.id].start;
      if (!validDate(el.value)) return render();
      if (el.value < st) { toast('The end date is before the start date (' + fmtY(st) + ').'); return render(); }
      t.duration = SCH.workdaysInclusive(st, el.value, P.holidays);
    }
    else if (f === 'duration') { t.duration = Math.max(0, Math.round(+el.value || 0)); t.milestone = t.duration === 0; }
    else if (f === 'deps') {
      const byNo = new Map([...taskNo()].map(([id, n]) => [n, id]));
      t.deps = el.value.split(/[,\s]+/).map(Number).filter(Boolean).map(n => byNo.get(n)).filter(id => id && id !== t.id);
    } else t[f] = el.value;
    commit();
  });
  $('plan-table').addEventListener('click', e => {
    if (e.target.dataset.del) {
      const id = e.target.dataset.del, proj = P;
      const gone = P.tasks.find(t => t.id === id); if (!gone) return;
      const before = JSON.stringify(P.tasks);
      // whatever waited for the deleted task now waits for what it waited for, so later work does not jump to day one
      P.tasks = P.tasks.filter(t => t.id !== id);
      P.tasks.forEach(t => { if ((t.deps || []).includes(id)) t.deps = [...new Set(t.deps.filter(d => d !== id).concat(gone.deps || []))]; });
      commit();
      toast(`Deleted "${bare(gone)}".`, { ms: 6000, action: 'Undo', onAction: () => { proj.tasks = JSON.parse(before); commit(); } });
    } else if (e.target.dataset.delphase) {
      const ph = phase(e.target.dataset.delphase), proj = P; if (!ph) return;
      const before = JSON.stringify({ phases: P.phases, tasks: P.tasks });
      const gone = new Set(P.tasks.filter(t => t.phaseId === ph.id).map(t => t.id));
      // tasks after this phase keep their place in line: they inherit the outside dependencies of what was removed
      const outside = [...new Set(P.tasks.filter(t => gone.has(t.id)).flatMap(t => t.deps || []).filter(d => !gone.has(d)))];
      P.phases = P.phases.filter(p => p.id !== ph.id); P.tasks = P.tasks.filter(t => !gone.has(t.id));
      P.tasks.forEach(t => { if ((t.deps || []).some(d => gone.has(d))) t.deps = [...new Set(t.deps.filter(d => !gone.has(d)).concat(outside))]; });
      commit();
      toast(`Deleted "${ph.name}" and ${gone.size} item${gone.size === 1 ? '' : 's'}.`, { ms: 7000, action: 'Undo', onAction: () => { const b = JSON.parse(before); proj.phases = b.phases; proj.tasks = b.tasks; commit(); } });
    } else if (e.target.dataset.addtask && P.mine) {
      // a new personal project starts today and runs two weeks; edit the dates in its row
      P.tasks.push({ id: GEN.uid('t'), title: 'New project', phaseId: e.target.dataset.addtask, team: 'Me', ownerId: (P.members[0] || {}).id || '', startAfter: today, duration: 10, deps: [], status: 'todo' });
      commit();
      const inp = document.querySelector(`#plan-table tr[data-id="${P.tasks[P.tasks.length - 1].id}"] input.title`);
      if (inp) { inp.focus(); inp.select(); }
    } else if (e.target.dataset.addtask) {
      const phId = e.target.dataset.addtask; const inPh = P.tasks.filter(t => t.phaseId === phId && t.duration > 0);
      const last = inPh[inPh.length - 1];
      const t = { id: GEN.uid('t'), title: 'New task', phaseId: phId, duration: 2, deps: last ? [last.id] : prevGate(phId), status: 'todo' };
      const msIdx = P.tasks.findIndex(x => x.phaseId === phId && x.milestone);
      if (msIdx >= 0) { P.tasks.splice(msIdx, 0, t); P.tasks[msIdx + 1].deps.push(t.id); } else P.tasks.push(t);
      commit();
    }
  });
  // the milestone of the phase before this one (a new first task in a phase waits for it)
  function prevGate(phId) {
    const i = P.phases.findIndex(p => p.id === phId);
    for (let k = i - 1; k >= 0; k--) { const ms = P.tasks.filter(t => t.phaseId === P.phases[k].id && t.duration === 0).pop(); if (ms) return [ms.id]; }
    return [];
  }
  $('btn-add-phase').onclick = () => {
    if (P.mine) {
      const ph = { id: GEN.uid('ph'), name: 'New area' }; P.phases.push(ph);
      P.tasks.push({ id: GEN.uid('t'), title: 'New project', phaseId: ph.id, team: 'Me', ownerId: (P.members[0] || {}).id || '', startAfter: today, duration: 10, deps: [], status: 'todo' });
      return commit();
    }
    const ph = { id: GEN.uid('ph'), name: 'New phase' }; P.phases.push(ph);
    const prevMs = P.tasks.filter(t => t.milestone).pop();
    const t = { id: GEN.uid('t'), title: 'New task', phaseId: ph.id, duration: 3, deps: prevMs ? [prevMs.id] : [], status: 'todo' };
    P.tasks.push(t, { id: GEN.uid('m'), title: 'New phase complete', phaseId: ph.id, duration: 0, deps: [t.id], status: 'todo', milestone: true });
    commit();
  };

  let ganttFor = null;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const nextMonth = d => { const [y, m] = d.split('-').map(Number); return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`; };
  function renderGantt() {
    if (ganttFor !== P.id) { ganttFor = P.id; $('g-fit').checked = !!P.mine; $('g-range').value = '0'; } // a multi-year personal timeline opens fitted
    const fit = $('g-fit').checked;
    $('g-range').classList.toggle('hidden', !fit);
    $('g-baseline').closest('label').classList.toggle('hidden', !P.baseline);
    $('g-arrows').closest('label').classList.toggle('hidden', !P.tasks.some(t => (t.deps || []).length));
    // rows: a header per phase, then its tasks (a roadmap reads by area, not as one long list)
    const rows = [];
    P.phases.forEach(ph => { const ts = P.tasks.filter(t => t.phaseId === ph.id); if (ts.length) { rows.push({ ph }); ts.forEach(t => rows.push({ t })); } });
    const loose = P.tasks.filter(t => !phase(t.phaseId)); if (loose.length) { rows.push({ ph: { id: '', name: 'No phase' } }); loose.forEach(t => rows.push({ t })); }
    const endD = [R.endDate, P.deadline || R.endDate, ...Object.values(P.baseline ? P.baseline.tasks : {}).map(b => b.end)].sort().pop();
    // view start: the plan start, or with "Fit" and a range, that many days back from today (or from the end, for a finished plan)
    const back = fit ? +$('g-range').value : 0;
    const anchor = today < endD ? today : endD;
    const vs = back && SCH.addDays(anchor, -back) > P.start ? SCH.addDays(anchor, -back) : P.start;
    const boxW = $('gantt').clientWidth || 1100, narrow = boxW < 700;
    const LW = narrow ? 150 : 260, RH = 26, TOP = 40, maxCh = narrow ? 19 : 34;
    const span = Math.round((SCH.toUTC(endD) - SCH.toUTC(vs)) / 864e5) + 1;
    // "Fit" squeezes the span into the visible width (years of work on one screen), keeping room for the "today" label; otherwise px per day from the slider
    const z = fit ? Math.max(0.2, (boxW - LW - 56) / span) : +$('g-zoom').value;
    const days = span + (fit ? Math.ceil(40 / z) : 10);
    const W = Math.ceil(LW + days * z), H = TOP + rows.length * RH + 10;
    const xOf = d => LW + (SCH.toUTC(d) - SCH.toUTC(vs)) / 864e5 * z;
    const clip = x => Math.max(LW, x);
    // inline style, not a fill attribute: the stylesheet colours svg text and would win over the attribute
    const label = (x, y, text, color) => x > W - 60 ? `<text x="${x - 4}" y="${y}" style="fill:${color}" text-anchor="end">${text}</text>` : `<text x="${x + 4}" y="${y}" style="fill:${color}">${text}</text>`;
    let svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="Gantt chart of ${esc(P.name)}: ${P.tasks.length} items from ${fmtY(vs)} to ${fmtY(endD)}">`;
    // phase bands first, so grid lines and bars draw on top
    rows.forEach((r, i) => { if (r.ph) svg += `<rect x="0" y="${TOP + i * RH}" width="${W}" height="${RH}" fill="${r.ph.id ? phaseColor(r.ph.id) : '#888'}" opacity="0.09"/>`; });
    if (z >= 4) {
      // weeks grid, weekends shaded
      for (let i = 0; i < days; i++) {
        const d = SCH.addDays(vs, i), dow = new Date(SCH.toUTC(d)).getUTCDay();
        if (dow === 0 || dow === 6 || (P.holidays || []).includes(d)) svg += `<rect x="${xOf(d)}" y="${TOP - 4}" width="${z}" height="${H - TOP}" fill="var(--g-weekend)"/>`;
        if (dow === 1) svg += `<line x1="${xOf(d)}" x2="${xOf(d)}" y1="${TOP - 18}" y2="${H}" stroke="var(--g-week)"/><text x="${xOf(d) + 3}" y="${TOP - 10}">${fmt(d)}</text>`;
      }
    } else {
      // months grid; label every month, quarter or year, whichever fits
      const every = z * 30 > 46 ? 1 : z * 91 > 46 ? 3 : 12;
      const last = SCH.addDays(vs, days);
      let d = vs.slice(0, 8) + '01'; if (d < vs) d = nextMonth(d);
      while (d <= last) {
        const [y, m] = d.split('-').map(Number);
        svg += `<line x1="${xOf(d)}" x2="${xOf(d)}" y1="${TOP - 18}" y2="${H}" stroke="${m === 1 ? 'var(--g-month)' : 'var(--g-day)'}"/>`;
        if ((m - 1) % every === 0 && xOf(d) < W - 24) svg += `<text x="${xOf(d) + 3}" y="${TOP - 10}">${every === 12 ? y : MON[m - 1] + (m === 1 || every > 1 ? ' ' + String(y).slice(2) : '')}</text>`;
        d = nextMonth(d);
      }
    }
    if (today >= vs && today <= SCH.addDays(vs, days)) svg += `<line x1="${xOf(today)}" x2="${xOf(today)}" y1="${TOP - 20}" y2="${H}" stroke="var(--accent)" stroke-width="2"/>` + label(xOf(today), TOP - 24, 'today', 'var(--accent)');
    if (P.deadline && P.deadline >= vs) svg += `<line x1="${xOf(P.deadline) + z}" x2="${xOf(P.deadline) + z}" y1="${TOP - 20}" y2="${H}" stroke="var(--bad)" stroke-dasharray="5 4" stroke-width="2"/>` + label(xOf(P.deadline) + z, TOP - 24, 'deadline', 'var(--bad)');
    const pos = {};
    rows.forEach((r, i) => {
      const y = TOP + i * RH;
      if (r.ph) {
        const ts = P.tasks.filter(t => t.phaseId === r.ph.id), dn = ts.filter(t => t.status === 'done').length;
        const name = r.ph.name.length > maxCh ? r.ph.name.slice(0, maxCh - 1) + '...' : r.ph.name;
        svg += `<text class="ph" x="8" y="${y + 17}" style="fill:${r.ph.id ? phaseColor(r.ph.id) : 'var(--muted)'}">${esc(name)}<title>${esc(r.ph.name)}: ${dn} of ${ts.length} done</title></text>`;
        return;
      }
      const t = r.t, s = R.tasks[t.id], title = P.mine ? bare(t) : t.title, est = P.mine && isEst(t);
      const lbl = (est ? '~ ' : '') + (title.length > maxCh ? title.slice(0, maxCh - 1) + '...' : title);
      svg += `<text class="lbl" x="16" y="${y + 17}" data-id="${t.id}">${esc(lbl)}<title>${esc(t.title)}</title></text>`;
      const tip = P.mine ? `${esc(title)}${est ? ' (estimated dates)' : ''}\n${fmtY(s.start)} to ${fmtY(s.end)}, ${statusLabel(t.status).toLowerCase()}`
        : `${esc(t.title)}\n${fmt(s.start)} to ${fmt(s.end)}, slack ${s.slack}d, ${esc((member(t.ownerId) || {}).name || 'unassigned')}`;
      if ($('g-baseline').checked && P.baseline && P.baseline.tasks[t.id]) {
        const b = P.baseline.tasks[t.id], bx = clip(xOf(b.start)), bx2 = xOf(b.end) + z;
        if (bx2 > LW) svg += `<rect x="${bx}" y="${y + 18}" width="${Math.max(4, bx2 - bx)}" height="4" fill="var(--g-baseline)" rx="2"/>`;
      }
      if (t.duration === 0) {
        const cx = xOf(s.end) + z / 2;
        if (cx < LW) return;
        svg += `<path d="M${cx} ${y + 5} l8 8 l-8 8 l-8 -8z" data-id="${t.id}" fill="${phaseColor(t.phaseId)}" stroke="${s.critical ? 'var(--crit)' : 'none'}" stroke-width="2"><title>${esc(t.title)}: ${fmt(s.end)}</title></path>`;
        pos[t.id] = { x1: cx, x2: cx, y: y + RH / 2 };
        return;
      }
      const raw2 = xOf(s.end) + z;
      if (raw2 < LW) { svg += `<text x="${LW + 4}" y="${y + 17}" opacity="0.7">&#9664; ${fmtM(s.end)}</text>`; return; } // ended before the visible range
      const x1 = clip(xOf(s.start)), x2 = Math.max(x1 + 5, raw2); // at small zooms keep short bars visible
      pos[t.id] = { x1, x2, y: y + RH / 2 };
      const done = t.status === 'done' ? 1 : t.status === 'review' ? 0.8 : t.status === 'doing' ? 0.4 : 0;
      const crit = !P.mine && s.critical;
      svg += `<rect class="bar" data-id="${t.id}" x="${x1}" y="${y + 5}" width="${x2 - x1}" height="${RH - 12}" rx="5" fill="${phaseColor(t.phaseId)}" opacity="0.35" stroke="${crit ? 'var(--crit)' : est ? phaseColor(t.phaseId) : 'none'}" stroke-width="${crit ? 2 : 1.2}"${est ? ' stroke-dasharray="4 3"' : ''}><title>${tip}</title></rect>`;
      if (done) svg += `<rect class="bar" data-id="${t.id}" x="${x1}" y="${y + 5}" width="${(x2 - x1) * done}" height="${RH - 12}" rx="5" fill="${phaseColor(t.phaseId)}"${est ? ' opacity="0.8"' : ''}><title>${tip}</title></rect>`;
      const own = !P.mine && member(t.ownerId);
      if (own && x2 - x1 > 40) svg += `<text class="own" x="${x1 + 6}" y="${y + 17}">${esc(own.name.split(' ')[0])}</text>`;
    });
    if ($('g-arrows').checked) P.tasks.forEach(t => (t.deps || []).forEach(d => {
      const a = pos[d], b = pos[t.id]; if (!a || !b) return;
      const crit = R.tasks[d].critical && R.tasks[t.id].critical;
      svg += `<path d="M${a.x2} ${a.y} C ${a.x2 + 14} ${a.y}, ${b.x1 - 14} ${b.y}, ${b.x1} ${b.y}" fill="none" stroke="${crit ? 'var(--g-dep-crit)' : 'var(--g-dep)'}" stroke-width="1.3" marker-end="url(#arr)"/>`;
    }));
    svg += '<defs><marker id="arr" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="var(--g-arrow)"/></marker></defs></svg>';
    $('gantt').innerHTML = svg;
    $('g-hint').textContent = P.mine ? 'Click a bar or a name to edit its dates in the Plan tab. Dashed bars have estimated dates.' : 'Click a bar or a name to edit it in the Plan tab.';
  }
  ['g-baseline', 'g-arrows'].forEach(id => { $(id).onchange = renderGantt; });
  $('g-fit').onchange = renderGantt;
  $('g-range').onchange = renderGantt;
  $('g-zoom').addEventListener('input', () => { $('g-fit').checked = false; renderGantt(); });
  // re-fit when the window size changes (rotating a phone, resizing the window)
  let ganttResize = 0;
  window.addEventListener('resize', () => { clearTimeout(ganttResize); ganttResize = setTimeout(() => { if (P && tab === 'gantt') renderGantt(); }, 150); });
  // click a bar or a name: open its row in the Plan tab
  $('gantt').addEventListener('click', e => {
    const el = e.target.closest('[data-id]'); if (!el) return;
    showTab('plan'); render();
    const row = document.querySelector(`#plan-table tr[data-id="${el.dataset.id}"]`); if (!row) return;
    row.scrollIntoView({ block: 'center' }); row.classList.add('flash'); setTimeout(() => row.classList.remove('flash'), 1600);
    const inp = row.querySelector(P.mine ? 'input[type=date]' : 'input.title'); if (inp) inp.focus();
  });

  let dragId = null;
  function renderBoard() {
    const fill = (id, label, items, cur) => { $(id).innerHTML = `<option value="">${label}</option>` + items.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join(''); };
    const ft = $('f-team').value, fp = $('f-person').value, fph = $('f-phase').value;
    fill('f-team', 'All teams', teams().map(t => [t, t]), ft);
    fill('f-person', 'Everyone', P.members.map(m => [m.id, m.name]), fp);
    fill('f-phase', P.mine ? 'All areas' : 'All phases', P.phases.map(p => [p.id, p.name]), fph);
    $('f-team').classList.toggle('hidden', !!P.mine); $('f-person').classList.toggle('hidden', !!P.mine);
    const list = orderedTasks().filter(t => t.duration > 0)
      .filter(t => !ft || (member(t.ownerId) || {}).team === ft)
      .filter(t => !fp || t.ownerId === fp)
      .filter(t => !fph || t.phaseId === fph);
    $('board').innerHTML = STATUSES.map(([k, l]) => {
      const items = list.filter(t => t.status === k);
      return `<div class="col" data-status="${k}"><h3><span>${l}</span><span>${items.length}</span></h3>` + items.map(t => {
        const s = R.tasks[t.id];
        return `<div class="kcard ${s.critical && !P.mine ? 'crit' : ''}" draggable="true" tabindex="0" data-id="${t.id}" aria-label="${esc(t.title)}, ${l}. Left and right arrows move it.">${esc(t.title)}
          <div class="meta"><span style="color:${phaseColor(t.phaseId)}">${esc((phase(t.phaseId) || {}).name || '')}</span>${P.mine ? '' : `<span>${esc((member(t.ownerId) || {}).name || 'unassigned')}</span>`}
          <span class="${isOverdue(t) ? 'late' : ''}">${isOverdue(t) ? 'overdue ' : 'due '}${fmt(s.end)}</span></div></div>`;
      }).join('') + '</div>';
    }).join('');
  }
  ['f-team', 'f-person', 'f-phase'].forEach(id => { $(id).onchange = renderBoard; });
  $('board').addEventListener('dragstart', e => { const c = e.target.closest('.kcard'); if (c) { dragId = c.dataset.id; e.dataTransfer.effectAllowed = 'move'; } });
  $('board').addEventListener('dragover', e => { const col = e.target.closest('.col'); if (col) { e.preventDefault(); document.querySelectorAll('.col.over').forEach(c => c.classList.remove('over')); col.classList.add('over'); } });
  $('board').addEventListener('drop', e => {
    const col = e.target.closest('.col'); if (!col || !dragId) return; e.preventDefault();
    const t = P.tasks.find(x => x.id === dragId); if (t) t.status = col.dataset.status; dragId = null; commit();
  });
  // keyboard alternative to dragging: arrow keys move the focused card one column
  $('board').addEventListener('keydown', e => {
    const c = e.target.closest('.kcard'); if (!c || (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft')) return;
    const t = P.tasks.find(x => x.id === c.dataset.id); if (!t) return;
    const i = STATUSES.findIndex(s => s[0] === t.status), j = Math.max(0, Math.min(STATUSES.length - 1, i + (e.key === 'ArrowRight' ? 1 : -1)));
    if (i === j) return; e.preventDefault(); t.status = STATUSES[j][0]; commit();
    const again = document.querySelector(`#board .kcard[data-id="${t.id}"]`); if (again) again.focus();
  });
  $('board').addEventListener('dragend', () => document.querySelectorAll('.col.over').forEach(c => c.classList.remove('over')));

  function renderPeople() {
    if (!P.members.length) { $('people-table').innerHTML = '<tr><td class="muted">No one on this project yet. Press "Add person".</td></tr>'; $('heat').innerHTML = ''; $('my-person').innerHTML = ''; $('my-tasks').innerHTML = ''; $('holidays').value = (P.holidays || []).join(', '); return; }
    $('people-table').innerHTML = '<tr><th>Name</th><th>Team</th><th>Days/week</th><th>Leave</th><th>Open work</th><th></th></tr>' + P.members.map(m => {
      const open = P.tasks.filter(t => t.ownerId === m.id && t.status !== 'done').reduce((a, t) => a + (t.duration || 0), 0);
      return `<tr data-m="${m.id}"><td><input data-f="name" value="${esc(m.name)}" aria-label="Name"></td><td><input data-f="team" value="${esc(m.team)}" aria-label="Team of ${esc(m.name)}"></td>
        <td><input class="num" type="number" min="0.5" max="5" step="0.5" data-f="daysPerWeek" value="${m.daysPerWeek}" aria-label="Days per week for ${esc(m.name)}"></td>
        <td><input data-f="leave" value="${(m.leave || []).map(l => l.to && l.to !== l.from ? l.from + '..' + l.to : l.from).join('; ')}" placeholder="none" aria-label="Leave for ${esc(m.name)}"></td>
        <td>${open} days</td><td><button class="ghost" data-delm="${m.id}" title="Remove" aria-label="Remove ${esc(m.name)}">&times;</button></td></tr>`;
    }).join('');
    $('holidays').value = (P.holidays || []).join(', ');
    // heatmap
    const weeks = [...new Set(Object.values(R.load).flatMap(w => Object.keys(w)))].sort();
    $('heat').innerHTML = `<table class="plan heat"><tr><th></th>${weeks.map(w => `<th>${fmt(w)}</th>`).join('')}</tr>` + P.members.map(m => `<tr><td style="text-align:left">${esc(m.name)}</td>` + weeks.map(w => {
      const c = (R.load[m.id] || {})[w]; if (!c) return '<td></td>';
      const r = c.cap ? c.load / c.cap : (c.load ? 2 : 0);
      const bg = r > 1.05 ? 'rgba(255,107,107,.55)' : r > 0.85 ? 'rgba(245,176,65,.45)' : r > 0 ? 'rgba(62,207,142,' + (0.15 + r * 0.4) + ')' : '';
      return `<td style="background:${bg}" title="${c.load.toFixed(1)} of ${c.cap.toFixed(1)} days">${c.load ? c.load.toFixed(1) : ''}</td>`;
    }).join('') + '</tr>').join('') + '</table>';
    const cur = $('my-person').value || (P.members[0] || {}).id;
    $('my-person').innerHTML = P.members.map(m => `<option value="${m.id}" ${m.id === cur ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    renderMyTasks();
  }
  function renderMyTasks() {
    const id = $('my-person').value;
    const mine = orderedTasks().filter(t => t.ownerId === id && t.duration > 0).sort((a, b) => R.tasks[a.id].start.localeCompare(R.tasks[b.id].start));
    $('my-tasks').innerHTML = mine.length ? mine.map(t => `<div class="ms"><span class="d" style="${isOverdue(t) ? 'color:var(--bad)' : ''}">${fmt(R.tasks[t.id].start)} - ${fmt(R.tasks[t.id].end)}</span><span style="flex:1">${esc(t.title)}</span>${R.tasks[t.id].critical ? '<span class="pill late">critical</span>' : ''}<span class="pill">${statusLabel(t.status)}</span></div>`).join('') : '<div class="muted">No tasks assigned.</div>';
  }
  $('my-person').onchange = renderMyTasks;
  $('people-table').addEventListener('change', e => {
    const row = e.target.closest('tr[data-m]'); if (!row) return;
    const m = member(row.dataset.m), f = e.target.dataset.f;
    if (f === 'daysPerWeek') m.daysPerWeek = Math.max(0.5, Math.min(5, +e.target.value || 5));
    else if (f === 'leave') {
      const parts = e.target.value.split(';').map(s => s.trim()).filter(Boolean);
      m.leave = parts.map(s => { const [a, b] = s.split('..').map(x => x.trim()); return { from: a, to: validDate(b) ? b : a }; }).filter(l => validDate(l.from)).map(l => (l.to < l.from ? { from: l.to, to: l.from } : l));
      if (m.leave.length < parts.length) toast(`Ignored ${parts.length - m.leave.length} leave entr${parts.length - m.leave.length === 1 ? 'y' : 'ies'} that ${parts.length - m.leave.length === 1 ? 'is' : 'are'} not a date like 2027-01-11 or 2027-01-11..2027-01-15.`, 5000);
    }
    else m[f] = e.target.value;
    commit();
  });
  $('people-table').addEventListener('click', async e => {
    const id = e.target.dataset.delm; if (!id) return;
    if (!await FP.confirm('Remove ' + member(id).name + '? Their tasks become unassigned.', { ok: 'Remove', danger: true })) return;
    P.members = P.members.filter(m => m.id !== id); P.tasks.forEach(t => { if (t.ownerId === id) t.ownerId = ''; }); commit();
  });
  $('btn-add-member').onclick = () => { P.members.push({ id: GEN.uid('p'), name: 'New person', team: teams()[0] || 'Team', daysPerWeek: 5, leave: [] }); commit(); };
  $('holidays').onchange = e => {
    const parts = e.target.value.split(/[,;\s]+/).filter(Boolean);
    P.holidays = [...new Set(parts.filter(validDate))].sort(); commit();
    if (parts.length > P.holidays.length) toast('Some entries were not dates like 2027-01-26 and were ignored.', 4000);
  };

  function renderWhatIf() {
    const no = taskNo();
    const cur = $('w-task').value;
    $('w-task').innerHTML = orderedTasks().filter(t => t.duration > 0).map(t => `<option value="${t.id}" ${t.id === cur ? 'selected' : ''}>${no.get(t.id)}. ${esc(t.title)}${R.tasks[t.id].critical ? ' (critical)' : ' (slack ' + R.tasks[t.id].slack + 'd)'}</option>`).join('');
    if (P.baseline) {
      const d = SCH.diff({ tasks: P.baseline.sched, end: P.baseline.end, endDate: P.baseline.endDate }, R);
      $('baseline-meta').textContent = `Baseline saved ${new Date(P.baseline.savedAt).toLocaleString()}. End date then: ${fmtY(P.baseline.endDate)}, now: ${fmtY(R.endDate)}.`;
      $('baseline-diff').innerHTML = impactHtml(d, 'since the baseline');
    } else { $('baseline-meta').textContent = 'No baseline yet. Save one to track drift and see ghost bars on the Gantt.'; $('baseline-diff').innerHTML = ''; }
  }
  function impactHtml(d, label) {
    const name = id => (P.tasks.find(t => t.id === id) || {}).title || id;
    const ms = d.moved.filter(m => (P.tasks.find(t => t.id === m.id) || {}).duration === 0);
    const head = d.endShift ? `<p class="impact"><b class="up">Project end moves ${d.endShift > 0 ? '+' : ''}${d.endShift} working days</b> ${label}: ${fmtY(d.from)} &rarr; ${fmtY(d.to)}${P.deadline && d.to > P.deadline ? ' <span class="pill late">misses deadline</span>' : ''}</p>` : `<p><b style="color:var(--good)">Project end does not move</b> ${label}. The slip is absorbed by slack.</p>`;
    return head + (ms.length ? `<p><b>Milestones affected:</b> ${ms.map(m => `${esc(name(m.id))} (${fmt(m.from)} &rarr; ${fmt(m.to)})`).join(', ')}</p>` : '') +
      (d.moved.length ? `<table class="plan"><tr><th>Task</th><th>Was</th><th>Now</th><th>Shift</th></tr>${d.moved.filter(m => !ms.includes(m)).slice(0, 25).map(m => `<tr><td>${esc(name(m.id))}</td><td>${fmt(m.from)}</td><td>${fmt(m.to)}</td><td class="impact"><span class="${m.shift > 0 ? 'up' : ''}">${m.shift > 0 ? '+' : ''}${m.shift}d</span></td></tr>`).join('')}</table>` : '<p class="muted">No tasks move.</p>');
  }
  $('w-run').onclick = () => { if (!$('w-task').value) return toast('Add a task with a duration first.'); const id = $('w-task').value, n = +$('w-days').value || 0; $('w-out').innerHTML = impactHtml(SCH.simulateSlip(P, id, n), 'if "' + esc((P.tasks.find(t => t.id === id) || {}).title) + '" slips ' + n + ' days'); };
  $('w-apply').onclick = () => {
    const t = P.tasks.find(x => x.id === $('w-task').value); if (!t) return;
    const n = +$('w-days').value || 0; if (!n) return toast('Enter how many working days late first.');
    const before = R.endDate; t.duration = Math.max(1, t.duration + n); commit();
    $('w-out').innerHTML = '';
    toast(`"${t.title}" is now ${t.duration} working days. End date ${before === R.endDate ? 'unchanged' : fmtY(before) + ' to ' + fmtY(R.endDate)}.`, 5000);
  };
  $('btn-baseline').onclick = () => {
    const sched = {}; Object.entries(R.tasks).forEach(([id, s]) => { sched[id] = { es: s.es, ef: s.ef, start: s.start, end: s.end }; });
    P.baseline = { savedAt: Date.now(), end: R.end, endDate: R.endDate, tasks: sched, sched }; commit(); toast('Baseline saved');
  };

  function reportText() {
    const st = status(), rs = risks();
    const lines = [`${P.name}: status report (${fmtY(today)})`, `Status: ${st.text}. ${Math.round(progress() * 100)}% complete.`, `Dates: ${fmtY(P.start)} to ${fmtY(R.endDate)}${P.deadline ? ', deadline ' + fmtY(P.deadline) : ''}.`, '', 'Milestones:'];
    orderedTasks().filter(t => t.duration === 0).forEach(t => lines.push(`- ${fmt(R.tasks[t.id].end)}: ${t.title}`));
    lines.push('', 'Risks:'); (rs.length ? rs : [{ text: 'None detected.' }]).forEach(r => lines.push('- ' + r.text));
    const over = P.tasks.filter(isOverdue); lines.push('', 'Overdue:'); (over.length ? over : [{ title: 'None' }]).forEach(t => lines.push('- ' + t.title + (t.ownerId ? ' (' + (member(t.ownerId) || {}).name + ')' : '')));
    return lines.join('\n');
  }
  function renderReport() {
    const st = status(), rs = risks();
    const phaseRows = P.phases.map(ph => {
      const ts = P.tasks.filter(t => t.phaseId === ph.id && t.duration > 0);
      const d = ts.filter(t => t.status === 'done').length;
      const ms = P.tasks.find(t => t.phaseId === ph.id && t.duration === 0);
      const lastEnd = ts.map(t => R.tasks[t.id].end).sort().pop();
      return `<tr><td>${esc(ph.name)}</td><td>${d}/${ts.length}</td><td>${ms ? fmt(R.tasks[ms.id].end) : P.mine && lastEnd ? fmtM(lastEnd) : '-'}</td></tr>`;
    }).join('');
    const in14 = SCH.addDays(today, 14);
    const next = orderedTasks().filter(t => t.duration > 0 && t.status !== 'done' && R.tasks[t.id].start <= in14).slice(0, 15);
    $('report').innerHTML = `<h1>${esc(P.name)}: status report</h1><p class="muted">${fmtY(today)}</p>
      <p><b>Status:</b> ${esc(st.text)}. <b>${Math.round(progress() * 100)}%</b> complete. Planned finish <b>${fmtY(R.endDate)}</b>${P.deadline ? ', deadline <b>' + fmtY(P.deadline) + '</b>' : ''}.</p>
      ${P.brief ? `<p><b>Goal:</b> ${esc(P.brief)}</p>` : ''}
      <h2>${P.mine ? 'Areas' : 'Phases'}</h2><table><tr><th>${P.mine ? 'Area' : 'Phase'}</th><th>${P.mine ? 'Done' : 'Tasks done'}</th><th>${P.mine ? 'Last end' : 'Milestone date'}</th></tr>${phaseRows}</table>
      <h2>${P.mine ? 'Summary' : 'Risks'}</h2><ul>${rs.length ? rs.map(r => `<li>${esc(r.text)}</li>`).join('') : '<li>None detected.</li>'}</ul>
      <h2>Next two weeks</h2><table><tr><th>Task</th><th>Owner</th><th>Dates</th></tr>${next.map(t => `<tr><td>${esc(t.title)}</td><td>${esc((member(t.ownerId) || {}).name || '-')}</td><td>${fmt(R.tasks[t.id].start)} - ${fmt(R.tasks[t.id].end)}</td></tr>`).join('') || '<tr><td colspan="3">Nothing scheduled.</td></tr>'}</table>`;
  }
  $('btn-print').onclick = () => FP.print();
  $('btn-copy-report').onclick = async () => { try { await navigator.clipboard.writeText(reportText()); toast('Report copied'); } catch { toast('Copy was blocked here. Select the text and copy it yourself.'); } };

  /* ---------- tabs ---------- */
  $('tabs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    showTab(b.dataset.tab);
    render();
  };
  // arrow keys move between tabs (tablist pattern)
  $('tabs').addEventListener('keydown', e => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    const bs = [...document.querySelectorAll('#tabs button:not(.hidden)')], i = bs.findIndex(b => b.dataset.tab === tab);
    const n = bs[(i + (e.key === 'ArrowRight' ? 1 : bs.length - 1)) % bs.length]; if (!n) return;
    e.preventDefault(); showTab(n.dataset.tab); render(); n.focus();
  });

  /* ---------- new project ---------- */
  $('btn-new').onclick = () => {
    $('n-start').value = today; $('n-deadline').value = SCH.addDays(today, 112);
    if (!$('n-team').value) $('n-team').value = 'Asha, Design, 5\nRavi, Engineering, 5\nMeera, Engineering, 3\nJon, Marketing, 4\nPriya, PM, 5\nKabir, QA, 5';
    $('n-ai').checked = AI.enabled; $('n-status').textContent = '';
    $('dlg-new').showModal();
  };
  $('n-cancel').onclick = () => $('dlg-new').close();
  $('n-sample').onclick = () => { $('dlg-new').close(); openSample(); };
  $('n-go').onclick = async () => {
    const name = $('n-name').value.trim() || 'Untitled project', brief = $('n-brief').value.trim();
    const st0 = $('n-start').value || today, dl0 = $('n-deadline').value;
    if (dl0 && dl0 <= st0) { $('n-status').textContent = 'The deadline must be after the start date.'; $('n-deadline').focus(); return; }
    const type = $('n-type').value === 'auto' ? GEN.guessType(brief + ' ' + name) : $('n-type').value;
    const size = $('n-size').value;
    const members = GEN.parseMembers($('n-team').value);
    let plan = null;
    if ($('n-ai').checked && AI.enabled) {
      $('n-status').textContent = 'Drafting tasks with ' + AI.providerLabel + '...'; $('n-go').disabled = true;
      try {
        const data = await AI.json({
          system: 'You are a senior delivery manager. You write realistic, specific project plans.',
          prompt: `Project: ${name}\nBrief: ${brief}\nTeams available: ${[...new Set(members.map(m => m.team))].join(', ')}\nSize: ${size}\n
Create 4 to 6 phases with 2 to 6 tasks each. Each task: a specific title, days (working days of effort, 1 to 15), team (one of the teams above), and after (titles of tasks it depends on, empty if it can start at the beginning of its phase).
Return JSON: {"phases":[{"name":string,"tasks":[{"title":string,"days":number,"team":string,"after":[string]}]}]}`,
          maxTokens: 3000, temperature: 0.4,
        });
        plan = GEN.fromAI(data, null);
        if (!plan.tasks.length) throw new Error('empty plan');
      } catch (e) { toast('AI draft failed (' + e.message.slice(0, 60) + '). Used the ' + type + ' template.', 5000); plan = null; }
      $('n-go').disabled = false;
    }
    if (!plan) plan = GEN.fromTemplate(type, size);
    GEN.assign(plan.tasks, members);
    const p = { id: GEN.uid('proj'), name, brief, type, size, start: $('n-start').value || today, deadline: $('n-deadline').value || '', holidays: [], members, phases: plan.phases, tasks: plan.tasks, created: Date.now() };
    DB.projects.push(p); DB.current = p.id; $('dlg-new').close(); $('n-name').value = ''; $('n-brief').value = '';
    commit();
    const nWork = p.tasks.filter(t => !(t.milestone || t.duration === 0)).length, nMs = p.tasks.length - nWork;
    toast(`Plan ready: ${nWork} tasks and ${nMs} milestones, finishes ${fmtY(R.endDate)}.`, 4000);
  };

  /* ---------- edit details: name, goal, start, deadline ---------- */
  $('btn-edit').onclick = () => {
    $('e-name').value = P.name; $('e-brief').value = P.brief || ''; $('e-start').value = P.start; $('e-deadline').value = P.deadline || '';
    $('e-deadline-wrap').classList.toggle('hidden', !!P.mine); $('e-status').textContent = 'Tasks keep their order and dependencies; the schedule moves with the start date.';
    $('dlg-edit').showModal(); $('e-name').focus();
  };
  $('e-cancel').onclick = () => $('dlg-edit').close();
  $('e-save').onclick = () => {
    const st = $('e-start').value, dl = P.mine ? '' : $('e-deadline').value;
    if (!validDate(st)) { $('e-status').textContent = 'Pick a start date.'; return; }
    if (dl && dl <= st) { $('e-status').textContent = 'The deadline must be after the start date.'; return; }
    P.name = $('e-name').value.trim() || P.name; P.brief = $('e-brief').value.trim(); P.start = st; P.deadline = dl;
    $('dlg-edit').close(); commit(); toast('Saved. Planned finish ' + fmtY(R.endDate) + '.');
  };

  /* ---------- project switching, import / export ---------- */
  $('proj-select').onchange = e => { DB.current = e.target.value; commit(); };
  $('btn-delete').onclick = async () => {
    if (!P) return;
    const gone = P, idx = DB.projects.indexOf(P);
    if (!await FP.confirm(`Delete "${P.name}"? You can undo for a few seconds; after that only an exported file brings it back.`, { title: 'Delete project?', ok: 'Delete', danger: true })) return;
    DB.projects = DB.projects.filter(p => p.id !== gone.id); DB.current = (DB.projects[0] || {}).id || null; commit();
    toast(`Deleted "${gone.name}".`, { ms: 7000, action: 'Undo', onAction: () => { DB.projects.splice(idx, 0, gone); DB.current = gone.id; commit(); } });
  };

  /* ---------- calendar and Markdown export ---------- */
  function exportModel() {
    const rs = risks();
    return {
      name: P.name, brief: P.brief, statusText: status().text, progress: progress(), start: P.start, end: R.endDate, deadline: P.deadline,
      phases: P.phases.map(ph => ({ name: ph.name, tasks: P.tasks.filter(t => t.phaseId === ph.id).map(t => ({
        id: t.id, title: t.title, owner: (member(t.ownerId) || {}).name || '', start: R.tasks[t.id].start, end: R.tasks[t.id].end,
        status: t.status, critical: !!R.tasks[t.id].critical, milestone: !!t.milestone || t.duration === 0 })) })),
      risks: rs.map(r => r.text),
    };
  }
  const fileBase = () => P.name.replace(/[^\w\- ]+/g, '').trim() || 'plan';
  const closeMenu = () => { $('export-menu').open = false; };
  const ics = which => { const x = PlanExport.toICS(exportModel(), { which }); closeMenu(); if (!x.events) return toast('This plan has no milestones or deadline to export. Use "Calendar: every task" instead.', 5000); download(fileBase() + (which === 'all' ? '.tasks' : '.milestones') + '.ics', x.text, 'text/calendar'); toast(`${x.events} calendar events exported. Open the file to add them to your calendar.`); closeMenu(); };
  $('btn-ics').onclick = () => ics('milestones');
  $('btn-ics-all').onclick = () => ics('all');
  $('btn-md').onclick = () => { download(fileBase() + '.md', PlanExport.toMarkdown(exportModel()), 'text/markdown'); closeMenu(); };
  $('btn-md-copy').onclick = async () => { try { await navigator.clipboard.writeText(PlanExport.toMarkdown(exportModel())); toast('Markdown copied. Paste it into a doc, issue or wiki.'); } catch { toast('Copy blocked by the browser. Use the .md download.'); } closeMenu(); };
  document.addEventListener('click', e => { if (!e.target.closest('#export-menu')) closeMenu(); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && $('export-menu').open) { closeMenu(); $('export-menu').querySelector('summary').focus(); } });

  /* ---------- sample project: a few weeks in, so every tab has something to show ---------- */
  function sampleProject() {
    const start = SCH.addDays(today, -28);
    const members = GEN.parseMembers('Asha, Design, 5\nRavi, Engineering, 5\nMeera, Engineering, 3\nJon, Marketing, 4\nPriya, PM, 5\nKabir, QA, 5');
    const plan = GEN.fromTemplate('software', 'M');
    GEN.assign(plan.tasks, members);
    const p = { id: GEN.uid('proj'), name: 'Checkout redesign (sample)', brief: 'Rebuild the mobile checkout to cut drop-off, with saved cards and a one-page flow, live before the spring sale.',
      type: 'software', size: 'M', start, deadline: SCH.addDays(today, 70), holidays: [], members, phases: plan.phases, tasks: plan.tasks, created: Date.now(), sample: true };
    // status from the schedule: finished before today = done, running today = in progress; one early task left open to show "overdue"
    let r = SCH.compute(p), leftLate = false;
    p.tasks.forEach(t => {
      const s = r.tasks[t.id]; if (!s) return;
      if (s.end < today) { if (!leftLate && t.duration > 2 && s.critical) { t.status = 'doing'; leftLate = true; } else t.status = 'done'; }
      else if (s.start <= today) t.status = 'doing';
    });
    const sched = {}; Object.entries(r.tasks).forEach(([id, s]) => { sched[id] = { es: s.es, ef: s.ef, start: s.start, end: s.end }; });
    p.baseline = { savedAt: Date.now() - 14 * 864e5, end: r.end, endDate: r.endDate, tasks: sched, sched };
    // after the baseline, one future task grew by 3 days, so What-if shows drift
    const grow = p.tasks.find(t => t.duration > 2 && r.tasks[t.id].start > today && r.tasks[t.id].critical);
    if (grow) grow.duration += 3;
    members[2].leave = [{ from: SCH.addDays(today, 10), to: SCH.addDays(today, 14) }]; // part-timer on leave soon
    return p;
  }
  // a second, smaller sample (an event just started) so the project switcher has more than one plan on first run
  function sampleEvent() {
    const members = GEN.parseMembers('Neha, Ops, 5\nArjun, Content, 4\nSana, Marketing, 5\nDev, Design, 3\nIshaan, Engineering, 2');
    const plan = GEN.fromTemplate('event', 'S');
    GEN.assign(plan.tasks, members);
    const p = { id: GEN.uid('proj'), name: 'Community meetup (sample)', brief: 'A 150-person evening meetup for local makers, with three short talks, food stalls and a demo corner.',
      type: 'event', size: 'S', start: SCH.addDays(today, -6), deadline: SCH.addDays(today, 40), holidays: [], members, phases: plan.phases, tasks: plan.tasks, created: Date.now() - 6 * 864e5, sample: true };
    const r = SCH.compute(p);
    p.tasks.forEach(t => { const s = r.tasks[t.id]; if (!s) return; if (s.end < today) t.status = 'done'; else if (s.start <= today) t.status = 'doing'; });
    return p;
  }
  function openSample() { const p = sampleProject(); DB.projects.push(p); DB.current = p.id; commit(); toast('Sample project loaded. Delete it any time.'); }
  $('btn-sample').onclick = openSample;

  /* ---------- my projects: every personal project as a dated bar on one timeline (data in mine.js) ---------- */
  function myProjects() {
    const src = window.MY_PROJECTS; if (!src) return null;
    const members = GEN.parseMembers('Preem, Me, 5');
    const all = src.phases.flatMap(ph => ph.items);
    const start = all.reduce((m, x) => (x.start < m ? x.start : m), all[0].start);
    const phases = [], tasks = [];
    src.phases.forEach(ph => {
      const p = { id: GEN.uid('ph'), name: ph.name }; phases.push(p);
      // length in working days between the two dates, inclusive (the scheduler counts Mon-Fri)
      ph.items.forEach(x => tasks.push({ id: GEN.uid('t'), title: (x.est ? '~ ' : '') + x.title, phaseId: p.id, team: 'Me', ownerId: members[0].id,
        startAfter: x.start, duration: SCH.workdaysInclusive(x.start, x.end), deps: [], status: x.status }));
    });
    // no deadline: a personal timeline just ends where its last project ends
    return { id: GEN.uid('proj'), name: src.name, brief: src.brief, type: 'general', size: 'L', start, deadline: '', holidays: [], members, phases, tasks, created: Date.now(), mine: true };
  }
  // first run: "My projects" opens by itself (personal use); the team samples are one click away ("Load sample").
  // Separate flag, so a browser that already has the old samples still gets My projects once.
  const SEEDED = KEY + '.sampleSeeded', MINE = KEY + '.mineSeeded';
  const firstRun = !localStorage.getItem(SEEDED), mineFirst = !localStorage.getItem(MINE);
  localStorage.setItem(SEEDED, '1'); localStorage.setItem(MINE, '1');
  if (mineFirst && !DB.projects.some(p => p.mine)) { const p = myProjects(); if (p) { DB.projects.unshift(p); DB.current = p.id; commit(); } }
  else if (firstRun && !DB.projects.length) { DB.projects.push(sampleEvent()); const p = sampleProject(); DB.projects.push(p); DB.current = p.id; commit(); }
  if (new URLSearchParams(location.search).has('demo') && !DB.projects.some(p => p.sample)) openSample();
  $('btn-export').onclick = () => { download(fileBase() + '.plan.json', JSON.stringify(P, null, 2), 'application/json'); closeMenu(); };
  $('btn-csv').onclick = () => {
    const no = taskNo();
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['#', 'Phase', 'Task', 'Owner', 'Team', 'Days', 'Depends on', 'Status', 'Start', 'End', 'Slack', 'Critical']].concat(orderedTasks().map(t => {
      const s = R.tasks[t.id], m = member(t.ownerId) || {};
      return [no.get(t.id), (phase(t.phaseId) || {}).name, t.title, m.name, m.team, t.duration, (t.deps || []).map(d => no.get(d)).join(' '), t.status, s.start, s.end, s.slack, s.critical ? 'yes' : 'no'];
    }));
    download(fileBase() + '.csv', '\ufeff' + rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
    closeMenu();
  };
  $('btn-import').onclick = () => $('file-import').click();
  $('file-import').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      let p; try { p = JSON.parse(await f.text()); } catch { throw new Error('the file is not JSON. Import takes the "Plan file (.json)" from Export.'); }
      if (!p || !Array.isArray(p.tasks) || !Array.isArray(p.phases)) throw new Error('this is not a Project Planner plan file. Use the "Plan file (.json)" from Export.');
      p.id = null; p = normalize(p); SCH.compute(p); // throws here, before saving, if it still cannot be scheduled
      DB.projects.push(p); DB.current = p.id; commit(); toast(`Imported "${p.name}": ${p.tasks.length} tasks.`);
    } catch (err) { toast('Import failed: ' + err.message, 6000); }
    e.target.value = '';
  };

  render();
})();
