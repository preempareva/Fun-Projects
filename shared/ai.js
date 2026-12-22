/*
 * Shared AI helper for Fun Projects (classic script, no build step).
 *
 * Providers:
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

  // Until the visitor picks a provider, Ollama is used only if it answers on this machine;
  // otherwise the apps run offline, with no "AI failed" messages for people without Ollama.
  let detected = 'off';
  function saved() { try { return JSON.parse(localStorage.getItem(KEY) || '{}'); } catch { return {}; } }
  function load() {
    const s = saved();
    return Object.assign({}, DEFAULTS, { provider: detected }, s);
  }
  function save(cfg) { localStorage.setItem(KEY, JSON.stringify(cfg)); }
  if (!saved().provider) {
    const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 1500);
    fetch(DEFAULTS.ollamaUrl + '/api/tags', { signal: ctl.signal })
      .then(r => { if (r.ok) { detected = 'ollama'; document.dispatchEvent(new Event('fp-ai-detected')); } })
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
      return c.provider === 'off' ? 'AI off (offline mode)' : c.provider === 'claude' ? 'Claude (' + c.claudeModel + ')' : 'Ollama (' + c.ollamaModel + ', local)';
    },
    save,

    async chat({ system = '', prompt, images = [], json = false, maxTokens = 1500, temperature = 0.8 }) {
      const cfg = load();
      if (cfg.provider === 'off') throw new Error('AI is off');
      const args = { system, prompt, images, json, maxTokens, temperature };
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
      const refreshFab = () => { fab.textContent = '⚙ ' + (load().provider === 'off' ? 'AI off' : load().provider === 'claude' ? 'Claude' : 'Ollama'); };
      refreshFab(); document.addEventListener('fp-ai-detected', refreshFab);

      const dlg = document.createElement('dialog');
      dlg.id = 'ai-settings-dialog';
      dlg.innerHTML = `<form method="dialog" autocomplete="off">
        <h2>AI settings</h2>
        <p class="muted">Every feature works without AI. AI makes the writing better. Keys stay in this browser only.</p>
        <label>Provider</label>
        <select data-k="provider">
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
          <small style="color:var(--warn)">The key stays in this browser only. Never commit it or paste it into a shared file. Use a separate key with a low spend limit, and revoke it if this device is shared.</small>
          <label>Model</label><input data-k="claudeModel">
        </section>
        <p class="muted" data-out style="min-height:1.5em"></p>
        <div class="row"><button type="button" data-act="test">Test connection</button><span class="spacer"></span>
        <button type="button" data-act="close" class="ghost">Cancel</button><button type="button" data-act="save" class="primary">Save</button></div></form>`;
      document.body.appendChild(dlg);
      const fields = [...dlg.querySelectorAll('[data-k]')];
      const out = dlg.querySelector('[data-out]');
      const sync = () => {
        const p = dlg.querySelector('[data-k=provider]').value;
        dlg.querySelectorAll('section[data-for]').forEach(s => s.classList.toggle('hidden', s.dataset.for !== p));
      };
      const collect = () => { const c = load(); fields.forEach(f => { c[f.dataset.k] = f.value.trim(); }); return c; };
      fab.onclick = () => { const c = load(); fields.forEach(f => { f.value = c[f.dataset.k] || ''; }); out.textContent = ''; sync(); dlg.showModal(); };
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
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }
  function download(name, data, type = 'application/octet-stream') {
    const blob = data instanceof Blob ? data : new Blob([data], { type });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500);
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
  window.FP = { toast, confirm: confirmDialog, esc, download, imageToBase64 };
})();
