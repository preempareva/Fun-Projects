# MarketLens

Research Indian shares, keep a written reason for every holding, and practise trades with paper money. MarketLens shows what the data says, where it came from and how old it is. It never tells you to buy or sell.

> **Not investment advice.** Prices come from Yahoo Finance's unofficial chart endpoint (delayed, for personal use) or from SAMPLE data, and every screen says which. Fundamentals and events are SAMPLE. Paper trades are SIMULATED. There is no live broker.

This is the working application. The clickable prototype it grew from is the parent folder, `16-marketlens/`.

## What it does

- **Today.** Portfolio value and day change, the things that need you now (a challenged thesis, a fired alert, stale prices, a paper order waiting), signals on your watchlist and upcoming SAMPLE events.
- **Research.** Price chart with moving averages and a 52-week range bar, a data line saying where each price came from and when it was fetched, the stock against the Nifty 50 over 1 month, 3 months and 1 year, a "strengths and things to check" list where every line names its rule, a peer table (sector peers, sector median, median of all stocks, Watch buttons), "how bumpy the price has been" (typical weekly move next to the Nifty 50 and the median stock here, beta, yearly volatility, worst fall from a peak, worst day), SAMPLE fundamentals with period, source and unit plus a revenue and profit bar chart for the last 8 quarters, signals, your theses, and one-tap alert presets ("moves more than 5% in a day", "closes below the 52-week low"). The Research list shows every stock's last close, day and month change, trend and whether you watch it, sortable by sector or move. The Nifty 50 page is shown in points, not rupees, without trade, alert or thesis buttons.
- **Theses.** A bull case, a bear case and measurable assumptions ("operating margin at least 24%"). Each assumption is checked against the latest data: On track, Challenged, or Overdue for review.
- **Portfolio.** Transactions (typed in or CSV), average cost, realised and unrealised P&L, allocation by stock and sector with concentration warnings, value against NIFTY 50, drawdown.
- **Screener** with presets; every pass and fail is explained per field, and passing stocks go to your watchlist with one button. **Alerts** fire once per daily bar.
- **Phones.** Holdings and watchlist tables turn into one card per stock; wide comparison tables keep the stock column fixed while the numbers scroll.
- **Plan a trade.** Position size from your risk budget and stop loss, capped at your maximum position, with reward to risk. Plans and a journal are kept.
- **Strategy lab.** Templates (moving-average cross, breakout, RSI reversion) written in a small rule language that is parsed into data, never run as code. Backtests with Indian delivery costs and slippage, no look-ahead, a buy-and-hold benchmark, a 70/30 out-of-sample split and a sensitivity table. Strategies move Draft, Tested, Paper, Paused, and every edit is a new, fixed version.
- **Paper trading (SIMULATED).** Starts with ₹10,00,000 of paper money. Market and limit orders, a risk engine (position and exposure caps, daily loss limit, stale-price block, kill switch) and client order ids, so a double click places one order.
- **Ask.** Rule answers from your own data (portfolio, concentration, signals, theses, glossary). Questions asking what to buy get a clear "MarketLens does not tell you to buy or sell". An AI analyst is optional and answers only from a snapshot of your data.
- **Live broker: not available**, and Settings says why.

## Run it locally (Windows, no Docker)

Needs Python 3.12 with [uv](https://docs.astral.sh/uv/) and Node 20+. Ports: database 54330, API 8011, web 3011.

```powershell
cd tools/devdb; npm install; cd ../..                    # Postgres 17 binaries, once
uv run --project api python scripts/devdb.py init         # create, start and migrate the dev database
cd api; uv run python -m marketlens.sample; cd ..         # optional: a demo account on SAMPLE data
cd api; uv run uvicorn marketlens.main:app --port 8011    # API (keep running)
cd web; npm install; npm run dev                          # web app on http://localhost:3011
```

Demo sign-in: `demo@marketlens.example`, password `sample-pass-1` (SAMPLE prices, never calls out). When the demo account exists, the sign-in page offers an "Open the demo account" button. On a server other people can reach, set `MARKETLENS_PUBLIC=1` so `GET /api/auth/demo` stops handing out the demo login. Or create your own account at `/signup` and choose live (delayed Yahoo prices) or sample data.

`scripts/devdb.py stop` stops the database; `wipe` deletes development data. With Docker, `docker compose up -d db` and `cd api; uv run alembic upgrade head` replace `devdb.py init`.

### Settings

Copy `.env.example` to `api/.env`. Every value has a working development default.
- `MARKETLENS_MARKET_PROVIDER=yahoo` (default) or `sample` to never call out.
- AI analyst (optional, off by default): `MARKETLENS_AI_PROVIDER=anthropic` with `MARKETLENS_ANTHROPIC_API_KEY`, or `ollama` with Ollama running. If the model is unreachable or refuses, Ask falls back to rule answers and says so.
- `MARKETLENS_NEWS_ENABLED=true` (default) fetches Google News (India) headlines for your stocks when you press "Get news and filings". Set `false` to never call out for news.
- `MARKETLENS_NSE_DATA=false` (default). Set `true` to also read, from NSE's public website: corporate announcements, SEBI insider-trading disclosures, bulk and block deals, quarterly results from the XBRL filings, and price bands. NSE offers these as web pages, not as an official free API, and restricts automated use, so this is a personal-use opt-in: one request every 3 seconds, cached for `MARKETLENS_INFO_CACHE_MINUTES` (180).
- `MARKETLENS_WORKER_INLINE=true` (default) runs price refreshes inside the API. Set it to `false` and run `uv run python -m marketlens.worker` for a separate worker.

## Status

| Feature | Status | Notes |
|---|---|---|
| Accounts, sessions, per-user data isolation | BUILT+TESTED | Row-level security in Postgres; tests run as the restricted app role and prove one user cannot see another's rows. |
| Delayed prices from Yahoo, cached in Postgres | BUILT+TESTED | Checked live on 24 Dec 2026 for all 15 sample stocks plus NIFTY 50. Tests use an offline provider. |
| SAMPLE prices and fundamentals, labelled everywhere | BUILT+TESTED | Same generator as the prototype. |
| CSV import of prices and transactions | BUILT+TESTED | All or nothing; bad rows are listed with the reason. |
| Today, research, watchlist, alerts, theses, screener | BUILT+TESTED | API tests and a live browser walkthrough. |
| Research snapshot: vs Nifty 50, 52-week range, peer table, strengths and things to check | BUILT+TESTED | Same rules as the prototype; unit and API tests; browser walkthrough at phone and desktop widths on 24 Dec 2026. |
| Screener to watchlist, alert presets on Research, phone card tables | BUILT | Checked in a headless browser walkthrough, not by automated web tests. |
| Price risk card: typical weekly move vs Nifty 50 and the median stock, beta, volatility, worst fall, worst day | BUILT+TESTED | Price-only, so it uses real delayed prices in live mode. Unit test (beta of a stock built to move 2x the index is 2.00) and API test; same maths as the prototype. Added 25 Dec 2026. |
| SAMPLE prices move with the SAMPLE index | BUILT+TESTED | Each stock's daily shock mixes its own draw with the index's (correlation 0.45 to 0.75 per stock), so SAMPLE betas land between about 0.6 and 1.3 like real large caps instead of near 0. A test pins one close so the Python and browser generators stay identical. |
| Research list with prices, quarterly results chart, Nifty 50 in points | BUILT | `GET /api/research` is API-tested; the pages were checked in a headless browser at 390px and desktop widths on 25 Dec 2026. |
| Duplicate alerts refused, readable alert text, demo sign-in button | BUILT+TESTED | A second identical active alert gets 409 `DUPLICATE_ALERT`; alert text reads "Price closes below ₹3,500". `GET /api/auth/demo` is tested. |
| Load errors with Try again | BUILT | Today, Research, a stock page, the watchlist and the app shell show what failed and a retry button instead of a bare message. |
| Portfolio, performance against NIFTY 50, drawdown | BUILT+TESTED | |
| Trade planner, plans, journal | BUILT+TESTED | |
| Strategy lab: rule language, backtester, out-of-sample split, sensitivity, lifecycle, versions | BUILT+TESTED | Unit tests include no look-ahead, pending signal on the last bar, gap fills on stops and the cost model. |
| Paper trading and risk engine | SIMULATED | Idempotent orders, kill switch, caps, daily loss limit. Fills are recorded append-only. |
| Signals as structured objects | BUILT+TESTED | Rule and version, data time, conditions met, evidence against, limitations. |
| Ask (rule answers) | BUILT+TESTED | Including the no-advice answer. |
| Ask (AI analyst via Anthropic or Ollama) | BUILT | Optional; not tried against a live model in this build. |
| Audit log | BUILT+TESTED | Append-only at the database level. |
| Live broker orders | PLANNED | Not available on purpose (see Settings, then Broker). |
| NSE market status and holidays (2026), tick sizes, intraday (MIS) charges | BUILT+TESTED | Today says whether NSE is open, why not, and when it next opens. The planner flags prices off NSE's tick and offers tick prices; intraday charges put STT on the sell side only. "Expected last trading day" skips holidays. Added 25 Dec 2026. |
| Odds simulator on the planner | BUILT+TESTED | 10,000 block-bootstrapped futures from the stock's own daily moves plus a replay of every past day: odds of target before stop, average R before and after charges. Reproducible (fixed seed). Not a forecast. |
| News, NSE announcements, results, insider trades, bulk and block deals, price bands | BUILT+TESTED | Google News on by default; NSE data opt-in (see Settings). Parsers tested on real saved NSE responses; the refresh job is tested with fake clients; one live refresh of TCS on 25 Dec 2026 saved 62 headlines, 10 announcements and 6 quarters of results. Holding a stock whose insiders sold or pledged adds a "Needs you" item. |
| Market watch: a self-graded forecaster on the Nifty 200 | BUILT+TESTED | Every trading day after the close (Windows scheduled task, `scripts/watch-schedule.ps1`) it fetches the Nifty 200, retrains a logistic-regression model on two years of daily data, saves calls on three questions (up tomorrow, up in 5 days, +5% within 5 days) with their probability, grades old calls, and lists gainers, losers, volume spikes and 52-week highs with headlines. Calls cannot be edited or deleted by the app. It never trades. Started 25 Dec 2026 on the close of 24 Dec. |
| Intraday data, short selling | PLANNED | |

## Honest limits

- **Fundamentals and events are SAMPLE.** No free, licensed source for Indian company financials was available, so these are generated and labelled SAMPLE on every screen.
- **Yahoo is unofficial.** The chart endpoint is not a supported API, is delayed, is for personal use, and can change or block requests at any time. When it fails, the symbol falls back to SAMPLE and the data line says so. MarketLens never shows a SAMPLE price as real.
- **NSE data is unofficial and off by default.** With `MARKETLENS_NSE_DATA=true` it reads NSE's public pages slowly and caches them; NSE can block this or change the pages at any time, and its terms restrict automated use. When a read fails, the screen says so and keeps the last saved items. Reported results are three-month figures as filed; there is no year-on-year analysis yet.
- **The holiday list covers 2026 only.** Other years count weekends only, and the screen says when a date is outside the list. Muhurat trading is not modelled as an open session.
- **The market watch is a study, not a signal.** Daily direction is close to a coin flip; the page shows the model against the better of "always up" and "always down" (picked with hindsight) on every question. In its first backtest (60 days to 24 Dec 2026) it matched that baseline at 53% and did not beat it, and the live record (calls made before the answer was known) is the only number to trust. Daily bars only, Nifty 200 only, the constituent list is a snapshot from 25 Dec 2026, and the scheduled run needs this computer on and signed in (it catches up when it is next on). Run it by hand with `cd api; uv run python -m marketlens.watcher`.
- **The odds simulator uses daily bars.** It cannot tell whether a stop or a target came first inside one day (it counts the stop), and for intraday plans it only shows whether such moves are usual.
- SAMPLE prices skip weekends but not exchange holidays (the generator must match the prototype). Today's bar is ignored until 16:00 IST so a half-finished day is never used.
- Paper market orders fill at the last close (plus slippage), not a live quote. Long positions only, daily bars only. There is no way to reset a paper account yet.
- Cash deposits and withdrawals are not modelled: the portfolio starts from a cash figure in Settings.
- Headlines are shown as published, with their source; MarketLens does not judge whether news is good or bad, and it does not link a headline to a price move.
- The login throttle (10 attempts per 15 minutes per address and per email) is held in memory, so it resets when the API restarts and is not shared between API processes.
- The AI analyst is off by default and has only been tested with a fake model.
- Every change (POST, PUT, DELETE) needs the header `X-MarketLens: 1`. The web app sends it; a script or curl call without it gets 403 by design (it blocks cross-site form posts). Sign-in through the web app was rechecked on 24 Dec 2026 with both `next dev` and `next start`.
- Peer comparison and the checklist only use the 15 stocks in MarketLens and SAMPLE results, so "the median of the IT stocks" can mean two companies.

## Tests

```powershell
cd api; uv run pytest        # 130 tests, against marketlens_test as the restricted app role
cd web; npx tsc --noEmit; npm run build
```

`test_core.py` (35 tests) covers the price risk profile (beta, weekly move, worst fall), SAMPLE stocks moving with the index, the research snapshot (performance against the index, 52-week range, peer comparison, the checklist rules), indicators, the rule language, the backtester (timing, no look-ahead, pending last-bar signals, gap fills on stops, costs, metrics, split, sensitivity), Indian delivery charges, position sizing, portfolio maths and concentration, signals, theses, the screener, CSV parsing, the risk engine, the sample data and the Yahoo response parser. `test_api.py` (34 tests) covers the research snapshot and risk responses, the Research list, duplicate alerts, the demo-account check, sign-up and sessions, login throttling, the CSRF header, user isolation under RLS, append-only tables and fixed strategy versions, idempotent paper orders, the kill switch and risk limits, limit orders, the strategy lifecycle, imports, live-mode fallback and caching when Yahoo fails, the background refresh job, the broker refusal, Ask, and the demo account. `test_market_info.py` (15 tests) covers the NSE calendar and market status, tick sizes and rounding, intraday charges, the odds simulator, the odds and sizing routes, and the news and NSE refresh with fake clients (caching, failures recorded, one row per quarter, deals only for our stocks, price bands in the planner, insider selling on Today). `test_nse_parse.py` (38 tests, runs without the database) covers every NSE and Google News parser on saved real responses and the clients' request rules with a mock transport.

## Layout

```
api/        FastAPI service, SQLAlchemy models, Alembic migration, worker, tests
  marketlens/core/     pure logic: indicators, rules, backtest, costs, analysis, paper risk, CSV, sample data
  marketlens/market/   price providers (Yahoo, sample) and the cache
  marketlens/modules/  auth, portfolio, research, paper, strategies, ask
web/        Next.js app; /api is proxied to the service, so the session cookie is first-party
scripts/    devdb.py (local Postgres), docker-init.sql
tools/devdb Postgres binaries for development (npm package)
docs/       ARCHITECTURE.md: the decisions and why
```
