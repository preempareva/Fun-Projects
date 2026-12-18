# Freebuy

A pretend shop with pretend coins. Earn coins, buy and sell imaginary things, and watch prices change with demand. Nothing costs real money.

## Features
- **Wallet ledger**: every coin movement is added to a hash-chained ledger. If anyone edits the saved data, the check fails and the wallet freezes.
- **Prices that move**: buying pushes the price of an item and its category up, and demand cools down every day. One flash item is 40% off, and it changes every 15 minutes. Each item shows a price history sparkline and a trend arrow.
- **Earn coins**:
  - A daily claim that grows with your streak, up to 400.
  - Coin Runner, a small jumping game. It pays at most 150 coins per run and 600 per day.
- **Sell back** anything you own for 70% of today's price. Your wishlist shows how prices have moved since you added each item.
- **My stuff**: everything you own and its total value right now.

## Run
Serve the repo root (`serve.cmd`), then open `/08-freebuy/`, or open `index.html` directly.
