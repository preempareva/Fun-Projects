# Fun-Projects: working notes for Claude

Read this first. It exists so a session does not re-read the code to learn the layout. Open a source file only for the lines you are about to change.

## Repo
- Personal repo github.com/preempareva/Fun-Projects; git identity Preem Pareva / prempareva12@gmail.com. Vercel deploys on push to main: https://preem-projects.vercel.app.
- Personal projects only: no company data, tools, connectors or docs.
- Static apps live in numbered folders `01-...` to `18-...`. `18-record-room` (added Dec 2026 from another machine): the Windows desktop wallpaper is a room photo tinted by the playing album's cover, with time-synced lyrics; `media.ps1` reads the Windows media session, `wallpaper.ps1` pins an Edge window behind the icons, `bridge.mjs` is the local server, `scene3d.js` the three.js room (`?room=3d`), `photo.js` the default photo room; tests in `tests/unit/record-room.test.js`. Read its README before changing it. `api/` holds the Vercel serverless routes (`chart.mjs`, `news.mjs`, `nse.mjs`, `search.mjs`, `_lib.mjs`), used mainly by MarketLens. `shared/run.mjs` and `run.cmd` are the local launcher.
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
- `autotrader.js` (`AutoTrader`) handles the one algo (trend-day rider), risk rules, `runDay`, `advance`, the account (VERSION 4: ₹50,000 default, adaptive risk off), `backtest`/`scorecard`, the Rocket radar (`radar`) and the research numbers shown on screen (`RESEARCH`). `autotrade-view.js` (`MLAuto`) is the screen; the account lives in `ctx.s.autoTrader`.
- Auto trader research (Dec 2026, 60 sessions of real 5-minute bars):
  - The old algos (ORB, VWAP pullback, burst) lost about 18% after charges; removed in VERSION 3 (`signals()` is a no-op).
  - The trend-day rider is on by default: at 10:20, if the market is up more than 0.3% with breadth of at least 65%, it buys the top-3 30-minute breakouts and rides them to 15:10. Result: NIFTY 50 +3.5%, Next 50 −1.0%, on few trades.
  - Breakouts have a real gross edge of about 6–11 bps, but the round-trip cost is about 12 bps.
  - Also tested and not adopted: popular GitHub indicator strategies (Supertrend, EMA 9/21, RSI(2), Bollinger: about 0 gross), Stocks-in-Play ORB (Zarattini/Aziz; +4 to +17 bps, weak), noise-area intraday momentum (about 0 on stocks, +5 to +13 bps gross on NIFTYBEES/BANKBEES, about 0 net), and an RVOL ≥ 1 filter on the rider (better per trade, less total profit).
  - `AutoTrader.scorecard(daily, trades, startCash)` and `AutoTrader.backtest(dataByDay, cfg, startCash)` score a run (net, win rate, profit factor, max drawdown, Sharpe, Sortino) and split it into halves. The screen's "Backtest these settings" card (`btCard` / `runBacktest` in `autotrade-view.js`) fetches 60 days in chunks of 10 symbols and runs it. A settings change clears the old result.
  - Whole-market study (58 sessions, NIFTY 500, 13,793 NSE announcements): only the NIFTY 50 trend rider was positive in both halves. NIFTY 100/500 picks, news-first, sector and volume filters swung between halves; NIFTY 500 as the market filter lost. News + breakout + RVOL ≥ 2 at 10:15 gives 13% odds of a +3% afternoon (vs 2.7%) but lost as a trade in the second half, so it is the radar, not an entry. A replay of `radar()` over the saved data gives the same 53 setups as the study.
  - Rocket radar: `/api/nse?kind=announcements&recent=1` (market-wide, last 4 days, non-routine, up to 1,500), filtered to NIFTY 500, bars for up to 80 stocks with news (`5m`, `1mo`). A setup only counts news out by 10:15 and needs 10 days of volume history and ₹5 crore traded by 10:15. `api/nse.mjs` has an `order` announcement category.
  - Research scripts are scratch only (not in the repo): full-engine backtest, signal study, and the NIFTY 500 study `rocket.mjs` over 60 days of 5m bars saved from `/api/chart` (send a Referer of the site: `/api` refuses callers without one).

### Auto trader engine facts (audited Dec 26 2026; use these instead of re-reading autotrader.js / livesim.js)
- `runDay` loops slots 0..lastSlot (slot 0 = 09:15 bar). Per slot: pending entries fill at the bar open (`S.step` with `{t}`), then the bar's ticks (`S.ticksFromBars`) run stops/targets/flat-by, closed trades book into cash, then the daily-loss check, then new signals on the CLOSED bar (window `firstEntry` 09:30 to `noEntryAfter` 14:45). A forming bar is dropped when `partial`.
- `prepare(bars)`: `vwap` = cumulative typical price × volume from 09:15 (Yahoo's 0-volume first bar carries no weight); `or30` = high/low of slots 0–5 (09:15–09:45), null unless all 6 bars exist; `or` = slots 0–2.
- `trendSignals` at slot `cfg.trend.slot` (12 = the 10:15 bar, decided 10:20): market move = equal-weight mean of (close / 09:15 open − 1) over every stock in the universe that has a 09:15 bar; breadth = share with close > VWAP. Side BUY if move > minMove and breadth ≥ minBreadth; SELL mirror needs `cfg.shorts`. It ranks ALL stocks by move, takes the top `picks` FIRST, then keeps only those above the or30 high and VWAP (so it can take fewer than `picks` even when lower-ranked stocks broke out). Stop = or30 low, capped at `maxRiskPct` (2.5%) from the close; min risk 0.15%.
- Orders: market entry at the next bar open + `slipTicks` (1) ticks; SL-M stop fills at the stop or the gapped price (replay ticks carry `open: true` on a bar's first tick; a stop crossed inside a bar fills at stop ± slip, only an open past the stop fills at the gap; fixed Dec 26); a stop capped at `maxRiskPct` rounds toward the price; flat-by 15:10 at market − slip. `P.fired[algo+side]` = one try per stock/day; no re-entry into a stock that lost today; `maxOpen` 3, `maxTradesDay` 6, daily loss 3%.
- Sizing: risk ₹ = day-start cash × `riskPct` (1%) × adaptive mult (off by default since VERSION 4; when on: 0.5 if PF < 0.8 over the last 20 earlier trades, 1.5 if > 1.3, after 8 trades); cash per trade = cash × leverage / maxOpen (`splitCash`); qty = min(by risk, by cash). Default startCash 50000 (VERSION 4); at ₹5,000 the cash cap binds (~₹1,667 a trade) and expensive picks are skipped. `cfg.trend.affordable` (off) drops picks whose share price exceeds the per-trade cash before ranking (`trendSignals(PS, s, cfg, budget)`). `newAccount` copies `trend` so accounts never share `DEFAULTS.trend`.
- `backtest` also returns `bySide` {BUY, SELL} stats and `priceSkips` (considered picks skipped because one share cost too much).
- Charges `livesim.dhanCharges`: brokerage min(₹20, 0.03%) per executed order, STT 0.025% intraday sell (0.1% both sides delivery), NSE txn 0.00297%, SEBI ₹10/crore, stamp 0.003% intraday buy (0.015% delivery), plus IPFT 0.0001%, GST 18% on brokerage + exchange + SEBI. Rates live in `LiveSim.SCHEDULES` (dhan default, etf, flat20, stress); `dhanCharges({..., schedule})`, the trade plan's `schedule` comes from `cfg.costs`.
- `backtest` = `runDay` per day carrying cash and prior trades: the same code path as `advance` (the account). Halves split by days.

### Auto trader research harness (Dec 26 2026)
- `16-marketlens/research/fetch-data.mjs` (bars into git-ignored `research/data/`) and `experiments.mjs` (about 15 s; writes `research/results/experiments.json`). `research/` is in `.vercelignore`. The report is `MARKETLENS_AUTOTRADER_RESEARCH.md` in the repo root.
- Two-year data: `research/fetch-hourly.mjs` saves 60-minute bars (Yahoo `60m`/`2y`, the longest intraday history; `/api/chart` accepts ranges 1d…5y, 60d) for the NIFTY 500 into `research/data/h60.json` (~70 MB, ignored). `research/ml.mjs [--dec=1|2] [--target=raw|rel]` (about 3 min) builds 28 features per stock-day, trains hand-written gradient-boosted trees + ridge walk-forward (train from 150 days, retrain every 20), scores 319 unseen sessions, and tests the hourly rider over all 469 days. Results in `research/results/ml-*.json` (model dumps ignored); report section 11. Findings: rider at 10:15 on NIFTY 50 +8 bps/trade over 462 trades (both halves positive), Next 50 −6, at 11:15 −16; ML IC about 0.02, no gain over the rider, not used for trades; gap filter not adopted.
- Engine knobs added: `cfg.trend.rank` ('movers' default | 'breakouts'), `cfg.costs` (a `LiveSim.SCHEDULES` name: dhan, etf, flat20, stress, or a rates object). `runDay` returns `decision` ({ market with thresholds and `failed` reasons, `considered` stocks with reason/taken }) and trades carry `entryT`/`exitT`; booked days keep `decision`.
- Screen layout (Dec 26): KPIs, status row, `chartCard` (the one chart: `st.chart` {view price|account|market, day, sym}; `priceSvg` candles + volume + VWAP + BUY/SELL markers, `actionsFor` plain-words steps, `wireChart` pickers + hover; `curveSvg` and `marketSvg` are its other views), trades (rows `tr.at-row[data-at-chart-sym]` open the chart), `decisionCard`, sessions, rules, then the "Under the hood" fold (`#at-more-fold`: scorecard, algo, backtest, research, radar). `candleSvg` was removed. CSS: `.at-chips`, `.at-act.buy/.sell`, `.hide-m` (phones). Trade rows have a "Why" toggle (`[data-at-why]`, `st.whyOpen`, adds `tr.at-why-row`). Fold state survives re-renders (`st.moreOpen`, `st.researchOpen`, `st.radarListOpen`); the radar scans only when "Under the hood" is first opened, and its list folds when there is no setup. The scorecard shows avg per trade in % plus a "Net after charges" column.
- Older screen notes: `decisionCard` (conditions, considered stocks) and `statusCard` (status Under validation, scorecard). Key findings: baseline kept; the ₹5,000 cash cap skips expensive picks; adaptive risk hurt Next 50; flat ₹20 brokerage is ruinous at this size; walk-forward re-tuning lost to the fixed baseline. Follow-up (report section 10): ₹50,000 + adaptive off = NIFTY 50 +5.0% (43 trades, Dec third −₹350), Next 50 +1.4%; made the default in VERSION 4. Harness rows print long/short splits (`sides`). Settings: `#at-affordable`, `#at-startcash` (applies on reset).

## Open items
- `PRODUCT_AND_PRODUCTION_AUDIT.md` and `PRODUCT_ROADMAP.md` (audit of the three apps, Dec 2026).
