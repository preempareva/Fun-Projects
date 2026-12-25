/* Reel Lab shipping pages: Schedule, Calendar, Results, Social manager, Brand deals, My projects. */
(function () {
  const { toast, esc, confirm } = window.FP;
  const S = () => Store.state;
  const V = App.views;
  const q = (root, sel) => root.querySelector(sel);
  const STATUS = ['idea', 'scripted', 'ready', 'scheduled', 'posted'];
  const KIND = { reel: 'Feed reel', trial: 'Trial reel (non-followers first)', carousel: 'Carousel', story: 'Story' };
  const kindOf = p => p.trial ? 'trial' : p.kind;
  function needsReapproval(p) { if (p.approved && App.sig(p) !== p.approvedSig) { p.approved = false; p.approvedSig = ''; return true; } return false; }
  function icsDate(day, time) { return day.replace(/-/g, '') + 'T' + (time || '19:00').replace(':', '') + '00'; }
  function ics(posts) {
    const esc2 = s => String(s || '').replace(/[\\,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Reel Lab//EN', ...posts.flatMap(p => ['BEGIN:VEVENT', `UID:${p.id}@reel-lab`, `DTSTAMP:${icsDate(App.iso(new Date()), '00:00')}`, `DTSTART:${icsDate(p.date, p.time)}`, `DURATION:PT15M`, `SUMMARY:${esc2('Post: ' + p.title)}`, `DESCRIPTION:${esc2(`${KIND[kindOf(p)]}\n\nCaption:\n${p.caption}`)}`, 'BEGIN:VALARM', 'TRIGGER:-PT10M', 'ACTION:DISPLAY', `DESCRIPTION:${esc2('Post now: ' + p.title)}`, 'END:VALARM', 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
  }

  /* ================= Schedule ================= */
  V.schedule = {
    title: 'Schedule',
    render(root) {
      const pre = App.current.scheduleProject && S().projects.find(p => p.id === App.current.scheduleProject); App.current.scheduleProject = null;
      const draw = () => {
        const list = S().posts.filter(p => p.date && p.status !== 'idea').sort((a, b) => (a.date + a.time) < (b.date + b.time) ? -1 : 1);
        const today = App.iso(new Date());
        // not posted yet, overdue ones included: a post planned for yesterday used to vanish from this page, so it could not be marked posted
        const upcoming = list.filter(p => p.status !== 'posted');
        const d = new Date(); d.setDate(d.getDate() + 1);
        root.innerHTML = `${App.head('Schedule', 'nothing posts without your yes', upcoming.some(p => !p.approved) ? 'Approve each post below. Changing the caption, video or time after your yes means approving again.' : 'Add your next post to the list.')}
          <div class="cols-3">
            <div class="list-item" style="border-color:var(--accent)"><b>By hand in Instagram · easiest</b><small>Post in the app. Reel Lab keeps your list, caption and video ready, and can remind you in your calendar.</small></div>
            <div class="list-item"><b>Planner export</b><small>Download approved posts as a calendar file (.ics with reminders) or a .csv to import into a planner app.</small></div>
            <div class="list-item"><b>Instagram direct · not here</b><small>Posting by itself needs Instagram's business API and a server that stays on. Reel Lab never posts for you.</small></div>
          </div>
          <form class="card" id="sc-form" style="margin-top:1rem"><h2>Add to your by-hand list</h2>
            <p class="tiny">Nothing posts without your yes. Every item asks for its own approval. Trial reels: max 20 a day, counting everything already in the queue.</p>
            <label for="sc-title">Title</label><input id="sc-title" required value="${esc(pre ? pre.name : '')}" placeholder="Reel: slow morning">
            <div class="mini">
              <div><label for="sc-proj">Video or carousel</label><select id="sc-proj"><option value="">None yet</option>${S().projects.map(p => `<option value="${p.id}" ${pre && pre.id === p.id ? 'selected' : ''}>${esc(p.name)} (${p.type})</option>`).join('')}</select></div>
              <div><label for="sc-kind">Type</label><select id="sc-kind">${Object.entries(KIND).map(([k, v]) => `<option value="${k}" ${pre && pre.type === 'carousel' && k === 'carousel' ? 'selected' : ''}>${v}</option>`).join('')}</select></div>
              <div><label for="sc-feed">Trial reels move to my feed</label><select id="sc-feed"><option value="ask">Only when I say so</option><option value="auto">If it beats my average</option></select></div>
            </div>
            <label for="sc-cap">Caption, exactly as it should post</label><textarea id="sc-cap" placeholder="I built the team I could not afford. Comment PLANNER for first access."></textarea>
            <div class="mini"><div><label for="sc-date">Day</label><input type="date" id="sc-date" required value="${App.iso(d)}"></div><div><label for="sc-time">Time</label><input type="time" id="sc-time" value="19:00"></div></div>
            <div class="row end"><button class="primary">Add to my list</button></div>
          </form>
          <div class="row" style="margin-top:1.2rem"><h2 style="margin:0">Your by-hand list</h2><span class="spacer"></span><button id="sc-ics">Calendar file (.ics)</button><button id="sc-csv">Planner .csv</button></div>
          <div style="margin-top:.6rem">${upcoming.map(p => `<div class="list-item" data-id="${p.id}"><div class="row"><b style="flex:1">${esc(p.title)}</b><span class="badge ${p.trial ? 'trial' : ''}">${esc(KIND[kindOf(p)])}</span><span class="badge ${p.date < today ? 'trial' : ''}">${p.date < today ? 'overdue · ' : ''}${App.fmtDay(p.date)} ${esc(p.time)}</span>${p.approved ? '<span class="badge good">approved</span>' : ''}</div>
            <textarea data-cap="${p.id}" style="min-height:3.5em;margin-top:.4rem" placeholder="Caption">${esc(p.caption)}</textarea>
            <div class="mini"><div><label>Day</label><input type="date" data-date="${p.id}" value="${p.date}"></div><div><label>Time</label><input type="time" data-time="${p.id}" value="${p.time}"></div></div>
            <div class="row" style="margin-top:.4rem"><label><input type="checkbox" data-ok="${p.id}" ${p.approved ? 'checked' : ''}> I approve this exact post</label><span class="spacer"></span><button class="ghost" data-copy="${p.id}" ${p.approved ? '' : 'disabled'}>Copy caption</button>${p.projectId ? `<button class="ghost" data-open="${p.projectId}">Open ${S().projects.find(x => x.id === p.projectId)?.type === 'carousel' ? 'carousel' : 'reel'}</button>` : ''}<button class="ghost" data-posted="${p.id}">Mark posted</button><button class="ghost" data-del="${p.id}">Remove</button></div></div>`).join('') || '<div class="empty">Nothing waiting. Add a post above.</div>'}</div>
          ${list.filter(p => p.status === 'posted').length ? `<details style="margin-top:1rem"><summary>Posted (${list.filter(p => p.status === 'posted').length})</summary>${list.filter(p => p.status === 'posted').map(p => `<div class="list-item"><b>${esc(p.title)}</b><small>${App.fmtDay(p.date)} · ${esc(KIND[kindOf(p)])}</small></div>`).join('')}</details>` : ''}`;
        q(root, '#sc-form').onsubmit = e => {
          e.preventDefault(); const v = id => q(root, '#' + id).value;
          const trial = v('sc-kind') === 'trial';
          if (trial && App.trialCount(v('sc-date')) >= 20) return toast('That day already has 20 trial reels. Pick another day.');
          App.addPost({ title: v('sc-title').trim(), kind: trial ? 'reel' : v('sc-kind'), trial, status: 'ready', date: v('sc-date'), time: v('sc-time') || '19:00', caption: v('sc-cap').trim(), projectId: v('sc-proj'), feed: v('sc-feed') });
          toast('Added. Approve it when you are happy with it.'); draw();
        };
        q(root, '#sc-ics').onclick = () => { const ok = upcoming.filter(p => p.approved); if (!ok.length) return toast('Approve at least one post first.'); App.saveFile('reel-lab-posts.ics', ics(ok), 'text/calendar'); };
        q(root, '#sc-csv').onclick = () => { const ok = upcoming.filter(p => p.approved); if (!ok.length) return toast('Approve at least one post first.'); App.saveFile('reel-lab-posts.csv', 'date,time,type,title,caption\n' + ok.map(p => [p.date, p.time, KIND[kindOf(p)], p.title, p.caption].map(x => `"${String(x).replace(/"/g, '""')}"`).join(',')).join('\n'), 'text/csv'); };
      };
      root.addEventListener('change', e => {
        const t = e.target, id = t.dataset.cap || t.dataset.date || t.dataset.time || t.dataset.ok; const p = S().posts.find(x => x.id === id); if (!p) return;
        if (t.dataset.cap != null) p.caption = t.value;
        if (t.dataset.date) { if (p.trial && App.trialCount(t.value, p.id) >= 20) { toast('That day already has 20 trial reels.'); t.value = p.date; return; } p.date = t.value; }
        if (t.dataset.time) p.time = t.value;
        if (t.dataset.ok) { p.approved = t.checked; p.approvedSig = t.checked ? App.sig(p) : ''; if (t.checked && (p.status === 'ready' || p.status === 'scripted')) p.status = 'scheduled'; if (!t.checked && p.status === 'scheduled') p.status = 'ready'; }
        else if (needsReapproval(p)) { if (p.status === 'scheduled') p.status = 'ready'; toast('Changed after your yes, so it needs your approval again.'); }
        Store.save(); draw();
      });
      root.addEventListener('click', e => {
        const b = e.target.closest('button'); if (!b) return; const p = S().posts.find(x => x.id === (b.dataset.copy || b.dataset.posted || b.dataset.del));
        if (b.dataset.copy && p) App.copy(p.caption, 'Caption copied. Paste it in Instagram.');
        if (b.dataset.posted && p) { if (!p.approved) return toast('Approve it first.'); p.status = 'posted'; Store.save(); draw(); }
        if (b.dataset.del && p) { S().posts = S().posts.filter(x => x !== p); Store.save(); draw(); }
        if (b.dataset.open) { const pr = S().projects.find(x => x.id === b.dataset.open); if (!pr) return toast('That project was deleted.'); if (pr.type === 'carousel') { App.current.carouselId = pr.id; App.go('carousel'); } else { App.current.projectId = pr.id; App.go('editor'); } }
      });
      draw();
    },
  };

  /* ================= Calendar ================= */
  V.calendar = {
    title: 'Calendar',
    render(root) {
      let month = App.current.calMonth || (() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); })();
      let filter = 'all', picked = null;
      const dlg = document.createElement('dialog'); dlg.className = 'post-dlg';
      const draw = () => {
        App.current.calMonth = month;
        const y = month.getFullYear(), m = month.getMonth(), first = new Date(y, m, 1), start = new Date(first); start.setDate(1 - ((first.getDay() + 6) % 7));
        const days = []; for (let i = 0; i < 42; i++) { const d = new Date(start); d.setDate(start.getDate() + i); days.push(d); }
        while (days.length > 35 && days[35].getMonth() !== m) days.splice(35);
        const show = p => filter === 'all' || (filter === 'trial' ? p.trial : !p.trial);
        const inMonth = S().posts.filter(p => p.date && App.parseDay(p.date).getMonth() === m && App.parseDay(p.date).getFullYear() === y);
        const count = s => inMonth.filter(p => p.status === s).length;
        const ideas = S().posts.filter(p => !p.date);
        const todayIso = App.iso(new Date());
        root.innerHTML = `<div class="row"><h1 class="title" style="margin:0">${month.toLocaleDateString(undefined, { month: 'long', year: 'numeric' })}</h1><span class="spacer"></span>
            <div class="chips">${[['all', 'All'], ['posts', 'Posts'], ['trial', 'Trial reels']].map(f => `<button class="chip ${filter === f[0] ? 'on' : ''}" data-f="${f[0]}">${f[1]}</button>`).join('')}</div>
            <span class="row" style="gap:.3rem;flex-wrap:nowrap"><button class="ghost icon" id="cal-prev" aria-label="Previous month">&lsaquo;</button><button id="cal-today">Today</button><button class="ghost icon" id="cal-next" aria-label="Next month">&rsaquo;</button></span></div>
          <p class="tiny">Drag an idea onto a day, or tap it and then tap a day. Tap a post to change its status, day or title.${picked ? ` <b>Moving "${esc(S().posts.find(p => p.id === picked)?.title || '')}": tap a day.</b> <button class="ghost" id="cal-cancel">Cancel</button>` : ''}</p>
          <div class="cal">
            <div class="month">${['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(d => `<div class="dow">${d}</div>`).join('')}
              ${days.map(d => { const iso = App.iso(d); const ps = S().posts.filter(p => p.date === iso && show(p)); return `<div class="day ${d.getMonth() !== m ? 'out' : ''} ${iso === todayIso ? 'today' : ''}" data-day="${iso}"><div class="dn"><span>${d.getDate()}</span><button data-add="${iso}" aria-label="Add idea on ${iso}">+</button></div>
                ${ps.map(p => `<button class="pchip s-${p.status} ${p.trial ? 'trial' : ''}" draggable="true" data-p="${p.id}" title="${esc(p.title)} (${p.status})">${esc(p.title)}</button>`).join('')}</div>`; }).join('')}</div>
            <div class="stack">
              <div class="card"><h2>Ideas</h2><form id="cal-new" class="row"><input id="cal-new-t" placeholder="New idea" style="flex:1"><button aria-label="Add idea">+</button></form>
                <div style="margin-top:.5rem">${ideas.map(p => `<button class="pchip s-${p.status} ${p.trial ? 'trial' : ''} ${picked === p.id ? 'on' : ''}" draggable="true" data-p="${p.id}" style="margin-bottom:.3rem">${esc(p.title)} <span class="badge">${p.kind === 'carousel' ? 'slides' : 'idea'}</span></button>`).join('') || '<p class="tiny">No ideas waiting.</p>'}</div>
                <div class="chips" style="margin-top:.6rem">${STATUS.map(s => `<span class="pchip s-${s}" style="width:auto;cursor:default">${s}</span>`).join('')}</div><p class="tiny">A red edge means trial reel.</p></div>
              <div class="card"><h2>This month</h2><div class="kpi-row" style="grid-template-columns:1fr 1fr"><div class="kpi"><b>${inMonth.length}</b><span>posts planned</span></div><div class="kpi"><b>${count('scripted')}</b><span>scripted</span></div><div class="kpi"><b>${count('ready')}</b><span>ready</span></div><div class="kpi"><b>${count('scheduled')}</b><span>scheduled</span></div><div class="kpi"><b>${count('posted')}</b><span>posted</span></div></div>
                <p class="tiny" style="margin-top:.6rem"><b>Next best move:</b> ${inMonth.some(p => p.status === 'scheduled' && !p.approved) ? 'approve your scheduled posts on the Schedule page.' : inMonth.some(p => p.status === 'idea') ? 'tap an idea to move it forward to scripted.' : 'drag an idea onto an empty day.'}</p></div>
              <div class="card"><h2>Recent projects</h2>${S().projects.slice(0, 4).map(p => `<a class="list-item" style="display:flex;gap:.5rem;align-items:center;text-decoration:none;color:inherit" href="#projects">${p.thumb ? `<img src="${p.thumb}" alt="" style="width:34px;height:44px;object-fit:cover;border-radius:6px">` : ''}<span>${esc(p.name)}</span></a>`).join('') || '<p class="tiny">None yet.</p>'}</div>
            </div>
          </div>`;
        root.appendChild(dlg);
        bind();
      };
      const move = (id, day) => { const p = S().posts.find(x => x.id === id); if (!p) return; if (p.trial && App.trialCount(day, p.id) >= 20) return toast('That day already has 20 trial reels.'); p.date = day; if (p.status === 'idea') p.status = 'scripted'; needsReapproval(p); Store.save(); };
      function bind() {
        q(root, '#cal-prev').onclick = () => { month = new Date(month.getFullYear(), month.getMonth() - 1, 1); draw(); };
        q(root, '#cal-next').onclick = () => { month = new Date(month.getFullYear(), month.getMonth() + 1, 1); draw(); };
        q(root, '#cal-today').onclick = () => { const d = new Date(); month = new Date(d.getFullYear(), d.getMonth(), 1); draw(); };
        const c = q(root, '#cal-cancel'); if (c) c.onclick = () => { picked = null; draw(); };
        q(root, '#cal-new').onsubmit = e => { e.preventDefault(); const t = q(root, '#cal-new-t').value.trim(); if (!t) return; App.addPost({ title: t, kind: App.suggestKind(t) }); draw(); };
        root.querySelectorAll('[draggable=true]').forEach(el => el.addEventListener('dragstart', e => e.dataTransfer.setData('text/plain', el.dataset.p)));
        root.querySelectorAll('.day').forEach(el => {
          el.addEventListener('dragover', e => { e.preventDefault(); el.classList.add('over'); });
          el.addEventListener('dragleave', () => el.classList.remove('over'));
          el.addEventListener('drop', e => { e.preventDefault(); el.classList.remove('over'); const id = e.dataTransfer.getData('text/plain'); if (id) { move(id, el.dataset.day); draw(); } });
        });
      }
      function openPost(p) {
        dlg.innerHTML = `<form method="dialog"><h2>Post</h2><label for="pd-t">Title</label><input id="pd-t" value="${esc(p.title)}">
          <label>Status</label><div class="chips">${STATUS.map(s => `<button type="button" class="chip ${p.status === s ? 'on' : ''}" data-s="${s}">${s}</button>`).join('')}</div>
          <div class="mini"><div><label for="pd-d">Day</label><input type="date" id="pd-d" value="${p.date}"></div><div><label for="pd-k">Type</label><select id="pd-k"><option value="reel" ${p.kind === 'reel' ? 'selected' : ''}>Reel</option><option value="carousel" ${p.kind === 'carousel' ? 'selected' : ''}>Carousel</option><option value="story" ${p.kind === 'story' ? 'selected' : ''}>Story</option></select></div></div>
          <label><input type="checkbox" id="pd-tr" ${p.trial ? 'checked' : ''}> Trial reel</label>
          ${p.note ? `<p class="tiny pre">${esc(p.note)}</p>` : ''}
          <div class="row end"><button type="button" class="danger" id="pd-del">Delete</button><button type="button" id="pd-move">Move to another day</button><button type="button" id="pd-script">Write the script</button><button class="primary" id="pd-ok">Done</button></div></form>`;
        let status = p.status;
        dlg.querySelectorAll('[data-s]').forEach(b => b.onclick = () => { status = b.dataset.s; dlg.querySelectorAll('[data-s]').forEach(x => x.classList.toggle('on', x === b)); });
        const commit = () => { p.title = dlg.querySelector('#pd-t').value.trim() || p.title; p.date = dlg.querySelector('#pd-d').value; p.kind = dlg.querySelector('#pd-k').value; p.trial = dlg.querySelector('#pd-tr').checked; p.status = !p.date && status !== 'idea' && status !== 'scripted' ? status : status; if (status === 'scheduled' && !p.approved) toast('Scheduled. Approve it on the Schedule page.'); needsReapproval(p); Store.save(); };
        dlg.querySelector('#pd-ok').onclick = e => { e.preventDefault(); if (p.trial && p.date && App.trialCount(dlg.querySelector('#pd-d').value, p.id) >= 20) return toast('That day already has 20 trial reels.'); commit(); dlg.close(); draw(); };
        dlg.querySelector('#pd-del').onclick = async () => { dlg.close(); if (await confirm(`Delete "${p.title}"?`, { ok: 'Delete', danger: true })) { S().posts = S().posts.filter(x => x !== p); Store.save(); draw(); } };
        dlg.querySelector('#pd-move').onclick = () => { commit(); dlg.close(); picked = p.id; draw(); };
        dlg.querySelector('#pd-script').onclick = () => { commit(); dlg.close(); App.current.ideaId = p.id; App.go('scripts'); };
        dlg.showModal();
      }
      root.addEventListener('click', e => {
        const b = e.target.closest('button'); const day = e.target.closest('.day');
        if (b && b.dataset.f) { filter = b.dataset.f; return draw(); }
        if (b && b.dataset.add) { if (picked) { move(picked, b.dataset.add); picked = null; return draw(); } return App.openIdea({ date: b.dataset.add }); }
        if (b && b.dataset.p) { const p = S().posts.find(x => x.id === b.dataset.p); if (!p) return; if (!p.date) { picked = picked === p.id ? null : p.id; return draw(); } return openPost(p); }
        if (day && picked && !b) { move(picked, day.dataset.day); picked = null; draw(); }
      });
      draw();
    },
  };

  /* ================= Results ================= */
  function scoreReel(reel) {
    const tl = Reel.timeline(reel), d = tl.length ? tl[tl.length - 1].end : 0, hook = (reel.moments[0] && reel.moments[0].text) || '';
    const parts = [];
    const hs = hook ? App.hookScore(hook) : 20; parts.push(['Hook strength', hs, 0.35, hook ? `"${hook}"` : 'no hook text on the first moment']);
    const len = d >= 6 && d <= 15 ? 100 : d <= 20 ? 75 : d <= 30 ? 55 : 30; parts.push(['Length', len, 0.15, `${d.toFixed(1)}s (7 to 15s keeps most people to the end)`]);
    const open = tl[0] ? tl[0].end - tl[0].start : 0; const os = open >= 0.7 && open <= 2.2 ? 100 : open < 0.7 ? 60 : 50; parts.push(['First cut', os, 0.1, `${open.toFixed(1)}s before the first change`]);
    const wps = tl.map(s => (s.m.text || '').split(/\s+/).filter(Boolean).length / Math.max(0.3, s.end - s.start)); const worst = Math.max(0, ...wps);
    parts.push(['Readability', worst <= 2.5 ? 100 : worst <= 3.5 ? 75 : 45, 0.15, `${worst.toFixed(1)} words a second at most`]);
    const bank = S().hooks.map(h => h.text.toLowerCase()); const words = new Set(hook.toLowerCase().split(/\W+/).filter(w => w.length > 3));
    const overlap = bank.length ? Math.max(0, ...bank.map(b => b.split(/\W+/).filter(w => words.has(w)).length)) : 0;
    parts.push(['Fits your hook bank', bank.length ? Math.min(100, 50 + overlap * 20) : 50, 0.1, bank.length ? `${overlap} words shared with your best hooks` : 'add hooks to your bank to judge this']);
    const top = S().stats.slice().sort((a, b) => b.views - a.views).slice(0, 3); const kindWin = top.filter(s => s.kind === 'reel').length;
    parts.push(['Your past numbers', top.length ? 50 + kindWin * 15 : 50, 0.15, top.length ? `${kindWin} of your top 3 posts were reels` : 'add your stats below to use them']);
    const score = Math.round(parts.reduce((a, p) => a + p[1] * p[2], 0));
    return { score, parts };
  }
  V.results = {
    title: 'Results',
    render(root) {
      const reels = S().projects.filter(p => p.type === 'reel' && p.data.moments.length);
      const p = S().projects.find(x => x.id === App.current.projectId && x.type === 'reel') || reels[0];
      const list = p ? (S().versions[p.id] || []) : [];
      // engagement = everything people did, over views; shown only when views are known
      const engaged = s => s.views ? ((s.likes + s.comments + (s.saves || 0) + (s.shares || 0)) / s.views * 100).toFixed(1) + '%' : '-';
      const draw = (out = '') => {
        const stats = S().stats;
        // posted posts with no numbers yet (e.g. the real grid posts from the profile snapshot)
        const unlogged = S().posts.filter(x => x.status === 'posted' && !stats.some(s => s.postId === x.id)).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
        root.innerHTML = `<h1 class="title">Results</h1><p class="lede">Each version gets a score out of 100 with the reasons: hook strength, length, readability, fit with your hook bank, and what your own numbers say about similar posts. It is an estimate, not a prediction. Nobody can know how a reel will do before it is posted; use it to choose which versions to test first.</p>
          ${p ? `<div class="row" style="margin:.8rem 0"><select id="r-proj" style="width:auto">${reels.map(x => `<option value="${x.id}" ${x.id === p.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select><button class="primary" id="r-score">Score all versions</button><button id="r-win">Select the winner</button><button id="r-top3">Select top 3</button><button id="r-sort">Sort the strip by score</button></div>
            <div id="r-list">${list.length ? list.map(v => `<div class="list-item"><div class="row"><b style="flex:1">${esc(v.name)}${v.selected ? ' · selected' : ''}</b>${v.score != null ? `<span class="score">${v.score}</span>` : ''}</div><small>${esc(v.hook || '')}</small>${v.why ? `<div class="tiny pre">${esc(v.why)}</div>` : ''}</div>`).join('') : '<div class="empty">No versions yet. <a href="#versions">Make versions</a> of this reel.</div>'}</div>` : '<div class="empty">Make a reel and its versions first. <a href="#create">Start here</a>.</div>'}
          <p class="tiny" id="r-msg">${esc(out)}</p>
          <div class="cols" style="margin-top:1.4rem">
            <div class="card"><h2>Your reels, by the numbers</h2><p class="tiny">Instagram does not share stats with web pages. Type them from Insights, or paste a CSV export from your planner (title, date, views, likes, comments, saves, shares).</p>
              <form id="st-form" class="mini">${unlogged.length ? `<div style="grid-column:1/-1"><label for="st-post">Numbers for a post you made</label><select id="st-post"><option value="">Pick a posted post (or type a title below)</option>${unlogged.map(x => `<option value="${x.id}">${esc(x.title)}${x.date ? ' · ' + esc(App.fmtDay(x.date)) : ''}</option>`).join('')}</select></div>` : ''}<div style="grid-column:1/-1"><label for="st-t">Title or hook</label><input id="st-t" required></div><div><label for="st-v">Views</label><input id="st-v" inputmode="numeric" required></div><div><label for="st-l">Likes</label><input id="st-l" inputmode="numeric"></div><div><label for="st-c">Comments</label><input id="st-c" inputmode="numeric"></div><div><label for="st-s">Saves</label><input id="st-s" inputmode="numeric"></div><div><label for="st-sh">Shares</label><input id="st-sh" inputmode="numeric"></div><div><label for="st-k">Type</label><select id="st-k"><option value="reel">Reel</option><option value="carousel">Carousel</option></select></div><div style="align-self:end"><button class="primary">Add</button></div></form>
              <details style="margin-top:.6rem"><summary>Paste a CSV</summary><textarea id="st-csv" placeholder="title,date,views,likes,comments,saves,shares"></textarea><button id="st-import">Import</button></details>
              ${stats.length ? `<div class="scroll-x" style="margin-top:.6rem"><table class="st-table" style="width:100%;font-size:.85rem;border-collapse:collapse"><tr><th align="left">Post</th><th>Views</th><th>Likes</th><th>Comments</th><th>Saves</th><th title="(likes + comments + saves + shares) / views">Engaged</th><th></th></tr>${stats.slice().sort((a, b) => b.views - a.views).map(s => `<tr><td>${esc(s.title)}${s.date ? `<br><small class="tiny">${esc(App.fmtDay(s.date))}</small>` : ''}</td><td align="center">${App.short(s.views)}</td><td align="center">${App.short(s.likes)}</td><td align="center">${App.short(s.comments)}</td><td align="center">${App.short(s.saves)}</td><td align="center">${engaged(s)}</td><td><button class="ghost" data-sdel="${s.id}" aria-label="Remove ${esc(s.title)}">&times;</button></td></tr>`).join('')}</table></div>` : `<p class="tiny" id="st-empty" style="margin-top:.6rem">No numbers yet.${unlogged.length ? ` ${unlogged.length} posted post${unlogged.length === 1 ? ' is' : 's are'} waiting: pick one above and copy its views and likes from Instagram Insights.` : ''}</p>`}</div>
            <div class="card"><h2>What works so far</h2><p class="tiny">Compares your top and bottom posts and says what to repeat. The same analysis feeds new versions and hooks.</p><button class="primary" id="st-an">Analyse my stats</button><div class="pre tiny" id="st-out" style="margin-top:.6rem"></div></div>
          </div>`;
        bind();
      };
      function bind() {
        const on = (s, fn, ev = 'click') => { const el = q(root, s); if (el) el.addEventListener(ev, fn); };
        on('#r-proj', e => { App.current.projectId = e.target.value; App.route(); }, 'change');
        on('#r-score', async () => {
          if (!list.length) return toast('Make versions first.');
          list.forEach(v => { const r = scoreReel(App.applyVersion(p.data, v)); v.score = r.score; v.why = r.parts.map(x => `${x[0]}: ${Math.round(x[1])} (${x[3]})`).join('\n'); });
          Store.save(); draw('Scored. Turn on AI to add a one-line reason per version.');
          if (AI.enabled) {
            const r = await App.ask(`Score these trial reel versions for scroll-stopping power (0-100) and give one short reason each. Versions: ${list.map((v, i) => `${i + 1}. hook "${v.hook}", look ${v.look}, text ${v.textStyle}, built-in score ${v.score}`).join('; ')}. Return JSON {"scores":[{"score":number,"reason":string}]}`, () => null);
            if (r.data && Array.isArray(r.data.scores)) { list.forEach((v, i) => { const x = r.data.scores[i]; if (x && typeof x.score === 'number') { v.score = Math.round((v.score + Math.max(0, Math.min(100, x.score))) / 2); v.why = 'AI: ' + String(x.reason || '') + '\n' + v.why; } }); Store.save(); draw('Scored with the built-in checks and ' + AI.providerLabel + ' (averaged).'); }
          }
        });
        const select = n => { if (!list.some(v => v.score != null)) return toast('Score them first.'); const top = list.slice().sort((a, b) => (b.score || 0) - (a.score || 0)).slice(0, n); list.forEach(v => { v.selected = top.includes(v); }); Store.save(); draw(`Selected ${n === 1 ? 'the winner' : 'the top ' + n}. Schedule them from Versions.`); };
        on('#r-win', () => select(1)); on('#r-top3', () => select(3));
        on('#r-sort', () => { if (!list.some(v => v.score != null)) return toast('Score them first.'); list.sort((a, b) => (b.score || 0) - (a.score || 0)); Store.save(); draw('Sorted. The Versions strip follows this order.'); });
        on('#st-post', e => {
          const p2 = S().posts.find(x => x.id === e.target.value); if (!p2) return;
          q(root, '#st-t').value = p2.title; q(root, '#st-k').value = p2.kind === 'carousel' ? 'carousel' : 'reel'; q(root, '#st-v').focus();
        }, 'change');
        on('#st-form', e => {
          e.preventDefault(); const v = id => q(root, '#' + id).value;
          const pick = q(root, '#st-post') && S().posts.find(x => x.id === q(root, '#st-post').value);
          const rec = { id: Store.uid(), title: v('st-t').trim(), date: pick && pick.date ? pick.date : App.iso(new Date()), views: App.num(v('st-v')), likes: App.num(v('st-l')), comments: App.num(v('st-c')), saves: App.num(v('st-s')), shares: App.num(v('st-sh')), kind: v('st-k') };
          if (pick) rec.postId = pick.id;
          if (rec.likes > rec.views && rec.views) toast('Likes are higher than views. Check the numbers if that looks wrong.', 4000);
          S().stats.push(rec); Store.save(); draw('Added "' + rec.title + '".');
        }, 'submit');
        on('#st-import', () => {
          const lines = q(root, '#st-csv').value.trim().split(/\r?\n/).filter(Boolean); if (!lines.length) return;
          const split = l => (l.match(/("([^"]|"")*"|[^,]*)(,|$)/g) || []).map(c => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"').trim());
          const head = split(lines[0]).map(h => h.toLowerCase()); const hasHead = head.includes('views') || head.includes('title');
          const idx = k => hasHead ? head.findIndex(h => h.includes(k)) : ['title', 'date', 'views', 'likes', 'comments', 'saves', 'shares'].indexOf(k);
          let n = 0; (hasHead ? lines.slice(1) : lines).forEach(l => { const c = split(l); const t = c[idx('title')]; if (!t) return; S().stats.push({ id: Store.uid(), title: t, date: c[idx('date')] || '', views: App.num(c[idx('views')]), likes: App.num(c[idx('likes')]), comments: App.num(c[idx('comment')]), saves: App.num(c[idx('save')]), shares: App.num(c[idx('share')]), kind: /carousel/i.test(l) ? 'carousel' : 'reel' }); n++; });
          Store.save(); draw(); toast(`${n} posts imported.`);
        });
        root.querySelectorAll('[data-sdel]').forEach(b => b.onclick = () => { S().stats = S().stats.filter(s => s.id !== b.dataset.sdel); Store.save(); draw(); });
        on('#st-an', async () => {
          const st = S().stats.slice().sort((a, b) => b.views - a.views); if (st.length < 3) return toast('Add at least 3 posts first.');
          const third = Math.max(1, Math.floor(st.length / 3)), top = st.slice(0, third), bot = st.slice(-third);
          const avg = (a, f) => a.reduce((s, x) => s + f(x), 0) / a.length;
          const words = x => x.title.split(/\s+/).length, saveRate = x => x.views ? x.saves / x.views * 100 : 0, comRate = x => x.views ? x.comments / x.views * 100 : 0;
          const fb = () => [`Top ${top.length}: average ${App.short(avg(top, x => x.views))} views. Bottom ${bot.length}: ${App.short(avg(bot, x => x.views))}.`,
            `Hook length: top posts use ${avg(top, words).toFixed(1)} words, bottom ${avg(bot, words).toFixed(1)}.`,
            `Personal "I/my" openers: ${top.filter(x => /^(i|my)\b/i.test(x.title)).length} of top vs ${bot.filter(x => /^(i|my)\b/i.test(x.title)).length} of bottom.`,
            `Numbers in the hook: ${top.filter(x => /\d/.test(x.title)).length} of top vs ${bot.filter(x => /\d/.test(x.title)).length} of bottom.`,
            `Save rate: ${avg(top, saveRate).toFixed(2)}% top vs ${avg(bot, saveRate).toFixed(2)}% bottom. Comment rate: ${avg(top, comRate).toFixed(2)}% vs ${avg(bot, comRate).toFixed(2)}%.`,
            `Repeat: "${top[0].title}". Retire the shape of "${bot[bot.length - 1].title}".`].join('\n');
          q(root, '#st-out').textContent = 'Analysing...';
          const r = await App.ask(`My posts, best first:\n${st.map(x => `- "${x.title}" ${x.kind}: ${x.views} views, ${x.likes} likes, ${x.comments} comments, ${x.saves} saves`).join('\n')}\nCompare top and bottom. In at most 8 short lines: what to repeat, what to stop, and 3 new hooks that follow the winners. Plain text.`, fb, { text: true, maxTokens: 700 });
          q(root, '#st-out').textContent = String(r.data).trim() + '\n' + App.who(r);
        });
      }
      draw();
    },
  };

  /* ================= Social manager ================= */
  function offlineReply(c) {
    const b = S().brain, cta = b.cta, t = c.toLowerCase();
    if (cta && t.includes(cta.toLowerCase())) return `Sent! Check your DMs${b.name ? ` - ${b.name}` : ''}. Tell me what you build with it.`;
    if (/\?/.test(c) && /(how|what|which|where|when|why|can|do you)/.test(t)) return `Good question. Short answer: start small and batch it. I made a full breakdown${cta ? `: comment ${cta} and I will send it` : ' - it is pinned on my profile'}.`;
    if (/(love|amazing|great|thank|so good|obsessed|helpful|needed this)/.test(t)) return `This made my day, thank you. What would you like to see next?`;
    if (/(scam|fake|bad|hate|terrible|cringe|useless)/.test(t)) return `Fair to be sceptical. Here is exactly how it works, no fluff - happy to answer anything specific.`;
    return `Thank you for watching. Which part was most useful for you?`;
  }
  V.social = {
    title: 'Comments and DMs',
    render(root) {
      const today = App.iso(new Date());
      const queue = S().posts.filter(p => p.date >= today && p.status !== 'posted' && p.status !== 'idea').sort((a, b) => (a.date + a.time) < (b.date + b.time) ? -1 : 1);
      root.innerHTML = `${App.head('Social media manager', 'your queue and comment replies, always with your approval')}
        <div class="move"><b>Honest limit:</b> Reel Lab prepares everything and drafts replies. It does not send DMs, comment or post by itself. You approve, then you send or schedule.</div>
        <div class="cols">
          <div class="card"><h2>Your queue</h2>${queue.map(p => `<a class="list-item" style="display:block;text-decoration:none;color:inherit" href="#schedule"><b>${esc(p.title)}</b><small>${App.fmtDay(p.date)} · ${p.status}${p.trial ? ' · trial reel' : ''}${p.approved ? ' · approved' : ''}</small></a>`).join('') || '<div class="empty">Nothing queued. Plan posts in Calendar.</div>'}</div>
          <div class="card"><h2>Draft a comment reply</h2><p class="tiny">Paste a comment. You get a warm draft in your voice: edit it, approve it, copy it. Nothing is sent from here.</p>
            <textarea id="so-c" placeholder="Paste the comment here..."></textarea>
            <button class="primary" id="so-go" style="margin:.5rem 0">Draft my reply</button>
            <textarea id="so-r" placeholder="Your draft reply appears here. Edit it freely."></textarea>
            <div class="row" style="margin-top:.4rem"><label><input type="checkbox" id="so-ok"> I approve this exact reply</label><span class="spacer"></span><button id="so-copy" disabled>Copy approved reply</button></div>
            <p class="tiny" id="so-msg">Tick the approval box to copy.</p>
            <h3 style="margin-top:1rem">Reply to everyone who commented your word</h3><p class="tiny">A DM you can paste to each person. Add your link.</p>
            <div class="row"><input id="so-link" placeholder="https://your-link" style="flex:1"><button id="so-dm">Write the DM</button></div><textarea id="so-dmt" style="margin-top:.4rem" readonly></textarea></div>
        </div>`;
      const ok = q(root, '#so-ok'), copyB = q(root, '#so-copy'), rep = q(root, '#so-r');
      q(root, '#so-go').onclick = async () => {
        const c = q(root, '#so-c').value.trim(); if (!c) return toast('Paste a comment first.');
        q(root, '#so-msg').textContent = 'Drafting...';
        const r = await App.ask(`Write a reply to this Instagram comment, in my voice, under 220 characters, warm, no emojis unless the comment uses them: "${c}". If they used my comment word, say the DM is on its way.`, () => offlineReply(c), { text: true, maxTokens: 200 });
        rep.value = String(r.data).trim().replace(/^"|"$/g, ''); ok.checked = false; copyB.disabled = true; q(root, '#so-msg').textContent = App.who(r) + ' Edit it, then tick the box.';
      };
      rep.oninput = () => { ok.checked = false; copyB.disabled = true; };
      ok.onchange = () => { copyB.disabled = !ok.checked || !rep.value.trim(); };
      copyB.onclick = () => App.copy(rep.value, 'Reply copied. Paste it under the comment.');
      q(root, '#so-dm').onclick = () => { const link = q(root, '#so-link').value.trim(); const b = S().brain; q(root, '#so-dmt').value = `Hey! Thanks for commenting${b.cta ? ' ' + b.cta : ''} ${'\u2014'} here it is: ${link || '[your link]'}\n\nIf you get stuck, reply here and I will help.${b.name ? `\n${b.name}` : ''}`; };
    },
  };

  /* ================= Brand deals ================= */
  const BSTAT = ['idea', 'pitched', 'talking', 'won', 'lost'];
  V.brands = {
    title: 'Brand deals',
    render(root) {
      const b = S().brain;
      const followers = App.num(b.followers), st = S().stats, avgViews = st.length ? st.reduce((a, x) => a + x.views, 0) / st.length : 0;
      const eng = st.length ? st.reduce((a, x) => a + (x.likes + x.comments) / Math.max(1, x.views), 0) / st.length : 0;
      const base = Math.max(followers * 0.01, avgViews * 0.012), mult = eng > 0.06 ? 1.3 : eng > 0.03 ? 1.1 : 1;
      const rate = k => base ? `$${Math.round(base * k * mult * 0.8 / 10) * 10}-${Math.round(base * k * mult * 1.3 / 10) * 10}` : 'add followers in Your profile';
      const draw = (out = {}) => {
        root.innerHTML = `${App.head('Brand deals', 'find brands, pitch them, track every deal', 'Find brands or draft a pitch. Nothing is ever sent without your approval of the exact text.')}
          <div class="cols">
            <div class="card"><h2>Find brands</h2><p class="tiny">Ideas that fit your niche (${esc(b.niche || 'set it in Your profile')}). ${AI.enabled ? 'Your AI suggests real brands; check each one yourself.' : 'Without AI you get categories to look for.'}</p>
              <button class="primary" id="bd-find">Find brands</button><div id="bd-found" style="margin-top:.6rem">${(out.found || []).map((x, i) => `<div class="list-item"><b>${esc(x.name)}</b><small>${esc(x.category || '')} · ${esc(x.why || '')}</small><button style="margin-top:.3rem" data-addb="${i}">Add to my list</button></div>`).join('')}</div>
              <form id="bd-form" class="row" style="margin-top:.8rem"><input id="bd-name" placeholder="Add a brand yourself" style="flex:1"><button>Add</button></form>
              <h3 style="margin-top:1rem">Rough rate guide</h3><p class="tiny">From your followers${st.length ? ' and average views' : ''}${eng ? ` and ${(eng * 100).toFixed(1)}% engagement` : ''}. A starting point for your own number, not a market price.</p>
              <div class="kpi-row"><div class="kpi"><b>${rate(1)}</b><span>one reel</span></div><div class="kpi"><b>${rate(0.8)}</b><span>one carousel</span></div><div class="kpi"><b>${rate(0.35)}</b><span>one story</span></div></div></div>
            <div class="card"><h2>Your brands</h2>${S().brands.map(x => `<div class="list-item"><div class="row"><b style="flex:1">${esc(x.name)}</b><select data-bs="${x.id}" style="width:auto">${BSTAT.map(s => `<option ${x.status === s ? 'selected' : ''}>${s}</option>`).join('')}</select></div>
                <div class="mini"><div><label>Contact email</label><input data-be="${x.id}" value="${esc(x.contact || '')}"></div><div><label>Notes</label><input data-bn="${x.id}" value="${esc(x.notes || '')}"></div></div>
                <div class="row" style="margin-top:.3rem"><button data-pitch="${x.id}">Draft a pitch</button><button class="ghost" data-bdel="${x.id}">Remove</button></div></div>`).join('') || '<div class="empty">No brands yet.</div>'}
              <div class="chips" style="margin-top:.6rem">${BSTAT.map(s => `<span class="badge">${s}: ${S().brands.filter(x => x.status === s).length}</span>`).join('')}</div></div>
          </div>
          <div class="card ${out.pitchFor ? '' : 'hidden'}" id="bd-pitch" style="margin-top:1rem"><h2>Pitch for ${esc(out.pitchFor ? out.pitchFor.name : '')}</h2>
            <textarea id="bd-text" style="min-height:12em"></textarea>
            <div class="row"><label><input type="checkbox" id="bd-ok"> I approve this exact text</label><span class="spacer"></span><button id="bd-copy" disabled>Copy pitch</button><button id="bd-sent" disabled>I sent it: mark pitched</button></div>
            <p class="tiny" id="bd-to"></p></div>`;
        bind(out);
      };
      function bind(out) {
        q(root, '#bd-find').onclick = async () => {
          const niche = b.niche || 'lifestyle';
          const fb = () => ({ brands: [['A note-taking or planning app', 'software'], ['A camera or phone-accessory maker', 'gear'], ['A coffee or tea brand', 'food and drink'], ['An online course platform', 'education'], ['A desk or chair brand', 'home office'], ['A budgeting app', 'money']].map(([name, category]) => ({ name, category, why: `fits ${niche}` })) });
          const r = await App.ask(`Suggest 6 brands that sponsor creators in "${niche}" with an audience of ${b.audience || 'young adults'} and about ${b.followers || 'a few thousand'} followers. Prefer brands known to work with small creators. Return JSON {"brands":[{"name":string,"category":string,"why":string}]}`, fb);
          const found = (r.data && Array.isArray(r.data.brands) ? r.data.brands : fb().brands).slice(0, 8).map(x => ({ name: String(x.name || ''), category: String(x.category || ''), why: String(x.why || '') })).filter(x => x.name);
          draw({ found }); toast(App.who(r));
          root.querySelectorAll('[data-addb]').forEach(btn => btn.onclick = () => { const x = found[+btn.dataset.addb]; S().brands.push({ id: Store.uid(), name: x.name, category: x.category, contact: '', status: 'idea', notes: x.why, updated: Date.now() }); Store.save(); draw({ found }); });
        };
        q(root, '#bd-form').onsubmit = e => { e.preventDefault(); const n = q(root, '#bd-name').value.trim(); if (!n) return; S().brands.push({ id: Store.uid(), name: n, category: '', contact: '', status: 'idea', notes: '', updated: Date.now() }); Store.save(); draw(); };
        root.querySelectorAll('[data-bs],[data-be],[data-bn]').forEach(el => el.onchange = () => { const x = S().brands.find(y => y.id === (el.dataset.bs || el.dataset.be || el.dataset.bn)); if (el.dataset.bs) x.status = el.value; if (el.dataset.be) x.contact = el.value.trim(); if (el.dataset.bn) x.notes = el.value; x.updated = Date.now(); Store.save(); });
        root.querySelectorAll('[data-bdel]').forEach(el => el.onclick = () => { S().brands = S().brands.filter(y => y.id !== el.dataset.bdel); Store.save(); draw(); });
        root.querySelectorAll('[data-pitch]').forEach(el => el.onclick = async () => {
          const x = S().brands.find(y => y.id === el.dataset.pitch);
          const fb = () => `Subject: ${b.name || 'Creator'} x ${x.name}\n\nHi ${x.name} team,\n\nI'm ${b.name || '[your name]'}${b.handle ? ` (${b.handle})` : ''}. I make ${b.niche || 'short videos'} for ${b.audience || 'my audience'}${followers ? `, ${App.short(followers)} followers` : ''}${avgViews ? ` and about ${App.short(avgViews)} views a reel` : ''}.\n\n${b.proof.length ? 'A bit of proof: ' + b.proof.join('; ') + '.\n\n' : ''}I'd love to show how ${x.name} fits into my day in one reel and a story. I can send a short concept this week.\n\nThanks,\n${b.name || '[your name]'}`;
          draw({ pitchFor: x }); q(root, '#bd-text').value = 'Writing...';
          const r = await App.ask(`Write a short, specific pitch email from me to ${x.name}${x.category ? ' (' + x.category + ')' : ''}. My numbers: ${followers || '?'} followers, ${avgViews ? Math.round(avgViews) : '?'} average views. Include a subject line, one concrete content idea, and no exaggeration. Under 160 words. Plain text.`, fb, { text: true, maxTokens: 500 });
          const ta = q(root, '#bd-text'), ok = q(root, '#bd-ok'), cp = q(root, '#bd-copy'), sent = q(root, '#bd-sent');
          ta.value = String(r.data).trim();
          q(root, '#bd-to').textContent = (x.contact ? `Send to ${x.contact} from your own email. ` : 'Add a contact email in the list. ') + App.who(r);
          ta.oninput = () => { ok.checked = false; cp.disabled = sent.disabled = true; };
          ok.onchange = () => { cp.disabled = sent.disabled = !ok.checked; };
          cp.onclick = () => App.copy(ta.value, 'Pitch copied. Paste it into your email.');
          sent.onclick = () => { x.status = 'pitched'; x.draft = ta.value; x.updated = Date.now(); Store.save(); toast('Marked as pitched.'); draw(); };
          q(root, '#bd-pitch').scrollIntoView({ behavior: 'smooth' });
        });
      }
      draw();
    },
  };

  /* ================= My projects ================= */
  V.projects = {
    title: 'My projects',
    render(root) {
      let filter = 'all', search = '', renaming = null;
      const draw = () => {
        const list = S().projects.filter(p => (filter === 'all' || p.type === filter) && p.name.toLowerCase().includes(search.toLowerCase()));
        root.innerHTML = `<h1 class="title">My projects</h1><p class="lede">Everything you make is saved in this browser. Reels and carousels both live here; save a video or slides from a project to keep the files.</p>
          <div class="row" style="margin:.8rem 0"><div class="chips">${[['all', 'All'], ['reel', 'Reels'], ['carousel', 'Carousels']].map(f => `<button class="chip ${filter === f[0] ? 'on' : ''}" data-f="${f[0]}">${f[1]}</button>`).join('')}</div><input id="pj-s" placeholder="Search by name" value="${esc(search)}" style="max-width:260px"><span class="spacer"></span><a class="btn primary" href="#create">+ New</a></div>
          <div class="pgrid">${list.map(p => `<div class="proj">${p.thumb ? `<img src="${p.thumb}" alt="">` : '<div style="aspect-ratio:4/5;background:var(--chip);display:grid;place-items:center" class="tiny">no preview yet</div>'}<div class="b">
            ${renaming === p.id ? `<form data-rf="${p.id}" class="row"><input value="${esc(p.name)}" aria-label="New name" style="flex:1"><button>Save</button></form>` : `<b>${esc(p.name)}</b>`}
            <small class="tiny">${p.type === 'reel' ? `${p.data.moments.length} moments` : `${p.data.slides.length} slides`} · ${new Date(p.updated).toLocaleDateString(undefined, { day: 'numeric', month: 'short' })}</small>
            <div class="row" style="margin-top:.3rem"><button data-open="${p.id}">Open</button><button class="ghost" data-ren="${p.id}">Rename</button><button class="ghost" data-del="${p.id}">Delete</button></div></div></div>`).join('') || '<div class="empty" style="grid-column:1/-1">No projects yet. <a href="#create">Make one</a>.</div>'}</div>`;
        const s = q(root, '#pj-s'); s.oninput = e => { search = e.target.value; const pos = e.target.selectionStart; draw(); const n = q(root, '#pj-s'); n.focus(); n.setSelectionRange(pos, pos); };
        root.querySelectorAll('[data-rf]').forEach(f => { const i = f.querySelector('input'); i.focus(); i.select(); f.onsubmit = e => { e.preventDefault(); const p = S().projects.find(x => x.id === f.dataset.rf); p.name = i.value.trim() || p.name; Store.save(); renaming = null; draw(); }; });
      };
      root.addEventListener('click', async e => {
        const b = e.target.closest('button'); if (!b) return;
        if (b.dataset.f) { filter = b.dataset.f; draw(); }
        const p = S().projects.find(x => x.id === (b.dataset.open || b.dataset.ren || b.dataset.del)); if (!p) return;
        if (b.dataset.open) { if (p.type === 'carousel') { App.current.carouselId = p.id; App.go('carousel'); } else { App.current.projectId = p.id; App.go('editor'); } }
        if (b.dataset.ren) { renaming = p.id; draw(); }
        if (b.dataset.del && await confirm(`Delete "${p.name}"? Files you saved from it are not affected.`, { ok: 'Delete', danger: true })) { S().projects = S().projects.filter(x => x !== p); delete S().versions[p.id]; Store.save(); draw(); }
      });
      draw();
    },
  };
})();
