/* Reel Lab planning pages: Home, Brain, Strategist, Scriptwriter, Hook bank. */
(function () {
  const { toast, esc, confirm } = window.FP;
  const S = () => Store.state;
  const V = App.views;
  const q = (root, sel) => root.querySelector(sel);

  /* ================= hooks: scoring and built-in writers ================= */
  const STYLES = { curiosity: 'Curiosity', pov: 'POV', list: 'List / number', story: 'Story', challenge: 'Ask the viewer', identity: 'Identity', contrast: 'Contrast' };
  function hookScore(t) {
    const s = String(t).trim(), words = s.split(/\s+/).filter(Boolean).length;
    let sc = 50;
    sc += words >= 4 && words <= 9 ? 18 : words <= 12 ? 6 : -12;
    if (/^(i|pov|stop|this|nobody|how|why|what|the|my|you|\d)/i.test(s)) sc += 8;
    if (/\d/.test(s)) sc += 7;
    if (/\byou(r)?\b/i.test(s)) sc += 5;
    if (/\?$/.test(s)) sc += 3;
    if (/(hey guys|so today|in this video|welcome back|let me show)/i.test(s)) sc -= 25;
    if (s.length > 80) sc -= 10;
    return Math.max(5, Math.min(99, sc));
  }
  function guessStyle(t) {
    if (/^pov/i.test(t)) return 'pov'; if (/\d/.test(t)) return 'list'; if (/\?$/.test(t)) return 'challenge';
    if (/^(i |i'm|my )/i.test(t)) return 'identity'; if (/(vs|instead|but|not)/i.test(t)) return 'contrast'; if (/(nobody|secret|wait|until)/i.test(t)) return 'curiosity';
    return 'story';
  }
  function addHook(text, source = 'you', style) {
    text = String(text).trim(); if (!text || S().hooks.some(h => h.text.toLowerCase() === text.toLowerCase())) return null;
    const h = { id: Store.uid(), text, style: style || guessStyle(text), source, used: 0, created: Date.now() };
    S().hooks.unshift(h); Store.save(); return h;
  }
  App.addHook = addHook; App.hookScore = hookScore;

  /* ================= Home ================= */
  // Posting rhythm: built only from the dates of posts marked "posted" (real grid dates for the loaded profile),
  // plus dated plans ahead. No views or likes are guessed. The weekly goal is the one setting it adds.
  function rhythmCard(today) {
    const posts = S().posts, goal = +S().goal || 0;
    const r = ReelPacks.postingRhythm(posts.filter(p => p.status === 'posted').map(p => p.date), posts.filter(p => p.status !== 'posted').map(p => p.date), today);
    const ago = n => n === 0 ? 'today' : n === 1 ? 'yesterday' : n + ' days ago';
    const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
    const fmtW = s => App.parseDay(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
    const cells = r.weeks.map(w => {
      const lvl = w.posted ? Math.min(3, w.posted) : 0;
      const tip = `Week of ${fmtW(w.start)}: ${w.posted ? plural(w.posted, 'post') : 'no posts'}${w.planned ? ', ' + w.planned + ' planned' : ''}`;
      return `<i class="rh-c l${lvl}${w.planned && !w.posted ? ' plan' : ''}${w.current ? ' now' : ''}${w.future ? ' fut' : ''}" title="${tip}"></i>`;
    }).join('');
    const goalSel = `<label class="tiny rh-goal">Goal <select id="rh-goal" aria-label="Posts a week goal">${[0, 1, 2, 3, 4, 5, 7].map(n => `<option value="${n}" ${n === goal ? 'selected' : ''}>${n ? n + ' a week' : 'none'}</option>`).join('')}</select></label>`;
    if (!r.count && !r.weeks.some(w => w.planned)) {
      return `<div class="card rhythm" id="rhythm"><div class="row"><h2 style="margin:0">Posting rhythm</h2><span class="spacer"></span>${goalSel}</div><p class="tiny">Mark a post as posted in Calendar (or load your Instagram profile in Your profile) to see how often you post.</p></div>`;
    }
    const tw = r.thisWeek, done = tw.posted + tw.planned;
    const facts = [
      r.last ? `Last post <b>${ago(r.daysSince)}</b> (${fmtW(r.last)})` : 'No posts yet',
      `<b>${r.in90}</b> in the last 90 days`,
      r.medianGap != null ? `usually <b>${plural(r.medianGap, 'day')}</b> between posts` : '',
      r.longestGap != null ? `longest gap ${plural(r.longestGap, 'day')}` : '',
      r.topWeekday ? `most posts on a <b>${r.topWeekday}</b>` : '',
      r.streak > 1 ? `<b>${r.streak}</b> weeks in a row` : '',
    ].filter(Boolean);
    const goalLine = goal ? `<p class="rh-goalline ${done >= goal ? 'ok' : ''}">This week: ${tw.posted} posted${tw.planned ? ` + ${tw.planned} planned` : ''} of ${goal}. ${done >= goal ? 'On track.' : `Plan ${goal - done} more in <a href="#calendar">Calendar</a>.`}</p>` : '';
    return `<div class="card rhythm" id="rhythm"><div class="row"><h2 style="margin:0">Posting rhythm</h2><span class="spacer"></span>${goalSel}</div>
      <div class="rh-grid" role="img" aria-label="Posts per week for the last 52 weeks and the next 4: ${r.weeks.filter(w => w.posted && !w.future).length} weeks with a post">${cells}</div>
      <div class="rh-key tiny"><span>52 weeks ago</span><span class="spacer"></span><i class="rh-c l1"></i> posted <i class="rh-c plan"></i> planned <i class="rh-c now"></i> this week<span class="spacer"></span><span>4 weeks ahead</span></div>
      <p class="rh-facts">${facts.join(' · ')}.</p>${goalLine}
      <p class="tiny">From the dates of posts marked posted${S().mine ? ' (your real grid dates, snapshot ' + esc(MINE_ASOF) + ')' : ''}. Nothing here is guessed.</p></div>`;
  }

  V.home = {
    title: 'Home',
    render(root) {
      const b = S().brain, hr = new Date().getHours();
      const greet = hr < 5 ? 'Late night' : hr < 12 ? 'Morning' : hr < 17 ? 'Afternoon' : 'Evening';
      const today = App.iso(new Date());
      const inWeek = d => { if (!d) return false; const x = new Date(today + 'T00:00:00'); x.setDate(x.getDate() + 6); return d >= today && d <= App.iso(x); };
      const ideas = S().posts.filter(p => (p.status === 'idea' || p.status === 'scripted') && !inWeek(p.date) && !(p.date && p.date < today)).sort((a, c) => (a.date || '9') < (c.date || '9') ? -1 : 1).slice(0, 4);
      const week7 = Array.from({ length: 7 }, (_, i) => { const x = new Date(); x.setDate(x.getDate() + i); return App.iso(x); });
      let kind = 'reel';
      root.innerHTML = `
        <div class="row"><a class="badge" href="#brain">Your profile is ${App.brainPct()}% filled in · scripts and captions use it</a><span class="spacer"></span><span class="tiny">${new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' })}</span></div>
        <div class="hello"><h1>${greet}${b.name ? ', ' + esc(b.name.split(' ')[0]) : ''}.</h1><em>What's your <b>idea</b> today?</em></div>
        <div class="idea-cards">${ideas.map(p => `<button class="idea-card" data-open="${p.id}"><span class="k">${p.status === 'idea' ? 'IDEA' : 'SCRIPTED'}${p.trial ? ' · TRIAL REEL' : ''}</span><b>${esc(p.title)}</b><small class="tiny">${App.fmtDay(p.date)}</small></button>`).join('') || '<div class="empty" style="grid-column:1/-1">No ideas yet. Type one below, or load the sample creator in Your profile to look around.</div>'}</div>
        <div class="idea-box"><form id="home-idea" class="row"><input id="home-text" placeholder="the 3 prompts I use every morning..." aria-label="Your idea"><button class="primary" aria-label="Add idea">+</button></form>
          <div class="row seg" id="home-kind"><button type="button" class="on" data-k="reel">Reel</button><button type="button" data-k="carousel">Slides</button><button type="button" data-k="unsure">Not sure</button></div></div>
        <p class="tiny" style="text-align:center;margin-top:.6rem">Every post takes the same road: idea, script, footage, edit, trial reels, schedule.</p>
        <div class="steps-row">${[['strategist', 'Strategy', "what's working"], ['scripts', 'Script', 'in your voice'], ['footage', 'Footage', 'sorted for you'], ['create', 'Edit', 'your looks'], ['trial', 'Trial reels', '20 a day'], ['calendar', 'Schedule', 'your calendar']].map(s => `<a class="step btn" href="#${s[0]}"><b>${s[1]}</b><small>${s[2]}</small></a>`).join('')}</div>
        ${rhythmCard(today)}
        <div class="row"><h2 style="margin:0">Weekly review</h2><span class="spacer"></span><a class="btn ghost" href="#calendar">Open the plan</a><button class="primary" id="review-run">Run it now</button></div>
        <div class="week-strip" style="margin-top:.6rem">${week7.map(dd => { const ps = S().posts.filter(p => p.date === dd); return `<div class="wday${dd === today ? ' now' : ''}${ps.length ? '' : ' empty'}"><small class="tiny">${new Date(dd + 'T00:00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' })}</small>${ps.map(p => `<button class="wpost" data-open="${p.id}" title="${esc(p.title)}">${esc(p.title)}<small>${p.status}${p.trial ? ' · trial' : ''}</small></button>`).join('') || '<span class="tiny">free</span>'}</div>`; }).join('')}</div>
        <div class="card hidden" id="review-out"></div>`;
      q(root, '#home-kind').onclick = e => { const x = e.target.closest('[data-k]'); if (!x) return; kind = x.dataset.k; [...e.currentTarget.children].forEach(c => c.classList.toggle('on', c === x)); };
      q(root, '#home-idea').onsubmit = e => {
        e.preventDefault(); const t = q(root, '#home-text').value.trim(); if (!t) return toast('Type your idea first.');
        const k = kind === 'unsure' ? App.suggestKind(t) : kind; App.addPost({ title: t, kind: k });
        toast(kind === 'unsure' ? `Added as ${k === 'carousel' ? 'slides' : 'a reel'}.` : 'Idea added.'); App.route();
      };
      root.addEventListener('click', e => { const o = e.target.closest('[data-open]'); if (!o) return; App.current.ideaId = o.dataset.open; App.go('scripts'); });
      const goal = q(root, '#rh-goal');
      if (goal) goal.onchange = () => { S().goal = +goal.value || 0; Store.save(); App.route(); };
      q(root, '#review-run').onclick = async () => {
        const out = q(root, '#review-out'); out.classList.remove('hidden'); out.textContent = 'Reviewing your week...';
        const week = []; for (let i = 0; i < 7; i++) { const d = new Date(); d.setDate(d.getDate() + i); week.push(App.iso(d)); }
        const plan = week.map(d => ({ d, posts: S().posts.filter(p => p.date === d) }));
        const fallback = () => {
          const empty = plan.filter(x => !x.posts.length).map(x => App.fmtDay(x.d));
          const notReady = S().posts.filter(p => week.includes(p.date) && (p.status === 'idea' || p.status === 'scripted'));
          const unapproved = S().posts.filter(p => week.includes(p.date) && p.status === 'scheduled' && !p.approved);
          const trials = S().posts.filter(p => week.includes(p.date) && p.trial).length;
          return [`This week: ${plan.reduce((a, x) => a + x.posts.length, 0)} posts planned, ${trials} trial reels.`,
            empty.length ? `Empty days: ${empty.join(', ')}. Move an idea onto one of them in Calendar.` : 'Every day has something planned.',
            notReady.length ? `Still to finish: ${notReady.map(p => `"${p.title}" (${p.status})`).join(', ')}.` : 'Everything this week is at least ready.',
            unapproved.length ? `Waiting for your yes: ${unapproved.map(p => `"${p.title}"`).join(', ')} (Schedule page).` : '',
            S().inspo.length < 3 ? 'Add a few inspo posts in Strategist so scripts have winners to learn from.' : '',
          ].filter(Boolean).join('\n');
        };
        const r = await App.ask(`Here is my plan for the next 7 days:\n${plan.map(x => `${x.d}: ${x.posts.map(p => `${p.title} [${p.kind}${p.trial ? ', trial' : ''}, ${p.status}]`).join('; ') || 'nothing'}`).join('\n')}\nGive me a short weekly review: what is missing, what to finish first, one idea for an empty day. Plain text, at most 8 short lines.`, fallback, { text: true, maxTokens: 600 });
        out.innerHTML = `<p class="pre"></p><small class="tiny">${esc(App.who(r))}</small>`; out.firstChild.textContent = String(r.data).trim();
      };
    },
  };

  /* ================= Brain ================= */
  // Snapshot of the public @preempareva page (no login): followers, bio, highlights and grid post dates only.
  const MINE_ASOF = '24 Dec 2026';
  // [title, date (YYYY-MM-DD, or "n" for the n-th Thursday from today, or '' for someday), kind, trial, why].
  // Thursdays start at the 2nd so the first one never lands on the New Year's Eve post.
  const MINE_IDEAS = [
    ['Reel: every concert this year, 1 second each', '2026-12-31', 'reel', false, 'New Year\'s Eve post. Highlights: Concerts, Travis, $xSM.'],
    ['Carousel: my 2026 Replay, 38,026 minutes (The Weeknd, Travis Scott, Drake)', '2027-01-01', 'carousel', false, 'Apple Music Replay 2026: top songs DUMBO, No Pole, Ran To Atlanta.'],
    ['Carousel: Seedhe Maut 4 times, ranked (Delhi, Lunchbreak Tour Mumbai, College rivals, Rolling Loud)', '2', 'carousel', false, 'From the concert list in Preem OS.'],
    ['Trial reel: POV you said one drink', '3', 'reel', true, 'Nightlife pillar; a trial reel goes to non-followers first.'],
    ['Carousel: 2027 concert bucket list (The Weeknd, Drake, 21 Savage, Don Toliver, Central Cee)', '4', 'carousel', false, 'Still on the list in Preem OS.'],
    ['Reel: ranking my chai spots in Mumbai', '', 'reel', false, 'Chai and kalesh pillar, no date yet.'],
  ];
  const MINE_POSTS = ['2026-12-24', '2026-05-11', '2026-02-02', '2025-12-06', '2025-11-27', '2025-11-09', '2025-10-26', '2025-09-18', '2025-05-15', '2025-01-07', '2025-01-04', '2024-07-10'];
  V.brain = {
    title: 'Your profile',
    render(root) {
      const b = S().brain;
      root.innerHTML = `${App.head('Your profile', 'scripts, captions and replies are written from this', 'Fill in your niche, voice and proof. Each field makes the writing sound more like you.')}
        <div class="cols">
          <form class="card" id="brain-form">
            <div class="row"><b>${App.brainPct()}% filled in</b></div><div class="bar" style="margin:.4rem 0 .8rem"><i style="width:${App.brainPct()}%"></i></div>
            <div class="mini">
              <div><label for="b-name">Your name</label><input id="b-name" value="${esc(b.name)}"></div>
              <div><label for="b-handle">Handle</label><input id="b-handle" value="${esc(b.handle)}" placeholder="@you"></div>
              <div><label for="b-followers">Followers</label><input id="b-followers" value="${esc(b.followers)}" inputmode="numeric"></div>
            </div>
            <label for="b-niche">Niche</label><input id="b-niche" value="${esc(b.niche)}" placeholder="productivity for freelancers">
            <label for="b-audience">Who watches</label><input id="b-audience" value="${esc(b.audience)}" placeholder="new freelancers, 22-30, busy">
            <label for="b-voice">Your voice</label><input id="b-voice" value="${esc(b.voice)}" placeholder="calm, honest, a bit dry">
            <label for="b-offer">What you sell or promote</label><input id="b-offer" value="${esc(b.offer)}" placeholder="a Notion planner, coaching, brand work">
            <label for="b-cta">Comment word</label><input id="b-cta" value="${esc(b.cta)}" placeholder="PLANNER">
            <label for="b-proof">Proof points (one per line)</label><textarea id="b-proof" placeholder="12.7K followers&#10;€10K a month from UGC">${esc(b.proof.join('\n'))}</textarea>
            <label for="b-pillars">Content pillars (comma separated)</label><input id="b-pillars" value="${esc(b.pillars.join(', '))}" placeholder="systems, behind the scenes, client stories">
            <label for="b-avoid">Never say</label><input id="b-avoid" value="${esc(b.avoid)}" placeholder="hustle, game-changer">
            <div class="row end"><button class="primary">Save profile</button></div>
          </form>
          <div class="stack">
            <div class="card"><h2>My Instagram</h2>${S().mine ? `<p class="tiny"><b>Loaded from @preempareva</b>, public profile as of ${esc(MINE_ASOF)}. Instagram does not show likes or views without a login, so add those per post in Results.</p>` : ''}<p class="tiny">Loads my real profile (Preem, @preempareva: followers, bio, highlights, the dates of my last 12 grid posts) plus a few post ideas. It replaces what you have.</p><button id="b-mine">Load my Instagram profile</button></div>
            <div class="card"><h2>Try it with a sample creator</h2>${S().sample ? '<p class="tiny"><b>Sample data is loaded</b> (the made-up creator Maya). "Clear everything" under Backup removes it.</p>' : ''}<p class="tiny">Loads a made-up creator with ideas, inspo, hooks, a month of plans and some stats, so every page has something in it. It replaces what you have.</p><button id="b-sample">Load the sample creator</button></div>
            <div class="card"><h2>Backup</h2><p class="tiny">Your work lives in this browser. Download a backup to move it or keep it safe. Clips and photos stay in this browser and are not in the file.</p>
              <div class="row"><button id="b-down">Download backup</button><button id="b-up">Restore a backup</button><button class="danger" id="b-clear">Clear everything</button></div></div>
            <div class="card"><h2>AI</h2><p class="tiny">${esc(AI.providerLabel)}. Inside Claude, Reel Lab uses your Claude account. On your own computer it uses Ollama when it is running. Without either, every button still works with the built-in writers.</p></div>
          </div>
        </div>`;
      q(root, '#brain-form').onsubmit = e => {
        e.preventDefault();
        const val = id => q(root, '#' + id).value.trim();
        Object.assign(b, { name: val('b-name'), handle: val('b-handle'), followers: val('b-followers'), niche: val('b-niche'), audience: val('b-audience'), voice: val('b-voice'), offer: val('b-offer'), cta: val('b-cta').replace(/\s+/g, '').toUpperCase(), avoid: val('b-avoid'),
          proof: val('b-proof').split('\n').map(s => s.trim()).filter(Boolean), pillars: val('b-pillars').split(',').map(s => s.trim()).filter(Boolean) });
        Store.save(); toast('Profile saved.'); App.route();
      };
      q(root, '#b-mine').onclick = async () => { if (S().posts.length && !(await confirm('Replace your current work with my Instagram profile?', { ok: 'Load my profile', danger: true }))) return; V.brain.loadMine(); };
      q(root, '#b-sample').onclick = async () => { if (S().posts.length && !(await confirm('Replace your current work with the sample creator?', { ok: 'Load sample', danger: true }))) return; V.brain.loadSample(); };
      q(root, '#b-down').onclick = () => App.saveFile('reel-lab-backup.json', JSON.stringify(S(), null, 1), 'application/json');
      q(root, '#b-up').onclick = async () => {
        const [f] = await App.pickFiles({ accept: '.json,application/json', multiple: false }); if (!f) return;
        try { const obj = JSON.parse(await f.text()); if (!obj || typeof obj !== 'object' || !obj.brain) throw new Error('not a Reel Lab backup'); Store.replace(obj); toast('Backup restored.'); App.route(); }
        catch (e) { toast('Could not restore: ' + e.message); }
      };
      q(root, '#b-clear').onclick = async () => { if (await confirm('Delete every idea, script, hook, plan, project, clip and photo in this browser?', { ok: 'Delete everything', danger: true })) { Store.reset(); await Store.clearMedia(); toast('Cleared.'); App.route(); } };
    },
    loadSample() {
      const now = new Date(), d = n => { const x = new Date(now); x.setDate(x.getDate() + n); return App.iso(x); };
      const st = {
        brain: { name: 'Maya', handle: '@maya.makes', followers: '12700', niche: 'content systems for small creators', audience: 'part-time creators with a day job', voice: 'calm, honest, a little dry', offer: 'a Notion content planner', cta: 'PLANNER', proof: ['12.7K followers in 9 months', 'posts 5 times a week in 3 hours'], pillars: ['systems', 'behind the scenes', 'honest numbers'], avoid: 'hustle, game-changer', },
        inspo: [
          ['what I mean when I say I have a content team', '@studio.lena', 1116724, 42000, 24544], ['stop editing your videos yourself', '@nana.creates', 210000, 1855, 4308],
          ['this is what my brain looks like when my content is organised', '@evan.co', 348119, 21000, 10502], ['I fired my editor. It was me.', '@maya.makes', 182000, 9800, 1204, true],
          ['day 1 of building a business in 90 days', '@maya.makes', 121000, 7400, 903, true], ['my whole content plan fits in one tab', '@maya.makes', 23000, 900, 77, true],
          ['3 apps I deleted this year', '@evan.co', 41000, 1500, 120], ['how I batch a week of reels in one morning', '@nana.creates', 96000, 5200, 640],
        ].map(([title, handle, views, likes, comments, mine]) => ({ id: Store.uid(), url: '', title, handle, views, likes, comments, mine: !!mine, added: Date.now() })),
        hooks: ['I fired my editor. It was me.', 'My content team fits in one tab', 'Stop editing yourself', 'POV: your content runs itself', '20 trial reels a day, zero editing', 'The system I could not afford, so I built it'].map(t => ({ id: Store.uid(), text: t, style: guessStyle(t), source: 'sample', used: 0, created: Date.now() })),
        posts: [
          ['Trial reel: 20 versions, one clip', -3, 'posted', true], ['Carousel: my content system', -2, 'posted'], ['Script: 3 hooks I reuse', -1, 'posted'], ['Day in my life, 6am to 9pm', 0, 'ready'],
          ['PLANNER post: founding list', 1, 'scheduled'], ['Trial reels x10: laptop demo hooks', 2, 'ready', true], ['Demo and FAQ stories', 3, 'scripted'], ['Founding list opens 19:00', 4, 'scheduled'],
          ['Public post: doors are open', 5, 'scripted'], ['Trial reel: what I mean by content team', 6, 'ready', true], ['Carousel: 5 things I learned as a creator', 8, 'idea'], ['Year review: 90 day challenge', 10, 'idea'],
          ['Hook idea: she does not edit anymore', null, 'idea', true], ['Carousel: my trial reel system', null, 'idea'],
        ].map(([title, off, status, trial]) => ({ id: Store.uid(), title, kind: /carousel/i.test(title) ? 'carousel' : 'reel', trial: !!trial, status, date: off == null ? '' : d(off), time: '19:00', caption: '', projectId: '', versionId: '', approved: status === 'scheduled', approvedSig: '', note: '', created: Date.now() })),
        stats: [['I fired my editor. It was me.', 182000, 9800, 1204, 2100, 900, 'reel'], ['day 1 of building a business in 90 days', 121000, 7400, 903, 1500, 600, 'reel'], ['my whole content plan fits in one tab', 23000, 900, 77, 310, 40, 'reel'],
          ['5 things I learned as a creator', 15000, 1300, 60, 900, 120, 'carousel'], ['how my mornings actually go', 8000, 300, 21, 40, 8, 'reel'], ['a tour of my desk', 6100, 250, 12, 30, 5, 'reel']]
          .map(([title, views, likes, comments, saves, shares, kind], i) => ({ id: Store.uid(), title, date: d(-30 + i * 4), views, likes, comments, saves, shares, kind })),
      };
      st.posts.forEach(p => { if (p.approved) p.approvedSig = App.sig(p); });
      st.sample = true; st.mine = false;
      Store.replace(Object.assign({}, S(), st, { projects: S().projects, versions: S().versions }));
      toast('Sample creator loaded. Look around: every page has something now. "Clear everything" in Your profile removes it.', 6000); App.route();
    },
    /** One-time upgrade of the first profile seed (24 Dec): renames the "Carousel posted" grid items and swaps the
     * four generic ideas and five hooks for the dated ones, leaving anything the user added or changed alone. */
    upgradeMine() {
      const st = S(); if (!st.mine || st.mineV >= 2) return false;
      const OLD_IDEAS = ['Reel: 2026 in concerts, 1 second each', 'Carousel: best Mumbai nights of the year', 'Trial reel: POV you said one drink', 'Reel: ranking my chai spots'];
      const OLD_HOOKS = ['POV: you said one drink', 'Rating every concert I went to this year', 'Mumbai nights, a thread', 'Chai first, plans later', 'The plot always wins'];
      const keep = st.posts.filter(p => !(OLD_IDEAS.includes(p.title) && p.status === 'idea' && !p.caption));
      const grid = keep.filter(p => /^Carousel posted /.test(p.title)).sort((a, b) => a.date < b.date ? 1 : -1);
      const fmt = x => new Date(x + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      grid.forEach((p, i) => { p.title = `Grid post ${grid.length - i} · ${fmt(p.date)}`; });
      const now = new Date(), thursday = n => { const x = new Date(now); x.setDate(x.getDate() + ((4 - x.getDay() + 7) % 7 || 7) + 7 * (n - 1)); return App.iso(x); };
      const add = MINE_IDEAS.filter(([t]) => !keep.some(p => p.title === t)).map(([title, date, kind, trial, note]) => ({ id: Store.uid(), title, kind, trial: !!trial, status: 'idea',
        date: date ? (date.length === 10 ? date : thursday(+date)) : '', time: '20:00', caption: '', projectId: '', versionId: '', approved: false, approvedSig: '', note: note || '', created: Date.now() }));
      st.posts = keep.concat(add);
      st.hooks = st.hooks.filter(h => !(h.source === 'mine' && !h.used && OLD_HOOKS.includes(h.text)));
      ['4 Seedhe Maut shows later, here is the ranking', '38,026 minutes of music and this is what won', '30 artists live and I still have not seen The Weeknd', 'Mumbai at 2am hits different', 'Chai first, plans later']
        .forEach(t => { if (!st.hooks.some(h => h.text.toLowerCase() === t.toLowerCase())) st.hooks.push({ id: Store.uid(), text: t, style: guessStyle(t), source: 'mine', used: 0, created: Date.now() }); });
      st.mineV = 2; Store.save(); return true;
    },
    /** Preem's real public Instagram profile (snapshot MINE_ASOF). Only what the public page shows: no likes or
     * views, no captions, so posted grid items carry their date only and Results starts empty. */
    loadMine() {
      const now = new Date(), d = n => { const x = new Date(now); x.setDate(x.getDate() + n); return App.iso(x); };
      const mk = (title, date, status, kind, trial) => ({ id: Store.uid(), title, kind: kind || (/carousel/i.test(title) ? 'carousel' : 'reel'), trial: !!trial, status, date, time: '20:00', caption: '', projectId: '', versionId: '', approved: false, approvedSig: '', note: '', created: Date.now() });
      const fmt = s => new Date(s + 'T00:00:00').toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
      const thursday = n => { const x = new Date(now); x.setDate(x.getDate() + ((4 - x.getDay() + 7) % 7 || 7) + 7 * (n - 1)); const v = App.iso(x); return v; };
      const st = {
        brain: { name: 'Preem', handle: '@preempareva', followers: '1143', niche: 'concerts, nightlife and chai in Mumbai', audience: 'friends and Mumbai people into gigs and nights out', voice: 'doing it for the plot: funny, honest, a bit chaotic', offer: '', cta: '', proof: ['1,143 followers, 309 following (' + MINE_ASOF + ')', 'bio: Doing it for the plot ✨ Concerts, Nightlife, Kalesh and Tea · Mumbai 📍', 'highlights: Dosti, Concerts, Narc, Thumke, Vroom, Travis, YJHD, $xSM', 'also on Threads @preempareva'], pillars: ['concerts', 'nightlife', 'dosti (friends)', 'chai and kalesh', 'travel and drives'], avoid: '' },
        inspo: [],
        hooks: ['4 Seedhe Maut shows later, here is the ranking', '38,026 minutes of music and this is what won', '30 artists live and I still have not seen The Weeknd', 'Mumbai at 2am hits different', 'Chai first, plans later'].map(t => ({ id: Store.uid(), text: t, style: guessStyle(t), source: 'mine', used: 0, created: Date.now() })),
        posts: [
          ...MINE_POSTS.map((x, i) => mk(`Grid post ${MINE_POSTS.length - i} · ${fmt(x)}`, x, 'posted', 'carousel')),
          // ideas from what is real: the year-end dates, the concert list and the 2026 Apple Music Replay (Preem OS),
          // placed on the evening the account usually posts (Thursday is its most-used day)
          ...MINE_IDEAS.map(([title, date, kind, trial, note]) => Object.assign(mk(title, date ? (date.length === 10 ? date : thursday(+date)) : '', 'idea', kind, trial), { note: note || '' })),
        ].map(p => Object.assign(p, { date: p.date || '' })),
        stats: [],
      };
      st.sample = false; st.mine = true; st.mineV = 2;
      Store.replace(Object.assign({}, S(), st, { projects: S().projects, versions: S().versions }));
      toast('My Instagram profile loaded: ' + MINE_POSTS.length + ' grid posts and ' + MINE_IDEAS.length + ' ideas. Add likes and views per post in Results.', 6000); App.route();
    },
  };

  /* ================= Strategist ================= */
  function parseLink(url) {
    const m = String(url).match(/instagram\.com\/(?:([A-Za-z0-9._]+)\/)?(reel|p|tv)\/([A-Za-z0-9_-]+)/i);
    const handle = m && m[1] && !/^(reel|p|tv)$/i.test(m[1]) ? '@' + m[1] : '';
    return { ok: /^https?:\/\//i.test(url), handle, kind: m ? (m[2] === 'p' ? 'post' : 'reel') : '', code: m ? m[3] : '' };
  }
  function ranked() {
    const list = S().inspo.filter(x => x.views > 0);
    const byHandle = {}; list.forEach(x => (byHandle[x.handle || '?'] = byHandle[x.handle || '?'] || []).push(x.views));
    const median = a => { const s = a.slice().sort((x, y) => x - y); return s.length ? (s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0; };
    const all = median(list.map(x => x.views)) || 1;
    return list.map(x => {
      const own = byHandle[x.handle || '?']; const base = own.length >= 2 ? median(own) : all;
      const eng = x.views ? (x.likes + x.comments * 3) / x.views : 0;
      return Object.assign({}, x, { mult: x.views / (base || 1), eng, score: Math.log10(1 + x.views) * (x.views / (base || 1)) * (1 + eng * 4), baseKind: own.length >= 2 ? 'their median' : 'median of your list' });
    }).sort((a, b) => b.score - a.score);
  }
  App.ranked = ranked;
  V.strategist = {
    title: 'What to post',
    render(root) {
      const b = S().brain;
      const draw = () => {
        const r = ranked();
        root.innerHTML = `${App.head('Strategist', "finds what's working in your posts and inspo", r.length ? "Rewrite only the skeleton of the top outlier in your voice: press <b>Write from this</b>." : 'Add 3 or more posts (yours and inspo) with their views, then press Rank my outliers.')}
          <div class="chips" style="margin-bottom:1rem">${b.proof.map(p => `<span class="chip">${esc(p)}</span>`).join('')}${b.followers ? `<span class="chip">${esc(App.short(App.num(b.followers)))} followers</span>` : ''}<a class="chip" href="#brain">${b.proof.length ? 'edit in Your profile' : 'add your proof in Your profile'}</a></div>
          <div class="cols">
            <div class="card">
              <h2>Inspo first</h2><p class="tiny">Paste a post or reel link, then the numbers you see under it. Instagram does not let a web page read posts, so the numbers come from you.</p>
              <form id="in-form">
                <div class="row"><input id="in-url" placeholder="Paste an Instagram link here" style="flex:1"><button class="primary" id="in-use" type="button">Use this inspo</button></div>
                <div id="in-more" class="hidden">
                  <label for="in-title">Hook or first line</label><input id="in-title" required>
                  <div class="mini"><div><label for="in-handle">Account</label><input id="in-handle" placeholder="@account"></div><div><label for="in-views">Views</label><input id="in-views" inputmode="numeric" placeholder="210K"></div>
                    <div><label for="in-likes">Likes</label><input id="in-likes" inputmode="numeric"></div><div><label for="in-comments">Comments</label><input id="in-comments" inputmode="numeric"></div></div>
                  <label><input type="checkbox" id="in-mine"> This is one of my posts</label>
                  <div class="row end"><button class="primary">Add to my list</button></div>
                </div>
              </form>
              <h3 style="margin-top:1rem">Filled in for you</h3>
              <p class="tiny">Inspo ${S().inspo.filter(x => !x.mine).length} · Your posts ${S().inspo.filter(x => x.mine).length} · Hook bank ${S().hooks.length}</p>
              <div class="row"><button class="primary" id="rank">Rank my outliers</button><button id="why">Why these work</button></div>
              <p class="tiny" id="rank-msg">${r.length ? r.length + ' posts ranked for you.' : ''}</p>
              <div id="why-out" class="pre tiny"></div>
            </div>
            <div class="card"><h2>Top outliers</h2>${r.length ? r.slice(0, 12).map((x, i) => `
              <div class="list-item"><b>${esc(x.title)}</b><small>${esc(x.handle || 'unknown')} · ${x.mine ? 'yours' : 'inspo'} · ${App.short(x.views)} views · <b>${x.mult.toFixed(1)}x</b> ${x.baseKind} · ${App.short(x.likes)} likes · ${App.short(x.comments)} comments</small>
                <div class="row" style="margin-top:.4rem"><button data-write="${x.id}">Write from this</button><button class="ghost" data-hook="${x.id}">Add hook to bank</button>${x.url && /^https:\/\//.test(x.url) ? `<a class="btn ghost" href="${esc(x.url)}" target="_blank" rel="noopener">Open</a>` : ''}<button class="ghost" data-del="${x.id}" aria-label="Remove">Remove</button></div></div>`).join('') : '<div class="empty">Your ranked posts show here.</div>'}</div>
          </div>`;
        const more = q(root, '#in-more');
        q(root, '#in-use').onclick = () => {
          const url = q(root, '#in-url').value.trim(); const p = parseLink(url);
          if (url && !p.ok) return toast('That does not look like a link. Paste the full https:// address, or leave it empty and type the details.');
          more.classList.remove('hidden'); if (p.handle) q(root, '#in-handle').value = p.handle; q(root, '#in-title').focus();
        };
        q(root, '#in-url').onkeydown = e => { if (e.key === 'Enter' && more.classList.contains('hidden')) { e.preventDefault(); q(root, '#in-use').click(); } };
        q(root, '#in-form').onsubmit = e => {
          e.preventDefault(); const v = id => q(root, '#' + id).value.trim();
          if (!v('in-title')) return toast('Add the hook or first line.');
          S().inspo.unshift({ id: Store.uid(), url: v('in-url'), title: v('in-title'), handle: v('in-handle'), views: App.num(v('in-views')), likes: App.num(v('in-likes')), comments: App.num(v('in-comments')), mine: q(root, '#in-mine').checked, added: Date.now() });
          Store.save(); toast('Added.'); draw();
        };
        q(root, '#rank').onclick = () => { draw(); toast(ranked().length ? 'Ranked by views against the account\'s usual, and by comments.' : 'Add posts with view counts first.'); };
        q(root, '#why').onclick = async () => {
          const top = ranked().slice(0, 6); if (!top.length) return toast('Add posts first.');
          const out = q(root, '#why-out'); out.textContent = 'Thinking...';
          const fallback = () => {
            const pat = [[/^i\b|^my\b/i, 'starts with "I" or "my": a personal confession'], [/\d/, 'has a number'], [/^pov/i, 'POV framing'], [/\?/, 'asks a question'], [/(stop|never|nobody|fired|quit)/i, 'a strong verb or a surprise'], [/(what i mean|this is what)/i, 'explains a phrase or shows a thing']];
            return top.map(x => `"${x.title}": ${pat.filter(p => p[0].test(x.title)).map(p => p[1]).join(', ') || 'plain statement'}; ${x.mult.toFixed(1)}x usual views.`).join('\n') + '\nPattern: short (under 10 words), personal, and it promises one clear thing. Reuse the shape, not the words.';
          };
          const r = await App.ask(`These posts beat their accounts' usual views:\n${top.map(x => `- "${x.title}" (${x.handle}, ${x.views} views, ${x.mult.toFixed(1)}x usual, ${x.comments} comments)`).join('\n')}\nIn at most 8 short lines: what do the winners share (structure, not topic), and which skeleton should I copy next? Plain text.`, fallback, { text: true, maxTokens: 600 });
          out.textContent = String(r.data).trim() + '\n' + App.who(r);
        };
        root.onclick = e => {
          const w = e.target.closest('[data-write]'), h = e.target.closest('[data-hook]'), d = e.target.closest('[data-del]');
          if (w) { const x = S().inspo.find(i => i.id === w.dataset.write); App.current.winner = x ? `${x.title}${x.views ? `: ${App.short(x.views)} views, ${App.short(x.comments)} comments` : ''}` : ''; App.go('scripts'); }
          if (h) { const x = S().inspo.find(i => i.id === h.dataset.hook); if (x && addHook(x.title, 'strategist')) toast('Added to your hook bank.'); else toast('Already in your hook bank.'); }
          if (d) { S().inspo = S().inspo.filter(i => i.id !== d.dataset.del); Store.save(); draw(); }
        };
      };
      draw();
    },
  };

  /* ================= Scriptwriter ================= */
  const MODES = { system: 'System (comment word)', story: 'Story', list: 'List', tutorial: 'Tutorial', myth: 'Myth vs truth', vlog: 'Day in the life' };
  function skeletonOf(w) {
    const t = String(w).toLowerCase();
    if (/what i mean when|this is what/.test(t)) return 'identity hook > show the thing > proof > one comment word';
    if (/^(i|my)\b/.test(t)) return 'confession hook > what changed > proof > one comment word';
    if (/\d/.test(t)) return 'number hook > item by item > the best one last > save or comment';
    if (/stop|don't|never/.test(t)) return 'stop-doing hook > why it fails > what to do instead > one comment word';
    if (/\?/.test(t)) return 'question hook > surprising answer > proof > ask the viewer';
    return 'hook > proof > the system > one comment word';
  }
  function offlineScripts(winner, mode, topic) {
    const b = S().brain, cta = (b.cta || 'GUIDE').toUpperCase(), offer = b.offer || 'my system', proof = b.proof[0] || 'it works for me every week', niche = b.niche || 'content';
    const T = (topic || String(winner).split(/[\n:.]/)[0] || niche).trim().replace(/\s+/g, ' ').slice(0, 60);
    const skel = skeletonOf(winner || T);
    const byMode = {
      system: [
        { title: `I fired my ${niche.split(' ')[0]} helper`, beats: [`I fired my editor. It was me.`, `Now ${offer} writes, cuts and plans while I sleep.`, `Comment ${cta} and I will send it to you first.`], hooks: [`My ${niche} team fits in one tab`, `I do not edit anymore`] },
        { title: '20 trial reels a day', beats: [`I post 20 trial reels a day and touch none of them.`, `One clip, twenty hooks, and ${offer} scores every version.`, `Comment ${cta} for first access.`], hooks: ['Stop editing yourself', 'POV: your content runs itself'] },
        { title: 'The team I could not afford', beats: ['I built the team I could not afford.', `Strategist, scriptwriter, editor, calendar. One setup: ${offer}.`, `Comment ${cta}. Doors open soon.`], hooks: ['What I mean by a content team', 'Plug and play setup'] },
      ],
      story: [
        { title: `How ${T} actually went`, beats: [`I almost gave up on ${T}.`, `Then one small change: ${proof}.`, 'Here is what I would tell myself on day one.', `Comment ${cta} if you want the full story.`], hooks: [`I almost quit ${T}`, `Day 1 vs day 90 of ${T}`] },
        { title: 'The mistake that cost me a month', beats: [`I wasted a month on ${T}.`, 'I did everything by hand, every day.', `Now: ${offer}. ${proof}.`, `Comment ${cta}.`], hooks: ['The mistake that cost me a month', 'Nobody warned me about this'] },
        { title: 'What changed everything', beats: [`Six months ago ${T} took me all week.`, `Today it takes an afternoon.`, `The one thing that changed: ${offer}.`, `Comment ${cta} and I will show you.`], hooks: ['From all week to one afternoon', 'This one change'] },
      ],
      list: [
        { title: `3 things about ${T}`, beats: [`3 things I wish I knew about ${T}.`, '1: start before you feel ready.', '2: batch it, never do it daily.', `3: ${proof}.`, `Save this. Comment ${cta} for my template.`], hooks: [`3 things I wish I knew about ${T}`, `${T} in 3 steps`] },
        { title: `5 ${T} mistakes`, beats: [`5 ${T} mistakes I made so you do not.`, 'Posting without a hook.', 'Editing every video by hand.', 'No plan for the week.', 'Ignoring what already worked.', `Fix all five: comment ${cta}.`], hooks: [`5 ${T} mistakes`, 'Rating my worst habits'] },
        { title: 'My exact setup', beats: [`My exact ${T} setup, in 15 seconds.`, 'One place for ideas.', 'One morning for filming.', `One tool for the rest: ${offer}.`, `Comment ${cta}.`], hooks: [`My exact ${T} setup`, 'Steal my setup'] },
      ],
      tutorial: [
        { title: `${T} in 3 steps`, beats: [`How to ${T} in 3 steps.`, 'Step 1: pick one winner from last month.', 'Step 2: keep its skeleton, change the words.', 'Step 3: film 3 versions and test them.', `Comment ${cta} for the checklist.`], hooks: [`How to ${T} in 3 steps`, 'Do this tonight'] },
        { title: 'Watch me do it', beats: [`Watch me ${T} in real time.`, 'First I open last week\'s best post.', 'Then I write three hooks.', 'Then I film once and cut three ways.', `Comment ${cta}.`], hooks: [`Watch me ${T}`, 'Real time, no cuts'] },
        { title: 'The 10 minute version', beats: [`${T}, the 10 minute version.`, 'Minute 1-3: hook.', 'Minute 4-7: film.', 'Minute 8-10: cut and schedule.', `Comment ${cta} for my template.`], hooks: [`${T} in 10 minutes`, 'The lazy way that works'] },
      ],
      myth: [
        { title: `The ${T} myth`, beats: [`Myth: you need to post every day for ${T}.`, `Truth: ${proof}.`, 'Post less, test more versions.', `Comment ${cta}.`], hooks: [`Stop believing this about ${T}`, 'Hot take'] },
        { title: 'Nobody tells you this', beats: [`Everyone says ${T} is about luck.`, 'It is about reps.', `Here is my rep system: ${offer}.`, `Comment ${cta}.`], hooks: ['Nobody tells you this', 'It is not luck'] },
        { title: 'Overrated vs underrated', beats: [`Overrated for ${T}: perfect editing.`, 'Underrated: a strong first second.', `Proof: ${proof}.`, `Comment ${cta}.`], hooks: ['Overrated vs underrated', 'Unpopular opinion'] },
      ],
      vlog: [
        { title: 'A day building this', beats: ['7:15 am: coffee and one idea.', '9:00 am: film three versions.', '1:00 pm: the system cuts them.', '7:00 pm: post and reply.', `Comment ${cta} for the system.`], hooks: [`A day building ${T}`, 'Come with me'] },
        { title: 'My slow morning routine', beats: ['6:30 am: no phone for an hour.', '7:30 am: write three hooks.', '8:30 am: one take, done.', `Comment ${cta}.`], hooks: ['Slow morning, building my business', 'I do not edit my videos anymore'] },
        { title: 'Real day, real numbers', beats: [`Today: ${T}.`, 'What I planned vs what happened.', `Numbers at the end: ${proof}.`, `Comment ${cta}.`], hooks: ['Real day, real numbers', 'Honest day in my life'] },
      ],
    };
    return (byMode[mode] || byMode.system).map(s => Object.assign({ id: Store.uid(), skeleton: skel, cta, mode, from: winner, created: Date.now() }, s));
  }
  V.scripts = {
    title: 'Scripts',
    render(root) {
      const idea = App.current.ideaId && S().posts.find(p => p.id === App.current.ideaId);
      let results = [];
      root.innerHTML = `${App.head('Scriptwriter', 'writes in your voice, from one winner to new scripts', 'Paste one winner, pick your mode, and film the first script today.')}
        <div class="cols">
          <div class="card">
            <h2>Inspo first</h2><p class="tiny">Paste a winner or inspo link and its hook. Your ranked list from Strategist is one tap away.</p>
            <div class="row"><input id="s-url" placeholder="Paste an Instagram link here" style="flex:1"><button id="s-use">Use top outlier</button></div>
            <h3 style="margin-top:1rem">The winner</h3><p class="tiny">Paste the winning hook or script, with its numbers if you have them. Reel Lab finds its skeleton and writes 3 new scripts in your voice.</p>
            <textarea id="s-winner" placeholder="what I mean when I say I have a content team: 1.1M views, 24,544 comments">${esc(App.current.winner || '')}</textarea>
            <label for="s-topic">Topic (optional)</label><input id="s-topic" value="${esc(idea ? idea.title : '')}" placeholder="${idea ? '' : 'my morning content routine'}">
            <label for="s-mode">Which mode is it for?</label><select id="s-mode">${Object.entries(MODES).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select>
            <div class="row end"><button id="s-prompt" class="ghost">Copy prompt</button><button class="primary" id="s-go">Write my scripts</button></div>
            <p class="tiny" id="s-msg"></p>
          </div>
          <div class="card"><h2>Scripts</h2><div id="s-out"><div class="empty">Three scripts appear here.</div></div></div>
        </div>
        <div class="card" style="margin-top:1rem"><h2>Saved scripts</h2><div id="s-saved"></div></div>`;
      const prompt = () => `Winner: ${q(root, '#s-winner').value.trim() || '(none)'}\nTopic: ${q(root, '#s-topic').value.trim() || '(pick from the winner)'}\nMode: ${MODES[q(root, '#s-mode').value]}\nFind the winner's skeleton (structure only, like "identity hook > proof > system > one comment word"). Then write 3 new short reel scripts in my voice that reuse the skeleton with my own proof and comment word. Each: a title, 3-5 beats (one spoken line each, under 15 words), and 2 alternative hooks under 8 words.\nReturn JSON {"skeleton":string,"scripts":[{"title":string,"beats":[string],"hooks":[string]}]}`;
      const renderOut = (msg) => {
        q(root, '#s-msg').textContent = msg || '';
        q(root, '#s-out').innerHTML = results.length ? `<p class="tiny">Skeleton: <b>${esc(results[0].skeleton)}</b></p>` + results.map((s, i) => `
          <div class="list-item"><b>Script ${i + 1}: ${esc(s.title)}</b>${s.beats.map((x, k) => `<div class="tiny"><b style="display:inline">Beat ${k + 1}:</b> ${esc(x)}</div>`).join('')}<div class="tiny"><b style="display:inline">Hooks:</b> ${esc(s.hooks.join(' / '))}</div>
            <div class="row" style="margin-top:.4rem"><button data-save="${i}">Save</button><button data-cal="${i}">Put on calendar</button><button data-edit="${i}">Film it: open the editor</button><button data-car="${i}">Make slides</button><button class="ghost" data-copy="${i}">Copy</button></div></div>`).join('') : '<div class="empty">Three scripts appear here.</div>';
      };
      const renderSaved = () => {
        q(root, '#s-saved').innerHTML = S().scripts.length ? S().scripts.map(s => `<div class="list-item"><b>${esc(s.title)}</b><small>${esc(MODES[s.mode] || '')} · ${s.beats.length} beats</small><div class="tiny">${esc(s.beats.join(' / '))}</div>
          <div class="row" style="margin-top:.3rem"><button data-sedit="${s.id}">Open in editor</button><button data-scal="${s.id}">Put on calendar</button><button class="ghost" data-sdel="${s.id}">Delete</button></div></div>`).join('') : '<p class="tiny">Saved scripts show here.</p>';
      };
      renderSaved();
      q(root, '#s-use').onclick = () => {
        const top = App.ranked()[0]; if (!top) return toast('Add posts in Strategist first.');
        q(root, '#s-winner').value = `${top.title}: ${App.short(top.views)} views, ${App.short(top.comments)} comments`; q(root, '#s-url').value = top.url || ''; toast('Top outlier filled in.');
      };
      q(root, '#s-prompt').onclick = () => App.copy(App.brainText() + '\n\n' + prompt(), 'Prompt copied. Paste it into any chat.');
      q(root, '#s-go').onclick = async () => {
        const winner = q(root, '#s-winner').value.trim(), topic = q(root, '#s-topic').value.trim(), mode = q(root, '#s-mode').value;
        if (!winner && !topic) return toast('Paste a winner or type a topic.');
        q(root, '#s-msg').textContent = 'Writing...'; q(root, '#s-go').disabled = true;
        const fb = () => ({ skeleton: skeletonOf(winner || topic), scripts: offlineScripts(winner, mode, topic) });
        const r = await App.ask(prompt(), fb);
        const d = r.data && Array.isArray(r.data.scripts) && r.data.scripts.length ? r.data : fb();
        const cta = (S().brain.cta || 'GUIDE').toUpperCase();
        results = d.scripts.slice(0, 3).map(s => ({ id: Store.uid(), title: String(s.title || 'Script'), beats: (Array.isArray(s.beats) ? s.beats : []).map(String).filter(Boolean).slice(0, 6), hooks: (Array.isArray(s.hooks) ? s.hooks : []).map(String).slice(0, 3), skeleton: String(d.skeleton || skeletonOf(winner)), cta, mode, from: winner, created: Date.now() })).filter(s => s.beats.length);
        if (!results.length) results = offlineScripts(winner, mode, topic);
        q(root, '#s-go').disabled = false;
        renderOut('Done. ' + App.who(r) + ' Save one, or put it on the calendar to plan it.');
      };
      const findScript = (el, attr) => { const i = el.getAttribute(attr); return /^\d+$/.test(i) ? results[+i] : S().scripts.find(s => s.id === i); };
      const saveScript = s => { if (!S().scripts.some(x => x.id === s.id)) { S().scripts.unshift(s); Store.save(); } return s; };
      const toCalendar = s => {
        saveScript(s);
        const taken = new Set(S().posts.map(p => p.date)); const d = new Date(); let day;
        for (let i = 1; i < 60; i++) { d.setDate(d.getDate() + 1); if (!taken.has(App.iso(d))) { day = App.iso(d); break; } }
        if (!day) { const x = new Date(); x.setDate(x.getDate() + 1); day = App.iso(x); }
        // the idea you came from gets the script (it used to get a second post when it already had a day)
        if (idea && S().posts.includes(idea) && idea.status !== 'posted') { if (!idea.date) idea.date = day; else day = idea.date; if (idea.status === 'idea') idea.status = 'scripted'; idea.note = s.beats.join('\n'); if (!idea.caption) idea.caption = s.beats[0] + `\n\nComment ${s.cta} and I will send it to you.`; Store.save(); }
        else App.addPost({ title: s.title, status: 'scripted', date: day, note: s.beats.join('\n'), caption: s.beats[0] + `\n\nComment ${s.cta} and I will send it to you.` });
        toast(`On the calendar for ${App.fmtDay(day)}.`);
      };
      root.addEventListener('click', e => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.dataset.save) { saveScript(results[+t.dataset.save]); renderSaved(); toast('Saved.'); }
        if (t.dataset.cal) { toCalendar(results[+t.dataset.cal]); renderSaved(); }
        if (t.dataset.scal) toCalendar(findScript(t, 'data-scal'));
        if (t.dataset.copy) { const s = results[+t.dataset.copy]; App.copy(`${s.title}\n${s.beats.map((b, i) => `Beat ${i + 1}: ${b}`).join('\n')}\nHooks: ${s.hooks.join(' / ')}`); }
        if (t.dataset.edit || t.dataset.sedit) { const s = t.dataset.edit ? saveScript(results[+t.dataset.edit]) : findScript(t, 'data-sedit'); App.current.script = s; App.current.projectId = null; App.go('editor'); }
        if (t.dataset.car) { App.current.script = saveScript(results[+t.dataset.car]); App.current.carouselId = null; App.go('carousel'); }
        if (t.dataset.sdel) { S().scripts = S().scripts.filter(s => s.id !== t.dataset.sdel); Store.save(); renderSaved(); }
      });
    },
  };

  /* ================= Hook bank ================= */
  V.hooks = {
    title: 'Hooks',
    render(root) {
      let filter = '', sort = 'score';
      const draw = () => {
        let list = S().hooks.slice(); if (filter) list = list.filter(h => h.style === filter);
        list.sort((a, b) => sort === 'score' ? hookScore(b.text) - hookScore(a.text) : b.created - a.created);
        root.innerHTML = `${App.head('Hook bank', 'every first line worth reusing', S().hooks.length < 5 ? 'Collect 5 hooks: add your best ones, or press Write hooks.' : 'Use your top-scoring hook on today\'s reel: press <b>Use</b>.')}
          <div class="cols">
            <div class="card"><h2>Add a hook</h2>
              <form id="h-form" class="row"><input id="h-text" placeholder="I fired my editor. It was me." style="flex:1"><button class="primary">Add</button></form>
              <label for="h-topic">Write hooks about</label><div class="row"><input id="h-topic" placeholder="${esc(S().brain.niche || 'my morning routine')}" style="flex:1"><button id="h-gen">Write hooks</button></div>
              <p class="tiny" id="h-msg">Score out of 100 rewards 4 to 9 words, a strong first word, a number, and talking to "you". It is a guide, not a promise.</p>
            </div>
            <div class="card"><div class="row"><h2 style="margin:0">Your hooks (${S().hooks.length})</h2><span class="spacer"></span><select id="h-sort" style="width:auto"><option value="score">Best score</option><option value="new">Newest</option></select></div>
              <div class="chips" style="margin:.6rem 0"><button class="chip ${!filter ? 'on' : ''}" data-f="">All</button>${Object.entries(STYLES).map(([k, v]) => `<button class="chip ${filter === k ? 'on' : ''}" data-f="${k}">${v}</button>`).join('')}</div>
              ${list.map(h => `<div class="list-item"><div class="row"><span class="score">${hookScore(h.text)}</span><b style="flex:1">${esc(h.text)}</b></div><small>${STYLES[h.style] || h.style} · from ${esc(h.source)} · used ${h.used}x</small>
                <div class="row" style="margin-top:.3rem"><button data-use="${h.id}">Use</button><button class="ghost" data-copy="${h.id}">Copy</button><button class="ghost" data-del="${h.id}">Delete</button></div></div>`).join('') || '<div class="empty">No hooks here yet.</div>'}
            </div>
          </div>`;
        q(root, '#h-sort').value = sort;
        q(root, '#h-sort').onchange = e => { sort = e.target.value; draw(); };
        q(root, '#h-form').onsubmit = e => { e.preventDefault(); const t = q(root, '#h-text').value.trim(); if (!t) return; if (!addHook(t)) toast('Already in your bank.'); draw(); };
        q(root, '#h-gen').onclick = async () => {
          const topic = q(root, '#h-topic').value.trim() || S().brain.niche || 'my routine';
          q(root, '#h-msg').textContent = 'Writing hooks...';
          const fb = () => ({ hooks: window.ReelPacks.hookPack(topic, 12, Date.now() % 7).flatMap(g => g.lines) });
          const r = await App.ask(`Write 10 scroll-stopping first lines for a reel about "${topic}". Under 9 words each, varied styles (confession, number, POV, question, contrast). Return JSON {"hooks":[string]}`, fb);
          const lines = (r.data && Array.isArray(r.data.hooks) ? r.data.hooks : fb().hooks).map(String);
          const added = lines.map(t => addHook(t, r.ai ? 'AI' : 'built-in')).filter(Boolean).length;
          draw(); toast(`${added} new hooks added. ${App.who(r)}`);
        };
      };
      root.addEventListener('click', e => {
        const t = e.target.closest('button'); if (!t) return;
        if (t.dataset.f != null && t.classList.contains('chip')) { filter = t.dataset.f; draw(); }
        const h = S().hooks.find(x => x.id === (t.dataset.use || t.dataset.copy || t.dataset.del)); if (!h) return;
        if (t.dataset.use) { h.used++; Store.save(); App.current.hook = h.text; toast('Hook set. It goes on the first moment of your reel.'); App.go(App.current.projectId ? 'editor' : 'create'); }
        if (t.dataset.copy) App.copy(h.text);
        if (t.dataset.del) { S().hooks = S().hooks.filter(x => x !== h); Store.save(); draw(); }
      });
      draw();
    },
  };
})();
