"""One queue for every problem. Each has a code, a severity and a key that prevents duplicates."""
from datetime import datetime, timezone

from sqlalchemy import select

from ..context import Ctx
from ..errors import not_found
from ..models import ExceptionItem

CATALOGUE = {
    "DUPLICATE_PO": ("high", "Possible duplicate order"),
    "STOCK_SHORT": ("high", "Not enough stock to allocate"),
    "INJECTION_SUSPECT": ("high", "Document contains instructions"),
    "DISPATCH_LATE": ("high", "Promised date passed, not dispatched"),
    "APPROVAL_NEEDED": ("medium", "Order above approval limit"),
    "PRICE_MISMATCH": ("medium", "Price differs from price list"),
    "UNKNOWN_SKU": ("medium", "Item not in product list"),
    "IMPORT_CONFLICT": ("medium", "Stock sheet differs from ledger"),
    "LOW_STOCK": ("medium", "Below reorder level"),
    "LOW_CONFIDENCE": ("low", "Document needs checking"),
    "EXTRACTION_FAILED": ("medium", "Document could not be read"),
}
SEV_RANK = {"high": 0, "medium": 1, "low": 2}
# open exceptions of these codes stop an order from being confirmed
BLOCKS_CONFIRM = {"DUPLICATE_PO", "INJECTION_SUSPECT", "UNKNOWN_SKU", "PRICE_MISMATCH"}


def raise_exc(ctx: Ctx, code: str, key: str, ref_type: str, ref_id: int | None, detail: str, data: dict | None = None) -> ExceptionItem:
    db = ctx.db
    open_ = db.scalars(select(ExceptionItem).where(ExceptionItem.key == key, ExceptionItem.status == "open")).first()
    if open_:
        open_.detail, open_.data = detail, data if data is not None else open_.data
        return open_
    # a person already dealt with it: it comes back only after the condition has cleared once
    handled = db.scalars(select(ExceptionItem).where(ExceptionItem.key == key, ExceptionItem.status == "resolved",
                                                     ExceptionItem.resolved_by != "System", ExceptionItem.cleared.is_(False))).first()
    if handled:
        return handled
    sev, title = CATALOGUE[code]
    e = ExceptionItem(company_id=ctx.company_id, key=key, code=code, severity=sev, title=title, detail=detail,
                      ref_type=ref_type, ref_id=ref_id, data=data)
    db.add(e)
    db.flush()
    ctx.audit("exception.raise", "exception", e.id, f"{code} on {ref_type} {ref_id}", auto=True)
    return e


def resolve(ctx: Ctx, exc_id: int, note: str, system: bool = False) -> ExceptionItem:
    e = ctx.db.get(ExceptionItem, exc_id)
    if not e:
        raise not_found("Exception")
    if e.status != "open":
        return e
    if not system:
        ctx.require("exception.resolve")
        if e.code in BLOCKS_CONFIRM:
            ctx.require("exception.override")
    e.status, e.resolved_at = "resolved", datetime.now(timezone.utc)
    e.resolved_by, e.resolution_note = ("System" if system else ctx.user_name), note
    ctx.audit("exception.resolve", "exception", e.id, f"{e.code}: {note}", auto=system)
    return e


def resolve_key(ctx: Ctx, key: str, note: str) -> None:
    for e in ctx.db.scalars(select(ExceptionItem).where(ExceptionItem.key == key)).all():
        if e.status == "open":
            resolve(ctx, e.id, note, system=True)
        else:
            e.cleared = True


def open_for(ctx: Ctx, ref_type: str, ref_id: int) -> list[ExceptionItem]:
    return list(ctx.db.scalars(select(ExceptionItem).where(ExceptionItem.ref_type == ref_type, ExceptionItem.ref_id == ref_id,
                                                          ExceptionItem.status == "open")).all())


def list_open(ctx: Ctx) -> list[ExceptionItem]:
    rows = ctx.db.scalars(select(ExceptionItem).where(ExceptionItem.status == "open")).all()
    return sorted(rows, key=lambda e: (SEV_RANK[e.severity], e.created_at))
