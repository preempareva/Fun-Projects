"""Plain-language advice on top of the records: is the bid ready, what could cost money, who owes us,
and what is coming up. The same rules as the prototype's core.js, computed on the server so every
screen shows the same numbers. Nothing here writes to the database."""
import re
from datetime import date

from sqlalchemy import select

from ..context import Ctx
from ..extraction.rules import money
from ..models import ChangeRequest, Contract, Delivery, Invoice, Milestone, Tender
from ..security import can
from . import contracts as K
from . import profile as P
from . import tenders as T
from . import workspace as W
from .common import add_days, today

DONE_TASK = ("Review required", "Approved", "Submitted", "Complete")
APPROVED_TASK = ("Approved", "Submitted", "Complete")


def r1(n: float) -> float:
    return round(n * 10) / 10


def short_money(n: float) -> str:
    """₹32.9L, ₹2.1 crore: for sentences. Tables keep the full amount."""
    v, sign = abs(float(n or 0)), "-" if (n or 0) < 0 else ""
    if v >= 1e7:
        return f"{sign}₹{r1(v / 1e7):g} crore"
    if v >= 1e5:
        return f"{sign}₹{r1(v / 1e5):g}L"
    return sign + money(v)


def _plural(n: int, one: str, many: str | None = None) -> str:
    return f"{n} {one if n == 1 else (many or one + 's')}"


def tender_value(ctx: Ctx, t: Tender) -> float:
    """What the bid is worth today: the quote from the pricing sheet (0 without cost lines)."""
    return W.tender_sheet(ctx, t)["quote"] if W.lines(ctx, t) else 0


# ---------- pricing ----------

def approval_status(ctx: Ctx, t: Tender, sheet: dict | None = None) -> dict:
    """Does the latest approval cover the quote as it stands? A phone approval for an older amount does not."""
    sheet = sheet or W.tender_sheet(ctx, t)
    quote = sheet["quote"]
    ap = W.approvals(ctx, t)
    formal = next((a for a in ap if a.id == t.price_approval_id), None)
    rec = formal or (ap[-1] if ap else None)
    if not rec:
        return {"state": "none", "quote": quote, "approved": None, "stale": False, "diff": 0, "formal": False,
                "text": "Not approved yet" + (f": {t.price_stale}" if t.price_stale else "")}
    approved = float(rec.quote)
    diff = round(quote - approved)
    stale = abs(diff) > 1
    channel = rec.channel.replace("_", "-")
    kind = "The approval" if rec.formal else f"The {channel} approval"
    if stale:
        text = (f"{kind} was for {money(approved)}; the quote is now {money(quote)} ({'+' if diff > 0 else '-'}{money(abs(diff))}). "
                "It does not cover the new amount.")
    elif formal:
        text = f"Approved in the app by {rec.by_name} for {money(approved)}"
    elif rec.formal:
        text = "Not approved yet" + (f": {t.price_stale}" if t.price_stale else "")
    else:
        text = f"Only a {channel} approval by {rec.by_name} for {money(approved)}: not in writing yet"
    state = "stale" if stale else "formal" if formal else "informal" if not rec.formal else "none"
    return {"state": state, "quote": quote, "approved": approved, "stale": stale, "diff": diff, "formal": bool(formal), "by": rec.by_name,
            "channel": rec.channel, "approval_id": rec.id, "text": text}


def ld_risk(ctx: Ctx, t: Tender, sheet: dict | None = None) -> dict | None:
    """Worst-case late-delivery penalty (the LD cap) on the order value, and the margin left if it hits."""
    r = T.req_by_key(ctx, t, "penalty_ld")
    v = r.value if r and isinstance(r.value, dict) else None
    if not v:
        return None
    sheet = sheet or W.tender_sheet(ctx, t)
    rate, per, cap = v.get("rate_pct"), v.get("per") or "", v.get("cap_pct")
    base = sheet["quote"]
    weekly = rate * (7 if per == "day" else 0.25 if per == "month" else 1) if rate else None
    worst = round(base * cap / 100) if cap is not None else None
    per_week = round(base * weekly / 100) if weekly else None
    return {"cap_pct": cap, "rate_pct": rate, "per": per, "base": base, "worst": worst, "per_week": per_week, "margin": sheet["margin"],
            "margin_left": sheet["margin"] - worst if worst is not None else None,
            "weeks_to_cap": round(cap / weekly, 2) if weekly and cap else None,
            "weeks_to_wipe": int(sheet["margin"] // per_week) if per_week else None}


def pricing_risks(ctx: Ctx, t: Tender) -> dict:
    """Money risks of a bid in one place: stale approval, LD worst case, EMD and performance guarantee cost, the what-if in a sentence."""
    p = t.pricing or T.blank_pricing()
    sheet = W.tender_sheet(ctx, t)
    er, ex = T.req_by_key(ctx, t, "emd"), T.req_by_key(ctx, t, "emd_exemption")
    ud = T._evidence(ctx, "udyam") if can(ctx.role, "vault.view") else {"status": "unknown"}
    tender_emd = float(er.value) if er and isinstance(er.value, (int, float)) and er.value else None
    exempt_likely = bool(ex and ud["status"] == "valid")
    mode = p.get("emd_mode", "bg")
    emd = {"mode": mode, "amount": float(p.get("emd_amount") or 0), "cost": sheet["emd_cost"], "tender_emd": tender_emd,
           "exempt_likely": exempt_likely, "mismatch": False, "note": ""}
    notes = []
    if tender_emd and mode != "exempt" and abs(tender_emd - emd["amount"]) > 1:
        emd["mismatch"] = True
        notes.append(f"Pricing assumes an EMD of {money(emd['amount'])} but the tender now says {money(tender_emd)}: update the assumption.")
    if exempt_likely and mode != "exempt":
        notes.append("The tender exempts registered MSEs and your Udyam registration is valid: if the exemption is accepted, this cost goes away.")
    emd["note"] = " ".join(notes)
    pr, dl, wr = T.req_by_key(ctx, t, "pbg"), T.req_by_key(ctx, t, "delivery_period"), T.req_by_key(ctx, t, "warranty")
    pbg = None
    if pr and isinstance(pr.value, (int, float)) and pr.value and sheet["quote"]:
        months = round(((float(dl.value) if dl and isinstance(dl.value, (int, float)) else 0) or 60) / 30) + \
            (int(wr.value) if wr and isinstance(wr.value, (int, float)) and wr.value else 12)
        amount = round(sheet["quote"] * float(pr.value) / 100)
        pbg = {"pct": float(pr.value), "amount": amount, "months": months, "fee": round(amount * float(p.get("bg_commission_pct") or 0) / 100 * months / 12)}
    sc = sheet["scenarios"]
    sensitivity = ""
    if sheet["price_ex"]:
        sensitivity = (f"As planned you keep {money(sheet['margin'])} ({r1(sc[0]['margin_pct']):g}% of the price before GST). "
                       f"If costs rise 10% at the same price, that falls to {r1(sc[1]['margin_pct']):g}%; a 5% price cut to compete leaves {r1(sc[2]['margin_pct']):g}%.")
    return {"approval": approval_status(ctx, t, sheet), "ld": ld_risk(ctx, t, sheet), "emd": emd, "pbg": pbg, "sensitivity": sensitivity}


# ---------- readiness and eligibility ----------

def _days_text(n: int | None) -> str:
    if n is None:
        return ""
    return "the deadline has passed" if n < 0 else "it closes today" if n == 0 else f"{_plural(n, 'day')} to the deadline"


def readiness_checklist(ctx: Ctx, t: Tender) -> dict:
    """"Ready to submit?" in plain words: each item ok / warn / bad with its next action, and how many are left."""
    items: list[dict] = []

    def add(key, state, label, detail, next_, tab):
        items.append({"key": key, "state": state, "label": label, "detail": detail, "next": "" if state == "ok" else next_, "tab": tab})

    amends = T.amendments(ctx, t)
    unread = [a for a in amends if not a.acknowledged_at and a.changes]
    add("corrigendum", "bad" if unread else "ok", "Corrigendum read",
        (f"Version {', '.join(str(a.version) for a in unread)} changed {sum(len(a.changes) for a in unread)} item(s): not marked as read") if unread
        else (f"All {len([a for a in amends if a.changes])} read" if any(a.changes for a in amends) else "No corrigendum so far"),
        "Read the changes and mark them as read", "changes")
    if can(ctx.role, "vault.view"):
        el = T.eligibility(ctx, t)
        gaps = [i for i in el["items"] if i["result"] in ("missing", "expired")]
        detail = (f"{el['hard']} rule not met" + (f", {len(gaps)} document gap(s)" if gaps else "") if el["hard"] else
                  f"{len(gaps)} open: " + ", ".join(i["label"] + (" (expired)" if i["result"] == "expired" else " (missing)") for i in gaps) if gaps else
                  f"{el['review']} unclear clause(s) to read" if el["review"] else "None open")
        nxt = ("Decide with the owner: bid with a reason, or drop it" if el["hard"] else
               "Upload the renewed or missing document" + ("s" if len(gaps) > 1 else "") + " in Company & documents" if gaps else
               "Record how the unclear clause should be read")
        add("eligibility", "bad" if el["hard"] or gaps else "warn" if el["review"] else "ok", "Eligibility gaps", detail, nxt, "eligibility")
    reqs = [r for r in T.active_reqs(ctx, t) if r.status != "removed"]
    checked = sum(1 for r in reqs if r.status in ("confirmed", "corrected", "added"))
    low = sum(1 for r in reqs if r.mandatory and r.status == "extracted" and float(r.confidence) < float(ctx.company.review_confidence))
    add("requirements", "ok" if checked == len(reqs) else "bad" if low else "warn", "Requirements checked by a person",
        f"{checked} of {len(reqs)} checked" + (f"; {low} read with low confidence" if low else ""), f"Check the other {len(reqs) - checked} against their clause", "requirements")
    ks = T.tasks(ctx, t)
    total = len(ks)
    done = sum(1 for k in ks if k.status in DONE_TASK)
    approved = sum(1 for k in ks if k.status in APPROVED_TASK)
    stuck = sum(1 for k in ks if k.status == "Needs evidence")
    waiting = sum(1 for k in ks if k.status == "Review required")
    if not t.decision or t.decision.get("choice") != "bid":
        add("tasks", "bad", "Tasks done and approved", "No decision to bid yet, so no tasks", "Record the bid / no-bid decision", "eligibility")
    else:
        add("tasks", "ok" if total and approved == total else "bad" if stuck else "warn", "Tasks done and approved",
            f"{done} of {total} done, {approved} approved" + (f"; {stuck} waiting for a document" if stuck else ""),
            f"Review the {_plural(waiting, 'task')} waiting for approval" if waiting else f"Finish {_plural(total - done, 'open task')}", "workspace")
    if can(ctx.role, "pricing.view"):
        ls = W.lines(ctx, t)
        verbal = [l for l in ls if l.basis == "verbal"]
        add("prices", "bad" if verbal else "ok" if ls else "warn", "Supplier prices in writing",
            f"{len(verbal)} only verbal: " + ", ".join(l.item for l in verbal) if verbal else "All written or our own costs" if ls else "No cost lines yet",
            f"Ask {verbal[0].supplier or 'the supplier'} for it by email or letter" if verbal else "Add the cost lines", "pricing")
        ap = approval_status(ctx, t)
        add("approval", "ok" if ap["state"] == "formal" else "warn" if ap["state"] == "informal" else "bad", "Price approved in writing", ap["text"],
            f"Get {money(ap['quote'])} approved again" if ap["stale"] else "Ask the approver to confirm in the app" if ap["state"] == "informal" else "Get the price approved",
            "pricing")
    signed = bool(t.signoff and t.signoff.get("version") == T.latest_v(ctx, t))
    add("signoff", "ok" if signed else "warn", "Declarations signed off",
        f"{t.signoff['by']} on {t.signoff['at'][:10]}" if signed else "Last step, after everything above is green", "Sign off on the Submit tab", "submit")
    left = sum(1 for i in items if i["state"] != "ok")
    dl = T.deadline_day(t)
    days_left = (dl - today()).days if dl else None
    dt = _days_text(days_left)
    summary = (f"{_plural(left, 'thing')} left before you can submit" + (f", {dt}" if dt else "") if left else
               "Everything is in place" + (f" ({dt})" if dt else "") + ": submit on the portal and record the reference")
    return {"items": items, "left": left, "days_left": days_left, "summary": summary,
            "tasks": {"total": total, "done": done, "approved": approved, "stuck": stuck, "waiting": waiting}}


def eligibility_summary(el: dict) -> dict:
    """"4 rules met, 2 blocked by expired documents, 1 for information"."""
    c: dict[str, int] = {}
    for i in el["items"]:
        c[i["result"]] = c.get(i["result"], 0) + 1
    parts = []
    if c.get("meets"):
        parts.append(_plural(c["meets"], "rule met", "rules met"))
    if c.get("fails"):
        parts.append(_plural(c["fails"], "rule not met", "rules not met"))
    if c.get("expired"):
        parts.append(f"{c['expired']} blocked by " + ("an expired document" if c["expired"] == 1 else "expired documents"))
    if c.get("missing"):
        parts.append(f"{c['missing']} missing evidence")
    if c.get("review"):
        parts.append(_plural(c["review"], "unclear clause for a person", "unclear clauses for a person"))
    if c.get("info"):
        parts.append(f"{c['info']} for information")
    return {"counts": c, "text": ", ".join(parts)}


def tenders_blocked_by_doc(ctx: Ctx, doc_id: int) -> list[dict]:
    """Live tenders that an expired vault document is blocking right now."""
    out = []
    for t in ctx.db.scalars(select(Tender).where(Tender.stage.in_(T.LIVE), Tender.archived.is_(None)).order_by(Tender.id)).all():
        if any(i.get("document_id") == doc_id and i["result"] == "expired" for i in T.eligibility(ctx, t)["items"]):
            out.append({"id": t.id, "title": t.title, "value": tender_value(ctx, t) if can(ctx.role, "pricing.view") else 0})
    return out


def blocked_text(blocked: list[dict]) -> str:
    """"Blocks 2 live bids (1 priced, worth ₹32.9L)"."""
    if not blocked:
        return ""
    priced = [b for b in blocked if b["value"] > 0]
    val = sum(b["value"] for b in priced)
    tail = "" if not priced else f" worth {short_money(val)}" if len(priced) == len(blocked) else f" ({len(priced)} priced, worth {short_money(val)})"
    return f"Blocks {_plural(len(blocked), 'live bid')}{tail}"


def eligibility_extras(ctx: Ctx, el: dict) -> dict:
    """The summary line, and for each expired document how many live bids it blocks."""
    blocks = {}
    for i in el["items"]:
        if i["result"] == "expired" and i.get("document_id") and i["document_id"] not in blocks:
            b = tenders_blocked_by_doc(ctx, i["document_id"])
            blocks[i["document_id"]] = {"count": len(b), "text": blocked_text(b), "tenders": b}
    return {"summary": eligibility_summary(el)["text"], "blocks": {str(k): v for k, v in blocks.items()}}


# ---------- money ----------

def aging_strip(ctx: Ctx) -> dict:
    """One aging strip instead of five tiles: only the buckets that hold money, with their share."""
    ag = K.aging(ctx)
    total = ag["total"]
    segs = [{"label": k, "amount": round(v, 2), "pct": round(v / total * 100) if total else 0, "count": sum(1 for r in ag["rows"] if r["bucket"] == k),
             "late": k != "Not yet due"} for k, v in ag["buckets"].items() if v > 0]
    return {"total": round(total, 2), "overdue": round(sum(r["balance"] for r in ag["rows"] if r["days_late"] > 0), 2), "count": len(ag["rows"]), "segs": segs}


def invoice_inferred(i: Invoice) -> bool:
    """True for older invoices saved before they named their shipments: their link is a guess."""
    return not (i.delivery_ids or [])


def invoice_deliveries(dels: list[Delivery], i: Invoice) -> list[Delivery]:
    """The shipments an invoice bills, as picked when it was added. Older invoices have no list; for them the
    approximation stays: the latest shipment received on or before the invoice date (or, failing that, the
    latest dispatched on or before it)."""
    if i.delivery_ids:
        ids = set(i.delivery_ids)
        return [d for d in dels if d.id in ids]
    rec = [d for d in dels if d.received_on and d.received_on <= i.invoice_date]
    if rec:
        return [max(rec, key=lambda d: (d.received_on, d.shipment))]
    disp = [d for d in dels if d.dispatched_on <= i.invoice_date]
    return [max(disp, key=lambda d: (d.dispatched_on, d.shipment))] if disp else []


def invoice_acceptance(dels: list[Delivery], i: Invoice) -> dict:
    """When the buyer accepted what an invoice is for: the written certificate, or deemed acceptance
    (received, no written objection within 15 days)."""
    linked = invoice_deliveries(dels, i)
    if not linked:
        return {"start": i.invoice_date, "basis": "invoice date (no shipment linked)", "written": False}
    out = _acceptance(linked, i)
    if invoice_inferred(i) and out["basis"]:
        out["basis"] += " (shipment guessed: older invoice with no shipment named)"
    return out


def _acceptance(linked: list[Delivery], i: Invoice) -> dict:
    start: date | None = None
    basis, written = "", True
    for d in linked:
        if d.acceptance == "certified":
            ds = d.accepted_on or d.received_on or i.invoice_date
            b = f"written acceptance on {ds.isoformat()}"
        elif d.acceptance != "rejected" and d.received_on and (today() - d.received_on).days >= 15:
            ds, written = d.received_on, False
            b = f"deemed acceptance: received {d.received_on.isoformat()}, no written objection recorded"
        else:
            return {"start": None, "written": False, "basis": "shipment rejected" if d.acceptance == "rejected" else
                    "buyer can still object (15 days from receipt)" if d.received_on else "not received yet"}
        if start is None or ds > start:
            start, basis = ds, b
    return {"start": start, "basis": basis, "written": written}


def msme_status(ctx: Ctx) -> dict:
    """MSMED Act 2006, sections 15-16: information for registered micro and small suppliers, not legal advice."""
    if not can(ctx.role, "money.view"):
        return {"applies": False, "why": "", "rows": [], "past": 0}
    d, _v, s = P.best(ctx, "udyam")
    udyam = (ctx.company.udyam or "").strip()
    if not udyam or not d or s["code"] not in ("valid", "expiring"):
        return {"applies": False, "why": "Needs a valid Udyam registration in the profile and the vault.", "rows": [], "past": 0}
    if re.search(r"medium", f"{udyam} {d.title}", re.I):
        return {"applies": False, "why": "The 45-day rule covers micro and small enterprises, not medium ones.", "rows": [], "past": 0}
    rate = float(ctx.company.bank_rate_pct or 5.5)
    rows = []
    for c in ctx.db.scalars(select(Contract).order_by(Contract.id)).all():
        dels = list(ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id)).all())
        for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id).order_by(Invoice.id)).all():
            st = K.invoice_state(ctx, i)
            if st["balance"] <= 0 or i.closed_reason:
                continue
            acc = invoice_acceptance(dels, i)
            if not acc["start"]:
                continue
            limit = add_days(acc["start"], 45)
            late = (today() - limit).days
            rows.append({"contract_id": c.id, "contract": c.number, "buyer": c.buyer, "invoice": i.number, "invoice_id": i.id, "balance": st["balance"],
                         "start": acc["start"].isoformat(), "basis": acc["basis"], "written": acc["written"], "limit": limit.isoformat(),
                         "past": late > 0, "days_past": max(0, late), "days_to": max(0, -late),
                         "interest": msme_interest(st["balance"], late, rate), "inferred": invoice_inferred(i)})
    rows.sort(key=lambda r: r["limit"])
    return {"applies": True, "why": "", "rows": rows, "past": sum(1 for r in rows if r["past"]),
            "interest": sum(r["interest"] for r in rows), "bank_rate_pct": rate}


def msme_interest(balance: float, days_past: float, bank_rate_pct: float) -> int:
    """MSMED Act s.16: compound interest with monthly rests at three times the RBI bank rate. Counted from the
    45-day limit, so it is the floor of what is owed, not the claim."""
    if not days_past or days_past <= 0 or balance <= 0:
        return 0
    monthly = 3 * bank_rate_pct / 100 / 12
    months = days_past / (365 / 12)
    whole = int(months)
    return round(balance * ((1 + monthly) ** whole * (1 + monthly * (months - whole)) - 1))


def biggest_blocker(ctx: Ctx) -> dict | None:
    """The one invoice to chase first, and what unblocks it."""
    if not can(ctx.role, "money.view"):
        return None
    cands = []
    for c in ctx.db.scalars(select(Contract).order_by(Contract.id)).all():
        dels = list(ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id)).all())
        for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id).order_by(Invoice.id)).all():
            st = K.invoice_state(ctx, i)
            if st["balance"] <= 0 or i.closed_reason:
                continue
            weak = [d for d in invoice_deliveries(dels, i) if d.acceptance != "certified"]
            cands.append((c, i, st, weak))
    if not cands:
        return None
    cands.sort(key=lambda x: (0 if x[3] else 1, -x[2]["balance"], -x[2]["overdue_days"]))
    c, i, st, weak = cands[0]
    d = weak[0] if weak else None
    state = "part paid" if st["paid"] + st["deducted"] > 0 else "unpaid"
    title = (f"Invoice {i.number} ({money(st['balance'])}) is {state}" + (f", {st['overdue_days']} days late" if st["overdue_days"] else "")
             + (f", and its acceptance is {'only verbal' if d.acceptance == 'verbal' else 'still pending'}" if d else ""))
    action = ((d.follow_up or f"Get the written acceptance certificate for shipment {d.shipment}") + ". Buyers usually release payment only against it." if d
              else f"Call {c.buyer} accounts with the invoice and the portal or receipt reference.")
    return {"contract_id": c.id, "invoice_id": i.id, "invoice": i.number, "balance": st["balance"], "overdue_days": st["overdue_days"], "buyer": c.buyer,
            "title": title, "action": action}


# ---------- Today: the next 30 days ----------

RANK = {"bid": 0, "meeting": 1, "expiry": 2, "milestone": 3, "invoice": 4, "msme": 5, "deposit": 6}


def timeline(ctx: Ctx, days: int = 30) -> list[dict]:
    """Next N days in date order: bid deadlines, pre-bid meetings, document expiries, contract milestones, invoice due dates, 45-day MSME limits."""
    start, end = today(), add_days(today(), days)
    out: list[dict] = []

    def add(when: str, kind, label, detail, kind_ref, ref, tab=""):
        d = when[:10]
        try:
            dd = date.fromisoformat(d)
        except ValueError:
            return
        if not (start <= dd <= end):
            return
        out.append({"date": d, "time": when[11:16] if len(when) > 10 else "", "kind": kind, "label": label, "detail": detail or "",
                    "ref_kind": kind_ref, "ref": ref, "tab": tab, "days": (dd - start).days})

    priced = can(ctx.role, "pricing.view")
    for t in ctx.db.scalars(select(Tender).where(Tender.stage.in_(T.LIVE), Tender.archived.is_(None)).order_by(Tender.id)).all():
        if t.deadline:
            v = tender_value(ctx, t) if priced else 0
            add(t.deadline, "bid", f"Bid deadline: {t.title}", f"Quote {short_money(v)}" if v else "", "tender", t.id, "overview")
        pb = T.req_by_key(ctx, t, "prebid")
        if pb and isinstance(pb.value, str):
            open_q = sum(1 for q in (t.prebid_queries or []) if q.get("status") in ("draft", "sent"))
            add(pb.value, "meeting", f"Pre-bid meeting: {t.title}",
                f"{open_q} open quer{'ies' if open_q != 1 else 'y'} for the buyer" if open_q else "Ask about unclear clauses here", "tender", t.id, "prebid")
    if can(ctx.role, "vault.view"):
        for d, v, _s, _n in P.documents(ctx):
            if v and v.expires_on:
                add(v.expires_on.isoformat(), "expiry", f"{d.title} expires", "Renew before it blocks a bid", "vault", d.id)
    if can(ctx.role, "contract.view"):
        for c in ctx.db.scalars(select(Contract).order_by(Contract.id)).all():
            for m in ctx.db.scalars(select(Milestone).where(Milestone.contract_id == c.id)).all():
                if not m.done_at:
                    add(m.due.isoformat(), "milestone", m.title, c.number, "contract", c.id)
            if c.ends_on:
                add(c.ends_on.isoformat(), "milestone", f"Contract ends: {c.number}", c.title, "contract", c.id)
            if can(ctx.role, "money.view"):
                for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id)).all():
                    st = K.invoice_state(ctx, i)
                    if st["balance"] > 0 and not i.closed_reason:
                        add(i.due.isoformat(), "invoice", f"Invoice {i.number} due", f"{money(st['balance'])} from {c.buyer}", "contract", c.id, "money")
        for r in msme_status(ctx)["rows"]:
            add(r["limit"], "msme", f"45-day MSME limit: {r['invoice']}", f"{money(r['balance'])} from {r['buyer']}", "contract", r["contract_id"], "money")
        if can(ctx.role, "money.view"):
            for r in deposits(ctx)["rows"]:
                if r["kind"] == "pbg" and not r["returned"]:
                    add(r["release"], "deposit", f"Guarantee can be released: {r['title'].split(' · ')[0]}", f"{money(r['amount'])} from {r['buyer']}", "contract", r["ref"], "money")
    return sorted(out, key=lambda x: (x["date"], x["time"], RANK[x["kind"]]))


# ---------- contract header ----------

def contract_summary(ctx: Ctx, c: Contract) -> dict:
    """Contract header: value, invoiced, received, outstanding, delivered %, and what a pending change would do."""
    money_ok = can(ctx.role, "money.view")
    invoiced = received = deducted = outstanding = shortfall = 0.0
    if money_ok:
        for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id)).all():
            st = K.invoice_state(ctx, i)
            invoiced += float(i.amount)
            received += st["paid"]
            deducted += st["deducted"]
            if i.closed_reason:
                shortfall += max(0, st["balance"])
            else:
                outstanding += max(0, st["balance"])
    ordered = float(c.po_qty) if c.po_qty else None
    if not ordered and c.tender_id:
        t = ctx.db.get(Tender, c.tender_id)
        if t:
            ordered = sum(float((r.value or {}).get("qty") or 0) for r in T.active_reqs(ctx, t) if r.key.startswith("scope_") and isinstance(r.value, dict)) or None
    dels = list(ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id)).all())
    delivered = sum(float(d.qty) for d in dels)
    accepted = sum(float(d.qty) for d in dels if d.acceptance == "certified")
    pending = list(ctx.db.scalars(select(ChangeRequest).where(ChangeRequest.contract_id == c.id, ChangeRequest.status == "Pending approval")).all())
    pv = sum(float(x.value_change) for x in pending)
    pd = sum(int(x.days_change or 0) for x in pending)
    value = float(c.value)
    out = {"value": value, "base_value": float(c.base_value), "ordered": ordered, "delivered": delivered, "accepted": accepted,
           "delivered_pct": round(delivered / ordered * 100) if ordered else None, "accepted_pct": round(accepted / ordered * 100) if ordered else None,
           "pending": len(pending), "pending_value": pv, "pending_days": pd, "value_if_approved": value + pv, "pending_pct": r1(pv / value * 100) if value else 0}
    if money_ok:
        out.update({"invoiced": round(invoiced, 2), "received": round(received, 2), "deducted": round(deducted, 2), "outstanding": round(outstanding, 2),
                    "shortfall": round(shortfall, 2), "not_invoiced": round(max(0, value - invoiced), 2), "collected_pct": round(received / value * 100) if value else 0})
    return out


# ---------- bid score: a weighted bid / no-bid check (a decision aid, never a prediction of winning) ----------

FIT_STOP = {"with", "from", "that", "this", "supply", "sets", "other", "items", "item", "traded", "sample", "works", "work", "services", "service", "and", "for", "the"}


def _fit_words(txt: str) -> list[str]:
    txt = re.sub(r"\([^)]*\)", " ", (txt or "").lower())
    return [re.sub(r"s$", "", w) for w in re.split(r"[^a-z0-9]+", txt) if len(w) >= 4 and w not in FIT_STOP]


def fit_with(ctx: Ctx, t: Tender) -> dict:
    """Which of your products and sectors the tender talks about (title, scope lines, the first pages of text)."""
    vs = T.versions(ctx, t)
    text = vs[-1].text[:4000] if vs else ""
    scope = " ".join(f"{r.label} {r.display}" for r in T.active_reqs(ctx, t) if r.category == "scope")
    hay = set(_fit_words(f"{t.title} {scope} {text}"))
    hit = lambda items: [p for p in (items or []) if any(w in hay for w in _fit_words(p))]  # noqa: E731
    return {"products": hit(ctx.company.products), "sectors": hit(ctx.company.sectors)}


def buyer_record(ctx: Ctx, buyer: str) -> dict | None:
    """How late this buyer has paid you before: average days past the due date over its invoices."""
    key = (buyer or "").strip().lower()
    if not key or not can(ctx.role, "money.view"):
        return None
    lates = []
    for c in ctx.db.scalars(select(Contract)).all():
        if (c.buyer or "").strip().lower() != key:
            continue
        for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id)).all():
            st = K.invoice_state(ctx, i)
            ps = K.payments(ctx, i.id)
            if st["balance"] > 0 and not i.closed_reason:
                lates.append(max(0, (today() - i.due).days))
            elif ps:
                lates.append(max(0, (max(p.paid_on for p in ps) - i.due).days))
    return {"invoices": len(lates), "avg_late": round(sum(lates) / len(lates))} if lates else None


MIN_READ_TO_SCORE = 5  # fewer requirements than this and the score is mostly neutral defaults


def bid_score(ctx: Ctx, t: Tender) -> dict | None:
    """Six checks out of 100. Needs the vault (eligibility); a consultant gets none rather than a misleading one."""
    if not can(ctx.role, "vault.view"):
        return None
    el = T.eligibility(ctx, t)
    f: list[dict] = []

    def add(key, label, mx, pts, note):
        f.append({"key": key, "label": label, "max": mx, "points": max(0, min(mx, round(pts))), "note": note})

    hard, gaps, review = el["hard"], el["gaps"], el["review"]
    add("eligibility", "Eligibility", 30, 0 if hard else 15 if gaps else 22 if review else 30 if el["items"] else 12,
        f"{_plural(hard, 'hard rule')} not met" if hard else f"{_plural(gaps, 'document gap')} to close" if gaps else
        f"{_plural(review, 'unclear clause')} to read" if review else "Every rule met on the data you entered" if el["items"] else "No eligibility clauses read yet")
    fit = fit_with(ctx, t)
    add("fit", "Fit with what you make", 20, 20 if fit["products"] else 12 if fit["sectors"] else 4,
        f"Matches {', '.join(fit['products'])}" if fit["products"] else
        f"Your sector ({', '.join(fit['sectors'])}), but none of your products is named" if fit["sectors"] else "Nothing in it matches your products or sectors")
    dl = T.deadline_day(t)
    left = (dl - today()).days if dl else None
    add("time", "Time to prepare", 15, 7 if left is None else 0 if left < 0 else 2 if left <= 2 else 6 if left <= 6 else 11 if left <= 13 else 15,
        "Deadline not read" if left is None else "Deadline passed" if left < 0 else "Closes today" if left == 0 else f"{_plural(left, 'day')} to the deadline")
    priced = can(ctx.role, "pricing.view") and W.lines(ctx, t)
    if not priced:
        add("margin", "Margin", 15, 8, "Not priced yet, so neutral")
    else:
        sheet = W.tender_sheet(ctx, t)
        m = sheet["scenarios"][0]["margin_pct"]
        ld = ld_risk(ctx, t, sheet)
        wipe = bool(ld and ld["margin_left"] is not None and ld["margin_left"] < 0)
        pts = 15 if m >= 10 else 11 if m >= 7 else 6 if m >= 4 else 2
        add("margin", "Margin", 15, min(pts, 4) if wipe else pts,
            f"{r1(m):g}% of the price before GST" + (f"; the worst-case late-delivery penalty ({money(ld['worst'])}) would wipe it out" if wipe else ""))
    br = buyer_record(ctx, t.buyer)
    add("buyer", "Buyer pays on time", 10, 6 if not br else 10 if br["avg_late"] <= 0 else 7 if br["avg_late"] <= 30 else 4 if br["avg_late"] <= 60 else 1,
        "No payment history with this buyer yet" if not br else f"Paid on time on {_plural(br['invoices'], 'invoice')}" if br["avg_late"] <= 0
        else f"On average {br['avg_late']} days late over {_plural(br['invoices'], 'invoice')}")
    er, pb, lr, ex = (T.req_by_key(ctx, t, k) for k in ("emd", "pbg", "penalty_ld", "emd_exemption"))
    exempt = bool(ex and T._evidence(ctx, "udyam")["status"] == "valid")
    lock, why = 10, []
    if er and isinstance(er.value, (int, float)) and er.value > 0 and not exempt:
        lock -= 3
        why.append(f"EMD {short_money(er.value)}")
    if pb and isinstance(pb.value, (int, float)) and pb.value >= 5:
        lock -= 3
        why.append(f"performance guarantee {float(pb.value):g}%")
    if lr and isinstance(lr.value, dict) and (lr.value.get("cap_pct") or 0) >= 10:
        lock -= 2
        why.append(f"penalty cap {float(lr.value['cap_pct']):g}%")
    add("money", "Money tied up, penalties", 10, lock, ", ".join(why) if why else "EMD likely exempt (MSE); light guarantees" if exempt else "Light guarantees and penalties")
    score = sum(x["points"] for x in f)
    weak = [x["label"].lower() for x in f if x["points"] / x["max"] < 0.5]
    read = len(T.active_reqs(ctx, t))
    if read < MIN_READ_TO_SCORE and not hard:
        # neutral defaults would otherwise add up to a confident-looking number on an almost empty reading
        msg = f"Not enough read to score: only {_plural(read, 'requirement')} found. Check the reading or add the key clauses."
        return {"score": None, "band": "unknown", "label": "Not enough read to score", "factors": f, "weak": weak, "summary": msg}
    band = "bad" if hard else "good" if score >= 70 else "warn" if score >= 50 else "bad"
    label = ("No bid, unless a partner covers the hard rule" if hard else "Worth bidding" if score >= 70 else "Bid with care" if score >= 50 else "Leans towards no bid")
    return {"score": score, "band": band, "label": label, "factors": f, "weak": weak,
            "summary": f"{label} ({score}/100)" + (f": weak on {', '.join(weak)}" if weak else "")}


# ---------- deposits: EMD and performance guarantees still with buyers ----------

DEPOSIT_CHASE_DAYS = 30


def deposits(ctx: Ctx) -> dict:
    """EMD from each submitted bid's pricing, and each won contract's performance guarantee (the tender's %),
    with what to ask back. Money view only."""
    rows: list[dict] = []
    if not can(ctx.role, "money.view"):
        return {"rows": rows, "locked": 0, "refund_due": 0, "chase": 0}
    for t in ctx.db.scalars(select(Tender).order_by(Tender.id)).all():
        p = t.pricing or {}
        sub = next((x for x in W.submissions(ctx, t) if x.status == "success"), None)
        amount = float(p.get("emd_amount") or 0)
        if not sub or p.get("emd_mode") == "exempt" or amount <= 0:
            continue
        bg, returned = p.get("emd_mode", "bg") == "bg", bool(t.emd_refund)
        state, action, days = "", "", 0
        closed = t.stage in ("Lost", "Disqualified", "Cancelled")
        if returned:
            state = f"Returned on {t.emd_refund['date']}" + (f" ({t.emd_refund['ref']})" if t.emd_refund.get("ref") else "")
        elif t.stage == "Submitted":
            days = (today() - sub.created_at.date()).days
            state = f"With the buyer while the bid is evaluated ({days} days)"
        elif closed:
            o = t.outcome or {}
            since = date.fromisoformat((o.get("on") or o["at"])[:10]) if (o.get("on") or o.get("at")) else sub.created_at.date()
            days = (today() - since).days
            state = f"Refund due: bid {t.stage.lower()} {_plural(days, 'day')} ago"
            action = "Ask the buyer to return the bank guarantee" if bg else "Ask the buyer to refund it to your bank account"
        elif t.stage == "Won":
            state = "Held until you give the performance guarantee"
            action = "Once the performance guarantee is in, ask for the EMD back or for it to be adjusted"
        else:
            continue
        rows.append({"kind": "emd", "ref": t.id, "title": t.title, "buyer": t.buyer, "label": "EMD (bank guarantee)" if bg else "EMD (paid online)",
                     "amount": amount, "state": state, "action": action, "days": days, "returned": returned, "release": None,
                     "overdue": not returned and closed and days > DEPOSIT_CHASE_DAYS})
    for c in ctx.db.scalars(select(Contract).order_by(Contract.id)).all():
        t = ctx.db.get(Tender, c.tender_id) if c.tender_id else None
        pr = T.req_by_key(ctx, t, "pbg") if t else None
        if not pr or not isinstance(pr.value, (int, float)) or pr.value <= 0:
            continue
        wr = T.req_by_key(ctx, t, "warranty")
        months = int(wr.value) if wr and isinstance(wr.value, (int, float)) and wr.value else 12
        # usual rule: the guarantee stays valid 60 days past the warranty, which runs from the end of supply
        release = add_days(c.ends_on or c.starts_on, round(months * 30.4) + 60)
        left = (release - today()).days
        returned = bool(c.pbg_return)
        state = (f"Returned on {c.pbg_return['date']}" + (f" ({c.pbg_return['ref']})" if c.pbg_return.get("ref") else "") if returned else
                 f"Release due since {release.isoformat()}" if left < 0 else f"Held until about {release.isoformat()} (warranty {months} months + 60 days)")
        rows.append({"kind": "pbg", "ref": c.id, "title": f"{c.number} · {c.title}", "buyer": c.buyer, "label": f"Performance guarantee {float(pr.value):g}%",
                     "amount": round(float(c.value) * float(pr.value) / 100), "state": state, "release": release.isoformat(),
                     "action": "Ask the buyer to release the guarantee" if not returned and left < 0 else "", "days": max(0, -left), "returned": returned,
                     "overdue": not returned and left < 0})
    open_ = [r for r in rows if not r["returned"]]
    return {"rows": rows, "locked": sum(r["amount"] for r in open_),
            "refund_due": sum(r["amount"] for r in open_ if r["kind"] == "emd" and r["state"].startswith("Refund")), "chase": sum(1 for r in rows if r["overdue"])}


# ---------- calendar export: the dates on Today as an .ics file for a phone calendar ----------

def _ics_text(v: object) -> str:
    return str(v or "").replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,").replace("\r\n", "\\n").replace("\n", "\\n")


def _ics_fold(line: str) -> str:
    """Lines longer than 75 bytes are folded (RFC 5545); a ₹ counts as 3 bytes."""
    out, cur, n = [], "", 0
    for ch in line:
        b = len(ch.encode("utf-8"))
        if n + b > 74:
            out.append(cur)
            cur, n = " ", 1
        cur += ch
        n += b
    out.append(cur)
    return "\r\n".join(out)


def to_ics(events: list[dict], name: str, stamp: str) -> str:
    """stamp: UTC time as 20261224T101500Z."""
    lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//TenderBridge//Deadlines//EN", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", f"X-WR-CALNAME:{_ics_text(name)}"]
    for e in events:
        d = e["date"].replace("-", "")
        lines += ["BEGIN:VEVENT", f"UID:{e['kind']}-{e.get('ref_kind', '')}{e['ref']}-{d}@tenderbridge.local", f"DTSTAMP:{stamp}"]
        if e.get("time"):
            lines += [f"DTSTART:{d}T{e['time'].replace(':', '')}00", "DURATION:PT1H"]
        else:
            lines += [f"DTSTART;VALUE=DATE:{d}", f"DTEND;VALUE=DATE:{add_days(date.fromisoformat(e['date']), 1).isoformat().replace('-', '')}"]
        lines.append(f"SUMMARY:{_ics_text(e['label'])}")
        if e.get("detail"):
            lines.append(f"DESCRIPTION:{_ics_text(e['detail'])}")
        lines += ["BEGIN:VALARM", "ACTION:DISPLAY", f"DESCRIPTION:{_ics_text(e['label'])}", f"TRIGGER:{'-P2D' if e['kind'] == 'bid' else '-P1D'}", "END:VALARM", "END:VEVENT"]
    lines.append("END:VCALENDAR")
    return "\r\n".join(_ics_fold(x) for x in lines) + "\r\n"
