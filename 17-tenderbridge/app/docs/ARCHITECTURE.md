# TenderBridge architecture

## The pieces

```
browser ──> Next.js web (port 3012) ──/api rewrite──> FastAPI (port 8012) ──> Postgres (54331 in dev)
                                                         │                       ▲
                                                         └── jobs table ──> worker ┘ (reads tenders, optional AI call)
```

- **Web** (`web/`): Next.js 16, TypeScript, client components. It only ever calls its own origin; `/api/*` is rewritten to FastAPI, so the session cookie is first-party and there is no CORS. Every state-changing call sends `X-TenderBridge: 1`, which a cross-site form cannot set (CSRF protection on top of the SameSite=Lax cookie).
- **API** (`api/tenderbridge/main.py`): FastAPI. One request is one database transaction, committed before the response is sent, so a 200 means the data is saved. Errors always have the shape `{"error": {"code", "message", "details", "request_id"}}`.
- **Services** (`api/tenderbridge/modules/`): plain functions that take a `Ctx` (database session, company, user, role). Permission checks happen here (`ctx.require("pricing.approve")`), so the HTTP layer, the worker, the sample loader and the tests all go through the same rules.
- **Worker** (`api/tenderbridge/worker.py`): takes jobs from a Postgres table with `FOR UPDATE SKIP LOCKED`. In development the API can also drain jobs right after an upload (`WORKER_INLINE`).

## Tenancy and access

- Every tenant table has `company_id` and a row-level security policy `company_id = current_setting('app.company_id')`. The API connects as `tenderbridge_app`, which does not own the tables and cannot bypass the policies. `bind_tenant()` sets `app.company_id`, `app.user_id` and `app.role` at the start of each transaction.
- External consultants get extra RESTRICTIVE policies: tender-scoped tables (tenders, versions, requirements, amendments, tasks, evidence) only for tenders in `tender_access` with `revoked_at IS NULL`; turnover, experience, the vault, prices, approvals, submissions, contracts, invoices, payments and the audit log are hidden. They may still write audit rows (the audit insert uses no RETURNING so it never needs to read the row back).
- The only cross-tenant doors are four small SECURITY DEFINER functions: `auth_lookup`, `email_taken`, `create_company` and `claim_job`.
- Sessions are JWTs in an httpOnly cookie carrying a token version. Changing someone's role, removing them, or changing a password bumps the version, which signs them out everywhere on their next request.

## Data that must not change

- `tender_versions`: a trigger refuses any change to the text, checksum, stored file, version number or file name, and refuses deletes. Only the reading status and result can be updated.
- `audit_log`, `approvals`, `submissions`, `payments`, `vault_versions`, `task_evidence`: a trigger refuses UPDATE and DELETE, and those grants are revoked from the app role as well.
- A corrigendum never edits requirements in place: the old row is marked inactive with `superseded_by`, and a new row is added.

## Reading a tender

1. Upload or paste. The text is fixed at upload (PDF text via pypdf with `--- Page N ---` markers; scans fail with a "no OCR" note), the SHA-256 is stored, and a job is queued.
2. The worker runs `rules.extract()`: the text is split into numbered clauses with page and section, and each rule produces a requirement with value, display text, quoted clause, page, section and confidence. Unclear wording ("similar", "each year" vs "average", "or equivalent") is marked for a person.
3. If AI is configured, the model call happens with no database transaction open. The prompt says the document is untrusted data. `merge()` raises confidence where rules and AI agree, lowers it where they disagree, and keeps AI-only items as low-confidence drafts that must quote a clause.
4. Instruction-like text in the document (the injection check shared with OpsPilot) is flagged on the tender and in the audit log. Nothing in a document can change a decision.
5. Reading is idempotent: a version already read is left alone, so a retried job changes nothing. After three failed attempts the version is marked failed and a person types the key clauses.

## The bid flow

Reviewing (check requirements, eligibility) → decide bid / no bid (hard rule failures block a bid unless the owner overrides with a reason) → Bidding (tasks from requirements, evidence from the vault, a second person approves each task, pricing worksheet and approval) → readiness review and typed sign-off → Ready → a person submits on the portal and records the reference (or a failed attempt) → Submitted → result → Won becomes a contract.

A corrigendum during Bidding or Ready reopens affected tasks, moves deadline-dependent due dates, clears a price approval when commercial terms changed, clears the sign-off and moves Ready back to Bidding.

## After the award

Contract (differences from the approved quote or tender quantity flagged until the owner notes what was agreed), milestones, shipments with transport documents, receipt, acceptance (verbal acceptance stays unverified with a follow-up until a certificate number is entered), change requests (owner approval moves value and end date), invoices with channel and proof, payments with UTR, TDS and other deductions, close as short, and aging buckets.

## Money and dates

- Amounts are stored as `numeric`; the API returns them as numbers in rupees. Indian grouping (₹1,50,000) is used in text.
- "Today" is a business date from `modules/common.today()`, which tests and the sample loader can move. Tender deadlines keep the time as written (`YYYY-MM-DDTHH:MM`, local time).

## Tests

`api/tests/` runs against a real Postgres database (`tenderbridge_test`) as the app role, so row-level security and triggers are part of every test. Each test starts from empty tables. Files: `test_tenders.py` (intake, citations, AI merge, idempotent jobs, corrigendum, eligibility), `test_workspace.py` (review gate, evidence, pricing, approvals, readiness, submission), `test_contracts.py` (differences, acceptance, change requests, payments, aging), `test_tenancy_and_access.py` (two companies, consultant scope, revocation, append-only), `test_api.py` (HTTP, CSRF header, roles, uploads, CSV, the whole sample company), `test_prebid.py` (pre-bid queries, the reply settling an unclear clause, the CSV table, business-dated records, the per-request vault cache).

## Per-request cache and business-dated records

- `Ctx.cache` holds read-only lookups for one request. The vault (`profile.documents`) is read in two queries and remembered there; any vault write in the same request clears it. Document status is recomputed on every call because it depends on the business date.
- `common.now()` is the real time of day on the business date. Model `created_at` defaults, audit rows and history stamps use it, so the sample loader (which moves the date back step by step) produces true cycle times. Session tokens and login throttling still use the real clock.
