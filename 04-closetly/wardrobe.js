/*
 * Closetly helpers with no DOM: local dates, wear stats and import checks.
 * UMD: window.ClosetWardrobe in the browser, module.exports in Node (unit tests).
 */
(function () {
  const pad = n => String(n).padStart(2, '0');
  /** YYYY-MM-DD in the device's own time zone (toISOString would give the UTC date, a day off near midnight). */
  const dayKey = (d = new Date()) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
  /** a date key n days after another, done at local noon so daylight saving never skips a day */
  const addDays = (key, n) => { const [y, m, d] = key.split('-').map(Number); return dayKey(new Date(y, m - 1, d + n, 12)); };
  /** most recent wear (wears are not guaranteed to be in order after an import) */
  const lastWorn = it => (it.wears || []).reduce((a, d) => (!a || d > a ? d : a), null);
  /** whole days between a date key and today (local); Infinity when never worn */
  function daysSince(key, now = new Date()) {
    if (!key) return Infinity;
    const [y, m, d] = key.split('-').map(Number);
    return Math.round((new Date(now.getFullYear(), now.getMonth(), now.getDate()) - new Date(y, m - 1, d)) / 864e5);
  }
  const cpw = it => it.price != null && it.wears && it.wears.length ? it.price / it.wears.length : null;

  /** How often an item is worn, when last, cost per wear, and what it is most often worn with (same day). */
  function itemStats(items, id) {
    const it = items.find(i => i.id === id); if (!it) return null;
    const days = new Set(it.wears || []), withN = new Map();
    for (const o of items) {
      if (o.id === id) continue;
      const n = (o.wears || []).filter(d => days.has(d)).length;
      if (n) withN.set(o.id, n);
    }
    const wornWith = [...withN.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([oid, n]) => ({ item: items.find(i => i.id === oid), n }));
    return { wears: days.size, last: lastWorn(it), cpw: cpw(it), wornWith };
  }

  const CATS = ['Tops', 'Bottoms', 'Dresses', 'Outerwear', 'Shoes', 'Accessories'];
  const SEASONS = ['all-year', 'summer', 'monsoon', 'winter'], OCC = ['casual', 'work', 'party', 'sport'];
  const HEX = /^#[0-9a-f]{6}$/i, DAY = /^\d{4}-\d{2}-\d{2}$/;
  /** Checks one item from a backup file and fills safe defaults. Returns null when it cannot be used (no id or image). */
  function normalizeImport(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim().slice(0, 80) : null;
    const image = typeof raw.image === 'string' && /^data:image\//.test(raw.image) ? raw.image : null;
    if (!id || !image) return null;
    const warmth = Math.round(+raw.warmth);
    return {
      id, image,
      name: String(raw.name || 'Item').slice(0, 80),
      category: CATS.includes(raw.category) ? raw.category : 'Tops',
      warmth: warmth >= 1 && warmth <= 5 ? warmth : 3,
      season: SEASONS.includes(raw.season) ? raw.season : 'all-year',
      occasion: OCC.includes(raw.occasion) ? raw.occasion : 'casual',
      price: raw.price == null || raw.price === '' || !isFinite(+raw.price) ? null : Math.max(0, +raw.price),
      brand: String(raw.brand || '').slice(0, 60),
      colors: (Array.isArray(raw.colors) ? raw.colors : []).filter(c => HEX.test(c)).slice(0, 5),
      wears: [...new Set((Array.isArray(raw.wears) ? raw.wears : []).filter(d => DAY.test(d)))].sort(),
      added: isFinite(+raw.added) && +raw.added > 0 ? +raw.added : Date.now(),
      laundry: !!raw.laundry, sample: !!raw.sample, v: Date.now(),
    };
  }

  const api = { dayKey, addDays, lastWorn, daysSince, cpw, itemStats, normalizeImport };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.ClosetWardrobe = api;
})();
