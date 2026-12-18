/*
 * Plan generator: brief -> phases, tasks, dependencies, milestones, owners.
 * Offline templates by project type; AI can draft a custom plan instead.
 * Template task: [title, days, team, after]  after = indexes within the phase (default: previous task)
 * "G" in after = phase gate only (runs in parallel with the phase's other gated tasks).
 */
(function (root) {
  const T = {
    software: [
      ['Discovery', [['Kickoff and success metrics', 1, 'PM'], ['User interviews and research', 4, 'Design', 'G'], ['Requirements and user stories', 4, 'PM', [0]], ['Technical spike and architecture', 3, 'Engineering', [0]]]],
      ['Design', [['Wireframes and flows', 4, 'Design', 'G'], ['Visual design and components', 5, 'Design', [0]], ['Design review and sign-off', 1, 'PM', [1]]]],
      ['Build', [['Data model and API', 8, 'Engineering', 'G'], ['Frontend screens', 10, 'Engineering', 'G'], ['Integrations and analytics events', 5, 'Engineering', [0]], ['Docs and help content', 3, 'PM', 'G']]],
      ['Test', [['QA test plan', 2, 'QA', 'G'], ['Test execution and bug fixes', 6, 'Engineering', [0]], ['User acceptance testing', 3, 'PM', [1]]]],
      ['Launch', [['Launch checklist and comms', 2, 'Marketing', 'G'], ['Release to production', 1, 'Engineering', [0]], ['Post-launch metrics review', 2, 'PM', [1]]]],
    ],
    marketing: [
      ['Strategy', [['Goals, audience and KPIs', 2, 'Marketing'], ['Competitor and channel research', 3, 'Marketing', [0]], ['Budget and media plan', 2, 'Marketing', [1]]]],
      ['Creative', [['Creative brief', 1, 'Marketing', 'G'], ['Copywriting', 4, 'Marketing', [0]], ['Design assets', 6, 'Design', [0]], ['Video or reel production', 7, 'Design', [0]], ['Creative review', 1, 'Marketing', [1, 2, 3]]]],
      ['Setup', [['Landing page', 5, 'Engineering', 'G'], ['Tracking pixels and UTMs', 2, 'Engineering', [0]], ['Campaign setup in ad platforms', 2, 'Marketing', 'G']]],
      ['Launch and optimise', [['Soft launch and QA', 2, 'Marketing', 'G'], ['Full launch', 1, 'Marketing', [0]], ['Weekly optimisation', 10, 'Marketing', [1]], ['Results report', 2, 'Marketing', [2]]]],
    ],
    event: [
      ['Plan', [['Event goals and budget', 2, 'Ops'], ['Shortlist and book venue', 5, 'Ops', [0]], ['Speakers and agenda', 6, 'Content', [0]]]],
      ['Promote', [['Event page and registration', 4, 'Engineering', 'G'], ['Invitations and promotion', 10, 'Marketing', [0]], ['Sponsor outreach', 8, 'Marketing', 'G']]],
      ['Produce', [['Catering, AV and logistics', 4, 'Ops', 'G'], ['Swag and printing', 3, 'Design', 'G'], ['Run of show and rehearsal', 2, 'Content', [0]]]],
      ['Deliver', [['Event day', 1, 'Ops', 'G'], ['Follow-up emails and recordings', 3, 'Marketing', [0]], ['Retro and budget close', 2, 'Ops', [0]]]],
    ],
    generic: [
      ['Initiate', [['Kickoff and scope', 1, 'PM'], ['Stakeholder map and RACI', 2, 'PM', [0]]]],
      ['Plan', [['Detailed requirements', 4, 'PM', 'G'], ['Resource and budget plan', 2, 'PM', [0]], ['Risk register', 1, 'PM', [0]]]],
      ['Execute', [['Workstream A', 10, 'Team', 'G'], ['Workstream B', 8, 'Team', 'G'], ['Weekly status reviews', 10, 'PM', 'G']]],
      ['Close', [['Acceptance and handover', 3, 'PM', 'G'], ['Lessons learned', 1, 'PM', [0]]]],
    ],
  };
  const SIZE = { S: 0.6, M: 1, L: 1.6, XL: 2.4 };
  let seq = 0;
  const uid = p => p + Date.now().toString(36) + (seq++).toString(36);

  function guessType(brief) {
    const b = (brief || '').toLowerCase();
    if (/\b(app|website|platform|api|feature|software|dashboard|portal|integration|mvp)\b/.test(b)) return 'software';
    if (/\b(campaign|launch ad|ads|marketing|brand|social|seo|newsletter)\b/.test(b)) return 'marketing';
    if (/\b(event|conference|meetup|wedding|offsite|summit|workshop|party)\b/.test(b)) return 'event';
    return 'generic';
  }

  /** Assign each task to the least-loaded person whose team matches. */
  function assign(tasks, members) {
    const load = new Map(members.map(m => [m.id, 0]));
    tasks.forEach(t => {
      if (t.ownerId || !t.duration) return;
      const team = (t.team || '').toLowerCase();
      let pool = members.filter(m => team && ((m.team || '').toLowerCase().includes(team) || team.includes((m.team || '').toLowerCase())));
      if (!pool.length) pool = members;
      if (!pool.length) return;
      pool.sort((a, b) => load.get(a.id) / (+a.daysPerWeek || 5) - load.get(b.id) / (+b.daysPerWeek || 5));
      t.ownerId = pool[0].id; load.set(pool[0].id, load.get(pool[0].id) + t.duration);
    });
  }

  function fromTemplate(type, size) {
    const k = SIZE[size] || 1;
    const phases = [], tasks = [];
    let prevGate = []; // ids that the next phase waits on
    (T[type] || T.generic).forEach(([pname, list]) => {
      const ph = { id: uid('ph'), name: pname }; phases.push(ph);
      const ids = list.map(() => uid('t'));
      list.forEach(([title, days, team, after], i) => {
        let deps;
        if (after === 'G' || (i === 0 && after == null)) deps = prevGate.slice();
        else if (Array.isArray(after)) deps = after.map(a => ids[a]);
        else deps = [ids[i - 1]];
        tasks.push({ id: ids[i], title, phaseId: ph.id, team, duration: Math.max(1, Math.round(days * k)), deps, status: 'todo' });
      });
      // milestone waits for every task in the phase that nothing else in the phase depends on
      const inPhase = tasks.filter(t => t.phaseId === ph.id);
      const ends = inPhase.filter(t => !inPhase.some(o => (o.deps || []).includes(t.id))).map(t => t.id);
      const ms = { id: uid('m'), title: pname + ' complete', phaseId: ph.id, duration: 0, deps: ends, status: 'todo', milestone: true };
      tasks.push(ms); prevGate = [ms.id];
    });
    return { phases, tasks };
  }

  /** Convert an AI plan {phases:[{name,tasks:[{title,days,team,after:[titles]}]}]} */
  function fromAI(data, size) {
    const phases = [], tasks = [], byTitle = new Map();
    let prevGate = [];
    (data.phases || []).forEach(p => {
      const ph = { id: uid('ph'), name: String(p.name || 'Phase') }; phases.push(ph);
      const local = [];
      (p.tasks || []).forEach((t, i) => {
        const task = { id: uid('t'), title: String(t.title || 'Task'), phaseId: ph.id, team: String(t.team || ''), duration: Math.max(1, Math.round(+t.days || 2)), deps: [], status: 'todo', _after: t.after || [] , _first: i === 0 };
        local.push(task); byTitle.set(task.title.toLowerCase(), task.id);
      });
      local.forEach((t, i) => {
        const named = (t._after || []).map(a => byTitle.get(String(a).toLowerCase())).filter(Boolean);
        t.deps = named.length ? named : (i === 0 ? prevGate.slice() : prevGate.slice());
        delete t._after; delete t._first;
      });
      tasks.push(...local);
      const ends = local.filter(t => !local.some(o => o.deps.includes(t.id))).map(t => t.id);
      const ms = { id: uid('m'), title: ph.name + ' complete', phaseId: ph.id, duration: 0, deps: ends, status: 'todo', milestone: true };
      tasks.push(ms); prevGate = [ms.id];
    });
    if (size && SIZE[size] && SIZE[size] !== 1) tasks.forEach(t => { if (t.duration) t.duration = Math.max(1, Math.round(t.duration * SIZE[size])); });
    return { phases, tasks };
  }

  function parseMembers(text) {
    return (text || '').split(/\n/).map(l => l.trim()).filter(Boolean).map(l => {
      const [name, team, dpw] = l.split(',').map(s => (s || '').trim());
      return { id: uid('p'), name: name || 'Person', team: team || 'Team', daysPerWeek: Math.max(0.5, Math.min(5, +dpw || 5)), leave: [] };
    });
  }

  const api = { TEMPLATES: T, SIZE, guessType, fromTemplate, fromAI, assign, parseMembers, uid };
  root.PlanGen = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
