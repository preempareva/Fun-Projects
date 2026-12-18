/* Freebuy engine: pricing and the hash-chained coin ledger. No DOM, so it runs in the browser
 * (window.FreebuyEngine) and in Node (require) for unit tests.
 *
 * Ledger honesty note: entries are chained with SHA-256 (crypto.subtle). This makes the ledger
 * tamper-EVIDENT, not tamper-proof: it is all client-side, so anyone with devtools can rebuild a
 * valid chain. It catches casual edits to saved data, nothing stronger. */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.FreebuyEngine = api;
})(typeof self !== 'undefined' ? self : this, function () {
  const FLASH_MS = 15 * 60e3, FLASH_OFF = 0.4;
  const BUY_DEMAND = 0.12, BUY_CAT_DEMAND = 0.04, SELL_DEMAND = 0.06, COOL_PER_DAY = 0.85, SELL_BACK = 0.7;

  /* cyrb53: fast, NOT cryptographic. Only used to pick the flash item, and to read old (v2.0) ledgers. */
  function h53(str, seed = 0) {
    let h1 = 0xdeadbeef ^ seed, h2 = 0x41c6ce57 ^ seed;
    for (let i = 0; i < str.length; i++) { const ch = str.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(16).padStart(14, '0');
  }

  async function sha256(str) {
    const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf), b => b.toString(16).padStart(2, '0')).join('');
  }
  const payload = e => [e.i, e.ts, e.type, e.amount, e.note, e.prev].join('|');
  const entryHash = e => sha256(payload(e));
  const legacyHash = e => h53(payload(e));

  /** Appends a SHA-256 chained entry to the ledger (mutates) and returns it. */
  async function append(ledger, type, amount, note, ts = Date.now()) {
    const prev = ledger.length ? ledger[ledger.length - 1].hash : 'genesis';
    const e = { i: ledger.length, ts, type, amount: Math.round(amount), note, prev, alg: 'sha256' };
    e.hash = await entryHash(e);
    ledger.push(e);
    return e;
  }

  /** Returns the index of the first bad entry, or -1 if the whole chain checks out. */
  async function verify(ledger) {
    let prev = 'genesis';
    for (let k = 0; k < ledger.length; k++) {
      const e = ledger[k];
      if (!e || e.i !== k || e.prev !== prev || typeof e.amount !== 'number') return k;
      const h = e.alg === 'sha256' ? await entryHash(e) : legacyHash(e);
      if (h !== e.hash) return k;
      prev = e.hash;
    }
    return -1;
  }

  /** Re-chains a valid legacy (cyrb53) ledger with SHA-256. Returns false if the old chain was already broken. */
  async function migrate(ledger) {
    if (!ledger.some(e => e.alg !== 'sha256')) return true;
    if (await verify(ledger) >= 0) return false;
    let prev = 'genesis';
    for (const e of ledger) { e.prev = prev; e.alg = 'sha256'; e.hash = await entryHash(e); prev = e.hash; }
    return true;
  }

  const balance = ledger => ledger.reduce((a, e) => a + e.amount, 0);

  /* ---------- pricing ---------- */
  /** Which catalogue index is on flash sale in the 15-minute window containing time t. */
  function flashIndex(t, n) { return parseInt(h53('flash' + Math.floor(t / FLASH_MS)).slice(-6), 16) % n; }
  /** Price = base x (1 + 0.8 x item demand + 0.3 x category demand), 40% off when on flash, never below 1. */
  function priceOf(base, demand, catDemand, flash) {
    let p = base * (1 + 0.8 * demand + 0.3 * (catDemand || 0));
    if (flash) p *= 1 - FLASH_OFF;
    return Math.max(1, Math.round(p));
  }
  /** Demand multiplier after `days` of cooling (15% per day). */
  const coolFactor = days => Math.pow(COOL_PER_DAY, Math.max(0, days));
  const sellBack = currentPrice => Math.round(currentPrice * SELL_BACK);
  /** Daily claim amount for a streak of n days. */
  const claimAmount = n => Math.min(400, 100 + 25 * (Math.max(1, n) - 1));
  /** Coins a game run may pay: plausible for its length, at most runCap, and within what is left of the daily cap. */
  function gamePayout(coins, seconds, earnedToday, runCap = 150, dailyCap = 600) {
    const plausible = Math.min(coins, Math.floor(seconds * 2.5), runCap);
    return Math.max(0, Math.min(plausible, dailyCap - earnedToday));
  }

  return { FLASH_MS, FLASH_OFF, BUY_DEMAND, BUY_CAT_DEMAND, SELL_DEMAND, h53, sha256, append, verify, migrate, balance,
    flashIndex, priceOf, coolFactor, sellBack, claimAmount, gamePayout };
});
