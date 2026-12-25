/* Chat Verdict app wiring. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const P = window.ChatParse, MX = window.ChatMetrics;
  // allMsgs = the whole chat; msgs = the part being looked at (the "Look at" range)
  let allMsgs = [], msgs = [], M = null, X = null, meName = null, fmt = '';
  AI.mountSettings(() => { $('ai-who').textContent = AI.providerLabel; });
  FP.help({ key: 'chat-verdict', title: 'How Chat Verdict works', steps: [
    'Export a chat from WhatsApp (open the chat > More > Export chat > Without media) or iMessage, and drop the file here.',
    'Pick which person is you.',
    'You get a score out of 100, what stands out (who starts, who replies fast, who asks questions) and honest next steps.'],
    note: 'The chat is read on this device and never uploaded. Scores come from real counts, not guesses.' });

  function show(step) {
    ['step-upload', 'step-who', 'step-result'].forEach(id => $(id).classList.toggle('hidden', id !== step));
    $('btn-restart').classList.toggle('hidden', step === 'step-upload');
  }

  /* ---------- load ---------- */
  const loadError = msg => { $('load-error').textContent = msg || ''; $('load-error').classList.toggle('hidden', !msg); };
  async function loadFile(file) {
    loadError('');
    if (file.size > 200 * 1048576) return loadError(`That file is ${Math.round(file.size / 1048576)} MB. Export the chat "Without media": the text alone is usually under 20 MB.`);
    try {
      const text = await P.readFile(file);
      ingest(text, file.name);
    } catch (e) { loadError('Could not read that file: ' + e.message + '. Pick the .txt (or the .zip) that WhatsApp or imessage-exporter made.'); }
  }
  function ingest(text, fileName) {
    const res = P.parse(text);
    const kept = res.msgs.filter(m => !m.deleted);
    if (kept.length < 20) return loadError(`Found only ${kept.length} message${kept.length === 1 ? '' : 's'}${fileName ? ' in ' + fileName : ''}. ` +
      'Chat Verdict needs a WhatsApp export (.txt or .zip, lines like "31/12/2023, 21:41 - Name: text") or an iMessage export from imessage-exporter, with at least 20 messages.');
    const people = MX.people(kept);
    if (people.length < 2) return loadError(`Every message in this file is from ${people[0].name}. A chat needs at least two people to compare.`);
    loadError('');
    allMsgs = kept; msgs = kept; fmt = res.format; $('range').value = '0';
    // a range that covers the whole chat anyway would only repeat it: offer just the ones that cut something off
    const spanDays = (kept[kept.length - 1].t - kept[0].t) / 864e5;
    [...$('range').options].forEach(o => { o.disabled = o.hidden = +o.value > 0 && +o.value >= spanDays; });
    const first = new Date(kept[0].t).toLocaleDateString(), last = new Date(kept[kept.length - 1].t).toLocaleDateString();
    $('who-meta').textContent = `${res.format} export: ${kept.length.toLocaleString()} messages from ${first} to ${last}, ${people.length} people.`;
    $('who-buttons').innerHTML = people.slice(0, 24).map(p => `<button data-who="${esc(p.name)}">${esc(p.name)} <small class="muted">${p.n.toLocaleString()}</small></button>`).join('') +
      (people.length > 24 ? `<small class="muted">and ${people.length - 24} more who wrote less</small>` : '');
    show('step-who');
    const b = $('who-buttons').querySelector('button'); if (b) b.focus();
  }
  $('who-buttons').onclick = e => { const b = e.target.closest('button'); if (!b) return; meName = b.dataset.who; analyse(); };
  // picked the wrong person: choose again without loading the file again
  $('btn-who').onclick = () => { show('step-who'); const b = [...$('who-buttons').querySelectorAll('button')].find(x => x.dataset.who === meName) || $('who-buttons').querySelector('button'); if (b) b.focus(); };

  const drop = $('drop');
  $('file').onchange = e => { if (e.target.files[0]) loadFile(e.target.files[0]); };
  ['dragenter', 'dragover'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.add('over'); }));
  ['dragleave', 'drop'].forEach(ev => drop.addEventListener(ev, e => { e.preventDefault(); drop.classList.remove('over'); }));
  drop.addEventListener('drop', e => { const f = e.dataTransfer.files[0]; if (f) loadFile(f); });
  $('btn-restart').onclick = () => { $('range').value = '0'; allMsgs = []; msgs = []; M = null; meName = null; $('file').value = ''; $('phrase').value = ''; $('phrase-out').textContent = ''; loadError(''); show('step-upload'); };
  $('btn-sample').onclick = () => ingest(sampleChat());
  setTimeout(() => { if (new URLSearchParams(location.search).has('demo')) { ingest(sampleChat()); meName = 'Alex'; analyse(); } });

  /* ---------- analyse + render ---------- */
  $('range').onchange = () => {
    const days = +$('range').value, part = MX.lastDays(allMsgs, days);
    if (part.length < 20 || MX.people(part).length < 2) {
      toast(`The last ${days} days have only ${part.length} message${part.length === 1 ? '' : 's'}${MX.people(part).length < 2 ? ' from one person' : ''}: too few to score. Showing the whole chat.`, 5000);
      $('range').value = '0'; msgs = allMsgs;
    } else msgs = part;
    analyse();
  };
  function analyse() {
    if (!msgs.length) msgs = allMsgs;
    const days = +$('range').value;
    $('range-note').textContent = days ? `${msgs.length.toLocaleString()} of ${allMsgs.length.toLocaleString()} messages, from ${new Date(msgs[0].t).toLocaleDateString()}` : `${fmt} export, ${allMsgs.length.toLocaleString()} messages`;
    M = MX.compute(msgs, meName);
    const { findings, steps } = MX.findings(M);
    show('step-result');
    $('overall').textContent = M.overall;
    $('overall-label').textContent = MX.verdictLabel(M.overall);
    $('overall-meta').textContent = `${M.total.toLocaleString()} messages, ${M.sessions} conversations, ${M.spanDays} days`;
    $('scores').innerHTML = M.scores.map(s => `<div class="score-row"><div>${s.name}<small>${s.hint}</small></div>
      <div class="bar"><div style="width:0;background:${color(s.score)}" data-w="${s.score}"></div></div><b>${s.score}</b></div>`).join('');
    requestAnimationFrame(() => document.querySelectorAll('[data-w]').forEach(d => { d.style.width = d.dataset.w + '%'; }));
    $('findings').innerHTML = findings.map(f => `<li>${esc(f)}</li>`).join('');
    $('steps').innerHTML = steps.map(f => `<li>${esc(f)}</li>`).join('');
    X = MX.extras(msgs, meName, M);
    chartMonths(); chartReply(); chartHours(); table();
    kpis(); chartCal(); chartStarts(); replySpread(); weekHeat(); tops(); groupTable(); phraseIdeas();
    if ($('phrase').value.trim()) countPhrase(); else $('phrase-out').textContent = '';
    $('ai-who').textContent = AI.providerLabel;
    $('ai-out').className = 'muted';
    $('ai-out').textContent = 'Optional. Sends your scores plus about 220 messages, with names replaced, to the AI chosen with the gear button (bottom right).';
  }
  // "2026-07" -> "Jul 26" on charts, "Jul 2026" in text
  const monthLabel = (k, long) => new Date(+k.slice(0, 4), +k.slice(5, 7) - 1, 1).toLocaleDateString(undefined, { month: 'short', year: long ? 'numeric' : '2-digit' });
  const color = s => s >= 70 ? 'var(--good)' : s >= 45 ? 'var(--warn)' : 'var(--bad)';

  function chartMonths() {
    const ks = M.mkeys.slice(-24), W = 900, H = 240, pad = 24;
    const max = Math.max(1, ...ks.map(k => M.months[k].me + M.months[k].them));
    const bw = (W - 10) / Math.max(1, ks.length);
    $('chart-months').innerHTML = ks.map((k, i) => {
      const m = M.months[k], x = 5 + i * bw, w = bw * 0.7;
      const hMe = m.me / max * (H - pad - 10), hTh = m.them / max * (H - pad - 10);
      return `<rect x="${x}" y="${H - pad - hMe - hTh}" width="${w}" height="${hTh}" fill="var(--them)" rx="2"><title>${monthLabel(k, true)}: them ${m.them}</title></rect>
        <rect x="${x}" y="${H - pad - hMe}" width="${w}" height="${hMe}" fill="var(--me)" rx="2"><title>${monthLabel(k, true)}: you ${m.me}</title></rect>
        ${ks.length <= 14 || i % 2 === 0 ? `<text x="${x + w / 2}" y="${H - 6}" text-anchor="middle">${monthLabel(k)}</text>` : ''}`;
    }).join('');
  }
  function line(points, color) { return `<polyline fill="none" stroke="${color}" stroke-width="2.5" points="${points.map(p => p.join(',')).join(' ')}"/>` + points.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="3" fill="${color}"/>`).join(''); }
  function med(a) { if (!a.length) return null; const s = a.slice().sort((x, y) => x - y); return s[s.length >> 1]; }
  function chartReply() {
    const ks = M.mkeys.slice(-12), W = 440, H = 200, pad = 22;
    const vals = ks.map(k => [med(M.months[k].rme), med(M.months[k].rthem)]);
    const lg = v => v == null ? null : Math.log10(Math.max(1, v / 60e3) + 1);
    const max = Math.max(0.5, ...vals.flat().map(lg).filter(v => v != null));
    const x = i => 15 + i * (W - 30) / Math.max(1, ks.length - 1);
    const y = v => H - pad - lg(v) / max * (H - pad - 12);
    const pts = side => vals.map((v, i) => v[side] == null ? null : [x(i), y(v[side])]).filter(Boolean);
    $('chart-reply').innerHTML = line(pts(0), 'var(--me)') + line(pts(1), 'var(--them)') +
      ks.map((k, i) => i % 2 === 0 || ks.length <= 6 ? `<text x="${Math.min(W - 18, Math.max(18, x(i)))}" y="${H - 5}" text-anchor="middle">${monthLabel(k)}</text>` : '').join('');
  }
  function chartHours() {
    const W = 440, H = 200, pad = 20, max = Math.max(1, ...M.hours.me.map((v, i) => v + M.hours.them[i]));
    const bw = (W - 10) / 24;
    $('chart-hours').innerHTML = M.hours.me.map((v, i) => {
      const t = M.hours.them[i], h1 = v / max * (H - pad - 8), h2 = t / max * (H - pad - 8);
      return `<rect x="${5 + i * bw}" y="${H - pad - h1 - h2}" width="${bw * 0.8}" height="${h2}" fill="var(--them)"/><rect x="${5 + i * bw}" y="${H - pad - h1}" width="${bw * 0.8}" height="${h1}" fill="var(--me)"/>` +
        (i % 6 === 0 ? `<text x="${5 + i * bw}" y="${H - 5}">${i}:00</text>` : '');
    }).join('');
  }
  const fmtDay = k => new Date(k + 'T12:00:00').toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
  function kpis() {
    const k = (v, l) => `<div class="kpi"><b>${v}</b><span>${l}</span></div>`;
    $('kpis').innerHTML = k(M.days.toLocaleString(), `days with messages, of ${M.spanDays}`) + k(X.bestRun, 'days in a row, longest run') +
      k(X.busiest ? X.busiest.n : '-', X.busiest ? 'messages on ' + fmtDay(X.busiest.day) : 'busiest day') + k(MX.fmtDur(M.longestSilence || null), 'longest silence');
  }
  function chartCal() {
    // one column per week (Monday first), the last 53 weeks of the chat
    const lastT = msgs[msgs.length - 1].t, end = new Date(lastT); end.setHours(12, 0, 0, 0);
    const start = new Date(Math.max(msgs[0].t, lastT - 370 * 864e5)); start.setHours(12, 0, 0, 0);
    start.setDate(start.getDate() - (start.getDay() + 6) % 7);
    const cs = 12, gap = 3, left = 28, top = 16;
    const max = Math.max(1, ...Object.values(X.daily));
    let svg = '', col = 0, lastMonth = -1, active = 0, days = 0;
    for (const d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
      const row = (d.getDay() + 6) % 7; if (row === 0 && d > start) col++;
      const k = MX.dayKey(d.getTime()), n = X.daily[k] || 0, x = left + col * (cs + gap), y = top + row * (cs + gap);
      days++; if (n) active++;
      if (d.getMonth() !== lastMonth && row === 0 && (lastMonth === -1 ? d.getDate() <= 21 : true)) { lastMonth = d.getMonth(); svg += `<text x="${x}" y="10">${d.toLocaleDateString(undefined, { month: 'short' })}</text>`; }
      svg += `<rect x="${x}" y="${y}" width="${cs}" height="${cs}" fill="${n ? `color-mix(in srgb, var(--me) ${Math.round(18 + 82 * Math.sqrt(n / max))}%, transparent)` : 'var(--panel-2)'}"><title>${fmtDay(k)}: ${n} messages</title></rect>`;
    }
    ['Mon', 'Wed', 'Fri'].forEach((l, i) => { svg += `<text x="0" y="${top + i * 2 * (cs + gap) + 10}">${l}</text>`; });
    const W = left + (col + 1) * (cs + gap), H = top + 7 * (cs + gap);
    const el = $('chart-cal'); el.setAttribute('viewBox', `0 0 ${W} ${H}`); el.style.maxWidth = W * 1.4 + 'px'; el.innerHTML = svg;
    $('cal-note').textContent = `talked on ${active} of ${days} days shown`;
  }
  function chartStarts() {
    const ks = Object.keys(X.starts).sort().slice(-12), W = 440, H = 200, pad = 22;
    const x = i => 56 + i * (W - 76) / Math.max(1, ks.length - 1), y = v => 8 + (1 - v) * (H - pad - 16);
    const bw = Math.min(26, (W - 40) / Math.max(1, ks.length) * 0.6);
    let svg = `<line x1="0" x2="${W}" y1="${y(0.5)}" y2="${y(0.5)}" stroke="var(--muted)" stroke-dasharray="4 4" opacity=".6"/>`;
    ks.forEach((k, i) => {
      const s = X.starts[k], tot = s.me + s.them, share = tot ? s.me / tot : 0.5;
      svg += `<rect x="${x(i) - bw / 2}" y="${y(share)}" width="${bw}" height="${H - pad - 8 - y(share) + 8}" fill="var(--me)" opacity=".85" rx="2"><title>${monthLabel(k, true)}: you started ${s.me} of ${tot}</title></rect>`;
      if (ks.length <= 8 || i % 2 === 0) svg += `<text x="${x(i)}" y="${H - 5}" text-anchor="middle">${monthLabel(k)}</text>`;
    });
    svg += `<text x="2" y="${y(1) + 9}">100%</text><text x="2" y="${y(0.5) - 3}">50%</text>`;
    $('chart-starts').innerHTML = svg;
  }
  function replySpread() {
    const me = X.replySpread.me, th = X.replySpread.them;
    const tm = Math.max(1, me.reduce((a, b) => a + b.n, 0)), tt = Math.max(1, th.reduce((a, b) => a + b.n, 0));
    const bar = (n, tot, c) => `<div class="b" title="${n} repl${n === 1 ? 'y' : 'ies'}"><div class="t"><div style="width:${n / tot * 100}%;background:${c}"></div></div><small>${Math.round(n / tot * 100)}%</small></div>`;
    $('reply-spread').innerHTML = `<div class="spread-head"><span></span><span style="color:var(--me)">You</span><span style="color:var(--them)">Them</span></div>` +
      me.map((b, i) => `<div class="spread-row"><span>${b.label}</span>${bar(b.n, tm, 'var(--me)')}${bar(th[i].n, tt, 'var(--them)')}</div>`).join('') +
      '<small class="muted">Replies within a conversation. Gaps over 6 hours start a new conversation instead.</small>';
  }
  function weekHeat() {
    const max = Math.max(1, ...X.week.flat()), names = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
    $('week-heat').innerHTML = X.week.map((row, d) => `<span>${names[d]}</span>` + row.map((n, h) =>
      `<div title="${names[d]} ${h}:00: ${n} messages" style="${n ? `background:color-mix(in srgb, var(--them) ${Math.round(15 + 85 * n / max)}%, transparent)` : ''}"></div>`).join('')).join('') +
      '<span></span>' + Array.from({ length: 24 }, (_, h) => `<span style="text-align:center">${h % 6 === 0 ? h : ''}</span>`).join('');
  }
  function tops() {
    const block = s => {
      const e = X.emoji[s], w = X.words[s];
      return (e.length ? `<div class="emoji">${e.map(([k, n]) => `<span>${k}<small>${n}</small></span>`).join('')}</div>` : '<p class="muted small">No emoji.</p>') +
        (w.length ? `<div class="words">${w.map(([k, n]) => `<span>${esc(k)}<small>${n}</small></span>`).join('')}</div>` : '<p class="muted small">Not enough text.</p>');
    };
    $('top-me').innerHTML = block('me'); $('top-them').innerHTML = block('them');
  }
  function table() {
    const r = M.r;
    const row = (label, a, b) => `<tr><td>${label}</td><td>${a}</td><td>${b}</td></tr>`;
    const avg = s => s.msgs ? (s.words / s.msgs).toFixed(1) : '0';
    $('cmp').innerHTML = `<tr><th></th><th style="color:var(--me)">You</th><th style="color:var(--them)">Them</th></tr>` +
      row('Messages', r.me.msgs.toLocaleString(), r.them.msgs.toLocaleString()) +
      row('Words per message', avg(r.me), avg(r.them)) +
      row('Conversations started', r.me.starts, r.them.starts) +
      row('Last word (conversation enders)', r.me.ends, r.them.ends) +
      row('Median reply time', MX.fmtDur(r.me.medianReply), MX.fmtDur(r.them.medianReply)) +
      row('Double texts', r.me.doubles, r.them.doubles) +
      row('Questions asked', r.me.questions, r.them.questions) +
      row('Warm words and laughs', r.me.warm, r.them.warm) +
      row('Emoji', r.me.emoji, r.them.emoji) +
      row('Apologies', r.me.sorry, r.them.sorry) +
      row('Media sent', r.me.media, r.them.media) +
      (r.me.calls + r.them.calls ? row('Calls (voice and video, from the export)', r.me.calls, r.them.calls) : '') +
      row('Late night (00:00 to 05:00)', r.me.late, r.them.late);
  }

  /* ---------- group chats: each person on their own ---------- */
  function groupTable() {
    const rows = MX.perPerson(msgs), group = rows.length > 2;
    $('group-card').classList.toggle('hidden', !group);
    if (!group) { $('group').innerHTML = ''; return; }
    $('group').innerHTML = '<tr><th>Person</th><th>Messages</th><th>Share</th><th>Words per message</th><th>Started</th><th>Median reply</th></tr>' +
      rows.slice(0, 40).map(p => `<tr${p.name === meName ? ' class="me-row"' : ''}><td>${esc(p.name)}${p.name === meName ? ' <small style="color:var(--me)">(you)</small>' : ''}</td><td>${p.msgs.toLocaleString()}</td>` +
        `<td>${Math.round(p.share * 100)}%</td><td>${p.wordsPerMsg.toFixed(1)}</td><td>${p.starts}</td><td>${MX.fmtDur(p.medianReply)}</td></tr>`).join('') +
      (rows.length > 40 ? `<tr><td colspan="6">and ${rows.length - 40} more</td></tr>` : '');
  }

  /* ---------- count a word or phrase ---------- */
  function phraseIdeas() {
    const ideas = ['love you', 'sorry', 'thank', 'haha', 'good morning', 'miss you'];
    if (X && X.words.me[0]) ideas.push(X.words.me[0][0]);
    $('phrase-ideas').innerHTML = [...new Set(ideas)].map(w => `<button type="button" data-phrase="${esc(w)}">${esc(w)}</button>`).join('');
  }
  $('phrase-ideas').onclick = e => { const b = e.target.closest('[data-phrase]'); if (!b) return; $('phrase').value = b.dataset.phrase; countPhrase(); };
  $('phrase-form').onsubmit = e => { e.preventDefault(); countPhrase(); };
  function countPhrase() {
    const q = $('phrase').value.trim(); if (!q || !M) return;
    const c = MX.countPhrase(msgs, meName, q), out = $('phrase-out');
    if (!c.me && !c.them) { out.innerHTML = `Nobody wrote <b>${esc(q)}</b> in ${+$('range').value ? 'this part of ' : ''}the chat.`; return; }
    const others = Object.entries(c.people).filter(([n]) => n !== meName).sort((a, b) => b[1] - a[1]);
    const fmtD = t => new Date(t).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
    const months = Object.keys(c.months).sort(), peak = months.reduce((a, k) => (!a || c.months[k] > c.months[a] ? k : a), null);
    out.innerHTML = `<b>${esc(q)}</b>: you <b>${c.me}</b> time${c.me === 1 ? '' : 's'}, them <b>${c.them}</b>` +
      (others.length > 1 ? ` (${others.slice(0, 5).map(([n, k]) => esc(n) + ' ' + k).join(', ')}${others.length > 5 ? ', ...' : ''})` : '') +
      `. First on ${fmtD(c.first)}, last on ${fmtD(c.last)}` + (months.length > 1 ? `; most in ${monthLabel(peak, true)} (${c.months[peak]}).` : '.');
  }

  /* ---------- AI read ---------- */
  function sample() {
    const textMsgs = msgs.filter(m => !m.media && m.text.length > 1);
    const recent = textMsgs.slice(-150);
    const older = textMsgs.slice(0, -150);
    const step = Math.max(1, Math.floor(older.length / 70));
    const picked = older.filter((_, i) => i % step === 0).slice(-70).concat(recent);
    const others = new Set(msgs.map(m => m.who).filter(w => w !== meName));
    const scrub = t => { let s = t; [meName, ...others].forEach(n => { const first = n.split(' ')[0]; if (first.length > 2) s = s.split(first).join(n === meName ? 'You' : 'Them'); }); return s; };
    return picked.map(m => `[${new Date(m.t).toISOString().slice(0, 16).replace('T', ' ')}] ${m.who === meName ? 'You' : 'Them'}: ${scrub(m.text).slice(0, 300)}`).join('\n');
  }
  $('btn-ai').onclick = async () => {
    if (!AI.enabled) return toast('AI is off. Turn it on with the gear button (bottom right).');
    const out = $('ai-out'); out.className = 'muted'; out.textContent = 'Reading with ' + AI.providerLabel + '...';
    $('btn-ai').disabled = true;
    try {
      const { findings, steps } = MX.findings(M);
      const prompt = `Here are measured patterns from a chat between "You" (the person asking) and "Them":
Scores (0-100): ${M.scores.map(s => s.name + ' ' + s.score).join(', ')}. Overall ${M.overall}.
Findings: ${findings.join(' ')}
Suggested steps so far: ${steps.join(' ')}

A sample of about 220 messages follows, oldest first. Names are replaced.
${sample()}

Write an honest, kind read of this dynamic in under 250 words, in plain English:
1. What the patterns and the tone of the messages suggest (cite specific measured numbers or quoted moments).
2. One thing You are doing well, one thing to change.
3. Two specific next steps.
Do not diagnose anyone. Do not claim certainty about feelings. Say if the sample is too small to judge.`;
      const text = await AI.chat({ system: 'You are a thoughtful, direct friend who is good at reading conversations. You are not a therapist and never present yourself as one.', prompt, maxTokens: 700, temperature: 0.6 });
      out.className = 'done'; out.textContent = text.trim();
    } catch (e) { out.textContent = 'AI read failed: ' + e.message; }
    finally { $('btn-ai').disabled = false; }
  };

  /* ---------- share card ---------- */
  $('btn-card').onclick = () => {
    const c = document.createElement('canvas'); c.width = 1080; c.height = 1350;
    const g = c.getContext('2d');
    const grad = g.createLinearGradient(0, 0, 1080, 1350); grad.addColorStop(0, '#151a22'); grad.addColorStop(1, '#2a1d0c');
    g.fillStyle = grad; g.fillRect(0, 0, 1080, 1350);
    g.fillStyle = '#ffb347'; g.font = '800 64px Segoe UI, sans-serif'; g.fillText('Chat Verdict', 80, 150);
    const others = [...new Set(msgs.map(m => m.who).filter(w => w !== meName))];
    g.fillStyle = '#9aa3b2'; g.font = '36px Segoe UI, sans-serif';
    g.fillText($('card-names').checked ? meName.split(' ')[0] + ' & ' + (others.length > 1 ? 'the group' : (others[0] || '').split(' ')[0]) : 'Our chat, by the numbers', 80, 210);
    g.fillStyle = '#ffb347'; g.font = '800 220px Segoe UI, sans-serif'; g.fillText(String(M.overall), 80, 470);
    g.fillStyle = '#e8eaf0'; g.font = '700 52px Segoe UI, sans-serif'; g.fillText(MX.verdictLabel(M.overall), 80, 560);
    M.scores.forEach((s, i) => {
      const y = 680 + i * 110;
      g.fillStyle = '#e8eaf0'; g.font = '600 40px Segoe UI, sans-serif'; g.fillText(s.name, 80, y);
      g.fillStyle = '#1c2330'; g.fillRect(80, y + 22, 820, 26);
      g.fillStyle = s.score >= 70 ? '#3ecf8e' : s.score >= 45 ? '#f5b041' : '#ff6b6b'; g.fillRect(80, y + 22, 820 * s.score / 100, 26);
      g.fillStyle = '#e8eaf0'; g.font = '700 40px Segoe UI, sans-serif'; g.fillText(String(s.score), 930, y + 46);
    });
    g.fillStyle = '#9aa3b2'; g.font = '28px Segoe UI, sans-serif';
    g.fillText(`${M.total.toLocaleString()} messages over ${M.spanDays} days. No message text included.`, 80, 1280);
    c.toBlob(b => download('chat-verdict.png', b), 'image/png');
  };
  $('btn-print').onclick = () => FP.print();

  /* ---------- made-up sample chat (exercises the real parser) ---------- */
  function sampleChat() {
    const lines = [];
    const you = ['hey! how was the interview?', 'lol same', 'miss you, when are you free this week?', 'sorry, was in a meeting', 'did you see the match??', 'haha that is so you', 'okay goodnight ❤️', 'coffee tomorrow?', 'proud of you btw', 'just landed', 'what are you up to?', 'ugh traffic'];
    const them = ['it went well I think!', 'hahaha', 'thursday works', 'no worries', 'yesss what a finish', 'shut up 😂', 'night!', 'sure, 10?', 'thank you, means a lot', 'nice, safe travels', 'nothing much, you?', 'classic'];
    let t = new Date(2026, 6, 1, 0, 0).getTime(); // midnight: each day's chat starts between 8:00 and 21:00
    let seed = 7; const r = () => { seed = (seed * 16807) % 2147483647; return seed / 2147483647; };
    const pad = n => String(n).padStart(2, '0');
    const fmt = d => `${pad(d.getDate())}/${pad(d.getMonth() + 1)}/${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
    lines.push(fmt(new Date(t)) + ' - Messages and calls are end-to-end encrypted.');
    for (let day = 0; day < 150; day++) {
      if (r() < (day > 100 ? 0.45 : 0.15)) { t += 864e5; continue; }
      let cur = t + (8 + r() * 13) * 3600e3;
      const turns = 2 + Math.floor(r() * 10);
      let who = r() < 0.7 ? 'Alex' : 'Sam';
      for (let k = 0; k < turns; k++) {
        const bank = who === 'Alex' ? you : them;
        lines.push(`${fmt(new Date(cur))} - ${who}: ${bank[Math.floor(r() * bank.length)]}`);
        if (r() < 0.12) lines.push('<Media omitted>'.replace(/^/, `${fmt(new Date(cur + 30e3))} - ${who}: `));
        cur += (who === 'Alex' ? 2 + r() * 40 : 1 + r() * 8) * 60e3;
        if (r() < 0.8) who = who === 'Alex' ? 'Sam' : 'Alex';
      }
      t += 864e5;
    }
    return lines.join('\n');
  }
})();
