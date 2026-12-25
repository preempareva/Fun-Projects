/* NotchPrompter (web): notch teleprompter with voice control, speech-following and always-on-top pop-out. */
(function () {
  // cached lookups: the notch can move into the pop-out window's document, so ids must resolve once
  const cache = {};
  const $ = id => cache[id] || (cache[id] = document.getElementById(id));
  // everything inside the notch is looked up now, while it is still in this document (after a pop-out it is not)
  document.querySelectorAll('#notch [id]').forEach(el => { cache[el.id] = el; });
  const { toast, esc } = window.FP;
  const KEY = 'notch-prompter.v2', SKEY = 'notch-prompter.scripts';
  AI.mountSettings();
  FP.help({ key: 'notch-prompter', title: 'How NotchPrompter works', steps: [
    'Paste or write your script on the left. A line starting with # becomes a section you can jump to.',
    'Press Start (or Space). The text scrolls in the box at the top of the screen, right under your webcam, so you keep eye contact.',
    'Too fast or slow? Drag Speed, or press the up and down arrow keys while it runs.'],
    note: 'Meeting helper (below) listens for questions on a call and shows a short answer from your notes. It needs AI.' });

  const DEFAULT_SCRIPT = `# Intro
Hi everyone, thanks for joining.

Today I want to cover three things: where we are, what changed this week, and what I need from you. [pause]

# Status
First, where we are. We are *on track* for the launch, and the last two blockers were closed yesterday.

Second, what changed. We moved the review to Thursday so design has one more day.

# Ask
Finally, what I need from you: please share feedback on the draft by *Wednesday evening*. [pause]

Thanks. Let's open it up for questions.`;
  const st = Object.assign({ speed: 45, font: 26, family: 'system', width: 560, height: 170, opacity: 92, pos: 'top-center', mirror: false, hl: true, voice: 'off', sens: 18, countdown: true, target: 0 }, JSON.parse(localStorage.getItem(KEY) || '{}'));
  const FAMILIES = { system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif', georgia: 'Georgia, "Times New Roman", serif', consolas: 'Consolas, "Cascadia Mono", Menlo, monospace' };
  const saveSt = () => localStorage.setItem(KEY, JSON.stringify(st));
  /** Puts new text in the script box as one edit, so Ctrl+Z in the box brings the old text back. */
  function setScript(text) {
    const box = $('text');
    box.focus(); box.select();
    let ok = false; try { ok = document.execCommand('insertText', false, text); } catch { /* not supported */ }
    if (!ok || box.value !== text) box.value = text;
  }

  /* ---------- script rendering ---------- */
  let words = [], wordEls = [], cueEls = [], secEls = [], paraEls = [], y = 0, running = false, curWord = 0;
  /**
   * Script markup (all optional):
   *   # Heading     a section title shown in the notch and in the jump list (not read aloud, not counted)
   *   [pause]       a pause cue; at constant speed the scroll holds for 1.5 s when it reaches the line
   *   *words*       emphasis, shown in the accent colour
   */
  function renderScript() {
    const txt = $('text').value;
    let i = 0, sec = 0, em = false; words = [];
    // blocks split on blank lines; inside a block, heading lines stand alone and the other lines form one paragraph
    const blocks = [];
    txt.split(/\n\s*\n/).forEach(b => {
      let para = [];
      b.split('\n').forEach(line => {
        if (/^\s*#{1,3}\s+/.test(line)) { if (para.length) blocks.push(para.join(' ')); para = []; blocks.push(line.trim()); }
        else if (line.trim()) para.push(line.trim());
      });
      if (para.length) blocks.push(para.join(' '));
    });
    const html = blocks.map(line => {
      if (/^#{1,3}\s+/.test(line)) return `<h4 class="sec" data-sec="${sec++}">${esc(line.replace(/^#+\s+/, ''))}</h4>`;
      return '<p>' + line.split(/\s+/).filter(Boolean).map(w => {
        if (/^\[(pause|breathe|beat)\]$/i.test(w)) return `<span class="cue">${esc(w.slice(1, -1).toLowerCase())}</span>`;
        const open = w.startsWith('*'), close = /\*[.,!?;:'")]*$/.test(w) && w.length > 1;
        const clean = w.replace(/\*/g, '');
        if (!clean) return '';
        if (open) em = true;
        const cls = 'w' + (em ? ' em' : '');
        if (close) em = false;
        words.push(norm(clean)); return `<span class="${cls}" data-i="${i++}">${esc(clean)}</span>`;
      }).join(' ') + '</p>';
    }).join('') + '<p style="height:60vh"></p>';
    $('script').innerHTML = html;
    wordEls = [...$('script').querySelectorAll('.w')];
    cueEls = [...$('script').querySelectorAll('.cue')].map(el => ({ el, done: false }));
    secEls = [...$('script').querySelectorAll('.sec')];
    paraEls = [...$('script').querySelectorAll('p, .sec')].filter(el => el.textContent.trim());
    $('sections').innerHTML = secEls.length ? secEls.map((s, k) => `<button type="button" data-jump="${k}">${esc(s.textContent)}</button>`).join('') : '<span class="muted small">Start a line with <span class="kbd"># </span> to add sections you can jump to.</span>';
    const n = words.length;
    // whatever is on screen is the draft, however it got there (typing, a saved script, a file, the helper)
    try { localStorage.setItem(KEY + '.draft', txt); } catch { /* storage full or blocked */ }
    $('words').textContent = n + ' words';
    $('readtime').textContent = '~' + fmtSec(n / 150 * 60) + ' at 150 wpm';
    curWord = Math.min(curWord, Math.max(0, n - 1));
    apply();
  }
  const norm = w => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
  const fmtSec = s => s < 60 ? Math.round(s) + 's' : Math.floor(s / 60) + 'm ' + String(Math.round(s % 60)).padStart(2, '0') + 's';

  function apply() {
    const r = document.documentElement.style;
    r.setProperty('--np-w', st.width + 'px'); r.setProperty('--np-h', st.height + 'px'); r.setProperty('--np-font', st.font + 'px'); r.setProperty('--np-op', st.opacity / 100);
    r.setProperty('--np-family', FAMILIES[st.family] || FAMILIES.system); $('family').value = FAMILIES[st.family] ? st.family : 'system';
    if (pipWin) { const pr = pipWin.document.documentElement.style; ['--np-font', '--np-op', '--np-family'].forEach(k => pr.setProperty(k, r.getPropertyValue(k))); }
    $('notch-host').className = 'notch-host ' + st.pos;
    $('notch').classList.toggle('mirror', st.mirror); $('notch').classList.toggle('hl', st.hl);
    ['speed', 'font', 'width', 'height', 'opacity', 'sens'].forEach(k => { $(k).value = st[k]; const v = $('v-' + k); if (v) v.textContent = st[k] + (k === 'opacity' ? '%' : k === 'speed' ? '' : k === 'sens' ? '' : 'px'); });
    $('pos').value = st.pos; $('mirror').checked = st.mirror; $('hl').checked = st.hl; $('voice').value = st.voice;
    $('countdown').checked = st.countdown; if (document.activeElement !== $('target')) $('target').value = st.target || '';
    $('vad-box').classList.toggle('hidden', st.voice !== 'vad');
    draw(); estimate();
  }
  const maxScroll = () => Math.max(0, $('script').scrollHeight - $('viewport').clientHeight * 0.6);
  /** how long the whole script takes at the current constant speed, pause cues included */
  function runTime() { return maxScroll() / (st.speed * st.font / 26) + cueEls.length * 1.5; }
  function estimate() {
    const el = $('speed-est'); if (!el) return;
    el.textContent = words.length ? `whole script takes ~${fmtSec(runTime())} at this speed` : '';
  }
  function draw() { $('script').style.transform = `translateY(${-y}px)` + (st.mirror ? ' scaleX(-1)' : ''); }

  /* ---------- scrolling loop ---------- */
  let last = performance.now(), level = 0, speakingUntil = 0, hlTimer = 0, targetY = null, holdUntil = 0, elapsed = 0;
  function frame(now) {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    if (running) {
      elapsed += dt;
      const pxPerSec = st.speed * st.font / 26;
      if (st.voice === 'off') {
        // hold briefly at [pause] cues as they reach the reading line
        const line = y + $('viewport').clientHeight * 0.38;
        const cue = cueEls.find(c => !c.done && c.el.offsetTop <= line);
        if (cue) { cue.done = true; holdUntil = now + 1500; cue.el.classList.add('hit'); }
        if (now >= holdUntil) y += pxPerSec * dt;
      }
      else if (st.voice === 'vad') { if (now < speakingUntil) y += pxPerSec * dt; }
      else if (st.voice === 'follow' && targetY != null) y += (targetY - y) * Math.min(1, dt * 4);
      const maxY = maxScroll();
      if (y >= maxY) { y = maxY; if (st.voice !== 'follow') { stop(); $('btn-start').textContent = 'Start again'; } }
      draw();
    }
    if (now - hlTimer > 120) { hlTimer = now; highlight(); status(); }
    requestAnimationFrame(frame);
  }
  function highlight() {
    if (!wordEls.length) return;
    const vh = $('viewport').clientHeight, line = y + vh * 0.38;
    let top = null;
    for (const w of wordEls) { if (w.offsetTop + w.offsetHeight > line) { top = w.offsetTop; break; } }
    for (const w of wordEls) w.classList.toggle('line-dim', st.hl && top != null && w.offsetTop !== top);
    if (st.voice !== 'follow') { const idx = wordEls.findIndex(w => w.offsetTop === top); if (idx >= 0) curWord = idx; }
  }
  let wpmSamples = [];
  const clock = s => Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  /** seconds ahead (+) or behind (-) of an even pace that ends exactly at the target time */
  function paceDelta() {
    if (!st.target || !words.length) return null;
    const tgt = st.target * 60, expectedWord = elapsed / tgt * words.length;
    return (curWord - expectedWord) / words.length * tgt;
  }
  function status() {
    const holding = running && performance.now() < holdUntil;
    const atEnd = !running && words.length && y >= maxScroll() - 1 && y > 0;
    $('n-state').textContent = running ? (holding ? 'pause cue' : st.voice === 'vad' ? (performance.now() < speakingUntil ? 'listening: speaking' : 'listening: waiting') : st.voice === 'follow' ? 'following your voice' : 'scrolling') : atEnd ? 'end of script' : 'paused';
    const left = Math.max(0, words.length - curWord);
    $('n-left').textContent = words.length ? `${left} words left, ~${fmtSec(left / 150 * 60)}` : '';
    $('n-time').textContent = elapsed > 0.5 || st.target ? clock(elapsed) + (st.target ? ' / ' + clock(st.target * 60) : '') : '';
    const pd = paceDelta();
    $('n-pace').textContent = pd == null || elapsed < 3 ? '' : Math.abs(pd) < 5 ? 'on pace' : pd > 0 ? `${Math.round(pd)}s ahead` : `${Math.round(-pd)}s behind`;
    $('n-pace').className = pd == null || Math.abs(pd) < 5 ? '' : pd > 0 ? 'ahead' : 'behind';
    $('n-prog').style.width = words.length ? (curWord / Math.max(1, words.length - 1) * 100) + '%' : '0';
    const cur = secEls.filter(s => s.offsetTop <= y + $('viewport').clientHeight * 0.38 + 4).pop();
    $('n-sec').textContent = cur ? cur.textContent : '';
    document.querySelectorAll('#sections [data-jump]').forEach(b => b.classList.toggle('on', cur && +b.dataset.jump === secEls.indexOf(cur)));
    const now = performance.now(); wpmSamples = wpmSamples.filter(s => now - s.t < 20000);
    if (wpmSamples.length > 1) { const a = wpmSamples[0], b = wpmSamples[wpmSamples.length - 1]; const wpm = (b.i - a.i) / ((b.t - a.t) / 60000); $('n-wpm').textContent = wpm > 0 ? Math.round(wpm) + ' wpm' + (wpm > 170 ? ' (slow down)' : wpm < 110 ? ' (a bit slow)' : '') : ''; }
    else $('n-wpm').textContent = '';
  }
  setInterval(() => { if (running) wpmSamples.push({ t: performance.now(), i: curWord }); }, 1000);
  requestAnimationFrame(frame);

  let counting = 0;
  function start() {
    if (counting) return;
    if (!words.length) { $('text').focus(); return toast('The script is empty. Write or paste one first.'); }
    if (words.length && y > 0 && y >= maxScroll() - 1) reset(); // at the end: start again from the top
    if (st.countdown && elapsed < 0.5 && y < 1) {
      // 3-2-1 before the first start (not after a pause)
      let n = 3; const cd = $('n-count'); cd.textContent = n; cd.classList.remove('hidden'); $('btn-start').textContent = 'Cancel';
      counting = setInterval(() => {
        n--; if (n > 0) { cd.textContent = n; return; }
        clearInterval(counting); counting = 0; cd.classList.add('hidden'); go();
      }, 800);
      return;
    }
    go();
  }
  function go() {
    running = true; $('btn-start').textContent = 'Pause'; last = performance.now();
    if (st.voice === 'vad') startMic();
    if (st.voice === 'follow') startFollow();
  }
  function stop() {
    if (counting) { clearInterval(counting); counting = 0; $('n-count').classList.add('hidden'); }
    running = false; $('btn-start').textContent = elapsed > 0.5 ? 'Resume' : 'Start'; stopMic(); stopFollow();
  }
  function reset() { y = 0; curWord = 0; targetY = null; elapsed = 0; holdUntil = 0; cueEls.forEach(c => { c.done = false; c.el.classList.remove('hit'); }); wordEls.forEach(w => w.classList.remove('said', 'here')); wpmSamples = []; if (!running) $('btn-start').textContent = 'Start'; draw(); }
  /** scroll so an element sits on the reading line; cues above it count as passed */
  function jumpTo(el) {
    if (!el) return;
    y = Math.max(0, el.offsetTop - $('viewport').clientHeight * 0.38 + 2); targetY = null;
    cueEls.forEach(c => { c.done = c.el.offsetTop < el.offsetTop; c.el.classList.toggle('hit', c.done); });
    draw(); highlight(); status();
  }
  function nextPara(dir) {
    const line = y + $('viewport').clientHeight * 0.38;
    const el = dir > 0 ? paraEls.find(p => p.offsetTop > line + 4) : paraEls.filter(p => p.offsetTop < line - 4).pop();
    jumpTo(el || (dir < 0 ? paraEls[0] : null));
  }
  $('sections').onclick = e => { const b = e.target.closest('[data-jump]'); if (b) jumpTo(secEls[+b.dataset.jump]); };
  /** speed that finishes the script exactly at the target time (constant-speed mode) */
  $('btn-fit').onclick = () => {
    if (!st.target) return toast('Set a target length first.');
    const maxY = Math.max(1, maxScroll());
    const holds = cueEls.length * 1.5;
    const secs = Math.max(5, st.target * 60 - holds);
    st.speed = Math.max(5, Math.min(200, Math.round(maxY / secs * 26 / st.font)));
    saveSt(); apply(); toast(`Speed set to ${st.speed} so the script ends at ${clock(st.target * 60)}.`);
  };

  /* ---------- voice-activated (mic level) ---------- */
  let mic = null;
  async function startMic() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      const ctx = new AudioContext(), src = ctx.createMediaStreamSource(stream), an = ctx.createAnalyser();
      an.fftSize = 1024; src.connect(an);
      const buf = new Float32Array(an.fftSize);
      const tick = () => {
        if (!mic) return;
        an.getFloatTimeDomainData(buf); let s = 0; for (const v of buf) s += v * v;
        level = Math.sqrt(s / buf.length) * 1000;
        $('meter').style.width = Math.min(100, level) + '%';
        if (level > st.sens) speakingUntil = performance.now() + 450; // keep scrolling briefly between words
        mic.raf = requestAnimationFrame(tick);
      };
      mic = { stream, ctx }; tick();
    } catch (e) { toast('Microphone blocked: ' + e.message); stop(); }
  }
  function stopMic() { if (!mic) return; cancelAnimationFrame(mic.raf); mic.stream.getTracks().forEach(t => t.stop()); mic.ctx.close(); mic = null; $('meter').style.width = 0; }

  /* ---------- speech-following ---------- */
  let rec = null;
  function startFollow() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) { toast('Speech-following needs Chrome or Edge. Using voice-activated mode.'); st.voice = 'vad'; saveSt(); apply(); return startMic(); }
    rec = new SR(); rec.continuous = true; rec.interimResults = true; rec.lang = navigator.language || 'en-US';
    rec.onresult = e => {
      let text = '';
      for (let i = e.resultIndex; i < e.results.length; i++) text += ' ' + e.results[i][0].transcript;
      const heard = text.split(/\s+/).map(norm).filter(Boolean).slice(-6);
      if (!heard.length) return;
      // find where the last spoken words best match the script, searching a window ahead of the cursor
      let best = -1, bestScore = 0;
      const from = Math.max(0, curWord - 4), to = Math.min(words.length - 1, curWord + 40);
      for (let i = from; i <= to; i++) {
        let sc = 0;
        for (let k = 0; k < heard.length; k++) { const wi = i - (heard.length - 1 - k); if (wi >= 0 && words[wi] === heard[k]) sc += 1 + k * 0.2; }
        if (sc > bestScore || (sc === bestScore && sc > 0 && i < best)) { bestScore = sc; best = i; }
      }
      if (best >= 0 && bestScore >= 1.2) moveTo(best);
    };
    rec.onend = () => { if (running && st.voice === 'follow') try { rec.start(); } catch { /* already started */ } };
    rec.onerror = e => { if (e.error === 'not-allowed') { toast('Microphone blocked.'); stop(); } };
    try { rec.start(); } catch { /* ignore */ }
  }
  function moveTo(i) {
    curWord = i;
    wordEls.forEach((w, k) => { w.classList.toggle('said', k < i); w.classList.toggle('here', k === i); });
    const el = wordEls[i]; if (el) targetY = el.offsetTop - $('viewport').clientHeight * 0.38;
  }
  function stopFollow() { if (rec) { const r = rec; rec = null; r.onend = null; try { r.stop(); } catch { /* ignore */ } } }

  /* ---------- always-on-top pop-out (Document Picture-in-Picture) ---------- */
  let pipWin = null;
  $('btn-pip').onclick = async () => {
    if (pipWin) { pipWin.close(); return; }
    if (!('documentPictureInPicture' in window)) return toast('Pop-out needs Chrome or Edge 116+. For screen-share-proof use, run the desktop app.', 5000);
    try { pipWin = await window.documentPictureInPicture.requestWindow({ width: st.width, height: st.height + 20 }); }
    catch (e) { pipWin = null; return toast('The pop-out window was blocked: ' + String(e.message || e).slice(0, 80)); }
    [...document.styleSheets].forEach(ss => {
      try { const s = pipWin.document.createElement('style'); s.textContent = [...ss.cssRules].map(r => r.cssText).join('\n'); pipWin.document.head.appendChild(s); }
      catch { const l = pipWin.document.createElement('link'); l.rel = 'stylesheet'; l.href = ss.href; pipWin.document.head.appendChild(l); }
    });
    pipWin.document.body.classList.add('pip-mode');
    pipWin.document.body.appendChild($('notch'));
    apply();
    pipWin.document.addEventListener('keydown', keys);
    pipWin.addEventListener('pagehide', () => { $('notch-host').appendChild(pipWin.document.getElementById('notch')); pipWin = null; $('btn-pip').textContent = 'Pop out (always on top)'; });
    $('btn-pip').textContent = 'Put it back';
  };

  /* ---------- AI assistant + offline fallbacks ---------- */
  const SYS = 'You write scripts people read aloud from a teleprompter: short sentences, natural spoken rhythm, no stage directions, no headings, no markdown. Paragraphs separated by blank lines.';
  async function assist(kind) {
    const mine = $('text').value.trim(), topic = $('topic').value.trim();
    const secs = +kind;
    let prompt, offline;
    if (secs) {
      // offline, the topic is the subject of the sentences; the script itself would read as nonsense there
      if (!topic && (!mine || !AI.enabled)) { $('topic').focus(); return toast('Type a topic first, e.g. "quarterly results".'); }
      const words = Math.round(secs * 2.5);
      prompt = `Write a ${secs}-second spoken script (about ${words} words) about: ${topic || mine.slice(0, 500)}. Strong first line, one idea per paragraph, clear close.`;
      offline = () => offlineScript(topic || 'this', words);
    } else {
      if (!mine) return toast('Write or paste a script first.');
      if (kind === 'points') { prompt = 'Turn this script into 4 to 8 short talking points, one per paragraph, each starting with "- ":\n\n' + mine; offline = () => talkingPoints(mine); }
      if (kind === 'shorten') { prompt = 'Shorten this script by about 40% while keeping every key point and the speaker\'s voice:\n\n' + mine; offline = () => shorten(mine); }
      if (kind === 'casual') { prompt = 'Rewrite this script so it sounds natural and conversational when spoken, with contractions and shorter sentences. Keep the meaning:\n\n' + mine; offline = () => casual(mine); }
    }
    $('ai-status').textContent = AI.enabled ? 'Working with ' + AI.providerLabel + '...' : 'Offline mode';
    let out = null;
    if (AI.enabled) { try { out = (await AI.chat({ system: SYS, prompt, maxTokens: 1200, temperature: 0.7 })).trim(); } catch (e) { toast('AI failed, used offline version: ' + e.message.slice(0, 60)); } }
    if (!out) out = offline();
    if (!out) return toast('Nothing came back. Try again.');
    setScript(out); $('ai-status').textContent = (AI.enabled ? 'Done.' : 'Done (offline). Turn on AI for better writing.') + ' Press Ctrl+Z in the box to undo.';
    renderScript(); reset();
  }
  function sentences(t) { return t.replace(/\s+/g, ' ').match(/[^.!?]+[.!?]*/g) || []; }
  function talkingPoints(t) { return t.replace(/^\s*#.*$/gm, '').replace(/\[(pause|breathe|beat)\]/gi, '').replace(/\*/g, '').split(/\n\s*\n/).map(p => sentences(p)[0]).filter(Boolean).map(s => '- ' + s.trim()).join('\n\n'); }
  function shorten(t) {
    const fillers = /\b(really|very|just|basically|actually|literally|kind of|sort of|I think that|in order to|at the end of the day)\b\s*/gi;
    return t.split(/\n\s*\n/).map(p => { const ss = sentences(p.replace(fillers, '').replace(/\bin order to\b/gi, 'to')); return ss.slice(0, Math.max(1, Math.ceil(ss.length * 0.6))).join(' ').trim(); }).join('\n\n');
  }
  function casual(t) {
    const pairs = [[/\bdo not\b/gi, "don't"], [/\bcannot\b/gi, "can't"], [/\bwill not\b/gi, "won't"], [/\bit is\b/gi, "it's"], [/\bwe are\b/gi, "we're"], [/\bI am\b/g, "I'm"], [/\bthey are\b/gi, "they're"], [/\byou are\b/gi, "you're"], [/\bthat is\b/gi, "that's"], [/\bdoes not\b/gi, "doesn't"], [/\bis not\b/gi, "isn't"], [/\bwe will\b/gi, "we'll"], [/\btherefore\b/gi, 'so'], [/\bhowever\b/gi, 'but'], [/\butili[sz]e\b/gi, 'use'], [/\bcommence\b/gi, 'start']];
    let out = t; pairs.forEach(([a, b]) => { out = out.replace(a, m => (m[0] === m[0].toUpperCase() && b[0] !== 'I' ? b[0].toUpperCase() + b.slice(1) : b)); });
    return out.replace(/,\s+(and|but|so)\s+/g, '. $1 ').replace(/\. (and|but|so) /g, (m, w) => '. ' + w[0].toUpperCase() + w.slice(1) + ' ');
  }
  function offlineScript(topic, n) {
    topic = topic.replace(/[\s.!?,;:]+$/, '') || 'this';
    const parts = [`Hi everyone. Today I want to talk about ${topic}.`, `Here's why it matters. ${topic[0].toUpperCase() + topic.slice(1)} affects how we work every single day.`, 'The first thing to know is what has changed, and what has not.', 'The second thing is what it means for you, starting this week.', 'And the third thing is how we will measure whether it is working.', 'If you remember one thing, remember this: small steps, done consistently, beat big plans.', `That's ${topic} in a nutshell. Thanks for listening, and I'm happy to take questions.`];
    const out = []; let count = 0;
    for (const p of parts) { out.push(p); count += p.split(' ').length; if (count >= n && out.length >= 3) break; }
    if (out[out.length - 1] !== parts[parts.length - 1]) out.push(parts[parts.length - 1]);
    return out.join('\n\n');
  }
  document.querySelectorAll('[data-ai]').forEach(b => b.onclick = () => assist(b.dataset.ai));

  /* ---------- meeting helper: hear a question, show an answer in the notch ---------- */
  const MKEY = 'notch-prompter.meet';
  const meet = Object.assign({ notes: '', auto: true }, (() => { try { return JSON.parse(localStorage.getItem(MKEY)) || {}; } catch { return {}; } })());
  const saveMeet = () => localStorage.setItem(MKEY, JSON.stringify(meet));
  let heardLog = [], interim = '', listener = null, answering = false, lastAuto = 0;
  const history = [];
  const QSTART = /^(what|why|how|when|where|who|whom|which|whose|can|could|would|should|will|do|does|did|is|are|was|were|have|has|tell me|tell us|explain|walk me through|walk us through|describe|give me|give us|any thoughts)\b/i;
  const QINSIDE = /\b(can you|could you|would you|do you|did you|have you|are you|what's|what is|how's|how do|how did|why did|why do|tell me|walk me through|what about)\b/i;
  /** Speech-to-text rarely adds punctuation, so a question is spotted by its words, not only by "?". */
  function looksLikeQuestion(s) {
    s = s.trim(); const n = s.split(/\s+/).length;
    return n >= 4 && (/\?\s*$/.test(s) || QSTART.test(s) || QINSIDE.test(s));
  }
  const STOP = new Set('a an the and or but to of in on at for with is are was were be been it this that you your i me my we our they them what why how when where who which can could would should do does did have has will about from as by so if not'.split(' '));
  // rough word roots so "build" finds "built" and "launching" finds "launch"
  const IRREG = { built: 'build', made: 'make', ran: 'run', led: 'lead', wrote: 'write', went: 'go', grew: 'grow', taught: 'teach', bought: 'buy', sold: 'sell', thought: 'think', began: 'begin', chose: 'choose' };
  const root = w => IRREG[w] || w.replace(/(ings?|ed|es|s)$/, '').replace(/(.)\1$/, '$1');
  const keywords = s => (s.toLowerCase().match(/[\p{L}\p{N}']+/gu) || []).filter(w => w.length > 2 && !STOP.has(w)).map(root);
  /** Without AI: the lines of your notes that share the most words with the question. */
  function offlineAnswer(q) {
    const qk = new Set(keywords(q));
    const lines = meet.notes.split(/\n+|(?<=[.!?])\s+/).map(s => s.trim()).filter(Boolean);
    const scored = lines.map(l => ({ l, s: keywords(l).filter(w => qk.has(w)).length })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 3);
    return scored.length ? scored.map(x => '- ' + x.l).join('\n') : '';
  }
  function showAnswer(q, a) { $('n-q').textContent = q; $('n-a').textContent = a; $('n-answer').classList.remove('hidden'); }
  const hideAnswer = () => $('n-answer').classList.add('hidden');
  $('n-answer').addEventListener('click', hideAnswer);
  async function answer(q) {
    q = q.trim(); if (!q || answering) return;
    answering = true; showAnswer(q, AI.enabled ? 'Thinking...' : '');
    const recent = heardLog.filter(h => Date.now() - h.t < 120000).map(h => h.text).join(' ').slice(-1500);
    let a = '', who = 'notes';
    if (AI.enabled) {
      try {
        a = (await AI.chat({
          system: 'You help a person answer live in a meeting. Reply with exactly what they could say: 2 to 4 short bullet points starting with "- ", under 60 words in total, first person, plain spoken words, no preamble. Use their notes when they are relevant. Never invent facts about them, their work or numbers: if the notes do not cover it, give an honest general answer or a good clarifying question.',
          prompt: `My notes:\n${meet.notes || '(none)'}\n\nWhat was said recently in the meeting:\n${recent || '(nothing captured)'}\n\nThe question to answer now:\n${q}`,
          maxTokens: 220, temperature: 0.4,
        })).trim();
        who = AI.providerLabel;
      } catch (e) { toast('AI did not answer: ' + String(e.message).slice(0, 80)); }
    }
    if (!a) { a = offlineAnswer(q) || (AI.enabled ? 'No answer came back. Try again, or type a shorter question.' : 'Turn on AI for real answers (Ollama on your computer, or open this inside Claude). Without AI only lines from your notes that match the question show here.'); who = 'notes'; }
    showAnswer(q, a);
    history.unshift({ q, a, who, at: new Date() }); if (history.length > 20) history.pop();
    renderHistory(); answering = false;
  }
  function renderHistory() {
    $('m-history').innerHTML = history.map((h, i) => `<div class="m-item"><div class="row"><b>${esc(h.q)}</b><span class="spacer"></span><small class="muted">${h.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })} · ${esc(h.who)}</small></div><pre>${esc(h.a)}</pre><div class="row"><button class="small" data-show="${i}">Show in notch</button><button class="small ghost" data-copya="${i}">Copy</button></div></div>`).join('');
  }
  $('m-history').onclick = async e => {
    const s = e.target.closest('[data-show]'), c = e.target.closest('[data-copya]');
    if (s) { const h = history[+s.dataset.show]; showAnswer(h.q, h.a); }
    if (c) { try { await navigator.clipboard.writeText(history[+c.dataset.copya].a); toast('Copied'); } catch { toast('Copy was blocked here.'); } }
  };
  function renderHeard() {
    const lines = heardLog.slice(-6).map(h => `<div class="${looksLikeQuestion(h.text) ? 'q' : ''}">${esc(h.text)}</div>`).join('') + (interim ? `<div class="muted">${esc(interim)}</div>` : '');
    $('m-heard').innerHTML = lines || '<span class="muted small">' + (listener ? 'Listening...' : 'What it hears shows here.') + '</span>';
  }
  /** The question to answer on "A": the latest heard line that looks like a question, else the last thing said. */
  function lastQuestion() {
    const recent = heardLog.filter(h => Date.now() - h.t < 90000);
    const q = [...recent].reverse().find(h => looksLikeQuestion(h.text));
    return (q || recent[recent.length - 1] || { text: interim }).text || '';
  }
  /** One finished line of speech: log it, and answer it at once when it is a question and auto is on. */
  function heard(t) {
    heardLog.push({ t: Date.now(), text: t }); heardLog = heardLog.filter(h => Date.now() - h.t < 300000);
    if (meet.auto && looksLikeQuestion(t) && !answering && Date.now() - lastAuto > 4000) { lastAuto = Date.now(); answer(t); }
    renderHeard();
  }
  function startListening() {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) return toast('Listening needs Chrome or Edge. You can still type the question.', 5000);
    listener = new SR(); listener.continuous = true; listener.interimResults = true; listener.lang = navigator.language || 'en-US';
    listener.onresult = e => {
      interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript.trim(); if (!t) continue;
        if (e.results[i].isFinal) heard(t); else interim += ' ' + t;
      }
      interim = interim.trim(); renderHeard();
    };
    listener.onend = () => { if (listener) try { listener.start(); } catch { /* already running */ } };
    listener.onerror = e => { if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { toast('Microphone or speech service blocked. Type the question instead.', 5000); stopListening(); } };
    try { listener.start(); } catch { /* ignore */ }
    $('m-listen').textContent = 'Stop listening'; renderHeard();
  }
  function stopListening() { if (listener) { const l = listener; listener = null; l.onend = null; try { l.stop(); } catch { /* ignore */ } } $('m-listen').textContent = 'Start listening'; renderHeard(); }
  $('m-notes').value = meet.notes; $('m-auto').checked = meet.auto;
  $('m-notes').addEventListener('input', e => { meet.notes = e.target.value; saveMeet(); });
  $('m-auto').onchange = e => { meet.auto = e.target.checked; saveMeet(); };
  $('m-listen').onclick = () => (listener ? stopListening() : startListening());
  $('m-last').onclick = () => { const q = lastQuestion(); q ? answer(q) : toast('Nothing heard yet. Start listening, or type the question.'); };
  const ask = () => { const q = $('m-ask').value.trim(); if (!q) return; $('m-ask').value = ''; answer(q); };
  $('m-go').onclick = ask; $('m-ask').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); ask(); } });
  const showAi = () => { $('m-ai').textContent = AI.enabled ? 'AI: ' + AI.providerLabel : 'AI is off: answers come from your notes only'; };
  showAi(); window.addEventListener('fp-ai-detected', showAi); setInterval(showAi, 3000);
  window.NotchMeet = { looksLikeQuestion, offlineAnswer, answer, heard }; // for tests

  /* ---------- saved scripts ---------- */
  const scripts = () => { try { return JSON.parse(localStorage.getItem(SKEY)) || []; } catch { return []; } };
  // First run only: three sample scripts in "Saved scripts", so the list is not empty. Delete removes them; the flag
  // keeps them from coming back.
  if (!localStorage.getItem(SKEY + '.sampleSeeded')) {
    localStorage.setItem(SKEY + '.sampleSeeded', '1');
    if (!scripts().length) {
      const d = 864e5, now = Date.now();
      localStorage.setItem(SKEY, JSON.stringify([
        { title: 'Sample: Monday standup', at: now - 2 * d, sample: true, text: `# Yesterday\nI finished the signup form and fixed the date picker bug on mobile.\n\n# Today\nI am pairing with design on the *empty states*, then writing tests for checkout. [pause]\n\n# Blockers\nOne blocker: I still need API access for the payments sandbox. Can someone help after the call?` },
        { title: 'Sample: Product demo (2 min)', at: now - 6 * d, sample: true, text: `# Hook\nWhat if your notes could follow you into every meeting?\n\n# Demo\nHere is the board. I drag a card, and the *whole team* sees it at once. [pause]\n\nNow watch: one click turns this list into a weekly summary.\n\n# Close\nThat is the demo. Try it free this week, and tell me what breaks.` },
        { title: 'Sample: YouTube intro', at: now - 13 * d, sample: true, text: `# Open\nHey, welcome back to the channel!\n\nToday we are cooking a *ten minute* dal that tastes like it took an hour. [pause]\n\n# Why\nIt is cheap, it is filling, and you only need one pot.\n\n# Start\nLet's get the onions going.` }
      ]));
    }
  }
  function renderSaved(sel) { $('saved').innerHTML = '<option value="">Saved scripts...</option>' + scripts().map((s, i) => `<option value="${i}" ${i === sel ? 'selected' : ''}>${esc(s.title)}</option>`).join(''); }
  $('btn-save').onclick = () => {
    const title = $('title').value.trim() || $('text').value.trim().split(/\s+/).slice(0, 5).join(' ') || 'Untitled';
    const list = scripts(); const i = list.findIndex(s => s.title === title);
    const item = { title, text: $('text').value, at: Date.now() };
    if (i >= 0) list[i] = item; else list.unshift(item);
    localStorage.setItem(SKEY, JSON.stringify(list)); $('title').value = title; renderSaved(i >= 0 ? i : 0); toast('Saved');
  };
  $('saved').onchange = e => { const s = scripts()[+e.target.value]; if (!s) return; $('title').value = s.title; setScript(s.text); renderScript(); reset(); };
  $('btn-del').onclick = () => {
    if ($('saved').value === '') return toast('Pick a saved script to delete first.');
    const i = +$('saved').value, l = scripts(); if (!l[i]) return;
    const [gone] = l.splice(i, 1); localStorage.setItem(SKEY, JSON.stringify(l)); renderSaved();
    if ($('title').value === gone.title) $('title').value = '';
    toast(`Deleted "${gone.title}"`, { action: 'Undo', onAction: () => { const now = scripts(); now.splice(i, 0, gone); localStorage.setItem(SKEY, JSON.stringify(now)); renderSaved(i); } });
  };
  $('family').onchange = e => { st.family = e.target.value; saveSt(); apply(); };
  // Replace script: swap the whole text for the clipboard, kept on the box's undo stack (Ctrl+Z brings the old one back)
  $('btn-replace').onclick = async () => {
    let clip = '';
    try { clip = (await navigator.clipboard.readText()).trim(); } catch { /* permission denied or unsupported */ }
    const box = $('text'); box.focus(); box.select();
    if (!clip) return toast('Script selected: paste or type to replace it.');
    if (!document.execCommand('insertText', false, clip)) box.value = clip;
    $('title').value = ''; $('saved').value = ''; localStorage.setItem(KEY + '.draft', box.value); renderScript(); reset();
    toast('Script replaced from the clipboard. Ctrl+Z in the box brings the old one back.');
  };
  $('file').onchange = async e => {
    const f = e.target.files[0]; if (!f) return;
    e.target.value = ''; // the same file can be opened again
    let txt; try { txt = await f.text(); } catch { return toast('Could not read that file.'); }
    setScript(txt); $('title').value = f.name.replace(/\.\w+$/, ''); $('saved').value = ''; renderScript(); reset();
    toast(`Opened ${f.name}. Ctrl+Z in the box brings the old script back.`);
  };
  // the counterpart of Open .txt: the script as a plain text file
  $('btn-download').onclick = () => {
    const txt = $('text').value; if (!txt.trim()) return toast('The script is empty.');
    const name = ($('title').value.trim() || 'script').replace(/[\/:*?"<>|]+/g, '-').slice(0, 60);
    FP.download(name + '.txt', txt, 'text/plain');
  };
  // the Open .txt label is focusable: Enter or Space opens the file picker
  $('lbl-file').addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); $('file').click(); } });
  $('btn-new').onclick = () => {
    if (!$('text').value.trim()) return $('text').focus();
    setScript(''); $('title').value = ''; $('saved').value = ''; renderScript(); reset();
    toast('New empty script. Ctrl+Z in the box brings the old one back.');
  };

  /* ---------- controls ---------- */
  ['speed', 'font', 'width', 'height', 'opacity', 'sens'].forEach(k => $(k).addEventListener('input', e => { st[k] = +e.target.value; saveSt(); apply(); }));
  $('pos').onchange = e => { st.pos = e.target.value; saveSt(); apply(); };
  $('mirror').onchange = e => { st.mirror = e.target.checked; saveSt(); apply(); };
  $('hl').onchange = e => { st.hl = e.target.checked; saveSt(); apply(); };
  $('countdown').onchange = e => { st.countdown = e.target.checked; saveSt(); };
  $('target').oninput = e => { st.target = Math.max(0, +e.target.value || 0); saveSt(); status(); };
  $('voice').onchange = e => { const was = running; if (was) stop(); st.voice = e.target.value; saveSt(); apply(); if (was) start(); };
  $('btn-start').onclick = () => (running ? stop() : start());
  $('btn-reset').onclick = reset;
  let rt; $('text').addEventListener('input', () => { clearTimeout(rt); rt = setTimeout(renderScript, 250); });
  $('viewport').addEventListener('wheel', e => { e.preventDefault(); y = Math.max(0, y + e.deltaY * 0.5); draw(); }, { passive: false });
  // tap or click the text to pause / resume, like most teleprompter apps
  $('viewport').addEventListener('click', () => (running || counting ? stop() : start()));
  function keys(e) {
    if (e.target.closest && e.target.closest('input,textarea,select,[contenteditable]')) return;
    // Ctrl / Cmd / Alt shortcuts belong to the browser (Ctrl+A selects all, Ctrl+R reloads)
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Space on a focused button presses that button (the browser does that); handling it here too would toggle twice
    if ((e.code === 'Space' || e.key === 'Enter') && e.target.closest && e.target.closest('button,summary,a,label')) return;
    if (e.code === 'Space') { e.preventDefault(); running ? stop() : start(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); st.speed = Math.min(200, st.speed + 5); saveSt(); apply(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); st.speed = Math.max(5, st.speed - 5); saveSt(); apply(); }
    else if (e.key === 'PageDown' || e.key === 'ArrowRight') { e.preventDefault(); nextPara(1); } // presentation clickers send PageDown / PageUp
    else if (e.key === 'PageUp' || e.key === 'ArrowLeft') { e.preventDefault(); nextPara(-1); }
    else if (e.key === 'b' || e.key === 'B' || e.key === '.') { running ? stop() : start(); } // clicker "blank screen" button
    else if (e.key === 'r' || e.key === 'R') reset();
    else if (e.key === 'm' || e.key === 'M') { st.mirror = !st.mirror; saveSt(); apply(); }
    else if (e.key === 'a' || e.key === 'A') { const q = lastQuestion(); q ? answer(q) : toast('Nothing heard yet. Start listening, or type the question.'); }
    else if (e.key === 'Escape') hideAnswer();
  }
  document.addEventListener('keydown', keys);

  $('text').value = localStorage.getItem(KEY + '.draft') || DEFAULT_SCRIPT;
  $('text').addEventListener('input', () => localStorage.setItem(KEY + '.draft', $('text').value));
  renderSaved(); renderScript();
})();
