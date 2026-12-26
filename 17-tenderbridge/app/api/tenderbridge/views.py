"""Turn rows into JSON for the web app. Amounts go out as numbers in rupees (2 decimals at most)."""
from sqlalchemy import select

from .context import Ctx
from .models import (AuditEntry, ChangeRequest, Contract, Delivery, Invoice, Milestone, Requirement, Task, Tender, TenderVersion, User,
                     VaultDocument, VaultVersion)
from .modules import advice as AD
from .modules import auth as A
from .modules import contracts as K
from .modules import prebid as PB
from .modules import profile as P
from .modules import tenders as T
from .modules import workspace as W
from .modules.common import f
from .security import ROLES, can


def iso(v) -> str | None:
    return v.isoformat() if v else None


def user(u: User) -> dict:
    return {"id": u.id, "name": u.name, "email": u.email, "role": u.role, "role_label": ROLES.get(u.role, u.role), "active": u.active,
            "revoked_at": iso(u.revoked_at), "revoked_reason": u.revoked_reason}


def requirement(r: Requirement) -> dict:
    return {"id": r.id, "key": r.key, "category": r.category, "label": r.label, "value": r.value, "display": r.display, "clause": r.clause,
            "page": r.page, "section": r.section, "confidence": f(r.confidence), "method": r.method, "status": r.status, "mandatory": r.mandatory,
            "ambiguous": r.ambiguous, "ambiguous_note": r.ambiguous_note, "risk": r.risk, "doc_type": r.doc_type, "original": r.original,
            "note": r.note, "reviewed_by": r.reviewed_by, "version": r.version}


def version(v: TenderVersion, full: bool = False) -> dict:
    out = {"id": v.id, "v": v.v, "kind": v.kind, "file_name": v.file_name, "content_type": v.content_type, "size_bytes": v.size_bytes,
           "sha256": v.sha256, "status": v.status, "has_file": bool(v.storage_key), "created_at": iso(v.created_at),
           "method": (v.extraction or {}).get("method"), "ai_note": (v.extraction or {}).get("ai_note"), "error": (v.extraction or {}).get("error")}
    if full:
        out["text"] = v.text
    return out


def task(ctx: Ctx, k: Task, vault: bool) -> dict:
    ev = []
    if vault:
        for e, v, d in W.evidence(ctx, k):
            ev.append({"document_id": d.id, "title": d.title, "v": v.v, "status": P.status(ctx, v), "by": e.by_name, "at": iso(e.created_at)})
    return {"id": k.id, "req_key": k.req_key, "title": k.title, "owner_id": k.owner_id, "owner": T.owner_name(ctx, k.owner_id), "due": iso(k.due),
            "status": k.status, "needs_evidence": k.needs_evidence, "doc_type": k.doc_type, "doc_label": P.DOC_TYPES.get(k.doc_type, ""),
            "history": k.history, "evidence": ev, "moves": W.FLOW.get(k.status, [])}


def tender_summary(ctx: Ctx, t: Tender) -> dict:
    out = {"id": t.id, "number": t.number, "title": t.title, "buyer": t.buyer, "channel": t.channel, "stage": t.stage, "deadline": t.deadline,
           "owner": T.owner_name(ctx, t.owner_id), "next": W.next_action(ctx, t), "flags": len(t.flags or [])}
    if t.stage in T.LIVE:
        sc = AD.bid_score(ctx, t)
        out["score"] = {"score": sc["score"], "band": sc["band"], "summary": sc["summary"]} if sc else None
    return out


def tender_detail(ctx: Ctx, t: Tender) -> dict:
    vault = can(ctx.role, "vault.view")
    out = tender_summary(ctx, t)
    out.update({
        "ref": t.ref, "source_url": t.source_url, "received_at": iso(t.received_at), "owner_id": t.owner_id, "flags": t.flags or [],
        "decision": t.decision, "signoff": t.signoff, "outcome": t.outcome, "price_stale": t.price_stale, "archived": t.archived,
        "versions": [version(v) for v in T.versions(ctx, t)],
        "requirements": [requirement(r) for r in T.active_reqs(ctx, t)],
        "amendments": [{"version": a.version, "changes": a.changes, "reopened": a.reopened, "acknowledged_by": a.acknowledged_by,
                        "acknowledged_at": iso(a.acknowledged_at)} for a in T.amendments(ctx, t)],
        "tasks": [task(ctx, k, vault) for k in T.tasks(ctx, t)],
        "prebid": PB.overview(ctx, t),
        # a consultant cannot see the vault, so they get no eligibility verdict rather than a misleading one
        "eligibility": T.eligibility(ctx, t) if vault else None,
    })
    if out["eligibility"]:
        out["eligibility"].update(AD.eligibility_extras(ctx, out["eligibility"]))
    out["bid_score"] = AD.bid_score(ctx, t)
    if can(ctx.role, "pricing.view"):
        appr = W.approvals(ctx, t)
        out["pricing"] = {
            "settings": t.pricing, "sheet": W.tender_sheet(ctx, t), "needs": W.approval_needs(ctx, t), "approval_id": t.price_approval_id,
            "lines": [{"id": l.id, "item": l.item, "qty": f(l.qty), "unit_cost": f(l.unit_cost), "basis": l.basis, "basis_label": W.BASIS[l.basis],
                       "supplier": l.supplier, "quote_ref": l.quote_ref, "confirmed_at": iso(l.confirmed_at)} for l in W.lines(ctx, t)],
            "approvals": [{"id": a.id, "quote": f(a.quote), "channel": a.channel, "formal": a.formal, "by": a.by_name, "role": a.role,
                           "recorded_by": a.recorded_by, "note": a.note, "version": a.version, "at": iso(a.created_at)} for a in appr],
            "risks": AD.pricing_risks(ctx, t),
        }
    if ctx.role != "consultant":
        out["readiness"] = W.readiness(ctx, t)
        out["ready_check"] = AD.readiness_checklist(ctx, t) if t.stage in T.LIVE else None
        out["submissions"] = [{"id": s.id, "status": s.status, "portal_ref": s.portal_ref, "error": s.error, "version": s.version, "by": s.by_name,
                               "at": iso(s.created_at)} for s in W.submissions(ctx, t)]
    if can(ctx.role, "users.manage"):
        names = {u.id: u.name for u in A.list_users(ctx)}
        out["shared_with"] = [{"user_id": a.user_id, "name": names.get(a.user_id, ""), "granted_at": iso(a.granted_at), "revoked_at": iso(a.revoked_at)}
                              for a in A.shares(ctx, t.id)]
    return out


def document(ctx: Ctx, d: VaultDocument, v: VaultVersion | None, s: dict, n: int) -> dict:
    return {"id": d.id, "type": d.type, "type_label": P.DOC_TYPES.get(d.type, d.type), "title": d.title, "verified": d.verified,
            "status": s, "versions": n, "current": {"v": v.v, "file_name": v.file_name, "issued_on": iso(v.issued_on), "expires_on": iso(v.expires_on),
                                                     "sha256": v.sha256} if v else None}


def contract_summary(ctx: Ctx, c: Contract) -> dict:
    return {"id": c.id, "number": c.number, "title": c.title, "buyer": c.buyer, "value": f(c.value), "base_value": f(c.base_value),
            "starts_on": iso(c.starts_on), "ends_on": iso(c.ends_on), "tender_id": c.tender_id, "needs_review": bool(c.differences and not c.diff_ack)}


def contract_detail(ctx: Ctx, c: Contract) -> dict:
    out = contract_summary(ctx, c)
    out.update({
        "differences": c.differences, "diff_ack": c.diff_ack,
        "milestones": [{"id": m.id, "title": m.title, "kind": m.kind, "due": iso(m.due), "done_at": iso(m.done_at), "note": m.note, "state": K.milestone_state(m)}
                       for m in ctx.db.scalars(select(Milestone).where(Milestone.contract_id == c.id).order_by(Milestone.due)).all()],
        "deliveries": [{"id": d.id, "shipment": d.shipment, "qty": f(d.qty), "dispatched_on": iso(d.dispatched_on), "transport_doc": d.transport_doc,
                        "received_on": iso(d.received_on), "received_by": d.received_by, "acceptance": d.acceptance, "acceptance_label": K.ACCEPT[d.acceptance],
                        "accepted_on": iso(d.accepted_on),
                        "certificate": d.certificate, "acceptance_note": d.acceptance_note, "follow_up": d.follow_up}
                       for d in ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id).order_by(Delivery.shipment)).all()],
        "changes": [{"id": x.id, "description": x.description, "via": x.via, "participants": x.participants, "value_change": f(x.value_change),
                     "days_change": x.days_change, "status": x.status, "decided_by": x.decided_by, "decided_at": iso(x.decided_at)}
                    for x in ctx.db.scalars(select(ChangeRequest).where(ChangeRequest.contract_id == c.id).order_by(ChangeRequest.id)).all()],
        "summary": AD.contract_summary(ctx, c), "po_qty": f(c.po_qty), "pbg_return": c.pbg_return,
    })
    if can(ctx.role, "money.view"):
        out["invoices"] = [invoice(ctx, i) for i in ctx.db.scalars(select(Invoice).where(Invoice.contract_id == c.id).order_by(Invoice.id)).all()]
    return out


def invoice(ctx: Ctx, i: Invoice) -> dict:
    nums = {d.id: d.shipment for d in ctx.db.scalars(select(Delivery).where(Delivery.id.in_(i.delivery_ids or []))).all()} if i.delivery_ids else {}
    return {"id": i.id, "number": i.number, "invoice_date": iso(i.invoice_date), "due": iso(i.due), "amount": f(i.amount), "channel": i.channel,
            "channel_label": K.INV_CHANNELS[i.channel], "channel_ref": i.channel_ref, "evidence": i.evidence, "closed_reason": i.closed_reason,
            "delivery_ids": list(i.delivery_ids or []), "shipments": sorted(nums.values()),
            "shortfall": f(i.shortfall), **K.invoice_state(ctx, i),
            "payments": [{"id": p.id, "amount": f(p.amount), "tds": f(p.tds), "other": f(p.other), "paid_on": iso(p.paid_on), "mode": p.mode, "utr": p.utr,
                          "note": p.note, "by": p.by_name, "reverses_id": p.reverses_id} for p in K.payments(ctx, i.id)]}


def audit(a: AuditEntry) -> dict:
    return {"id": a.id, "at": iso(a.created_at), "user": a.user_name, "role": a.role, "action": a.action, "entity": a.entity, "entity_id": a.entity_id,
            "detail": a.detail, "request_id": a.request_id}
