/*
 * Reel Lab shell: sidebar, hash routes, the "Brain" context every AI prompt reads, the AI
 * wrapper (Claude inside Claude, else Ollama, else the built-in writers), and small helpers
 * shared by the views in views-plan.js, views-make.js and views-run.js.
 */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc } = window.FP;
  const S = () => Store.state;

  const NAV = [
    ['home', 'Home', 'M3 10l9-7 9 7v10a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z'],
    ['create', 'Create', 'M12 5v14M5 12h14'],
    ['calendar', 'Calendar', 'M4 6h16v14H4zM4 10h16M8 3v4M16 3v4'],
    ['results', 'Results', 'M4 20h16M7 16V9M12 16V5M17 16v-4'],
    // the rest sits in three folded groups, so the menu shows 4 links and 3 headings, not 17 links
    { g: 'Plan', items: [
      ['strategist', 'What to post', 'M4 20V10M10 20V4M16 20v-7M22 20H2'],
      ['scripts', 'Scripts', 'M4 20l4-1 11-11-3-3L5 16zM14 6l3 3'],
      ['hooks', 'Hooks (opening lines)', 'M9 18V5l11-2v13M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0zM20 16a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'],
    ] },
    { g: 'Make', items: [
      ['editor', 'Video editor', 'M3 5h18v14H3zM10 9l5 3-5 3z'],
      ['footage', 'Sort my clips', 'M3 7h6l2 2h10v10H3z'],
      ['carousel', 'Carousel (slides)', 'M7 4h10v16H7zM3 7v10M21 7v10'],
      ['trial', 'Trial reels', 'M21 12a9 9 0 1 1-3-6.7M21 4v5h-5'],
      ['projects', 'My projects', 'M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z'],
    ] },
    { g: 'Publish', items: [
      ['versions', 'Versions', 'M4 6h16M4 12h16M4 18h10'],
      ['schedule', 'Schedule', 'M12 7v5l3 3M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
      ['social', 'Comments and DMs', 'M4 5h16v11H8l-4 4z'],
      ['brands', 'Brand deals', 'M4 6h16v12H4zM4 7l8 6 8-6'],
    ] },
  ];
  const views = {};
  let cleanup = null;
  const openGroups = new Set();

  function navLink(n, cur) {
    return `<a class="nav ${cur === n[0] ? 'on' : ''}" href="#${n[0]}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${n[2]}"/></svg>${n[1]}</a>`;
  }
  function navHtml(cur) {
    return NAV.map(n => {
      if (Array.isArray(n)) return navLink(n, cur);
      const open = openGroups.has(n.g);
      return `<button type="button" class="grp grp-btn" data-grp="${n.g}" aria-expanded="${open}">${n.g}<span aria-hidden="true">${open ? '−' : '+'}</span></button>` +
        (open ? n.items.map(i => navLink(i, cur)).join('') : '');
    }).join('');
  }
  $('nav').addEventListener('click', e => {
    const b = e.target.closest('[data-grp]'); if (!b) return;
    const g = b.dataset.grp; if (openGroups.has(g)) openGroups.delete(g); else openGroups.add(g);
    const cur = (location.hash || '#home').slice(1).split(/[^a-z-]/)[0] || 'home';
    $('nav').innerHTML = navHtml(views[cur] ? cur : 'home');
  });
  function route() {
    const name = (location.hash || '#home').slice(1).split(/[^a-z-]/)[0] || 'home';
    const v = views[name] || views.home;
    if (cleanup) { try { cleanup(); } catch (e) { console.error(e); } cleanup = null; }
    // opening a page opens its group in the menu, so you can see where you are
    NAV.forEach(n => { if (n.g && n.items.some(i => i[0] === name)) openGroups.add(n.g); });
    $('nav').innerHTML = navHtml(views[name] ? name : 'home');
    $('brain-link').classList.toggle('on', name === 'brain');
    $('bar-title').textContent = v.title || 'Reel Lab';
    document.title = (v.title && name !== 'home' ? v.title + ' · ' : '') + 'Reel Lab';
    closeMenu();
    // a question left open on the last page (back button) would cover this one: closing answers "no"
    document.querySelectorAll('dialog[open]').forEach(d => d.close());
    // a fresh element per page, so click handlers a page adds never leak into the next one
    const root = document.createElement('div'); $('view').replaceChildren(root);
    try { cleanup = v.render(root) || null; } catch (e) { console.error(e); root.innerHTML = `<div class="empty">This page hit an error: ${esc(e.message)}</div>`; }
    root.scrollTop = 0; window.scrollTo(0, 0);
    updateBrainPct();
  }
  const go = name => { if (location.hash === '#' + name) route(); else location.hash = name; };

  /* ---------- mobile menu ---------- */
  function closeMenu() { $('side').classList.remove('open'); $('scrim').classList.remove('on'); $('menu-btn').setAttribute('aria-expanded', 'false'); }
  $('menu-btn').onclick = () => { const o = !$('side').classList.contains('open'); $('side').classList.toggle('open', o); $('scrim').classList.toggle('on', o); $('menu-btn').setAttribute('aria-expanded', String(o)); };
  $('scrim').onclick = closeMenu;

  /* ---------- Brain ---------- */
  const BRAIN_FIELDS = ['name', 'handle', 'niche', 'audience', 'voice', 'offer', 'cta', 'followers'];
  function brainPct() {
    const b = S().brain;
    const filled = BRAIN_FIELDS.filter(k => String(b[k] || '').trim()).length + (b.proof.length ? 1 : 0) + (b.pillars.length ? 1 : 0);
    const extra = Math.min(2, (S().hooks.length >= 5 ? 1 : 0) + (S().inspo.length >= 3 ? 1 : 0));
    return Math.round((filled + extra) / (BRAIN_FIELDS.length + 4) * 100);
  }
  function updateBrainPct() { $('brain-pct').textContent = brainPct() + '%'; }
  function brainText() {
    const b = S().brain;
    return [b.name && `Creator: ${b.name}${b.handle ? ' (' + b.handle + ')' : ''}`, b.niche && `Niche: ${b.niche}`, b.audience && `Audience: ${b.audience}`,
      b.voice && `Voice: ${b.voice}`, b.offer && `What they sell or promote: ${b.offer}`, b.cta && `Comment word / call to action: ${b.cta}`,
      b.proof.length && `Proof points: ${b.proof.join('; ')}`, b.pillars.length && `Content pillars: ${b.pillars.join(', ')}`, b.avoid && `Never say: ${b.avoid}`,
      S().hooks.length && `Hooks that fit them: ${S().hooks.slice(0, 6).map(h => h.text).join(' | ')}`].filter(Boolean).join('\n');
  }

  /* ---------- AI with a built-in fallback ---------- */
  async function ask(prompt, fallback, opts = {}) {
    if (!AI.enabled) return { data: fallback(), ai: false };
    const system = 'You are part of a creator\'s content team for Instagram Reels and carousels. Write in the creator\'s own voice: short, specific, no hype words, no emojis unless asked.\n' + (brainText() || 'No profile yet: write for a general lifestyle creator.');
    try {
      const data = opts.text ? await AI.chat({ system, prompt, images: opts.images, maxTokens: opts.maxTokens || 1500, temperature: opts.temperature ?? 0.8 })
        : await AI.json({ system, prompt, images: opts.images, maxTokens: opts.maxTokens || 2000, temperature: opts.temperature ?? 0.8 });
      return { data, ai: true };
    } catch (e) {
      toast('AI did not answer (' + String(e.message).slice(0, 90) + '). Used the built-in version.', 5000);
      return { data: fallback(), ai: false };
    }
  }
  const who = r => r.ai ? 'Written by ' + AI.providerLabel + '.' : 'Built-in writer (turn on AI for better words).';

  /* ---------- small helpers ---------- */
  const pad = n => String(n).padStart(2, '0');
  const iso = d => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  const parseDay = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
  const fmtDay = s => s ? parseDay(s).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) : 'no day yet';
  const num = x => { const n = Number(String(x || '').replace(/[, ]/g, '').replace(/k$/i, '000').replace(/m$/i, '000000')); return isFinite(n) ? n : 0; };
  const short = n => n >= 1e6 ? (n / 1e6).toFixed(n >= 1e7 ? 0 : 1) + 'M' : n >= 1e3 ? (n / 1e3).toFixed(n >= 1e4 ? 0 : 1) + 'K' : String(Math.round(n));
  async function copy(text, label = 'Copied') { try { await navigator.clipboard.writeText(text); toast(label); return true; } catch { toast('Copy was blocked. Select the text and copy it yourself.'); return false; } }
  async function saveFile(name, data, type) { return FP.download(name, data, type); }
  function pickFiles({ accept = '', multiple = true, folder = false } = {}) {
    return new Promise(res => {
      const i = document.createElement('input'); i.type = 'file'; i.accept = accept; i.multiple = multiple; if (folder) i.webkitdirectory = true;
      i.style.display = 'none'; document.body.appendChild(i);
      i.onchange = () => { res([...i.files]); i.remove(); };
      i.addEventListener('cancel', () => { res([]); i.remove(); });
      i.click();
    });
  }
  function dropZone(el, onFiles) {
    ['dragenter', 'dragover'].forEach(ev => el.addEventListener(ev, e => { e.preventDefault(); el.classList.add('over'); }));
    ['dragleave', 'drop'].forEach(ev => el.addEventListener(ev, e => { e.preventDefault(); el.classList.remove('over'); }));
    el.addEventListener('drop', e => { if (e.dataTransfer.files.length) onFiles([...e.dataTransfer.files]); });
  }
  /** Add files to the library with a status line. Returns media records. */
  async function addFiles(files, statusEl, max = 40) {
    const ok = files.filter(f => /^(image|video|audio)\//.test(f.type)).slice(0, max);
    const out = [];
    for (let i = 0; i < ok.length; i++) {
      if (statusEl) statusEl.textContent = `Reading ${i + 1} of ${ok.length}: ${ok[i].name}`;
      try { out.push(await Store.addMedia(ok[i])); } catch (e) { toast(`Could not read ${ok[i].name}: ${e.message}`); }
    }
    if (statusEl) statusEl.textContent = ok.length ? `${out.length} file${out.length === 1 ? '' : 's'} ready.` : 'Only photos, videos and audio files can be added.';
    return out;
  }

  /* ---------- posts (ideas and plans) ---------- */
  function addPost(p) {
    const post = Object.assign({ id: Store.uid(), title: 'Untitled', kind: 'reel', trial: false, status: p.date ? 'scripted' : 'idea', date: '', time: '19:00', caption: '', projectId: '', versionId: '', approved: false, approvedSig: '', note: '', created: Date.now() }, p);
    S().posts.push(post); Store.save(); return post;
  }
  const sig = p => [p.caption, p.date, p.time, p.projectId, p.versionId, p.kind, p.trial].join('|');
  const trialCount = (day, exceptId) => S().posts.filter(p => p.trial && p.date === day && p.id !== exceptId && p.status !== 'idea').length;

  /* ---------- the idea dialog ---------- */
  let ideaKind = 'reel';
  function openIdea(prefill = {}) {
    const d = $('dlg-idea'); $('idea-title').value = prefill.title || ''; $('idea-date').value = prefill.date || '';
    ideaKind = prefill.kind || 'reel'; [...$('idea-kind').children].forEach(b => b.classList.toggle('on', b.dataset.k === ideaKind));
    d.showModal(); $('idea-title').focus();
  }
  $('idea-kind').onclick = e => { const b = e.target.closest('[data-k]'); if (!b) return; ideaKind = b.dataset.k; [...$('idea-kind').children].forEach(x => x.classList.toggle('on', x === b)); };
  $('idea-cancel').onclick = () => $('dlg-idea').close();
  $('idea-form').addEventListener('submit', e => {
    e.preventDefault(); const title = $('idea-title').value.trim(); if (!title) return;
    addPost({ title, kind: ideaKind === 'unsure' ? suggestKind(title) : ideaKind, date: $('idea-date').value });
    $('dlg-idea').close(); toast(ideaKind === 'unsure' ? `Idea added as a ${suggestKind(title)}: lists and steps read best as slides, moments as reels.` : 'Idea added.');
    route();
  });
  $('side-new').onclick = () => openIdea();
  function suggestKind(t) { return /\b(\d+|tips|steps|things|ways|mistakes|lessons|list|guide|how to|checklist)\b/i.test(t) ? 'carousel' : 'reel'; }

  /* ---------- page header ---------- */
  function head(title, sub, move) {
    return `<h1 class="title">${esc(title)}</h1>${sub ? `<span class="sub">${esc(sub)}</span>` : ''}${move ? `<div class="move"><b>Next best move:</b> ${move}</div>` : ''}`;
  }

  window.App = {
    views, go, route, ask, who, brainText, brainPct, updateBrainPct, copy, saveFile, pickFiles, dropZone, addFiles,
    addPost, sig, trialCount, openIdea, suggestKind, head, iso, parseDay, fmtDay, num, short, pad,
    current: { projectId: null },
    start() {
      window.addEventListener('hashchange', route);
      Store.on(updateBrainPct);
      AI.mountSettings(() => route());
      FP.help({ key: 'reel-lab', title: 'How Reel Lab works', steps: [
        'Fill in Your profile (bottom left): your niche, voice and what you sell. Every script and caption is written from it.',
        'Type an idea on Home, or press "+ New idea". Plan has ideas, scripts and opening lines; Make has the video editor and carousel builder.',
        'Drag finished posts onto Calendar, and log how they did in Results so the next ideas get better.'],
        note: 'Want to look around first? Your profile has "Load the sample creator".' });
      route();
      if (!Store.persistent) toast('This browser is not keeping your work between visits. Use Your profile > Download backup.', 6000);
      // First run on an empty browser: Preem's own Instagram profile loads by itself (and replaces the old Maya
      // sample if that is all there is). ?demo=1 still loads the made-up sample creator. The flag stops either
      // coming back after "Clear everything" in Your profile.
      let first = false;
      try { first = !localStorage.getItem('reellab.mineSeeded'); if (first) { localStorage.setItem('reellab.mineSeeded', '1'); localStorage.setItem('reellab.sampleSeeded', '1'); } } catch (e) { /* storage blocked */ }
      const empty = !Store.state.posts.length && !Store.state.brain.name && !Store.state.projects.length;
      if (new URLSearchParams(location.search).has('demo')) setTimeout(() => views.brain.loadSample && views.brain.loadSample(), 50);
      else if (first && (empty || Store.state.sample === true)) setTimeout(() => views.brain.loadMine && views.brain.loadMine(), 50);
      else if (Store.state.mine && views.brain.upgradeMine && views.brain.upgradeMine()) setTimeout(() => App.route(), 0);
    },
  };
})();

// Light / dark toggle (shared/theme.js): in the sidebar header on desktop, in the top bar on phones.
(function () {
  const mq = matchMedia('(max-width: 900px)');
  const put = () => {
    const b = document.getElementById('theme-toggle'), slot = document.getElementById(mq.matches ? 'tt-bar' : 'tt-side');
    if (b && slot && b.parentNode !== slot) slot.appendChild(b);
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', put); else put();
  try { mq.addEventListener('change', put); } catch (e) {}
})();
