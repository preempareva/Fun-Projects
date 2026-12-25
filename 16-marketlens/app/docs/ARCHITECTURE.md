# MarketLens architecture

## Shape

Browser → Next.js (web, port 3011) → `/api/*` rewrite → FastAPI (api, port 8011) → Postgres (54330 in development). Price refreshes are jobs in a queue table in the same Postgres; by default the API drains them itself right after queueing (`MARKETLENS_WORKER_INLINE=true`), or a separate `python -m marketlens.worker` process does.

The code is split in three layers:
- `marketlens/core/`: pure functions with no database or HTTP (indicators, rule language, backtester, costs, portfolio maths, signals, theses, screener, alerts, paper risk checks, CSV parsing, sample data). Most tests live here.
- `marketlens/market/`: where prices come from (providers) and how they are cached (service).
- `marketlens/modules/`: use cases that combine the two with the database, one file per area.

## Decisions

**Every number says where it came from.** A price series is resolved in a fixed order: your CSV import, then cached Yahoo bars (only for accounts in live mode), then SAMPLE. The result always carries a label (CSV, "Delayed, from Yahoo Finance (unofficial, personal use)", or SAMPLE), the last bar date and the fetch time, and the web app shows that line next to the chart and a SAMPLE or Delayed tag in the header. A SAMPLE price is never shown as a real one; if Yahoo fails for a symbol, that symbol is labelled SAMPLE with the reason.

**Yahoo is called politely and cached.** One global lock with a 1.5 second gap between calls, a generic browser User-Agent with nothing personal in it, and a 30-minute cache: a refresh skips symbols fetched recently unless forced. Each fetch replaces that symbol's window of bars in `price_bars` and is recorded in `price_fetches` (time, status, error). Today's bar is dropped before 16:00 IST so a half-finished day never feeds an indicator or a fill. Symbols map to `SYMBOL.NS`; NIFTY 50 is `^NSEI`. Rate-limit and shape errors become a `ProviderError`, so the previous cached bars stay in place. NSE's own site is read only when `MARKETLENS_NSE_DATA=true` (below).

**News and NSE data are a separate, cached, opt-in layer.** `market/nse.py` holds two clients: Google News RSS (India edition; on unless `MARKETLENS_NEWS_ENABLED=false`) and NSE's public website (off unless `MARKETLENS_NSE_DATA=true`, because NSE has no official free API and restricts automated use). The NSE client takes one class-wide lock with 3 seconds between requests, warms up cookies on the home page, retries once after a 401/403, and turns every refusal, HTML page or bad shape into a `ProviderError`. Pure parsers in `core/nse_parse.py` (tested on saved real responses) turn announcements, SEBI insider-trading disclosures, bulk and block deals, `sec_list.csv` price bands and quarterly XBRL results into plain rows. `modules/marketinfo.py` runs them from the `refresh_info` job, at most every `info_cache_minutes` per stock and kind, upserts into the shared `market_items` table by a unique key, and records every attempt in `market_fetches`. Like `price_bars`, both tables hold no personal data and have no RLS. Each item keeps its source label to the screen. The parsers and request rules are adapted from the MIT-licensed india-day-trader-skill pack (niftytrader36).

**NSE trading rules are pure functions.** `core/nse_market.py` holds the 2026 NSE holiday list, market status (open, closed, holiday, with the next open), tick sizes by price band with rounding, and Zerodha's intraday (MIS) charges, where STT is on the sell side only (`stt_side`). `core/odds.py` replays a plan 10,000 times by bootstrapping the stock's own daily OHLC moves in 5-day blocks with a fixed seed, plus once from every past close; a gap through the stop fills at the open and a day touching both counts as the stop.

**Sample data matches the prototype.** The same seeded generator (FNV hash plus mulberry32) produces the same prices in Python and JavaScript, weekdays from 2024-01-01, with quarterly SAMPLE fundamentals using Indian financial-year labels.

**Tenancy is enforced by the database.** Every user table has `user_id` and a row-level security policy comparing it to the transaction setting `app.user_id`, set with `set_config(..., true)` at the start of each request's transaction. The API connects as `marketlens_app`, which cannot bypass RLS; migrations run as the owner. A query that forgets its user filter returns nothing from other users. The only doors across users are four `SECURITY DEFINER` functions: `auth_lookup`, `email_taken`, `create_user` and `claim_job`. Shared market tables (`instruments`, `price_bars`, `price_fetches`, `market_items`, `market_fetches`) have no RLS because they hold no personal data; the app role can only read `instruments`. The tests run as the app role, so every test exercises RLS.

**Records that must not change, cannot.** `audit_log` and `paper_fills` have triggers that refuse UPDATE and DELETE. A trigger on `strategy_versions` refuses changes to a version's rules (results may still be written), so a backtest result always belongs to the exact rules that produced it. Editing a strategy creates a new version.

**The backtester is built so it cannot see the future.** It decides on a bar's close and fills at the next bar's open plus slippage. A signal on the final bar is reported as `pending_at_end`, not traded. Stops and targets are checked inside the bar; a gap through the stop fills at the open, and if both stop and target fall in one bar the stop wins (the cautious assumption). An open position is closed at the end as "end of test". Indicators such as "highest high of N days" use only earlier bars. A test changes future bars and checks that earlier decisions do not move.

**Results are hard to fool yourself with.** Every run reports costs paid, a buy-and-hold benchmark over the same period, a 70/30 out-of-sample split (each side needs at least 30 days) and a sensitivity table over nearby parameters. A strategy can move to Tested only after a backtest and to Paper only after the out-of-sample check. Profit factor with no losing trades is reported as "no losing trades", not infinity, and NaN or infinite values reach the browser as `null`.

**Indian delivery costs are explicit settings.** Brokerage 0.03% capped at ₹20, STT 0.1%, exchange charges 0.00297%, SEBI ₹10 per crore, stamp duty 0.015% on buys, GST 18% on brokerage, exchange and SEBI charges, slippage 5 basis points. Transactions typed in without fees get an estimate from the same model.

**The rule language is data, not code.** Strategy rules (for example `close > sma(50) and rsi(14) < 70`) are parsed into a small tree of known indicators, numbers and comparisons. Anything else is rejected with a message. Nothing is passed to `eval`.

**Signals are objects, never a bare BUY or SELL.** Each one carries the rule and its version, the data time and source, the conditions that were met, the evidence against it and its limitations.

**Paper orders are safe to repeat.** Each order carries a client order id, unique per user in the database; sending the same id again returns the first order, and sending it with different details is refused (`ORDER_ID_REUSED`). The paper account row is locked `FOR UPDATE` while an order is checked and filled, so two orders cannot both spend the same cash. Pre-trade checks run in the database transaction: kill switch, stale prices (older than 4 days), maximum position (20% of equity), maximum exposure (90%) and the daily loss limit (3%). A rejected order is kept with its reason. Strategy paper checks build their client id from strategy, version, symbol and day, so running a check twice places nothing new.

**No live broker, on purpose.** `/api/broker` returns `available: false` with three reasons (no broker API, keys or approval is connected; SEBI's 2025 rules for retail algorithmic trading need broker-approved, registered strategies and audit trails; a research app should not be able to move real money by a bug or a mistaken click), and the web app shows them with what to do instead.

**AI is optional and answers only from your data.** Rule answers come first and handle portfolio, concentration, signals, theses, glossary terms and any request for a buy or sell call. Only other questions go to the AI analyst, if one is set: the official `anthropic` SDK with model `claude-opus-5-5`, server-side fallbacks enabled, and a check for `stop_reason == "refusal"`; or a local Ollama model. The model gets a JSON snapshot of the user's data and is told to answer only from it, to say when a price is SAMPLE, and never to tell the user to buy or sell, predict prices or promise returns. AI answers are labelled as such. With no analyst set, or when it is unavailable or refuses, a rule-based message is returned instead.

**Sessions are an httpOnly cookie** (`ml_session`, `SameSite=Lax`) holding a signed token with the user and a token version; changing a password bumps the version and signs that person out everywhere. Because the web app proxies `/api`, the cookie is first-party, and every state-changing call must carry an `X-MarketLens: 1` header that a cross-site form cannot set. Login is throttled per client address and per email (10 tries in 15 minutes), in memory.

**Postgres is the queue.** `claim_job()` takes the oldest due job with `FOR UPDATE SKIP LOCKED`. Failures retry with a growing delay and stop as `failed` with the error kept. A `refresh_prices` job also fills waiting limit orders and checks alerts once the new bars are in.

**Development Postgres without Docker.** `scripts/devdb.py` runs the official Postgres 17 binaries from an npm package (`embedded-postgres`), the same way as OpsPilot. `docker-compose.yml` gives the same database where Docker exists.

## Not built yet

Live broker orders (deliberately), a news feed, licensed fundamentals, intraday bars, short selling, deposits and withdrawals, a paper account reset, and an exchange holiday calendar for SAMPLE data.
