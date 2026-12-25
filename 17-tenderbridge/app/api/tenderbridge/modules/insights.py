"""The Today list (what needs a person) and simple bid analytics."""
from sqlalchemy import select

from ..context import Ctx
from ..extraction.rules import money
from ..models import ChangeRequest, Contract, Delivery, Invoice, Milestone, Tender
from ..security import can
from . import advice as AD
from . import contracts as K
from . import prebid as PB
from . import profile as P
from . import tenders as T
from . import workspace as W

RANK = {"high": 0, "medium": 1, "low": 2}


def needs_you(ctx: Ctx) -> list[dict]:
    out: list[dict] = []

    def push(sev, title, detail, kind, ref, tab="", why=""):
        out.append({"severity": sev, "title": title, "detail": detail, "kind": kind, "ref": ref, "tab": tab, "why": why})

    priced = can(ctx.role, "pricing.view")

    def worth(t) -> str:
        v = AD.tender_value(ctx, t) if priced else 0
        return f" worth {AD.short_money(v)}" if v else ""

    for t in ctx.db.scalars(select(Tender).order_by(Tender.id)).all():  # a consultant only gets the shared ones
        live = t.stage in T.LIVE
        if not live:
            continue
        na = W.next_action(ctx, t)
        if na["risk"] == "high":
            push("high", f"{t.title}: {na['why']}", f"{na['text']} ({na['who']})", "tender", t.id, "overview",
                 "As things stand the bid would be rejected at the technical stage." if "eligib" in na["why"].lower()
                 else "A bid that misses the deadline cannot be submitted at all.")
        unread = [a for a in T.amendments(ctx, t) if not a.acknowledged_at and a.changes]
        if unread:
            ch = unread[-1].changes
            n_re = len(unread[-1].reopened or [])
            push("high", f"Corrigendum changed {t.title}", "; ".join(c["label"] + (f": {c['old']} to {c['new']}" if c["old"] and c["new"] else f" {c['type']}") for c in ch),
                 "tender", t.id, "changes", "The bid must follow the new terms" + (f"; {n_re} task{'s were' if n_re > 1 else ' was'} reopened" if n_re else "")
                 + ". Readiness stays red until someone marks it as read.")
        pq = PB.needs_you(ctx, t)
        if pq:
            push("medium", pq["title"], pq["detail"], "tender", t.id, "prebid", pq["why"])
        if t.flags:
            push("high", f"Instruction-like text in {t.title}", f'"{t.flags[0]["text"]}" was treated as plain text. Check the document with the buyer.', "tender", t.id, "requirements",
                 "A planted line could mislead whoever evaluates the bid. Nothing was changed because of it.")
        if ctx.role != "consultant":
            subs = W.submissions(ctx, t)
            if subs and subs[-1].status == "failed":
                push("high", f"Portal upload failed: {t.title}", f"{subs[-1].error}. Not submitted. Try again before {t.deadline.replace('T', ' ') or 'the deadline'}.", "tender", t.id, "submit",
                     "The bid is not in." + (f" {na['days_left']} day{'' if na['days_left'] == 1 else 's'} left." if na["days_left"] is not None else ""))
            if can(ctx.role, "pricing.view"):
                ls = W.lines(ctx, t)
                verbal = [l for l in ls if l.basis == "verbal"]
                if verbal:
                    push("medium", f"Verbal supplier price: {t.title}", "; ".join(f"Get {l.item} from {l.supplier or 'the supplier'} in writing" for l in verbal), "tender", t.id, "pricing",
                         f"Blocks price approval for a bid{worth(t)}.")
                ap = W.approvals(ctx, t)
                if any(not a.formal for a in ap) and not t.price_approval_id:
                    st = AD.approval_status(ctx, t)
                    push("medium", f"Phone approval to confirm: {t.title}", "Recorded as informal. The approver confirms in the app.", "tender", t.id, "pricing",
                         f"It covered {money(st['approved'])}; the quote is now {money(st['quote'])}. It needs a fresh approval." if st["stale"]
                         else "A phone call is not a signature: the price is not approved yet.")
                if t.price_stale:
                    push("medium", f"Price needs approval again: {t.title}", t.price_stale, "tender", t.id, "pricing",
                         "The bid cannot be signed off without an approved price.")
        ks = T.tasks(ctx, t)
        mine = [k for k in ks if k.owner_id == ctx.user_id and k.status not in W.DONE]
        if mine:
            push("low", f"Your tasks on {t.title}", "; ".join(f"{k.title} ({k.status}{', due ' + k.due.isoformat() if k.due else ''})" for k in mine[:3]), "tender", t.id, "workspace",
                 "Each open task keeps the bid from being signed off.")
        if can(ctx.role, "task.approve"):
            rev = [k for k in ks if k.status == "Review required"]
            if rev:
                push("medium", f"{len(rev)} task{'s' if len(rev) > 1 else ''} waiting for your review", f"{t.title}: " + "; ".join(k.title for k in rev), "tender", t.id, "workspace",
                     "Work is done but not approved; the bid cannot be signed off until it is.")
    if can(ctx.role, "vault.view"):
        for d, v, s, _ in P.documents(ctx):
            if s["code"] in ("expired", "expiring"):
                blocked = AD.tenders_blocked_by_doc(ctx, d.id) if s["code"] == "expired" else []
                why = ((AD.blocked_text(blocked) + "." if blocked else "No live bid needs it right now, but the next one will.") if s["code"] == "expired"
                       else f"From {v.expires_on.isoformat()} it blocks every bid that needs it.")
                push("high" if s["code"] == "expired" else "medium", f"{d.title}: {s['label'].lower()}",
                     "Blocks any bid that needs it. Upload the renewed copy." if s["code"] == "expired" else "Start the renewal now so bids are not blocked.", "vault", d.id,
                     why=why)
    if can(ctx.role, "contract.view"):
        for c in ctx.db.scalars(select(Contract).order_by(Contract.id)).all():
            if c.differences and not c.diff_ack:
                push("high", f"Order differs from the tender: {c.number}", " ".join(c.differences), "contract", c.id,
                     why="Invoices against a mismatched order are often short-paid or held.")
            for m in ctx.db.scalars(select(Milestone).where(Milestone.contract_id == c.id)).all():
                st = K.milestone_state(m)
                if st in ("Overdue", "At risk"):
                    push("high" if st == "Overdue" else "medium", f"{c.number}: {m.title} {st.lower()}", f"Due {m.due}", "contract", c.id,
                         why="Late delivery can attract a late-delivery penalty (LD) and holds up the next payment.")
            dels = list(ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id)).all())
            invs = list(ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id).order_by(Invoice.id)).all()) if can(ctx.role, "money.view") else []
            for d in [d for d in dels if d.acceptance == "verbal"]:
                held = []
                for i in invs:
                    st = K.invoice_state(ctx, i)
                    if st["balance"] > 0 and not i.closed_reason and d in AD.invoice_deliveries(dels, i):
                        held.append(f"{i.number} ({money(st['balance'])})")
                push("medium", f"{c.number} shipment {d.shipment}: acceptance only verbal", d.follow_up, "contract", c.id,
                     why=f"Invoice {', '.join(held)} is hard to chase without it." if held else "Buyers usually pay only against the written certificate.")
            for x in ctx.db.scalars(select(ChangeRequest).where(ChangeRequest.contract_id == c.id, ChangeRequest.status == "Pending approval")).all():
                vc = float(x.value_change)
                push("medium", f"Change request waiting: {c.number}", x.description, "contract", c.id,
                     why=f"If approved: contract value {'+' if vc >= 0 else '-'}{money(abs(vc))}" + (f", {x.days_change} more days" if x.days_change else "")
                     + ". Until then, do not supply it.")
            if can(ctx.role, "money.view"):
                for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id)).all():
                    st = K.invoice_state(ctx, i)
                    if st["overdue_days"] > 0 and st["balance"] > 0 and not i.closed_reason:
                        push("high" if st["overdue_days"] > 60 else "medium", f"Invoice {i.number} overdue {st['overdue_days']} days",
                             f"{money(st['balance'])} outstanding from {c.buyer}", "contract", c.id, "money",
                             f"Cash stuck for {st['overdue_days']} days past the due date.")
    if can(ctx.role, "money.view"):
        for r in AD.deposits(ctx)["rows"]:
            if not r["overdue"]:
                continue
            emd = r["kind"] == "emd"
            push("medium", ("EMD refund due: " if emd else "Guarantee to release: ") + r["title"].split(" · ")[0],
                 f"{money(r['amount'])} with {r['buyer'] or 'the buyer'}. {r['action']}.", "contract", r["ref"], "money",
                 (f"Your money has been with the buyer {r['days']} days since the result." + (" The bank keeps charging commission until it is returned." if "bank guarantee" in r["label"] else ""))
                 if emd else "The bank keeps charging commission and the limit stays blocked until it is released.")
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
    for n, fr in enumerate(funnel):
        fr["pct"] = round(fr["n"] / funnel[n - 1]["n"] * 100) if n and funnel[n - 1]["n"] else None
    values = None
    if can(ctx.role, "pricing.view"):
        def bid_quote(t) -> float:
            appr = next((a for a in W.approvals(ctx, t) if a.id == t.price_approval_id), None)
            return float(appr.quote) if appr else AD.tender_value(ctx, t)
        qs = {t.id: bid_quote(t) for t in ts}
        values = {"bid": sum(qs[t.id] for t in ts if t.stage in ("Submitted", "Won", "Lost", "Disqualified")),
                  "won": sum(qs[t.id] for t in ts if t.stage == "Won"),
                  "lost": sum(qs[t.id] for t in ts if t.stage in ("Lost", "Disqualified")),
                  "pending": sum(qs[t.id] for t in ts if t.stage == "Submitted"),
                  "live": sum(AD.tender_value(ctx, t) for t in ts if t.stage in T.LIVE)}
        values["won_pct"] = round(values["won"] / values["bid"] * 100) if values["bid"] else None
    sample = {"submitted": sub, "enough": sub >= 5,
              "note": "" if sub >= 5 else f"Based on {sub} submitted bid{'' if sub == 1 else 's'}; too few to judge a win rate. Treat it as a record, not a trend."}
    return {"funnel": funnel, "win_rate": round(won / sub * 100) if sub else None, "values": values, "sample": sample, "scale": max(1, len(ts)), "loss_reasons": reasons, "disqualifications": disq, "no_bid_reasons": no_bid,
            "avg_days_to_decision": avg(to_decision), "avg_days_to_submit": avg(to_submit),
            "effort_hours": sum(float(t.decision.get("effort_hours") or 0) for t in decided),
            "receivables": K.aging(ctx) if can(ctx.role, "money.view") else None}
