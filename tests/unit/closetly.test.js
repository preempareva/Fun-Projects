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

test('missing categories are reported', () => {
  const t = P.planTrip([item('tee', 'Tops', 1)], [day('2026-12-20', 10, 2)]);
  assert.deepEqual(t.missing, ['a jacket or layer', 'shoes']);
});
