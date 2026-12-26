# Product roadmap: TenderBridge, OpsPilot, MarketLens

This roadmap comes from [PRODUCT_AND_PRODUCTION_AUDIT.md](PRODUCT_AND_PRODUCTION_AUDIT.md), dated 26 December 2026; evidence for every item is there.

Effort: **S** = up to 2 days, **M** = about 1 to 2 weeks, **L** = 3+ weeks, for one developer.

## Guiding decisions

1. **One codebase per product.** The full-stack app (`<folder>/app`) is the product. Each prototype is frozen as a public demo: fix only its visible bugs and add nothing new. Prototype logic that is worth keeping gets ported into the app (OpsPilot finance and purchasing, the TenderBridge matcher and BOQ).
2. **Order of focus:**
   - TenderBridge first.
   - OpsPilot PO intake as a cheap parallel validation.
   - MarketLens stays a personal tool. No public launch, no new trading features.
3. **Fix shared problems once.** The three apps share the same auth, throttle, upload and deploy code patterns. Fix them in all three in the same pass.

## Phase 0: Validate with real users (start now, alongside Phase 1)

| Item | Why it matters | Effort | Depends on |
|---|---|---|---|
| Interview 5 small manufacturers about tenders: how they find tenders, what they missed last year, how they track EMD and guarantees, what they pay for today | Every persona in the audit is an assumption. This decides what discovery and reminders must do, and whether anyone will pay | S | — |
| OpsPilot reading test: one distributor shares a week of real POs (anonymised if needed); measure reading accuracy and minutes saved | The quickest real-world test of any of the three apps; no new build needed | S | OpsPilot P0 fixes for anything beyond reading |
| Try TenderBridge on 3 real past tenders (text and scanned) from a friendly firm | The clause extraction has never seen a real tender | S | — |

## Phase 1: Essential fixes (security and data integrity)

| Item | App | Why it matters | Effort | Depends on |
|---|---|---|---|---|
| Logout revokes the session (bump the token version, or keep a denylist) | All three | A stolen cookie works for 12 h | S | — |
| Throttle by the real client IP (trust only the proxy's header); store throttle state in Postgres; per-account plus per-IP limits without whole-office lockout | All three | Unlimited password guessing today | S | — |
| Check uploads by magic bytes; return 4xx, not 500, on bad bytes or values | All three | An EXE labelled as a PDF is stored; huge numbers and NUL bytes crash requests | S | — |
| Optimistic locking (a version column) or `SELECT … FOR UPDATE` on every read-modify-write, especially the JSON columns | TenderBridge | Silent lost edits on prices and pre-bid queries | M | — |
| Price exception re-raised when the price changes after approval (put the price in the key, or compare with the accepted price) | OpsPilot (app and prototype) | The main margin control can be bypassed | S | — |
| Reject negative receipts and returns; damage goes through the permissioned adjustment, with a reason | OpsPilot (both) | Stock removed without permission | S | — |
| Second person required for over-limit orders and price approvals (maker-checker), with an owner override that records a reason | OpsPilot, TenderBridge | Self-approval defeats the approval | S | — |
| Task permissions: staff move only their own tasks; consultants cannot list staff emails; a clean "no access" page in place of the endless spinner | TenderBridge | RBAC holes and a hung page | S | — |
| MarketLens ledger correctness: duplicate-import detection (hash per row), reject future dates in import, parse `side` exactly, a 4xx on bad dates, remove the ₹7,00,000 made-up cash (model deposits) | MarketLens (both) | Wrong P&L is worse than no P&L | M | — |
| Fix the prototype "1m read as qty 1" bug and the operator self-clearing exceptions | OpsPilot prototype (public demo) | The public demo reads 50 pieces as 1 | S | — |
| CI on GitHub Actions: `npm test`, each app's pytest, `tsc`, `next build`, smoke tests; fix the MarketLens `*.csv` gitignore that drops test fixtures | Repo | 5 tests fail on any clone and nobody sees it | S | — |
| Add a public `/api` origin check and rate limit | MarketLens site | Open proxy to Yahoo and NSE | S | — |

## Phase 2: Complete the core user workflows

| Item | App | Why it matters | Effort | Depends on |
|---|---|---|---|---|
| Undo by voiding with a reason: void tender (archive duplicates), edit or remove price lines, reverse a payment as a new entry | TenderBridge | Mistakes cannot be fixed today | M | Phase 1 locking |
| Bank guarantee register: number, bank, amount, expiry, given/returned, with expiry alerts | TenderBridge | "Money stuck in guarantees" is an owner's key question | S | — |
| Owner page: counts by stage, waiting for approval, overdue per person, receivables expected by month | TenderBridge | The owner should not open every tender | M | — |
| OCR for scanned PDFs, with the existing confirm step; BOQ table reading | TenderBridge | Many tenders and corrigenda are scans | L | Phase 0 real tenders |
| Port GST invoice, challan, e-way check, payments, ageing and credit hold from the prototype into the app (logic already unit-tested in `core.js`) | OpsPilot | Order-to-cash stops at "Delivered" | L | Phase 1 |
| Edit customers and products, with a field-level audit | OpsPilot | Wrong price or GSTIN is permanent today | S | — |
| Type-ahead product picker and paste-a-block line entry; remember line mappings per customer | OpsPilot | A 10-line PO takes about 33 clicks | M | — |
| Partial dispatch with confirmation, printable pick list and challan | OpsPilot | Real warehouses ship part orders | M | invoice port for the challan |
| Purchasing in the app: suppliers, purchase requests, POs, GRN against a PO (block over-receipt); buy list counts stock on order | OpsPilot | Duplicate buying, no incoming stock | L | — |
| Broker CSV adapters (Zerodha, Groww, Upstox) with ISIN mapping; corporate actions (split, bonus) and dividends; XIRR in the app; any NSE stock in the app | MarketLens | A real portfolio cannot be held correctly | L | Phase 1 ledger fixes |
| Remove SAMPLE fundamentals from live mode (show "not available" in place of a made-up P/E); never mix SAMPLE and live prices in one total | MarketLens app | Misleading numbers next to real prices | S | — |
| Investor mode by default; Practice lab (paper trading, strategy lab, day-trade tools, Auto trader) opt-in and labelled as education | MarketLens | Beginners land on a trading bot | M | — |

## Phase 3: Multi-user and the manager's experience

| Item | App | Why it matters | Effort | Depends on |
|---|---|---|---|---|
| Scheduler: background checks for late orders, deadlines, expiring documents and overdue money (not only when Today is opened) | TenderBridge, OpsPilot | Checks run only when someone looks | S | worker as a separate process (Phase 4) |
| Daily digest per person by email, later WhatsApp: due today, waiting for you, overdue, money stuck; escalate to the owner after N hours | TenderBridge, OpsPilot | The single biggest manager need | M | scheduler, email provider |
| Deputy approver with start and end dates | TenderBridge, OpsPilot | Approvals freeze when the owner is away | S | maker-checker (Phase 1) |
| Reassign a departed employee's open work (OpsPilot; TenderBridge already hands tasks back) | OpsPilot | Work owned by nobody after someone leaves | S | — |
| Readable per-record activity timeline from the existing audit log | Both | Answers "who changed this and when" | S | — |
| Monthly management report as PDF/Excel (bids, wins, money stuck; orders, backorders, overdue) | Both | Owners and CAs live in Excel | M | — |
| Password reset by email, email invites, company and account deletion, full data export | All three | Basic account operations | M | email provider |
| Explain jargon inline (L1, PBG, corrigendum, readiness); fewer tabs on the tender page (merge Pre-bid into Requirements, Versions into Overview) | TenderBridge | First-time users get lost | S | — |
| Mobile nav menu (TenderBridge hides sections off-screen); help pop-up must not cover content (OpsPilot, MarketLens prototypes) | All | Phones are how owners check | S | — |

**Do not build:** employee performance scores or leaderboards, custom permission matrices, multi-branch or multi-warehouse support (until a paying customer needs it).

## Phase 4: Production deployment and integrations

| Item | Why it matters | Effort | Depends on |
|---|---|---|---|
| Dockerfiles for API and worker; staging and production on a managed container host in an India region; Next.js on Vercel | No hosting exists for the real apps | M | CI (Phase 1) |
| Managed Postgres with point-in-time recovery; keep the existing RLS roles (migration owner and a no-bypass app role); a tested restore runbook | Customer data must survive mistakes and outages | M | — |
| S3-compatible storage for documents (private, signed URLs); worker as its own process with dead-job visibility | Local disk and an inline worker do not survive real use | M | — |
| Error tracking, structured logs, uptime check on `/api/health`, alerting | Know about failures before customers do | S | hosting |
| Secrets in the host's secret store; refuse to start without `ENV=production` settings | A forgotten setting must not run with dev secrets | S | — |
| Privacy notice, terms, AI data-handling note; per-company AI opt-in; send only needed fields to the AI (not the whole customer and price list) | Business customers will ask; their data goes to a third party | S | — |
| TenderBridge discovery from GeM/CPPP alert emails forwarded to a company inbox; server-side matcher ported from the prototype; "already closed" filter | The bid manager's daily job | L | Phase 0 interviews; check portal terms |
| OpsPilot email-forward inbox for POs (sender checked against the customer list; new senders flagged) | Removes retyping, the main promise | M | hosting, email provider |
| OpsPilot export of invoices to Tally (XML or Excel import format) | Tally stays the books; double entry kills adoption | M | invoice port |
| MarketLens: only if it ever goes public, a licensed market-data feed and legal advice on SEBI research-analyst rules; otherwise keep it personal | Yahoo, NSE scraping and News RSS are unlicensed; predictions are SEBI-sensitive | L | — |

## Phase 5: Advanced automation and AI (only after Phases 1–4 hold up)

| Item | App | Why it matters | Effort | Measure of success |
|---|---|---|---|---|
| AI reading against a real provider, with confidence and source per field, a human confirm step and redaction | TenderBridge, OpsPilot | Better reading of messy documents | M | Share of fields confirmed unchanged; correction rate |
| Learned line mappings per customer ("M16 bolt 200" maps to product AB-M16-200) | OpsPilot | Fewer manual picks | M | Auto-matched lines kept as suggested |
| Tender go/no-go hints from your own win/loss and L1 history (only once there are 20+ outcomes) | TenderBridge | Spend effort on winnable bids | M | Win rate of "go" bids vs others |
| Predictive alerts: stock-out before promised dates; customers drifting into overdue | OpsPilot | Act before it hurts | M | Stock-outs on confirmed orders; overdue days |
| Photo/vision reading of PO images | OpsPilot | Some customers send photos | M | Only after text and email intake works |
| Strategy lab: walk-forward testing and a standard scorecard (Sharpe, Sortino, max drawdown, expectancy); longer intraday history for offline research | MarketLens (personal) | Honest strategy evaluation | M | — |

**Skip:** chat as the main interface, price predictions for users, more day-trade bots, ML forecasting on short histories.

## Status by app, and the conditions for the next step

| App | Status today | Next step | Conditions |
|---|---|---|---|
| TenderBridge | Suitable for controlled testing | Limited business pilot (1–3 firms) | Phase 1 items for TenderBridge, plus hosting, backups, password reset and the deadline digest |
| OpsPilot | Suitable for controlled testing | Limited pilot of PO intake → dispatch only | Phase 1 OpsPilot items, type-ahead picker, edit masters, hosting and backups. Billing pilots wait for the invoice port |
| MarketLens | Not ready for others; usable as a personal tool | Reliable personal tool | Phase 1 ledger fixes, broker import and corporate actions. No public launch without licensed data and legal advice |

## Suggested order for the next 8 weeks (one developer)

1. **Week 1:**
   - Shared Phase 1 security fixes in all three apps.
   - CI.
   - OpsPilot P0s and the prototype "1m" fix.
   - Phase 0 interviews and the PO reading test start.
2. **Weeks 2–3:**
   - TenderBridge locking and undo/void.
   - Maker-checker and task permissions.
   - BG register.
3. **Weeks 4–5:**
   - Hosting, managed Postgres with point-in-time recovery, storage, monitoring, password reset.
   - TenderBridge staging environment live.
4. **Week 6:**
   - Scheduler and daily digest (TenderBridge first).
   - Owner page counts.
5. **Weeks 7–8:**
   - TenderBridge pilot with 1–3 firms.
   - Discovery from alert emails, if interviews confirm the need.
   - OpsPilot type-ahead and edit masters, if the reading test was positive.
