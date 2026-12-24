/* Closetly sample closet: 13 drawn garments with wear history, so the app can be tried before adding real photos. */
(function () {
  const SHAPES = {
    tee: 'M60 30 L85 22 Q100 36 115 22 L140 30 L172 60 L152 82 L140 72 L140 178 L60 178 L60 72 L48 82 L28 60 Z',
    shirt: 'M62 28 L86 20 Q100 30 114 20 L138 28 L160 70 L176 150 L158 156 L140 92 L140 182 L60 182 L60 92 L42 156 L24 150 L40 70 Z',
    pants: 'M58 18 L142 18 L152 184 L112 184 L100 72 L88 184 L48 184 Z',
    skirt: 'M70 34 L130 34 L162 168 Q100 180 38 168 Z',
    dress: 'M80 18 L90 18 Q100 32 110 18 L120 18 L128 72 L162 182 Q100 192 38 182 L72 72 Z',
    sneaker: 'M18 124 Q26 82 68 86 L108 112 Q160 112 182 132 L182 152 L18 152 Z',
    boot: 'M54 28 L102 28 L106 118 Q162 122 174 150 L174 170 L50 170 Z',
    cap: 'M38 124 Q38 60 100 58 Q162 60 162 124 Z',
  };
  const DETAIL = {
    shirt: '<path d="M86 20 L100 44 L114 20" fill="none" stroke="rgba(0,0,0,.35)" stroke-width="3"/><path d="M100 44 V180" stroke="rgba(0,0,0,.25)" stroke-width="2"/><g fill="rgba(255,255,255,.7)"><circle cx="100" cy="64" r="3"/><circle cx="100" cy="92" r="3"/><circle cx="100" cy="120" r="3"/><circle cx="100" cy="148" r="3"/></g>',
    sweater: '<path d="M62 170 H138 M44 148 L58 152 M156 148 L142 152" stroke="rgba(0,0,0,.3)" stroke-width="6"/><path d="M86 20 Q100 40 114 20" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="6"/>',
    jacket: '<path d="M100 30 V182" stroke="rgba(0,0,0,.4)" stroke-width="3"/><path d="M86 20 L94 60 L100 30 L106 60 L114 20" fill="rgba(0,0,0,.18)"/><rect x="68" y="128" width="22" height="16" rx="3" fill="rgba(0,0,0,.2)"/><rect x="110" y="128" width="22" height="16" rx="3" fill="rgba(0,0,0,.2)"/>',
    pants: '<path d="M58 18 H142 V32 H58 Z" fill="rgba(0,0,0,.2)"/><path d="M100 32 V70" stroke="rgba(0,0,0,.3)" stroke-width="2"/>',
    jeans: '<path d="M58 18 H142 V32 H58 Z" fill="rgba(0,0,0,.2)"/><path d="M100 32 V70 M64 40 Q78 52 90 40 M136 40 Q122 52 110 40" stroke="#e0a64a" stroke-width="2" fill="none" stroke-dasharray="4 3"/>',
    sneaker: '<path d="M18 140 H182 V152 H18 Z" fill="#fff"/><path d="M66 98 L96 112 M60 108 L88 120" stroke="rgba(0,0,0,.35)" stroke-width="3"/>',
    boot: '<path d="M50 158 H174 V170 H50 Z" fill="rgba(0,0,0,.45)"/><path d="M60 50 H98 M60 70 H98" stroke="rgba(0,0,0,.25)" stroke-width="3"/>',
    cap: '<path d="M150 114 Q192 118 198 132 L150 132 Z" fill="rgba(0,0,0,.35)"/><circle cx="100" cy="60" r="5" fill="rgba(0,0,0,.3)"/>',
    dress: '<path d="M72 72 Q100 82 128 72" fill="none" stroke="rgba(0,0,0,.3)" stroke-width="4"/>',
  };
  const ITEMS = [
    ['White tee', 'Tops', 'tee', '#f2f0ea', 1, 'summer', 'casual', 600, 9],
    ['Navy oxford shirt', 'Tops', 'shirt', '#24345e', 2, 'all-year', 'work', 1800, 6, 'shirt'],
    ['Mustard sweater', 'Tops', 'shirt', '#c9952c', 4, 'winter', 'casual', 2200, 2, 'sweater'],
    ['Sage linen shirt', 'Tops', 'shirt', '#9fb59a', 1, 'summer', 'casual', 1500, 0, 'shirt'],
    ['Blue jeans', 'Bottoms', 'pants', '#3c5f8f', 3, 'all-year', 'casual', 2500, 14, 'jeans'],
    ['Beige chinos', 'Bottoms', 'pants', '#cdb88f', 2, 'all-year', 'work', 2000, 5, 'pants'],
    ['Black skirt', 'Bottoms', 'skirt', '#1e1e22', 2, 'all-year', 'party', 1400, 1],
    ['Red wrap dress', 'Dresses', 'dress', '#b8323c', 2, 'summer', 'party', 3200, 2, 'dress'],
    ['Olive field jacket', 'Outerwear', 'shirt', '#5f6b3a', 4, 'monsoon', 'casual', 4500, 3, 'jacket'],
    ['Charcoal wool coat', 'Outerwear', 'shirt', '#3a3c42', 5, 'winter', 'work', 6500, 0, 'jacket'],
    ['White sneakers', 'Shoes', 'sneaker', '#ecebe6', 3, 'all-year', 'casual', 3000, 16, 'sneaker'],
    ['Brown boots', 'Shoes', 'boot', '#6e4a2c', 4, 'winter', 'work', 5000, 4, 'boot'],
    ['Black cap', 'Accessories', 'cap', '#222226', 1, 'summer', 'sport', 500, 3, 'cap'],
  ];
  const shade = (hex, f) => '#' + [1, 3, 5].map(i => Math.max(0, Math.min(255, Math.round(parseInt(hex.slice(i, i + 2), 16) * f))).toString(16).padStart(2, '0')).join('');
  function svg(shape, color, detail) {
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 200" width="400" height="400"><defs><linearGradient id="g" x1="0" x2="1" y1="0" y2="1"><stop offset="0" stop-color="${shade(color, 1.08)}"/><stop offset="1" stop-color="${shade(color, .82)}"/></linearGradient></defs>` +
      `<path d="${SHAPES[shape]}" fill="url(#g)" stroke="${shade(color, .6)}" stroke-width="2.5" stroke-linejoin="round"/>${DETAIL[detail] || ''}</svg>`;
  }
  async function toPng(markup) {
    const url = URL.createObjectURL(new Blob([markup], { type: 'image/svg+xml' }));
    try {
      const im = new Image(); im.src = url; await im.decode();
      const c = document.createElement('canvas'); c.width = 400; c.height = 400; c.getContext('2d').drawImage(im, 0, 0, 400, 400);
      return await new Promise(r => c.toBlob(r, 'image/png'));
    } finally { URL.revokeObjectURL(url); }
  }
  /** Builds the sample items. Wear dates are spread over the last 60 days. */
  async function build() {
    const out = []; let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    const day = n => window.ClosetWardrobe.dayKey(new Date(Date.now() - n * 864e5)); // local date, like the wear log
    for (const [name, category, shape, color, warmth, season, occasion, price, wearCount, detail] of ITEMS) {
      const wears = new Set(); while (wears.size < wearCount) wears.add(day(1 + Math.floor(rnd() * 60)));
      out.push({
        id: 'sample-' + name.toLowerCase().replace(/\W+/g, '-'), name, category, warmth, season, occasion, price, brand: 'Sample',
        image: await toPng(svg(shape, color, detail || shape)), colors: [color], wears: [...wears].sort(), added: Date.now() - (70 + out.length) * 864e5, v: 1, sample: true,
      });
    }
    return out;
  }
  window.ClosetSample = { build, count: ITEMS.length };
})();
