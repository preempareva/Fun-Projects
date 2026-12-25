/* Light / dark theme for every page on the site, like the portfolio's toggle.
   Load it in <head> without defer so the theme is set before the first paint:
     <script src="../shared/theme.js"></script>
   - The choice is saved in localStorage ("preem-theme") and shared by every app on this site.
   - With no saved choice it follows the device (prefers-color-scheme).
   - ?theme=light or ?theme=dark in the URL forces one (handy for screenshots and tests).
   - It sets <html data-theme="light|dark">; pages style both with :root[data-theme=light] / [data-theme=dark].
   - The button goes into the first [data-theme-toggle] element if the page has one, otherwise it floats
     at the top right. A page can move the floating button with --tt-top / --tt-right / --tt-bottom / --tt-left. */
(function () {
  var KEY = 'preem-theme', d = document.documentElement;
  function saved() { try { var t = localStorage.getItem(KEY); return t === 'light' || t === 'dark' ? t : null; } catch (e) { return null; } }
  function device() { try { return matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'; } catch (e) { return 'dark'; } }
  var forced = null;
  try { var q = new URLSearchParams(location.search).get('theme'); if (q === 'light' || q === 'dark') forced = q; } catch (e) {}
  function current() { return forced || saved() || device(); }
  var meta = null, metaDark = null;
  function apply(t) {
    d.setAttribute('data-theme', t);
    d.style.colorScheme = t;
    if (meta) {
      if (metaDark === null) metaDark = meta.getAttribute('content') || '#0f1115';
      var bg = getComputedStyle(document.body || d).backgroundColor;
      meta.setAttribute('content', t === 'light' ? (bg && bg !== 'rgba(0, 0, 0, 0)' ? bg : '#f6f7f9') : metaDark);
    }
    var b = document.getElementById('theme-toggle');
    if (b) { var l = t === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'; b.setAttribute('aria-label', l); b.title = l; b.setAttribute('aria-pressed', String(t === 'light')); }
    try { window.dispatchEvent(new CustomEvent('themechange', { detail: t })); } catch (e) {}
  }
  apply(current());

  function set(t) { forced = null; try { localStorage.setItem(KEY, t); } catch (e) {} apply(t); }
  window.PreemTheme = { get: current, set: set, toggle: function () { set(current() === 'dark' ? 'light' : 'dark'); } };

  // follow the device while nothing is saved; follow other tabs when the choice changes there
  try { matchMedia('(prefers-color-scheme: light)').addEventListener('change', function () { if (!saved() && !forced) apply(device()); }); } catch (e) {}
  window.addEventListener('storage', function (e) { if (e.key === KEY && !forced) apply(current()); });

  var CSS = '#theme-toggle{display:inline-grid;place-items:center;width:38px;height:38px;min-width:38px;padding:0;border-radius:99px;' +
    'border:1px solid color-mix(in srgb,currentColor 22%,transparent);background:color-mix(in srgb,Canvas 70%,transparent);color:CanvasText;' +
    'cursor:pointer;-webkit-backdrop-filter:blur(10px);backdrop-filter:blur(10px);box-shadow:none;transition:transform .15s,border-color .15s}' +
    '#theme-toggle:hover{border-color:color-mix(in srgb,currentColor 45%,transparent)}#theme-toggle:active{transform:scale(.94)}' +
    '#theme-toggle:focus-visible{outline:2px solid currentColor;outline-offset:2px}' +
    '#theme-toggle svg{display:block;transition:transform .35s}:root[data-theme=light] #theme-toggle svg{transform:rotate(180deg)}' +
    '#theme-toggle.float{position:fixed;z-index:2147483000;top:var(--tt-top,calc(10px + env(safe-area-inset-top)));right:var(--tt-right,calc(10px + env(safe-area-inset-right)));bottom:var(--tt-bottom,auto);left:var(--tt-left,auto)}' +
    '@media print{#theme-toggle{display:none}}';
  function mount() {
    meta = document.querySelector('meta[name="theme-color"]');
    if (!document.getElementById('theme-toggle-css')) {
      var s = document.createElement('style'); s.id = 'theme-toggle-css'; s.textContent = CSS; document.head.appendChild(s);
    }
    if (!document.getElementById('theme-toggle')) {
      var b = document.createElement('button');
      b.type = 'button'; b.id = 'theme-toggle';
      b.innerHTML = '<svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="6.5" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M8 1.5a6.5 6.5 0 0 1 0 13z" fill="currentColor"/></svg>';
      b.addEventListener('click', function () { window.PreemTheme.toggle(); });
      var slot = document.querySelector('[data-theme-toggle]');
      if (slot) slot.appendChild(b); else { b.className = 'float'; document.body.appendChild(b); }
    }
    apply(current());
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
