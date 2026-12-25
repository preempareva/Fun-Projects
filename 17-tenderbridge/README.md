# TenderBridge

A tender, bid and contract workspace for a small Indian business that sells to government and large buyers. You paste a tender or upload its PDF. TenderBridge reads it into a list of requirements (deadlines, EMD, turnover and experience rules, certificates, forms, payment terms, penalties). Each requirement sits next to the clause and page it came from, with a confidence score, and a person ticks or corrects it. It then checks the requirements against your company profile and document vault, helps you decide whether to bid, turns the bid into tasks with owners and review steps, prices it, and runs a readiness review before you submit on the official portal. After a win it tracks the contract, shipments, acceptance, invoices and payments.

This folder is the clickable prototype. It runs entirely in the browser: no server, no login, nothing sent anywhere. It opens on a made-up company, "Vindhya Pumps & Controls (sample)", with four months of history, so every screen has something in it.

**Run it:** double-click `run.cmd` in this folder. Pick 1 for this browser prototype, or 2 for the full TenderBridge app: it starts the database, API and web together, loads the sample data the first time, opens the browser, and Ctrl+C stops all of it.

The real application (FastAPI and Postgres with row-level security per company, a Next.js web app, a job worker that reads tenders) is in [`app/`](app/). See [`app/README.md`](app/README.md) to run it and [`app/docs/ARCHITECTURE.md`](app/docs/ARCHITECTURE.md) for the design.

TenderBridge does not guarantee a win, is not legal or tax advice, and never submits, signs or sends anything. You submit on the portal and stay responsible for every declaration.

## Words used here
Tap any dotted word in the app for the same explanation.
- **EMD** (earnest money deposit): money you put up with the bid, returned if you lose. Paid online or as a bank guarantee. Registered small businesses (MSEs) are often exempt.
- **Corrigendum**: a correction the buyer publishes after the tender. It can move the deadline or change the rules.
- **L1**: the lowest-priced bid that qualifies. It usually wins.
- **PBG** (performance bank guarantee): a guarantee the winner gives, usually 3-10% of the order value.
- **LD** (liquidated damages): the penalty for late delivery.

## Try this
1. **Today** lists what needs attention, most urgent first: a corrigendum that changed the EMD and deadline, an instruction hidden in a WhatsApp-forwarded tender, two expired certificates, a verbal supplier price, a phone approval, an overdue invoice.
2. Open **Submersible pump sets** (the tender being prepared). The strip at the top always shows the deadline, the owner, the next step with one button, and the risk.
   - **Versions & changes**: version 2 moved the deadline by a week and cut the EMD from ₹1,50,000 to ₹1,20,000. The old and new clauses sit side by side, and the EMD task was reopened. Mark the changes as read.
   - **Eligibility & decision**: the ISO 9001 certificate expired three days ago and the BIS licence last month. Both block the bid until a renewed version is uploaded (Company & documents, then Upload new version).
   - **Pricing**: the cable price was only said on the phone, so the price cannot be approved until it is in writing. The owner's phone approval is listed as informal.
   - **Submit**: the readiness review lists the 7 things left. Print it or download it as a checklist (.csv).
3. Open **Pumping station AMC**. The turnover rule does not say "average", the experience rule says "similar" without defining it, and there is a line telling the reader to mark the bidder eligible. All three are flagged for a person. **Pre-bid query table .csv** on Requirements drafts the two unclear clauses as questions to the buyer.
4. **Acting as** (top right): switch to *R. Kulkarni (consultant)*. A consultant sees only the tender shared with them, no prices, no contracts, no money. As the owner, remove their access in **Team & history**: it takes effect at once, their tasks go back to the tender owner, and their past entries stay in the history.
5. **Contracts** and **Money**: shipment 2 was accepted only verbally, a change request asked for on the phone waits for the owner, and one invoice is part paid by NEFT, TDS and a UPI part payment. **Deposits with buyers** shows the ₹40,000 EMD of the sluice-valves bid lost 50 days ago as refund due, and the MSME table estimates the interest the buyer owes on the late invoice.
6. **Today**: each live tender card carries its bid score. **Add to my calendar** downloads the dated items as an .ics file.
7. **Tenders, then Try a sample**: add the street-light tender and walk it from reading to decision.

## Status
| Feature | Status | Notes |
|---|---|---|
| Company profile, turnover by year, past work with proof | BUILT+TESTED | Past work without a linked work order or completion certificate cannot count as proof. |
| Document vault with versions and expiry | BUILT+TESTED | A renewal is a new version; the old one is kept. Expired documents block eligibility and can never be attached as evidence. Only the details are stored, not the files. |
| Tender intake: paste, .txt, PDF with text; source (portal, email, WhatsApp, courier) | BUILT | The original text is kept unchanged with a checksum. PDF text needs pdf.js from cdnjs (internet). Scanned PDFs are refused with a clear message: there is no OCR. |
| Requirement reading by rules, with page, section, clause and confidence | BUILT+TESTED | Unit tests on the sample tenders. Indian amounts (lakh, crore) and dd-mm-yyyy dates. Ambiguous wording ("similar", turnover without "average") is flagged. |
| Requirement reading by AI, merged with the rules | BUILT | Optional (shared AI settings: Claude, or local Ollama). Agreement raises confidence, disagreement lowers it, AI-only items are marked "AI draft". Not tried against a live model. |
| Instructions hidden in tenders | BUILT+TESTED | Flagged; the text is treated as data and changes nothing. |
| Human review: confirm, correct (original kept), remove with reason, record a reading of an unclear clause | BUILT+TESTED | |
| Eligibility check: meets, does not meet, evidence missing, evidence expired, needs human review | BUILT+TESTED | A hard rule not met needs the owner and a reason to bid anyway. |
| Bid / no-bid with reason and effort estimate | BUILT+TESTED | |
| Corrigendum comparison | BUILT+TESTED | Compared clause by clause. Changed items reopen their tasks, update task names and due dates, and clear an approved price or sign-off made for the old terms. |
| Bid tasks: owner, due date, status, evidence, review gate | BUILT+TESTED | Not started, In progress, Needs evidence, Review required, Approved, Submitted, Complete. A second person approves. |
| Pricing worksheet: costs, freight, GST, margin, EMD cost, sensitivity | BUILT+TESTED | Each cost says where it comes from (written quote, past purchase, estimate, verbal). Verbal prices block approval. Quotes above ₹25 lakh need the owner. |
| Readiness review, sign-off, submission log | BUILT+TESTED | TenderBridge never submits. A successful attempt needs the portal reference; a failed one is logged as failed. |
| Printable checklist and CSV exports | BUILT | Checked by hand. CSVs are formula-safe and start with a byte-order mark, so Excel on Windows shows ₹ correctly. |
| Pre-bid query table | BUILT+TESTED | Requirements shows how many clauses are still unclear and downloads them as the usual pre-bid query table (S.No, clause, page, clause as written, clarification sought), each with a drafted question. Record the buyer's reply on the clause with "Resolve". The real app in `app/` also tracks each query as draft, sent and answered. Smoke-tested. |
| Contract: order vs bid differences, milestones, shipments, acceptance, change requests | BUILT+TESTED | Verbal acceptance stays unverified until a certificate number is entered. Only an approved change order moves the contract value or dates. |
| Invoices, part payments, TDS, receivables aging | BUILT+TESTED | A payment needs a UTR or cheque number. Overpayment is refused. Short-paid invoices stay visible as disputed. |
| Bid score out of 100 | BUILT+TESTED | Six weighted checks, each with its reason: eligibility 30, fit with your products and sectors 20, time to prepare 15, margin 15 (neutral until priced), how late this buyer has paid you before 10, money tied up and penalties 10. Worth bidding from 70, bid with care from 50; a hard rule not met always reads "No bid, unless a partner covers the hard rule". On each live tender card and in "Bid or no bid?". Hidden from consultants. |
| Deposits with buyers (EMD and performance guarantee) | BUILT+TESTED | EMD of a lost, disqualified or cancelled bid shows as refund due and goes to Today after 30 days; EMD of a won bid is held until the guarantee is in. The guarantee (the tender's % of the contract value) is due back about 60 days after the warranty ends. "Mark returned" records the date and bank reference. |
| MSME interest estimate | BUILT+TESTED | Per open invoice past the 45-day limit: compound interest with monthly rests at three times the RBI bank rate (setting, default 5.5%, owner changes it). Counted from the 45-day limit, so it is the floor of what is owed. Delayed-payment cases now go to the MSME online dispute resolution (ODR) portal. |
| Invoices name the shipments they bill | BUILT+TESTED | Received shipments not yet invoiced are ticked by default. The 45-day clock uses the named shipments instead of a guess. |
| Order quantity recorded later | BUILT+TESTED | "Record it" on a contract without one. A mismatch with the tender quantity becomes a difference for the owner to review again. |
| Add to my calendar (.ics) | BUILT+TESTED | The next 90 days (bid deadlines, meetings, expiries, milestones, payments, guarantee releases) as one file for a phone calendar, with a reminder 2 days before a bid deadline and 1 day before the rest. A one-off file, not a live feed. |
| Insights: pipeline, win rate, loss reasons ("Unknown" allowed), disqualification causes, cycle time | BUILT | |
| Roles: owner, bid manager, finance, operations, external consultant | BUILT+TESTED | Switch with "Acting as". In this prototype that is a demo switch, not a login. |
| Audit trail | BUILT+TESTED | Entries are frozen and cannot be edited. |
| Light and dark theme | BUILT | Follows the device, or the round toggle in the header (saved for the whole site). Colours keep their meaning in both: red blocks, amber needs a look, green is done. Checked by screenshot at desktop and phone width. |
| Login, several companies, stored files, email/WhatsApp intake, portal integration | PLANNED here | Login, companies with row-level security and stored files are in [`app/`](app/). Portal integration is out of scope: you submit on the portal yourself. |

## Honest limits
- Reading is pattern-based. It handles the usual wording of Indian tenders, not every layout. Tables, scans and handwritten corrigenda need a person.
- Confidence is how sure the reader is, not a legal opinion. Clauses that decide eligibility should be read in full, and unclear ones asked at the pre-bid meeting or checked with a lawyer.
- GST rates are your assumption. TenderBridge never looks up or invents market prices.
- Data lives in this browser only. Use Data, then Save a backup.

## Files
- `core.js`: all rules (no DOM). Used by the page and by `tests/unit/tenderbridge.test.js`.
- `seed.js`: the sample company and its tender texts, built through the real core functions with the clock moved back day by day, so every number and history entry adds up. Tender dates are relative to the day it is built.
- `app.js`, `index.html`, `style.css`: the screens.
- `SMOKE_SNIPPET.js`: the browser smoke test to add to `tests/smoke.html`.

All companies, buyers, people, numbers and tender texts are made up.
