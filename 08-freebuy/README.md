# Freebuy

A pretend shop with pretend coins. Earn coins, buy and sell imaginary things, and watch prices change with demand. Nothing costs real money.

## Status
Tags are explained in [the root README](../README.md#status-tags).

| Feature | Status |
|---|---|
| Coins and items | SIMULATED (play money by design: no cash value, can't be transferred) |
| Pricing engine: demand, category demand, daily cooling, flash deal | BUILT+TESTED (unit and smoke) |
| Ledger chained with SHA-256; a hand-edited save freezes the wallet | BUILT+TESTED (unit and smoke) |
| Daily claim streak, game payout caps | BUILT+TESTED (unit) |
| Coin Runner mini game | BUILT (not played by the automated test) |

## About the ledger: tamper-evident, not tamper-proof
Every coin movement is appended to a ledger. Each entry's SHA-256 hash (via `crypto.subtle`) includes the previous entry's hash. If someone edits, deletes or reorders saved entries, the check fails on the next load and the wallet freezes.

It all runs in your browser, so this is **tamper-evident only**. It catches casual edits to saved data, but anyone with developer tools can rebuild a valid chain. There is no server and no real security, and none is needed for play money.

Saves from the first version, which used a faster non-cryptographic hash, are re-chained with SHA-256 automatically if they are intact.

## Features
- **Prices that move**: price = base x (1 + 0.8 x item demand + 0.3 x category demand). Each purchase adds 0.12 to the item's demand (about +10% on its price) and 0.04 to its category's. Demand cools 15% per day. One flash item is 40% off, and it changes every 15 minutes. Each item has a price history sparkline and a trend arrow.
- **Earn coins**:
  - A daily claim of 100, growing by 25 per streak day up to 400.
  - Coin Runner pays at most 150 coins per run and 600 per day, and never more than is plausible for how long you played.
- **Sell back** at 70% of today's price. The wishlist shows how prices have moved since you added each item.
- **My stuff**: everything you own and its total value right now.

## Run
Serve the repo root (`serve.cmd`), then open `/08-freebuy/`, or open `index.html` directly.
