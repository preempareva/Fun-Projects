# Wiring TenderBridge into the repo

These shared files were deliberately not edited. Add the following.

## index.html (home page card)

Add after the OpsPilot card (`15-opspilot/`), inside the same grid:

```html
    <a class="app" style="--c:#1f6f5c" href="17-tenderbridge/" data-t="tools offline"><div class="ico">📜</div><div><h3>TenderBridge <span class="num">17</span></h3><p>Tenders, bids and contracts for a small manufacturer. Reads each tender with page-cited clauses, checks eligibility against your documents, and tracks the bid, the contract and the payments.</p><div class="tags"><span>tenders</span><span>contracts</span></div></div></a>
```

## README.md (apps table)

Add after the row for 15 (and 16 if MarketLens is in):

```
| 17 | [TenderBridge](17-tenderbridge/) | Tender, bid and contract workspace for a small Indian manufacturer: reads tenders with page and clause citations and confidence, checks eligibility against a document vault with expiry, compares corrigenda, runs bid tasks with review gates, a pricing worksheet with approvals, a readiness review and submission log, then contracts, deliveries, invoices and payments. The folder is the browser prototype; `app/` is the real FastAPI, Postgres and Next.js application |
```

## ARTIFACTS.md

1. Change the range "For each app folder 01-tripper ... 15-opspilot" to end at `17-tenderbridge` (or `16-marketlens ... 17-tenderbridge`, whichever the other agent settles on).
2. Add to the capability list in step 3:

```
   - 17-tenderbridge: {sample: {images: true}, downloads: true}. It keeps its data in localStorage
     (key tenderbridge.v1); inside Claude that may be memory only, so tell the viewer to use
     Data > Save a backup. Publish only the prototype files in 17-tenderbridge/ (index.html,
     style.css, app.js, core.js, seed.js, README.md). Leave out 17-tenderbridge/app/: that is the
     server application, which does not run as an artifact. PDF reading loads pdf.js from cdnjs;
     if the artifact blocks it, pasting the tender text still works.
```

## tests/smoke.html

Paste the `async tenderbridge() { ... },` function from `17-tenderbridge/SMOKE_SNIPPET.js` into the `tests` object, right after `async opspilot() { ... },`. It was run through a copy of the smoke harness and passes.

## tests/screenshots.mjs

Add `'17-tenderbridge'` to the `apps` array (after `'15-opspilot'`, and after `'16-marketlens'` if present).

## TESTING.md

Add a line under the unit tests: `tests/unit/tenderbridge.test.js` (15 tests: clause citations, parsers, injection and ambiguity, expiry blocking, hard disqualifiers, corrigendum diff, pricing maths, approvals, submissions, payments and aging, consultant access). For the real app: `cd 17-tenderbridge/app && uv run --project api pytest api/tests` (46 tests, needs `scripts/devdb.py start`).

## package.json

No change needed: `npm test` already picks up `tests/unit/*.test.js`.
