"""Customers and products, and CSV import for both."""
import csv
import io
import re
from decimal import Decimal, InvalidOperation

from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError

from ..context import Ctx
from ..errors import conflict, invalid, not_found
from ..models import Customer, Product

GSTIN_RE = re.compile(r"^\d{2}[A-Z]{5}\d{4}[A-Z][A-Z\d]Z[A-Z\d]$")


def norm(v: object) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(v or "").upper())


def dec(v: object, field: str, allow_none: bool = False) -> Decimal | None:
    if v is None or str(v).strip() == "":
        if allow_none:
            return None
        return Decimal("0")
    try:
        d = Decimal(str(v).replace(",", "").strip())
    except InvalidOperation:
        raise invalid(f"{field} must be a number")
    if d < 0:
        raise invalid(f"{field} cannot be negative")
    return d


def _check_gstin(ctx: Ctx, gstin: str, exclude: int | None = None) -> str | None:
    g = (gstin or "").strip().upper() or None
    if g and not GSTIN_RE.match(g):
        raise invalid(f"{g} is not a valid GSTIN (15 characters, like 27AAACA1111A1Z1)")
    if g and ctx.db.scalar(select(func.count()).select_from(Customer).where(Customer.gstin == g, Customer.id != (exclude or 0))):
        raise invalid(f"A customer with GSTIN {g} already exists")
    return g


def _same_name(ctx: Ctx, name: str, exclude: int | None = None) -> Customer | None:
    key = norm(name)
    return next((c for c in ctx.db.scalars(select(Customer)).all() if c.id != exclude and norm(c.name) == key), None)


def add_customer(ctx: Ctx, name: str, gstin: str = "", city: str = "", phone: str = "", credit_days: int = 0, aliases: list[str] | None = None,
                 allow_duplicate_name: bool = False) -> Customer:
    ctx.require("masters.edit")
    name = (name or "").strip()
    if not name:
        raise invalid("Customer needs a name")
    g = _check_gstin(ctx, gstin)
    # two customers with one name make document matching guess; the person must say it is on purpose
    if not allow_duplicate_name and (same := _same_name(ctx, name)):
        raise conflict("DUPLICATE_NAME", f'A customer named "{same.name}" already exists ({same.city or "no city"}'
                       f'{", GSTIN " + same.gstin if same.gstin else ""}). Add anyway only if it is a different business.')
    c = Customer(company_id=ctx.company_id, name=name, gstin=g, city=city.strip(), phone=phone.strip(),
                 credit_days=int(credit_days or 0), aliases=[a.strip() for a in (aliases or []) if a.strip()])
    ctx.db.add(c)
    ctx.db.flush()
    ctx.audit("customer.create", "customer", c.id, name)
    return c


def add_product(ctx: Ctx, code: str, name: str, unit: str = "pcs", price: object = 0, cost: object = None,
                reorder_level: object = 0, supplier: str = "") -> Product:
    ctx.require("masters.edit")
    code, name = (code or "").strip().upper(), (name or "").strip()
    if not code or not name:
        raise invalid("Product needs a code and a name")
    if ctx.db.scalar(select(func.count()).select_from(Product).where(Product.code == code)):
        raise invalid(f"Code {code} already exists")
    p = Product(company_id=ctx.company_id, code=code, name=name, unit=(unit or "pcs").strip(), price=dec(price, "Price"),
                cost=dec(cost, "Cost", allow_none=True), reorder_level=dec(reorder_level, "Reorder level"), supplier=supplier.strip())
    ctx.db.add(p)
    ctx.db.flush()
    ctx.audit("product.create", "product", p.id, f"{code} {name}")
    return p


def _apply(ctx: Ctx, obj: object, kind: str, ref: object, changes: dict) -> object:
    """Set only the fields that really changed and write one audit line listing them as old -> new."""
    done = []
    show = lambda v: "-" if v in (None, "", []) else f"{v.normalize():f}" if isinstance(v, Decimal) else ", ".join(v) if isinstance(v, list) else str(v)
    for field, new in changes.items():
        old = getattr(obj, field)
        if new == old:
            continue
        setattr(obj, field, new)
        done.append(f"{field}: {show(old)} -> {show(new)}")
    if done:
        ctx.db.flush()
        ctx.audit(f"{kind}.edit", kind, ref, "; ".join(done)[:1000])
    return obj


def update_customer(ctx: Ctx, customer_id: int, fields: dict, allow_duplicate_name: bool = False) -> Customer:
    ctx.require("masters.edit")
    c = ctx.db.get(Customer, customer_id)
    if not c:
        raise not_found("Customer")
    ch: dict = {}
    if fields.get("name") is not None:
        name = fields["name"].strip()
        if not name:
            raise invalid("Customer needs a name")
        if name != c.name and not allow_duplicate_name and (same := _same_name(ctx, name, exclude=c.id)):
            raise conflict("DUPLICATE_NAME", f'A customer named "{same.name}" already exists. Save anyway only if it is a different business.')
        ch["name"] = name
    if fields.get("gstin") is not None:
        ch["gstin"] = _check_gstin(ctx, fields["gstin"], exclude=c.id)
    for f in ("city", "phone"):
        if fields.get(f) is not None:
            ch[f] = fields[f].strip()
    if fields.get("credit_days") is not None:
        ch["credit_days"] = int(fields["credit_days"])
    if fields.get("aliases") is not None:
        ch["aliases"] = [a.strip() for a in fields["aliases"] if a.strip()]
    return _apply(ctx, c, "customer", c.id, ch)


def update_product(ctx: Ctx, product_id: int, fields: dict) -> Product:
    """The code stays fixed: orders, documents and stock sheets refer to it."""
    ctx.require("masters.edit")
    p = ctx.db.get(Product, product_id)
    if not p:
        raise not_found("Product")
    ch: dict = {}
    for f in ("name", "unit", "supplier"):
        if fields.get(f) is not None:
            v = fields[f].strip()
            if f in ("name", "unit") and not v:
                raise invalid(f"Product needs a {f}")
            ch[f] = v
    if fields.get("price") is not None:
        ch["price"] = dec(fields["price"], "Price")
    if fields.get("cost") is not None:
        ch["cost"] = dec(fields["cost"], "Cost", allow_none=True)
    if fields.get("reorder_level") is not None:
        ch["reorder_level"] = dec(fields["reorder_level"], "Reorder level")
    return _apply(ctx, p, "product", p.id, ch)


def parse_csv(raw: str) -> list[dict[str, str]]:
    rows = list(csv.reader(io.StringIO(raw.lstrip("\ufeff"))))
    rows = [r for r in rows if any(c.strip() for c in r)]
    if not rows:
        return []
    head = [re.sub(r"[^a-z]", "", h.lower()) for h in rows[0]]
    return [{h: (r[i].strip() if i < len(r) else "") for i, h in enumerate(head)} for r in rows[1:]]


def pick(row: dict, *names: str) -> str:
    for n in names:
        if row.get(n):
            return row[n]
    return ""


def import_rows(ctx: Ctx, kind: str, rows: list[dict]) -> dict:
    """Each row in its own savepoint: one bad row is reported, the rest still import."""
    added, skipped = 0, []
    for i, r in enumerate(rows, start=2):
        sp = ctx.db.begin_nested()
        try:
            if kind == "customers":
                add_customer(ctx, pick(r, "name", "customer", "customername"), pick(r, "gstin", "gst", "gstno"), pick(r, "city"),
                             pick(r, "phone", "mobile"), int(pick(r, "creditdays", "credit") or 0),
                             [a for a in re.split(r"[;|]", pick(r, "aliases", "alias"))])
            else:
                add_product(ctx, pick(r, "code", "sku", "itemcode"), pick(r, "name", "item", "description"), pick(r, "unit", "uom") or "pcs",
                            pick(r, "price", "rate", "sellingprice"), pick(r, "cost", "costprice") or None,
                            pick(r, "reorder", "reorderlevel", "min"), pick(r, "supplier", "vendor"))
            sp.commit()
            added += 1
        except Exception as e:  # report and continue
            sp.rollback()
            skipped.append(f"row {i}: {getattr(e, 'message', None) or e.__class__.__name__}")
    ctx.audit(f"{kind}.import", kind, "", f"{added} added, {len(skipped)} skipped")
    return {"added": added, "skipped": skipped}
