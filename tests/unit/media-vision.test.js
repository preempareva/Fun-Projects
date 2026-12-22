// Media Sorter: what-is-in-it classifier on synthetic pixels, events and smart names.
const test = require('node:test');
const assert = require('node:assert/strict');
const V = require('../../02-media-sorter/vision.js');

/** RGBA pixels from a function (x, y) => [r, g, b] */
function img(w, h, fn) { const px = new Uint8ClampedArray(w * h * 4); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const [r, g, b] = fn(x, y); const i = (y * w + x) * 4; px[i] = r; px[i + 1] = g; px[i + 2] = b; px[i + 3] = 255; } return { px, w, h }; }
let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const noise = (v, a = 18) => Math.max(0, Math.min(255, v + (rnd() - 0.5) * a));
const look = (im, meta = {}) => V.classify(V.features(im.px, im.w, im.h), Object.assign({ width: im.w, height: im.h, sharp: 200 }, meta));

test('blank and pocket shots', () => {
  assert.equal(look(img(64, 48, () => [12, 12, 12])).label, 'Blank or dark');
  assert.ok(look(img(64, 48, () => [12, 12, 12])).flags.blank);
});

test('screenshot: flat UI colours at a phone screen size, or named like one', () => {
  const ui = img(108, 234, (x, y) => (y < 18 ? [26, 115, 232] : (y % 20 < 15 && x > 4 && x < 104 ? [255, 255, 255] : [242, 242, 242])));
  assert.equal(look(ui, { width: 1080, height: 2340, name: 'x.png' }).label, 'Screenshots');
  assert.equal(look(img(40, 40, () => [noise(120), noise(90), noise(60)]), { name: 'Screenshot_2024-01-01.jpg' }).label, 'Screenshots');
});

test('document: lines of dark words on paper', () => {
  const doc = img(180, 240, (x, y) => ((y % 14 < 5) && (Math.floor(x / 9) % 3 !== 2) && x > 10 && x < 170 ? [noise(40)] .concat([noise(40), noise(40)]) : [noise(240, 8), noise(238, 8), noise(232, 8)]));
  const r = look(doc, { camera: true });
  assert.equal(r.label, 'Documents & receipts', r.why.join(','));
});

test('nature: lots of green under a sky', () => {
  const field = img(160, 120, (x, y) => (y < 40 ? [noise(110), noise(170), noise(235)] : [noise(60, 40), noise(140, 40), noise(50, 40)]));
  assert.equal(look(field, { camera: true }).label, 'Nature & outdoors');
});

test('people: skin tones in the middle', () => {
  const eye = (x, y) => ((x - 48) ** 2 + (y - 62) ** 2 < 25) || ((x - 72) ** 2 + (y - 62) ** 2 < 25) || (y > 92 && y < 96 && x > 50 && x < 70);
  const face = img(120, 160, (x, y) => (eye(x, y) ? [30, 20, 20] : (x - 60) ** 2 / 900 + (y - 70) ** 2 / 1600 < 1 ? [noise(224), noise(172), noise(138)] : (x + y) % 9 < 3 ? [noise(30), noise(40), noise(60)] : [noise(110), noise(120), noise(135)]));
  assert.equal(look(face, { camera: true }).label, 'People');
  assert.equal(look(img(60, 60, () => [noise(90, 60), noise(90, 60), noise(100, 60)]), { camera: true, faces: 2 }).label, 'People');
});

test('night: a dark photo with a few lights is not blank', () => {
  const night = img(120, 90, (x, y) => (rnd() < 0.03 ? [255, 200, 120] : [noise(18, 14), noise(20, 14), noise(40, 14)]));
  const r = look(night, { camera: true });
  assert.equal(r.label, 'Night & low light');
  assert.ok(!r.flags.blank);
});

test('blurry flag only for photos, not for screenshots', () => {
  const soft = img(80, 60, (x, y) => [100 + x, 120, 140 + y / 2]);
  assert.ok(look(soft, { camera: true, sharp: 4 }).flags.blurry);
  assert.ok(!look(soft, { camera: true, sharp: 400 }).flags.blurry);
});

test('events: split on gaps, name multi-day trips, label from the most common category', () => {
  const at = (d, h, cat) => ({ date: new Date(2024, 6, d, h), cat, name: 'x.jpg' });
  const list = [at(3, 9, 'Nature & outdoors'), at(3, 10, 'Nature & outdoors'), at(3, 12, 'People'), at(3, 15, 'Nature & outdoors'), at(3, 19, 'Nature & outdoors'), at(4, 0, 'Nature & outdoors'),
    at(10, 9, 'Photos'), at(10, 20, 'Photos')];
  const evs = V.events(list, { gapHours: 6, minSize: 5 });
  assert.equal(evs.length, 3);
  assert.equal(evs[0].items.length, 6);
  assert.equal(evs[0].name, '2024-07-03 to 07-04 2-day Nature');
  assert.ok(evs[0].big && !evs[1].big);
  assert.equal(list[0].event, evs[0]);
});

test('smart names: date, time and caption, safe for every file system', () => {
  const d = new Date(2024, 4, 12, 18, 30);
  assert.equal(V.smartName({ date: d, name: 'IMG_1.JPG', ai: { caption: 'Beach sunset: with "friends"/family' } }), '2024-05-12 1830 beach sunset with friends family.jpg');
  assert.equal(V.smartName({ date: d, name: 'a.png', cat: 'Documents & receipts' }), '2024-05-12 1830 documents.png');
  assert.equal(V.smartName({ date: d, name: 'a.jpg', cat: 'Photos' }), '2024-05-12 1830.jpg');
});
