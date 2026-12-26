# Fun-Projects: working notes for Claude

Read this first. It exists so a session does not re-read the code to learn the layout. Open a source file only for the lines you are about to change.

## Repo
- Personal repo github.com/preempareva/Fun-Projects; git identity Preem Pareva / prempareva12@gmail.com. Vercel deploys on push to main: https://preem-projects.vercel.app.
- Personal projects only: no company data, tools, connectors or docs.
- Static apps live in numbered folders `01-...` to `17-...`. `api/` holds the Vercel serverless routes (`chart.mjs`, `news.mjs`, `nse.mjs`, `search.mjs`, `_lib.mjs`), used mainly by MarketLens. `shared/run.mjs` and `run.cmd` are the local launcher.
- `.vercelignore` keeps the `app/` full-stack folders and local secrets (`16-marketlens/.dhan.local.json`, `.dhan-cache/`) off the site.

## Tests
- `npm test`: node:test over `tests/unit/*.test.js` (about 310 tests, about 4 s). While iterating, run only the affected file: `node --test tests/unit/<file>`.
- `node tests/run-smoke.mjs [group]`: headless Edge over `tests/smoke.html`, one PASS/FAIL line per app (49). Groups: `marketlens` (runs daytrade, anystock, livesim, autotrade and marketlens), `opspilot`, `tenderbridge`, and so on.
- Full-stack apps: in `<app>/app`, run `uv run --project api python scripts/devdb.py init`, then `cd api; uv run pytest`, then `devdb.py stop`. DNS on this laptop may block PyPI.
- Before each commit: run the mojibake/BOM scan (scratch script `scan-changed.mjs`; recreate it if it is gone). Write the commit message with the Write tool, not Out-File, which adds a BOM. Commit with `git commit -F`.

## Editing rules
- No PowerShell rewrites of project files (they cause mojibake). Use Edit/Write or a node script.
- Several files use CRLF (`style.css`, `tests/smoke.html`). Node string replaces that contain `\n` fail on them, so use the Edit tool there.

## The three product apps (prototype in the folder, real app in `<folder>/app`)
Each real app is FastAPI (`app/api`) + Next.js (`app/web`) + Postgres with RLS, using embedded Postgres via `scripts/devdb.py`.

| App | Folder | devdb / API / web ports |
|---|---|---|
| OpsPilot (orders, stock, exceptions for an SME manufacturer) | `15-opspilot` | 54329 / 8000 / 3000 |
| MarketLens (Indian stocks research, portfolio, day-trade sim) | `16-marketlens` | 54330 / 8011 / 3011 |
| TenderBridge (tenders for SME manufacturers) | `17-tenderbridge` | 54331 / 8012 / 3012 |

### MarketLens prototype map
- `core.js` holds SAMPLE data and fundamentals helpers (`C`). `trading.js` (`MarketTrade`, `T`) holds entryCheck, exitPlan, sizePosition, tickSize, `ist()`, marketStatus and the NIFTY50 list. `live.js` (`MarketLive`, `L`) handles Yahoo through `/api/chart`: quotes, `intraday`, `intradayMany`, `dailyMany`, `indexList`, NSE results, and the SAMPLE fallback.
- `app.js` is the shell: sections and views, `ctx` (s, T, L, C, E, SIM, save, log, go, render, softRender, money, niceDate, view), and `window.__ml` (state, go, openSymbol). Views register through `window.MLViews[view](ctx, el)`. `?data=sample` forces SAMPLE.
- Day trade section tabs: `autotrade` (Auto trader), `scan`, `entry`, `trade`, `timemachine` (Odds), `livesim`.
- `livesim.js` (`LiveSim`) holds the fill engine (createTrade, step, result, closeNow, ticksFromBars) and the Dhan charges. `livesim-view.js` is the Live sim screen. `dhan-bridge.mjs` and `dhan-feed.js` are the local, price-only Dhan feed; they never place orders.
- `autotrader.js` (`AutoTrader`) handles the algos, risk rules, `runDay`, `advance` and the account (VERSION 2). `autotrade-view.js` (`MLAuto`) is the screen; the account lives in `ctx.s.autoTrader`.
- Auto trader research (Dec 2026, 60 sessions of real 5-minute bars):
  - The old algos (ORB, VWAP pullback, burst) lost about 18% after charges, so they are off by default.
  - The trend-day rider is on by default: at 10:20, if the market is up more than 0.3% with breadth of at least 65%, it buys the top-3 30-minute breakouts and rides them to 15:10. Result: NIFTY 50 +3.5%, Next 50 −1.0%, on few trades.
  - Breakouts have a real gross edge of about 6–11 bps, but the round-trip cost is about 12 bps.
  - Also tested and not adopted: popular GitHub indicator strategies (Supertrend, EMA 9/21, RSI(2), Bollinger: about 0 gross), Stocks-in-Play ORB (Zarattini/Aziz; +4 to +17 bps, weak), noise-area intraday momentum (about 0 on stocks, +5 to +13 bps gross on NIFTYBEES/BANKBEES, about 0 net), and an RVOL ≥ 1 filter on the rider (better per trade, less total profit).
  - `AutoTrader.scorecard(daily, trades, startCash)` and `AutoTrader.backtest(dataByDay, cfg, startCash)` score a run (net, win rate, profit factor, max drawdown, Sharpe, Sortino) and split it into halves. The screen's "Backtest these settings" card (`btCard` / `runBacktest` in `autotrade-view.js`) fetches 60 days in chunks of 10 symbols and runs it. A settings change clears the old result.
  - Research scripts are scratch only (not in the repo): a full-engine backtest and a fast signal study over 60 days of 5m bars saved from `/api/chart`.

## Open items
- `PRODUCT_AND_PRODUCTION_AUDIT.md` and `PRODUCT_ROADMAP.md` (audit of the three apps, Dec 2026).
