// Closetly trip packing planner.
const test = require('node:test');
const assert = require('node:assert/strict');
const P = require('../../04-closetly/pack.js');

const item = (id, category, warmth, occasion = 'casual') => ({ id, category, warmth, occasion, colors: ['#888888'] });
const closet = [
  item('tee1', 'Tops', 1), item('tee2', 'Tops', 1), item('tee3', 'Tops', 2), item('shirt', 'Tops', 2, 'work'), item('sweater', 'Tops', 4),
  item('jeans', 'Bottoms', 3), item('shorts', 'Bottoms', 1), item('chinos', 'Bottoms', 2, 'work'),
  item('dress', 'Dresses', 2, 'party'), item('jacket', 'Outerwear', 4), item('sneakers', 'Shoes', 2), item('boots', 'Shoes', 4),
];
const day = (date, max, min, rain = 0) => ({ date, max, min, rain });

test('warmth level follows temperature', () => {
  assert.deepEqual([32, 25, 18, 10, 2].map(P.warmthFor), [1.5, 2.5, 3, 4, 5]);
});

test('every day gets an outfit, tops are not repeated while unworn ones remain', () => {
  const t = P.planTrip(closet, [day('2026-12-20', 32, 24), day('2026-12-21', 31, 25), day('2026-12-22', 33, 24)]);
  assert.equal(t.days.length, 3);
  const tops = t.days.map(d => (d.outfit.top || d.outfit.dress).id);
  assert.equal(new Set(tops).size, 3, 'three different tops or dresses: ' + tops);
  t.days.forEach(d => assert.ok(d.outfit.shoes, 'shoes every day'));
  // hot days: no layer, light clothes
  assert.ok(t.days.every(d => !d.outfit.outer));
  assert.ok(!tops.includes('sweater'));
});

test('cold or rainy days add a layer; packing list counts each piece once', () => {
  const t = P.planTrip(closet, [day('2026-12-20', 12, 4), day('2026-12-21', 26, 20, 80)]);
  assert.ok(t.days[0].outfit.outer && t.days[1].outfit.outer, 'cold day and rainy day both get the jacket');
  assert.equal(t.rainy, 1);
  const jacket = t.pack.find(p => p.item.id === 'jacket');
  assert.equal(jacket.days, 2);
  assert.equal(new Set(t.pack.map(p => p.item.id)).size, t.pack.length, 'no duplicates in the list');
});

test('bottoms are re-used, so a long trip packs fewer bottoms than days', () => {
  const days = Array.from({ length: 6 }, (_, i) => day('2026-12-' + (20 + i), 27, 21));
  const t = P.planTrip(closet, days);
  const bottoms = t.pack.filter(p => p.item.category === 'Bottoms');
  assert.ok(bottoms.length < 6 && bottoms.length >= 2, 'bottoms packed: ' + bottoms.length);
  assert.ok(bottoms.every(p => p.days <= 3), 'no bottom worn more than 3 days');
});

/* ---------- wardrobe.js: local dates, wear stats, import checks ---------- */
const W = require('../../04-closetly/wardrobe.js');

test('dates are local calendar days, not UTC ones', () => {
  assert.equal(W.dayKey(new Date(2026, 11, 25, 0, 30)), '2026-12-25'); // 00:30 local stays on the 25th in any time zone
  assert.equal(W.addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(W.addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(W.daysSince('2026-12-20', new Date(2026, 11, 25, 23, 0)), 5);
  assert.equal(W.daysSince(null), Infinity);
  assert.equal(W.lastWorn({ wears: ['2026-12-20', '2026-12-24', '2026-11-02'] }), '2026-12-24'); // unordered after an import
});

test('item stats: wears, cost per wear and what it is most worn with', () => {
  const list = [
    { id: 'tee', price: 600, wears: ['2026-12-01', '2026-12-05', '2026-12-09'] },
    { id: 'jeans', wears: ['2026-12-01', '2026-12-05', '2026-12-20'] },
    { id: 'shoes', wears: ['2026-12-09'] },
    { id: 'cap', wears: [] },
  ];
  const s = W.itemStats(list, 'tee');
  assert.equal(s.wears, 3); assert.equal(s.last, '2026-12-09'); assert.equal(s.cpw, 200);
  assert.deepEqual(s.wornWith.map(w => [w.item.id, w.n]), [['jeans', 2], ['shoes', 1]]);
  assert.equal(W.itemStats(list, 'cap').cpw, null);
  assert.equal(W.itemStats(list, 'nope'), null);
});

test('import check fills defaults and drops unusable items', () => {
  assert.equal(W.normalizeImport({ id: 'x' }), null);                          // no photo
  assert.equal(W.normalizeImport({ image: 'data:image/png;base64,AA' }), null); // no id
  assert.equal(W.normalizeImport({ id: 'x', image: 'javascript:alert(1)' }), null);
  const it = W.normalizeImport({ id: 'x', image: 'data:image/png;base64,AA', category: 'Hats', warmth: 9, price: '450', colors: ['#112233', 'red'], wears: ['2026-12-02', 'bad', '2026-12-01', '2026-12-02'] });
  assert.equal(it.category, 'Tops'); assert.equal(it.warmth, 3); assert.equal(it.price, 450);
  assert.deepEqual(it.colors, ['#112233']); assert.deepEqual(it.wears, ['2026-12-01', '2026-12-02']);
  assert.equal(it.season, 'all-year'); assert.equal(it.laundry, false);
});

test('missing categories are reported', () => {
  const t = P.planTrip([item('tee', 'Tops', 1)], [day('2026-12-20', 10, 2)]);
  assert.deepEqual(t.missing, ['a jacket or layer', 'shoes']);
});
