# TenderBridge (real app)

TenderBridge helps a small Indian manufacturer find, read, decide, prepare and track government and corporate tenders, then run the contract and collect the money after a win. This folder is the server version of the browser prototype one level up: a FastAPI API on Postgres (one company per row-level security policy), a background worker that reads tender documents, and a Next.js web app.

It does not guarantee a win, it is not legal advice, and it never submits or signs anything. You upload the bid on the buyer's portal and record the result here.

All sample data is made up and marked "sample".

## Run it (Windows, macOS or Linux)

You need Python 3.12+ with [uv](https://docs.astral.sh/uv/), and Node 20+.

```
cd 17-tenderbridge/app
cd tools/devdb && npm install && cd ../..        # embedded Postgres, no install needed
uv sync --project api
uv run --project api python scripts/devdb.py init  # starts Postgres on 127.0.0.1:54331, creates roles, migrates both databases
cd api && uv run python -m tenderbridge.sample && cd ..   # optional: a fictional company with five users
```

Then, in three terminals:

```
cd api && uv run uvicorn tenderbridge.main:app --port 8012      # API
cd api && uv run python -m tenderbridge.worker                   # reads uploaded tenders (optional: the API also reads inline in development)
cd web && npm install && npm run dev                              # web app on http://localhost:3012
```

Sample logins (password `sample-password-1`): `anita@sample.example` (owner), `vikram@` (bid manager), `farah@` (finance), `suresh@` (operations), `kulkarni@` (external consultant, sees one shared tender only), all `@sample.example`. The sample includes a lost bid whose ₹40,000 EMD is still with the buyer, invoices that name their shipments, and on the pump tender one pre-bid query sent and one still a draft six days before the meeting.

Stop the database with `uv run --project api python scripts/devdb.py stop`. `devdb.py wipe` empties the dev data. Docker users can use `docker-compose.yml` instead of the embedded Postgres.

### Tests

```
uv run --project api pytest api/tests      # needs the dev database running; uses tenderbridge_test
cd web && npx tsc --noEmit && npm run build
```

Last run (Dec 25 2026): 67 pytest tests passed; `tsc` clean; `next build` succeeded (13 routes). The pre-bid queries flow (add a suggested query, mark it sent, record the reply, download the table) was walked in a headless browser against the running web, API and Postgres with the sample company, at desktop width and 390px (no sideways scroll, no console errors).

### Settings

Environment variables start with `TENDERBRIDGE_` (see `.env.example`). The important ones: `DATABASE_URL` (app role, cannot bypass row-level security), `MIGRATION_DATABASE_URL` (owner role), `JWT_SECRET` (must be long and random outside development, or the API refuses to start), `STORAGE_DIR`, `AI_PROVIDER` (`none`, `anthropic` or `ollama`), `ANTHROPIC_API_KEY`, `WORKER_INLINE`.

## Status

| Feature | Status | Notes |
|---|---|---|
| Sign up, sign in, session cookie, sign-out everywhere on role change or removal | BUILT+TESTED | httpOnly cookie, JWT with a token version, argon2 passwords, login throttling |
| One company cannot see another's data | BUILT+TESTED | Postgres row-level security on every table, tested with two companies (read and write) |
| Roles: owner, bid manager, finance, operations, external consultant | BUILT+TESTED | Checked in the service layer and, for the consultant, again in the database |
| External consultant sees only shared tenders, never prices, documents, contracts, money or the audit log | BUILT+TESTED | Restrictive row-level security policies; their actions are still audited |
| Removing someone takes effect at once; their open tasks go back to the tender owner; their audit history stays | BUILT+TESTED | |
| Company profile, turnover, past orders | BUILT+TESTED | |
| Document vault with versions and expiry; expired evidence refused, never silently used | BUILT+TESTED | Renewal is a new version; old versions are kept |
| Tender intake: pasted text, .txt, text-based PDF; original kept unchanged with SHA-256 | BUILT+TESTED | A database trigger refuses any change to the original text or checksum |
| Scanned PDFs and photos | BUILT+TESTED (refusal) | No OCR: the version is marked failed with a plain note to paste the text |
| Clause reading with page, section, quoted clause and confidence | BUILT+TESTED | Rules first; AI optional |
| AI reading (Claude via the official `anthropic` SDK, or a local Ollama model) | BUILT | Off by default. Model `claude-opus-5-5`, server-side fallbacks on, refusals handled. Agreement raises confidence, AI-only items stay low-confidence drafts. Tested with a fake reader, not against the live API |
| Instruction-like text inside a tender flagged and ignored | BUILT+TESTED | Same injection check as OpsPilot; the AI is told the document is data |
| Human review: confirm, correct (original kept), remove with a reason, resolve unclear clauses | BUILT+TESTED | |
| Eligibility: hard disqualifiers, missing or expired evidence, unclear clauses sent to a person | BUILT+TESTED | Not legal advice |
| Bid / no-bid with a reason; owner-only override of a hard rule, with a reason | BUILT+TESTED | |
| Corrigendum comparison: old vs new value per clause, tasks reopened, price approval and sign-off cleared | BUILT+TESTED | |
| Bid workspace tasks (Not started, In progress, Needs evidence, Review required, Approved, Submitted, Complete) with a second-person review gate | BUILT+TESTED | |
| Pricing worksheet: costs, freight, GST, margin, EMD cost (bank guarantee or online), what-if scenarios | BUILT+TESTED | |
| Price approvals with an owner threshold; verbal supplier quotes block approval; phone approvals recorded as informal | BUILT+TESTED | |
| Readiness review, typed sign-off, submission log (failed attempts recorded as failed) | BUILT+TESTED | The app never submits |
| Checklist export as CSV (formula-safe) and print | BUILT+TESTED (CSV) | Print uses the browser. CSVs start with a byte-order mark so Excel on Windows shows ₹ correctly |
| Pre-bid queries ("Pre-bid queries" tab) | BUILT+TESTED | Migration 0004. Every unclear clause (undefined "similar", average vs each year, "or equivalent") is drafted as a question with its clause and page. Draft, sent (how), answered (the buyer's reply) or dropped; only drafts can be edited. A reply on an unclear clause becomes its agreed reading, so eligibility stops asking. Download as the usual query table (S.No, clause, page, clause as written, clarification sought, reply). Today warns from 7 days before the pre-bid meeting if clauses are unasked or drafts unsent; the timeline counts open queries. Consultants can draft on shared tenders |
| Contract from a won tender, differences from the approved quote or quantity flagged | BUILT+TESTED | |
| Milestones, shipments (transport document required), receipt, acceptance (verbal = unverified with a follow-up) | BUILT+TESTED | |
| Change requests (phone or meeting needs participants; only the owner approves; only approved changes move value or dates) | BUILT+TESTED | |
| Invoices with channel and proof, payments (part, UPI, TDS, UTR required), over-payment refused, close as short, receivables aging | BUILT+TESTED | |
| Today list, insights (funnel, win rate, loss and no-bid reasons, cycle time) | BUILT+TESTED | Records are stamped on the business date, so the backdated sample shows real cycle times (days to decide, days to submit) and a dated audit trail. The vault is read in two queries per request instead of two per document: on the sample, Today went from about 1,600 queries and 2.2 s to about 170 queries and under 0.8 s |
| Bid score out of 100 on each live tender and in "Bid or no bid?" | BUILT+TESTED | Eligibility 30, fit with your products and sectors 20, time 15, margin 15 (neutral until priced or without price access), buyer's payment record 10, money tied up and penalties 10, each with its reason. A hard rule not met always reads "No bid, unless a partner covers the hard rule". None for consultants |
| Deposits with buyers: EMD refund due after a loss, guarantee release after the warranty, "Mark returned" | BUILT+TESTED | Migration 0003. Overdue refunds (over 30 days) and guarantee releases go to Today; releases are on the timeline |
| MSME interest estimate per late invoice | BUILT+TESTED | Compound, monthly rests, three times the RBI bank rate (company setting, default 5.5%, owner only). Floor of what is owed, counted from the 45-day limit. Points to the MSME ODR portal |
| Invoices name the shipments they bill | BUILT+TESTED | The 45-day clock uses them; older invoices without any keep the old guess and say "shipment guessed" |
| Record the order quantity later | BUILT+TESTED | A mismatch with the tender quantity becomes a difference for the owner to review again |
| Calendar export (`GET /api/calendar.ics`) | BUILT+TESTED | Next 90 days with reminders (2 days before a bid deadline, 1 day before the rest). A one-off file, not a live feed |
| Append-only audit log, approvals, submissions, payments, vault versions, evidence | BUILT+TESTED | Triggers plus revoked UPDATE/DELETE grants |
| Background job queue with retries, idempotent reading, give-up marks the version failed | BUILT+TESTED | `FOR UPDATE SKIP LOCKED` |
| File storage | BUILT | Local folder behind `storage.py`; swap for S3 in production |
| Email / WhatsApp intake, portal integration, e-signing, GST e-invoicing, bank feeds | PLANNED | Out of scope for now. You forward or upload files yourself |

## Honest limits

- No OCR. A scanned tender must be pasted or typed.
- The clause rules are tuned for common Indian tender wording. Unusual layouts will be read with low confidence or missed; that is why every reading shows its clause and asks a person to confirm.
- The AI path is built and unit-tested with a fake reader only; it has not been run against the live Claude API here.
- Eligibility is a check against the data you entered, not legal advice. "Similar work", "or equivalent" and similar phrases always go to a person.
- A renewal uploaded without a file records only the new dates; attach the file for real use.
- Login throttling lives in the API process memory, so it resets on restart and is per process.
- No email notifications or reminders yet; the Today page is where work shows up.
- Single region, single database. Backups and monitoring are not set up.

## Folders

- `api/tenderbridge/` the API: `main.py` (HTTP), `modules/` (profile and vault, tenders, workspace, contracts, auth, insights), `extraction/` (rules, AI, merge), `worker.py`, `sample.py`
- `api/migrations/` the schema, row-level security policies and append-only triggers
- `api/tests/` pytest, against a real Postgres as the app role
- `web/` the Next.js app (`app/` pages, `lib/` shared pieces)
- `scripts/devdb.py` embedded Postgres for development
- `docs/ARCHITECTURE.md` how it fits together
