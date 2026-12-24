/*
 * Chat export parsers. All parsing happens in the browser.
 * Supports:
 *   - WhatsApp Android:  "31/12/2023, 21:41 - Name: text"  /  "12/31/23, 9:41 PM - Name: text"
 *   - WhatsApp iOS:      "[31/12/23, 9:41:05 PM] Name: text"
 *   - dots or dashes in dates, 2- or 4-digit years, narrow no-break spaces, LRM marks
 *   - multi-line messages, system lines (skipped), media placeholders (flagged)
 *   - iMessage exports from imessage-exporter (txt)
 *   - .zip exports from WhatsApp (reads the .txt inside, no library needed)
 */
(function () {
  const WA = /^[‎‏﻿]?\[?(\d{1,4})[\/.\-](\d{1,2})[\/.\-](\d{1,4}),?\s+(\d{1,2})[:.](\d{2})(?:[:.](\d{2}))?\s*([aApP]\.?\s?[mM]\.?)?\]?\s*(?:[-–]\s*)?(.*)$/;
  // media placeholders, including the common non-English exports and "null" (a view-once photo)
  const MEDIA = /(<media omitted>|<attached:|image omitted|video omitted|audio omitted|sticker omitted|gif omitted|document omitted|contact card omitted|‎image omitted|<médias omis>|<medien ausgeschlossen>|<multimedia omitido>|<media weggelaten>|<mídia oculta>|<media omessi>|^null$|\.(jpg|jpeg|png|webp|opus|mp4) \(file attached\))/i;
  const DELETED = /(this message was deleted|you deleted this message|message deleted)/i;
  const EDITED = /\s*<this message was edited>\s*$/i;
  const CALL = /^(missed (voice|video|group voice|group video) call|(voice|video) call)(\s*[,.].*)?$/i;
  const IM_DATE = /^([A-Z][a-z]{2}) (\d{1,2}), (\d{4})\s+(\d{1,2}):(\d{2}):(\d{2}) ([AP]M)/;
  const MONTHS = { Jan: 0, Feb: 1, Mar: 2, Apr: 3, May: 4, Jun: 5, Jul: 6, Aug: 7, Sep: 8, Oct: 9, Nov: 10, Dec: 11 };

  function clean(s) { return s.replace(/[  ]/g, ' ').replace(/[‎‏]/g, ''); }

  function parseWhatsApp(text) {
    const lines = text.split(/\r?\n/);
    const raw = [];
    for (const line0 of lines) {
      const line = clean(line0);
      const m = line.match(WA);
      if (m) {
        const rest = m[8];
        const colon = rest.indexOf(': ');
        // a quote mark before the colon is a system line such as: X changed the subject to "plans: Goa"
        if (colon > 0 && colon < 60 && !/["“”]/.test(rest.slice(0, colon))) raw.push({ d: [+m[1], +m[2], +m[3]], h: +m[4], mi: +m[5], s: +(m[6] || 0), ap: m[7], who: rest.slice(0, colon).trim(), text: rest.slice(colon + 2) });
        else raw.push(null); // system line ("Messages are end-to-end encrypted", "X added Y")
      } else if (raw.length && raw[raw.length - 1]) {
        raw[raw.length - 1].text += '\n' + line;
      }
    }
    const msgs = raw.filter(Boolean);
    if (!msgs.length) return [];
    // decide date order: year first, day-month or month-day
    let dmy = 0, mdy = 0;
    for (const r of msgs) { if (r.d[0] > 12 && r.d[0] <= 31) dmy++; if (r.d[1] > 12) mdy++; }
    const yearFirst = msgs[0].d[0] > 31;
    const order = yearFirst ? 'ymd' : (mdy > dmy ? 'mdy' : 'dmy');
    return msgs.map(r => {
      let y, mo, da;
      if (order === 'ymd') [y, mo, da] = r.d; else if (order === 'mdy') [mo, da, y] = r.d; else [da, mo, y] = r.d;
      if (y < 100) y += 2000;
      let h = r.h;
      if (r.ap) { const pm = /p/i.test(r.ap); if (pm && h < 12) h += 12; if (!pm && h === 12) h = 0; }
      const t = new Date(y, mo - 1, da, h, r.mi, r.s).getTime();
      let text = r.text.trim();
      const edited = EDITED.test(text); if (edited) text = text.replace(EDITED, '');
      const call = CALL.test(text);
      return { t, who: r.who, text, media: MEDIA.test(text), deleted: DELETED.test(text), edited, call };
    }).filter(m => !isNaN(m.t));
  }

  function parseIMessage(text) {
    const lines = text.split(/\r?\n/).map(clean);
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(IM_DATE);
      if (!m) continue;
      let h = +m[4]; if (m[7] === 'PM' && h < 12) h += 12; if (m[7] === 'AM' && h === 12) h = 0;
      const t = new Date(+m[3], MONTHS[m[1]], +m[2], h, +m[5], +m[6]).getTime();
      const who = (lines[i + 1] || '').trim();
      const body = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() !== '' && !IM_DATE.test(lines[j])) body.push(lines[j++]);
      i = j - 1;
      if (!who) continue;
      const txt = body.join('\n').trim();
      out.push({ t, who, text: txt, media: /attachment|\.(heic|jpg|png|mov|mp4)$/i.test(txt), deleted: false });
    }
    return out;
  }

  function parse(text) {
    const wa = parseWhatsApp(text);
    const im = wa.length < 5 ? parseIMessage(text) : [];
    const msgs = (im.length > wa.length ? im : wa).sort((a, b) => a.t - b.t);
    return { msgs, format: im.length > wa.length ? 'iMessage' : 'WhatsApp' };
  }

  /* ---------- tiny zip reader (stored + deflate) ---------- */
  async function readZipText(buf) {
    const dv = new DataView(buf);
    let eocd = -1;
    for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 66000); i--) { if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; } }
    if (eocd < 0) throw new Error('Not a zip file');
    const count = dv.getUint16(eocd + 10, true);
    let p = dv.getUint32(eocd + 16, true);
    const entries = [];
    for (let k = 0; k < count; k++) {
      if (dv.getUint32(p, true) !== 0x02014b50) break;
      const method = dv.getUint16(p + 10, true), csize = dv.getUint32(p + 20, true);
      const nlen = dv.getUint16(p + 28, true), elen = dv.getUint16(p + 30, true), clen = dv.getUint16(p + 32, true);
      const off = dv.getUint32(p + 42, true);
      const name = new TextDecoder().decode(new Uint8Array(buf, p + 46, nlen));
      entries.push({ name, method, csize, off });
      p += 46 + nlen + elen + clen;
    }
    const txt = entries.filter(e => /\.txt$/i.test(e.name)).sort((a, b) => (/_chat|chat/i.test(b.name) ? 1 : 0) - (/_chat|chat/i.test(a.name) ? 1 : 0) || b.csize - a.csize)[0];
    if (!txt) throw new Error('No .txt chat inside the zip');
    const lh = txt.off;
    const start = lh + 30 + dv.getUint16(lh + 26, true) + dv.getUint16(lh + 28, true);
    const data = new Uint8Array(buf, start, txt.csize);
    if (txt.method === 0) return new TextDecoder().decode(data);
    if (txt.method !== 8) throw new Error('Unsupported zip compression');
    const stream = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return await new Response(stream).text();
  }

  async function readFile(file) {
    if (/\.zip$/i.test(file.name) || file.type === 'application/zip') return readZipText(await file.arrayBuffer());
    return file.text();
  }

  const api = { parse, parseWhatsApp, parseIMessage, readFile, readZipText };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.ChatParse = api;
})();
