"""Read-only views that turn the data into decisions: the buy list, late and due-soon orders,
a plain-words brief for the Today page, the first-run checklist and quick find. Nothing here writes."""
from datetime import date, timedelta
from decimal import Decimal
from urllib.parse import quote

from sqlalchemy import func, or_, select

from ..context import Ctx
from ..models import Customer, Document, ExceptionItem, Order, OrderEvent, Product, StockMovement
from . import inventory as INV
from . import orders as O

DISPATCH_PENDING = {"Confirmed", "Backordered", "Allocated", "Picking", "Packed"}
NOT_DISPATCHED = DISPATCH_PENDING | {"Draft", "Needs Review", "On Hold"}


def _n(v: Decimal) -> str:
    return format(Decimal(v).normalize(), "f") if v else "0"


def order_flags(o: Order, today: date) -> dict:
    """late: promised date passed and not dispatched; due_soon: promised within the next 2 days and not dispatched."""
    pending = o.status in NOT_DISPATCHED and o.due_date is not None
    late = bool(pending and o.due_date < today)
    return {"late": late, "due_soon": bool(pending and not late and o.due_date <= today + timedelta(days=2))}


def reorder_plan(ctx: Ctx) -> list[dict]:
    """projected = available - what backordered orders need (they hold no reservation).
    Below the reorder level, or below zero, means buy enough to reach twice the reorder level.
    'covered' = backordered orders are waiting but free stock already covers them."""
    waiting: dict[int, Decimal] = {}
    orders_for: dict[int, list[str]] = {}
    for o in ctx.db.scalars(select(Order).where(Order.status == "Backordered").order_by(Order.id)).all():
        for l in o.lines:
            if l.product_id:
                waiting[l.product_id] = waiting.get(l.product_id, Decimal(0)) + l.qty
                if o.number not in orders_for.setdefault(l.product_id, []):
                    orders_for[l.product_id].append(o.number)
    out = []
    for r in INV.levels(ctx):
        p: Product = r["product"]
        need, floor = waiting.get(p.id, Decimal(0)), p.reorder_level or Decimal(0)
        projected = r["available"] - need
        short = projected < floor or projected < 0
        status = "buy" if short else ("covered" if need > 0 else "ok")
        if status == "ok":
            continue
        out.append({"product_id": p.id, "code": p.code, "name": p.name, "unit": p.unit, "supplier": p.supplier,
                    "available": _n(r["available"]), "waiting": _n(need), "reorder_level": _n(floor), "projected": _n(projected),
                    "suggest": _n(floor * 2 - projected) if short else "0", "status": status, "orders": orders_for.get(p.id, []),
                    "_need": need, "_available": r["available"]})
    out.sort(key=lambda x: (x["status"] != "buy", -x["_need"], Decimal(x["projected"])))
    return out


def clean_rows(rows: list[dict]) -> list[dict]:
    return [{k: v for k, v in r.items() if not k.startswith("_")} for r in rows]


def _list3(items: list[str]) -> str:
    return ", ".join(items[:3]) + (f" and {len(items) - 3} more" if len(items) > 3 else "")


def _plural(n: int, one: str, many: str) -> str:
    return f"{n} {one if n == 1 else many}"


def brief(ctx: Ctx, today: date, plan: list[dict] | None = None) -> list[dict]:
    """Today in plain words, most urgent first. Each line has a severity, the text and where to act (href)."""
    out: list[dict] = []
    add = lambda sev, text, href: out.append({"sev": sev, "text": text, "href": href})
    names = dict(ctx.db.execute(select(Customer.id, Customer.name)).all())
    open_orders = ctx.db.scalars(select(Order).where(Order.status.in_(O.OPEN)).order_by(Order.id)).all()
    late = [o for o in open_orders if order_flags(o, today)["late"]]
    soon = [o for o in open_orders if order_flags(o, today)["due_soon"]]
    if late:
        add("high", f"{_plural(len(late), 'order is', 'orders are')} past the promised date: "
            + _list3([f"{o.number} ({names.get(o.customer_id, '?')}, due {O.day(o.due_date)}, {o.status})" for o in late]) + ".", "/orders?due=late")
    approvals = ctx.db.scalars(select(ExceptionItem).where(ExceptionItem.status == "open", ExceptionItem.code == "APPROVAL_NEEDED")).all()
    if approvals:
        nums = dict(ctx.db.execute(select(Order.id, Order.number).where(Order.id.in_([e.ref_id for e in approvals]))).all())
        add("high", f"{_plural(len(approvals), 'order waits', 'orders wait')} for a manager to approve: "
            + _list3([nums.get(e.ref_id, "?") for e in approvals]) + ".", "/exceptions")
    plan = reorder_plan(ctx) if plan is None else plan
    by_product = {r["product_id"]: r for r in plan}
    for o in open_orders:
        if o.status != "Backordered":
            continue
        gaps = []
        for pid in dict.fromkeys(l.product_id for l in o.lines if l.product_id):
            r = by_product.get(pid)
            if r:
                gap = r["_need"] - max(r["_available"], Decimal(0))
                if gap > 0:
                    gaps.append(f"{_n(gap)} {r['unit']} {r['code']}")
        if gaps:
            add("high", f"{o.number} waits for {', '.join(gaps)}. Receive goods to release it; the buy list says how much to order.", "/stock?buy=1")
        else:
            add("medium", f"Enough stock is free now for {o.number} (backordered). Open it and reserve again.", f"/orders/{o.id}")
    if soon:
        add("medium", f"{_plural(len(soon), 'order is', 'orders are')} due in the next 2 days and not dispatched: "
            + _list3([f"{o.number} ({o.status})" for o in soon]) + ".", "/orders?due=soon")
    docs = ctx.db.scalar(select(func.count()).select_from(Document).where(Document.status == "needs_review"))
    if docs:
        add("medium", f"{_plural(docs, 'purchase order waits', 'purchase orders wait')} to be checked in Inbox.", "/inbox")
    failed = ctx.db.scalar(select(func.count()).select_from(Document).where(Document.status == "failed"))
    if failed:
        add("medium", f"{_plural(failed, 'document', 'documents')} could not be read. Open it in Inbox and read it again.", "/inbox")
    other = [r for r in plan if r["status"] == "buy" and not r["_need"]]
    if other:
        add("medium", f"{_plural(len(other), 'product is', 'products are')} below the reorder level: "
            + _list3([f"{r['code']} (buy {r['suggest']})" for r in other]) + ".", "/stock?buy=1")
    since = ctx.db.execute(select(OrderEvent.to_status, func.count()).where(func.date(OrderEvent.created_at) == today)
                           .group_by(OrderEvent.to_status)).all()
    moved = dict(since)
    if moved.get("Draft") or moved.get("Dispatched"):
        add("ok", f"So far today: {_plural(moved.get('Draft', 0), 'order', 'orders')} created, {moved.get('Dispatched', 0)} dispatched.", "/orders")
    if not any(x["sev"] != "ok" for x in out):
        out.insert(0, {"sev": "ok", "text": f"Nothing needs you. All {len(open_orders)} open orders are on track." if open_orders else "Nothing needs you right now.", "href": "/orders"})
    return out


def setup_steps(ctx: Ctx) -> list[dict]:
    count = lambda m: ctx.db.scalar(select(func.count()).select_from(m))
    has_orders = count(Order) > 0 or count(Document) > 0
    return [
        {"key": "products", "label": "Add your products (Stock, import a spreadsheet)", "done": count(Product) > 0, "href": "/stock"},
        {"key": "customers", "label": "Add your customers", "done": count(Customer) > 0, "href": "/customers"},
        {"key": "stock", "label": "Enter opening stock (Stock, import a stock count)", "done": count(StockMovement) > 0, "href": "/stock"},
        {"key": "order", "label": "Create a first order, or paste a purchase order into Inbox", "done": has_orders, "href": "/inbox"},
    ]


def search(ctx: Ctx, q: str, limit: int = 12) -> list[dict]:
    """Orders (number, PO, customer), customers (name, city, GSTIN, phone), products (code, name) and documents.
    Every word must match somewhere in the row; exact order numbers, PO numbers and product codes come first."""
    words = [w for w in q.strip().lower().split() if w][:6]
    if not words:
        return []
    ql = q.strip().lower()
    out: list[tuple[int, int, dict]] = []

    def every(*cols):
        return [or_(*[c.ilike(f"%{w}%") for c in cols]) for w in words]

    for o, cname in ctx.db.execute(select(Order, Customer.name).join(Customer, Customer.id == Order.customer_id)
                                   .where(*every(Order.number, Order.po_number, Customer.name)).order_by(Order.id.desc()).limit(limit)).all():
        exact = o.number.lower() == ql or (o.po_number or "").lower() == ql
        out.append((0 if exact else 1, 0, {"type": "order", "id": o.id, "label": f"{o.number} · {cname}",
                                           "sub": f"{o.status} · {O.money(O.total(o))}" + (f" · due {O.day(o.due_date)}" if o.due_date else ""),
                                           "href": f"/orders/{o.id}"}))
    for c in ctx.db.scalars(select(Customer).where(*every(Customer.name, Customer.city, func.coalesce(Customer.gstin, ""), Customer.phone)).limit(limit)).all():
        out.append((0 if c.name.lower() == ql else 1, 1, {"type": "customer", "id": c.id, "label": c.name,
                                                          "sub": " · ".join(x for x in [c.city, c.gstin or ""] if x), "href": f"/orders?q={quote(c.name)}"}))
    for p in ctx.db.scalars(select(Product).where(*every(Product.code, Product.name, Product.supplier)).limit(limit)).all():
        lv = {"available": INV.available(ctx, p)}
        out.append((0 if p.code.lower() == ql else 1, 2, {"type": "product", "id": p.id, "label": f"{p.code} · {p.name}",
                                                          "sub": f"available {_n(lv['available'])} {p.unit}" if lv else p.unit, "href": f"/stock?p={p.id}"}))
    for d in ctx.db.scalars(select(Document).where(*every(Document.name, Document.number)).order_by(Document.id.desc()).limit(limit)).all():
        out.append((0 if d.number.lower() == ql else 1, 3, {"type": "document", "id": d.id, "label": f"{d.number} · {d.name}",
                                                            "sub": d.status.replace("_", " "), "href": f"/inbox/{d.id}"}))
    out.sort(key=lambda t: (t[0], t[1]))
    return [r for _, _, r in out[:limit]]
