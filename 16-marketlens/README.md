# MarketLens

A place to research Indian shares, keep track of why you bought them, and practise trades without real money. It shows what the data says and where it came from. It never tells you to buy or sell.

> **Not investment advice.** MarketLens is a personal learning tool. Prices in this prototype are SAMPLE data made up by a seeded generator, and every screen says so. Paper trades are SIMULATED. Nothing here connects to a broker.

This folder is the clickable prototype. It runs entirely in the browser, with no server and no login. It opens on a made-up portfolio with seven holdings, a watchlist, two investment theses and two strategies, so every screen has something in it.

**Run it:** double-click `run.cmd` in this folder. Pick 1 for this browser prototype, or 2 for the full MarketLens app: it starts the database, API and web together, loads the sample data the first time, opens the browser, and Ctrl+C stops all of it.

The real application (FastAPI and Postgres with row-level security per user, a Next.js web app, a job worker, delayed prices from Yahoo Finance, 64 tests) is in [`app/`](app/). See [`app/README.md`](app/README.md) to run it and [`app/docs/ARCHITECTURE.md`](app/docs/ARCHITECTURE.md) for the design decisions.

## Try this
1. **Today** shows your portfolio value, today's change, the things that need you now (a challenged thesis, an alert that fired, a stale price) and recent signals.
2. **Research, then TCS.** Under the chart: where the price sits in its 52-week range, how TCS did against the Nifty 50 over 1 month, 3 months and 1 year, and a list of strengths and things to check, each with the rule that produced it. "How bumpy the price has been" shows its typical weekly move next to the Nifty 50, its beta and its worst fall in the year. Lower down, TCS sits next to its sector peers with both medians; press Watch on a peer to follow it. The thesis "IT spending recovers" has two measurable assumptions (operating margin at 24% or more, price above its 200-day average). Each is checked against the latest data; a broken one marks the thesis *Challenged* with the number that broke it, and a passed review date marks it overdue.
3. **Plan a trade.** Enter an entry price and a stop loss. MarketLens works out how many shares keep the loss within your risk budget, and shows the reward-to-risk ratio.
4. **Paper trading.** Place a market order: it fills at the last close and is labelled SIMULATED. Turn on the kill switch and try again: the order is rejected with the reason.
5. **Strategy lab, then ST-2.** Run the backtest, then the out-of-sample check. The strategy can only move from Draft to Tested to Paper once both have run.
6. **Ask.** Try "Should I buy TCS?". The answer explains that MarketLens does not tell you to buy or sell, then shows what the data says.

## Status
| Feature | Status | Notes |
|---|---|---|
| Today briefing with "needs you now" | BUILT+TESTED | Smoke test checks the five headline numbers and at least one item that needs you. |
| Watchlist and alerts (closes above or below a price, 1-day move %, RSI above or below) | BUILT+TESTED | Unit tests. An alert fires once per daily bar, not again on every refresh. |
| Research page: price chart, fundamentals with period, source and unit | BUILT | Fundamentals are SAMPLE and labelled on screen. |
| Thesis tracker with measurable assumptions | BUILT+TESTED | Unit tests. An assumption is On track, Challenged or Overdue for review. |
| Portfolio: average cost, realised and unrealised P&L, allocation, sector, benchmark, drawdown | BUILT+TESTED | Unit tests on partial sells and cash. Benchmark is the sample NIFTY 50. |
| Research snapshot: 52-week range, vs Nifty 50 (1M/3M/1Y), strengths and things to check, peer table | BUILT+TESTED | Unit tests and the smoke test. Every checklist line names its fixed rule; debt is not judged for banks. Peers are the sector's stocks here (or all stocks when the sector has one). |
| "How bumpy the price has been": typical weekly move vs the Nifty 50 and the median stock, beta, yearly volatility, worst fall, worst day | BUILT+TESTED | Unit tests and the smoke test. Same maths as the real app. Describes past moves only. |
| SAMPLE stocks move with the SAMPLE Nifty 50 | BUILT+TESTED | Each stock's daily shock is partly the index's shock that day, so betas look like real large caps (about 0.6 to 1.3). A unit test pins one close so this generator and the real app's stay identical. |
| Screener with preset screens | BUILT+TESTED | Every pass and fail is explained, field by field. Watch one stock, or every passing stock you do not follow yet, from the results. |
| Phone layout for tables | BUILT | Holdings and watchlist become one card per stock under 640px; peer and transaction tables keep the stock column fixed while scrolling. Checked in a headless browser at 390px. |
| Light and dark theme | BUILT | Follows the device or the round toggle in the header (shared with the other apps). Charts use the same colour tokens, darkened in light mode for contrast. Checked in a headless browser at 1280px and 390px. |
| Trade planner with position sizing | BUILT+TESTED | Refuses a stop loss above the entry. Caps the position at your maximum size. |
| Signals | BUILT+TESTED | Each one is an object with the rule and version, data time, the conditions met, the evidence against it and its limits. Never a bare BUY or SELL. |
| Strategy lab: safe rule language, templates, versions | BUILT+TESTED | Rules are parsed into data. Anything outside the language is rejected; nothing is evaluated as code. Editing a strategy adds a version. |
| Backtester | BUILT+TESTED | Decides on the close and fills at the next open. Indian delivery costs and slippage. Buy-and-hold benchmark, 70/30 out-of-sample split, sensitivity table. Unit test proves later bars never change earlier decisions. |
| Strategy lifecycle Draft, Tested, Paper, Paused | BUILT+TESTED | Moving to Tested needs a backtest; moving to Paper needs the out-of-sample check. |
| Paper trading with a risk engine | SIMULATED | Market and limit orders, position and exposure caps, a daily loss limit, a stale-price block and a kill switch. Client order ids make a repeated click place one order. |
| Journal | BUILT | Notes linked to a trade or a symbol. |
| Ask | BUILT+TESTED | Rule answers come from your data. Optional AI (Settings) gets a snapshot of your data and is told not to give advice. |
| CSV import of prices and transactions | BUILT+TESTED | Bad rows are listed with the reason. Nothing is guessed. |
| Live prices | PLANNED here | The prototype uses SAMPLE prices or your CSV only. Delayed Yahoo prices are in the real app. |
| Live broker orders | PLANNED | Not available, and the app says why. |

## Honest limits
- All prices, fundamentals and corporate events in this prototype are SAMPLE data. They look realistic but are not real.
- Sample prices skip weekends but not exchange holidays.
- Paper market orders fill at the last close, not a live quote. Long positions only; daily bars only.
- There is no news feed, so "why did it move?" can only point to price, volume and your own notes.
- Data is stored in this browser (localStorage). Use Data (top right), then Save a backup, to keep it.

## Files
- `core.js`: indicators, rule language, backtester, costs, portfolio, risk engine, signals, theses, screener (no DOM). Used by the page and by `tests/unit/marketlens.test.js`.
- `seed.js`: the sample portfolio, watchlist, alerts, theses and calendar for a universe of 15 NSE names plus NIFTY 50 (prices generated by a seeded generator), built through the real core functions so the numbers add up.
- `app.js`, `index.html`, `style.css`: the screens.
- `SMOKE_SNIPPET.js`: the browser smoke test entry to add to `tests/smoke.html` (see `INTEGRATION.md`).

Company names are real listed companies used only as labels; all prices and figures for them here are made up.
