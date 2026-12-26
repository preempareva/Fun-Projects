"""Orders: state machine, duplicates, price checks, approvals and stock reservations."""
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

from sqlalchemy import func, select

from ..context import Ctx
from ..errors import AppError, conflict, invalid, not_found
from ..models import Customer, Order, OrderEvent, OrderLine, Product, Reservation, StockMovement, User
from . import exceptions as X
from . import inventory as INV
from .masters import dec, norm

FLOW: dict[str, list[str]] = {
    "Draft": ["Needs Review", "Confirmed", "On Hold", "Cancelled"],
    "Needs Review": ["Confirmed", "Draft", "On Hold", "Cancelled"],
    "Confirmed": ["Allocated", "On Hold", "Cancelled"],
    "Backordered": ["Allocated", "On Hold", "Cancelled"],
    "Allocated": ["Picking", "On Hold", "Cancelled"],
    "Picking": ["Packed", "On Hold", "Cancelled"],
    "Packed": ["Dispatched", "On Hold", "Cancelled"],
    "Dispatched": ["Delivered"],
    "Delivered": ["Closed"],
    "On Hold": ["Resume", "Cancelled"],
    "Closed": [],
    "Cancelled": [],
}
OPEN = {"Draft", "Needs Review", "Confirmed", "Backordered", "Allocated", "Picking", "Packed", "Dispatched", "On Hold"}
CERTAINTY = {
    "verbal": "Staff-reported verbal acceptance",
    "document": "Human reviewed",
    "customer": "Customer-confirmed",
    "manager": "Manager-approved commitment",
}


def money(v: Decimal) -> str:
    """Indian grouping: 2,04,240."""
    n = int(round(v))
    s = str(abs(n))
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        parts = []
        while len(head) > 2:
            parts.insert(0, head[-2:])
            head = head[:-2]
        if head:
            parts.insert(0, head)
        s = ",".join(parts) + "," + tail
    return ("-" if n < 0 else "") + "₹" + s


def day(d: date | None) -> str:
    """24 Dec 2026: how people read a date (ISO dates stay in the API fields)."""
    return f"{d.day} {d:%b %Y}" if d else ""


def total(o: Order) -> Decimal:
    return sum((l.qty * l.price for l in o.lines), Decimal(0))


def get(ctx: Ctx, order_id: int, lock: bool = False) -> Order:
    q = select(Order).where(Order.id == order_id)
    if lock:
        q = q.with_for_update()
    o = ctx.db.scalars(q).first()
    if not o:
        raise not_found("Order")
    return o


def _event(ctx: Ctx, o: Order, frm: str | None, to: str, note: str) -> None:
    ctx.db.add(OrderEvent(company_id=ctx.company_id, order_id=o.id, from_status=frm, to_status=to, by_user=ctx.user_id, by_name=ctx.user_name, note=note))


def _set_status(ctx: Ctx, o: Order, to: str, note: str = "") -> None:
    frm, o.status = o.status, to
    o.version += 1
    o.updated_at = datetime.now(timezone.utc)
    _event(ctx, o, frm, to, note)
    ctx.audit("order.status", "order", o.number, f"{frm} to {to}" + (f" ({note})" if note else ""))


def _clean_lines(ctx: Ctx, lines: list[dict]) -> list[dict]:
    out = []
    products = {p.id: p for p in ctx.db.scalars(select(Product)).all()}
    for l in lines:
        qty = dec(l.get("qty"), "Quantity")
        pid = l.get("product_id") or None
        if pid is not None and int(pid) not in products:
            raise invalid("Unknown product on a line")
        if not qty or (pid is None and not (l.get("text") or "").strip()):
            continue
        price = l.get("price")
        price = products[int(pid)].price if (price is None or str(price) == "") and pid else dec(price, "Price")
        out.append({"product_id": int(pid) if pid else None, "text": (l.get("text") or "")[:300], "qty": qty, "price": price or Decimal(0)})
    if not out:
        raise invalid("Add at least one line with a quantity")
    return out


def find_duplicates(ctx: Ctx, customer_id: int, po_number: str, lines: list[dict], exclude: int | None = None) -> list[dict]:
    out = []
    key = lambda ls: "|".join(sorted(f"{l['product_id']}x{Decimal(l['qty']).normalize()}" for l in ls if l.get("product_id")))
    mine = key(lines)
    since = datetime.now(timezone.utc) - timedelta(days=7)
    for o in ctx.db.scalars(select(Order).where(Order.customer_id == customer_id, Order.status != "Cancelled")).all():
        if o.id == exclude:
            continue
        if po_number and o.po_number and norm(o.po_number) == norm(po_number):
            out.append({"order": o, "reason": f"Same PO number {o.po_number}", "strength": "strong"})
        elif mine and o.created_at >= since and key([{"product_id": l.product_id, "qty": l.qty} for l in o.lines]) == mine:
            out.append({"order": o, "reason": "Same items and quantities within 7 days", "strength": "possible"})
    return out


def price_issues(ctx: Ctx, lines: list[dict]) -> list[dict]:
    tol = ctx.company.price_tolerance_pct / 100
    out = []
    for l in lines:
        if not l.get("product_id"):
            continue
        p = ctx.db.get(Product, l["product_id"])
        if not p or not p.price:
            continue
        diff = (Decimal(l["price"]) - p.price) / p.price
        if abs(diff) > tol:
            out.append({"product_id": p.id, "code": p.code, "price": Decimal(l["price"]), "list": p.price, "pct": round(diff * 100, 1)})
    return out


def _check_lines(ctx: Ctx, o: Order, lines: list[dict]) -> list[str]:
    warnings = []
    for e in ctx.db.scalars(select(X.ExceptionItem).where(X.ExceptionItem.key.like(f"PRICE:{o.id}:%"), X.ExceptionItem.status == "open")).all():
        X.resolve(ctx, e.id, "Lines changed", system=True)
    for p in price_issues(ctx, lines):
        warnings.append(f"{p['code']} at {p['price']} vs list {p['list']}")
        # the price is part of the key: clearing 130 does not clear a later edit to 1
        X.raise_exc(ctx, "PRICE_MISMATCH", f"PRICE:{o.id}:{p['product_id']}:{p['price'].normalize():f}", "order", o.id,
                    f"{p['code']} priced {p['price']}, list {p['list']} ({'+' if p['pct'] > 0 else ''}{p['pct']}%).")
    unknown = [l for l in lines if not l["product_id"]]
    if unknown:
        warnings.append(f"{len(unknown)} line(s) not matched to a product")
        X.raise_exc(ctx, "UNKNOWN_SKU", f"UNK:{o.id}", "order", o.id, ", ".join(f'"{l["text"]}"' for l in unknown) + " not in the product list.")
    else:
        X.resolve_key(ctx, f"UNK:{o.id}", "All lines matched")
    return warnings


def create(ctx: Ctx, customer_id: int, lines: list[dict], po_number: str = "", po_date: date | None = None, due_date: date | None = None,
           channel: str = "manual", source: str = "manual", document_id: int | None = None, certainty: str | None = None,
           notes: str = "") -> tuple[Order, list[str]]:
    ctx.require("order.create")
    cust = ctx.db.get(Customer, customer_id) if customer_id else None
    if not cust:
        raise invalid("Pick a customer")
    clean = _clean_lines(ctx, lines)
    if certainty is None:
        certainty = CERTAINTY["document"] if source == "document" else CERTAINTY["verbal"] if channel in ("phone", "walk-in") else CERTAINTY["customer"]
    o = Order(company_id=ctx.company_id, number=ctx.next_number("order", "SO"), customer_id=cust.id, po_number=(po_number or "").strip()[:80],
              po_date=po_date, due_date=due_date, channel=channel, source=source, document_id=document_id, certainty=certainty,
              notes=notes, created_by=ctx.user_id)
    o.lines = [OrderLine(company_id=ctx.company_id, position=i, product_id=l["product_id"], text=l["text"], qty=l["qty"], price=l["price"])
               for i, l in enumerate(clean, start=1)]
    ctx.db.add(o)
    ctx.db.flush()
    _event(ctx, o, None, "Draft", {"manual": "Entered by hand", "document": "Made from a checked document"}.get(source, f"Created from {source}"))
    ctx.audit("order.create", "order", o.number, f"{cust.name}, {len(clean)} lines, {money(total(o))}")
    warnings = []
    for d in find_duplicates(ctx, cust.id, o.po_number, clean, exclude=o.id):
        warnings.append(f"{d['reason']} ({d['order'].number})")
        X.raise_exc(ctx, "DUPLICATE_PO", f"DUP:{o.id}", "order", o.id,
                    f"{d['reason']} as {d['order'].number} ({money(total(d['order']))}, created {day(d['order'].created_at.date())}).",
                    {"other_id": d["order"].id, "other": d["order"].number, "strength": d["strength"]})
    warnings += _check_lines(ctx, o, clean)
    if warnings:
        _set_status(ctx, o, "Needs Review", "; ".join(warnings))
    return o, warnings


def update_lines(ctx: Ctx, order_id: int, lines: list[dict], expected_version: int | None = None) -> Order:
    ctx.require("order.create")
    o = get(ctx, order_id, lock=True)
    if expected_version is not None and o.version != expected_version:
        raise conflict("STALE", "Someone else changed this order. Reload it and try again.")
    if o.status not in ("Draft", "Needs Review"):
        raise conflict("BAD_MOVE", "Lines can change only before the order is confirmed.")
    clean = _clean_lines(ctx, lines)
    before = ", ".join(f"{l.product_id or l.text} x {l.qty.normalize():f}" for l in o.lines)
    o.lines = [OrderLine(company_id=ctx.company_id, position=i, product_id=l["product_id"], text=l["text"], qty=l["qty"], price=l["price"])
               for i, l in enumerate(clean, start=1)]
    o.version += 1
    ctx.db.flush()
    ctx.audit("order.edit", "order", o.number, f"was {before}")
    # edited lines can turn an order into a copy of another one, or stop it being one
    dups = find_duplicates(ctx, o.customer_id, o.po_number, clean, exclude=o.id)
    for d in dups:
        X.raise_exc(ctx, "DUPLICATE_PO", f"DUP:{o.id}", "order", o.id,
                    f"{d['reason']} as {d['order'].number} ({money(total(d['order']))}, created {day(d['order'].created_at.date())}).",
                    {"other_id": d["order"].id, "other": d["order"].number, "strength": d["strength"]})
    if not dups:
        X.resolve_key(ctx, f"DUP:{o.id}", "Lines changed; no longer matches another order")
    _check_lines(ctx, o, clean)
    return o


def _reserve(ctx: Ctx, o: Order) -> list[dict]:
    need: dict[int, Decimal] = {}
    for l in o.lines:
        if l.product_id:
            need[l.product_id] = need.get(l.product_id, Decimal(0)) + l.qty
    locked = INV.lock_products(ctx, list(need))
    short = []
    for pid, q in need.items():
        a = INV.available(ctx, locked[pid])
        if a < q:
            short.append({"product_id": pid, "code": locked[pid].code, "need": f"{q.normalize():f}", "available": f"{a.normalize():f}"})
    if short:
        return short
    for pid, q in need.items():
        ctx.db.add(Reservation(company_id=ctx.company_id, product_id=pid, order_id=o.id, qty=q))
    ctx.db.flush()
    for p in locked.values():
        INV.check_low(ctx, p)
    return []


def transition(ctx: Ctx, order_id: int, to: str, note: str = "", expected_version: int | None = None) -> dict:
    o = get(ctx, order_id, lock=True)
    if expected_version is not None and o.version != expected_version:
        raise conflict("STALE", "Someone else changed this order. Reload it and try again.")
    if to not in FLOW.get(o.status, []):
        raise conflict("BAD_MOVE", f"An order in {o.status} cannot go to {to}")
    ctx.require("order.cancel" if to == "Cancelled" else "order.move")
    if to == "Resume":
        back, o.hold_from = o.hold_from or "Draft", None
        _set_status(ctx, o, back, note or "Resumed")
        return {"order": o, "result": "resumed"}
    if to == "On Hold":
        o.hold_from = o.status
        _set_status(ctx, o, "On Hold", note)
        return {"order": o, "result": "held"}
    if to == "Cancelled":
        for r in ctx.db.scalars(select(Reservation).where(Reservation.order_id == o.id, Reservation.status == "active")).all():
            r.status = "released"
        _set_status(ctx, o, "Cancelled", note)
        for e in X.open_for(ctx, "order", o.id):
            X.resolve(ctx, e.id, "Order cancelled", system=True)
        return {"order": o, "result": "cancelled"}
    if to == "Confirmed":
        if any(l.product_id is None for l in o.lines):
            raise conflict("BLOCKED", "Match every line to a product before confirming")
        blocking = [e for e in X.open_for(ctx, "order", o.id) + (X.open_for(ctx, "document", o.document_id) if o.document_id else []) if e.code in X.BLOCKS_CONFIRM]
        if blocking:
            raise conflict("BLOCKED", "Clear these first: " + ", ".join(e.title for e in blocking))
        t = total(o)
        if t > ctx.company.approval_limit and not o.approved_by:
            if ctx.role not in ("owner", "manager"):
                # not an error: the request must be saved so a manager sees it
                X.raise_exc(ctx, "APPROVAL_NEEDED", f"APPROVE:{o.id}", "order", o.id,
                            f"{money(t)} is above the {money(ctx.company.approval_limit)} limit. A manager or the owner must approve.")
                ctx.audit("order.approval_requested", "order", o.number, money(t))
                return {"order": o, "result": "needs_approval"}
            if not _may_self_approve(ctx, o, note):
                X.raise_exc(ctx, "APPROVAL_NEEDED", f"APPROVE:{o.id}", "order", o.id,
                            f"{money(t)} is above the {money(ctx.company.approval_limit)} limit. {ctx.user_name} entered it, so another manager or the owner must approve.")
                ctx.audit("order.approval_requested", "order", o.number, f"{money(t)}; creator cannot approve own order")
                return {"order": o, "result": "needs_approval"}
            o.approved_by, o.certainty = ctx.user_id, CERTAINTY["manager"]
            X.resolve_key(ctx, f"APPROVE:{o.id}", f"Approved by {ctx.user_name}")
        if o.certainty == CERTAINTY["verbal"] and ctx.role != "operator":
            o.certainty = CERTAINTY["manager"]
        _set_status(ctx, o, "Confirmed", note)
        return {"order": o, "result": "confirmed"}
    if to == "Allocated":
        short = _reserve(ctx, o)
        if short:
            if o.status != "Backordered":
                _set_status(ctx, o, "Backordered", "Short: " + "; ".join(f"{s['code']} need {s['need']}, available {s['available']}" for s in short))
            X.raise_exc(ctx, "STOCK_SHORT", f"SHORT:{o.id}", "order", o.id,
                        "; ".join(f"{s['code']}: need {s['need']}, available {s['available']}" for s in short), {"short": short})
            return {"order": o, "result": "backordered", "short": short}
        X.resolve_key(ctx, f"SHORT:{o.id}", "Allocated")
        _set_status(ctx, o, "Allocated", note)
        return {"order": o, "result": "allocated"}
    if to == "Dispatched":
        for r in ctx.db.scalars(select(Reservation).where(Reservation.order_id == o.id, Reservation.status == "active")).all():
            INV.move(ctx, r.product_id, -r.qty, "dispatch", o.number)
            r.status = "consumed"
        _set_status(ctx, o, "Dispatched", note)
        X.resolve_key(ctx, f"LATE:{o.id}", "Dispatched")
        return {"order": o, "result": "dispatched"}
    _set_status(ctx, o, to, note)
    return {"order": o, "result": "moved"}


def _may_self_approve(ctx: Ctx, o: Order, reason: str) -> bool:
    """Four-eyes rule for orders above the limit (value before GST).
    The person who entered the order cannot approve it while another active manager or owner exists.
    A company with a single approver may, but only with a written reason, which goes in the audit log."""
    if o.created_by is None or o.created_by != ctx.user_id:
        return True
    others = ctx.db.scalar(select(func.count()).select_from(User).where(
        User.company_id == ctx.company_id, User.active.is_(True), User.role.in_(["owner", "manager"]), User.id != ctx.user_id))
    if others:
        return False
    if not (reason or "").strip():
        raise conflict("REASON_NEEDED", "You entered this order and you are the only approver. Write a reason in the note box to approve it yourself.")
    ctx.audit("order.self_approve", "order", o.number, f"{money(total(o))}; reason: {reason.strip()[:300]}")
    return True


def approve(ctx: Ctx, order_id: int, reason: str = "") -> dict:
    ctx.require("order.approve_large")
    o = get(ctx, order_id, lock=True)
    if not _may_self_approve(ctx, o, reason):
        raise conflict("SELF_APPROVAL", "You entered this order. Another manager or the owner must approve it.")
    o.approved_by, o.certainty = ctx.user_id, CERTAINTY["manager"]
    X.resolve_key(ctx, f"APPROVE:{o.id}", f"Approved by {ctx.user_name}")
    ctx.audit("order.approve", "order", o.number, money(total(o)))
    return transition(ctx, order_id, "Confirmed", reason.strip() or "Approved")


def next_steps(o: Order) -> list[str]:
    return [t for t in FLOW.get(o.status, []) if t not in ("Draft", "Needs Review")]


def scan_late(ctx: Ctx, today: date) -> None:
    for o in ctx.db.scalars(select(Order).where(Order.status.in_(["Confirmed", "Backordered", "Allocated", "Picking", "Packed"]))).all():
        key = f"LATE:{o.id}"
        if o.due_date and o.due_date < today:
            X.raise_exc(ctx, "DISPATCH_LATE", key, "order", o.id, f"{o.number} promised {day(o.due_date)}, still {o.status}.")
        else:
            X.resolve_key(ctx, key, "No longer late")
