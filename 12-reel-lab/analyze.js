/*
 * In-browser media analysis for Reel Idea Lab. Nothing is uploaded.
 *  - video: grabs frames at 15%, 50% and 85% and keeps the sharpest; motion = frame difference
 *  - sharpness: variance of the Laplacian on a 256px greyscale copy
 *  - exposure, contrast, colourfulness (Hasler-Suesstrunk), dominant hue
 *  - faces: browser FaceDetector API when available (Chrome with the flag), else skin-tone estimate
 */
(function () {
  const S = 256;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { willReadFrequently: true });

  function stats(source) {
    const w0 = source.videoWidth || source.naturalWidth || source.width, h0 = source.videoHeight || source.naturalHeight || source.height;
    const sc = S / Math.max(w0, h0);
    const w = Math.max(8, Math.round(w0 * sc)), h = Math.max(8, Math.round(h0 * sc));
    canvas.width = w; canvas.height = h;
    ctx.drawImage(source, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    const gray = new Float32Array(w * h);
    let sum = 0, sum2 = 0, rgS = 0, rgS2 = 0, ybS = 0, ybS2 = 0, skin = 0, hx = 0, hy = 0;
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      const r = d[i], g = d[i + 1], b = d[i + 2];
      const y = 0.299 * r + 0.587 * g + 0.114 * b; gray[p] = y; sum += y; sum2 += y * y;
      const rg = r - g, yb = 0.5 * (r + g) - b; rgS += rg; rgS2 += rg * rg; ybS += yb; ybS2 += yb * yb;
      if (r > 95 && g > 40 && b > 20 && r > g && r > b && r - Math.min(g, b) > 15 && Math.abs(r - g) > 15) skin++;
      const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
      if (mx - mn > 30) { let hh; if (mx === r) hh = ((g - b) / (mx - mn)) % 6; else if (mx === g) hh = (b - r) / (mx - mn) + 2; else hh = (r - g) / (mx - mn) + 4; const a = hh / 6 * Math.PI * 2; hx += Math.cos(a); hy += Math.sin(a); }
    }
    const n = w * h, mean = sum / n, std = Math.sqrt(Math.max(0, sum2 / n - mean * mean));
    let lap = 0, lap2 = 0, cnt = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      const L = gray[i - w] + gray[i + w] + gray[i - 1] + gray[i + 1] - 4 * gray[i];
      lap += L; lap2 += L * L; cnt++;
    }
    const lapVar = lap2 / cnt - (lap / cnt) ** 2;
    const sRG = Math.sqrt(Math.max(0, rgS2 / n - (rgS / n) ** 2)), sYB = Math.sqrt(Math.max(0, ybS2 / n - (ybS / n) ** 2));
    const colorful = Math.sqrt(sRG ** 2 + sYB ** 2) + 0.3 * Math.sqrt((rgS / n) ** 2 + (ybS / n) ** 2);
    const hue = (Math.atan2(hy, hx) / (Math.PI * 2) + 1) % 1;
    return { gray, w, h, sharp: lapVar, bright: mean, contrast: std, colorful, skin: skin / n, hue, aspect: w0 / h0 };
  }

  function thumb(source, max = 360) {
    const w0 = source.videoWidth || source.naturalWidth || source.width, h0 = source.videoHeight || source.naturalHeight || source.height;
    const sc = max / Math.max(w0, h0); const c = document.createElement('canvas');
    c.width = Math.round(w0 * sc); c.height = Math.round(h0 * sc); c.getContext('2d').drawImage(source, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.8);
  }

  async function faces(source) {
    if (!('FaceDetector' in window)) return null;
    try { const fd = new window.FaceDetector({ fastMode: true, maxDetectedFaces: 5 }); return (await fd.detect(source)).length; } catch { return null; }
  }

  function loadImage(url) { return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = rej; im.src = url; }); }
  function seek(v, t) { return new Promise(res => { const on = () => { v.removeEventListener('seeked', on); res(); }; v.addEventListener('seeked', on); v.currentTime = t; }); }

  async function analyse(file) {
    const url = URL.createObjectURL(file);
    const isVideo = file.type.startsWith('video');
    let st, th, motion = 0, duration = 0, bestT = 0, faceN = null;
    if (isVideo) {
      const v = document.createElement('video'); v.muted = true; v.playsInline = true; v.preload = 'auto'; v.src = url;
      await new Promise((res, rej) => { v.onloadeddata = res; v.onerror = () => rej(new Error('Cannot decode ' + file.name)); });
      duration = v.duration || 0;
      const frames = [];
      for (const f of [0.15, 0.5, 0.85]) { await seek(v, Math.max(0, Math.min(duration - 0.05, duration * f))); frames.push({ t: v.currentTime, s: stats(v), thumb: thumb(v) }); }
      for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1].s.gray, b = frames[i].s.gray; let diff = 0;
        const n = Math.min(a.length, b.length); for (let k = 0; k < n; k++) diff += Math.abs(a[k] - b[k]);
        motion += diff / n;
      }
      motion /= 2;
      const best = frames.reduce((x, y) => (y.s.sharp > x.s.sharp ? y : x));
      st = best.s; th = best.thumb; bestT = best.t;
      await seek(v, bestT); faceN = await faces(v);
    } else {
      const im = await loadImage(url);
      st = stats(im); th = thumb(im); faceN = await faces(im);
    }
    const sharpScore = Math.min(100, Math.log10(1 + st.sharp) / Math.log10(1 + 2500) * 100);
    const exposure = 100 - Math.min(100, Math.abs(st.bright - 125) / 1.25);
    const contrastScore = Math.min(100, st.contrast / 0.7);
    const colorScore = Math.min(100, st.colorful / 1.1);
    const motionScore = isVideo ? Math.min(100, motion * 3) : 0;
    const people = faceN != null ? faceN : st.skin > 0.06 ? 1 : 0;
    // hook score: sharp, well exposed, colourful, with a person or movement
    const hook = Math.round(0.3 * sharpScore + 0.15 * exposure + 0.15 * contrastScore + 0.2 * colorScore + (people ? 12 : 0) + motionScore * 0.15);
    return {
      id: Math.random().toString(36).slice(2, 9), name: file.name, type: isVideo ? 'video' : 'photo', url, thumb: th, duration, bestT,
      vertical: st.aspect < 0.9, aspect: st.aspect, hue: st.hue,
      scores: { sharp: Math.round(sharpScore), exposure: Math.round(exposure), contrast: Math.round(contrastScore), color: Math.round(colorScore), motion: Math.round(motionScore), people, hook: Math.min(100, hook) },
      faceApi: faceN != null,
    };
  }
  window.ReelAnalyse = { analyse };
})();
