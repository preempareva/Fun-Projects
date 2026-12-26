"""Stock is a ledger of movements. Available to promise = on hand - active reservations - blocked."""
from decimal import Decimal

from sqlalchemy import func, select
from sqlalchemy.exc import DBAPIError

from ..context import Ctx
from ..errors import AppError, invalid, not_found
from ..models import Product, Reservation, StockMovement
from . import exceptions as X
from .masters import dec, norm

MOVE_TYPES = {"opening": "Opening stock", "receipt": "Goods received", "dispatch": "Dispatched", "adjustment": "Adjustment", "return": "Customer return"}


def on_hand(ctx: Ctx, product_id: int) -> Decimal:
    return ctx.db.scalar(select(func.coalesce(func.sum(StockMovement.qty), 0)).where(StockMovement.product_id == product_id))


def reserved(ctx: Ctx, product_id: int) -> Decimal:
    return ctx.db.scalar(select(func.coalesce(func.sum(Reservation.qty), 0)).where(Reservation.product_id == product_id, Reservation.status == "active"))


def available(ctx: Ctx, p: Product) -> Decimal:
    return on_hand(ctx, p.id) - reserved(ctx, p.id) - p.blocked


def levels(ctx: Ctx) -> list[dict]:
    """All products with their numbers in three queries, not one per product."""
    oh = dict(ctx.db.execute(select(StockMovement.product_id, func.sum(StockMovement.qty)).group_by(StockMovement.product_id)).all())
    rs = dict(ctx.db.execute(select(Reservation.product_id, func.sum(Reservation.qty)).where(Reservation.status == "active").group_by(Reservation.product_id)).all())
    out = []
    for p in ctx.db.scalars(select(Product).order_by(Product.code)).all():
        h, r = oh.get(p.id, Decimal(0)), rs.get(p.id, Decimal(0))
        out.append({"product": p, "on_hand": h, "reserved": r, "blocked": p.blocked, "available": h - r - p.blocked})
    return out


def lock_products(ctx: Ctx, ids: list[int]) -> dict[int, Product]:
    """Row locks in id order, so two transactions never deadlock and never both take the last stock."""
    rows = ctx.db.scalars(select(Product).where(Product.id.in_(sorted(set(ids)))).order_by(Product.id).with_for_update()).all()
    return {p.id: p for p in rows}


def move(ctx: Ctx, product_id: int, qty: object, type_: str, ref: str = "", note: str = "") -> StockMovement:
    q = Decimal(str(qty))
    if type_ not in MOVE_TYPES:
        raise invalid("Unknown movement type")
    if q == 0:
        raise invalid("Quantity must not be 0")
    # receipts and returns only add stock; taking stock out needs an adjustment (stock.adjust + a reason)
    if type_ in ("receipt", "return") and q < 0:
        raise invalid("Goods received and customer returns must be more than 0. To remove stock, use an adjustment.")
    if type_ == "adjustment":
        ctx.require("stock.adjust")
        if not note.strip():
            raise invalid("An adjustment needs a reason")
    p = lock_products(ctx, [product_id]).get(product_id)
    if not p:
        raise not_found("Product")
    if on_hand(ctx, p.id) + q < 0:
        raise AppError("NEGATIVE_STOCK", f"This would take {p.code} below zero on hand", 409)
    m = StockMovement(company_id=ctx.company_id, product_id=p.id, qty=q, type=type_, ref=ref[:80], note=note, created_by=ctx.user_id)
    ctx.db.add(m)
    try:
        ctx.db.flush()
    except DBAPIError as e:  # the database trigger is the last line of defence
        if "below zero" in str(e.orig):
            raise AppError("NEGATIVE_STOCK", f"This would take {p.code} below zero on hand", 409)
        raise
    ctx.audit(f"stock.{type_}", "product", p.id, f"{'+' if q > 0 else ''}{q} {p.code}" + (f" ref {ref}" if ref else "") + (f" ({note})" if note else ""))
    check_low(ctx, p)
    return m


def set_blocked(ctx: Ctx, product_id: int, qty: object, note: str) -> Product:
    ctx.require("stock.adjust")
    p = lock_products(ctx, [product_id]).get(product_id)
    if not p:
        raise not_found("Product")
    before, p.blocked = p.blocked, dec(qty, "Blocked quantity")
    ctx.audit("stock.block", "product", p.id, f"blocked {before} to {p.blocked}" + (f" ({note})" if note else ""))
    check_low(ctx, p)
    return p


def check_low(ctx: Ctx, p: Product) -> None:
    key = f"LOW:{p.id}"
    a = available(ctx, p)
    if p.reorder_level and a < p.reorder_level:
        X.raise_exc(ctx, "LOW_STOCK", key, "product", p.id, f"{p.code} available {a.normalize():f}, reorder level {p.reorder_level.normalize():f}.")
    else:
        X.resolve_key(ctx, key, "Back above reorder level")


def import_count(ctx: Ctx, rows: list[dict]) -> dict:
    """A stock count never overwrites the ledger: first counts become opening stock, differences become exceptions."""
    ctx.require("stock.import")
    res = {"opening": 0, "same": 0, "conflicts": 0, "unknown": []}
    products = {norm(p.code): p for p in ctx.db.scalars(select(Product)).all()}
    for r in rows:
        code = r.get("code") or r.get("sku") or r.get("itemcode") or ""
        raw = (r.get("qty") or r.get("quantity") or r.get("stock") or r.get("onhand") or "").replace(",", "")
        p = products.get(norm(code))
        if not p:
            if code:
                res["unknown"].append(code)
            continue
        try:
            q = Decimal(raw)
        except Exception:
            continue
        has_moves = ctx.db.scalar(select(func.count()).select_from(StockMovement).where(StockMovement.product_id == p.id))
        cur = on_hand(ctx, p.id)
        if not has_moves:
            if q:
                move(ctx, p.id, q, "opening", "import")
            res["opening"] += 1
        elif cur == q:
            res["same"] += 1
        else:
            res["conflicts"] += 1
            X.raise_exc(ctx, "IMPORT_CONFLICT", f"IMPORT:{p.id}", "product", p.id,
                        f"{p.code}: sheet says {q.normalize():f}, ledger says {cur.normalize():f}. The ledger was not changed.",
                        {"sheet": str(q), "ledger": str(cur)})
    ctx.audit("stock.import", "stock", "", f"{res['opening']} opening, {res['same']} matched, {res['conflicts']} conflicts, {len(res['unknown'])} unknown")
    return res


def resolve_import_conflict(ctx: Ctx, exc_id: int, accept: bool):
    from ..models import ExceptionItem
    ctx.require("stock.adjust")  # either answer settles what the stock really is: a manager's call
    e = ctx.db.get(ExceptionItem, exc_id)
    if not e or e.code != "IMPORT_CONFLICT" or e.status != "open":
        raise invalid("Not an open stock count conflict")
    if accept:
        sheet = Decimal(e.data["sheet"])
        diff = sheet - on_hand(ctx, e.ref_id)
        if diff:
            move(ctx, e.ref_id, diff, "adjustment", f"X-{e.id}", "Stock count from import")
        return X.resolve(ctx, e.id, f"Adjusted to the counted {sheet.normalize():f}")
    return X.resolve(ctx, e.id, "Kept the ledger figure")
