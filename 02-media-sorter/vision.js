/*
 * Media Sorter: what is in a picture, without any AI or download.
 *
 *  - features(px, w, h): numbers measured from the pixels (RGBA, ideally a ~256 px copy drawn
 *    without smoothing, so flat screen areas stay exactly flat).
 *  - classify(f, meta): a category, a confidence, the reasons, and flags (blurry, dark, blank).
 *  - events(items, opts): photos taken close together in time grouped into events (a day out, a trip).
 *  - smartName(it): "2024-05-12 1830 beach sunset.jpg" from the date and what is in the picture.
 *
 * Works in the browser (window.MediaVision) and in Node (module.exports) for the unit tests.
 */
(function (root) {
  const CATS = ['People', 'Pets & animals', 'Food & drinks', 'Nature & outdoors', 'Travel & places', 'City & buildings', 'Events & parties',
    'Vehicles', 'Art & hobbies', 'Documents & receipts', 'Screenshots', 'Memes & graphics', 'Night & low light', 'Blank or dark', 'Photos'];
  const SCREEN_SIZES = new Set(['1920x1080', '2560x1440', '3840x2160', '1366x768', '1536x864', '1440x900', '1280x720', '1280x800', '1600x900', '2880x1800', '2560x1600', '3024x1964', '3456x2234', '1170x2532', '1179x2556', '1284x2778', '1290x2796', '1125x2436', '1242x2688', '828x1792', '750x1334', '1080x1920', '1080x2340', '1080x2400', '1440x3200', '1440x3088', '720x1600', '1080x2412', '1220x2712', '2048x2732', '1668x2388', '1640x2360']);

  function features(px, w, h) {
    const n = w * h;
    let sY = 0, sY2 = 0, dark = 0, bright = 0, light = 0, skin = 0, skinC = 0, cN = 0, green = 0, skyTop = 0, topN = 0, sat = 0, warm = 0;
    let sRG = 0, sRG2 = 0, sYB = 0, sYB2 = 0;
    const hues = new Float32Array(12); const gray = new Float32Array(n); const q = new Set();
    for (let y = 0, i = 0; y < h; y++) for (let x = 0; x < w; x++, i++) {
      const r = px[i * 4], g = px[i * 4 + 1], b = px[i * 4 + 2];
      const Y = 0.299 * r + 0.587 * g + 0.114 * b; gray[i] = Y; sY += Y; sY2 += Y * Y;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b), s = mx ? (mx - mn) / mx : 0; sat += s;
      if (Y < 40) dark++; if (Y > 235) bright++; if (Y > 170 && s < 0.18) light++;
      const rg = r - g, yb = 0.5 * (r + g) - b; sRG += rg; sRG2 += rg * rg; sYB += yb; sYB2 += yb * yb;
      q.add((r >> 3) << 10 | (g >> 3) << 5 | (b >> 3));
      let hue = 0;
      if (mx !== mn) { const d = mx - mn; hue = mx === r ? ((g - b) / d + 6) % 6 : mx === g ? (b - r) / d + 2 : (r - g) / d + 4; hue *= 60; }
      if (s > 0.25 && Y > 35) { hues[Math.floor(hue / 30) % 12]++; if (hue < 50 || hue > 340) warm++; }
      const Cb = 128 - 0.168736 * r - 0.331264 * g + 0.5 * b, Cr = 128 + 0.5 * r - 0.418688 * g - 0.081312 * b;
      const isSkin = Cr > 135 && Cr < 172 && Cb > 85 && Cb < 135 && Y > 50 && r > g && r > b && r - mn > 15;
      if (isSkin) skin++;
      const central = x > w * 0.25 && x < w * 0.75 && y > h * 0.15 && y < h * 0.75; if (central) { cN++; if (isSkin) skinC++; }
      if (hue >= 65 && hue <= 165 && s > 0.22 && Y > 35) green++;
      if (y < h / 3) { topN++; if ((hue >= 185 && hue <= 250 && s > 0.15 && Y > 100) || (s < 0.12 && Y > 190)) skyTop++; }
    }
    const meanY = sY / n, stdY = Math.sqrt(Math.max(0, sY2 / n - meanY * meanY));
    const mRG = sRG / n, mYB = sYB / n;
    const colourful = Math.sqrt(Math.max(0, sRG2 / n - mRG * mRG) + Math.max(0, sYB2 / n - mYB * mYB)) + 0.3 * Math.sqrt(mRG * mRG + mYB * mYB);
    // flat: screens and drawings are made of a few exact colours (backgrounds, cards, bars); camera photos have
    // sensor noise, so even a clear sky is thousands of slightly different colours.
    let pairs = 0, edges = 0, same = 0; const exact = new Map();
    for (let i = 0; i < n; i++) { const k = (px[i * 4] << 16) | (px[i * 4 + 1] << 8) | px[i * 4 + 2]; exact.set(k, (exact.get(k) || 0) + 1); }
    const topShare = [...exact.values()].sort((a, b) => b - a).slice(0, 12).reduce((a, b) => a + b, 0) / n;
    for (let y = 0; y < h; y++) for (let x = 0; x < w - 1; x++) {
      const i = (y * w + x) * 4, j = i + 4; pairs++;
      if (px[i] === px[j] && px[i + 1] === px[j + 1] && px[i + 2] === px[j + 2]) same++;
      if (Math.abs(gray[y * w + x] - gray[y * w + x + 1]) > 28) edges++;
    }
    const flat = Math.min(topShare, pairs ? same / pairs : 0);
    // text rows: rows that switch between ink and paper many times, against the row's own brightness
    let textRows = 0;
    for (let y = 0; y < h; y++) {
      let rs = 0; for (let x = 0; x < w; x++) rs += gray[y * w + x]; const rm = rs / w;
      let flips = 0, ink = 0, prev = null;
      for (let x = 0; x < w; x++) { const v = gray[y * w + x]; const isInk = v < rm - 40; if (isInk) ink++; if (prev !== null && isInk !== prev) flips++; prev = isInk; }
      if (flips >= 8 && ink / w > 0.02 && ink / w < 0.65) textRows++;
    }
    const names = ['red', 'orange', 'yellow', 'lime', 'green', 'green', 'teal', 'sky blue', 'blue', 'purple', 'magenta', 'pink'];
    let hk = 0; for (let k = 1; k < 12; k++) if (hues[k] > hues[hk]) hk = k;
    const satN = hues.reduce((a, b) => a + b, 0);
    return {
      w, h, meanY, stdY, dark: dark / n, bright: bright / n, light: light / n, sat: sat / n, colourful,
      skin: skin / n, skinCentre: cN ? skinC / cN : 0, green: green / n, skyTop: topN ? skyTop / topN : 0, warm: satN ? warm / satN : 0,
      flat, topShare, exactColours: exact.size, edges: pairs ? edges / pairs : 0, textRows: textRows / h, colours: q.size,
      colour: satN / n > 0.08 ? names[hk] : meanY > 200 ? 'white' : meanY < 50 ? 'black' : 'grey',
    };
  }

  /**
   * meta: { name, width, height, camera (EXIF model), sharp (Laplacian variance at 256 px), faces (number or null) }
   */
  function classify(f, meta = {}) {
    const name = meta.name || '', why = [], flags = {};
    const camera = !!meta.camera, faces = meta.faces;
    const W = meta.width || f.w, H = meta.height || f.h;
    const tall = Math.max(W, H) / Math.min(W, H), screenAspect = SCREEN_SIZES.has(W + 'x' + H) || SCREEN_SIZES.has(H + 'x' + W) || (H > W && tall > 1.9 && tall < 2.4);
    // a screen is a few exact colours; smooth renders and photos keep many (measured at ~256 px: screens 1.5k-6k, renders 9k+)
    const fewColours = f.exactColours == null || f.exactColours < 8000;
    const isPng = /\.png$/i.test(name);
    let label = 'Photos', conf = 0.45;
    const set = (l, c, ...r) => { label = l; conf = c; why.push(...r); };
    if (/screenshot|screen[ _-]?shot|scrn|screen_recording|snip/i.test(name)) set('Screenshots', 0.95, 'named like a screenshot');
    else if (f.stdY < 5 || (f.dark > 0.92 && f.meanY < 22)) { set('Blank or dark', 0.9, f.stdY < 5 ? 'one flat colour' : 'almost all black'); flags.blank = true; }
    else if (!camera && fewColours && f.flat > 0.5 && (screenAspect || isPng || (tall > 1.3 && tall < 1.8))) set('Screenshots', 0.8, 'flat screen colours', screenAspect ? 'screen size' : isPng ? 'PNG with no camera' : 'screen shape');
    else if (!camera && fewColours && f.flat > 0.34 && screenAspect) set('Screenshots', 0.7, 'flat screen colours', 'screen size');
    else if (!camera && fewColours && f.flat > 0.66 && tall > 1.2) set('Screenshots', 0.65, 'flat screen colours');
    else if (f.light > 0.4 && f.textRows > 0.16 && f.colourful < 32) set('Documents & receipts', Math.min(0.9, 0.5 + f.textRows), 'lines of text', 'on paper or white');
    else if (!camera && fewColours && f.flat > 0.3 && f.textRows > 0.06) set('Memes & graphics', 0.6, 'flat colours with text');
    else if (!camera && fewColours && f.flat > 0.4) set('Memes & graphics', 0.55, 'flat drawn colours');
    else if (f.meanY < 55) set('Night & low light', 0.7, 'dark picture');
    else if (faces > 0) set('People', 0.85, faces + (faces === 1 ? ' face' : ' faces'));
    else if ((f.skinCentre > 0.16 || (f.skin > 0.12 && f.skinCentre > 0.12)) && f.skin < 0.55 && f.edges > 0.01) set('People', 0.55 + Math.min(0.25, f.skinCentre), 'skin tones in the middle');
    else if (f.green > 0.22 || (f.skyTop > 0.35 && f.green > 0.05)) set('Nature & outdoors', 0.55 + Math.min(0.3, f.green), f.green > 0.22 ? 'lots of green' : 'sky and green');
    else if (f.skyTop > 0.45) set('Nature & outdoors', 0.5, 'sky at the top');
    else why.push('a photo');
    const sharp = meta.sharp;
    if (sharp != null && !flags.blank && !/Screenshots|Documents|Memes/.test(label) && sharp < 30 && f.edges < 0.05) { flags.blurry = true; why.push('blurry'); }
    if (!flags.blank && f.meanY < 45) flags.dark = true;
    return { label, conf: Math.round(conf * 100) / 100, why, flags, colour: f.colour };
  }

  /** Groups items (with .date) into events: a new event starts after a gap longer than gapHours. */
  function events(items, { gapHours = 6, minSize = 5 } = {}) {
    const list = items.filter(i => i.date instanceof Date && !isNaN(i.date)).slice().sort((a, b) => a.date - b.date);
    const out = []; let cur = null;
    for (const it of list) {
      if (!cur || it.date - cur.end > gapHours * 3600e3) { cur = { items: [], start: it.date, end: it.date }; out.push(cur); }
      cur.items.push(it); cur.end = it.date;
    }
    const pad = n => String(n).padStart(2, '0'), ymd = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    out.forEach((e, k) => {
      e.id = 'e' + k; e.big = e.items.length >= minSize;
      const days = Math.round((new Date(ymd(e.end)) - new Date(ymd(e.start))) / 864e5) + 1; e.days = days;
      const tally = {};
      e.items.forEach(i => { const words = (i.ai && i.ai.tags && i.ai.tags.length ? i.ai.tags.slice(0, 2) : [i.cat || i.label]).filter(x => x && !/^(photos?|other)$/i.test(x)); words.forEach(w => { tally[w] = (tally[w] || 0) + 1; }); });
      const top = Object.entries(tally).sort((a, b) => b[1] - a[1])[0];
      e.label = top && top[1] >= Math.max(2, e.items.length * 0.3) ? String(top[0]).replace(/ & .*$/, '') : '';
      const span = days > 1 ? `${ymd(e.start)} to ${e.end.getFullYear() === e.start.getFullYear() ? ymd(e.end).slice(5) : ymd(e.end)}` : ymd(e.start);
      e.name = (span + (days > 1 ? ` ${days}-day` : '') + (e.label ? ' ' + e.label : '')).replace(/\s+/g, ' ').trim();
      e.items.forEach(i => { i.event = e; });
    });
    return out;
  }

  function safe(s) { return String(s || '').toLowerCase().replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').replace(/[^\p{L}\p{N} '&,-]+/gu, ' ').replace(/\s+/g, ' ').trim().slice(0, 42).trim(); }
  /** "2024-05-12 1830 beach sunset.jpg"; without a caption it uses the category. */
  function smartName(it) {
    const d = it.date, pad = n => String(n).padStart(2, '0');
    const ext = (/\.[^.]+$/.exec(it.name) || [''])[0].toLowerCase();
    const cat = it.cat || it.label;
    const what = safe((it.ai && it.ai.caption) || (cat && !/^(Photos|Videos)$/.test(cat) ? cat.replace(/ & .*$/, '') : ''));
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}${pad(d.getMinutes())}${what ? ' ' + what : ''}${ext}`;
  }

  const api = { CATS, features, classify, events, smartName, safe };
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MediaVision = api;
})(typeof window !== 'undefined' ? window : globalThis);
