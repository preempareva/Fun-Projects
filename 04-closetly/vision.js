/*
 * Closetly image tools (all on-device):
 *  - smartCutout(): ML background removal in the browser (lazy-loaded; works on busy backgrounds)
 *  - cutout(): offline fallback, flood fill from the photo's edges with edge feathering and auto-crop.
 *    Only reliable on plain backgrounds; a patterned sheet or floor will break it.
 *  - palette(): dominant colours by k-means on the garment pixels
 *  - colorName(), harmony(): name a colour; score how well two colours go together
 */
(function () {
  const NAMES = [
    ['black', 20, 20, 22], ['charcoal', 60, 62, 66], ['grey', 128, 128, 128], ['light grey', 200, 200, 200], ['white', 245, 245, 242], ['cream', 240, 228, 200],
    ['beige', 214, 196, 160], ['khaki', 176, 160, 112], ['brown', 110, 72, 44], ['tan', 190, 140, 90], ['navy', 28, 38, 80], ['denim', 70, 100, 140],
    ['blue', 40, 90, 200], ['sky blue', 130, 190, 235], ['teal', 20, 128, 128], ['green', 40, 140, 70], ['olive', 110, 110, 40], ['mint', 170, 230, 200],
    ['yellow', 240, 210, 60], ['mustard', 200, 160, 40], ['orange', 240, 130, 40], ['rust', 170, 80, 40], ['red', 200, 30, 40], ['maroon', 110, 20, 35],
    ['pink', 240, 160, 190], ['hot pink', 230, 50, 140], ['purple', 120, 60, 160], ['lavender', 190, 170, 230],
  ];
  const NEUTRAL = new Set(['black', 'charcoal', 'grey', 'light grey', 'white', 'cream', 'beige', 'khaki', 'brown', 'tan', 'navy', 'denim']);

  const hex = (r, g, b) => '#' + [r, g, b].map(v => Math.round(v).toString(16).padStart(2, '0')).join('');
  const rgbOf = h => [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16));
  function colorName(h) {
    const [r, g, b] = rgbOf(h); let best = null, bd = Infinity;
    for (const [n, R, G, B] of NAMES) { const d = 2 * (r - R) ** 2 + 4 * (g - G) ** 2 + 3 * (b - B) ** 2; if (d < bd) { bd = d; best = n; } }
    return best;
  }
  function hsl(h) {
    let [r, g, b] = rgbOf(h).map(v => v / 255); const mx = Math.max(r, g, b), mn = Math.min(r, g, b), l = (mx + mn) / 2;
    if (mx === mn) return [0, 0, l];
    const d = mx - mn, s = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    let H = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    return [H * 60, s, l];
  }
  const isNeutral = h => { const [, s, l] = hsl(h); return NEUTRAL.has(colorName(h)) || s < 0.18 || l < 0.13 || l > 0.92; };
  /** 0..1: how well two colours go together. */
  function harmony(a, b) {
    if (isNeutral(a) || isNeutral(b)) return 1;
    const d = Math.abs(hsl(a)[0] - hsl(b)[0]), dh = Math.min(d, 360 - d);
    if (dh < 25) return 0.8;          // tonal
    if (dh > 150) return 0.9;         // complementary
    if (dh > 105 && dh < 135) return 0.6; // triadic
    return 0.3;
  }

  async function load(src) {
    if (src instanceof Blob) return createImageBitmap(src);
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = src; });
  }

  /** Returns {canvas, blob, colors[]} with the background made transparent. tol 0..80 */
  async function cutout(source, tol = 32, max = 700) {
    const img = source.width ? source : await load(source);
    const sc = Math.min(1, max / Math.max(img.width, img.height));
    const w = Math.round(img.width * sc), h = Math.round(img.height * sc);
    const c = document.createElement('canvas'); c.width = w; c.height = h;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(img, 0, 0, w, h);
    const id = g.getImageData(0, 0, w, h), d = id.data;
    if (tol > 0) {
      const bg = new Uint8Array(w * h);
      const t2 = (tol * 2.2) ** 2;
      const qx = new Int32Array(w * h), seedR = new Uint8Array(w * h), seedG = new Uint8Array(w * h), seedB = new Uint8Array(w * h);
      let head = 0, tail = 0;
      const push = (p, r, gg, b) => { bg[p] = 1; qx[tail++] = p; seedR[p] = r; seedG[p] = gg; seedB[p] = b; };
      for (let x = 0; x < w; x++) for (const y of [0, h - 1]) { const p = y * w + x; if (!bg[p]) push(p, d[p * 4], d[p * 4 + 1], d[p * 4 + 2]); }
      for (let y = 0; y < h; y++) for (const x of [0, w - 1]) { const p = y * w + x; if (!bg[p]) push(p, d[p * 4], d[p * 4 + 1], d[p * 4 + 2]); }
      while (head < tail) {
        const p = qx[head++], x = p % w, y = (p / w) | 0;
        // the reference colour drifts slowly, so gentle shadows and gradients in the background are followed
        const r0 = (seedR[p] * 3 + d[p * 4]) / 4, g0 = (seedG[p] * 3 + d[p * 4 + 1]) / 4, b0 = (seedB[p] * 3 + d[p * 4 + 2]) / 4;
        const nb = [x > 0 ? p - 1 : -1, x < w - 1 ? p + 1 : -1, y > 0 ? p - w : -1, y < h - 1 ? p + w : -1];
        for (const q of nb) {
          if (q < 0 || bg[q]) continue;
          const dr = d[q * 4] - r0, dg = d[q * 4 + 1] - g0, db = d[q * 4 + 2] - b0;
          if (dr * dr + dg * dg + db * db < t2) push(q, r0, g0, b0);
        }
      }
      // feather: alpha from the share of foreground neighbours
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const p = y * w + x; let fg = 0, n = 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= w || yy >= h) continue; n++; if (!bg[yy * w + xx]) fg++; }
        d[p * 4 + 3] = bg[p] ? 0 : Math.round(255 * fg / n);
      }
      g.putImageData(id, 0, 0);
    }
    return finish(c, { method: tol > 0 ? 'fast' : 'none' });
  }

  /* ---------- smart cutout: in-browser ML segmentation (IS-Net via @imgly/background-removal) ----------
   * Lazy-loaded the first time it is used. The model (~40 MB, quantised) downloads once from IMG.LY's CDN and is
   * then cached by the browser. The photo itself never leaves the device: inference runs locally in WebAssembly.
   * Library licence: AGPL-3.0 (this repo is public source, which satisfies it). */
  const SMART_LIB = 'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.7.0/+esm';
  let smartLib = null;
  function smartAvailable() { return typeof WebAssembly === 'object' && 'OffscreenCanvas' in window; }
  async function smartCutout(source, onProgress, max = 1024) {
    if (!smartLib) smartLib = import(SMART_LIB).catch(e => { smartLib = null; throw new Error('Could not load the smart cutout library (offline?): ' + e.message); });
    const lib = await smartLib;
    const img = source.width ? source : await load(source);
    const sc = Math.min(1, max / Math.max(img.width, img.height));
    const src = document.createElement('canvas'); src.width = Math.round(img.width * sc); src.height = Math.round(img.height * sc);
    src.getContext('2d').drawImage(img, 0, 0, src.width, src.height);
    const input = await new Promise(r => src.toBlob(r, 'image/png'));
    const outBlob = await lib.removeBackground(input, {
      model: 'isnet_quint8', output: { format: 'image/png' },
      progress: (key, cur, total) => { if (onProgress && total) onProgress(key.startsWith('fetch') ? 'Downloading model' : 'Working', cur / total); },
    });
    const bmp = await createImageBitmap(outBlob);
    const c = document.createElement('canvas'); c.width = bmp.width; c.height = bmp.height;
    c.getContext('2d', { willReadFrequently: true }).drawImage(bmp, 0, 0);
    return finish(c, { method: 'smart' });
  }

  /** Crops a cut-out canvas to the garment, adds padding, and returns {canvas, blob, colors, method}. */
  async function finish(c, extra) {
    const w = c.width, h = c.height, d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    // crop to the garment
    let x0 = w, y0 = h, x1 = 0, y1 = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (d[(y * w + x) * 4 + 3] > 40) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
    if (x1 <= x0 || y1 <= y0 || (x1 - x0) * (y1 - y0) < w * h * 0.02) { x0 = 0; y0 = 0; x1 = w - 1; y1 = h - 1; } // removal ate everything: keep the full photo
    const pad = 8, cw = x1 - x0 + 1 + pad * 2, ch = y1 - y0 + 1 + pad * 2;
    const out = document.createElement('canvas'); out.width = cw; out.height = ch;
    out.getContext('2d').drawImage(c, x0, y0, x1 - x0 + 1, y1 - y0 + 1, pad, pad, x1 - x0 + 1, y1 - y0 + 1);
    const blob = await new Promise(r => out.toBlob(r, 'image/png'));
    return Object.assign({ canvas: out, blob, colors: palette(out) }, extra);
  }

  function palette(canvas, k = 3) {
    const g = canvas.getContext('2d', { willReadFrequently: true }), d = g.getImageData(0, 0, canvas.width, canvas.height).data;
    const px = []; const step = Math.max(1, Math.floor(d.length / 4 / 4000));
    for (let i = 0; i < d.length; i += 4 * step) if (d[i + 3] > 200) px.push([d[i], d[i + 1], d[i + 2]]);
    if (!px.length) return [];
    let cent = Array.from({ length: k }, (_, i) => px[Math.floor((i + 0.5) / k * px.length)].slice());
    let assign = new Array(px.length).fill(0);
    for (let it = 0; it < 10; it++) {
      px.forEach((p, i) => { let b = 0, bd = Infinity; cent.forEach((c, j) => { const dd = (p[0] - c[0]) ** 2 + (p[1] - c[1]) ** 2 + (p[2] - c[2]) ** 2; if (dd < bd) { bd = dd; b = j; } }); assign[i] = b; });
      cent = cent.map((c, j) => { const m = px.filter((_, i) => assign[i] === j); return m.length ? [0, 1, 2].map(ch => m.reduce((a, p) => a + p[ch], 0) / m.length) : c; });
    }
    const counts = cent.map((_, j) => assign.filter(a => a === j).length);
    return cent.map((c, j) => ({ hex: hex(...c), share: counts[j] / px.length })).filter(c => c.share > 0.08).sort((a, b) => b.share - a.share).map(c => c.hex);
  }

  window.Vision = { cutout, smartCutout, smartAvailable, palette, colorName, harmony, isNeutral, hsl };
})();
