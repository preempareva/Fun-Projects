/*
 * Metadata readers for Media Sorter (no libraries):
 *  - JPEG EXIF: DateTimeOriginal, camera model, GPS presence, orientation
 *  - MP4 / MOV: creation time from the mvhd atom
 *  - filename date patterns (IMG_20230514_..., PXL_..., WhatsApp IMG-20230514-WA..., Screenshot_2023-05-14...)
 *  - perceptual dHash + sharpness for images the browser can decode
 */
(function (root) {
  async function readSlice(file, start, end) { return new DataView(await file.slice(start, end).arrayBuffer()); }

  function parseExifDate(s) {
    const m = /^(\d{4}):(\d{2}):(\d{2})[ T](\d{2}):(\d{2}):(\d{2})/.exec(s || '');
    if (!m || m[1] === '0000') return null;
    return new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);
  }

  async function jpegExif(file) {
    const dv = await readSlice(file, 0, Math.min(file.size, 256 * 1024));
    if (dv.byteLength < 4 || dv.getUint16(0) !== 0xFFD8) return null;
    let p = 2;
    while (p + 4 < dv.byteLength) {
      const marker = dv.getUint16(p); const len = dv.getUint16(p + 2);
      if (marker === 0xFFE1 && dv.getUint32(p + 4) === 0x45786966) return parseTiff(dv, p + 10);
      if ((marker & 0xFF00) !== 0xFF00) break;
      p += 2 + len;
    }
    return null;
  }

  function parseTiff(dv, t) {
    const le = dv.getUint16(t) === 0x4949;
    const u16 = o => dv.getUint16(t + o, le), u32 = o => dv.getUint32(t + o, le);
    const out = {};
    const str = (off, n) => { let s = ''; for (let i = 0; i < n - 1 && t + off + i < dv.byteLength; i++) s += String.fromCharCode(dv.getUint8(t + off + i)); return s; };
    function ifd(off, cb) {
      if (t + off + 2 > dv.byteLength) return;
      const n = u16(off);
      for (let i = 0; i < n; i++) {
        const e = off + 2 + i * 12; if (t + e + 12 > dv.byteLength) return;
        const tag = u16(e), type = u16(e + 2), count = u32(e + 4);
        const valOff = count * ({ 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 7: 1 }[type] || 1) > 4 ? u32(e + 8) : e + 8;
        cb(tag, type, count, valOff, e);
      }
    }
    ifd(u32(4), (tag, type, count, vo, e) => {
      if (tag === 0x0132) out.dateTime = parseExifDate(str(vo, count));
      if (tag === 0x0110) out.model = str(vo, count).trim();
      if (tag === 0x0112) out.orientation = u16(e + 8);
      if (tag === 0x8825) out.gps = true;
      if (tag === 0x8769) ifd(u32(e + 8), (t2, ty2, c2, vo2) => {
        if (t2 === 0x9003) out.dateOriginal = parseExifDate(str(vo2, c2));
        if (t2 === 0x9004 && !out.dateOriginal) out.dateDigitized = parseExifDate(str(vo2, c2));
      });
    });
    out.date = out.dateOriginal || out.dateDigitized || out.dateTime || null;
    return out;
  }

  async function mp4Date(file) {
    const chunks = [[0, Math.min(file.size, 1 << 20)]];
    if (file.size > 1 << 20) chunks.push([Math.max(0, file.size - (1 << 20)), file.size]);
    for (const [a, b] of chunks) {
      const dv = await readSlice(file, a, b);
      for (let i = 0; i < dv.byteLength - 24; i++) {
        if (dv.getUint32(i) === 0x6D766864) { // 'mvhd'
          const ver = dv.getUint8(i + 4);
          let secs = ver === 1 ? Number(dv.getBigUint64(i + 8)) : dv.getUint32(i + 8);
          if (secs > 0) {
            const d = new Date(Date.UTC(1904, 0, 1) + secs * 1000);
            if (d.getFullYear() > 1990 && d <= new Date(Date.now() + 864e5)) return d;
          }
          return null;
        }
      }
    }
    return null;
  }

  function nameDate(name) {
    // date, then an optional time with or without seconds (IMG_20240512_093015, photo_2024-05-12_09-30, 20240512_0930)
    let m = /(?:^|[^\d])(20\d{2}|19\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:[-_. T]?([01]\d|2[0-3])[-_.:h]?([0-5]\d)(?:[-_.:m]?([0-5]\d))?)?/.exec(name);
    if (m) {
      const d = new Date(+m[1], +m[2] - 1, +m[3], m[4] != null ? +m[4] : 12, +(m[5] || 0), +(m[6] || 0));
      // 20230231 is not a date: JavaScript would roll it into March, so reject it instead
      if (d.getMonth() === +m[2] - 1 && d.getDate() === +m[3]) return d;
      return null;
    }
    m = /(?:^|[^\d])(1[3-9]\d{8}|1[3-9]\d{11})(?:[^\d]|$)/.exec(name); // unix seconds or millis in the name
    if (m) { const n = +m[1]; const d = new Date(m[1].length === 13 ? n : n * 1000); if (d.getFullYear() > 2005) return d; }
    return null;
  }

  /** dHash (64 bits as hex) + sharpness + size, from a decodable image or video frame. */
  async function visual(file) {
    let bmp;
    try { bmp = await createImageBitmap(file); } catch { return null; }
    const c = document.createElement('canvas'), g = c.getContext('2d', { willReadFrequently: true });
    // average down in steps, so sensor noise does not flip the hash bits of near-identical shots
    const mid = document.createElement('canvas'), mg = mid.getContext('2d'); mid.width = 72; mid.height = 64;
    mg.imageSmoothingQuality = 'high'; mg.drawImage(bmp, 0, 0, 72, 64);
    c.width = 9; c.height = 8; g.imageSmoothingQuality = 'high'; g.drawImage(mid, 0, 0, 9, 8);
    const d = g.getImageData(0, 0, 9, 8).data; let bits = '';
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      const i = (y * 9 + x) * 4, j = i + 4;
      const a = d[i] * 0.3 + d[i + 1] * 0.59 + d[i + 2] * 0.11, b = d[j] * 0.3 + d[j + 1] * 0.59 + d[j + 2] * 0.11;
      bits += a > b + 1.5 ? '1' : '0'; // a small margin: flat sky or walls give steady 0s instead of noise
    }
    const hash = BigInt('0b' + bits).toString(16).padStart(16, '0');
    // sharpness: Laplacian variance at 256px
    const S = 256, sc = S / Math.max(bmp.width, bmp.height);
    c.width = Math.max(8, Math.round(bmp.width * sc)); c.height = Math.max(8, Math.round(bmp.height * sc));
    g.drawImage(bmp, 0, 0, c.width, c.height);
    const px = g.getImageData(0, 0, c.width, c.height).data, w = c.width, h = c.height;
    const gray = new Float32Array(w * h); for (let k = 0, q = 0; k < px.length; k += 4, q++) gray[q] = px[k] * 0.3 + px[k + 1] * 0.59 + px[k + 2] * 0.11;
    let s = 0, s2 = 0, n = 0;
    for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x; const L = gray[i - 1] + gray[i + 1] + gray[i - w] + gray[i + w] - 4 * gray[i]; s += L; s2 += L * L; n++; }
    const thumbC = document.createElement('canvas'); const ts = 160 / Math.max(bmp.width, bmp.height);
    thumbC.width = Math.round(bmp.width * ts); thumbC.height = Math.round(bmp.height * ts); thumbC.getContext('2d').drawImage(bmp, 0, 0, thumbC.width, thumbC.height);
    const out = { dhash: hash, sharp: s2 / n - (s / n) ** 2, width: bmp.width, height: bmp.height, thumb: thumbC.toDataURL('image/jpeg', 0.7) };
    // what is in it: pixel measures from a copy drawn without smoothing, so flat screen areas stay flat
    if (root.MediaVision) {
      const fc = document.createElement('canvas'), fg = fc.getContext('2d', { willReadFrequently: true });
      fc.width = c.width; fc.height = c.height; fg.imageSmoothingEnabled = false; fg.drawImage(bmp, 0, 0, fc.width, fc.height);
      out.f = root.MediaVision.features(fg.getImageData(0, 0, fc.width, fc.height).data, fc.width, fc.height);
    }
    // faces, where the browser has a face detector (Chrome on Mac / Android, some Windows builds)
    out.faces = null;
    if (faceDetector) { try { out.faces = (await faceDetector.detect(bmp)).length; } catch { faceDetector = null; } }
    bmp.close && bmp.close();
    return out;
  }
  let faceDetector = null;
  try { if ('FaceDetector' in root) faceDetector = new root.FaceDetector({ fastMode: true, maxDetectedFaces: 12 }); } catch { faceDetector = null; }

  /** A downscaled JPEG of an image for AI vision ({ mediaType, data } base64). */
  async function aiImage(file, max = 512) {
    const bmp = await createImageBitmap(file); const s = Math.min(1, max / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
    return { mediaType: 'image/jpeg', data: c.toDataURL('image/jpeg', 0.75).split(',')[1] };
  }

  /** EXIF anywhere in the first 256 KB: HEIC, PNG (eXIf), WebP and odd JPEGs keep an "Exif\0\0" block too. */
  async function anyExif(file) {
    const dv = await readSlice(file, 0, Math.min(file.size, 256 * 1024));
    for (let i = 0; i < dv.byteLength - 12; i++) {
      if (dv.getUint32(i) === 0x45786966 && dv.getUint16(i + 4) === 0) { // "Exif\0\0"
        const t = i + 6, bo = dv.getUint16(t);
        if ((bo === 0x4949 || bo === 0x4D4D) && dv.getUint16(t + 2, bo === 0x4949) === 42) { try { return parseTiff(dv, t); } catch { return null; } }
      }
    }
    return null;
  }
  function hamming(a, b) { let x = BigInt('0x' + a) ^ BigInt('0x' + b), n = 0; while (x) { n += Number(x & 1n); x >>= 1n; } return n; }

  /** Content fingerprint: full SHA-256 for files up to 64 MB, otherwise size + first and last 2 MB. */
  async function fingerprint(file) {
    const LIMIT = 64 << 20;
    let buf;
    if (file.size <= LIMIT) buf = await file.arrayBuffer();
    else {
      const a = await file.slice(0, 2 << 20).arrayBuffer(), b = await file.slice(file.size - (2 << 20)).arrayBuffer();
      const m = new Uint8Array(a.byteLength + b.byteLength + 8); m.set(new Uint8Array(a), 0); m.set(new Uint8Array(b), a.byteLength);
      new DataView(m.buffer).setFloat64(a.byteLength + b.byteLength, file.size); buf = m.buffer;
    }
    const h = await crypto.subtle.digest('SHA-256', buf);
    return [...new Uint8Array(h)].map(x => x.toString(16).padStart(2, '0')).join('');
  }

  const api = { jpegExif, anyExif, aiImage, mp4Date, nameDate, visual, hamming, fingerprint, parseExifDate };
  // browser: window.MediaMeta; Node (unit tests for the EXIF, video and file-name readers): module.exports
  if (typeof module !== 'undefined' && module.exports) module.exports = api; else root.MediaMeta = api;
})(typeof window !== 'undefined' ? window : globalThis);
