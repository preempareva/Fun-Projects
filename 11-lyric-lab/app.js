/* Lyric Lab app: UI, AI songwriting, editing, export. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const L = window.LyricOffline;
  const HKEY = 'lyric-lab.history';
  const RHYME_COLORS = ['#ff7ab6', '#7cc6ff', '#ffd166', '#8ef0a7', '#c39bff', '#ff9f68'];
  let song = null;

  // populate selects
  $('genre').innerHTML = Object.keys(L.GENRES).map(g => `<option>${g}</option>`).join('');
  $('vibe').innerHTML = Object.keys(L.VIBES).map(v => `<option>${v}</option>`).join('');
  $('syl').oninput = e => { $('syl-v').textContent = e.target.value; if (song) render(); };
  const setLabel = () => { $('ai-label').textContent = AI.providerLabel; };
  AI.mountSettings(setLabel); setLabel();

  function opts() {
    return { genre: $('genre').value, vibe: $('vibe').value, lang: $('lang').value, scheme: $('scheme').value,
      structure: $('structure').value, syllables: +$('syl').value, story: $('story').value.trim(), details: $('details').value.trim() };
  }

  /* ---------- AI prompts ---------- */
  const SYSTEM = 'You are a professional songwriter and topline writer. You write vivid, specific, singable lyrics with concrete images, not cliches. You follow rhyme schemes and syllable targets closely.';
  function langRule(o) {
    if (o.lang === 'hi') return 'Write in Hindi using Devanagari script.';
    if (o.lang === 'hinglish') return 'Write in Hinglish: Hindi and English mixed naturally, in Roman script, the way people text in India.';
    return 'Write in English.';
  }
  function structureSpec(o) {
    return L.STRUCTURES[o.structure].map(([t, n]) => `${t} (${n} lines)`).join(', ');
  }
  async function aiSong(o, prev) {
    const lockedInfo = prev ? '\nKEEP these locked lines exactly, in the same section and position, and write everything else fresh around them so it still rhymes and flows:\n' +
      prev.sections.map((s, si) => s.lines.map((l, li) => (s.locked && s.locked[li]) ? `- section ${si} "${s.type}", line ${li}: ${l}` : null).filter(Boolean).join('\n')).filter(Boolean).join('\n') : '';
    const prompt = `Write a ${o.vibe.toLowerCase()} ${o.genre} song.
${langRule(o)}
Structure, in order: ${structureSpec(o)}. Repeat choruses/hooks word for word unless a locked line says otherwise.
Rhyme scheme within each section: ${o.scheme === 'Free' ? 'free, but use internal rhyme' : o.scheme}.
Aim for about ${o.syllables} syllables per line so it is singable.
The moment / story: ${o.story || '(none given: invent a specific, relatable moment)'}
Personal details to weave in, at least one inside the chorus hook: ${o.details || '(none)'}
The title must come from the hook line.${lockedInfo}
Return JSON: {"title": string, "sections": [{"type": string, "lines": [string]}], "suno_style": "comma-separated music style prompt under 200 characters: genre, mood, instruments, bpm, vocal type, language"}`;
    const data = await AI.json({ system: SYSTEM, prompt, maxTokens: 2500 });
    if (!data || !Array.isArray(data.sections)) throw new Error('AI reply missing sections');
    const sections = data.sections.map((s, si) => {
      const sec = { type: String(s.type || 'Section'), lines: (s.lines || []).map(String).filter(Boolean) };
      const p = prev && prev.sections[si];
      if (p && p.locked) { sec.locked = p.locked.slice(0, sec.lines.length); p.lines.forEach((l, li) => { if (p.locked[li]) sec.lines[li] = l; }); }
      return sec;
    });
    return { title: prev && prev.titleLocked ? prev.title : String(data.title || 'Untitled'), sections, suno: String(data.suno_style || L.sunoPrompt(o)), source: 'ai' };
  }
  async function aiLine(o, s, si, li) {
    const sec = s.sections[si];
    const prompt = `${langRule(o)} Here is the "${sec.type}" section of a ${o.vibe.toLowerCase()} ${o.genre} song:
${sec.lines.map((l, i) => (i === li ? '>> ' : '   ') + l).join('\n')}
Rewrite ONLY the line marked >> so it is fresher and more specific, keeps the rhyme scheme (${o.scheme}) with its partner line, and has about ${o.syllables} syllables.
Return JSON: {"line": string}`;
    const data = await AI.json({ system: SYSTEM, prompt, maxTokens: 200 });
    return String(data.line || '').trim();
  }

  /* ---------- actions ---------- */
  async function write(rewrite) {
    const o = opts();
    const prev = rewrite ? song : null;
    $('btn-write').disabled = $('btn-rewrite').disabled = true;
    $('status').textContent = AI.enabled ? 'Writing with ' + AI.providerLabel + '...' : 'Writing offline...';
    try {
      if (AI.enabled) {
        try { song = await aiSong(o, prev); }
        catch (e) { toast('AI failed (' + e.message.slice(0, 80) + '). Used the offline writer.', 5000); song = L.generate(o, prev); }
      } else song = L.generate(o, prev);
      if (!song.suno) song.suno = L.sunoPrompt(o);
      $('status').textContent = song.source === 'ai' ? 'Written by ' + AI.providerLabel + '.' : 'Offline draft. Turn on AI (gear, bottom right) for much better lyrics.';
      render();
    } finally { $('btn-write').disabled = false; $('btn-rewrite').disabled = !song; }
  }

  async function rewriteOne(si, li) {
    const o = opts();
    let line = null;
    if (AI.enabled) { try { line = await aiLine(o, song, si, li); } catch (e) { toast('AI failed, used offline line'); } }
    if (!line) line = L.rewriteLine(o, song, si, li);
    setLine(si, li, line); render();
  }

  // edits to a chorus or hook apply to every copy of it
  function setLine(si, li, text) {
    const t = song.sections[si].type;
    const linked = /chorus|hook/i.test(t) ? song.sections.filter(s => s.type === t) : [song.sections[si]];
    const old = song.sections[si].lines[li];
    linked.forEach(s => { if (s.lines[li] === old || s === song.sections[si]) s.lines[li] = text; });
  }

  /* ---------- render ---------- */
  function render() {
    $('empty').classList.add('hidden'); $('song').classList.remove('hidden'); $('suno').classList.remove('hidden');
    $('title').value = song.title; $('print-title').textContent = song.title;
    $('suno-text').value = song.suno;
    const o = opts();
    $('sections').innerHTML = song.sections.map((s, si) => {
      // color rhyme groups that occur at least twice inside the section
      const keys = s.lines.map(l => L.rhymeKey(l));
      const counts = {}; keys.forEach(k => { counts[k] = (counts[k] || 0) + 1; });
      const colorOf = {}; let c = 0;
      keys.forEach(k => { if (counts[k] > 1 && !(k in colorOf)) colorOf[k] = RHYME_COLORS[c++ % RHYME_COLORS.length]; });
      return `<div class="sec"><h3>${esc(s.type)}${s.repeat ? ' <small class="muted">(repeat)</small>' : ''}</h3>` + s.lines.map((l, li) => {
        const syl = L.syllables(l, o.lang), off = Math.abs(syl - o.syllables) > Math.max(2, o.syllables * 0.3);
        const locked = s.locked && s.locked[li];
        const m = l.match(/^(.*?)(\S+)(\s*)$/);
        const color = colorOf[keys[li]];
        const html = m && color ? esc(m[1]) + `<span class="rh" style="background:${color}33;color:${color}">${esc(m[2])}</span>` : esc(l);
        return `<div class="line${locked ? ' locked' : ''}" data-s="${si}" data-l="${li}">
          <span class="syl${off ? ' off' : ''}" title="syllables">${syl}</span>
          <span class="txt" contenteditable="true" spellcheck="false">${html}</span>
          <button data-act="lock" class="${locked ? 'on' : ''}" title="${locked ? 'Unlock' : 'Lock (keep on rewrite)'}">${locked ? '&#128274;' : '&#128275;'}</button>
          <button data-act="redo" title="Rewrite this line">&#8635;</button></div>`;
      }).join('') + '</div>';
    }).join('');
  }

  $('sections').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const row = btn.closest('.line'); const si = +row.dataset.s, li = +row.dataset.l;
    if (btn.dataset.act === 'lock') {
      const s = song.sections[si]; s.locked = s.locked || []; s.locked[li] = !s.locked[li]; render();
    } else if (btn.dataset.act === 'redo') { btn.textContent = '...'; rewriteOne(si, li); }
  });
  $('sections').addEventListener('focusout', e => {
    const t = e.target.closest('.txt'); if (!t) return;
    const row = t.closest('.line'); const text = t.textContent.replace(/\s+/g, ' ').trim();
    const si = +row.dataset.s, li = +row.dataset.l;
    if (text && text !== song.sections[si].lines[li]) { setLine(si, li, text); render(); }
  });
  $('sections').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('.txt')) { e.preventDefault(); e.target.blur(); } });
  $('title').oninput = e => { song.title = e.target.value; song.titleLocked = true; $('print-title').textContent = song.title; };
  $('suno-text').oninput = e => { song.suno = e.target.value; };

  /* ---------- export ---------- */
  function asText() {
    return song.title + '\n\n' + song.sections.map(s => '[' + s.type + ']\n' + s.lines.join('\n')).join('\n\n') + '\n';
  }
  $('btn-copy').onclick = async () => { await navigator.clipboard.writeText(asText()); toast('Lyrics copied'); };
  $('btn-copy-suno').onclick = async () => { await navigator.clipboard.writeText(song.suno); toast('Music prompt copied'); };
  $('btn-txt').onclick = () => download((song.title || 'song').replace(/[^\w\- ]+/g, '') + '.txt', asText(), 'text/plain');
  $('btn-print').onclick = () => window.print();

  /* ---------- history ---------- */
  const hist = () => { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } };
  $('btn-save').onclick = () => {
    const h = hist(); const o = opts();
    const id = song.id || Date.now();
    song.id = id;
    const entry = { id, title: song.title, opts: o, song, savedAt: Date.now() };
    const i = h.findIndex(x => x.id === id); if (i >= 0) h[i] = entry; else h.unshift(entry);
    localStorage.setItem(HKEY, JSON.stringify(h.slice(0, 100))); toast('Saved "' + song.title + '"');
  };
  $('btn-history').onclick = () => {
    const h = hist();
    $('history-list').innerHTML = h.length ? h.map(x => `<div class="hist-item"><b>${esc(x.title)}</b><small class="muted">${esc(x.opts.genre)} / ${esc(x.opts.vibe)} / ${new Date(x.savedAt).toLocaleDateString()}</small>
      <button data-open="${x.id}">Open</button><button class="danger" data-del="${x.id}">Delete</button></div>`).join('') : '<div class="empty">No saved songs yet.</div>';
    $('dlg-history').showModal();
  };
  $('history-list').onclick = e => {
    const open = e.target.dataset.open, del = e.target.dataset.del;
    if (open) {
      const x = hist().find(s => String(s.id) === open); if (!x) return;
      ['genre', 'vibe', 'lang', 'scheme', 'structure'].forEach(k => { $(k).value = x.opts[k]; });
      $('syl').value = x.opts.syllables; $('syl-v').textContent = x.opts.syllables;
      $('story').value = x.opts.story; $('details').value = x.opts.details;
      song = x.song; $('btn-rewrite').disabled = false; render(); $('dlg-history').close();
    }
    if (del) { localStorage.setItem(HKEY, JSON.stringify(hist().filter(s => String(s.id) !== del))); $('btn-history').onclick(); }
  };
  $('history-close').onclick = () => $('dlg-history').close();

  $('btn-write').onclick = () => write(false);
  $('btn-rewrite').onclick = () => write(true);
})();
