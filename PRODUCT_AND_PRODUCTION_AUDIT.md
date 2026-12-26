# Product, user-experience, workflow and production-readiness audit

TenderBridge, OpsPilot and MarketLens, audited 26 December 2026.

The prioritised plan is in [PRODUCT_ROADMAP.md](PRODUCT_ROADMAP.md).

## How this audit was done

- **Code read.** For each app, the browser prototype (the folder itself, live on https://preem-projects.vercel.app) and the full-stack app (`<folder>/app`: FastAPI, Postgres with row-level security, Next.js) were read in source. Claims in READMEs were checked against the code.
- **Apps run.**
  - Each full-stack app was started locally on its own embedded Postgres, with its API and web server.
  - Each was walked in headless Edge at 1280 px and 390 px.
  - Each API was probed directly as every role and as a second company.
  - Writes went only to the disposable test databases. One exception: MarketLens left four throwaway "Audit" users in its local dev database (`devdb.py wipe` clears them).
- **Prototypes run.** Prototypes were walked on the live site and locally, in SAMPLE and live data modes.
- **Tests run.** Every automated test suite was run. Results are in section 0.
- **Not done.** Nothing was deployed and no live data was changed. The audit itself committed nothing.
- **Evidence.** It cites `file:line` or an observed result. Scripts and screenshots are in the session scratchpad (`audit-tb`, `audit-op`, `audit-ml`).
- **Assumptions.** Personas and user needs are inferred from the target markets, not from interviews. They are marked as assumptions and should be checked with real users (see the roadmap, Phase 0).

### Could not be tested
- Any AI provider against a live key. All tests use a fake reader.
- Real scanned or vendor PDFs, and real tender documents.
- Email or WhatsApp intake (no such feature exists).
- Live market hours. 26 Dec was a Saturday after the holiday.
- A real Dhan account.
- Production builds and deploys (no deployment config exists).
- Screen readers and measured colour contrast.

## 0. Test results

| Suite | Result |
|---|---|
| Repo root `npm test` (all prototypes) | 309/309 pass after today's Auto trader change (308 before it) |
| TenderBridge prototype unit / smoke | 36/36, smoke 1/1 (26 sub-checks) |
| TenderBridge full-stack pytest | 67 passed |
| OpsPilot prototype unit / smoke | 42/42, smoke 1/1 |
| OpsPilot full-stack pytest | 51 passed (run as the RLS-restricted role) |
| MarketLens prototype unit / smoke | 107/107, smoke 5/5 |
| MarketLens full-stack pytest | 124 collected, **119 pass, 5 fail** in `test_nse_parse.py`: the `bulk.csv`, `block.csv` and `sec_list.csv` fixtures are excluded by the root `.gitignore` rule `*.csv`, so this fails on every fresh clone |
| CI | None. There is no `.github/workflows` in the repo, so these suites only run when someone remembers to run them |

Passing tests are not proof of a working product: several confirmed defects below sit in code that has tests. Examples are the price re-check in OpsPilot, lost concurrent edits in TenderBridge and duplicate CSV imports in MarketLens.

## 1. Architecture: what really exists

All three apps share one shape. The prototype is plain JavaScript with data in the browser's localStorage. Roles are an "Acting as" dropdown anyone can change, so it has no real security. The full-stack app is a separate codebase:

- FastAPI with SQLAlchemy and Alembic migrations.
- Postgres 17 with RLS on every tenant table. The API connects as a role that cannot bypass RLS. A few SECURITY DEFINER functions handle login lookup, company creation and claiming jobs.
- Argon2 passwords, and an httpOnly cookie holding a 12-hour signed token with a version number.
- A Postgres job queue with 3 retries (`FOR UPDATE SKIP LOCKED`), run inside the API process by default.
- Local-disk file storage.
- A Next.js 16 client that proxies `/api`.

Good foundations common to all three:
- Real tenant isolation. A second company got 404 on every cross-company read and write that was tried.
- Append-only audit logs, enforced by database triggers.
- Plain-English UI copy.
- No sideways scrolling at 390 px.
- Honest SAMPLE and SIMULATED labels.

Common gaps in all three:
- No Dockerfile for the API or web app.
- No CI and no hosting config. `docker-compose.yml` covers the database only, and `.vercelignore` keeps every `app/` folder off the site.
- No backups, monitoring or error tracking.
- No password reset, email invites or account deletion. Invites are a temporary password shown once.
- The AI path has never run against a real provider.
- No OCR.

**The biggest structural problem: each product exists twice.** Each prototype and full-stack app have drifted apart. Each side has important features the other lacks, and business logic is written twice (JavaScript and Python). OpsPilot has 12 meaningful mismatches. TenderBridge's prototype has discovery, a BOQ and an answer library that the app lacks. MarketLens keeps the backtester, costs and portfolio maths in both `core.js` and `core/*.py`. Every feature built from here costs double, and users of the demo see a different product from the one that would be sold.

## A. Executive assessment

### TenderBridge
- **What it does today:** reads a tender (text PDFs and pasted text) into requirements with page and clause references. It checks eligibility against a company document vault with reasons, turns requirements into owned tasks with a review gate, and prices the bid with an approval threshold. It tracks a typed sign-off and submission log, corrigendum before/after comparisons, and, after a win, the contract:
  - milestones and deliveries
  - acceptance
  - invoices and payments (UTR, TDS)
  - ageing and MSME 45-day interest
  - EMD and PBG returns
- **Who it serves:** a small manufacturer that bids on government and PSU tenders: owner, bid manager, finance, operations, an outside consultant.
- **What is genuinely good:**
  - The full-stack app is the most complete of the three; its contract and money tracking is real and tested.
  - Corrigendum handling reopens affected tasks and clears the price approval and sign-off (`tenders.py:242`).
  - Corrections keep the original value and the reason.
  - Expired documents cannot be attached as evidence (`workspace.py:97`).
  - The Money page (ageing, biggest blocker, locked deposits, MSME interest) is the best screen across all three apps.
  - Deactivating a user signs them out at once and hands their tasks back.
- **What is not ready:**
  - Edits are silently lost when two people work at once: 8 parallel pre-bid additions all returned 200, and 1 was saved.
  - There is no tender discovery in the app. The prototype only parses lists you paste.
  - No reminders, no OCR, no way to undo or delete.
  - Whoever edits the price can approve it, and any role can move any task.
  - No deployment.
- **Could someone use it today?** Not with real bid data. A friendly business could try it on a past tender, as a guided test.
- **Deserves productising?** Yes. This is the strongest commercial candidate: see G.
- **Biggest opportunity:** be the one place an owner sees "which bids are due, what is blocking them, and how much of my money is stuck in EMDs, guarantees and unpaid invoices". Discovery-only tools leave that post-award money problem unsolved.

### OpsPilot
- **What it does today:** reads purchase orders (pasted text, `.txt`/`.eml`/`.csv`, text PDFs) into draft orders with per-field confidence and source. It flags unknown items, off-list prices, duplicate POs and prompt-injection text, and reserves stock against a ledger (on hand, reserved, blocked). It runs orders through a status flow with an approval limit and keeps an exception queue that says what to do. A Today brief lists late orders, approvals, backorders with exact shortfalls and documents to check.
- **Billing exists only in the prototype.** These features are there and not in the app:
  - GST invoices (CGST/SGST/IGST), delivery challan, e-way bill check
  - payments and ageing, credit holds
  - purchasing, forecasting
  - editing customers and products, exports
- **Who it serves:** a small Indian manufacturer or distributor: owner, order entry, warehouse, purchase, accounts.
- **What is genuinely good:**
  - The PO review screen shows confidence and source for every field, with a "use list price" fix.
  - The stock ledger can never go negative or be rewritten (DB triggers).
  - A stale edit gets a clear 409 "Someone else changed this order".
  - Order entry is the right problem: it is daily, error-prone and arrives over WhatsApp and email.
- **What is not ready:**
  - An operator can re-price a line to ₹1 after a manager approved an off-list price, and confirm the order. A negative "goods received" removes stock without permission.
  - The real app stops at "Delivered": no invoices, payments or purchasing.
  - Customers and products cannot be edited (405).
  - Dispatch is one click with no confirmation and no partial dispatch.
  - Photo POs always fail.
  - No email intake.
- **Could someone use it today?** Only the prototype, by one person on one browser. That is not dependable for a team.
- **Deserves productising?** Yes, as a narrow "PO-to-dispatch control layer next to Tally", not as an ERP.
- **Biggest opportunity:** turn WhatsApp and email POs into checked orders in minutes, and catch wrong prices, duplicates and stock shortfalls before they ship.

### MarketLens
- **What it does today (prototype):**
  - Research on any NSE stock: prices from Yahoo, delayed about 15 minutes; NSE results, announcements, insider and bulk deals; news.
  - A portfolio with average cost, realised and unrealised P&L, XIRR, allocation and concentration.
  - Theses that flag when new numbers disagree, alerts, a daily Today brief, and an Ask box that refuses buy/sell advice.
  - A backtester with costs, next-open fills and an out-of-sample split; paper trading.
  - Day-trade tools; a Dhan price bridge and Live sim; an Auto trader with a ₹5,000 pretend account.
- **What it does today (full-stack app):** 15 stocks plus NIFTY 50, SAMPLE fundamentals, and a "Market watch" next-day forecaster.
- **Who it serves:** individual Indian investors and traders, from beginners to active traders. There are no business roles.
- **What is genuinely good:**
  - Source and time are shown next to every price.
  - SAMPLE never mixes with live data in the prototype.
  - Failures are clear: DELAYED with the last good price, and a reason when it falls back to SAMPLE.
  - Ask refuses to recommend.
  - The backtester avoids look-ahead and includes Indian charges.
  - The Auto trader reports losses honestly.
- **What is not ready:**
  - Portfolio numbers can be silently wrong: no splits, bonuses or dividends. Re-importing a CSV doubles holdings, future dates are accepted on import, and `bonus` rows are read as buys at ₹0.01.
  - A real Zerodha tradebook is rejected ("Missing column: side").
  - The full-stack app cannot hold a real portfolio (15 stocks) and computes P/E from a real price and made-up EPS.
  - Alerts work only while a tab is open.
  - All data sources (Yahoo, NSE pages, Google News) are unlicensed for commercial use.
  - Some outputs (Market watch's "higher tomorrow?" calls, the Live sim "GO" coach) carry SEBI research-analyst risk if offered to the public. That is a risk flag, not legal advice.
- **Could someone use it today?** As a personal research and learning tool, yes, with care over the portfolio numbers. As a product for others, no.
- **Deserves productising?** Not as a paid public product now: free competitors are strong, the data is unlicensed and SEBI risk is real. Keep it as a personal tool and portfolio piece, or productise only after licensed data and a legal view.
- **Biggest opportunity:** a correct, private portfolio ledger. It would import broker files, handle corporate actions, track theses and send a morning brief. That is a real gap for careful long-term investors, and safer than trading features.

## B. User personas and workflows

All personas are assumptions drawn from the target markets and need checking in interviews.

### TenderBridge

| Persona | Responsibilities | Daily problems | Current workflow (assumed) | Friction in the app | Missing | Improvement |
|---|---|---|---|---|---|---|
| **Owner, Rajesh, 52, runs a 40-person pump maker** | Decides which tenders to chase, signs bids, approves prices, chases payments | Misses tenders, finds out about a missed deadline too late, does not know how much money is stuck in EMDs and guarantees | Consultant forwards tenders on WhatsApp, Excel for deadlines, CA for money | 9 tabs per tender; jargon (L1, PBG, readiness); no stage counts | Per-employee pending work, receivables forecast, BG register, deputy approver, reminders | One owner page: due this week, blocked, waiting for me, money stuck, with a WhatsApp digest |
| **Bid manager, Priya, 30** | Reads tender documents, collects documents, prepares the bid, uploads to the portal | Scanned PDFs, corrigenda, chasing colleagues for documents | Reads PDFs by hand, checklist in Excel, WhatsApp reminders | Must correct clauses by hand; no OCR; cannot delete a duplicate tender | Discovery, OCR, reminders, edit/remove price lines | Daily discovery list with match reasons; OCR with confirm; automatic task reminders |
| **Finance manager, Suresh** | EMD payments, PBG, invoices, receivables, MSME claims | Forgets EMD refunds and BG expiries; slow government payments | Ledger in Tally plus a notebook | No reversal of a wrong payment entry; no BG register | BG register with expiries, payment reversal with audit, export to Tally | Money page plus BG register plus a monthly "money stuck" report |
| **Operations manager** | Production, delivery, inspection, acceptance certificates | Delivery deadlines and acceptance paperwork | Phone and paper | Can move any task (too much power); no delivery reminders | Own-task view; delivery reminders | "My tasks" with due dates; notifications |
| **External consultant** | Prepares bids for several clients | Juggling clients' documents | Email and Drive | Sees all staff emails (`/api/users`); the Money page hangs ("Loading…" forever) | Multi-client switch, clean no-access pages | Fix the leak and the hang; consultant view across clients later |

### OpsPilot

| Persona | Responsibilities | Daily problems | Current workflow (assumed) | Friction | Missing | Improvement |
|---|---|---|---|---|---|---|
| **Owner, Meena, 45, fastener distributor** | Cash, big customers, approvals | Does not know what is late, short or unpaid without calling people | Tally for books, calls, WhatsApp groups | Approvals only as badges; nobody is reminded; no reports | Morning digest, money owed (app), escalation | Today brief by WhatsApp or email; approvals from a phone link |
| **Order entry, Arjun** | Types POs from WhatsApp, email and PDF | Typos in quantity and price, duplicate orders, unknown item names | Retypes into Tally or Excel | Plain `<select>` with no search: about 33 clicks for a 10-line PO; confidence percentages confuse | Type-ahead picker, paste a block of lines, email inbox | Type-ahead plus paste; hide the percentages behind plain "check this" markers |
| **Warehouse lead, Ravi** | Pick, pack, dispatch | Shortages found at packing; part shipments | Paper pick slips | Picking and Packed are status clicks; dispatch has no confirmation and no undo | Pick list, partial dispatch, challan print | Printable pick list; "qty sent" with the rest backordered |
| **Purchase manager** | Reorders and supplier follow-up | Duplicate purchasing; late suppliers | Excel | App has no suppliers or POs; buy list ignores stock on order | Purchase requests, POs, GRN against a PO | Port the prototype's purchase flow and block over-receipt |
| **Accounts** | Invoices, payments, credit holds | Overdue customers still get goods | Tally | App has no invoicing | GST invoice, payments, ageing, credit limit (all in the prototype) | Port the prototype's tested finance logic; export invoices to Tally |

### MarketLens (individual users only)

| Persona | Needs | Friction today | Improvement |
|---|---|---|---|
| **Long-term investor, Anil, 38, holds 20 stocks over 3 brokers** | Correct holdings and P&L, a reason for each holding, a short morning note | Zerodha file rejected; re-import doubles holdings; bonuses and splits break P&L; ₹7,00,000 made-up starting cash inflates "Account value" | Broker CSV adapters with duplicate detection, corporate actions, real deposits and withdrawals |
| **Beginner, Sneha, 24** | Learn without being pushed into trading | 8 sections and about 21 screens; Day trade opens on a bot; jargon (CPR, VWAP, R-multiple); help pop-up blocks content | Investor mode by default; Practice lab is opt-in and labelled as education |
| **Swing trader** | Setups, risk sizing, honest backtests | Backtest universe is today's index list (survivorship bias); no walk-forward testing | Walk-forward and survivorship notes; keep the costs model |
| **Intraday trader** | Live data and fast alerts | Yahoo is about 15 minutes late; alerts need an open tab; Live sim never tested on a real Dhan account | Be explicit: practice only unless a licensed real-time feed is connected |

## C. Feature and implementation gap report

Status words: **Tested** (implemented and covered by tests or confirmed by hand), **Untested**, **Simulated**, **Prototype only**, **Missing**, **Broken** (implemented but a confirmed defect).

### TenderBridge
| Feature | Prototype | Full-stack app | Actual status | Priority |
|---|---|---|---|---|
| Tender discovery (GeM/CPPP) | Parses pasted lists/CSV only | None | Simulated / missing | P1 |
| Match reasons and filters | Keywords, state, value, closed | None | Prototype only | P1 |
| PDF reading | pdf.js (CDN) | pypdf text | Tested on sample text only | P1 (real docs) |
| OCR for scanned PDFs, BOQ tables | Refused | Refused (PNG gets a 422) | Missing | P1 |
| Clause extraction with page and quote | Yes | Yes | Tested; never on real tenders | P1 |
| AI reading | Shared settings | Anthropic/Ollama | Untested live | P3 |
| Corrigendum comparison | Yes | Yes | Tested | — |
| Human correction keeping the original | Yes | Yes | Tested | — |
| Eligibility with reasons | Yes | Yes | Tested | — |
| Document vault and expiry | localStorage | DB + local disk | Tested | — |
| Tasks with owners and review gate | Yes | Yes; any role moves any task | Broken RBAC | P1 |
| Pricing and approval threshold | Yes; edit/remove lines | No line edit; no maker-checker | Broken control | P1 |
| Sign-off and submission log | Yes | Yes | Tested | — |
| Contracts, deliveries, acceptance | Yes | Yes | Tested | — |
| Invoices, payments, ageing, MSME | Yes | Yes; no reversal | Tested | P1 (reversal) |
| EMD / PBG | Yes | PBG only derived; no BG register | Partial | P2 |
| Owner dashboard | Today | Today + Money | Partial | P2 |
| Notifications | None | `.ics` download only | Missing | P1 |
| Concurrency control | Last tab wins | None (lost updates confirmed) | Broken | P0 |
| Logout ends session / password reset | n/a | Token works after logout; no reset | Broken / missing | P0 |
| Undo / delete / void | Partial | None (tender DELETE returns 405) | Missing | P1 |
| Input limits | — | `qty 1e30` and NUL bytes give 500; GST 500% accepted | Broken | P2 |
| Answer library, BOQ, L1 history | Yes | No | Prototype only | P3 |
| Deploy, CI, backups, monitoring | Vercel static | None | Missing | P0 |

### OpsPilot
| Feature | Prototype | Full-stack app | Actual status | Priority |
|---|---|---|---|---|
| Stock ledger (on hand/reserved/blocked) | Yes | Yes; DB triggers | Tested; **negative receipt bypass in both** | P0 |
| Order flow and reservations | Yes | Yes; row locks | Tested | — |
| Approval above limit | Yes | Yes; self-approval allowed; limit before GST | Broken control | P1 |
| Price-list check | Yes; operator can clear | Yes; **re-price after approval bypass** | Broken | P0 |
| Duplicate PO detection | Yes | Yes | Tested | — |
| PO reading by rules | Yes; **"1m" read as qty 1** (`core.js:578`) | Yes; fixed | Tested on samples only | P1 |
| PO reading by AI | Browser call | Worker | Untested live | P2 |
| Photo / scanned PO | Needs AI | Always "failed" | Missing | P1 |
| Email / WhatsApp intake | Paste only | Paste only | Missing | P1 |
| GST invoice, challan, e-way check | Yes | No | Prototype only | P1 |
| Payments, ageing, credit limit | Yes | No | Prototype only | P1 |
| Purchasing, suppliers, GRN | Yes; over-receipt allowed | No | Prototype only | P1 |
| Edit customers/products | Yes, with field audit | No (405) | Missing in app | P1 |
| Partial dispatch, pick list | No | No | Missing | P1 |
| Scheduled checks / notifications | On render | Only when Today opens | Simulated | P1 |
| Forecast, ABC/XYZ | Yes | 2× reorder level | Prototype only | P3 |
| Exports / backup | CSV + JSON | None | Missing in app | P2 |
| Auth, roles, tenant isolation | Dropdown (simulated) | Real; isolation confirmed | Tested | — |
| Logout revocation / login throttle | n/a | Token replay works; spoofed `X-Forwarded-For` defeats throttle | Broken | P0 |
| Ask, quick capture, dispatch plan | Yes | No | Prototype only | P3 |
| Deploy, CI, backups, monitoring | Vercel static | None | Missing | P0 |

### MarketLens
| Feature | Prototype | Full-stack app | Actual status | Priority |
|---|---|---|---|---|
| Live prices | Yahoo, any NSE stock | Yahoo, 16 symbols, per-symbol SAMPLE fallback | Works; unofficial, delayed | P1 (licensing) |
| SAMPLE labelling | Whole page, never mixed | Can mix real and SAMPLE in one total | Full-stack broken | P1 |
| Fundamentals / results | Real NSE XBRL (scraped) | Always SAMPLE (`research.py:16`) | Full-stack hardcoded | P1 |
| News, announcements, insiders | Real (fragile scraping) | Coded; NSE off by default | Works today | P2 |
| Average cost, P&L | Tested | Tested | Correct only without corporate actions | P0 |
| Corporate actions, dividends | Missing | Missing | Missing | P0 |
| CSV import | Partial; duplicates; future dates; `bonus` read as buy | All-or-nothing; duplicates; future dates; 500 on bad date | Broken | P0 |
| Broker formats (Zerodha etc.) | Rejected | Rejected | Missing | P1 |
| XIRR | Tested | Missing | Prototype only | P1 |
| Alerts | Tab open only | On refresh, daily close | No server push | P1 |
| Today brief | Tested | Yes | ₹7,00,000 made-up starting cash | P2 |
| Theses | Tested | On SAMPLE results | Full-stack misleading | P1 |
| Backtester | Tested; costs; out-of-sample | Tested | No walk-forward; survivorship bias | P3 |
| Paper trading + risk checks | Simulated, tested | Simulated, tested | Works | P3 |
| Day-trade tools, Live sim, Auto trader | Simulated, tested | Missing | Practice only; Live sim never on a real Dhan account | Pause |
| Market watch forecaster | — | Yes | SEBI-sensitive | Stop / keep private |
| Ask (rules / AI) | Tested / untested | Tested / untested | Says "no news feed" though news exists | P2 |
| Auth / isolation | None | Real, RLS confirmed | Same throttle bypass | P2 |
| CI | — | 5 tests fail on fresh clone | Broken | P1 |

## D. Critical issues

Evidence is observed behaviour or source. "Confirmed" means reproduced during this audit.

### P0: security, data integrity, production blockers

| # | App | Issue | Evidence | Effect on a real user |
|---|---|---|---|---|
| 1 | OpsPilot (both) | Operator re-prices a line after a manager accepted an off-list price; no new flag; order confirms | Confirmed via API. The exception key `PRICE:{order}:{product}` ignores the price, and the resolved exception is returned again (`orders.py:132-139`, `exceptions.py:34-38`, same in `core.js:194,358`) | Margin leak or fraud passes the main control |
| 2 | OpsPilot (both) | Negative "Goods received" / "Customer return" removes stock without `stock.adjust` permission or a reason | Confirmed: operator posted −5 and −3 (`main.py:394-403`, `inventory.py:45-60`) | Stock can disappear with only "-5" in the audit |
| 3 | TenderBridge | Lost updates: JSON columns read-modify-written with no lock or version check | Confirmed: 8 parallel pre-bid adds all returned 200, only 1 kept; parallel pricing edits lost one field in 2 of 3 runs | A bid goes out with a wrong price or missing work, and nobody knows |
| 4 | All three full-stack apps | Logout only deletes the cookie; the token stays valid up to 12 h | Confirmed `/api/me` 200 after logout (TenderBridge `main.py:224`, OpsPilot as well) | A stolen cookie on a shared office PC keeps working |
| 5 | OpsPilot, MarketLens (same code pattern in TenderBridge) | Login throttle trusts `X-Forwarded-For` from localhost; the Next proxy passes the client's value | Confirmed in OpsPilot: 12 × 401, no 429 (`main.py:136-143`; MarketLens `main.py:156-162`) | Unlimited password guessing |
| 6 | MarketLens | Portfolio numbers silently wrong: no corporate actions or dividends; duplicate import doubles holdings; future-dated import rows counted; `bonus` read as buy at ₹0.01 (`core.js:286`) | Confirmed in both apps | Investor trusts a wrong P&L |
| 7 | All three | No deployment, backups, restore test, monitoring or error tracking | No Dockerfile, CI, or hosting config | Cannot safely hold any customer's data |
| 8 | TenderBridge, OpsPilot | No password reset; the temporary password returned in the API response is handed over by hand | Source | A locked-out owner cannot get back in |

### P1: blocks an essential workflow

- **TenderBridge**
  - No discovery in the app.
  - No reminders (only an `.ics` download).
  - No OCR.
  - Price approval has no second person (`workspace.py:207-221`); any role moves any task.
  - No undo or void: tender DELETE returns 405, no price-line edit, no payment reversal.
  - No deputy approver when the owner is away.
- **OpsPilot**
  - The app has no invoicing, GST, payments, credit limits or purchasing.
  - Customers and products cannot be edited (405).
  - One-click dispatch with no confirmation or partial dispatch.
  - Photo POs always fail; no email intake.
  - The prototype's "1m" bug reads 50 pieces as 1 (the public demo has it).
  - Late and low-stock checks only run when someone opens Today.
  - Owner/manager can approve their own over-limit order.
- **MarketLens**
  - Zerodha tradebook rejected; no ISIN mapping.
  - Full-stack holds only 15 stocks.
  - Full-stack P/E, screener and theses run on SAMPLE fundamentals next to real prices.
  - Totals can mix real and SAMPLE prices (`market/service.py:65-67`).
  - Bad date in CSV gives HTTP 500 (`core/csvio.py:20-22`).
  - 5 tests fail on fresh clone (`.gitignore` `*.csv`).
  - Alerts need an open tab.
  - SEBI exposure from Market watch predictions and the Live sim "GO" coach if offered publicly.

### P2: significant usability and productivity

- **TenderBridge**
  - 500 errors instead of messages on huge numbers and NUL bytes.
  - No limits on GST, freight or EMD (500% GST accepted).
  - Past due dates and duplicate tenders accepted.
  - Consultant `/money` page hangs on "Loading…".
  - Consultant can read all staff emails.
  - No per-employee workload or stage counts.
  - No BG register.
  - Mobile nav hides Contracts and Money off-screen.
  - 9 tabs per tender.
  - "Bid score 86/100" on a near-empty tender.
  - Office-wide lockout after 100 failures from one IP.
- **OpsPilot**
  - No-search product picker (about 33 steps for a 10-line PO).
  - Duplicate customer names and past due dates accepted silently.
  - Approval limit checked before GST.
  - Help pop-up covers content on mobile.
  - Confidence percentages shown to operators.
  - No exports in the app.
  - The AI prompt sends the whole customer and price list with each document, with no per-company opt-in.
- **MarketLens**
  - ₹7,00,000 made-up starting cash.
  - Ask says "no news feed".
  - Help pop-up and heavy mobile header.
  - 9 of 10 screener inputs unlabelled.
  - Open `/api` proxy for Yahoo and NSE with no origin check or rate limit.
  - Anthropic key in localStorage.
  - Auto trader replay of past sessions looks like a track record, and per-algo stats on 5-7 trades carry no small-sample warning.
- **All three**
  - Uploads trust the browser's declared file type (an EXE labelled PDF was stored).
  - Signup reveals whether an email exists.

### P3: nice to have

- Tender search beyond the 300-item list.
- Live calendar feed.
- Full company export.
- ISO dates in the OpsPilot prototype.
- README drift: MarketLens "64 tests" is really 124; "Yahoo keeps 5 days of 5-minute bars" is really 60 days.
- "Open XYZQQ as typed" for symbols that do not exist.
- SAMPLE drawdown axis reads "0%".

## Manager experience (TenderBridge and OpsPilot)

What managers need, and what would be clutter:

| Need | Verdict | Why |
|---|---|---|
| Approval queue with "waiting since" | **Build** (both have a basic one) | The core manager job; today nobody is reminded |
| Delegation / deputy approver with an end date | **Build** | "Manager unavailable" currently blocks approvals entirely |
| Pending and overdue work per person | **Build** | Owners should not open each screen; both apps show only "my" items |
| Reminders and escalation (WhatsApp or email digest; escalate to the owner after N hours) | **Build, first** | Without it, everything depends on someone opening the app |
| Activity history | Already strong (append-only audit) | Keep; add a readable per-record timeline |
| Concurrent edits | **Fix** in TenderBridge (versions or row locks on every write); OpsPilot already returns 409 | Silent data loss destroys trust |
| Undo / void with reason | **Build** (void, not delete) | Mistakes happen daily; void keeps the audit honest |
| Disagreeing with AI results | Already good in both (correct with reason, original kept) | Keep |
| Unauthorised actions | Mostly good; fix the OpsPilot bypasses, TenderBridge task RBAC and the consultant email leak | Controls must hold or they mean nothing |
| Employee leaves | Good (deactivation signs out, tasks handed back in TenderBridge) | Add "reassign their work" in OpsPilot |
| Exportable monthly report (PDF/Excel) | **Build, small** | Owners and CAs live in Excel |
| Employee "performance" scores and leaderboards | **Do not build** | Small firms want workload visibility, not surveillance; it adds friction |
| Custom roles and permission matrices | **Do not build** | Fixed roles (owner, manager, staff, consultant) are enough at this size |
| Multi-branch, multi-warehouse | **Later** | Only when a paying customer needs it |

## Smarter features worth building, and ones to skip

Each is checked for real value. Effort: S, M, L.

| Feature | Problem and who | How often | How it helps | Data needed | How it works | What could go wrong | How to measure |
|---|---|---|---|---|---|---|---|
| **TenderBridge: daily tender discovery from alert emails** | Bid manager spends hours on portals | Daily | A ranked shortlist with reasons | GeM/CPPP alert emails or exports the company already receives; company profile | Forward alerts to a company inbox; parse; reuse the prototype matcher (`core.js:1680`) server-side; flag closed ones | Format changes; portal terms; missed tenders. Keep a "search the portal yourself" link | Share of bids that started from the shortlist; minutes saved per day (ask users) |
| **TenderBridge: deadline and money digest** | Owner and finance miss deadlines, refunds and BG expiries | Daily | Nothing slips silently | Existing due dates, EMD/BG and invoice data | Scheduled job; one WhatsApp/email message per person; escalate overdue items | Alert fatigue; keep it to one message a day | Missed-deadline count; EMD refund days outstanding |
| **TenderBridge: OCR with confirm step** | Scanned tenders and corrigenda | Weekly | Removes retyping | Uploaded PDFs | OCR, then the existing extraction, with everything low-confidence | Bad OCR on stamps and tables; keep human confirm | Share of clauses confirmed without edits |
| **OpsPilot: email-forward inbox for POs** | Order entry retyping | Many times a day | Orders appear as drafts | Customer emails and PDFs | Per-company address; existing rules and AI reader | Spoofed senders; check the sender against customers and flag new senders | Minutes from PO received to order confirmed; correction rate |
| **OpsPilot: "suggest the line" from customer history** | Unknown item names ("M16 bolt 200") | Daily | Fewer manual picks | Past confirmed mappings per customer | Remember what the reviewer chose for that phrase from that customer | Wrong learned mapping; show it as a suggestion and require a click | Share of lines auto-matched and not changed |
| **OpsPilot: overdue-payment nudges and credit hold** | Goods shipped to late payers | Weekly | Cash in sooner | Invoices, payments (after the finance port) | Daily ageing; hold at confirm; reminder drafts | Upsetting good customers; manager override with reason | Days sales outstanding; overdue amount |
| **MarketLens: corporate-action-aware ledger** | Wrong P&L after splits and bonuses | Every few months per holding | Trustworthy numbers | Corporate-action list (licensed, or NSE files for personal use) | Adjust quantity and cost on the ex-date; record dividends | Missing actions; show "unverified" | Holdings match the broker statement |
| **MarketLens: morning brief by email** | Investor wants a 2-minute summary | Daily | Habit and retention | Holdings, prices, results calendar | Scheduled job after close | Data delays; label times | Open rate; days active per week |
| **Skip:** AI chat as the main interface; price predictions ("higher tomorrow?"); more day-trade bots; employee scoring; vision reading of photos before text and email intake works | Sounds impressive but low value now, or risky (SEBI, trust) | | | | | | |

On the Auto trader specifically (done today, deployed in `9b95136`):
- The three original algos lost about 18% over 60 real sessions after charges.
- They were replaced as the default by a "trend-day rider". It trades only when the whole market moves one way and rides the strongest breakouts to 15:10. Backtest: NIFTY 50 +3.5% over 60 sessions with a 1.1% worst drawdown; NIFTY Next 50 −1.0%.
- The most common GitHub strategies were also checked on the same data and all lost money after charges: Supertrend flips, EMA 9/21 crosses, RSI(2) and Bollinger fades.
- This is practice software. Its numbers are a hypothesis on few trades, not evidence of profit. It should stay in a labelled Practice area, and tuning it should pause (see G).

## Benchmarks: what users already expect

Researched with web search in December 2026. Where a figure came from a third-party listing it is marked unverified. No competitor capability below was assumed beyond the cited pages.

### Tender software (India)
- **Tender247** describes itself as covering:
  - discovery across GeM, CPPP, PSU and state portals, claiming 50,000+ tenders daily
  - email and WhatsApp alerts, approval routing and escalation reminders
  - Excel exports
  - Pricing is on request; one directory lists $149 a month, unverified. ([source](https://www.positioniseverything.net/tools/tender247/), [source](https://freedom251.com/apps/tender247/))
- **TenderTiger** has plans listed by a pricing site, for example "Tender Leads" at 9,600 a month (unverified). ([source](https://pricingsaas.com/companies/tendertiger))
- **What users will expect:** discovery and alerts are table stakes; TenderBridge has neither in the app.
- **Where TenderBridge can be simpler and different:** it covers what happens after discovery. Clause-level evidence, eligibility from the company's own documents, owned tasks, corrigendum handling, and post-award money (EMD, PBG, invoices, MSME interest) are not the focus of discovery-led products as described. This should be checked in interviews.

### Order, inventory and billing software (India SME)
- **Zoho Inventory:** free tier of 50 orders a month and Standard at ₹999 a month billed yearly, as reported by a third-party page quoting zoho.com. GST invoicing and marketplace integrations.
- **Vyapar:** GST billing plus inventory, about ₹4,399 a year per a review site.
- **TallyPrime:** deeper accounting, from ₹750 a month plus GST for Silver, covering GST, e-invoicing, e-way bills and inventory.
- Manufacturers needing work orders tend to move to ERPNext or Odoo.
- Sources: [vyaparapp.in](https://vyaparapp.in/blog/top-5-inventory-management-software-for-small-businesses/), [G2](https://g2.com/compare/tallyprime-vs-zoho-inventory), [Capterra](https://www.capterra.com/compare/127762-180579/Tally-ERP-9-vs-Vyapar). Several are vendor-written.
- **What users will expect:** GST invoices and Tally compatibility. OpsPilot should not try to replace Tally's books.
- **Where OpsPilot can win:** the messy front end, where WhatsApp and email POs turn into checked orders, with exceptions and stock promises. Billing tools handle that poorly or not at all; this was not verified for every tool, so check in interviews.

### Investment research and portfolio (India)
- Screener.in Premium ₹4,999 a year, Tickertape Pro ₹2,999 a year, Trendlyne GuruQ ₹2,990 a year, StockEdge Premium about ₹1,625 a year with a coupon (third-party comparison, October 2026). ([source](https://tapetide.com/compare/screener-vs-tickertape-vs-trendlyne), [source](https://trendlyne.com/subscription/tickertape-vs-trendlyne/))
- Tickertape is described as strong on portfolio tracking across demat accounts, Trendlyne on lot-level P&L and tax reporting, StockEdge on broker connections. Screener's portfolio support is limited to a watchlist, per the same third-party pages.
- **What users will expect:** licensed data, broker import and correct corporate actions. MarketLens cannot match the data breadth.
- **Its honest differentiators:**
  - Thesis tracking ("why do I own this, and does the data still agree").
  - Plain-English explanations.
  - Strict separation of SAMPLE and live data.
  - A practice lab with realistic Indian costs.

### Open-source trading projects
- The most-starred backtesting frameworks: backtrader about 22.6k stars ([star-history](https://www.star-history.com/mementum/backtrader)), backtesting.py about 8.8k ([star-history](https://www.star-history.com/kernc/backtesting.py/)), vectorbt about 6–8k.
- These are Python testing tools, not strategies; their walk-forward and metrics ideas are worth copying into the strategy lab.
- OpenAlgo, an Indian multi-broker order platform under AGPL ([repo](https://github.com/marketcalls/openalgo)), places real orders and should not be used here.

## Production readiness and deployment

### Status per application

| App | Status | Evidence |
|---|---|---|
| **TenderBridge** | **Suitable for controlled testing** (demo data or a past tender with a friendly business), not yet a business pilot | Strong isolation and tests (67), but lost updates (P0), no password reset, logout does not revoke, no deployment or backups. Pilot after the Phase 1 fixes and a hosted environment |
| **OpsPilot** | **Suitable for controlled testing** | Real controls bypassable (P0 1–2), app lacks billing and purchasing, no deployment. A pilot covering only PO intake through dispatch is possible after Phase 1 |
| **MarketLens** | **Not ready** as a product for others; fine as a personal tool | Wrong portfolio numbers possible (P0), full-stack limited to 15 stocks and SAMPLE fundamentals, unlicensed data, SEBI-sensitive features |

### What must be true before any real customer data goes in (all three)

1. **Security.** Fix every P0 above. Logout must revoke tokens; bump the version on logout or keep a denylist.
2. **Login and uploads.** Throttle by the real client IP: trust only the proxy's own header, and keep throttle state in Postgres or Redis. Check uploads by magic bytes.
3. **Hosted environments.** Staging and production, with secrets in the host's secret store, never defaults. Production must refuse to start if `ENV` is unset.
4. **Database.** Managed Postgres with point-in-time recovery and a documented, tested restore. Migrations run by CI/CD.
5. **Files.** Object storage (S3-compatible) for documents, with private buckets and signed URLs.
6. **Worker.** Run as its own process (not inline in the API), with dead-job visibility.
7. **Observability.** Error tracking, structured logs with request IDs (TenderBridge already has request IDs) and uptime checks.
8. **CI.** `npm test`, pytest for each app (fix the MarketLens fixtures), `tsc`, `next build` and the smoke suite on every push.
9. **Accounts.** Password reset by email, email invites, account and company deletion, and a full data export.
10. **Legal and data handling.**
    - Privacy notice and terms.
    - Written AI data handling: what is sent to which provider, a per-company opt-in, and redaction of customer and price lists where possible.
    - A data-processing note for business customers.

### Recommended deployment architecture (same for all three, sized for a small team)

- **Web:** Next.js on Vercel. It is already used, and same-site cookies keep working through the existing `/api` proxy.
- **API:** the FastAPI container on a managed container host with an India region, so latency and data stay in India. Check the provider's current regions before choosing.
- **Worker:** the same image run as a separate process. A scheduler (cron in the host, or a simple scheduled job) drives reminders and digests.
- **Database:** managed Postgres 16+ with point-in-time recovery and daily snapshots. Keep the existing RLS roles: an owner role for migrations and a no-bypass app role for the API.
- **Storage:** an S3-compatible bucket for documents.
- **Email and WhatsApp:** a transactional email provider; the WhatsApp Business Platform through Meta or an approved provider, for digests.
- **Monitoring:** an error tracker (for example Sentry), host metrics, an uptime monitor on `/api/health`.
- **CI/CD:** GitHub Actions running tests, then migrate staging, then deploy staging, smoke test, promote to production.
- **MarketLens only:** if ever offered publicly, a licensed market-data feed replaces Yahoo and NSE scraping, and the public `/api` proxy gets an origin check and rate limit now.

## G. Product prioritisation (opinionated)

- **Focus first: TenderBridge.**
  - Its full-stack app is the most complete, and the remaining P0s are bounded engineering work: versions or locks, logout, password reset, deployment.
  - The pain is sharp and costly: a missed tender, or money stuck in deposits and guarantees.
  - The post-award money tracking is a differentiator that is already built.
  - Add discovery from alert emails and a daily digest, and it becomes something an owner opens every morning.
- **Strongest commercial potential: TenderBridge.** B2B, high value per bid, an existing paid market (Tender247, TenderTiger), and a less-served post-discovery workflow. Validate willingness to pay before building discovery integrations.
- **Fastest to validate: OpsPilot's PO intake.** One distributor forwarding a week of real POs (pasted or forwarded) will show within days whether the reading and exception checks save time. No billing port is needed for that test. Do this test in parallel; it costs little.
- **Largest gap between prototype and real utility: MarketLens.** The live demo looks complete, but the real app holds 15 stocks with made-up fundamentals, and both versions can show wrong P&L. OpsPilot's finance features are a close second (prototype only).
- **Stop building:**
  - New prototype-only features in all three; freeze the prototypes as demos and fix only their visible bugs (OpsPilot "1m", operator override).
  - MarketLens day-trade work: no new algos, Auto trader tuning or Live sim polish.
  - Market watch predictions.
  - Ask/forecast/ABC refinements in OpsPilot.
  - Bid-score weighting, MSME calculator polish and the answer library in TenderBridge.
- **Build next:**
  - The shared hardening pass (one set of fixes applied to all three apps).
  - TenderBridge concurrency and undo, then reminders, then discovery.
  - OpsPilot P0s, then a type-ahead picker and email intake, for the validation test.
  - The MarketLens portfolio ledger fixes, for personal use.
