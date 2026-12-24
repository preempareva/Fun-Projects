"""Turn rows into JSON for the web app. Money and quantities go out as strings, never floats."""
from datetime import date
from decimal import Decimal

from sqlalchemy import select

from .context import Ctx
from .models import AuditEntry, Customer, Document, ExceptionItem, Order, OrderEvent, Product, User
from .modules import orders as O


def d(v: Decimal | None) -> str | None:
    return None if v is None else format(v.normalize(), "f")


def user(u: User) -> dict:
    return {"id": u.id, "name": u.name, "email": u.email, "role": u.role, "active": u.active}


def customer(c: Customer) -> dict:
    return {"id": c.id, "name": c.name, "gstin": c.gstin, "city": c.city, "phone": c.phone, "credit_days": c.credit_days, "aliases": c.aliases}


def product(p: Product, lv: dict | None = None) -> dict:
    out = {"id": p.id, "code": p.code, "name": p.name, "unit": p.unit, "price": d(p.price), "cost": d(p.cost),
           "reorder_level": d(p.reorder_level), "blocked": d(p.blocked), "supplier": p.supplier}
    if lv:
        out.update(on_hand=d(lv["on_hand"]), reserved=d(lv["reserved"]), available=d(lv["available"]),
                   low=bool(p.reorder_level and lv["available"] < p.reorder_level))
    return out


def exception(e: ExceptionItem) -> dict:
    return {"id": e.id, "code": e.code, "severity": e.severity, "title": e.title, "detail": e.detail, "ref_type": e.ref_type,
            "ref_id": e.ref_id, "data": e.data, "status": e.status, "resolved_by": e.resolved_by, "resolution_note": e.resolution_note,
            "created_at": e.created_at.isoformat() if e.created_at else None}


def order_summary(o: Order, names: dict[int, str]) -> dict:
    from .modules.insights import order_flags

    return {"id": o.id, "number": o.number, "customer_id": o.customer_id, "customer": names.get(o.customer_id, ""), "po_number": o.po_number,
            "status": o.status, "due_date": o.due_date.isoformat() if o.due_date else None, "total": d(O.total(o)),
            "total_text": O.money(O.total(o)), "certainty": o.certainty, "created_at": o.created_at.isoformat() if o.created_at else None,
            **order_flags(o, date.today())}


def customer_names(ctx: Ctx) -> dict[int, str]:
    return dict(ctx.db.execute(select(Customer.id, Customer.name)).all())


def order_detail(ctx: Ctx, o: Order) -> dict:
    from .modules import exceptions as X

    products = {p.id: p for p in ctx.db.scalars(select(Product)).all()}
    events = ctx.db.scalars(select(OrderEvent).where(OrderEvent.order_id == o.id).order_by(OrderEvent.id)).all()
    out = order_summary(o, customer_names(ctx))
    out.update(
        po_date=o.po_date.isoformat() if o.po_date else None, channel=o.channel, source=o.source, document_id=o.document_id,
        notes=o.notes, version=o.version, approved=bool(o.approved_by), hold_from=o.hold_from,
        over_limit=O.total(o) > ctx.company.approval_limit,
        lines=[{"position": l.position, "product_id": l.product_id, "code": products[l.product_id].code if l.product_id else None,
                "name": products[l.product_id].name if l.product_id else l.text, "text": l.text, "qty": d(l.qty), "price": d(l.price),
                "amount": d(l.qty * l.price)} for l in o.lines],
        events=[{"from": e.from_status, "to": e.to_status, "by": e.by_name, "note": e.note, "at": e.created_at.isoformat()} for e in events],
        exceptions=[exception(e) for e in X.open_for(ctx, "order", o.id)],
        next=O.next_steps(o),
    )
    return out


def document(doc: Document, full: bool = False) -> dict:
    ex = doc.extraction or {}
    out = {"id": doc.id, "number": doc.number, "name": doc.name, "kind": doc.kind, "status": doc.status, "order_id": doc.order_id,
           "size_bytes": doc.size_bytes, "created_at": doc.created_at.isoformat() if doc.created_at else None,
           "overall": ex.get("overall"), "method": ex.get("method"), "flags": len(ex.get("flags") or [])}
    if full:
        out.update(text=doc.text, extraction=doc.extraction, has_file=bool(doc.storage_key), content_type=doc.content_type)
    return out


def audit(a: AuditEntry) -> dict:
    return {"id": a.id, "at": a.created_at.isoformat(), "user": a.user_name, "role": a.role, "action": a.action,
            "entity": a.entity, "entity_id": a.entity_id, "detail": a.detail}
