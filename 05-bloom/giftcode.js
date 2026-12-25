/*
 * Bloom gift links: pack a bouquet into a short URL fragment, and read it back.
 *
 * New links:  #b<base64url bits>          (this file, version 1)
 * Old links:  #g=<base64url of JSON>      (still opened: { f: [[name, grow, fuzz, spin, form?, color?]], w, to, msg, from })
 *
 * The new format is a bit stream written straight into base64url characters (6 bits each), no JSON:
 *   wrap 3 bits (index in WRAPS) | has-recipient 1 | has-message 1 | signed 1
 *   [recipient text] [message text] [sender text, only when the sender chose to sign]
 *   name count - 1 : 4 bits, then each distinct flower name as text (lower case: the flower only uses the lower-case name)
 *   flower count - 1 : 4 bits, then per flower:
 *     name index (just enough bits for the name count, 0 bits for one name)
 *     form 5 bits (0 = picked from the name, else 1 + index in FORMS)
 *     colour 3 bits (0 = picked from the name, else 1 + colour index)
 *     sliders 1 bit; when set, size, wildness and twist in half steps, 5 bits each (defaults 5, 2, 3 are left out)
 * Text: length in code points (4-bit groups with a "more" bit), then 5 bits a character for a-z, space . , '
 * with a capital-letter shift; anything else is an escape plus 7 (ASCII), 16 (BMP) or 21 bits.
 *
 * FORMS and WRAPS are the wire order: only ever add to the end, never reorder.
 * A classic script so the unit tests can require() it; the page reads window.BloomGift.
 */
(function () {
  const FORMS = ['rose', 'tulip', 'lily', 'daisy', 'sunflower', 'gerbera', 'cosmos', 'orchid', 'lotus', 'hibiscus', 'marigold', 'carnation', 'lavender', 'hydrangea', 'babysbreath', 'wild'];
  const WRAPS = ['kraft', 'blush', 'ivory', 'midnight', 'none'];
  const DEF = { grow: 5, fuzz: 2, spin: 3 };
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  const CAP = 30, ESC = 31, PUNCT = " .,'";

  function writer() {
    const bits = [];
    const w = {
      put(v, n) { for (let i = n - 1; i >= 0; i--) bits.push((v >>> i) & 1); },
      len(n) { do { const more = n > 15; w.put(n & 15, 4); w.put(more ? 1 : 0, 1); n = Math.floor(n / 16); } while (n > 0); },
      text(s) {
        const cps = [...s];
        w.len(cps.length);
        for (const ch of cps) {
          const c = ch.codePointAt(0), lo = ch.toLowerCase();
          if (ch >= 'a' && ch <= 'z') w.put(c - 97, 5);
          else if (ch >= 'A' && ch <= 'Z') { w.put(CAP, 5); w.put(lo.charCodeAt(0) - 97, 5); }
          else if (PUNCT.includes(ch)) w.put(26 + PUNCT.indexOf(ch), 5);
          else if (c < 128) { w.put(ESC, 5); w.put(0, 2); w.put(c, 7); }
          else if (c < 65536) { w.put(ESC, 5); w.put(1, 2); w.put(c, 16); }
          else { w.put(ESC, 5); w.put(2, 2); w.put(c, 21); }
        }
      },
      b64() { let out = ''; for (let i = 0; i < bits.length; i += 6) { let v = 0; for (let k = 0; k < 6; k++) v = v * 2 + (bits[i + k] || 0); out += B64[v]; } return out; },
    };
    return w;
  }
  function reader(str) {
    const bits = [];
    for (const ch of str) { const v = B64.indexOf(ch); if (v < 0) throw new Error('bad character'); for (let k = 5; k >= 0; k--) bits.push((v >> k) & 1); }
    let p = 0;
    const r = {
      get(n) { if (p + n > bits.length) throw new Error('link is cut short'); let v = 0; for (let i = 0; i < n; i++) v = v * 2 + bits[p++]; return v; },
      len() { let n = 0, mul = 1, more; do { n += r.get(4) * mul; more = r.get(1); mul *= 16; } while (more && mul < 2 ** 24); return n; },
      text(max) {
        const n = r.len(); if (n > max) throw new Error('text too long');
        let s = '';
        for (let i = 0; i < n; i++) {
          const v = r.get(5);
          if (v < 26) s += String.fromCharCode(97 + v);
          else if (v < CAP) s += PUNCT[v - 26];
          else if (v === CAP) { const l = r.get(5); if (l > 25) throw new Error('bad capital'); s += String.fromCharCode(65 + l); }
          else { const k = r.get(2); const c = r.get(k === 0 ? 7 : k === 1 ? 16 : 21); if (k > 2 || c > 0x10ffff) throw new Error('bad character'); s += String.fromCodePoint(c); }
        }
        return s;
      },
    };
    return r;
  }
  const half = v => Math.max(0, Math.min(20, Math.round((+v || 0) * 2)));
  const bitsFor = n => (n <= 1 ? 0 : Math.ceil(Math.log2(n)));
  /** the flower is drawn from the trimmed, lower-case name (flower.js species()) */
  const nameKey = n => (String(n || '').trim() || 'bloom').toLowerCase().slice(0, 40);

  /**
   * gift = { flowers: [{ name, grow, fuzz, spin, form?, color? }], wrap?, to?, msg?, from? }
   * Returns the fragment without "#", e.g. "bAbc...". `from` is only written when given (the sender chose to sign).
   */
  function encode(gift) {
    const flowers = (gift.flowers || []).slice(0, 16);
    if (!flowers.length) throw new Error('no flowers');
    const to = String(gift.to || '').trim().slice(0, 40), msg = String(gift.msg || '').trim().slice(0, 300), from = String(gift.from || '').trim().slice(0, 40);
    const w = writer();
    w.put(Math.max(0, WRAPS.indexOf(gift.wrap)), 3);
    w.put(to ? 1 : 0, 1); w.put(msg ? 1 : 0, 1); w.put(from ? 1 : 0, 1);
    if (to) w.text(to);
    if (msg) w.text(msg);
    if (from) w.text(from);
    const names = [...new Set(flowers.map(p => nameKey(p.name)))];
    w.put(names.length - 1, 4); names.forEach(n => w.text(n));
    w.put(flowers.length - 1, 4);
    const nb = bitsFor(names.length);
    for (const p of flowers) {
      w.put(names.indexOf(nameKey(p.name)), nb);
      w.put(FORMS.indexOf(p.form) + 1, 5);
      const c = p.color === '' || p.color == null ? NaN : +p.color;
      w.put(c >= 0 && c <= 6 ? c + 1 : 0, 3);
      const g = half(p.grow ?? DEF.grow), f = half(p.fuzz ?? DEF.fuzz), s = half(p.spin ?? DEF.spin);
      const custom = g !== DEF.grow * 2 || f !== DEF.fuzz * 2 || s !== DEF.spin * 2;
      w.put(custom ? 1 : 0, 1);
      if (custom) { w.put(g, 5); w.put(f, 5); w.put(s, 5); }
    }
    return 'b' + w.b64();
  }

  function decodeNew(data) {
    const r = reader(data);
    const wrap = WRAPS[r.get(3)] || 'kraft';
    const hasTo = r.get(1), hasMsg = r.get(1), hasFrom = r.get(1);
    const to = hasTo ? r.text(40) : '', msg = hasMsg ? r.text(300) : '', from = hasFrom ? r.text(40) : '';
    const names = []; for (let i = r.get(4); i >= 0; i--) names.push(r.text(40));
    const n = r.get(4) + 1, nb = bitsFor(names.length), flowers = [];
    for (let i = 0; i < n; i++) {
      const name = names[r.get(nb)]; if (name == null) throw new Error('bad name index');
      const fi = r.get(5), ci = r.get(3);
      const p = { name, grow: DEF.grow, fuzz: DEF.fuzz, spin: DEF.spin };
      if (r.get(1)) { p.grow = r.get(5) / 2; p.fuzz = r.get(5) / 2; p.spin = r.get(5) / 2; }
      if (fi && FORMS[fi - 1]) p.form = FORMS[fi - 1];
      if (ci) p.color = ci - 1;
      flowers.push(p);
    }
    return { flowers, wrap, to, msg, from };
  }

  function decodeOld(data) {
    const bin = atob(data.replace(/-/g, '+').replace(/_/g, '/'));
    const g = JSON.parse(new TextDecoder().decode(Uint8Array.from(bin, c => c.charCodeAt(0))));
    if (!g || !Array.isArray(g.f) || !g.f.length) throw new Error('no flowers');
    const flowers = g.f.slice(0, 16).map(([name, grow, fuzz, spin, form, color]) => {
      const p = { name: String(name ?? ''), grow: +grow || DEF.grow, fuzz: fuzz == null ? DEF.fuzz : +fuzz, spin: spin == null ? DEF.spin : +spin };
      if (form && FORMS.includes(form)) p.form = form;
      if (color !== '' && color != null && !isNaN(+color)) p.color = +color;
      return p;
    });
    const s = v => (typeof v === 'string' ? v : '');
    return { flowers, wrap: WRAPS.includes(g.w) ? g.w : 'kraft', to: s(g.to), msg: s(g.msg), from: s(g.from) };
  }

  /** Read a gift from location.hash (new "#b..." or old "#g=..."). Returns null when there is no gift; throws when it is broken. */
  function decode(hash) {
    const h = String(hash || '').replace(/^#/, '');
    let m = h.match(/^b([A-Za-z0-9_-]+)$/);
    if (m) return decodeNew(m[1]);
    m = h.match(/(?:^|&)g=([\w-]+)/);
    if (m) return decodeOld(m[1]);
    return null;
  }
  /** true when the fragment holds a gift (either format) */
  const isGift = hash => /^#?(b[A-Za-z0-9_-]+$|(.*&)?g=)/.test(String(hash || ''));

  const api = { FORMS, WRAPS, encode, decode, isGift, nameKey };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.BloomGift = api;
})();
