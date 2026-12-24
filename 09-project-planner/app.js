/* Project Planner UI. State lives in localStorage; the schedule is recomputed on every change. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const SCH = window.Schedule, GEN = window.PlanGen;
  const KEY = 'project-planner.v2';
  const STATUSES = [['todo', 'To do'], ['doing', 'In progress'], ['review', 'Review'], ['done', 'Done']];
  const PHASE_COLORS = ['#5b9dff', '#a78bfa', '#34d399', '#fbbf24', '#f472b6', '#22d3ee', '#fb923c', '#a3e635'];
  const today = (() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); })();

  let DB = load();
  let P = null, R = null; // current project, current schedule
  let tab = 'overview';
  AI.mountSettings();
  FP.help({ key: 'project-planner', title: 'How Project Planner works', steps: [
    'Press "New project" and describe it in one line, or add tasks with how long each takes and who does it.',
    'Overview shows how it is going: progress, what is late, and the tasks with no spare time (a delay there moves the end date).',
    'Gantt and Board show the plan; "What if it slips?" shows the new end date if a task takes longer.'],
    note: 'A sample project is loaded. Export saves the plan as a spreadsheet, a calendar file or a summary.' });

  function load() { try { return JSON.parse(localStorage.getItem(KEY)) || { projects: [], current: null }; } catch { return { projects: [], current: null }; } }
  function persist() { localStorage.setItem(KEY, JSON.stringify(DB)); }
  function commit() { persist(); render(); }

  /* ---------- helpers ---------- */
  const member = id => (P.members || []).find(m => m.id === id);
  const phase = id => P.phases.find(p => p.id === id);
  const phaseColor = id => PHASE_COLORS[Math.max(0, P.phases.findIndex(p => p.id === id)) % PHASE_COLORS.length];
  const fmt = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short' }) : '-';
  const fmtY = d => d ? new Date(d + 'T00:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' }) : '-';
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
    if (P.mine) { const n = P.tasks.filter(t => t.status === 'doing').length; return { cls: 'ok', text: n ? `${n} in progress` : 'All done' }; }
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
      const doing = P.tasks.filter(t => t.status === 'doing'), est = P.tasks.filter(t => /^~ /.test(t.title));
      const thisYear = P.tasks.filter(t => t.status === 'done' && R.tasks[t.id] && R.tasks[t.id].end.slice(0, 4) === today.slice(0, 4));
      if (doing.length) out.push({ sev: 'low', text: `In progress: ${doing.map(t => t.title.replace(/^~ /, '')).join(', ')}.` });
      out.push({ sev: 'low', text: `${thisYear.length} finished in ${today.slice(0, 4)}, ${P.tasks.filter(t => t.status === 'done').length} in all.` });
      if (est.length) out.push({ sev: 'med', text: `${est.length} have estimated dates (marked ~). Fix them in the Plan tab: set the start date and the length.` });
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
    R = SCH.compute(P);
    const st = status();
    $('p-name').textContent = P.name;
    $('p-status').className = 'pill ' + st.cls; $('p-status').textContent = st.text;
    $('p-dates').textContent = `${fmtY(P.start)} to ${fmtY(R.endDate)}${P.deadline ? ' (deadline ' + fmtY(P.deadline) + ')' : ''}`;
    ({ overview: renderOverview, plan: renderPlan, gantt: renderGantt, board: renderBoard, people: renderPeople, whatif: renderWhatIf, report: renderReport })[tab]();
  }

  function renderOverview() {
    const pr = progress();
    const over = P.tasks.filter(isOverdue).length;
    const done = P.tasks.filter(t => t.status === 'done' && t.duration > 0).length, all = P.tasks.filter(t => t.duration > 0).length;
    const buffer = P.deadline ? SCH.workdaysBetween(R.endDate, P.deadline, P.holidays) : null;
    $('kpis').innerHTML = [
      ['Complete', Math.round(pr * 100) + '%', `<div class="bar"><div style="width:${pr * 100}%"></div></div>`],
      ['Tasks done', `${done}/${all}`, ''],
      ['Overdue', over, over ? '<small style="color:var(--bad)">needs attention</small>' : '<small class="muted">none</small>'],
      ['Tasks with no spare time', R.critical.filter(id => P.tasks.find(t => t.id === id && t.duration > 0)).length, '<small class="muted">a delay here moves the end date</small>'],
      ['Spare days before deadline', buffer == null ? '-' : buffer + 'd', '<small class="muted">working days</small>'],
    ].map(([l, v, x]) => `<div class="card kpi"><div class="muted">${l}</div><b>${v}</b>${x}</div>`).join('');

    const ms = orderedTasks().filter(t => t.milestone || t.duration === 0);
    $('milestones').innerHTML = ms.length ? ms.map(t => {
      const s = R.tasks[t.id]; const late = P.deadline && s.end > P.deadline;
      const allDone = P.tasks.filter(x => x.phaseId === t.phaseId && x.duration > 0).every(x => x.status === 'done');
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

  function renderPlan() {
    const no = taskNo();
    const opts = sel => '<option value="">-</option>' + P.members.map(m => `<option value="${m.id}" ${m.id === sel ? 'selected' : ''}>${esc(m.name)}</option>`).join('');
    let html = '<tr><th>#</th><th>Task</th><th>Owner</th><th>Days</th><th>Depends on</th><th>Status</th><th>Start</th><th>End</th><th>Slack</th><th></th></tr>';
    P.phases.forEach(ph => {
      html += `<tr class="phase-row"><td colspan="10"><span style="color:${phaseColor(ph.id)}">&#9632;</span> <input value="${esc(ph.name)}" data-phase="${ph.id}" style="width:auto;display:inline-block;font-weight:700;background:transparent;border-color:transparent">
        <button data-addtask="${ph.id}" style="float:right">+ task</button></td></tr>`;
      P.tasks.filter(t => t.phaseId === ph.id).forEach(t => {
        const s = R.tasks[t.id];
        html += `<tr data-id="${t.id}" class="${s.critical ? 'crit' : ''} ${t.duration === 0 ? 'ms-row' : ''}">
          <td class="muted">${no.get(t.id)}</td>
          <td><input class="title" data-f="title" value="${esc(t.title)}"></td>
          <td><select data-f="ownerId">${opts(t.ownerId)}</select></td>
          <td><input class="num" type="number" min="0" data-f="duration" value="${t.duration}"></td>
          <td><input data-f="deps" value="${(t.deps || []).map(d => no.get(d)).filter(Boolean).join(', ')}" style="width:6rem"></td>
          <td><select data-f="status">${STATUSES.map(([k, l]) => `<option value="${k}" ${k === t.status ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
          <td class="${isOverdue(t) ? '' : ''}">${fmt(s.start)}</td><td style="${isOverdue(t) ? 'color:var(--bad)' : ''}">${fmt(s.end)}</td>
          <td>${s.critical ? '<b style="color:var(--crit)">0</b>' : s.slack + 'd'}</td>
          <td><button data-del="${t.id}" class="ghost" title="Delete">&times;</button></td></tr>`;
      });
    });
    $('plan-table').innerHTML = html;
  }
  $('plan-table').addEventListener('change', e => {
    const el = e.target;
    if (el.dataset.phase) { phase(el.dataset.phase).name = el.value; return commit(); }
    const row = el.closest('tr[data-id]'); if (!row) return;
    const t = P.tasks.find(x => x.id === row.dataset.id); const f = el.dataset.f;
    if (f === 'duration') t.duration = Math.max(0, +el.value || 0);
    else if (f === 'deps') {
      const byNo = new Map([...taskNo()].map(([id, n]) => [n, id]));
      t.deps = el.value.split(/[,\s]+/).map(Number).filter(Boolean).map(n => byNo.get(n)).filter(id => id && id !== t.id);
    } else t[f] = el.value;
    commit();
  });
  $('plan-table').addEventListener('click', e => {
    if (e.target.dataset.del) {
      const id = e.target.dataset.del;
      P.tasks = P.tasks.filter(t => t.id !== id); P.tasks.forEach(t => { t.deps = (t.deps || []).filter(d => d !== id); });
      commit();
    } else if (e.target.dataset.addtask) {
      const phId = e.target.dataset.addtask; const inPh = P.tasks.filter(t => t.phaseId === phId && t.duration > 0);
      const last = inPh[inPh.length - 1];
      const t = { id: GEN.uid('t'), title: 'New task', phaseId: phId, duration: 2, deps: last ? [last.id] : [], status: 'todo' };
      const msIdx = P.tasks.findIndex(x => x.phaseId === phId && x.milestone);
      if (msIdx >= 0) { P.tasks.splice(msIdx, 0, t); P.tasks[msIdx + 1].deps.push(t.id); } else P.tasks.push(t);
      commit();
    }
  });
  $('btn-add-phase').onclick = () => {
    const ph = { id: GEN.uid('ph'), name: 'New phase' }; P.phases.push(ph);
    const prevMs = P.tasks.filter(t => t.milestone).pop();
    const t = { id: GEN.uid('t'), title: 'New task', phaseId: ph.id, duration: 3, deps: prevMs ? [prevMs.id] : [], status: 'todo' };
    P.tasks.push(t, { id: GEN.uid('m'), title: 'New phase complete', phaseId: ph.id, duration: 0, deps: [t.id], status: 'todo', milestone: true });
    commit();
  };

  let ganttFor = null;
  function renderGantt() {
    if (ganttFor !== P.id) { ganttFor = P.id; $('g-fit').checked = !!P.mine; } // a multi-year personal timeline opens fitted
    const rows = orderedTasks();
    const start = P.start, endD = [R.endDate, P.deadline || R.endDate, ...Object.values(P.baseline ? P.baseline.tasks : {}).map(b => b.end)].sort().pop();
    const days = Math.round((SCH.toUTC(endD) - SCH.toUTC(start)) / 864e5) + 10;
    const LW = 260, RH = 26, TOP = 40;
    // "Fit" squeezes the whole span into the visible width (years of work on one screen); otherwise px per day from the slider
    const fitW = ($('gantt').clientWidth || 1100) - LW - 16;
    const z = $('g-fit').checked ? Math.max(0.2, fitW / days) : +$('g-zoom').value;
    const W = LW + days * z, H = TOP + rows.length * RH + 10;
    const xOf = d => LW + (SCH.toUTC(d) - SCH.toUTC(start)) / 864e5 * z;
    let svg = `<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg">`;
    if (z >= 4) {
      // weeks grid, weekends shaded
      for (let i = 0; i < days; i++) {
        const d = SCH.addDays(start, i), dow = new Date(SCH.toUTC(d)).getUTCDay();
        if (dow === 0 || dow === 6 || (P.holidays || []).includes(d)) svg += `<rect x="${xOf(d)}" y="${TOP - 4}" width="${z}" height="${H - TOP}" fill="#ffffff06"/>`;
        if (dow === 1) svg += `<line x1="${xOf(d)}" x2="${xOf(d)}" y1="${TOP - 18}" y2="${H}" stroke="#ffffff12"/><text x="${xOf(d) + 3}" y="${TOP - 10}">${fmt(d)}</text>`;
      }
    } else {
      // months grid; label every month, quarter or year, whichever fits
      const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
      const every = z * 30 > 46 ? 1 : z * 91 > 46 ? 3 : 12;
      let d = start.slice(0, 8) + '01'; if (d < start) { const [y, m] = d.split('-').map(Number); d = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`; }
      while (d <= endD) {
        const [y, m] = d.split('-').map(Number);
        const strong = m === 1;
        svg += `<line x1="${xOf(d)}" x2="${xOf(d)}" y1="${TOP - 18}" y2="${H}" stroke="${strong ? '#ffffff26' : '#ffffff0d'}"/>`;
        if ((m - 1) % every === 0) svg += `<text x="${xOf(d) + 3}" y="${TOP - 10}">${every === 12 ? y : MON[m - 1] + (m === 1 || every > 1 ? ' ' + String(y).slice(2) : '')}</text>`;
        d = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
      }
    }
    if (today >= start && today <= endD) svg += `<line x1="${xOf(today)}" x2="${xOf(today)}" y1="${TOP - 20}" y2="${H}" stroke="var(--accent)" stroke-width="2"/><text x="${xOf(today) + 4}" y="${TOP - 24}" fill="var(--accent)">today</text>`;
    if (P.deadline) svg += `<line x1="${xOf(P.deadline) + z}" x2="${xOf(P.deadline) + z}" y1="${TOP - 20}" y2="${H}" stroke="var(--bad)" stroke-dasharray="5 4" stroke-width="2"/><text x="${xOf(P.deadline) + z + 4}" y="${TOP - 24}" fill="var(--bad)">deadline</text>`;
    const pos = {};
    rows.forEach((t, i) => {
      const s = R.tasks[t.id], y = TOP + i * RH;
      const x1 = xOf(s.start), x2 = Math.max(x1 + 5, xOf(s.end) + z); // at small zooms keep short bars visible
      pos[t.id] = { x1, x2, y: y + RH / 2 };
      svg += `<text class="lbl" x="8" y="${y + 17}">${esc(t.title.length > 34 ? t.title.slice(0, 33) + '...' : t.title)}</text>`;
      if ($('g-baseline').checked && P.baseline && P.baseline.tasks[t.id]) {
        const b = P.baseline.tasks[t.id];
        svg += `<rect x="${xOf(b.start)}" y="${y + 18}" width="${Math.max(4, xOf(b.end) + z - xOf(b.start))}" height="4" fill="#ffffff40" rx="2"/>`;
      }
      if (t.duration === 0) {
        const cx = xOf(s.end) + z / 2;
        svg += `<path d="M${cx} ${y + 5} l8 8 l-8 8 l-8 -8z" fill="${phaseColor(t.phaseId)}" stroke="${s.critical ? 'var(--crit)' : 'none'}" stroke-width="2"><title>${esc(t.title)}: ${fmt(s.end)}</title></path>`;
        pos[t.id] = { x1: cx, x2: cx, y: y + RH / 2 };
      } else {
        const done = t.status === 'done' ? 1 : t.status === 'review' ? 0.8 : t.status === 'doing' ? 0.4 : 0;
        svg += `<rect x="${x1}" y="${y + 5}" width="${x2 - x1}" height="${RH - 12}" rx="5" fill="${phaseColor(t.phaseId)}" opacity="0.35" stroke="${s.critical ? 'var(--crit)' : 'none'}" stroke-width="2"><title>${esc(t.title)}\n${fmt(s.start)} to ${fmt(s.end)}, slack ${s.slack}d, ${(member(t.ownerId) || {}).name || 'unassigned'}</title></rect>`;
        if (done) svg += `<rect x="${x1}" y="${y + 5}" width="${(x2 - x1) * done}" height="${RH - 12}" rx="5" fill="${phaseColor(t.phaseId)}"/>`;
        const own = member(t.ownerId);
        if (own && x2 - x1 > 40) svg += `<text x="${x1 + 6}" y="${y + 17}" fill="#fff">${esc(own.name.split(' ')[0])}</text>`;
      }
    });
    if ($('g-arrows').checked) rows.forEach(t => (t.deps || []).forEach(d => {
      const a = pos[d], b = pos[t.id]; if (!a || !b) return;
      const crit = R.tasks[d].critical && R.tasks[t.id].critical;
      svg += `<path d="M${a.x2} ${a.y} C ${a.x2 + 14} ${a.y}, ${b.x1 - 14} ${b.y}, ${b.x1} ${b.y}" fill="none" stroke="${crit ? '#ff6b6b99' : '#ffffff30'}" stroke-width="1.3" marker-end="url(#arr)"/>`;
    }));
    svg = svg.replace('<svg ', '<svg ') + '<defs><marker id="arr" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0,0 L6,3 L0,6" fill="#ffffff60"/></marker></defs></svg>';
    $('gantt').innerHTML = svg;
  }
  ['g-zoom', 'g-baseline', 'g-arrows'].forEach(id => { $(id).oninput = renderGantt; });
  $('g-fit').onchange = renderGantt;
  $('g-zoom').addEventListener('input', () => { $('g-fit').checked = false; renderGantt(); });

  let dragId = null;
  function renderBoard() {
    const fill = (id, label, items, cur) => { $(id).innerHTML = `<option value="">${label}</option>` + items.map(([v, l]) => `<option value="${esc(v)}" ${v === cur ? 'selected' : ''}>${esc(l)}</option>`).join(''); };
    const ft = $('f-team').value, fp = $('f-person').value, fph = $('f-phase').value;
    fill('f-team', 'All teams', teams().map(t => [t, t]), ft);
    fill('f-person', 'Everyone', P.members.map(m => [m.id, m.name]), fp);
    fill('f-phase', 'All phases', P.phases.map(p => [p.id, p.name]), fph);
    const list = orderedTasks().filter(t => t.duration > 0)
      .filter(t => !ft || (member(t.ownerId) || {}).team === ft)
      .filter(t => !fp || t.ownerId === fp)
      .filter(t => !fph || t.phaseId === fph);
    $('board').innerHTML = STATUSES.map(([k, l]) => {
      const items = list.filter(t => t.status === k);
      return `<div class="col" data-status="${k}"><h3><span>${l}</span><span>${items.length}</span></h3>` + items.map(t => {
        const s = R.tasks[t.id];
        return `<div class="kcard ${s.critical ? 'crit' : ''}" draggable="true" data-id="${t.id}">${esc(t.title)}
          <div class="meta"><span style="color:${phaseColor(t.phaseId)}">${esc((phase(t.phaseId) || {}).name || '')}</span><span>${esc((member(t.ownerId) || {}).name || 'unassigned')}</span>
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
  $('board').addEventListener('dragend', () => document.querySelectorAll('.col.over').forEach(c => c.classList.remove('over')));

  function renderPeople() {
    $('people-table').innerHTML = '<tr><th>Name</th><th>Team</th><th>Days/week</th><th>Leave</th><th>Open work</th><th></th></tr>' + P.members.map(m => {
      const open = P.tasks.filter(t => t.ownerId === m.id && t.status !== 'done').reduce((a, t) => a + (t.duration || 0), 0);
      return `<tr data-m="${m.id}"><td><input data-f="name" value="${esc(m.name)}"></td><td><input data-f="team" value="${esc(m.team)}"></td>
        <td><input class="num" type="number" min="0.5" max="5" step="0.5" data-f="daysPerWeek" value="${m.daysPerWeek}"></td>
        <td><input data-f="leave" value="${(m.leave || []).map(l => l.to && l.to !== l.from ? l.from + '..' + l.to : l.from).join('; ')}" placeholder="none"></td>
        <td>${open} days</td><td><button class="ghost" data-delm="${m.id}">&times;</button></td></tr>`;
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
    $('my-tasks').innerHTML = mine.length ? mine.map(t => `<div class="ms"><span class="d" style="${isOverdue(t) ? 'color:var(--bad)' : ''}">${fmt(R.tasks[t.id].start)} - ${fmt(R.tasks[t.id].end)}</span><span style="flex:1">${esc(t.title)}</span>${R.tasks[t.id].critical ? '<span class="pill late">critical</span>' : ''}<span class="pill">${STATUSES.find(s => s[0] === t.status)[1]}</span></div>`).join('') : '<div class="muted">No tasks assigned.</div>';
  }
  $('my-person').onchange = renderMyTasks;
  $('people-table').addEventListener('change', e => {
    const row = e.target.closest('tr[data-m]'); if (!row) return;
    const m = member(row.dataset.m), f = e.target.dataset.f;
    if (f === 'daysPerWeek') m.daysPerWeek = Math.max(0.5, Math.min(5, +e.target.value || 5));
    else if (f === 'leave') m.leave = e.target.value.split(';').map(s => s.trim()).filter(Boolean).map(s => { const [a, b] = s.split('..').map(x => x.trim()); return { from: a, to: b || a }; }).filter(l => /^\d{4}-\d{2}-\d{2}$/.test(l.from));
    else m[f] = e.target.value;
    commit();
  });
  $('people-table').addEventListener('click', async e => {
    const id = e.target.dataset.delm; if (!id) return;
    if (!await FP.confirm('Remove ' + member(id).name + '? Their tasks become unassigned.', { ok: 'Remove', danger: true })) return;
    P.members = P.members.filter(m => m.id !== id); P.tasks.forEach(t => { if (t.ownerId === id) t.ownerId = ''; }); commit();
  });
  $('btn-add-member').onclick = () => { P.members.push({ id: GEN.uid('p'), name: 'New person', team: teams()[0] || 'Team', daysPerWeek: 5, leave: [] }); commit(); };
  $('holidays').onchange = e => { P.holidays = e.target.value.split(/[,\s]+/).filter(s => /^\d{4}-\d{2}-\d{2}$/.test(s)).sort(); commit(); };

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
  $('w-run').onclick = () => { const id = $('w-task').value, n = +$('w-days').value || 0; $('w-out').innerHTML = impactHtml(SCH.simulateSlip(P, id, n), 'if "' + esc((P.tasks.find(t => t.id === id) || {}).title) + '" slips ' + n + ' days'); };
  $('w-apply').onclick = () => { const t = P.tasks.find(x => x.id === $('w-task').value); if (!t) return; t.duration = Math.max(0, t.duration + (+$('w-days').value || 0)); commit(); toast('Applied. New end date ' + fmtY(R.endDate)); };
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
      return `<tr><td>${esc(ph.name)}</td><td>${d}/${ts.length}</td><td>${ms ? fmt(R.tasks[ms.id].end) : '-'}</td></tr>`;
    }).join('');
    const in14 = SCH.addDays(today, 14);
    const next = orderedTasks().filter(t => t.duration > 0 && t.status !== 'done' && R.tasks[t.id].start <= in14).slice(0, 15);
    $('report').innerHTML = `<h1>${esc(P.name)}: status report</h1><p class="muted">${fmtY(today)}</p>
      <p><b>Status:</b> ${esc(st.text)}. <b>${Math.round(progress() * 100)}%</b> complete. Planned finish <b>${fmtY(R.endDate)}</b>${P.deadline ? ', deadline <b>' + fmtY(P.deadline) + '</b>' : ''}.</p>
      ${P.brief ? `<p><b>Goal:</b> ${esc(P.brief)}</p>` : ''}
      <h2>Phases</h2><table><tr><th>Phase</th><th>Tasks done</th><th>Milestone date</th></tr>${phaseRows}</table>
      <h2>Risks</h2><ul>${rs.length ? rs.map(r => `<li>${esc(r.text)}</li>`).join('') : '<li>None detected.</li>'}</ul>
      <h2>Next two weeks</h2><table><tr><th>Task</th><th>Owner</th><th>Dates</th></tr>${next.map(t => `<tr><td>${esc(t.title)}</td><td>${esc((member(t.ownerId) || {}).name || '-')}</td><td>${fmt(R.tasks[t.id].start)} - ${fmt(R.tasks[t.id].end)}</td></tr>`).join('') || '<tr><td colspan="3">Nothing scheduled.</td></tr>'}</table>`;
  }
  $('btn-print').onclick = () => FP.print();
  $('btn-copy-report').onclick = async () => { try { await navigator.clipboard.writeText(reportText()); toast('Report copied'); } catch { toast('Copy was blocked here. Select the text and copy it yourself.'); } };

  /* ---------- tabs ---------- */
  $('tabs').onclick = e => {
    const b = e.target.closest('button'); if (!b) return;
    tab = b.dataset.tab;
    document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
    document.querySelectorAll('section[data-view]').forEach(s => s.classList.toggle('hidden', s.dataset.view !== tab));
    render();
  };

  /* ---------- new project ---------- */
  $('btn-new').onclick = () => {
    $('n-start').value = today; $('n-deadline').value = SCH.addDays(today, 112);
    if (!$('n-team').value) $('n-team').value = 'Asha, Design, 5\nRavi, Engineering, 5\nMeera, Engineering, 3\nJon, Marketing, 4\nPriya, PM, 5\nKabir, QA, 5';
    $('n-ai').checked = AI.enabled; $('n-status').textContent = '';
    $('dlg-new').showModal();
  };
  $('n-cancel').onclick = () => $('dlg-new').close();
  $('n-go').onclick = async () => {
    const name = $('n-name').value.trim() || 'Untitled project', brief = $('n-brief').value.trim();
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
  const ics = which => { const x = PlanExport.toICS(exportModel(), { which }); download(fileBase() + (which === 'all' ? '.tasks' : '.milestones') + '.ics', x.text, 'text/calendar'); toast(`${x.events} calendar events exported. Open the file to add them to your calendar.`); closeMenu(); };
  $('btn-ics').onclick = () => ics('milestones');
  $('btn-ics-all').onclick = () => ics('all');
  $('btn-md').onclick = () => { download(fileBase() + '.md', PlanExport.toMarkdown(exportModel()), 'text/markdown'); closeMenu(); };
  $('btn-md-copy').onclick = async () => { try { await navigator.clipboard.writeText(PlanExport.toMarkdown(exportModel())); toast('Markdown copied. Paste it into a doc, issue or wiki.'); } catch { toast('Copy blocked by the browser. Use the .md download.'); } closeMenu(); };
  document.addEventListener('click', e => { if (!e.target.closest('#export-menu')) closeMenu(); });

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
    // length in working days between two dates, inclusive (the scheduler counts Mon-Fri)
    const workdays = (a, b) => { let n = 0; for (let d = a; d <= b; d = SCH.addDays(d, 1)) { const w = new Date(d + 'T00:00:00Z').getUTCDay(); if (w && w !== 6) n++; } return Math.max(1, n); };
    src.phases.forEach(ph => {
      const p = { id: GEN.uid('ph'), name: ph.name }; phases.push(p);
      ph.items.forEach(x => tasks.push({ id: GEN.uid('t'), title: (x.est ? '~ ' : '') + x.title, phaseId: p.id, team: 'Me', ownerId: members[0].id,
        startAfter: x.start, duration: workdays(x.start, x.end), deps: [], status: x.status }));
    });
    const last = all.reduce((m, x) => (x.end > m ? x.end : m), all[0].end);
    return { id: GEN.uid('proj'), name: src.name, brief: src.brief, type: 'general', size: 'L', start, deadline: last, holidays: [], members, phases, tasks, created: Date.now(), mine: true };
  }
  // first run: "My projects" opens by itself (personal use); the team samples are one click away ("Load sample").
  // Separate flag, so a browser that already has the old samples still gets My projects once.
  const SEEDED = KEY + '.sampleSeeded', MINE = KEY + '.mineSeeded';
  const firstRun = !localStorage.getItem(SEEDED), mineFirst = !localStorage.getItem(MINE);
  localStorage.setItem(SEEDED, '1'); localStorage.setItem(MINE, '1');
  if (mineFirst && !DB.projects.some(p => p.mine)) { const p = myProjects(); if (p) { DB.projects.unshift(p); DB.current = p.id; commit(); } }
  else if (firstRun && !DB.projects.length) { DB.projects.push(sampleEvent()); const p = sampleProject(); DB.projects.push(p); DB.current = p.id; commit(); }
  if (new URLSearchParams(location.search).has('demo') && !DB.projects.some(p => p.sample)) openSample();
  $('btn-export').onclick = () => download(P.name.replace(/[^\w\- ]+/g, '') + '.plan.json', JSON.stringify(P, null, 2), 'application/json');
  $('btn-csv').onclick = () => {
    const no = taskNo();
    const q = v => '"' + String(v == null ? '' : v).replace(/"/g, '""') + '"';
    const rows = [['#', 'Phase', 'Task', 'Owner', 'Team', 'Days', 'Depends on', 'Status', 'Start', 'End', 'Slack', 'Critical']].concat(orderedTasks().map(t => {
      const s = R.tasks[t.id], m = member(t.ownerId) || {};
      return [no.get(t.id), (phase(t.phaseId) || {}).name, t.title, m.name, m.team, t.duration, (t.deps || []).map(d => no.get(d)).join(' '), t.status, s.start, s.end, s.slack, s.critical ? 'yes' : 'no'];
    }));
    download(P.name.replace(/[^\w\- ]+/g, '') + '.csv', rows.map(r => r.map(q).join(',')).join('\r\n'), 'text/csv');
  };
  $('file-import').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    try {
      const p = JSON.parse(await f.text());
      if (!Array.isArray(p.tasks) || !Array.isArray(p.phases)) throw new Error('not a plan file');
      p.id = GEN.uid('proj'); p.members = p.members || []; DB.projects.push(p); DB.current = p.id; commit(); toast('Imported ' + p.name);
    } catch (err) { toast('Import failed: ' + err.message); }
    e.target.value = '';
  };

  render();
})();
