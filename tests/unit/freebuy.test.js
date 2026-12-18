// Freebuy engine: pricing maths and ledger tamper detection.
const test = require('node:test');
const assert = require('node:assert/strict');
const E = require('../../08-freebuy/engine.js');

test('price = base x (1 + 0.8 demand + 0.3 category demand), flash 40% off, never below 1', () => {
  assert.equal(E.priceOf(100, 0, 0, false), 100);
  assert.equal(E.priceOf(100, 0.5, 0, false), 140);
  assert.equal(E.priceOf(100, 0.5, 1, false), 170);
  assert.equal(E.priceOf(100, 0.5, 1, true), 102);
  assert.equal(E.priceOf(1, 0, 0, true), 1);
});

test('demand cools 15% per day, buying raises it, selling pays 70%', () => {
  assert.equal(E.coolFactor(1), 0.85);
  assert.ok(Math.abs(E.coolFactor(2) - 0.7225) < 1e-12);
  assert.equal(E.coolFactor(-3), 1);
  assert.ok(E.priceOf(100, E.BUY_DEMAND, E.BUY_CAT_DEMAND, false) > 100);
  assert.equal(E.sellBack(101), 71);
});

test('daily claim grows 25 per streak day up to 400', () => {
  assert.deepEqual([1, 2, 5, 13, 40].map(E.claimAmount), [100, 125, 200, 400, 400]);
});

test('game payouts are capped by plausibility, per run and per day', () => {
  assert.equal(E.gamePayout(40, 30, 0), 40);    // fine
  assert.equal(E.gamePayout(500, 10, 0), 25);   // impossible rate: 2.5 coins per second
  assert.equal(E.gamePayout(400, 400, 0), 150); // run cap
  assert.equal(E.gamePayout(100, 100, 550), 50); // daily cap
  assert.equal(E.gamePayout(100, 100, 600), 0);
});

test('flash item is stable within a 15-minute window and in range', () => {
  const t = Date.UTC(2027, 0, 4, 10, 0);
  assert.equal(E.flashIndex(t, 36), E.flashIndex(t + 14 * 60e3, 36));
  for (let k = 0; k < 50; k++) { const i = E.flashIndex(t + k * E.FLASH_MS, 36); assert.ok(i >= 0 && i < 36); }
});

async function ledger() {
  const L = [];
  await E.append(L, 'welcome', 500, 'Welcome bonus', 1);
  await E.append(L, 'claim', 100, 'Daily claim', 2);
  await E.append(L, 'buy', -70, 'Bought Samosa', 3);
  return L;
}

test('an untouched SHA-256 ledger verifies', async () => {
  const L = await ledger();
  assert.equal(await E.verify(L), -1);
  assert.equal(E.balance(L), 530);
  assert.match(L[2].hash, /^[0-9a-f]{64}$/);
  assert.equal(L[1].prev, L[0].hash);
});

test('tampering is detected: edited amount, recomputed hash, deleted entry, reordering', async () => {
  let L = await ledger(); L[1].amount = 100000;
  assert.equal(await E.verify(L), 1);

  L = await ledger(); L[1].amount = 100000; L[1].hash = await E.sha256([L[1].i, L[1].ts, L[1].type, L[1].amount, L[1].note, L[1].prev].join('|'));
  assert.equal(await E.verify(L), 2, 'rehashing one entry breaks the link to the next');

  L = await ledger(); L.splice(1, 1);
  assert.equal(await E.verify(L), 1);

  L = await ledger(); [L[1], L[2]] = [L[2], L[1]];
  assert.equal(await E.verify(L), 1);

  L = await ledger(); L[2].amount = 'lots';
  assert.equal(await E.verify(L), 2);
});

test('legacy (cyrb53) ledgers are re-chained with SHA-256 only when intact', async () => {
  const legacy = () => {
    const L = []; let prev = 'genesis';
    [['welcome', 500], ['claim', 100]].forEach(([type, amount], i) => {
      const e = { i, ts: i + 1, type, amount, note: type, prev };
      e.hash = E.h53([e.i, e.ts, e.type, e.amount, e.note, e.prev].join('|')); prev = e.hash; L.push(e);
    });
    return L;
  };
  const ok = legacy();
  assert.equal(await E.migrate(ok), true);
  assert.ok(ok.every(e => e.alg === 'sha256' && e.hash.length === 64));
  assert.equal(await E.verify(ok), -1);

  const bad = legacy(); bad[1].amount = 9999;
  assert.equal(await E.migrate(bad), false);
  assert.equal(await E.verify(bad), 1);
});
