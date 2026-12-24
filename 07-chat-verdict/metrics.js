/*
 * Measures a chat between "me" and everyone else ("them").
 * Every score is built from counted behaviour, so every finding can cite a number.
 */
(function () {
  const SESSION_GAP = 6 * 3600e3;      // a new conversation starts after 6h of silence
  const DOUBLE_GAP = 20 * 60e3;        // same person again after 20 min with no reply = double text
  const WARM = /\b(love|luv|miss(ed|ing)? you|miss u|proud|cute|beautiful|handsome|thank(s| you)|thx|ty|sweet|babe|baby|darling|dear|jaan|pyaar|yaad|hug|kiss|xoxo|haha|hehe|lol|lmao)\b|❤|\ud83d[\ude0d\ude18\ude0a\udc95\udc96\udc97]|🥰/i;
  const SORRY = /\b(sorry|sry|my bad|apologi[sz]e|maaf)\b/i;
  const EMOJI = /\p{Extended_Pictographic}/gu;

  const median = a => { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
  const clamp = (x, a = 0, b = 100) => Math.max(a, Math.min(b, x));
  const balance = share => clamp(100 - Math.abs(share - 0.5) * 200);

  function people(msgs) {
    const c = {}; msgs.forEach(m => { c[m.who] = (c[m.who] || 0) + 1; });
    return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([name, n]) => ({ name, n }));
  }

  function compute(msgs, me) {
    const side = m => (m.who === me ? 'me' : 'them');
    const S = () => ({ msgs: 0, words: 0, media: 0, calls: 0, questions: 0, warm: 0, sorry: 0, emoji: 0, late: 0, starts: 0, ends: 0, doubles: 0, replies: [] });
    const r = { me: S(), them: S() };
    const hours = { me: new Array(24).fill(0), them: new Array(24).fill(0) };
    const months = {};
    const days = new Set();
    let sessions = 0, prev = null, longestSilence = 0;

    msgs.forEach((m, i) => {
      const s = side(m), x = r[s];
      const d = new Date(m.t);
      x.msgs++;
      if (m.media) x.media++; else if (m.call) x.calls++; else x.words += m.text.split(/\s+/).filter(Boolean).length;
      if (m.text.includes('?')) x.questions++;
      if (WARM.test(m.text)) x.warm++;
      if (SORRY.test(m.text)) x.sorry++;
      x.emoji += (m.text.match(EMOJI) || []).length;
      const h = d.getHours(); hours[s][h]++; if (h < 5) x.late++;
      const mk = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
      months[mk] = months[mk] || { me: 0, them: 0, rme: [], rthem: [] }; months[mk][s]++;
      days.add(d.toDateString());

      const gap = prev ? m.t - prev.t : Infinity;
      if (gap >= SESSION_GAP) {
        sessions++; x.starts++;
        if (prev) r[side(prev)].ends++;
        if (prev) longestSilence = Math.max(longestSilence, gap);
      } else if (side(prev) !== s) {
        x.replies.push(gap); months[mk]['r' + s].push(gap);
      } else if (gap >= DOUBLE_GAP) {
        x.doubles++;
      }
      prev = m;
      if (i === msgs.length - 1) r[s].ends++;
    });

    const total = r.me.msgs + r.them.msgs;
    const span = msgs.length ? msgs[msgs.length - 1].t - msgs[0].t : 0;
    const spanDays = Math.max(1, Math.round(span / 864e5));
    ['me', 'them'].forEach(k => { r[k].medianReply = median(r[k].replies); });

    /* ---------- five scores ---------- */
    const shareMsgs = total ? r.me.msgs / total : 0.5;
    const shareWords = (r.me.words + r.them.words) ? r.me.words / (r.me.words + r.them.words) : 0.5;
    const shareStarts = (r.me.starts + r.them.starts) ? r.me.starts / (r.me.starts + r.them.starts) : 0.5;
    const speed = ms => ms == null ? 50 : clamp(100 - (Math.log10(Math.max(1, ms / 60e3)) / Math.log10(360)) * 100);
    const mr = r.me.medianReply, tr = r.them.medianReply;
    const symmetry = (mr && tr) ? clamp(100 * Math.min(mr, tr) / Math.max(mr, tr) ** 1) : 50;
    const warmthRate = side => r[side].msgs ? (r[side].warm + r[side].questions * 0.5 + Math.min(r[side].emoji, r[side].msgs)) / r[side].msgs * 100 : 0;
    const warm = clamp(20 + (warmthRate('me') + warmthRate('them')) / 2 * 2.2);
    const recentWindow = Math.min(spanDays, 60);
    const recentStart = msgs.length ? msgs[msgs.length - 1].t - recentWindow * 864e5 : 0;
    const recentDays = new Set(msgs.filter(m => m.t >= recentStart).map(m => new Date(m.t).toDateString())).size;
    const consistency = clamp((recentDays / Math.max(1, recentWindow)) * 110 - (longestSilence > 14 * 864e5 ? 15 : 0));

    const scores = [
      { key: 'balance', name: 'Balance', score: Math.round((balance(shareMsgs) + balance(shareWords)) / 2), hint: 'Who carries the conversation' },
      { key: 'initiative', name: 'Initiative', score: Math.round(balance(shareStarts)), hint: 'Who starts conversations' },
      { key: 'responsiveness', name: 'Responsiveness', score: Math.round((speed(mr) + speed(tr)) / 4 + symmetry / 2), hint: 'Reply speed and how even it is' },
      { key: 'warmth', name: 'Warmth', score: Math.round(warm), hint: 'Affection, questions, emoji, laughs' },
      { key: 'consistency', name: 'Consistency', score: Math.round(consistency), hint: 'How regularly you talk lately' },
    ];
    const overall = Math.round(scores.reduce((a, s) => a + s.score, 0) / scores.length);

    /* ---------- trend: last 3 months vs the 3 before ---------- */
    const mkeys = Object.keys(months).sort();
    const sum = ks => ks.reduce((a, k) => a + months[k].me + months[k].them, 0);
    const last3 = mkeys.slice(-3), prev3 = mkeys.slice(-6, -3);
    const trend = prev3.length === 3 ? (sum(last3) - sum(prev3)) / Math.max(1, sum(prev3)) : null;

    return { me, total, sessions, spanDays, r, hours, months, mkeys, days: days.size, longestSilence, shareMsgs, shareWords, shareStarts, scores, overall, trend };
  }

  function fmtDur(ms) {
    if (ms == null) return 'n/a';
    if (ms < 60e3) return Math.round(ms / 1e3) + 's';
    if (ms < 3600e3) return Math.round(ms / 60e3) + ' min';
    if (ms < 864e5) return (ms / 3600e3).toFixed(1) + ' h';
    return (ms / 864e5).toFixed(1) + ' days';
  }
  const pct = x => Math.round(x * 100) + '%';

  /** Findings and next steps tied to measured patterns. */
  function findings(M) {
    const f = [], steps = [];
    const { r } = M;
    f.push(`You send ${pct(M.shareMsgs)} of messages and ${pct(M.shareWords)} of the words.`);
    if (M.shareMsgs > 0.62) steps.push(`You carry the chat (${pct(M.shareMsgs)} of messages). Try shorter messages and leave room for them to add more.`);
    if (M.shareMsgs < 0.38) steps.push(`They carry the chat (${pct(1 - M.shareMsgs)} of messages). Ask a follow-up question on what they share.`);

    f.push(`You start ${pct(M.shareStarts)} of ${M.sessions} conversations (a new one = after 6h of silence).`);
    if (M.shareStarts > 0.65) steps.push(`You start ${pct(M.shareStarts)} of conversations. Hold back for a week and see whether they reach out first.`);
    if (M.shareStarts < 0.35) steps.push(`They start ${pct(1 - M.shareStarts)} of conversations. Start the next one yourself, about something they care about.`);

    f.push(`Median reply time: you ${fmtDur(r.me.medianReply)}, them ${fmtDur(r.them.medianReply)}.`);
    if (r.me.medianReply && r.them.medianReply) {
      const ratio = r.them.medianReply / r.me.medianReply;
      if (ratio > 4) steps.push(`They reply about ${Math.round(ratio)}x slower than you. Match their pace instead of replying instantly, and talk about it if it bothers you.`);
      if (ratio < 0.25) steps.push(`You reply about ${Math.round(1 / ratio)}x slower than them. If you are busy, a quick "will reply properly tonight" helps.`);
    }
    if (r.me.doubles + r.them.doubles > 0) {
      f.push(`Double texts (a follow-up after 20+ min with no reply): you ${r.me.doubles}, them ${r.them.doubles}.`);
      if (r.me.doubles > 2 * r.them.doubles + 3) steps.push(`You double-text ${r.me.doubles} times vs their ${r.them.doubles}. Wait for a reply before sending more.`);
    }
    const qm = r.me.msgs ? r.me.questions / r.me.msgs : 0, qt = r.them.msgs ? r.them.questions / r.them.msgs : 0;
    f.push(`Questions: ${pct(qm)} of your messages, ${pct(qt)} of theirs.`);
    if (qt < qm / 2 && qm > 0.08) steps.push(`They ask far fewer questions (${pct(qt)} vs ${pct(qm)}). Notice whether they show interest in your side of things.`);
    const wm = r.me.msgs ? r.me.warm / r.me.msgs : 0, wt = r.them.msgs ? r.them.warm / r.them.msgs : 0;
    f.push(`Warm words and laughs: ${pct(wm)} of yours, ${pct(wt)} of theirs.`);
    if (r.me.sorry > 2 * r.them.sorry + 4) steps.push(`You apologise ${r.me.sorry} times vs their ${r.them.sorry}. Check whether you are saying sorry for things that are not your fault.`);
    if (M.trend != null) {
      f.push(`Volume over the last 3 months is ${M.trend >= 0 ? 'up' : 'down'} ${pct(Math.abs(M.trend))} vs the 3 months before.`);
      if (M.trend < -0.35) steps.push(`Messages are down ${pct(-M.trend)} lately. If that worries you, ask directly how things are, offline if you can.`);
    }
    const lateShare = (r.me.late + r.them.late) / Math.max(1, M.total);
    if (lateShare > 0.15) f.push(`${pct(lateShare)} of messages are sent between midnight and 5am.`);
    if (M.longestSilence > 7 * 864e5) f.push(`Longest silence: ${fmtDur(M.longestSilence)}.`);
    if (!steps.length) steps.push('The numbers look even. Keep doing what you are doing, and say the nice things out loud too.');
    return { findings: f, steps };
  }

  function verdictLabel(score) {
    if (score >= 80) return 'Strong and mutual';
    if (score >= 65) return 'Healthy, a few gaps';
    if (score >= 50) return 'Uneven in places';
    if (score >= 35) return 'One-sided';
    return 'Running on fumes';
  }

  /* ---------- extras: timeline, reply-time spread, who starts by month, emoji and words ---------- */
  const STOP = new Set(('a an the and or but if so to of in on at for from with by is are was were be been am i im i\'m me my you your u ur we us our ' +
    'it its it\'s this that these those he she they them his her their what when where who how why which do does did done not no yes ' +
    'ok okay oh ya ye yeah yep just can could will would should have has had get got go going like also too then than there here ' +
    'all any some one more very really about up out as into what\'s that\'s don\'t dont can\'t cant didn\'t didnt i\'ll ill i\'ve ive ' +
    'hai hain ka ki ke ko se na nahi kya toh to bhi aur mein main hu hoon tha thi media omitted').split(' '));
  const BUCKETS = [[60e3, '< 1 min'], [5 * 60e3, '1-5 min'], [30 * 60e3, '5-30 min'], [2 * 3600e3, '30 min-2 h'], [6 * 3600e3, '2-6 h']];
  const dayKey = t => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  function extras(msgs, me, M) {
    const side = m => (m.who === me ? 'me' : 'them');
    const daily = {}, week = Array.from({ length: 7 }, () => new Array(24).fill(0));
    const emoji = { me: {}, them: {} }, words = { me: {}, them: {} };
    const starts = {};
    let prev = null;
    for (const m of msgs) {
      const s = side(m), d = new Date(m.t), mk = dayKey(m.t).slice(0, 7);
      daily[dayKey(m.t)] = (daily[dayKey(m.t)] || 0) + 1;
      week[(d.getDay() + 6) % 7][d.getHours()]++;
      if (!prev || m.t - prev.t >= SESSION_GAP) { starts[mk] = starts[mk] || { me: 0, them: 0 }; starts[mk][s]++; }
      prev = m;
      if (m.media || m.call) continue;
      for (const e of m.text.match(EMOJI) || []) emoji[s][e] = (emoji[s][e] || 0) + 1;
      for (const w of m.text.toLowerCase().replace(/https?:\/\/\S+/g, ' ').match(/[\p{L}'][\p{L}\p{N}']+/gu) || []) {
        if (w.length < 3 || STOP.has(w)) continue;
        words[s][w] = (words[s][w] || 0) + 1;
      }
    }
    const top = (o, n) => Object.entries(o).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).slice(0, n);
    const spread = side => {
      const rs = (M ? M.r[side].replies : []), out = BUCKETS.map(([, label]) => ({ label, n: 0 })).concat([{ label: '6 h+', n: 0 }]);
      rs.forEach(ms => { const i = BUCKETS.findIndex(([lim]) => ms < lim); out[i < 0 ? out.length - 1 : i].n++; });
      return out;
    };
    // longest run of consecutive days with at least one message
    const keys = Object.keys(daily).sort();
    let bestRun = 0, run = 0, last = null;
    keys.forEach(k => { const t = new Date(k + 'T12:00:00').getTime(); run = last != null && Math.round((t - last) / 864e5) === 1 ? run + 1 : 1; bestRun = Math.max(bestRun, run); last = t; });
    const busiest = keys.reduce((a, k) => (!a || daily[k] > daily[a] ? k : a), null);
    return { daily, week, starts, emoji: { me: top(emoji.me, 8), them: top(emoji.them, 8) }, words: { me: top(words.me, 12), them: top(words.them, 12) },
      replySpread: { me: spread('me'), them: spread('them') }, bestRun, busiest: busiest && { day: busiest, n: daily[busiest] } };
  }

  /** Messages from the last `days` days of the chat (counted back from its last message). 0 or less = all. */
  function lastDays(msgs, days) {
    if (!days || days <= 0 || !msgs.length) return msgs;
    const from = msgs[msgs.length - 1].t - days * 864e5;
    return msgs.filter(m => m.t >= from);
  }

  /** One row per person, for group chats: messages, share, words per message, conversations started, median reply. */
  function perPerson(msgs) {
    const rows = {}, row = who => rows[who] || (rows[who] = { name: who, msgs: 0, words: 0, media: 0, starts: 0, replies: [] });
    let prev = null;
    for (const m of msgs) {
      const r = row(m.who); r.msgs++;
      if (m.media) r.media++; else if (!m.call) r.words += m.text.split(/\s+/).filter(Boolean).length;
      const gap = prev ? m.t - prev.t : Infinity;
      if (gap >= SESSION_GAP) r.starts++;
      else if (prev.who !== m.who) r.replies.push(gap);
      prev = m;
    }
    const total = Math.max(1, msgs.length);
    return Object.values(rows).map(r => ({ name: r.name, msgs: r.msgs, share: r.msgs / total, wordsPerMsg: r.msgs - r.media ? r.words / (r.msgs - r.media) : 0,
      media: r.media, starts: r.starts, medianReply: median(r.replies) })).sort((a, b) => b.msgs - a.msgs || (a.name < b.name ? -1 : 1));
  }

  /** How often a word or phrase was said, per side and per person, with the first and last time. Case-insensitive;
   *  a single word only matches whole words ("love" does not count "glove"). */
  function countPhrase(msgs, me, q) {
    const needle = String(q || '').trim().toLowerCase();
    const out = { q: needle, me: 0, them: 0, people: {}, first: null, last: null, months: {} };
    if (!needle) return out;
    const esc = needle.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = /^[\p{L}\p{N}' ]+$/u.test(needle) ? new RegExp('(?<![\\p{L}\\p{N}])' + esc + '(?![\\p{L}\\p{N}])', 'giu') : new RegExp(esc, 'gi');
    for (const m of msgs) {
      if (m.media || m.call) continue;
      const n = (m.text.match(re) || []).length; if (!n) continue;
      out[m.who === me ? 'me' : 'them'] += n;
      out.people[m.who] = (out.people[m.who] || 0) + n;
      const mk = dayKey(m.t).slice(0, 7); out.months[mk] = (out.months[mk] || 0) + n;
      if (out.first == null) out.first = m.t; out.last = m.t;
    }
    return out;
  }

  const api = { people, compute, findings, fmtDur, verdictLabel, extras, dayKey, lastDays, perPerson, countPhrase };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.ChatMetrics = api;
})();
