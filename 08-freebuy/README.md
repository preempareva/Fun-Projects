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
| Live market: other (imaginary) shoppers move each price smoothly through the day; 24-hour sparklines and trend arrows | BUILT+TESTED (unit and smoke) |
| Item page: 24-hour and 7-day price chart, 7-day range | BUILT |
| Cart with an estimated total that accounts for demand rising as you buy | BUILT+TESTED (unit and smoke) |
| Price alerts ("tell me when it drops to X"), with a Buy button in the alert | BUILT+TESTED (smoke sets one; the trigger is not driven by a test) |
| 11 achievements, each paying coins once through the ledger | BUILT+TESTED (unit and smoke) |
| "DEAL -12%" tag when today's price is at least 8% under its 7-day average, and a "Best deals" sort | BUILT+TESTED (unit: dealInfo; smoke: freebuy-extras) |
| Ledger CSV download (every entry with a running balance and its hash) | BUILT+TESTED (smoke: freebuy-extras checks the last balance matches the wallet) |
| Item cards open with Tab + Enter; screen readers hear the name, price and deal or flash state | BUILT+TESTED (smoke: freebuy-extras) |
| Empty search says what did not match and offers "Show everything" | BUILT+TESTED (smoke: freebuy-extras) |
| Coin Runner start screen (how to play, best run) instead of a black box; Space in the shop search no longer jumps or loses the space while a run is going; a frozen wallet or a reached daily cap says so instead of "Earned N coins" | BUILT (start screen checked by smoke: freebuy-extras; the key fix and messages are not driven by a test) |
| Phone layout: tabs scroll on their own row, two cards per row, achievements and game fit the screen | BUILT (checked by screenshot at 390x844) |
| Sample data on first run: a made-up week of play (two claims, a game run, four buys, one sell, three items owned) on a valid SHA-256 chain, with a "Sample data" note; "Reset game" clears it and it does not come back | BUILT+TESTED (smoke: seeds) |
| Light and dark theme (toggle in the header, follows the device until chosen); the Coin Runner canvas redraws in a daylight palette | BUILT (checked by screenshot, both themes, desktop and phone) |
| Price alerts must be under today's price (one at or above it would ring at once and was accepted before); the suggested alert now starts under today's price | BUILT (checked in headless Edge; the smoke step that sets an alert needs a price under today's, see the report) |
| The flash-drop bar opens with Tab + Enter; the item page says "Flash price: normally N"; the search, sort and alert boxes have labels; the empty price log says what will appear there | BUILT |

## About the ledger: tamper-evident, not tamper-proof
Every coin movement is appended to a ledger. Each entry's SHA-256 hash (via `crypto.subtle`) includes the previous entry's hash. If someone edits, deletes or reorders saved entries, the check fails on the next load and the wallet freezes.

It all runs in your browser, so this is **tamper-evident only**. It catches casual edits to saved data, but anyone with developer tools can rebuild a valid chain. There is no server and no real security, and none is needed for play money.

Saves from the first version, which used a faster non-cryptographic hash, are re-chained with SHA-256 automatically if they are intact.

## Features
- **Prices that move**: price = base x (1 + 0.8 x (your demand + market mood) + 0.3 x category demand). Each purchase adds 0.12 to the item's demand (about +10% on its price) and 0.04 to its category's. Your demand cools 15% per day. Market mood is a seeded swing between -0.12 and +0.22 per item, eased every 3 hours, so prices drift even when you do nothing, and they are the same on every device at the same time. One flash item is 40% off, and it changes every 15 minutes. Each item shows a 24-hour sparkline and its change vs 24 hours ago.
- **Earn coins**:
  - A daily claim of 100, growing by 25 per streak day up to 400.
  - Coin Runner pays at most 150 coins per run and 600 per day, and never more than is plausible for how long you played.
- **Sell back** at 70% of today's price. The wishlist shows how prices have moved since you added each item.
- **My stuff**: everything you own and its total value right now.

## Run
Double-click `run.cmd` in this folder (or `node shared/run.mjs 08-freebuy` from the repo root on any system); it opens `/08-freebuy/` in your browser, or open `index.html` directly.
