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
    for t in ctx.db.scalars(select(Tender).where(Tender.stage.in_(T.LIVE)).order_by(Tender.id)).all():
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


def invoice_deliveries(dels: list[Delivery], i: Invoice) -> list[Delivery]:
    """Invoices are not linked to shipments in this app. Approximation: an invoice is for the latest shipment
    received on or before its date (or, failing that, the latest dispatched on or before it)."""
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
        return {"start": i.invoice_date, "basis": "invoice date (no shipment found)", "written": False}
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
                         "past": late > 0, "days_past": max(0, late), "days_to": max(0, -late)})
    rows.sort(key=lambda r: r["limit"])
    return {"applies": True, "why": "", "rows": rows, "past": sum(1 for r in rows if r["past"])}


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

RANK = {"bid": 0, "meeting": 1, "expiry": 2, "milestone": 3, "invoice": 4, "msme": 5}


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
    for t in ctx.db.scalars(select(Tender).where(Tender.stage.in_(T.LIVE)).order_by(Tender.id)).all():
        if t.deadline:
            v = tender_value(ctx, t) if priced else 0
            add(t.deadline, "bid", f"Bid deadline: {t.title}", f"Quote {short_money(v)}" if v else "", "tender", t.id, "overview")
        pb = T.req_by_key(ctx, t, "prebid")
        if pb and isinstance(pb.value, str):
            add(pb.value, "meeting", f"Pre-bid meeting: {t.title}", "Ask about unclear clauses here", "tender", t.id, "requirements")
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
