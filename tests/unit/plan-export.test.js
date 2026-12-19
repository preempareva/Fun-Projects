// Project Planner exports: iCalendar and Markdown.
const test = require('node:test');
const assert = require('node:assert/strict');
const X = require('../../09-project-planner/export.js');

const model = {
  name: 'Launch, phase 1', brief: 'Ship it', statusText: 'On track', progress: 0.42, start: '2027-01-04', end: '2027-02-26', deadline: '2027-03-05',
  phases: [
    { name: 'Build', tasks: [
      { id: 't1', title: 'API; auth', owner: 'Ravi', start: '2027-01-04', end: '2027-01-08', status: 'done', critical: true, milestone: false },
      { id: 't2', title: 'UI', owner: 'Asha', start: '2027-01-11', end: '2027-01-29', status: 'doing', critical: false, milestone: false },
      { id: 'm1', title: 'Beta ready', owner: '', start: '2027-01-29', end: '2027-01-29', status: 'todo', critical: true, milestone: true },
    ] },
  ],
  risks: ['Only 2 working days of buffer.'],
};

test('ics: valid calendar, all-day events with an exclusive end, escaped text', () => {
  const { text, events } = X.toICS(model, { stamp: new Date(Date.UTC(2027, 0, 1)) });
  assert.equal(events, 2); // one milestone + the deadline
  assert.ok(text.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(text.endsWith('END:VCALENDAR\r\n'));
  assert.ok(!/[^\r]\n/.test(text), 'CRLF line endings only');
  assert.match(text, /DTSTART;VALUE=DATE:20270129\r\nDTEND;VALUE=DATE:20270130/);
  assert.match(text, /DTSTAMP:20270101T000000Z/);
  assert.match(text, /X-WR-CALNAME:Launch\\, phase 1/);
  const all = X.toICS(model, { which: 'all', stamp: new Date(0) });
  assert.equal(all.events, 4);
  assert.match(all.text, /SUMMARY:API\\; auth \(Ravi\)/);
  assert.match(all.text, /DTSTART;VALUE=DATE:20270104\r\nDTEND;VALUE=DATE:20270109/);
});

test('ics folds long lines at 75 characters', () => {
  const long = Object.assign({}, model, { name: 'x'.repeat(200) });
  const lines = X.toICS(long, { stamp: new Date(0) }).text.split('\r\n');
  assert.ok(lines.every(l => l.length <= 75));
  assert.ok(lines.some(l => l.startsWith(' ')));
});

test('nextDay rolls over months and years', () => {
  assert.equal(X.nextDay('2027-01-31'), '2027-02-01');
  assert.equal(X.nextDay('2026-12-31'), '2027-01-01');
});

test('markdown: checklist, milestones table, risks, escaping', () => {
  const md = X.toMarkdown(model);
  assert.match(md, /^# Launch, phase 1\n/);
  assert.match(md, /42% complete/);
  assert.match(md, /\| 2027-01-29 \| Beta ready \| open \|/);
  assert.match(md, /- \[x\] API; auth \(Ravi\), 2027-01-04 to 2027-01-08 \*\*critical\*\*/);
  assert.match(md, /- \[ \] UI \(Asha\), 2027-01-11 to 2027-01-29 _in progress_/);
  assert.ok(!/\[ \] Beta ready/.test(md), 'milestones are not checklist items');
  assert.match(md, /## Risks\n\n- Only 2 working days of buffer\./);
  assert.match(X.toMarkdown(Object.assign({}, model, { name: 'a*b' })), /^# a\\\*b/);
});
