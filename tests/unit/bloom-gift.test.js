// Bloom gift links: the short "#b..." format round trip, old "#g=" JSON links, anonymity, wire order.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const G = require('../../05-bloom/giftcode.js');

const SAMPLE = [ // the app's first-visit sample bouquet
  { name: 'Maa', grow: 6, fuzz: 2, spin: 3, form: 'sunflower', color: 0 },
  { name: 'Ria', grow: 5, fuzz: 2, spin: 3, form: 'rose', color: 0 },
  { name: 'Anu', grow: 5, fuzz: 2, spin: 3, form: 'rose', color: 1 },
  { name: 'Kabir', grow: 5, fuzz: 2, spin: 3, form: 'tulip', color: 1 },
  { name: 'Meera', grow: 5, fuzz: 2, spin: 3, form: 'hydrangea', color: 0 },
  { name: 'Diya', grow: 5, fuzz: 2, spin: 3, form: 'lily', color: 0 },
  { name: 'Ishaan', grow: 5, fuzz: 2, spin: 3, form: 'lavender' },
  { name: 'Tara', grow: 5, fuzz: 2, spin: 3, form: 'babysbreath', color: 0 },
];
/** what the old app wrote: '#g=' + base64url(JSON) */
function oldLink(list, extra) {
  const f = list.map(p => { const a = [p.name, p.grow, p.fuzz, p.spin]; if (p.form || p.color != null) a.push(p.form || ''); if (p.color != null) a.push(p.color); return a; });
  const json = JSON.stringify(Object.assign({ f, w: 'kraft' }, extra));
  return '#g=' + Buffer.from(json, 'utf8').toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const lower = list => list.map(p => Object.assign({}, p, { name: p.name.toLowerCase() }));

test('round trip: flowers, wrap, recipient and message come back exactly (names in lower case, as the flower uses them)', () => {
  const gift = { flowers: SAMPLE, wrap: 'blush', to: 'Riya', msg: "Happy birthday, Riya. These never wilt!", from: '' };
  const back = G.decode('#' + G.encode(gift));
  assert.deepEqual(back, { flowers: lower(SAMPLE), wrap: 'blush', to: 'Riya', msg: gift.msg, from: '' });
});

test('defaults are left out, odd values survive: half steps, auto form with a chosen colour, colour 5, unicode text', () => {
  const flowers = [{ name: '  Ria ', grow: 5, fuzz: 2, spin: 3 }, { name: 'ria', grow: 9.5, fuzz: 0, spin: 10, color: 2 }, { name: 'Zoya', grow: 1, fuzz: 10, spin: 0, form: 'tulip', color: 5 }, { name: 'प्रीम', form: 'wild' }];
  const back = G.decode(G.encode({ flowers, wrap: 'none', to: 'Maa 🌸', msg: 'प्यार से — with love "always" #1' }));
  assert.deepEqual(back.flowers, [
    { name: 'ria', grow: 5, fuzz: 2, spin: 3 },
    { name: 'ria', grow: 9.5, fuzz: 0, spin: 10, color: 2 },
    { name: 'zoya', grow: 1, fuzz: 10, spin: 0, form: 'tulip', color: 5 },
    { name: 'प्रीम', grow: 5, fuzz: 2, spin: 3, form: 'wild' }]);
  assert.equal(back.wrap, 'none'); assert.equal(back.to, 'Maa 🌸'); assert.equal(back.msg, 'प्यार से — with love "always" #1');
});

test('anonymous unless signed: no sender in the link when from is empty, sender comes back only when given', () => {
  const flowers = [{ name: 'Ria', form: 'rose' }];
  const anon = G.encode({ flowers, to: 'Riya' }), signed = G.encode({ flowers, to: 'Riya', from: 'Preem' });
  assert.equal(G.decode(anon).from, '');
  assert.equal(G.decode(signed).from, 'Preem');
  assert.ok(signed.length > anon.length);
  // only the recipient's name and the flower name are in the anonymous link
  assert.deepEqual(G.decode(anon), { flowers: [{ name: 'ria', grow: 5, fuzz: 2, spin: 3, form: 'rose' }], wrap: 'kraft', to: 'Riya', msg: '', from: '' });
});

test('short: a typical bouquet fits well inside a chat message, and much shorter than the old link', () => {
  const three = [{ name: 'Ria', form: 'rose', color: 0 }, { name: 'Ria', form: 'rose', color: 1 }, { name: 'Ria', form: 'lily' }];
  const neu = '#' + G.encode({ flowers: three, wrap: 'kraft', to: 'Riya' });
  const old = oldLink(three.map(p => Object.assign({ grow: 5, fuzz: 2, spin: 3 }, p)), { to: 'Riya', msg: '', from: '' });
  assert.ok(neu.length <= 20, `${neu} is ${neu.length} characters`);
  const sampleNew = '#' + G.encode({ flowers: SAMPLE, to: 'Riya' }), sampleOld = oldLink(SAMPLE, { to: 'Riya', msg: '', from: '' });
  assert.ok(sampleNew.length <= 64, `sample is ${sampleNew.length}`);
  assert.ok(sampleNew.length * 3 < sampleOld.length, `${sampleNew.length} vs old ${sampleOld.length}`);
  assert.ok(old.length > neu.length * 4);
  assert.match(neu, /^#b[A-Za-z0-9_-]+$/); // URL safe, nothing to escape
});

test('old links still open: "#g=" JSON with from, forms, colours and a missing wrap', () => {
  const list = [{ name: 'Maa', grow: 5, fuzz: 2, spin: 3 }, { name: 'Ria', grow: 7, fuzz: 1, spin: 4, form: 'lily' }, { name: 'Anu', grow: 5, fuzz: 2, spin: 3, form: '', color: 1 }];
  const old = oldLink(list, { to: 'Maa', msg: 'Happy birthday', from: 'P', w: undefined });
  const g = G.decode(old);
  assert.deepEqual(g.flowers, [{ name: 'Maa', grow: 5, fuzz: 2, spin: 3 }, { name: 'Ria', grow: 7, fuzz: 1, spin: 4, form: 'lily' }, { name: 'Anu', grow: 5, fuzz: 2, spin: 3, color: 1 }]);
  assert.equal(g.wrap, 'kraft'); assert.equal(g.to, 'Maa'); assert.equal(g.msg, 'Happy birthday'); assert.equal(g.from, 'P');
  assert.equal(G.decode(oldLink(list, { w: 'midnight', to: 'Ü', msg: 'नमस्ते' })).msg, 'नमस्ते');
  assert.equal(G.decode(oldLink(list, { w: 'midnight' })).wrap, 'midnight');
  assert.ok(G.isGift(old) && G.isGift('#' + G.encode({ flowers: list })));
});

test('no gift, and broken gifts throw instead of showing nonsense', () => {
  assert.equal(G.decode(''), null); assert.equal(G.decode('#'), null);
  assert.equal(G.isGift(''), false);
  const link = G.encode({ flowers: SAMPLE, to: 'Riya', msg: 'A long enough message to cut' });
  assert.throws(() => G.decode(link.slice(0, 12)));
  assert.throws(() => G.decode('#g=bm90IGpzb24'));
  assert.throws(() => G.encode({ flowers: [] }));
});

test('wire order: FORMS match flower.js SPECIES order (only ever append)', () => {
  const src = fs.readFileSync(path.join(__dirname, '../../05-bloom/flower.js'), 'utf8');
  const block = src.slice(src.indexOf('export const SPECIES = {'), src.indexOf('export const FORMS'));
  const keys = [...block.matchAll(/^\s{2}(\w+):\s+\{\s*label/gm)].map(m => m[1]);
  assert.deepEqual(G.FORMS, keys);
  const app = fs.readFileSync(path.join(__dirname, '../../05-bloom/app.js'), 'utf8');
  const wraps = app.slice(app.indexOf('const WRAPS = {'), app.indexOf('};', app.indexOf('const WRAPS = {')));
  assert.deepEqual(G.WRAPS, [...wraps.matchAll(/^\s{2}(\w+):\s+\{/gm)].map(m => m[1]));
});
