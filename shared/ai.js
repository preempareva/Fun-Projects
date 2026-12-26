/*
 * Shared AI helper for Fun Projects (classic script, no build step).
 *
 * Providers:
 *   - "claude-app": the viewer's own Claude, when the page is open inside Claude as an
 *     artifact that declares capabilities {sample: {images: true}}. Found automatically and
 *     preferred when the visitor has not picked a provider. No key needed.
 *   - "ollama": local model at http://localhost:11434 (free, private). Used by default
 *     only when it answers; with no saved choice and no Ollama, apps run offline.
 *   - "claude": Anthropic Messages API, called straight from the browser with
 *     the user's own key (stored only in this browser's localStorage).
 *   - "off":    no AI; every app falls back to its built-in offline logic.
 *
 * Usage:
 *   const text = await AI.chat({ system, prompt, images: [{ mediaType, data }] });
 *   const obj  = await AI.json({ system, prompt });   // parses JSON from the reply
 *   AI.mountSettings();                                // adds the gear button + dialog
 *
 * If Ollama refuses the browser origin, start it with OLLAMA_ORIGINS=* (see root README).
 */
// A page opened inside Claude runs in a sandboxed frame where localStorage can be missing or
// throw. Every app reads it at start-up, so swap in an in-memory stand-in: the app still works,
// it just forgets on reload (each app's backup button still saves a file).
(function () {
  try { const k = '__fp_probe'; window.localStorage.setItem(k, '1'); window.localStorage.removeItem(k); return; } catch (e) { /* fall through */ }
  const m = new Map();
  const shim = { getItem: k => (m.has(String(k)) ? m.get(String(k)) : null), setItem: (k, v) => { m.set(String(k), String(v)); }, removeItem: k => { m.delete(String(k)); }, clear: () => m.clear(), key: i => [...m.keys()][i] ?? null, get length() { return m.size; } };
  try { Object.defineProperty(window, 'localStorage', { configurable: true, value: shim }); window.__fpMemoryStorage = true; } catch (e) { /* nothing else to do */ }
})();
(function () {
  const KEY = 'funprojects.ai';
  const DEFAULTS = {
    provider: 'ollama',
    ollamaUrl: 'http://localhost:11434',
    ollamaModel: 'llama3.2',
    ollamaVisionModel: 'llama3.2-vision',
    claudeKey: '',
    claudeModel: 'claude-sonnet-5-5',
  };

  // Until the visitor picks a provider, the apps look for AI they can use with no setup:
  // Claude itself when the page is open inside Claude (an artifact that declares `sample`),
  // else a local Ollama. If neither answers, the apps run offline with no "AI failed" messages.
  let detected = 'off';
  let claudeSample = null; // the artifact runtime's sample function, when the page runs inside Claude
  // rememberKey false: the API key lives in sessionStorage only (gone when the tab closes), never in localStorage
  const SKEY = KEY + ':session-key';
  function saved() {
    let s = {}; try { s = JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { s = {}; }
    if (!s.claudeKey) { try { const k = sessionStorage.getItem(SKEY); if (k) s.claudeKey = k; } catch { /* storage blocked */ } }
    return s;
  }
  function load() {
    const s = saved();
    const c = Object.assign({}, DEFAULTS, { provider: detected }, s);
    // "Claude (this account)" only works inside Claude: elsewhere fall back to what was found here
    if (c.provider === 'claude-app' && !claudeSample) c.provider = detected;
    return c;
  }
  function save(cfg) {
    const c = Object.assign({}, cfg);
    try {
      if (c.rememberKey === false) { if (c.claudeKey) sessionStorage.setItem(SKEY, c.claudeKey); else sessionStorage.removeItem(SKEY); c.claudeKey = ''; }
      else sessionStorage.removeItem(SKEY);
    } catch { /* sessionStorage blocked: keep the key out of localStorage anyway when asked */ if (c.rememberKey === false) c.claudeKey = ''; }
    localStorage.setItem(KEY, JSON.stringify(c));
  }
  const announce = () => document.dispatchEvent(new Event('fp-ai-detected'));
  if (window.claude && typeof window.claude.use === 'function') {
    Promise.resolve().then(() => window.claude.use('sample')).then(fn => {
      if (typeof fn !== 'function') return;
      claudeSample = fn; detected = 'claude-app'; announce();
    }).catch(() => {});
  }
  // inside Claude the page cannot reach localhost, so only probe Ollama elsewhere
  if (!saved().provider && !window.claude) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    fetch(DEFAULTS.ollamaUrl + '/api/tags', { signal: ctl.signal })
      .then(r => { if (r.ok && detected !== 'claude-app') { detected = 'ollama'; announce(); } })
      .catch(() => {}).finally(() => clearTimeout(t));
  }

  async function withTimeout(promise, ms, label) {
    let t;
    const timeout = new Promise((_, rej) => { t = setTimeout(() => rej(new Error(label + ' timed out')), ms); });
    try { return await Promise.race([promise, timeout]); } finally { clearTimeout(t); }
  }

  async function chatOllama(cfg, { system, prompt, images, json, maxTokens, temperature }) {
    const model = images && images.length ? cfg.ollamaVisionModel : cfg.ollamaModel;
    const messages = [];
    if (system) messages.push({ role: 'system', content: system });
    const user = { role: 'user', content: prompt };
    if (images && images.length) user.images = images.map(i => i.data);
    messages.push(user);
    const body = { model, messages, stream: false, options: { num_predict: maxTokens, temperature } };
    if (json) body.format = 'json';
    const res = await withTimeout(fetch(cfg.ollamaUrl.replace(/\/$/, '') + '/api/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }), 180000, 'Ollama');
    if (!res.ok) throw new Error('Ollama error ' + res.status + ': ' + (await res.text()).slice(0, 200));
    const data = await res.json();
    return (data.message && data.message.content) || '';
  }

  async function chatClaude(cfg, { system, prompt, images, maxTokens, temperature }) {
    if (!cfg.claudeKey) throw new Error('No Claude API key set (AI settings).');
    const content = [];
    (images || []).forEach(i => content.push({ type: 'image', source: { type: 'base64', media_type: i.mediaType || 'image/jpeg', data: i.data } }));
    content.push({ type: 'text', text: prompt });
    const body = { model: cfg.claudeModel, max_tokens: maxTokens, temperature, messages: [{ role: 'user', content }] };
    if (system) body.system = system;
    const res = await withTimeout(fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': cfg.claudeKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true',
      },
      body: JSON.stringify(body),
    }), 180000, 'Claude');
    if (!res.ok) throw new Error('Claude error ' + res.status + ': ' + (await res.text()).slice(0, 300));
    const data = await res.json();
    return (data.content || []).filter(b => b.type === 'text').map(b => b.text).join('');
  }

  const CLAUDE_APP_ERRORS = {
    not_granted: 'Claude was not allowed for this page. Allow it when Claude asks, or pick another provider in AI settings.',
    sampling_disabled: 'Claude is not available for this account.',
    rate_limited: 'Claude is busy or the usage limit is reached. Try again later.',
    session_expired: 'Sign in to Claude again.',
    images_unavailable: 'This page cannot send photos to Claude.',
    refused: 'Claude declined this request.',
  };
  async function chatClaudeApp(cfg, { system, prompt, images }) {
    const input = (system ? system.trim() + '\n\n' : '') + prompt;
    const opts = {};
    if (images && images.length) {
      opts.images = images.map(i => {
        const bin = atob(i.data); const bytes = new Uint8Array(bin.length);
        for (let k = 0; k < bin.length; k++) bytes[k] = bin.charCodeAt(k);
        return new Blob([bytes], { type: i.mediaType || 'image/jpeg' });
      });
    }
    try {
      const r = await claudeSample(input, opts);
      return r.text;
    } catch (e) {
      const code = e && e.code;
      throw new Error(CLAUDE_APP_ERRORS[code] || (e && e.message) || 'Claude did not answer');
    }
  }

  function extractJson(text) {
    const cleaned = text.replace(/```(?:json)?/gi, '').trim();
    try { return JSON.parse(cleaned); } catch { /* fall through */ }
    const firstObj = cleaned.indexOf('{'), firstArr = cleaned.indexOf('[');
    const starts = [firstObj, firstArr].filter(i => i >= 0);
    if (!starts.length) throw new Error('AI reply had no JSON');
    const start = Math.min(...starts);
    const open = cleaned[start], close = open === '{' ? '}' : ']';
    const end = cleaned.lastIndexOf(close);
    return JSON.parse(cleaned.slice(start, end + 1));
  }

  const AI = {
    get config() { return load(); },
    get enabled() { return load().provider !== 'off'; },
    get providerLabel() {
      const c = load();
      return c.provider === 'off' ? 'AI off (offline mode)' : c.provider === 'claude-app' ? 'Claude (your Claude account)' : c.provider === 'claude' ? 'Claude (' + c.claudeModel + ')' : 'Ollama (' + c.ollamaModel + ', local)';
    },
    /** True when the page runs inside Claude and can ask Claude with no key. */
    get claudeAvailable() { return !!claudeSample; },
    save,

    async chat({ system = '', prompt, images = [], json = false, maxTokens = 1500, temperature = 0.8 }) {
      const cfg = load();
      if (cfg.provider === 'off') throw new Error('AI is off');
      const args = { system, prompt, images, json, maxTokens, temperature };
      if (cfg.provider === 'claude-app') return chatClaudeApp(cfg, args);
      return cfg.provider === 'claude' ? chatClaude(cfg, args) : chatOllama(cfg, args);
    },

    async json(opts) {
      const sys = (opts.system || '') + '\nReply with valid JSON only. No prose, no markdown fences.';
      const text = await AI.chat(Object.assign({}, opts, { system: sys, json: true }));
      return extractJson(text);
    },

    extractJson,

    async test() {
      const cfg = load();
      if (cfg.provider === 'off') return 'AI is off. Apps use their offline logic.';
      if (cfg.provider === 'claude-app') {
        const out = await AI.chat({ prompt: 'Reply with the single word: ready' });
        return 'Claude (your account) replied: ' + out.trim();
      }
      if (cfg.provider === 'ollama') {
        const res = await withTimeout(fetch(cfg.ollamaUrl.replace(/\/$/, '') + '/api/tags'), 5000, 'Ollama');
        const data = await res.json();
        const names = (data.models || []).map(m => m.name);
        const missing = [cfg.ollamaModel, cfg.ollamaVisionModel].filter(m => !names.some(n => n === m || n.startsWith(m + ':')));
        return 'Ollama reachable. Models: ' + (names.join(', ') || 'none') + (missing.length ? '. Not pulled yet: ' + missing.join(', ') + ' (run: ollama pull <name>)' : '. All set.');
      }
      const out = await AI.chat({ prompt: 'Reply with the single word: ready', maxTokens: 10, temperature: 0 });
      return 'Claude replied: ' + out.trim();
    },

    /** Adds a floating gear button and a settings dialog. onChange runs after save. */
    mountSettings(onChange) {
      if (document.getElementById('ai-settings-dialog')) return;
      const style = document.createElement('style');
      style.textContent = '.ai-fab{position:fixed;right:1rem;bottom:1rem;z-index:60;border-radius:99px;padding:.5em .9em;font-size:.85rem;box-shadow:0 4px 18px rgba(0,0,0,.35)}' +
        '#ai-settings-dialog .row>*{flex:1}#ai-settings-dialog section{margin-top:.6rem}' +
        '.ai-fab.in-header{position:static;box-shadow:none;padding:.4em .75em;font-size:.8rem}';
      document.head.appendChild(style);
      const fab = document.createElement('button');
      fab.className = 'ai-fab no-print';
      fab.title = 'AI settings';
      // on phones a floating button sits on top of content and actions: put it in the app header instead
      const header = document.querySelector('.app-header');
      if (header && matchMedia('(max-width: 600px)').matches) { fab.classList.add('in-header'); header.appendChild(fab); }
      else document.body.appendChild(fab);
      const refreshFab = () => {
        const p = load().provider, off = p === 'off';
        fab.textContent = off ? (fab.classList.contains('in-header') ? 'AI: off' : 'AI: off (turn on)') : 'AI: ' + (p === 'claude' || p === 'claude-app' ? 'Claude' : 'Ollama');
        fab.title = off ? 'The app works without AI. Turn AI on for better writing and photo reading.' : 'AI settings';
      };
      refreshFab();

      const dlg = document.createElement('dialog');
      dlg.id = 'ai-settings-dialog';
      dlg.innerHTML = `<form method="dialog" autocomplete="off">
        <h2>AI settings</h2>
        <p class="muted">Every feature works without AI. AI makes the writing better. Keys stay in this browser only.</p>
        <label>Provider</label>
        <select data-k="provider">
          <option value="claude-app">Claude (your Claude account, no key)</option>
          <option value="ollama">Ollama (local, free, private)</option>
          <option value="claude">Claude API (your key)</option>
          <option value="off">Off (offline logic only)</option>
        </select>
        <section data-for="ollama">
          <label>Ollama URL</label><input data-k="ollamaUrl">
          <div class="row"><div><label>Text model</label><input data-k="ollamaModel"></div>
          <div><label>Vision model</label><input data-k="ollamaVisionModel"></div></div>
          <small>Pull with <span class="kbd">ollama pull llama3.2</span> and <span class="kbd">ollama pull llama3.2-vision</span>.</small>
        </section>
        <section data-for="claude">
          <label>Anthropic API key</label><input data-k="claudeKey" type="password" placeholder="sk-ant-...">
          <small style="color:var(--warn)">The key is stored unencrypted in this browser (any script on this site, and anyone using this browser profile, can read it). It is sent only to Anthropic. Use a separate key with a low spend limit, and revoke it if this device is shared.</small>
          <label class="inline" style="display:flex;gap:.4rem;align-items:center;margin-top:.4rem"><input type="checkbox" data-remember checked style="width:auto"> Remember the key on this device (untick: this tab only, forgotten when it closes)</label>
          <label>Model</label><input data-k="claudeModel">
        </section>
        <p class="muted" data-out style="min-height:1.5em"></p>
        <div class="row"><button type="button" data-act="test">Test connection</button><span class="spacer"></span>
        <button type="button" data-act="close" class="ghost">Cancel</button><button type="button" data-act="save" class="primary">Save</button></div></form>`;
      document.body.appendChild(dlg);
      // "your Claude account" exists only when the page is open inside Claude
      const appOpt = dlg.querySelector('option[value=claude-app]');
      const syncAppOpt = () => { appOpt.hidden = appOpt.disabled = !claudeSample; };
      syncAppOpt();
      // a provider found after load changes the app's own "Written by ..." labels too
      document.addEventListener('fp-ai-detected', () => { syncAppOpt(); refreshFab(); if (onChange) onChange(); });
      const fields = [...dlg.querySelectorAll('[data-k]')];
      const out = dlg.querySelector('[data-out]');
      const sync = () => {
        const p = dlg.querySelector('[data-k=provider]').value;
        dlg.querySelectorAll('section[data-for]').forEach(s => s.classList.toggle('hidden', s.dataset.for !== p));
      };
      const remember = dlg.querySelector('[data-remember]');
      const collect = () => { const c = load(); fields.forEach(f => { c[f.dataset.k] = f.value.trim(); }); c.rememberKey = remember.checked; return c; };
      fab.onclick = () => { const c = load(); fields.forEach(f => { f.value = c[f.dataset.k] || ''; }); remember.checked = c.rememberKey !== false; out.textContent = ''; sync(); dlg.showModal(); };
      dlg.querySelector('[data-k=provider]').onchange = sync;
      dlg.querySelector('[data-act=close]').onclick = () => dlg.close();
      dlg.querySelector('[data-act=save]').onclick = () => { save(collect()); refreshFab(); dlg.close(); if (onChange) onChange(); };
      dlg.querySelector('[data-act=test]').onclick = async () => {
        const prev = load(); save(collect()); out.textContent = 'Testing...';
        try { out.textContent = await AI.test(); } catch (e) { out.textContent = 'Failed: ' + e.message + (load().provider === 'ollama' ? ' (is Ollama running? Allowed origins: set OLLAMA_ORIGINS=*)' : ''); }
        save(prev);
      };
    },
  };

  /* Small shared UI helpers */
  /** toast('Saved') or toast('Deleted', { action: 'Undo', onAction: fn, ms: 5000 }) */
  function toast(msg, opts) {
    const o = typeof opts === 'number' ? { ms: opts } : (opts || {});
    // an open modal dialog sits in the top layer, above anything in <body>: show the toast inside it
    const host = [...document.querySelectorAll('dialog[open]')].pop() || document.body;
    let wrap = [...host.children].find(c => c.classList && c.classList.contains('toast-wrap'));
    if (!wrap) { wrap = document.createElement('div'); wrap.className = 'toast-wrap'; wrap.setAttribute('role', 'status'); wrap.setAttribute('aria-live', 'polite'); host.appendChild(wrap); }
    // one message at a time: a new one replaces older plain messages (ones with an Undo button stay)
    [...wrap.children].forEach(c => { if (!c.querySelector('button')) c.remove(); });
    const el = document.createElement('div'); el.className = 'toast';
    const span = document.createElement('span'); span.textContent = msg; el.appendChild(span);
    const close = () => { el.classList.add('out'); setTimeout(() => el.remove(), 220); };
    if (o.action) {
      const b = document.createElement('button'); b.type = 'button'; b.textContent = o.action;
      b.onclick = () => { close(); if (o.onAction) o.onAction(); }; el.appendChild(b);
    }
    wrap.appendChild(el); setTimeout(close, o.ms || (o.action ? 6000 : 2600));
    return el;
  }
  /** Styled replacement for window.confirm. Resolves true/false. Tests set window.__autoConfirm. */
  function confirmDialog(message, { ok = 'OK', cancel = 'Cancel', danger = false, title = '' } = {}) {
    if (window.__autoConfirm !== undefined) return Promise.resolve(!!window.__autoConfirm);
    return new Promise(resolve => {
      const d = document.createElement('dialog'); d.className = 'fp-confirm';
      d.innerHTML = (title ? '<h2></h2>' : '') + '<p></p><div class="row"><button type="button" data-v="0" class="ghost"></button><button type="button" data-v="1"></button></div>';
      if (title) d.querySelector('h2').textContent = title;
      d.querySelector('p').textContent = message;
      const [bc, bo] = d.querySelectorAll('button'); bc.textContent = cancel; bo.textContent = ok; bo.className = danger ? 'danger' : 'primary';
      let val = false;
      d.querySelectorAll('button').forEach(b => { b.onclick = () => { val = b.dataset.v === '1'; d.close(); }; });
      d.addEventListener('close', () => { d.remove(); resolve(val); });
      document.body.appendChild(d); d.showModal(); bo.focus();
    });
  }
  /** Adds a small "all apps" link at the start of the app header. */
  function mountHome() {
    if (document.querySelector('.home-link') || !/\/\d\d-[^/]+\/?/.test(location.pathname) || document.body.classList.contains('pip-mode')) return;
    const h = document.querySelector('.app-header');
    const a = document.createElement('a'); a.href = '../'; a.className = 'home-link' + (h ? '' : ' floating no-print'); a.title = 'All apps'; a.setAttribute('aria-label', 'All apps');
    a.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M1 1h6v6H1zM9 1h6v6H9zM1 9h6v6H1zM9 9h6v6H9z" opacity=".9"/></svg>';
    if (h) h.prepend(a); else document.body.appendChild(a);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountHome); else mountHome();

  /** First-visit "How it works" card, plus a "?" button that reopens it.
   *  help({ key: 'media-sorter', title: 'How Media Sorter works', steps: ['...', '...', '...'], note: 'optional' })
   *  The card does not block the page; "Got it" hides it for good on this device.
   *  inline: 'css selector' puts the card at the top of that element, in the page flow (never over content),
   *  and shows it only once on this device; the "?" button still reopens it. */
  function help({ key, title, steps, note, inline }) {
    if (document.getElementById('fp-help')) return;
    const seenKey = 'fp-help-seen-' + key;
    const card = document.createElement('div');
    card.id = 'fp-help'; card.className = 'fp-help no-print hidden'; card.setAttribute('role', 'dialog'); card.setAttribute('aria-label', title);
    card.innerHTML = '<div class="fp-help-head"><strong></strong><button type="button" class="ghost fp-help-x" aria-label="Close">×</button></div><ol></ol>' +
      (note ? '<p class="muted"></p>' : '') + '<div class="row"><span class="spacer"></span><button type="button" class="primary fp-help-ok">Got it</button></div>';
    card.querySelector('strong').textContent = title;
    const ol = card.querySelector('ol');
    steps.forEach(s => { const li = document.createElement('li'); li.textContent = s; ol.appendChild(li); });
    if (note) card.querySelector('p').textContent = note;
    const hide = () => { card.classList.add('hidden'); try { localStorage.setItem(seenKey, '1'); } catch { /* storage blocked */ } };
    card.querySelector('.fp-help-ok').onclick = hide;
    card.querySelector('.fp-help-x').onclick = hide;
    const host = inline && document.querySelector(inline);
    if (host) { card.classList.add('inline'); card.setAttribute('role', 'region'); host.prepend(card); } else document.body.appendChild(card);
    const btn = document.createElement('button');
    btn.type = 'button'; btn.className = 'fp-help-btn no-print'; btn.textContent = '?'; btn.title = 'How this app works'; btn.setAttribute('aria-label', 'How this app works');
    btn.onclick = () => card.classList.toggle('hidden');
    const header = document.querySelector('.app-header');
    if (header) header.appendChild(btn); else { btn.classList.add('floating'); document.body.appendChild(btn); }
    let seen = false; try { seen = localStorage.getItem(seenKey) === '1'; } catch { /* storage blocked */ }
    if (!seen) { card.classList.remove('hidden'); if (host) { try { localStorage.setItem(seenKey, '1'); } catch { /* storage blocked */ } } }
  }
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  // Inside Claude a page may not start downloads itself: it hands the file to the artifact
  // runtime's `downloads` capability, which asks the viewer. Elsewhere a plain link click.
  let claudeDownloads = null;
  if (window.claude && typeof window.claude.use === 'function') {
    Promise.resolve().then(() => window.claude.use('downloads')).then(d => { claudeDownloads = d || null; }).catch(() => {});
  }
  async function download(name, data, type = 'application/octet-stream') {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    if (claudeDownloads) {
      try { await claudeDownloads.save({ filename: name, data: blob }); return true; }
      catch (e) {
        const code = e && e.code;
        toast(code === 'declined' ? 'Not saved.' : code === 'rejected_extension' ? 'This file type cannot be saved here.' : 'Could not save the file here (' + (code || 'error') + ').', 4000);
        return false;
      }
    }
    if (window.claude) toast('Saving files is not switched on for this page in Claude. Open it on your computer to save files.', 5000);
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
    return true;
  }
  /** Downscale an image (File/Blob/HTMLImageElement/canvas) to base64 JPEG for AI vision. */
  async function imageToBase64(src, max = 768, quality = 0.82) {
    let img = src;
    if (src instanceof Blob) { img = await createImageBitmap(src); }
    const w = img.width || img.videoWidth, h = img.height || img.videoHeight;
    const s = Math.min(1, max / Math.max(w, h));
    const c = document.createElement('canvas'); c.width = Math.round(w * s); c.height = Math.round(h * s);
    c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
    return { mediaType: 'image/jpeg', data: c.toDataURL('image/jpeg', quality).split(',')[1] };
  }

  window.AI = AI;
  // Inside Claude the frame refuses window.print; say so instead of a button that does nothing.
  function print() {
    if (window.claude) { toast('Printing is blocked inside Claude. Open this app on your computer to print, or use Copy / Save.', 5000); return false; }
    window.print(); return true;
  }
  window.FP = { toast, help, confirm: confirmDialog, esc, download, print, imageToBase64, inClaude: !!window.claude, memoryStorage: !!window.__fpMemoryStorage };
})();
