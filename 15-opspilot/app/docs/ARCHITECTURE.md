# OpsPilot architecture (phase 1)

## Shape

Browser → Next.js (web) → `/api/*` rewrite → FastAPI (api) → Postgres. A worker process takes jobs from a queue table in the same Postgres. Uploaded files sit behind `storage.py` (a local folder now; S3 only needs `put` and `get`).

## Decisions

**Postgres is the queue, not Redis.** Jobs are rows; `claim_job()` takes one with `FOR UPDATE SKIP LOCKED`, so several workers never take the same job and a job is never lost between two systems. Failed jobs retry with a growing delay, then stop as `failed` with the error kept. At this scale (documents per company per day in the hundreds) one database is simpler to run and back up. Revisit if jobs pass about a hundred a second.

**Tenancy is enforced by the database.** Every tenant table has `company_id` and a row-level security policy comparing it to the transaction setting `app.company_id`. The API connects as `opspilot_app`, which cannot bypass RLS; migrations run as the owner. So a query that forgets its company filter returns nothing from other companies, and an insert with another company's id is refused. The only cross-company doors are four `SECURITY DEFINER` functions: `auth_lookup`, `email_taken`, `create_company` and `claim_job`. The tests run as the app role, so every test exercises RLS.

**Ledgers are append-only in the database.** `stock_movements` and `audit_log` have triggers that refuse UPDATE and DELETE, and the app role has no UPDATE or DELETE grant on them. A correction is a new movement. A second trigger refuses any movement that would take on hand below zero, after locking the product row, so concurrent dispatches cannot overdraw stock even if the application check is bypassed.

**Allocation locks products in id order.** Two orders that share products always lock them in the same order, so they cannot deadlock, and the second one sees the first one's reservation. Orders carry a version for "someone else changed this" checks.

**A refused action that must leave a trace is not an error.** When an operator confirms an order above the approval limit, the approval request has to be saved; raising an error would roll it back. Such calls return a result (`needs_approval`, `backordered`) instead of failing.

**Checks that block confirmation need a manager to clear.** Anyone can resolve an ordinary exception, but a possible duplicate, a document with instructions in it, a price off the list or an unknown item stops confirmation, and only an owner or manager (`exception.override`) can clear one. Otherwise an operator could clear the check and confirm in two clicks. Editing an order's lines re-runs the duplicate check.

**Login throttling counts failures only**, per email and client address (10 in 15 minutes) and per address (100). Keying by email alone would let anyone lock a user out by guessing wrong on purpose. The forwarded address is trusted only when the request comes from this machine, that is, through the web server's `/api` proxy.

**The worker calls the AI reader with no transaction open.** It reads what it needs, closes the session, waits for the model, then writes the result in a fresh transaction, so a slow model call does not hold a database connection. After the last failed attempt the document is marked failed and an `EXTRACTION_FAILED` exception asks a person to enter the order, rather than leaving it queued forever.

**Sessions are an httpOnly cookie** holding a signed token with the user, company and a token version. Changing a role, deactivating someone or changing a password bumps the version, which signs that person out everywhere at once. Because the web app proxies `/api`, the cookie is first-party (`SameSite=Lax`), and every state-changing call must carry an `X-OpsPilot` header that a cross-site form cannot set.

**Reading documents: rules first, AI optional.** Rules give a value, a confidence and a source for every field and work offline. An AI reader (Anthropic Messages API with a JSON schema, or a local Ollama model) is merged in: agreement raises confidence, disagreement lowers it to 0.5 so a person must look, and values not in the masters are dropped. The document is wrapped in `<document>` tags and the model is told it is untrusted data; independently, the rules flag instruction-like text, and the flag blocks confirmation.

**Money is `Numeric`, never float.** Quantities and prices go to the browser as strings.

**Development Postgres without Docker.** `scripts/devdb.py` runs the official Postgres 17 binaries from an npm package (`embedded-postgres`), so the project runs on a plain Windows laptop. `docker-compose.yml` gives the same database where Docker exists.

## Not in phase 1

Payments and purchase orders to suppliers (in the prototype), reading photos (needs an image-capable AI reader), email ingestion by IMAP or webhook, the read-only "ask" box, invoices, and multi-warehouse stock.
