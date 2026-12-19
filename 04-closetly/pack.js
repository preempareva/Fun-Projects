/*
 * Closetly trip packing: one outfit per day from the forecast, packing as few pieces as is sensible.
 * Tops are worn once where possible; bottoms up to 3 days; shoes and layers are re-used freely.
 * UMD: window.ClosetPack in the browser, module.exports in Node (unit tests).
 */
(function () {
  const tempOf = d => d.max * 0.6 + d.min * 0.4;
  /** warmth level (1 very light .. 5 very warm) that suits a temperature in °C */
  const warmthFor = t => (t >= 28 ? 1.5 : t >= 22 ? 2.5 : t >= 15 ? 3 : t >= 8 ? 4 : 5);
  const needsLayer = d => tempOf(d) < 17 || (d.rain || 0) > 60;

  /**
   * @param items  closet items {id, category, warmth, occasion, colors}
   * @param days   [{date, max, min, rain}]
   * @param occ    preferred occasion or ''
   * @param harmony (colourA, colourB) => 0..1, how well two colours go together
   */
  function planTrip(items, days, occ = '', harmony = () => 1) {
    const use = new Map();
    const used = it => use.get(it.id) || 0;
    const by = cat => items.filter(i => i.category === cat);
    const fit = (it, tw) => 1 - Math.abs(it.warmth - tw) / 4 + (occ ? (it.occasion === occ ? 0.3 : -0.15) : 0);
    const best = (list, score) => list.map(i => [i, score(i)]).sort((a, b) => b[1] - a[1])[0];
    const col = it => (it && it.colors && it.colors[0]) || '#888888';
    const out = days.map((d, k) => {
      const t = tempOf(d), tw = warmthFor(t), outfit = {};
      const topScore = it => fit(it, tw) - used(it) * 0.9;
      const bottomScore = it => fit(it, tw) - used(it) * 0.15 - (used(it) >= 3 ? 5 : 0);
      const tops = by('Tops'), bottoms = by('Bottoms'), dresses = by('Dresses');
      let pair = null, ps = -Infinity;
      tops.forEach(tp => (bottoms.length ? bottoms : [null]).forEach(b => {
        const s = topScore(tp) + (b ? bottomScore(b) + harmony(col(tp), col(b)) * 0.5 : 0);
        if (s > ps) { ps = s; pair = [tp, b]; }
      }));
      // a dress replaces top + bottom when there is no pair, on party trips, or as a change every third day if it suits the weather
      const dr = best(dresses, it => fit(it, tw) - used(it) * 0.9);
      const wantDress = dr && (!pair || !pair[1] || occ === 'party' || (k % 3 === 2 && used(dr[0]) === 0 && dr[1] >= 0.7));
      if (wantDress) outfit.dress = dr[0];
      else if (pair) { outfit.top = pair[0]; if (pair[1]) outfit.bottom = pair[1]; }
      const anchor = outfit.top || outfit.dress;
      const sh = best(by('Shoes'), it => fit(it, tw) - used(it) * 0.05 + (anchor ? harmony(col(it), col(anchor)) * 0.3 : 0));
      if (sh) outfit.shoes = sh[0];
      if (needsLayer(d)) { const o = best(by('Outerwear'), it => fit(it, tw + 0.5)); if (o) outfit.outer = o[0]; }
      Object.values(outfit).forEach(it => use.set(it.id, used(it) + 1));
      return Object.assign({}, d, { temp: t, warmth: tw, layer: needsLayer(d), outfit });
    });
    const pack = [...use.entries()].map(([id, n]) => ({ item: items.find(i => i.id === id), days: n }))
      .sort((a, b) => ORDER.indexOf(a.item.category) - ORDER.indexOf(b.item.category) || b.days - a.days);
    const missing = [];
    if (!by('Tops').length && !by('Dresses').length) missing.push('tops');
    if (out.some(d => d.layer) && !by('Outerwear').length) missing.push('a jacket or layer');
    if (!by('Shoes').length) missing.push('shoes');
    return { days: out, pack, missing, rainy: out.filter(d => (d.rain || 0) > 50).length };
  }
  const ORDER = ['Tops', 'Dresses', 'Bottoms', 'Outerwear', 'Shoes', 'Accessories'];
  const api = { planTrip, warmthFor, tempOf };
  if (typeof module === 'object' && module.exports) module.exports = api; else window.ClosetPack = api;
})();
