/* Lyric Lab app: UI, AI songwriting, editing, export. */
(function () {
  const $ = id => document.getElementById(id);
  const { toast, esc, download } = window.FP;
  const L = window.LyricOffline;
  const HKEY = 'lyric-lab.history';
  const RHYME_COLORS = 6; // colours live in style.css (--rh0..--rh5), one set per theme
  let song = null;

  // populate selects
  $('genre').innerHTML = Object.keys(L.GENRES).map(g => `<option>${g}</option>`).join('');
  $('vibe').innerHTML = Object.keys(L.VIBES).map(v => `<option>${v}</option>`).join('');
  $('syl').oninput = e => { $('syl-v').textContent = e.target.value; if (song) render(); };
  // the AI button already says when AI is off: the header pill only names the AI that writes
  const setLabel = () => { $('ai-label').textContent = 'Writing with ' + AI.providerLabel; $('ai-label').classList.toggle('hidden', !AI.enabled); };
  AI.mountSettings(setLabel); setLabel();
  FP.help({ key: 'lyric-lab', title: 'How Lyric Lab works', steps: [
    'On the left, pick a genre, vibe and language, and write the moment the song is about.',
    'Press "Write my song". Add names, places or inside jokes and they go into the chorus.',
    'Click any line to edit it. "Keep" holds a line when you press "Rewrite it"; "Rewrite" redoes one line; "Rhymes" finds words that rhyme.'],
    note: 'The small number before each line counts syllables. It turns amber when the line is longer or shorter than you asked for.' });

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
  /* ---------- undo and autosave ---------- */
  // every change that replaces lines (write, rewrite, one-line rewrite, an edit, opening a saved song) can be undone
  const DKEY = 'lyric-lab.draft';
  let undoStack = [];
  function snapshot() {
    if (!song) return;
    undoStack.push(JSON.stringify(song)); if (undoStack.length > 30) undoStack.shift();
    $('btn-undo').disabled = false;
  }
  function undo() {
    if (!undoStack.length) return toast('Nothing to undo.');
    song = JSON.parse(undoStack.pop()); $('btn-undo').disabled = !undoStack.length;
    $('btn-rewrite').disabled = false; render(); toast('Undone.');
  }
  function saveDraft() { if (!song) return; try { localStorage.setItem(DKEY, JSON.stringify({ song, opts: opts(), chords: { transpose, mode: $('ch-mode').value, show: $('ch-show').checked }, at: Date.now() })); } catch { /* storage full: the draft is just not kept */ } }
  function setOpts(o) {
    ['genre', 'vibe', 'lang', 'scheme', 'structure'].forEach(k => { if (o[k] != null && [...$(k).options].some(x => (x.value || x.text) === o[k])) $(k).value = o[k]; });
    if (o.syllables) { $('syl').value = o.syllables; $('syl-v').textContent = o.syllables; }
    $('story').value = o.story || ''; $('details').value = o.details || '';
  }

  async function write(rewrite) {
    const o = opts();
    const prev = rewrite ? song : null;
    snapshot();
    $('btn-write').disabled = $('btn-rewrite').disabled = true;
    $('status').textContent = AI.enabled ? 'Writing with ' + AI.providerLabel + '...' : 'Writing offline...';
    try {
      if (AI.enabled) {
        try { song = await aiSong(o, prev); }
        catch (e) { toast('AI failed (' + e.message.slice(0, 80) + '). Used the offline writer.', 5000); song = L.generate(o, prev); }
      } else song = L.generate(o, prev);
      if (!song.suno) song.suno = L.sunoPrompt(o);
      if (prev && prev.id) song.id = prev.id; // a rewrite is the same song: Save updates its entry instead of adding a copy
      $('status').textContent = song.source === 'ai' ? 'Written by ' + AI.providerLabel + '.' : 'Offline draft. Turn AI on (AI button) for much better lyrics.';
      render();
    } finally { $('btn-write').disabled = false; $('btn-rewrite').disabled = !song; }
  }

  async function rewriteOne(si, li) {
    const o = opts();
    let line = null;
    if (AI.enabled) { try { line = await aiLine(o, song, si, li); } catch (e) { toast('AI failed, used offline line'); } }
    try { if (!line) line = L.rewriteLine(o, song, si, li); } catch { line = null; }
    if (!line) { toast('Could not find a new line for that one. Try again or edit it.'); render(); return; }
    snapshot(); setLine(si, li, line); render();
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
      keys.forEach(k => { if (counts[k] > 1 && !(k in colorOf)) colorOf[k] = c++ % RHYME_COLORS; });
      const chordStrip = $('ch-show').checked ? `<div class="chord-strip">${prog().sections[MU.SECTION_OF(s.type)].chords.map(c => `<span>${c}</span>`).join('')}</div>` : '';
      return `<div class="sec"><h3>${esc(s.type)}${s.repeat ? ' <small class="muted">(repeat)</small>' : ''}</h3>${chordStrip}` + s.lines.map((l, li) => {
        const syl = L.syllables(l, o.lang), off = Math.abs(syl - o.syllables) > Math.max(2, o.syllables * 0.3);
        const locked = s.locked && s.locked[li];
        const m = l.match(/^(.*?)(\S+)(\s*)$/);
        const color = colorOf[keys[li]];
        const html = m && color !== undefined ? esc(m[1]) + `<span class="rh rh${color}">${esc(m[2])}</span>` : esc(l);
        return `<div class="line${locked ? ' locked' : ''}" data-s="${si}" data-l="${li}">
          <span class="syl${off ? ' off' : ''}" title="syllables">${syl}</span>
          <span class="txt" contenteditable="true" spellcheck="false">${html}</span>
          <button data-act="lock" class="${locked ? 'on' : ''}" title="${locked ? 'Unlock this line' : 'Keep this line when rewriting'}" aria-label="${locked ? 'Unlock this line' : 'Keep this line when rewriting'}">${locked ? '&#128274;' : '&#128275;'}<span class="act-txt">${locked ? 'Kept' : 'Keep'}</span></button>
          <button data-act="redo" title="Rewrite this line" aria-label="Rewrite this line">&#8635;<span class="act-txt">Rewrite</span></button>
          <button data-act="rhyme" title="Find rhymes for the last word" aria-label="Find rhymes for the last word">Aa<span class="act-txt">Rhymes</span></button></div>`;
      }).join('') + '</div>';
    }).join('');
    const words = song.sections.reduce((a, s) => a + s.lines.join(' ').split(/\s+/).filter(Boolean).length, 0);
    $('song-meta').textContent = `${song.sections.length} sections, ${song.sections.reduce((a, s) => a + s.lines.length, 0)} lines, ${words} words`;
    saveDraft();
  }

  $('sections').addEventListener('click', e => {
    const btn = e.target.closest('button'); if (!btn) return;
    const row = btn.closest('.line'); const si = +row.dataset.s, li = +row.dataset.l;
    if (btn.dataset.act === 'lock') {
      const s = song.sections[si]; s.locked = s.locked || []; s.locked[li] = !s.locked[li]; render();
    } else if (btn.dataset.act === 'redo') { btn.textContent = '...'; rewriteOne(si, li); }
    else if (btn.dataset.act === 'rhyme') { showTool('rhymes'); findRhymes(song.sections[si].lines[li].trim().split(/\s+/).pop().replace(/[^\p{L}']/gu, '')); $('tools').scrollIntoView({ behavior: 'smooth', block: 'nearest' }); }
  });
  $('sections').addEventListener('focusout', e => {
    const t = e.target.closest('.txt'); if (!t) return;
    const row = t.closest('.line'); const text = t.textContent.replace(/\s+/g, ' ').trim();
    const si = +row.dataset.s, li = +row.dataset.l;
    if (text && text !== song.sections[si].lines[li]) { snapshot(); setLine(si, li, text); render(); }
    else if (!text) render(); // emptied line: put the old text back instead of leaving a blank row
  });
  $('sections').addEventListener('keydown', e => { if (e.key === 'Enter' && e.target.closest('.txt')) { e.preventDefault(); e.target.blur(); } });
  $('title').oninput = e => { song.title = e.target.value; song.titleLocked = true; $('print-title').textContent = song.title; saveDraft(); };
  $('suno-text').oninput = e => { song.suno = e.target.value; saveDraft(); };
  $('btn-undo').onclick = undo;
  document.addEventListener('keydown', e => {
    if ((e.ctrlKey || e.metaKey) && !e.shiftKey && e.key.toLowerCase() === 'z' && !e.target.closest('input,textarea,select,[contenteditable]') && !document.querySelector('dialog[open]')) { e.preventDefault(); undo(); }
  });

  /* ---------- export ---------- */
  function asText() {
    const withChords = $('ch-show').checked, p = prog();
    return song.title + (withChords ? `\nKey: ${p.label}${p.capo ? ` (capo ${p.capo.fret}, play ${p.capo.shape} shapes)` : ''}` : '') + '\n\n' +
      song.sections.map(s => '[' + s.type + ']\n' + (withChords ? '| ' + p.sections[MU.SECTION_OF(s.type)].chords.join(' | ') + ' |\n' : '') + s.lines.join('\n')).join('\n\n') + '\n';
  }

  /* ---------- writing tools: chords, rhymes, tempo ---------- */
  const MU = window.LyricMusic;
  let transpose = 0;
  const prog = () => MU.progression($('genre').value, $('vibe').value, { transpose, mode: $('ch-mode').value || undefined });
  function renderChords() {
    const p = prog();
    $('ch-key').textContent = 'Key: ' + p.label;
    $('ch-capo').textContent = p.capo ? `Guitar: capo on fret ${p.capo.fret}, then play the ${p.capo.shape} shapes.` : 'Guitar: open chords, no capo needed.';
    $('ch-grid').innerHTML = Object.entries(p.sections).map(([sec, s]) => `<div class="ch-row"><span class="sec-name">${sec === 'Pre' ? 'Pre-chorus' : sec}</span>${s.chords.map((c, i) => `<span class="chord" title="${s.roman[i]}">${c}<small>${s.roman[i]}</small></span>`).join('')}</div>`).join('');
  }
  $('ch-up').onclick = () => { transpose++; renderChords(); if (song) render(); };
  $('ch-down').onclick = () => { transpose--; renderChords(); if (song) render(); };
  // other settings that change what is written are kept with the draft too
  ['lang', 'scheme', 'structure', 'story', 'details', 'ch-mode', 'genre', 'vibe'].forEach(id => $(id).addEventListener('change', saveDraft));
  ['ch-mode', 'genre', 'vibe'].forEach(id => $(id).addEventListener('change', () => { renderChords(); if (song && $('ch-show').checked) render(); }));
  $('ch-show').onchange = () => { if (song) render(); };

  function findRhymes(word) {
    $('rh-q').value = word;
    const extra = song ? song.sections.flatMap(s => s.lines.map(l => l.trim().split(/\s+/).pop())) : [];
    const r = MU.rhymes(word, extra);
    const chips = list => list.map(x => `<button class="rw" data-w="${esc(x.word)}">${esc(x.word)}<small>${x.syl}</small></button>`).join('');
    $('rh-out').innerHTML = !word.trim() ? '' : (r.perfect.length ? `<h4>Rhymes with "${esc(word)}"</h4><div class="rws">${chips(r.perfect)}</div>` : `<p class="muted">No exact rhymes for "${esc(word)}" in the word list.</p>`) +
      (r.near.length ? `<h4>Near rhymes (same vowel)</h4><div class="rws near">${chips(r.near)}</div>` : '');
  }
  $('rh-go').onclick = () => findRhymes($('rh-q').value);
  $('rh-q').onkeydown = e => { if (e.key === 'Enter') findRhymes(e.target.value); };
  $('rh-out').onclick = async e => { const b = e.target.closest('[data-w]'); if (!b) return; try { await navigator.clipboard.writeText(b.dataset.w); toast(`Copied "${b.dataset.w}"`); } catch { toast(b.dataset.w); } };

  let taps = [], bpm = null, metroTimer = 0, ac = null;
  function tap() {
    const t = performance.now();
    if (taps.length && t - taps[taps.length - 1] > 2500) taps = []; // a long pause starts over
    taps.push(t); if (taps.length > 12) taps.shift();
    bpm = MU.bpmFromTaps(taps);
    $('bpm').textContent = bpm || '…'; $('bpm-use').disabled = !bpm;
    $('bpm-word').textContent = bpm ? MU.tempoWord(bpm) + '. Keep tapping to refine it.' : `${Math.max(0, 4 - taps.length)} more tap${4 - taps.length === 1 ? '' : 's'}...`;
    $('tap').classList.remove('hit'); void $('tap').offsetWidth; $('tap').classList.add('hit');
    if (metroTimer) startMetro();
  }
  function click(accent) {
    ac = ac || new (window.AudioContext || window.webkitAudioContext)();
    const o = ac.createOscillator(), g = ac.createGain(), t = ac.currentTime;
    o.frequency.value = accent ? 1500 : 1000; g.gain.setValueAtTime(0.25, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.05);
    o.connect(g).connect(ac.destination); o.start(t); o.stop(t + 0.06);
  }
  function startMetro() {
    clearInterval(metroTimer); const b = bpm || (L.GENRES[$('genre').value] || {}).bpm || 100; let n = 0;
    metroTimer = setInterval(() => click(n++ % 4 === 0), 60000 / b); $('metro').innerHTML = `&#9632; Stop (${b} BPM)`;
  }
  $('tap').onclick = tap;
  $('metro').onclick = () => { if (metroTimer) { clearInterval(metroTimer); metroTimer = 0; $('metro').innerHTML = '&#9654; Metronome'; } else startMetro(); };
  $('bpm-reset').onclick = () => { taps = []; bpm = null; $('bpm').textContent = '-'; $('bpm-use').disabled = true; $('bpm-word').textContent = 'Tap at least 4 times along with the beat in your head.'; };
  $('bpm-use').onclick = () => {
    if (!bpm) return;
    const cur = $('suno-text').value;
    const next = /\b\d{2,3}\s*bpm\b/i.test(cur) ? cur.replace(/\b\d{2,3}\s*bpm\b/i, bpm + ' bpm') : (cur ? cur.replace(/\s*$/, '') + ', ' : '') + bpm + ' bpm';
    $('suno-text').value = next; if (song) { song.suno = next; saveDraft(); } toast(`Music prompt set to ${bpm} BPM.`);
  };
  document.addEventListener('keydown', e => { if ((e.key === 't' || e.key === 'T') && !e.target.closest('input,textarea,select,[contenteditable]') && !$('tools').querySelector('[data-pane=tempo]').classList.contains('hidden')) tap(); });

  function showTool(name) {
    document.querySelectorAll('#tool-tabs button').forEach(b => { b.classList.toggle('active', b.dataset.tool === name); b.setAttribute('aria-selected', b.dataset.tool === name); });
    document.querySelectorAll('#tools [data-pane]').forEach(p => p.classList.toggle('hidden', p.dataset.pane !== name));
  }
  $('tool-tabs').onclick = e => { const b = e.target.closest('[data-tool]'); if (b) showTool(b.dataset.tool); };
  renderChords();
  $('btn-copy').onclick = async () => { try { await navigator.clipboard.writeText(asText()); toast('Lyrics copied'); } catch { toast('Copy was blocked here. Select the text and copy it yourself.'); } };
  $('btn-copy-suno').onclick = async () => { try { await navigator.clipboard.writeText(song.suno); toast('Music prompt copied'); } catch { toast('Copy was blocked here. Select the text and copy it yourself.'); } };
  $('btn-txt').onclick = () => download((song.title || 'song').replace(/[^\w\- ]+/g, '') + '.txt', asText(), 'text/plain');
  $('btn-print').onclick = () => FP.print();

  /* ---------- history ---------- */
  const hist = () => { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } };
  // First run only: three saved songs (written by the offline writer) so History is not empty. Each title says
  // "(sample)"; Delete removes them and the flag keeps them from coming back.
  if (!localStorage.getItem(HKEY + '.sampleSeeded')) {
    localStorage.setItem(HKEY + '.sampleSeeded', '1');
    if (!hist().length) {
      const d = 864e5, now = Date.now();
      const seeds = [
        { genre: 'Indie folk', vibe: 'Nostalgic', lang: 'en', scheme: 'AABB', structure: 'vc', syllables: 9, story: 'we missed the last train and walked home in the rain, singing badly', details: 'Ria, FC Road, chai at 2am', ago: 1 },
        { genre: 'Bollywood', vibe: 'Romantic', lang: 'hinglish', scheme: 'ABAB', structure: 'full', syllables: 10, story: 'first monsoon in a new city, sharing one umbrella on Marine Drive', details: 'Marine Drive, cutting chai', ago: 4 },
        { genre: 'Pop', vibe: 'Happy', lang: 'en', scheme: 'XAXA', structure: 'short', syllables: 8, story: 'my best friend finally passed her driving test after three tries', details: 'Anu, the little red car', ago: 11 }];
      try {
        localStorage.setItem(HKEY, JSON.stringify(seeds.map((s, i) => {
          const { ago, ...o } = s, sg = L.generate(o, null);
          sg.suno = sg.suno || L.sunoPrompt(o); sg.title = (sg.title || 'Untitled') + ' (sample)'; sg.id = now - ago * d + i;
          return { id: sg.id, title: sg.title, opts: o, song: sg, savedAt: now - ago * d, sample: true };
        })));
      } catch (e) { /* the writer failed: leave History empty rather than break the page */ }
    }
  }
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
    const LANG = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi' };
    $('history-list').innerHTML = h.length ? h.map(x => {
      const first = ((x.song.sections.find(s => /chorus|hook/i.test(s.type)) || x.song.sections[0] || { lines: [] }).lines[0] || '');
      return `<div class="hist-item"><b>${esc(x.title)}</b><small class="muted">${esc(x.opts.genre)} / ${esc(x.opts.vibe)} / ${LANG[x.opts.lang] || ''} / ${new Date(x.savedAt).toLocaleDateString()}</small>
      ${first ? `<small class="hist-hook">"${esc(first)}"</small>` : ''}
      <button data-open="${x.id}">Open</button><button class="danger" data-del="${x.id}" aria-label="Delete ${esc(x.title)}">Delete</button></div>`;
    }).join('') : '<div class="empty">No saved songs yet. Write one and press Save.</div>';
    if (!$('dlg-history').open) $('dlg-history').showModal();
  };
  $('history-list').onclick = async e => {
    const open = e.target.dataset.open, del = e.target.dataset.del;
    if (open) {
      const x = hist().find(s => String(s.id) === open); if (!x) return;
      snapshot(); setOpts(x.opts);
      song = JSON.parse(JSON.stringify(x.song)); $('btn-rewrite').disabled = false; renderChords(); render(); $('dlg-history').close();
      $('status').textContent = `Opened "${x.title}". Undo goes back to what you had before.`;
    }
    if (del) {
      const x = hist().find(s => String(s.id) === del); if (!x) return;
      if (!await FP.confirm(`"${x.title}" is removed from Saved songs.`, { title: 'Delete this song?', ok: 'Delete', danger: true })) return;
      localStorage.setItem(HKEY, JSON.stringify(hist().filter(s => String(s.id) !== del))); $('btn-history').onclick();
    }
  };
  $('history-close').onclick = () => $('dlg-history').close();

  $('btn-write').onclick = () => write(false);
  $('btn-rewrite').onclick = () => write(true);
  // ?demo=1: an offline draft with chords showing, for a first look
  if (new URLSearchParams(location.search).has('demo')) {
    $('story').value = 'we missed the last train and walked home in the rain, singing badly'; $('details').value = 'Ria, FC Road, chai at 2am';
    $('ch-show').checked = true;
    song = L.generate(opts(), null); song.suno = song.suno || L.sunoPrompt(opts()); $('btn-rewrite').disabled = false;
    $('status').textContent = AI.enabled ? 'Sample song. Press "Write my song" to write yours with ' + AI.providerLabel + '.' : 'Sample song. "Write my song" works offline; turn AI on (AI button) for much better lyrics.'; render();
  } else {
    // the last song you were working on comes back after a reload or a closed tab
    try {
      const d = JSON.parse(localStorage.getItem(DKEY));
      if (d && d.song && Array.isArray(d.song.sections) && d.song.sections.length) {
        setOpts(d.opts || {}); song = d.song;
        if (d.chords) { transpose = +d.chords.transpose || 0; $('ch-mode').value = ['major', 'minor'].includes(d.chords.mode) ? d.chords.mode : ''; $('ch-show').checked = !!d.chords.show; }
        $('btn-rewrite').disabled = false; renderChords(); render();
        $('status').textContent = `Restored your last draft (${new Date(d.at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}).`;
      }
    } catch { /* a broken draft is ignored */ }
  }
})();
