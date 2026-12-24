"""The Today list (what needs a person) and simple bid analytics."""
from sqlalchemy import select

from ..context import Ctx
from ..extraction.rules import money
from ..models import ChangeRequest, Contract, Delivery, Invoice, Milestone, Tender
from ..security import can
from . import contracts as K
from . import profile as P
from . import tenders as T
from . import workspace as W

RANK = {"high": 0, "medium": 1, "low": 2}


def needs_you(ctx: Ctx) -> list[dict]:
    out: list[dict] = []

    def push(sev, title, detail, kind, ref, tab=""):
        out.append({"severity": sev, "title": title, "detail": detail, "kind": kind, "ref": ref, "tab": tab})

    for t in ctx.db.scalars(select(Tender).order_by(Tender.id)).all():  # a consultant only gets the shared ones
        live = t.stage in T.LIVE
        if not live:
            continue
        na = W.next_action(ctx, t)
        if na["risk"] == "high":
            push("high", f"{t.title}: {na['why']}", f"{na['text']} ({na['who']})", "tender", t.id, "overview")
        unread = [a for a in T.amendments(ctx, t) if not a.acknowledged_at and a.changes]
        if unread:
            ch = unread[-1].changes
            push("high", f"Corrigendum changed {t.title}", "; ".join(c["label"] + (f": {c['old']} to {c['new']}" if c["old"] and c["new"] else f" {c['type']}") for c in ch),
                 "tender", t.id, "changes")
        if t.flags:
            push("high", f"Instruction-like text in {t.title}", f'"{t.flags[0]["text"]}" was treated as plain text. Check the document with the buyer.', "tender", t.id, "requirements")
        if ctx.role != "consultant":
            subs = W.submissions(ctx, t)
            if subs and subs[-1].status == "failed":
                push("high", f"Portal upload failed: {t.title}", f"{subs[-1].error}. Not submitted. Try again before {t.deadline.replace('T', ' ') or 'the deadline'}.", "tender", t.id, "submit")
            if can(ctx.role, "pricing.view"):
                ls = W.lines(ctx, t)
                verbal = [l for l in ls if l.basis == "verbal"]
                if verbal:
                    push("medium", f"Verbal supplier price: {t.title}", "; ".join(f"Get {l.item} from {l.supplier or 'the supplier'} in writing" for l in verbal), "tender", t.id, "pricing")
                ap = W.approvals(ctx, t)
                if any(not a.formal for a in ap) and not t.price_approval_id:
                    push("medium", f"Phone approval to confirm: {t.title}", "Recorded as informal. The approver confirms in the app.", "tender", t.id, "pricing")
                if t.price_stale:
                    push("medium", f"Price needs approval again: {t.title}", t.price_stale, "tender", t.id, "pricing")
        ks = T.tasks(ctx, t)
        mine = [k for k in ks if k.owner_id == ctx.user_id and k.status not in W.DONE]
        if mine:
            push("low", f"Your tasks on {t.title}", "; ".join(f"{k.title} ({k.status}{', due ' + k.due.isoformat() if k.due else ''})" for k in mine[:3]), "tender", t.id, "workspace")
        if can(ctx.role, "task.approve"):
            rev = [k for k in ks if k.status == "Review required"]
            if rev:
                push("medium", f"{len(rev)} task{'s' if len(rev) > 1 else ''} waiting for your review", f"{t.title}: " + "; ".join(k.title for k in rev), "tender", t.id, "workspace")
    if can(ctx.role, "vault.view"):
        for d, v, s, _ in P.documents(ctx):
            if s["code"] in ("expired", "expiring"):
                push("high" if s["code"] == "expired" else "medium", f"{d.title}: {s['label'].lower()}",
                     "Blocks any bid that needs it. Upload the renewed copy." if s["code"] == "expired" else "Start the renewal now so bids are not blocked.", "vault", d.id)
    if can(ctx.role, "contract.view"):
        for c in ctx.db.scalars(select(Contract).order_by(Contract.id)).all():
            if c.differences and not c.diff_ack:
                push("high", f"Order differs from the tender: {c.number}", " ".join(c.differences), "contract", c.id)
            for m in ctx.db.scalars(select(Milestone).where(Milestone.contract_id == c.id)).all():
                st = K.milestone_state(m)
                if st in ("Overdue", "At risk"):
                    push("high" if st == "Overdue" else "medium", f"{c.number}: {m.title} {st.lower()}", f"Due {m.due}", "contract", c.id)
            for d in ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id, Delivery.acceptance == "verbal")).all():
                push("medium", f"{c.number} shipment {d.shipment}: acceptance only verbal", d.follow_up, "contract", c.id)
            for x in ctx.db.scalars(select(ChangeRequest).where(ChangeRequest.contract_id == c.id, ChangeRequest.status == "Pending approval")).all():
                push("medium", f"Change request waiting: {c.number}", x.description, "contract", c.id)
            if can(ctx.role, "money.view"):
                for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id)).all():
                    st = K.invoice_state(ctx, i)
                    if st["overdue_days"] > 0 and st["balance"] > 0 and not i.closed_reason:
                        push("high" if st["overdue_days"] > 60 else "medium", f"Invoice {i.number} overdue {st['overdue_days']} days",
                             f"{money(st['balance'])} outstanding from {c.buyer}", "contract", c.id, "money")
    return sorted(out, key=lambda x: RANK[x["severity"]])


def _days(a, b) -> int:
    return (b - a).days


def insights(ctx: Ctx) -> dict:
    ctx.require("insights.view")
    ts = ctx.db.scalars(select(Tender)).all()
    reached = lambda st: sum(1 for t in ts if t.stage in st)  # noqa: E731
    decided = [t for t in ts if t.decision]
    funnel = [{"label": "Tenders reviewed", "n": len(ts)},
              {"label": "Decided to bid", "n": sum(1 for t in decided if t.decision["choice"] == "bid")},
              {"label": "Submitted", "n": reached(("Submitted", "Won", "Lost", "Disqualified"))},
              {"label": "Won", "n": reached(("Won",))}]
    reasons: dict[str, int] = {}
    disq: dict[str, int] = {}
    no_bid: dict[str, int] = {}
    for t in ts:
        o = t.outcome or {}
        if o.get("result") in ("lost", "disqualified"):
            reasons[o.get("reason") or "Unknown"] = reasons.get(o.get("reason") or "Unknown", 0) + 1
        if o.get("result") == "disqualified":
            k = f"At evaluation: {o.get('reason')}"
            disq[k] = disq.get(k, 0) + 1
        d = t.decision or {}
        if d.get("choice") == "no_bid":
            no_bid[d["rationale"]] = no_bid.get(d["rationale"], 0) + 1
            if (d.get("eligibility") or {}).get("hard"):
                disq["Not eligible (no bid)"] = disq.get("Not eligible (no bid)", 0) + 1
    from datetime import date

    to_decision = [_days(t.received_at.date(), date.fromisoformat(t.decision["at"][:10])) for t in decided]
    to_submit = []
    for t in ts:
        ok = [s for s in W.submissions(ctx, t) if s.status == "success"]
        if ok:
            to_submit.append(_days(t.received_at.date(), ok[0].created_at.date()))
    avg = lambda a: round(sum(a) / len(a), 1) if a else None  # noqa: E731
    won, sub = funnel[3]["n"], funnel[2]["n"]
    return {"funnel": funnel, "win_rate": round(won / sub * 100) if sub else None, "loss_reasons": reasons, "disqualifications": disq, "no_bid_reasons": no_bid,
            "avg_days_to_decision": avg(to_decision), "avg_days_to_submit": avg(to_submit),
            "effort_hours": sum(float(t.decision.get("effort_hours") or 0) for t in decided),
            "receivables": K.aging(ctx) if can(ctx.role, "money.view") else None}
