"""The bid workspace: tasks with owners and a review gate, evidence from the vault, the pricing
worksheet and approvals, the readiness review, sign-off, the submission log and the result."""
from decimal import Decimal

from sqlalchemy import select

from ..context import Ctx
from ..errors import blocked, conflict, forbidden, invalid, not_found
from ..extraction.rules import money
from ..models import Approval, PriceLine, Submission, Task, TaskEvidence, Tender, TenderAccess, User, VaultDocument, VaultVersion
from ..security import PERMS
from . import profile as P
from . import tenders as T
from .common import MAX_NUMBER, clean, dec, day, now, today

FLOW = {
    "Not started": ["In progress", "Needs evidence"],
    "In progress": ["Needs evidence", "Review required"],
    "Needs evidence": ["In progress", "Review required"],
    "Review required": ["Approved", "In progress", "Needs evidence"],
    "Approved": ["In progress"],
    "Submitted": ["Complete"],
    "Complete": [],
}
BASIS = {"written": "Written quote", "verbal": "Verbal quote (unverified)", "estimate": "Our estimate (assumption)", "past": "Past purchase (verified)"}
OUTCOMES = {"won": "Won", "lost": "Lost", "disqualified": "Disqualified", "cancelled": "Cancelled by buyer"}
DONE = ("Approved", "Submitted", "Complete")


def _now() -> str:
    return now().isoformat(timespec="seconds")


TASK_MANAGERS = PERMS["task.approve"]  # owner and bid manager may move or reassign any task


def _task(ctx: Ctx, task_id: int, worker: bool = False) -> tuple[Task, Tender]:
    """worker=True: only the task's assignee or a manager (owner, bid manager) may change it."""
    k = ctx.db.get(Task, task_id)
    if not k:
        raise not_found("Task")
    if worker and k.owner_id != ctx.user_id and ctx.role not in TASK_MANAGERS:
        raise forbidden("Only the person this task is assigned to, the owner or the bid manager can change it.")
    return k, T.get(ctx, k.tender_id)


def evidence(ctx: Ctx, k: Task) -> list[tuple[TaskEvidence, VaultVersion, VaultDocument]]:
    rows = ctx.db.execute(select(TaskEvidence, VaultVersion, VaultDocument).join(VaultVersion, TaskEvidence.version_id == VaultVersion.id)
                          .join(VaultDocument, VaultVersion.document_id == VaultDocument.id).where(TaskEvidence.task_id == k.id)).all()
    return [tuple(r) for r in rows]


def move_task(ctx: Ctx, task_id: int, to: str, note: str = "") -> Task:
    ctx.require("task.edit")
    k, t = _task(ctx, task_id, worker=True)
    if to not in FLOW.get(k.status, []):
        raise conflict("BAD_MOVE", f"A task that is {k.status} cannot go to {to}")
    ev = evidence(ctx, k)
    if to == "Review required" and k.needs_evidence and not ev:
        raise blocked(f"Attach the evidence first ({P.DOC_TYPES.get(k.doc_type, 'a document')}), or mark it Needs evidence.")
    if to == "Approved":
        ctx.require("task.approve")
        last = next((h for h in reversed(k.history) if h["to"] == "Review required"), None)
        approvers = ctx.db.scalars(select(User).where(User.active.is_(True), User.role.in_(PERMS["task.approve"]))).all()
        if last and last.get("by_id") == ctx.user_id and len(approvers) > 1:
            raise blocked("Someone other than the person who sent it for review must approve it.")
        expired = [d.title for _, v, d in ev if P.status(ctx, v)["code"] == "expired"]
        if expired:
            raise blocked(f"{', '.join(expired)} has expired. Renew it before approving.")
    k.history = k.history + [{"at": _now(), "from": k.status, "to": to, "by": ctx.user_name, "by_id": ctx.user_id, "note": clean(note)}]
    ctx.audit("task.move", "task", k.id, f"{t.number} {k.title}: {k.status} to {to}" + (f" ({clean(note)})" if note else ""))
    k.status = to
    return k


def assign_task(ctx: Ctx, task_id: int, owner_id: int | None = None, due: object = None) -> Task:
    ctx.require("task.edit")
    k, t = _task(ctx, task_id, worker=True)
    if owner_id and owner_id != k.owner_id and ctx.role not in TASK_MANAGERS:
        raise forbidden("Only the owner or the bid manager can hand a task to someone else.")
    if owner_id:
        u = ctx.db.get(User, owner_id)
        if not u or not u.active:
            raise invalid("Pick someone who still has access")
        if u.role == "consultant" and not ctx.db.scalars(select(TenderAccess.id).where(
                TenderAccess.user_id == u.id, TenderAccess.tender_id == t.id, TenderAccess.revoked_at.is_(None))).first():
            raise invalid(f"Share {t.number} with {u.name} first")
        k.owner_id = owner_id
    if due:
        d = day(due, "Due date")
        if d < today():
            raise invalid("The due date is in the past. Pick today or a later date.")
        k.due = d
    ctx.audit("task.assign", "task", k.id, f"{t.number} {k.title}: {T.owner_name(ctx, k.owner_id)}" + (f", due {k.due}" if k.due else ""))
    return k


def attach_evidence(ctx: Ctx, task_id: int, document_id: int) -> Task:
    """Evidence is a specific version of a vault document. Expired versions are refused, never silently used."""
    ctx.require("task.edit")
    ctx.require("vault.view")
    k, t = _task(ctx, task_id, worker=True)
    d = ctx.db.get(VaultDocument, document_id)
    if not d:
        raise not_found("Document")
    v = P.current(ctx, d.id)
    s = P.status(ctx, v)
    if s["code"] == "expired":
        raise conflict("EXPIRED", f"{d.title} expired on {v.expires_on}. Upload the renewed version first; expired evidence is never attached.")
    if s["code"] == "missing":
        raise invalid(f"{d.title} has no file")
    if k.doc_type and d.type not in (k.doc_type, "other"):
        raise invalid(f"This task needs {P.DOC_TYPES[k.doc_type]}, not {P.DOC_TYPES.get(d.type, d.type)}.")
    ctx.db.add(TaskEvidence(company_id=ctx.company_id, task_id=k.id, version_id=v.id, by_name=ctx.user_name))
    if k.status in ("Not started", "Needs evidence"):
        k.history = k.history + [{"at": _now(), "from": k.status, "to": "In progress", "by": ctx.user_name, "by_id": ctx.user_id, "note": "Evidence attached"}]
        k.status = "In progress"
    ctx.audit("task.evidence", "task", k.id, f"{t.number} {k.title}: {d.title} v{v.v}")
    return k


# ---------- pricing ----------

def lines(ctx: Ctx, t: Tender) -> list[PriceLine]:
    return list(ctx.db.scalars(select(PriceLine).where(PriceLine.tender_id == t.id).order_by(PriceLine.id)).all())


def sheet(p: dict, ls: list[PriceLine]) -> dict:
    material = sum(float(l.qty) * float(l.unit_cost) for l in ls)
    g = lambda k: float(p.get(k) or 0)  # noqa: E731
    base = material + g("freight") + g("other_costs")
    mode = p.get("emd_mode", "bg")
    emd_cost = 0 if mode == "exempt" else g("emd_amount") * (g("bg_commission_pct") if mode == "bg" else g("interest_pct")) / 100 * g("emd_months") / 12
    cost = base + emd_cost
    price_ex = cost * (1 + g("margin_pct") / 100)
    gst = price_ex * g("gst_pct") / 100

    def margin_at(c: float, px: float) -> float:
        return round((px - c) / px * 100, 2) if px else 0

    scen = [("As planned", price_ex, margin_at(cost, price_ex)), ("Costs 10% higher, same price", price_ex, margin_at(cost * 1.1, price_ex)),
            ("Price cut 5% to compete", price_ex * 0.95, margin_at(cost, price_ex * 0.95)), ("Break-even price (no margin)", cost, 0)]
    return {"material": round(material), "freight": round(g("freight")), "other_costs": round(g("other_costs")), "emd_cost": round(emd_cost),
            "cost": round(cost), "price_ex": round(price_ex), "gst": round(gst), "quote": round(price_ex + gst), "margin": round(price_ex - cost),
            "scenarios": [{"label": a, "price_ex": round(b), "quote": round(b * (1 + g("gst_pct") / 100)), "margin_pct": c} for a, b, c in scen],
            "unverified": [l.id for l in ls if l.basis == "verbal"], "assumptions": [l.id for l in ls if l.basis == "estimate"]}


def tender_sheet(ctx: Ctx, t: Tender) -> dict:
    return sheet(t.pricing, lines(ctx, t))


def _clear_approval(t: Tender, why: str) -> None:
    if t.price_approval_id:
        t.price_approval_id, t.price_stale = None, why


def _edited(ctx: Ctx, t: Tender) -> None:
    """Remember who last changed the price, so that person cannot also approve it (maker-checker)."""
    t.pricing = {**(t.pricing or T.blank_pricing()), "edited_by": ctx.user_id, "edited_by_name": ctx.user_name}


# upper bounds: GST slabs top out at 28%; percentages above 100 and EMD periods above 10 years are typos
PRICE_LIMITS = {"gst_pct": 28, "margin_pct": 100, "bg_commission_pct": 100, "interest_pct": 100, "emd_months": 120}


def set_pricing(ctx: Ctx, tender_id: int, patch: dict) -> Tender:
    ctx.require("pricing.edit")
    t = T.get(ctx, tender_id, lock=True)
    p = dict(t.pricing or T.blank_pricing())
    for k in ("freight", "other_costs", "gst_pct", "margin_pct", "emd_amount", "bg_commission_pct", "interest_pct", "emd_months"):
        if patch.get(k) is not None:
            p[k] = float(dec(patch[k], k.replace("_", " ").replace(" pct", " %"), maximum=None))
            if k == "margin_pct" and p[k] > 100:
                raise invalid("Margin above 100% is almost certainly a typing mistake")
            if p[k] > PRICE_LIMITS.get(k, MAX_NUMBER):
                raise invalid(f"{k.replace('_', ' ').replace(' pct', ' %')} can be at most {PRICE_LIMITS.get(k, MAX_NUMBER):,}")
    if patch.get("emd_mode"):
        if patch["emd_mode"] not in ("bg", "online", "exempt"):
            raise invalid("EMD by bank guarantee (bg), online payment, or exempt")
        p["emd_mode"] = patch["emd_mode"]
    t.pricing = p
    _edited(ctx, t)
    _clear_approval(t, "The price changed after approval: approve it again.")
    ctx.audit("pricing.update", "tender", t.number, ", ".join(k for k in patch if patch[k] is not None))
    return t


def add_line(ctx: Ctx, tender_id: int, item: str, qty: object, unit_cost: object, basis: str = "estimate", supplier: str = "") -> PriceLine:
    ctx.require("pricing.edit")
    t = T.get(ctx, tender_id, lock=True)
    if not clean(item):
        raise invalid("A line needs an item")
    if basis not in BASIS:
        raise invalid("Where does this cost come from? written, verbal, estimate or past")
    q, u = dec(qty, "Quantity"), dec(unit_cost, "Unit cost")
    if q <= 0:
        raise invalid("Quantity must be above 0")
    line = PriceLine(company_id=ctx.company_id, tender_id=t.id, item=clean(item, 200), qty=q, unit_cost=u, basis=basis, supplier=clean(supplier, 200))
    ctx.db.add(line)
    ctx.db.flush()
    _edited(ctx, t)
    _clear_approval(t, "A cost line was added after approval: approve it again.")
    ctx.audit("pricing.line", "tender", t.number, f"{line.item} {q} x {u} ({BASIS[basis]}{', ' + line.supplier if line.supplier else ''})")
    return line


def _line(ctx: Ctx, line_id: int) -> tuple[PriceLine, Tender]:
    line = ctx.db.get(PriceLine, line_id)
    if not line:
        raise not_found("Cost line")
    t = T.get(ctx, line.tender_id, lock=True)
    ctx.db.refresh(line)
    return line, t


def update_line(ctx: Ctx, line_id: int, reason: str, item: str | None = None, qty: object = None, unit_cost: object = None, supplier: str | None = None) -> PriceLine:
    """Fix a typed-in mistake. The before and after go to the audit trail; a changed cost voids the approval.
    A new unit cost on a written quote turns it back into an estimate until it is confirmed again."""
    ctx.require("pricing.edit")
    line, t = _line(ctx, line_id)
    if not clean(reason):
        raise invalid("Say why the line is being changed")
    before = f"{line.item} {line.qty} x {line.unit_cost}"
    if item is not None:
        if not clean(item):
            raise invalid("A line needs an item")
        line.item = clean(item, 200)
    if qty not in (None, ""):
        q = dec(qty, "Quantity")
        if q <= 0:
            raise invalid("Quantity must be above 0")
        line.qty = q
    if unit_cost not in (None, ""):
        u = dec(unit_cost, "Unit cost")
        if u != line.unit_cost and line.basis == "written":
            line.basis, line.quote_ref, line.confirmed_at = "estimate", "", None
        line.unit_cost = u
    if supplier is not None:
        line.supplier = clean(supplier, 200)
    _edited(ctx, t)
    _clear_approval(t, "A cost line was edited after approval: approve it again.")
    ctx.audit("pricing.line_edit", "tender", t.number, f"{before} to {line.item} {line.qty} x {line.unit_cost}: {clean(reason)}")
    return line


def remove_line(ctx: Ctx, line_id: int, reason: str) -> Tender:
    ctx.require("pricing.edit")
    line, t = _line(ctx, line_id)
    if not clean(reason):
        raise invalid("Say why the line is being removed")
    ctx.audit("pricing.line_remove", "tender", t.number, f"{line.item} {line.qty} x {line.unit_cost} ({BASIS.get(line.basis, line.basis)}): {clean(reason)}")
    ctx.db.delete(line)
    ctx.db.flush()
    _edited(ctx, t)
    _clear_approval(t, "A cost line was removed after approval: approve it again.")
    return t


def confirm_quote(ctx: Ctx, line_id: int, ref: str, unit_cost: object = None) -> PriceLine:
    """The supplier sent the price in writing. The line becomes a written quote."""
    ctx.require("pricing.edit")
    line = ctx.db.get(PriceLine, line_id)
    if not line:
        raise not_found("Cost line")
    t = T.get(ctx, line.tender_id, lock=True)
    if not clean(ref):
        raise invalid("Note the quote reference or email date")
    before = line.unit_cost
    if unit_cost not in (None, ""):
        line.unit_cost = dec(unit_cost, "Unit cost")
    line.basis, line.quote_ref, line.confirmed_at = "written", clean(ref, 200), now()
    if before != line.unit_cost:
        _edited(ctx, t)
        _clear_approval(t, "A confirmed price differs from the verbal one: approve again.")
    ctx.audit("pricing.confirm", "tender", t.number, f"{line.item}: written quote {line.quote_ref}")
    return line


def approval_needs(ctx: Ctx, t: Tender) -> str:
    return "owner" if tender_sheet(ctx, t)["quote"] > float(ctx.company.owner_approval_above) else "bid_manager"


def approve_pricing(ctx: Ctx, tender_id: int, channel: str = "in_app", approver_name: str = "", note: str = "", override_reason: str = "") -> Approval:
    """In-app approval by the right role is formal. A phone or in-person approval is recorded but stays informal.
    Maker-checker: whoever last changed the price cannot approve it while another approver exists. When there is
    no one else, only the owner may approve their own price, and must give a reason that goes to the audit trail."""
    ctx.require("pricing.edit")
    t = T.get(ctx, tender_id, lock=True)
    s = tender_sheet(ctx, t)
    if not lines(ctx, t):
        raise invalid("Add the cost lines first")
    if s["unverified"]:
        raise blocked(f"{len(s['unverified'])} price(s) are only verbal. Get them in writing before approval.")
    if channel not in ("in_app", "phone", "in_person"):
        raise invalid("How was it approved: in_app, phone or in_person?")
    needs = approval_needs(ctx, t)
    v = T.latest_v(ctx, t)
    self_note = ""
    if channel == "in_app":
        perm = "pricing.approve_high" if needs == "owner" else "pricing.approve"
        ctx.require(perm)
        if (t.pricing or {}).get("edited_by") == ctx.user_id:
            others = ctx.db.scalars(select(User.id).where(User.active.is_(True), User.role.in_(PERMS[perm]), User.id != ctx.user_id)).all()
            if others:
                raise blocked("You made the last change to this price. Someone else who can approve it must approve it.")
            if ctx.role != "owner" or not clean(override_reason):
                raise blocked("You made the last change to this price and nobody else can approve it. "
                              "The owner may approve it with a reason (override_reason), which is recorded.")
            self_note = f"; self-approved, no other approver: {clean(override_reason)}"
        a = Approval(company_id=ctx.company_id, tender_id=t.id, quote=Decimal(s["quote"]), channel=channel, formal=True, by_name=ctx.user_name,
                     role=ctx.role, note=clean(note), version=v)
    else:
        if not clean(approver_name):
            raise invalid("Who approved it?")
        a = Approval(company_id=ctx.company_id, tender_id=t.id, quote=Decimal(s["quote"]), channel=channel, formal=False, by_name=clean(approver_name, 120),
                     role=needs, recorded_by=ctx.user_name, note=clean(note), version=v)
    ctx.db.add(a)
    ctx.db.flush()
    if a.formal:
        t.price_approval_id, t.price_stale = a.id, ""
    ctx.audit("pricing.approve", "tender", t.number, f"{money(s['quote'])} " + ("approved by " + a.by_name + self_note if a.formal else
              f"informal {channel.replace('_', ' ')} approval by {a.by_name}, recorded by {ctx.user_name}: not a signature, confirm in the app"))
    return a


def approvals(ctx: Ctx, t: Tender) -> list[Approval]:
    return list(ctx.db.scalars(select(Approval).where(Approval.tender_id == t.id).order_by(Approval.id)).all())


# ---------- readiness, sign-off, submission ----------

def readiness(ctx: Ctx, t: Tender) -> dict:
    el = T.eligibility(ctx, t)
    items: list[dict] = []

    def add(ok, label, detail, blocking=True):
        items.append({"ok": bool(ok), "label": label, "detail": detail, "blocking": blocking})

    d = t.decision or {}
    add(d.get("choice") == "bid", "Decision to bid recorded", f"{d['by']}: {d['rationale']}" if d else "No bid/no-bid decision yet")
    unread = [a for a in T.amendments(ctx, t) if not a.acknowledged_at and a.changes]
    add(not unread, "Every corrigendum read", ("Corrigendum v" + ", v".join(str(a.version) for a in unread) + " not marked as read") if unread else "OK")
    low = [r.label for r in T.active_reqs(ctx, t) if r.mandatory and r.status == "extracted" and float(r.confidence) < float(ctx.company.review_confidence)]
    add(not low, "Low-confidence requirements checked", ", ".join(low) or "All checked or read with good confidence")
    add(not el["hard"], "No hard disqualifier", "; ".join(f"{i['label']}: {i['why']}" for i in el["items"] if i["hard"]) or "None found", not d.get("override"))
    gaps = [i for i in el["items"] if i["result"] in ("missing", "expired")]
    add(not gaps, "Evidence present and in date", " ".join(f"{i['label']}: {i['why']}" for i in gaps) or "All eligibility evidence is valid")
    amb = [i["label"] for i in el["items"] if i["result"] == "review"]
    add(not amb, "Unclear clauses reviewed", ", ".join(amb) or "None open")
    ks = T.tasks(ctx, t)
    open_ = [k for k in ks if k.status not in DONE]
    add(ks and not open_, "Every task approved", "No tasks yet" if not ks else (f"{len(open_)} open" if open_ else f"All {len(ks)} approved"))
    expired = sorted({dd.title for k in ks for _, v, dd in evidence(ctx, k) if P.status(ctx, v)["code"] == "expired"})
    add(not expired, "No attached document has expired since", ", ".join(expired) or "OK")
    s = tender_sheet(ctx, t)
    add(not s["unverified"], "No verbal prices left", f"{len(s['unverified'])} verbal price(s)" if s["unverified"] else "OK")
    appr = ctx.db.get(Approval, t.price_approval_id) if t.price_approval_id else None
    add(appr is not None, "Price formally approved", f"{money(float(appr.quote))} by {appr.by_name}" if appr else (t.price_stale or "Not approved"))
    dl = T.deadline_day(t)
    left = (dl - today()).days if dl else None
    add(dl and left >= 0, "Deadline not passed", "Deadline not read" if not dl else (f"{left} day(s) left" if left >= 0 else f"Closed on {dl}"))
    v = T.latest_v(ctx, t)
    add(t.signoff and t.signoff.get("version") == v, "Declarations signed off by a person", f"{t.signoff['by']}" if t.signoff else "The owner or bid manager confirms every declaration is true")
    return {"ready": all(i["ok"] or not i["blocking"] for i in items), "items": items, "blocking": sum(1 for i in items if not i["ok"] and i["blocking"])}


def sign_off(ctx: Ctx, tender_id: int, statement: str) -> Tender:
    ctx.require("signoff")
    t = T.get(ctx, tender_id, lock=True)
    if not any(w in (statement or "").lower() for w in ("true", "correct", "confirm")):
        raise invalid('Type the confirmation, for example "I confirm the declarations are true"')
    r = readiness(ctx, t)
    others = [i["label"] for i in r["items"] if not i["ok"] and i["blocking"] and i["label"] != "Declarations signed off by a person"]
    if others:
        raise blocked("Fix these first: " + ", ".join(others), others)
    t.signoff = {"by": ctx.user_name, "role": ctx.role, "at": _now(), "statement": clean(statement), "version": T.latest_v(ctx, t)}
    t.stage = "Ready"
    ctx.audit("tender.signoff", "tender", t.number, clean(statement))
    return t


def record_submission(ctx: Ctx, tender_id: int, status: str, portal_ref: str = "", error: str = "") -> Submission:
    """TenderBridge never submits. A person submits on the portal and records what happened."""
    ctx.require("submission.record")
    t = T.get(ctx, tender_id, lock=True)
    if status not in ("success", "failed"):
        raise invalid("status is success or failed")
    if status == "success":
        if not clean(portal_ref):
            raise invalid("Enter the acknowledgement or bid number from the portal. Without it this cannot be marked submitted.")
        r = readiness(ctx, t)
        if not r["ready"]:
            raise blocked(f"The readiness review is not complete ({r['blocking']} blocking item(s)).")
    elif not clean(error):
        raise invalid("Write what went wrong so the team can act.")
    s = Submission(company_id=ctx.company_id, tender_id=t.id, status=status, portal_ref=clean(portal_ref, 120), error=clean(error, 2000),
                   version=T.latest_v(ctx, t), by_name=ctx.user_name)
    ctx.db.add(s)
    if status == "success":
        t.stage = "Submitted"
        for k in T.tasks(ctx, t):
            if k.status == "Approved":
                k.history = k.history + [{"at": _now(), "from": "Approved", "to": "Submitted", "by": ctx.user_name, "by_id": ctx.user_id, "note": f"ref {s.portal_ref}"}]
                k.status = "Submitted"
    ctx.audit(f"submission.{status}", "tender", t.number, f"Submitted on the portal, ref {s.portal_ref}" if status == "success" else f"Portal attempt FAILED: {s.error}. Not submitted.")
    return s


def submissions(ctx: Ctx, t: Tender) -> list[Submission]:
    return list(ctx.db.scalars(select(Submission).where(Submission.tender_id == t.id).order_by(Submission.id)).all())


def record_outcome(ctx: Ctx, tender_id: int, result: str, reason: str = "", our_rank: str = "", l1_price: object = None) -> Tender:
    ctx.require("decision.make")
    t = T.get(ctx, tender_id, lock=True)
    if result not in OUTCOMES:
        raise invalid("result is won, lost, disqualified or cancelled")
    if result != "cancelled" and t.stage not in ("Submitted", "Won", "Lost", "Disqualified"):
        raise blocked("Record the submission first.")
    t.outcome = {"result": result, "reason": clean(reason) or "Unknown", "our_rank": clean(our_rank, 20),
                 "l1_price": float(dec(l1_price, "L1 price")) if l1_price not in (None, "") else None, "by": ctx.user_name, "at": _now(), "on": today().isoformat()}
    t.stage = {"won": "Won", "lost": "Lost", "disqualified": "Disqualified", "cancelled": "Cancelled"}[result]
    ctx.audit("tender.outcome", "tender", t.number, f"{OUTCOMES[result]}: {t.outcome['reason']}")
    return t


# ---------- next action ----------

def next_action(ctx: Ctx, t: Tender) -> dict:
    dl = T.deadline_day(t)
    left = (dl - today()).days if dl else None
    who = T.owner_name(ctx, t.owner_id)
    amends = T.amendments(ctx, t)
    unread = next((a for a in amends if not a.acknowledged_at and a.changes), None)
    live = t.stage in T.LIVE
    # a consultant cannot see the vault, so eligibility from their seat would show every document as missing
    el = T.eligibility(ctx, t) if live and ctx.role in PERMS["vault.view"] else None
    text = "Closed"
    if t.stage == "Reviewing":
        to_check = [r for r in T.active_reqs(ctx, t) if r.status == "extracted" and r.mandatory]
        text = f"Read what corrigendum v{unread.version} changed" if unread else (f"Check {len(to_check)} requirement(s) against the tender" if to_check else "Decide: bid or no-bid")
    elif t.stage == "Bidding":
        open_ = sorted([k for k in T.tasks(ctx, t) if k.status not in DONE], key=lambda k: k.due or today())
        if unread:
            text = f"Read what corrigendum v{unread.version} changed"
        elif any(l.basis == "verbal" for l in lines(ctx, t)):
            text = "Get supplier prices in writing"
        elif open_:
            text, who = f"Finish {len(open_)} task(s) (next: {open_[0].title})", T.owner_name(ctx, open_[0].owner_id)
        elif not t.price_approval_id:
            text = "Get the price approved"
        else:
            text = "Run the readiness review and sign off"
    elif t.stage == "Ready":
        subs = submissions(ctx, t)
        text = "Portal upload failed: try again and record the result" if subs and subs[-1].status == "failed" else "Submit on the portal, then record the reference"
    elif t.stage == "Submitted":
        text = "Record the result when it is announced"
    elif t.stage == "Won":
        text = "Set up and track the contract"
    risk, why = "low", ""
    if live and left is not None and left < 0:
        risk, why = "high", "Deadline passed"
    elif live and el and el["hard"]:
        risk, why = "high", "Hard eligibility rule not met"
    elif live and left is not None and left <= 2:
        risk, why = "high", "Closes today" if left == 0 else f"Closes in {left} day(s)"
    elif live and el and el["gaps"]:
        risk, why = "medium", f"{el['gaps']} evidence gap(s)"
    elif live and left is not None and left <= 7:
        risk, why = "medium", f"Closes in {left} days"
    elif live and el and el["review"]:
        risk, why = "medium", "Unclear clause to review"
    elif live and left is None:
        risk, why = "medium", "Deadline not found"
    return {"text": text, "who": who, "risk": risk, "why": why, "days_left": left}


def checklist(ctx: Ctx, t: Tender) -> list[dict]:
    ks = {k.req_key: k for k in T.tasks(ctx, t)}
    out = []
    for r in T.active_reqs(ctx, t):
        k = ks.get(r.key)
        out.append({"requirement": r.label, "value": r.display, "category": r.category, "mandatory": "yes" if r.mandatory else "no", "page": r.page or "",
                    "section": r.section, "clause": r.clause, "reviewed": r.status, "task_status": k.status if k else "",
                    "owner": T.owner_name(ctx, k.owner_id) if k else "", "due": k.due.isoformat() if k and k.due else ""})
    return out
