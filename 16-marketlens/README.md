# MarketLens

A place to research Indian shares, keep track of why you bought them, and practise trades without real money. It shows what the data says and where it came from. It never tells you to buy or sell.

> **Not investment advice. It never trades.** MarketLens is a personal learning tool. On the website it shows real NSE prices (Yahoo Finance, unofficial, delayed about 15 minutes) and real NSE filings; when those cannot be reached it switches the whole page to SAMPLE data made up by a seeded generator and says so in a banner. Paper trades are SIMULATED. Nothing connects to a broker and no real order is ever placed.

This folder is the browser app. It runs in the browser with no login; prices, filings and headlines come through the site's own serverless functions in [`/api/`](../api/) (Vercel in production, `shared/run.mjs` locally). It opens on a sample investor with seven holdings, a watchlist, two investment theses and two strategies, so every screen has something in it. With live data the sample investor's made-up trades are priced at real closes. Add `?data=sample` to the address to force SAMPLE data.

**Run it:** double-click `run.cmd` in this folder. Pick 1 for this browser app (it serves `/api/` too, so you get live prices), or 2 for the full MarketLens server app: it starts the database, API and web together, loads the sample data the first time, opens the browser, and Ctrl+C stops all of it. Opening `index.html` straight from disk has no data server, so it runs on SAMPLE data.

The real application (FastAPI and Postgres with row-level security per user, a Next.js web app, a job worker, delayed prices from Yahoo Finance, 64 tests) is in [`app/`](app/). See [`app/README.md`](app/README.md) to run it and [`app/docs/ARCHITECTURE.md`](app/docs/ARCHITECTURE.md) for the design decisions.

## Try this
1. **Today** shows your portfolio value, today's change, the things that need you now (a challenged thesis, an alert that fired, a stale price) and recent signals.
2. **Research, then TCS.** Under the chart: where the price sits in its 52-week range, how TCS did against the Nifty 50 over 1 month, 3 months and 1 year, and a list of strengths and things to check, each with the rule that produced it. "How bumpy the price has been" shows its typical weekly move next to the Nifty 50, its beta and its worst fall in the year. Lower down, TCS sits next to its sector peers with both medians; press Watch on a peer to follow it. The thesis "IT spending recovers" has two measurable assumptions (operating margin at 24% or more, price above its 200-day average). Each is checked against the latest data; a broken one marks the thesis *Challenged* with the number that broke it, and a passed review date marks it overdue.
3. **Plan a trade.** Enter an entry price and a stop loss. MarketLens works out how many shares keep the loss within your risk budget, and shows the reward-to-risk ratio.
4. **Paper trading.** Place a market order: it fills at the last close and is labelled SIMULATED. Turn on the kill switch and try again: the order is rejected with the reason.
5. **Strategy lab, then ST-2.** Run the backtest, then the out-of-sample check. The strategy can only move from Draft to Tested to Paper once both have run.
6. **Ask.** Try "Should I buy TCS?". The answer explains that MarketLens does not tell you to buy or sell, then shows what the data says.
7. **Chart scanner, Run scan.** Scans the NIFTY 50 for the india-scanner setups on daily closes and the 09:15 to 09:30 opening-range breakout on 5-minute bars. Press Entry timer on a hit.
8. **Entry timer.** Shows the opening range, and the first completed bar that CLOSES above its high. When NSE is closed it replays the last session; pick a time to replay it bar by bar. Then Plan the exit, size and risk.
9. **Exit, size & risk.** Stop at the range midpoint rounded down to the NSE tick, 2R target, shares inside the four india-budget limits with Zerodha MIS charges, and every india-risk rule. A failed rule blocks the paper trade and names the reason. Paper trades from here are allowed only at a live price while NSE is open.
10. **Time machine.** 10,000 replays of the rest of the session from the stock's last 60 sessions of 5-minute bars (same seed, same numbers), and every past session the rule fired.
11. **News** and **Insiders & deals.** NSE announcements and Google News headlines, tagged; NSE bulk and block deals for your stocks; SEBI PIT insider trades.

## Status
| Feature | Status | Notes |
|---|---|---|
| Today briefing with "needs you now" | BUILT+TESTED | Smoke test checks the five headline numbers and at least one item that needs you. |
| Watchlist and alerts (closes above or below a price, 1-day move %, RSI above or below) | BUILT+TESTED | Unit tests. An alert fires once per daily bar, not again on every refresh. |
| Research page: price chart, fundamentals with period, source and unit | BUILT | Live: results from NSE XBRL filings, labelled with their source. SAMPLE mode: generated and labelled SAMPLE. |
| Thesis tracker with measurable assumptions | BUILT+TESTED | Unit tests. An assumption is On track, Challenged or Overdue for review. |
| Portfolio: average cost, realised and unrealised P&L, allocation, sector, benchmark, drawdown | BUILT+TESTED | Unit tests on partial sells and cash. Benchmark is the sample NIFTY 50. |
| Research snapshot: 52-week range, vs Nifty 50 (1M/3M/1Y), strengths and things to check, peer table | BUILT+TESTED | Unit tests and the smoke test. Every checklist line names its fixed rule; debt is not judged for banks. Peers are the sector's stocks here (or all stocks when the sector has one). |
| "How bumpy the price has been": typical weekly move vs the Nifty 50 and the median stock, beta, yearly volatility, worst fall, worst day | BUILT+TESTED | Unit tests and the smoke test. Same maths as the real app. Describes past moves only. |
| SAMPLE stocks move with the SAMPLE Nifty 50 | BUILT+TESTED | Each stock's daily shock is partly the index's shock that day, so betas look like real large caps (about 0.6 to 1.3). A unit test pins one close so this generator and the real app's stay identical. |
| Screener with preset screens | BUILT+TESTED | Every pass and fail is explained, field by field. Watch one stock, or every passing stock you do not follow yet, from the results. |
| Phone layout for tables | BUILT | Holdings and watchlist become one card per stock under 640px; peer and transaction tables keep the stock column fixed while scrolling. Checked in a headless browser at 390px. |
| Light and dark theme | BUILT | Follows the device or the round toggle in the header (shared with the other apps). Charts use the same colour tokens, darkened in light mode for contrast. Checked in a headless browser at 1280px and 390px. The live-data and day-trade screens were checked the same way, in both themes. |
| Trade planner with position sizing | BUILT+TESTED | Refuses a stop loss above the entry. Caps the position at your maximum size. |
| Signals | BUILT+TESTED | Each one is an object with the rule and version, data time, the conditions met, the evidence against it and its limits. Never a bare BUY or SELL. |
| Strategy lab: safe rule language, templates, versions | BUILT+TESTED | Rules are parsed into data. Anything outside the language is rejected; nothing is evaluated as code. Editing a strategy adds a version. |
| Backtester | BUILT+TESTED | Decides on the close and fills at the next open. Indian delivery costs and slippage. Buy-and-hold benchmark, 70/30 out-of-sample split, sensitivity table. Unit test proves later bars never change earlier decisions. |
| Strategy lifecycle Draft, Tested, Paper, Paused | BUILT+TESTED | Moving to Tested needs a backtest; moving to Paper needs the out-of-sample check. |
| Paper trading with a risk engine | SIMULATED | Market and limit orders fill at the latest (delayed) live price, or the SAMPLE close, plus slippage and charges. Position and exposure caps, a daily loss limit, a stale-price block and a kill switch. Client order ids make a repeated click place one order. |
| Journal | BUILT | Notes linked to a trade or a symbol. |
| Ask | BUILT+TESTED | Rule answers come from your data. Optional AI (Settings) gets a snapshot of your data and is told not to give advice. |
| CSV import of prices and transactions | BUILT+TESTED | Bad rows are listed with the reason. Nothing is guessed. |
| Live prices: watchlist, research, charts, portfolio, alerts, paper fills | BUILT | Yahoo chart data through `/api/chart` (daily 2 years, refreshed every minute while NSE is open). Every price says its source and time, for example "Yahoo · delayed ~15 min · 15:38 IST 24 Dec". Checked by hand against the API and in a headless browser; the API handler has unit tests with a mocked fetch. |
| SAMPLE fallback | BUILT+TESTED | `?data=sample`, a page opened from a file, or a failed first price call switch the whole page to SAMPLE with a banner giving the reason; live and sample prices never mix (separate browser storage for each). The smoke test runs in SAMPLE mode. |
| Market hours and NSE holidays | BUILT+TESTED | 2026 list built in from the skills, plus NSE's live holiday list when it answers. NSE has not published 2027, so the app says weekends are known and holidays are not. Closing-auction (F&O) stocks end at 15:15. Unit tests. |
| Chart scanner (india-scanner) | BUILT+TESTED | NIFTY 50 (list as of the Sep 2025 rebalance) or your stocks: 20-day closing-high breakout, bull flag, reclaimed the 20-day average, oversold, oversold bounce, opening-range breakout. Unit tests and smoke test. |
| Entry timer (india-entry) | BUILT+TESTED | Live or replay clock; only completed bars that close above the level count. Unit tests reproduce entry.py on the skill's RELIANCE example. |
| Exit planner, budget, risk check (india-exit, -budget, -risk) | BUILT+TESTED | Tick rounding, 2R targets, Zerodha MIS charges, the four sizing limits, every day-trade rule of check.py; blocks with reasons. Unit tests match the Python on the skills' own examples. |
| Time machine (india-timemachine) | BUILT+TESTED | 10,000 seeded replays (Python's random.Random ported, so seed 19 gives the same odds as timemachine.py) plus the history replay. Unit tests and smoke test. |
| News (india-news) | BUILT | NSE announcements (JSON API, RSS fallback) and Google News India headlines for the last 7 days, tagged. SAMPLE mode shows made-up announcements labelled SAMPLE and no headlines. |
| Insiders & deals (india-insiders) | BUILT | NSE bulk and block deals of the last session and SEBI PIT disclosures. |
| Results analyst (india-analyst) | BUILT | Research reads the latest quarters from NSE XBRL filings (revenue, EBITDA, operating profit, net profit, diluted EPS) and compares with the same quarter a year earlier. ROE and debt are not read, so they show "-". |
| Add any NSE stock | BUILT | Watchlist search (Yahoo search, NSE equities) loads its live prices. |
| Live broker orders | NOT BUILT, on purpose | MarketLens never connects to a broker and never places a real order, and the app says why. The kill switch still stops new practice orders. |

## Honest limits
- Live prices are Yahoo Finance's free, unofficial feed, delayed about 15 minutes. They can lag more or be missing; the time on screen is the time of the price, not of your screen.
- NSE often refuses requests from cloud servers. On the website the functions run in Mumbai (`bom1`) to help, but announcements, deals, insider trades and results can still fail there; each card then shows NSE's error, never made-up data. Running locally (`run.cmd`) from India usually works.
- When the first price call fails, everything is SAMPLE. Sample prices skip weekends but not exchange holidays.
- The NIFTY 50 list is built in (Sep 2025 rebalance), not fetched. Company results read only the profit and loss lines of the XBRL filing.
- Day-trade screens are long-only and follow the skills' Zerodha MIS rules. A replay is for practice; paper fills from the risk check happen only at a live price while NSE is open.
- Headlines are whatever Google News returns for the company name; tags describe a headline, they do not predict anything.
- Data is stored in this browser (localStorage), separately for live and SAMPLE mode. Use Data (top right), then Save a backup, to keep it.

## Files
- `core.js`: indicators, rule language, backtester, costs, portfolio, risk engine, signals, theses, screener (no DOM). Used by the page and by `tests/unit/marketlens.test.js`.
- `seed.js`: the sample portfolio, watchlist, alerts, theses and calendar for a universe of 15 NSE names plus NIFTY 50 (prices generated by a seeded generator), built through the real core functions so the numbers add up.
- `trading.js`: the india-* skills' rules in JavaScript (NSE calendar and hours, tick rounding, opening range and entry, exit plan, Zerodha charges, sizing, risk check, Monte Carlo time machine and replay, scanner setups, news tags, insider rows). No DOM, no clock of its own. Tested by `tests/unit/marketlens-trading.test.js`.
- `live.js`: picks LIVE or SAMPLE at start-up and calls `/api/`; also makes the SAMPLE 5-minute bars and filings used in SAMPLE mode.
- `daytrade.js`: the Chart scanner, Entry timer, Exit, size & risk, Time machine, News and Insiders screens.
- `../api/`: `chart`, `search`, `news` and `nse` serverless functions (Node, no dependencies) with input checks, timeouts, JSON errors and CDN cache headers. Tested by `tests/unit/marketlens-api.test.js`.
- `app.js`, `index.html`, `style.css`: the screens.
- `SMOKE_SNIPPET.js`: the browser smoke test entry to add to `tests/smoke.html` (see `INTEGRATION.md`).

In SAMPLE mode, company names are real listed companies used only as labels; all prices and figures for them are made up.
