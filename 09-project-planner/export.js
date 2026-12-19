/*
 * Project Planner exports that other tools can open: an iCalendar (.ics) file and a Markdown summary.
 * Both take a plain model built by the app, so they run in Node for unit tests.
 * UMD: window.PlanExport in the browser, module.exports in Node.
 *
 * model = { name, brief, statusText, progress (0..1), start, end, deadline,
 *           phases: [{ name, tasks: [{ id, title, owner, start, end, status, critical, milestone }] }],
 *           risks: [text] }      dates are 'YYYY-MM-DD'
 */
(function () {
  const ymd = d => d.replace(/-/g, '');
  const nextDay = d => { const [y, m, dd] = d.split('-').map(Number); const x = new Date(Date.UTC(y, m - 1, dd + 1)); return x.toISOString().slice(0, 10); };
  const icsText = s => String(s == null ? '' : s).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  /** fold lines longer than 75 characters, as RFC 5545 asks */
  const fold = line => { if (line.length <= 75) return line; const out = [line.slice(0, 75)]; for (let i = 75; i < line.length; i += 74) out.push(' ' + line.slice(i, i + 74)); return out.join('\r\n'); };

  /** opts.which: 'milestones' (default) or 'all'; opts.stamp: Date for DTSTAMP (tests pass a fixed one) */
  function toICS(model, opts = {}) {
    const which = opts.which || 'milestones', stamp = (opts.stamp || new Date()).toISOString().replace(/[-:]/g, '').replace(/\.\d+/, '');
    const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Fun Projects//Project Planner//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'X-WR-CALNAME:' + icsText(model.name)];
    let n = 0;
    model.phases.forEach(ph => ph.tasks.forEach(t => {
      if (which === 'milestones' && !t.milestone) return;
      if (!t.start || !t.end) return;
      n++;
      L.push('BEGIN:VEVENT', 'UID:' + icsText(t.id) + '@project-planner', 'DTSTAMP:' + stamp,
        'DTSTART;VALUE=DATE:' + ymd(t.milestone ? t.end : t.start), 'DTEND;VALUE=DATE:' + ymd(nextDay(t.end)),
        'SUMMARY:' + icsText((t.milestone ? '◆ ' : '') + t.title + (t.owner && !t.milestone ? ' (' + t.owner + ')' : '')),
        'DESCRIPTION:' + icsText(`${model.name}. Phase: ${ph.name}.${t.critical ? ' On the critical path.' : ''} Status: ${t.status}.`),
        'CATEGORIES:' + icsText(ph.name), 'TRANSP:' + (t.milestone ? 'TRANSPARENT' : 'OPAQUE'), 'END:VEVENT');
    }));
    if (model.deadline) L.push('BEGIN:VEVENT', 'UID:deadline-' + icsText(model.name.replace(/\s+/g, '-')) + '@project-planner', 'DTSTAMP:' + stamp,
      'DTSTART;VALUE=DATE:' + ymd(model.deadline), 'DTEND;VALUE=DATE:' + ymd(nextDay(model.deadline)), 'SUMMARY:' + icsText('Deadline: ' + model.name), 'END:VEVENT');
    L.push('END:VCALENDAR');
    return { text: L.map(fold).join('\r\n') + '\r\n', events: n + (model.deadline ? 1 : 0) };
  }

  const mdEsc = s => String(s == null ? '' : s).replace(/([\\`*_[\]|#<>])/g, '\\$1');
  function toMarkdown(model) {
    const out = [`# ${mdEsc(model.name)}`, ''];
    if (model.brief) out.push(`> ${mdEsc(model.brief)}`, '');
    out.push(`**Status:** ${mdEsc(model.statusText)} · **${Math.round(model.progress * 100)}% complete**  `,
      `**Dates:** ${model.start} to ${model.end}${model.deadline ? ` · deadline ${model.deadline}` : ''}`, '');
    const ms = [];
    model.phases.forEach(ph => ph.tasks.forEach(t => { if (t.milestone) ms.push(t); }));
    if (ms.length) { out.push('## Milestones', '', '| Date | Milestone | Status |', '|---|---|---|'); ms.forEach(t => out.push(`| ${t.end} | ${mdEsc(t.title)} | ${t.status === 'done' ? 'done' : 'open'} |`)); out.push(''); }
    out.push('## Plan', '');
    model.phases.forEach(ph => {
      out.push(`### ${mdEsc(ph.name)}`, '');
      ph.tasks.filter(t => !t.milestone).forEach(t => out.push(`- [${t.status === 'done' ? 'x' : ' '}] ${mdEsc(t.title)}${t.owner ? ` (${mdEsc(t.owner)})` : ''}, ${t.start} to ${t.end}${t.critical ? ' **critical**' : ''}${t.status === 'doing' ? ' _in progress_' : ''}`));
      out.push('');
    });
    out.push('## Risks', '');
    (model.risks.length ? model.risks : ['None detected.']).forEach(r => out.push('- ' + mdEsc(r)));
    return out.join('\n') + '\n';
  }

  const api = { toICS, toMarkdown, nextDay };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.PlanExport = api;
})();
