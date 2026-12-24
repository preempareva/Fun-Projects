// Chat Verdict: WhatsApp (Android, iOS, zip) and iMessage parsing in several date formats, plus the metrics.
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const P = require('../../07-chat-verdict/parse.js');
const M = require('../../07-chat-verdict/metrics.js');

const at = (y, mo, d, h, mi, s = 0) => new Date(y, mo - 1, d, h, mi, s).getTime();

test('extras: daily counts, longest run, who starts, reply spread, top emoji and words', () => {
  const m = (t, who, text) => ({ t, who, text, media: false });
  const msgs = [
    m(at(2026, 3, 1, 9, 0), 'Me', 'coffee coffee tomorrow? 😂'),
    m(at(2026, 3, 1, 9, 0, 30), 'Bo', 'yes coffee 😂😂'),
    m(at(2026, 3, 2, 10, 0), 'Bo', 'pizza tonight'),
    m(at(2026, 3, 2, 13, 0), 'Me', 'sure pizza'),
    m(at(2026, 3, 3, 10, 0), 'Me', 'the and you'),
    m(at(2026, 3, 9, 10, 0), 'Bo', 'back'),
  ];
  const X = M.extras(msgs, 'Me', M.compute(msgs, 'Me'));
  assert.equal(X.daily['2026-03-01'], 2);
  assert.equal(X.bestRun, 3);
  assert.deepEqual(X.busiest, { day: '2026-03-01', n: 2 });
  assert.deepEqual(X.starts['2026-03'], { me: 2, them: 2 });
  assert.equal(X.replySpread.them[0].n, 1); // 30 s reply
  assert.equal(X.replySpread.me[4].n, 1);   // 3 h reply falls in 2-6 h
  assert.deepEqual(X.emoji.them[0], ['😂', 2]);
  assert.deepEqual(X.words.me[0], ['coffee', 2]);
  assert.ok(!X.words.me.some(([w]) => w === 'the' || w === 'and'));
  assert.equal(X.week[6][9], 2); // 1 Mar 2026 is a Sunday
});

test('WhatsApp Android, 24-hour, day first, with a system line and a multi-line message', () => {
  const txt = [
    '31/12/2023, 21:41 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them.',
    '31/12/2023, 21:41 - Asha: happy new year in advance',
    'second line of the same message',
    '01/01/2024, 00:05 - Ravi: <Media omitted>',
    '01/01/2024, 00:06 - Ravi: This message was deleted',
  ].join('\n');
  const m = P.parseWhatsApp(txt);
  assert.equal(m.length, 3);
  assert.equal(m[0].t, at(2023, 12, 31, 21, 41));
  assert.equal(m[0].who, 'Asha');
  assert.equal(m[0].text, 'happy new year in advance\nsecond line of the same message');
  assert.equal(m[1].media, true);
  assert.equal(m[2].deleted, true);
});

test('WhatsApp Android, 12-hour, month first, 2-digit year, narrow no-break space before PM', () => {
  const m = P.parseWhatsApp('12/31/23, 9:41 PM - Ravi: hey\n1/1/24, 12:05 AM - Asha: hi');
  assert.equal(m[0].t, at(2023, 12, 31, 21, 41));
  assert.equal(m[1].t, at(2024, 1, 1, 0, 5)); // 12 AM is midnight
});

test('WhatsApp iOS: brackets, seconds, LRM marks, image placeholder', () => {
  const m = P.parseWhatsApp('[31/12/23, 9:41:05 PM] Asha: hello\n‎[31/12/23, 9:42:10 PM] Ravi: ‎image omitted');
  assert.equal(m.length, 2);
  assert.equal(m[0].t, at(2023, 12, 31, 21, 41, 5));
  assert.equal(m[1].who, 'Ravi');
  assert.equal(m[1].media, true);
});

test('WhatsApp with dotted dates (European) and year-first dates', () => {
  assert.equal(P.parseWhatsApp('31.12.23, 21:41 - Max: hallo')[0].t, at(2023, 12, 31, 21, 41));
  assert.equal(P.parseWhatsApp('2023/12/31, 21:41 - Max: hallo')[0].t, at(2023, 12, 31, 21, 41));
});

test('ambiguous dates (all days 12 or less) fall back to day first', () => {
  const m = P.parseWhatsApp('05/06/2023, 10:00 - A: x\n06/06/2023, 10:00 - B: y');
  assert.equal(new Date(m[0].t).getMonth(), 5); // June
});

test('iMessage export (imessage-exporter txt)', () => {
  const txt = 'Jan 05, 2024  9:15:02 AM\nAsha\nAre you coming tonight?\n\nJan 05, 2024  9:16:40 PM\nMe\nYes!\nsee you at 8\n';
  const r = P.parse(txt);
  assert.equal(r.format, 'iMessage');
  assert.equal(r.msgs.length, 2);
  assert.equal(r.msgs[0].t, at(2024, 1, 5, 9, 15, 2));
  assert.equal(r.msgs[1].who, 'Me');
  assert.equal(r.msgs[1].text, 'Yes!\nsee you at 8');
  assert.equal(r.msgs[1].t, at(2024, 1, 5, 21, 16, 40));
});

/** Builds a minimal zip with one file, stored (method 0) or deflated (method 8). */
function zip(name, text, method) {
  const data = Buffer.from(text, 'utf8'), body = method === 8 ? zlib.deflateRawSync(data) : data, nameB = Buffer.from(name);
  const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(method, 8);
  local.writeUInt32LE(body.length, 18); local.writeUInt32LE(data.length, 22); local.writeUInt16LE(nameB.length, 26);
  const central = Buffer.alloc(46); central.writeUInt32LE(0x02014b50, 0); central.writeUInt16LE(method, 10);
  central.writeUInt32LE(body.length, 20); central.writeUInt32LE(data.length, 24); central.writeUInt16LE(nameB.length, 28); central.writeUInt32LE(0, 42);
  const cdOff = local.length + nameB.length + body.length, cdLen = central.length + nameB.length;
  const end = Buffer.alloc(22); end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(1, 8); end.writeUInt16LE(1, 10); end.writeUInt32LE(cdLen, 12); end.writeUInt32LE(cdOff, 16);
  const all = Buffer.concat([local, nameB, body, central, nameB, end]);
  return all.buffer.slice(all.byteOffset, all.byteOffset + all.length);
}

test('zip exports: deflated and stored', async () => {
  const chat = '31/12/2023, 21:41 - Asha: from a zip \u{1F389}';
  for (const method of [8, 0]) {
    const txt = await P.readZipText(zip('WhatsApp Chat with Asha.txt', chat, method));
    assert.equal(txt, chat);
    assert.equal(P.parseWhatsApp(txt)[0].text, 'from a zip \u{1F389}');
  }
  await assert.rejects(P.readZipText(new ArrayBuffer(40)), /Not a zip/);
});

test('edited marks are stripped, calls and foreign-language media are flagged, quoted system lines are skipped', () => {
  const m = P.parseWhatsApp([
    '01/02/2024, 10:00 - Asha: see you at 8 <This message was edited>',
    '01/02/2024, 10:01 - Ravi: Missed voice call',
    '01/02/2024, 10:02 - Ravi: <Médias omis>',
    '01/02/2024, 10:03 - Asha: null',
    '01/02/2024, 10:04 - Ravi changed the subject from "trip" to "plans: Goa"',
    '01/02/2024, 10:05 - Ravi: voice call me later?',
  ].join('\n'));
  assert.equal(m.length, 5);
  assert.equal(m[0].text, 'see you at 8');
  assert.equal(m[0].edited, true);
  assert.equal(m[1].call, true);
  assert.equal(m[2].media, true);
  assert.equal(m[3].media, true);           // view-once photo
  assert.equal(m[4].call, false);           // a real message that starts with "voice call"
  const R = M.compute(m, 'Asha');
  assert.equal(R.r.them.calls, 1);
  const X = M.extras(m, 'Asha', R);
  assert.ok(!X.words.them.some(([w]) => w === 'missed'), 'call lines do not count as words');
  assert.ok(!X.words.me.some(([w]) => w === 'edited'), 'edit marks do not count as words');
});

test('lastDays keeps the end of the chat; perPerson splits a group; countPhrase matches whole words', () => {
  const m = (t, who, text) => ({ t, who, text, media: false });
  const msgs = [
    m(at(2026, 1, 1, 9, 0), 'Me', 'love you all'), m(at(2026, 1, 1, 9, 1), 'Bo', 'glove found'), m(at(2026, 1, 1, 9, 3), 'Cy', 'LOVE this, love it'),
    m(at(2026, 3, 1, 9, 0), 'Bo', 'morning'), m(at(2026, 3, 1, 9, 10), 'Me', 'good morning, love'),
  ];
  assert.equal(M.lastDays(msgs, 10).length, 2);
  assert.equal(M.lastDays(msgs, 0).length, 5);
  const rows = M.perPerson(msgs);
  assert.deepEqual(rows.map(r => r.name), ['Bo', 'Me', 'Cy']);
  const bo = rows.find(r => r.name === 'Bo');
  assert.equal(bo.starts, 1);                     // 1 Mar after a long gap
  assert.equal(bo.medianReply, 60e3);             // replied to Me after 1 min
  assert.equal(Math.round(rows.reduce((a, r) => a + r.share, 0) * 100), 100);
  const c = M.countPhrase(msgs, 'Me', 'love');
  assert.equal(c.me, 2); assert.equal(c.them, 2);  // "glove" does not count
  assert.deepEqual(c.people, { Me: 2, Cy: 2 });
  assert.equal(c.first, at(2026, 1, 1, 9, 0)); assert.equal(c.last, at(2026, 3, 1, 9, 10));
  assert.equal(M.countPhrase(msgs, 'Me', 'good morning').me, 1);
  assert.equal(M.countPhrase(msgs, 'Me', '').me, 0);
  assert.equal(M.countPhrase(msgs, 'Me', 'love (').me, 0); // regex characters are safe
});

/* ---------- metrics ---------- */
const H = 3600e3, MIN = 60e3, T0 = at(2024, 3, 4, 10, 0);
const msg = (dt, who, text = 'ok') => ({ t: T0 + dt, who, text, media: false, deleted: false });

test('sessions, initiations and replies are counted from the timeline', () => {
  const R = M.compute([
    msg(0, 'Me', 'hey'), msg(10 * MIN, 'Asha', 'hi!'),        // session 1, I start, she replies in 10 min
    msg(8 * H, 'Asha', 'you up?'), msg(8 * H + 2 * MIN, 'Me'), // 8 h gap: session 2, she starts
  ], 'Me');
  assert.equal(R.sessions, 2);
  assert.equal(R.r.me.starts, 1);
  assert.equal(R.r.them.starts, 1);
  assert.equal(R.shareStarts, 0.5);
  assert.equal(R.scores.find(s => s.key === 'initiative').score, 100);
  assert.equal(R.r.them.medianReply, 10 * MIN);
  assert.equal(R.r.me.medianReply, 2 * MIN);
});

test('double texts: same sender again after 20+ minutes inside a session', () => {
  const R = M.compute([msg(0, 'Me'), msg(25 * MIN, 'Me'), msg(30 * MIN, 'Asha')], 'Me');
  assert.equal(R.r.me.doubles, 1);
});

test('one-sided chat scores zero balance; every score stays within 0..100', () => {
  const R = M.compute([msg(0, 'Me', 'one'), msg(MIN, 'Me', 'two'), msg(2 * MIN, 'Me', 'three')], 'Me');
  assert.equal(R.shareMsgs, 1);
  assert.equal(R.scores.find(s => s.key === 'balance').score, 0);
  R.scores.forEach(s => assert.ok(s.score >= 0 && s.score <= 100, s.key));
  assert.equal(R.overall, Math.round(R.scores.reduce((a, s) => a + s.score, 0) / 5));
});

test('findings quote the measured numbers', () => {
  const R = M.compute([msg(0, 'Me'), msg(MIN, 'Asha'), msg(7 * H, 'Me'), msg(7 * H + MIN, 'Asha')], 'Me');
  const { findings } = M.findings(R);
  assert.ok(findings.some(f => f.includes('You start 100%') && f.includes('2 conversations')), findings.join('\n'));
  assert.deepEqual(M.people([msg(0, 'Me'), msg(1, 'Asha'), msg(2, 'Me')]).map(p => p.name), ['Me', 'Asha']);
});
