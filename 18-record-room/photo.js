// Record Room, photo version: a real photograph of a room (Poly Haven backplate "blue_photo_studio", CC0)
// with the lyrics laid on the wall as light, the album cover framed on the side wall in true perspective,
// and the whole room graded to the cover's colours. Everything is page layers on the compositor, so it is
// smooth on a laptop GPU. Coordinates below are percentages of the photo (2560 x 1440).
const PHOTO = new URL('./assets/room/blue_photo_studio_0579.jpg', import.meta.url).href;
const SPOT = {
  lyrics: { left: 10, top: 5, width: 58, height: 58 },    // the empty wall above the sofa
  // the framed cover on the right-hand wall, which turns towards the camera: corners TL, TR, BR, BL
  frame: [[76.2, 21.5], [86.5, 14.8], [86.5, 39.2], [76.2, 40.4]],
};

// Colours that can be animated in CSS gradients
const PROPS = ['--rr-main', '--rr-second', '--rr-glow'];
let registered = false;
function registerProps() {
  if (registered || !window.CSS || !CSS.registerProperty) return;
  registered = true;
  const init = { '--rr-main': '#c98a4e', '--rr-second': '#6d7fa8', '--rr-glow': '#ffb46e' };
  for (const name of PROPS) { try { CSS.registerProperty({ name, syntax: '<color>', inherits: true, initialValue: init[name] }); } catch { /* already registered */ } }
}

const STYLE = `
.rrp { position: absolute; inset: 0; overflow: hidden; background: #05070c; contain: strict;
  transition: --rr-main 2.5s ease, --rr-second 2.5s ease, --rr-glow 2.5s ease; }
.rrp-stage { position: absolute; left: 50%; top: 50%; transform-origin: 50% 50%; will-change: transform; }
.rrp-drift { position: absolute; inset: 0; animation: rrp-drift 48s ease-in-out infinite alternate; transform-origin: 46% 42%; will-change: transform; }
@keyframes rrp-drift { from { transform: scale(1.035) translate(0.4%, 0.2%); } to { transform: scale(1.06) translate(-0.6%, -0.3%); } }
.rrp-photo { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; transition: filter 1.5s ease; }
.rrp.night .rrp-photo { filter: brightness(0.2) contrast(1.08) saturate(0.85); }
.rrp.day .rrp-photo { filter: brightness(0.98) contrast(1.02); }
.rrp-layer { position: absolute; inset: 0; pointer-events: none; }
/* the cover's colours: hue/saturation of the main colour over the photo's own light and shade */
.rrp-tint { background: var(--rr-main); mix-blend-mode: color; opacity: 0.38; transition: opacity 1.5s ease; }
.rrp.day .rrp-tint { opacity: 0.16; }
.rrp-wash { mix-blend-mode: soft-light; opacity: 0.75;
  background: radial-gradient(ellipse 45% 55% at 36% 34%, var(--rr-second), transparent 70%),
              radial-gradient(ellipse 60% 60% at 10% 90%, var(--rr-main), transparent 70%); }
/* the room's light, in the cover's colour: no lamp, the whole room glows evenly, a little more on the wall */
.rrp-light { mix-blend-mode: screen; transition: opacity 1.2s ease;
  background: radial-gradient(ellipse 85% 75% at 42% 38%, color-mix(in srgb, var(--rr-glow) 30%, transparent), color-mix(in srgb, var(--rr-glow) 12%, transparent) 65%, transparent 100%),
              linear-gradient(to bottom, transparent 70%, color-mix(in srgb, var(--rr-main) 10%, transparent)); }
.rrp.night .rrp-light { opacity: 0.45; }
.rrp.night.playing .rrp-light { opacity: 0.55; }
.rrp.day .rrp-light { opacity: 0.25; }
.rrp-vignette { background: radial-gradient(ellipse 80% 75% at 45% 45%, transparent 40%, rgba(0,0,0,0.7) 100%); }
.rrp.day .rrp-vignette { opacity: 0.4; }

/* lyrics, as light on the wall: screen blending lets the plaster show through the letters */
.rrp-lyrics { position: absolute; overflow: hidden; mix-blend-mode: screen;
  -webkit-mask-image: linear-gradient(to bottom, transparent 0, #000 16%, #000 78%, transparent 100%);
          mask-image: linear-gradient(to bottom, transparent 0, #000 16%, #000 78%, transparent 100%); }
.rrp.day .rrp-lyrics { mix-blend-mode: multiply; }
.rrp-track { position: absolute; left: 0; right: 0; top: 0; will-change: transform;
  transition: transform 0.4s cubic-bezier(0.2, 0.75, 0.2, 1); }
.rrp-line { font-family: "Instrument Serif", Georgia, serif; line-height: 1.04; white-space: normal; overflow-wrap: break-word; text-wrap: balance; color: #f3ebe0; margin: 0 0 0.28em;
  opacity: 0.2; filter: blur(2.2px); transition: opacity 0.22s ease-out, filter 0.22s ease-out, transform 0.3s ease-out;
  transform-origin: 0 50%; transform: scale(0.94); text-shadow: 0 0 0.5em color-mix(in srgb, var(--rr-glow) 40%, transparent); }
.rrp-line.near { opacity: 0.42; filter: blur(1.2px); }
.rrp-line.now { opacity: 1; filter: none; transform: none; }
.rrp-line.rest { font-style: italic; }
.rrp-line.head { font-style: italic; }
.rrp-line .sub { display: block; font: 600 0.24em Inter, system-ui, sans-serif; letter-spacing: 0.25em; text-transform: uppercase; margin-top: 0.6em; opacity: 0.8; }
.rrp.day .rrp-line { color: #1d1a18; text-shadow: none; }
.rrp-note { position: absolute; left: 11.4%; top: 64%; font: 500 0.9vw Inter, system-ui, sans-serif; color: #f3ebe0; opacity: 0.6; mix-blend-mode: screen; }

/* the framed cover on the side wall */
.rrp-frame { position: absolute; left: 0; top: 0; transform-origin: 0 0; background: #121214; padding: 16px; box-sizing: border-box;
  box-shadow: 1.2em 0.9em 2.2em rgba(0,0,0,0.55), 0.2em 0.15em 0.35em rgba(0,0,0,0.6); }
.rrp-frame img { display: block; width: 100%; height: 100%; object-fit: cover; }
.rrp-frame::after { content: ""; position: absolute; inset: 0;   /* the room's light on the frame */
  background: linear-gradient(100deg, color-mix(in srgb, var(--rr-glow) 22%, transparent), transparent 45%, rgba(0,0,0,0.35)); mix-blend-mode: screen; }
.rrp.night .rrp-frame img { filter: brightness(0.82); }
.rrp-halo { position: absolute; left: 0; top: 0; transform-origin: 0 0; pointer-events: none; mix-blend-mode: screen; opacity: 0.55;
  background: radial-gradient(closest-side, color-mix(in srgb, var(--rr-main) 70%, transparent), transparent); }
`;

// CSS matrix3d that maps a w x h box onto the quad p (four [x, y] points: TL, TR, BR, BL)
function quadMatrix(w, h, p) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = p;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  const det = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / det, hh = (dx1 * sy - sx * dy1) / det;
  const a = x1 - x0 + g * x1, b = x3 - x0 + hh * x3, c = x0;
  const d = y1 - y0 + g * y1, e = y3 - y0 + hh * y3, f = y0;
  // unit square -> quad, then scale the box down to a unit square
  const m = [a / w, d / w, 0, g / w, b / h, e / h, 0, hh / h, 0, 0, 1, 0, c, f, 0, 1];
  return `matrix3d(${m.map(v => +v.toFixed(9)).join(',')})`;
}

export function createPhotoRoom(container, opts = {}) {
  registerProps();
  if (!document.getElementById('rrp-style')) {
    const st = document.createElement('style'); st.id = 'rrp-style'; st.textContent = STYLE; document.head.appendChild(st);
  }
  const root = document.createElement('div'); root.className = 'rrp night';
  root.innerHTML = `<div class="rrp-stage"><div class="rrp-drift">
      <img class="rrp-photo" alt="" decoding="async">
      <div class="rrp-layer rrp-tint"></div><div class="rrp-layer rrp-wash"></div><div class="rrp-layer rrp-light"></div>
      <div class="rrp-halo"></div>
      <div class="rrp-frame"><img alt=""></div>
      <div class="rrp-lyrics"><div class="rrp-track"></div></div>
      <div class="rrp-note"></div>
      <div class="rrp-layer rrp-vignette"></div>
    </div></div>`;
  container.appendChild(root);
  const $ = (s) => root.querySelector(s);
  const stage = $('.rrp-stage'), track = $('.rrp-track'), lyr = $('.rrp-lyrics'), frame = $('.rrp-frame'), halo = $('.rrp-halo'), note = $('.rrp-note');
  $('.rrp-photo').src = PHOTO;
  // the lyrics box position and size are set in layout(), fitted to the screen

  let W = 0, H = 0;
  const L = { lines: [], head: { title: '', artist: '' }, plain: false, idx: -1, els: [] };

  function layout() {
    const vw = container.clientWidth || innerWidth, vh = container.clientHeight || innerHeight;
    // cover the screen with the 16:9 photo. When the screen is narrower than the photo, aim at the whole
    // scene (wall + frame) while it fits, otherwise at the lyrics wall, never leaving a gap at an edge.
    const s = Math.max(vw / 2560, vh / 1440);
    W = 2560 * s; H = 1440 * s;
    const seen = vw / W, aim = seen >= 0.8 ? 0.48 : 0.39;
    const ox = Math.min(0, Math.max(vw - W, vw / 2 - W * aim));   // stage left edge on screen (px, <= 0)
    const oy = Math.min(0, Math.max(vh - H, vh / 2 - H * 0.42));  // on very wide screens keep the lyrics, not the floor
    stage.style.width = W + 'px'; stage.style.height = H + 'px';
    stage.style.transform = `translate(${ox - vw / 2}px, ${oy - vh / 2}px)`;
    // the lyrics box: the wall spot, trimmed to what is on screen (with room for the slow drift's zoom)
    const pad = vw * 0.06, sl = SPOT.lyrics;
    const lx = Math.max(sl.left / 100 * W, -ox + pad), rx = Math.min((sl.left + sl.width) / 100 * W, -ox + vw - pad);
    const boxW = Math.max(rx - lx, vw * 0.5);
    const ty = Math.max(sl.top / 100 * H, -oy + vh * 0.05), by = Math.min((sl.top + sl.height) / 100 * H, -oy + vh * 0.9);
    Object.assign(lyr.style, { left: lx + 'px', width: boxW + 'px', top: ty + 'px', height: Math.max(by - ty, vh * 0.4) + 'px' });
    note.style.left = lx + 'px'; note.style.fontSize = Math.max(11, Math.min(vw * 0.009, 18)) + 'px';
    // text size follows the box and the screen height, not just the photo, so lines fit on any screen
    const fs = Math.min(W * 0.046, boxW * 0.085, vh * 0.08);
    track.style.fontSize = (L.plain ? fs * 0.8 : fs) + 'px';
    // the frame: a square box mapped onto the side-wall quad
    const box = 400;
    let pts = SPOT.frame.map(([x, y]) => [x / 100 * W, y / 100 * H]);
    if (pts[0][0] + ox > vw - pad * 0.5) {   // tall screens crop the side wall away: hang the cover flat in the top-right corner instead
      const sz = Math.min(vw * 0.3, vh * 0.17), x1 = -ox + vw - pad * 0.6, y0 = Math.max(-oy + vh * 0.04, ty - sz - vh * 0.02);
      pts = [[x1 - sz, y0], [x1, y0], [x1, y0 + sz], [x1 - sz, y0 + sz]];
      const top2 = y0 + sz + vh * 0.03;   // lyrics start under the cover so the two never overlap
      if (top2 > ty) Object.assign(lyr.style, { top: top2 + 'px', height: Math.max(by - top2, vh * 0.4) + 'px' });
    }
    Object.assign(frame.style, { width: box + 'px', height: box + 'px', transform: quadMatrix(box, box, pts), fontSize: (W * 0.006) + 'px' });
    const cx = (pts[0][0] + pts[2][0]) / 2, cy = (pts[0][1] + pts[2][1]) / 2, hs = (pts[2][1] - pts[1][1]) * 1.9;
    Object.assign(halo.style, { width: hs + 'px', height: hs + 'px', transform: `translate(${cx - hs / 2}px, ${cy - hs / 2}px)` });
    place(true);
  }

  function render() {
    track.textContent = '';
    const items = [{ i: -1, head: true }, ...L.lines.map((l, i) => ({ i, text: l.text, rest: !l.text }))];
    L.els = items.map((it) => {
      const p = document.createElement('p');
      p.className = 'rrp-line' + (it.head ? ' head' : '') + (it.rest ? ' rest' : '');
      if (it.head) { p.textContent = L.head.title || ''; if (L.head.artist) { const s = document.createElement('span'); s.className = 'sub'; s.textContent = L.head.artist; p.appendChild(s); } }
      else p.textContent = it.rest ? '♪' : it.text;
      p.dataset.i = it.i;
      track.appendChild(p);
      return p;
    });
    place(true);
  }
  function place(instant) {
    if (!L.els.length) return;
    let target = L.els[0];
    for (const el of L.els) {
      const i = +el.dataset.i, d = i - L.idx;
      el.classList.toggle('now', d === 0);
      el.classList.toggle('near', d === 1 || d === -1);
      if (d === 0) target = el;
    }
    const y = target.offsetTop - lyr.clientHeight * 0.34;
    if (instant) { track.style.transition = 'none'; track.style.transform = `translateY(${-y}px)`; track.offsetHeight; track.style.transition = ''; }
    else track.style.transform = `translateY(${-y}px)`;
  }

  /* ---------- the cover and its colours ---------- */
  let coverSeq = 0;
  function setCover(src) {
    const seq = ++coverSeq, img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => { if (seq !== coverSeq) return; frame.querySelector('img').src = src; setMood(paletteOf(img)); };
    img.src = src;
  }
  function paletteOf(img) {
    const n = 32, c = document.createElement('canvas'); c.width = c.height = n;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, n, n);
    const d = g.getImageData(0, 0, n, n).data, bins = Array.from({ length: 12 }, () => ({ w: 0, r: 0, g: 0, b: 0 }));
    let lum = 0;
    for (let i = 0; i < d.length; i += 4) {
      const [h, s, l] = hsl(d[i], d[i + 1], d[i + 2]); lum += l;
      const w = s * Math.min(1, l * 2.2) * (1 - Math.abs(l - 0.5));
      const bn = bins[Math.floor(h * 12) % 12]; bn.w += w; bn.r += d[i] * w; bn.g += d[i + 1] * w; bn.b += d[i + 2] * w;
    }
    const order = bins.map((b, i) => ({ ...b, i })).filter(b => b.w > 0).sort((x, y) => y.w - x.w);
    const total = order.reduce((s, b) => s + b.w, 0) / (n * n);
    if (!order.length || total < 0.03) return null;   // black and white: keep a warm light
    const pick = (b) => [b.r / b.w, b.g / b.w, b.b / b.w];
    const first = order[0];
    const second = order.find(b => Math.min(Math.abs(b.i - first.i), 12 - Math.abs(b.i - first.i)) >= 2 && b.w > first.w * 0.15) || first;
    return { main: pick(first), second: pick(second), lum: lum / (n * n) };
  }
  function hsl(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    const h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [h / 6, s, l];
  }
  function vivid(rgb, l) {   // same hue, richer, at lightness l, as a CSS colour
    const [h, s] = hsl(...rgb);
    return `hsl(${Math.round(h * 360)} ${Math.round(Math.min(1, s * 1.25 + 0.1) * 100)}% ${Math.round(l * 100)}%)`;
  }
  function setMood(p) {
    const st = root.style;
    if (!p) { st.setProperty('--rr-main', '#c98a4e'); st.setProperty('--rr-second', '#6d7fa8'); st.setProperty('--rr-glow', '#ffb46e'); return; }
    st.setProperty('--rr-main', vivid(p.main, 0.5));
    st.setProperty('--rr-second', vivid(p.second, 0.55));
    st.setProperty('--rr-glow', `color-mix(in srgb, #ffb46e 35%, ${vivid(p.main, 0.68)})`);
  }

  /* ---------- the view API that app.js drives ---------- */
  const api = {
    setCover,
    setAccent() {},   // the palette comes from the cover itself
    setPlaying(on) { root.classList.toggle('playing', !!on); },
    setLyrics(lines, head, plain) { L.lines = lines || []; L.head = head || L.head; L.plain = !!plain; L.idx = -1; layout(); render(); },
    setIndex(i) { if (i !== L.idx) { L.idx = i; place(false); } },
    setNote(n) { note.textContent = n || ''; },
    setDay(day) { root.classList.toggle('day', !!day); root.classList.toggle('night', !day); },
    relayout() { layout(); },
    stop() { root.remove(); },
  };
  addEventListener('resize', layout);
  layout();
  setMood(null);
  return api;
}
