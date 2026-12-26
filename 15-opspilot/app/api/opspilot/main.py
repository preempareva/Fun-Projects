"""HTTP API. Run: uvicorn opspilot.main:app --port 8000 (the web app proxies /api to it)."""
import logging
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Iterator
from datetime import date, timedelta
from typing import Annotated, Any

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from . import views as V
from . import worker
from .config import settings
from .context import Ctx
from .db import bind_tenant, new_session
from .errors import AppError, forbidden, invalid, not_found
from .models import AuditEntry, Customer, Document, ExceptionItem, Order, Product, User
from .modules import auth as A
from .modules import documents as D
from .modules import exceptions as X
from .modules import insights as IN
from .modules import inventory as INV
from .modules import masters as MS
from .modules import orders as O
from .security import PERMS, can, make_token, read_token

log = logging.getLogger("opspilot.api")
COOKIE = "ops_session"
if settings().env != "development" and (settings().jwt_secret.startswith("dev-only") or len(settings().jwt_secret) < 32):
    raise RuntimeError("Set OPSPILOT_JWT_SECRET to a long random value outside development")
app = FastAPI(title="OpsPilot API", version="0.1.0", docs_url="/api/docs", openapi_url="/api/openapi.json")


# ---------- errors and request ids ----------

def _err(request: Request, status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    rid = getattr(request.state, "request_id", "")
    return JSONResponse({"error": {"code": code, "message": message, "details": details, "request_id": rid}}, status_code=status)


@app.exception_handler(AppError)
async def app_error(request: Request, e: AppError):
    return _err(request, e.status, e.code, e.message, e.details)


@app.exception_handler(RequestValidationError)
async def validation_error(request: Request, e: RequestValidationError):
    first = e.errors()[0] if e.errors() else {}
    field = ".".join(str(x) for x in first.get("loc", [])[1:])
    return _err(request, 422, "INVALID", f"{field}: {first.get('msg', 'invalid')}" if field else "Invalid request",
                [{"field": ".".join(str(x) for x in er.get("loc", [])[1:]), "message": er.get("msg")} for er in e.errors()])


@app.exception_handler(Exception)
async def unexpected(request: Request, e: Exception):
    log.exception("unhandled error")
    return _err(request, 500, "INTERNAL", "Something went wrong on our side. It has been logged.")


@app.middleware("http")
async def request_id(request: Request, call_next):
    request.state.request_id = request.headers.get("x-request-id", "")[:40] or uuid.uuid4().hex[:16]
    # state-changing calls must come from our own web app (a plain cross-site form cannot set this header)
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/") and request.headers.get("x-opspilot") != "1":
        return _err(request, 403, "FORBIDDEN", "Missing X-OpsPilot header")
    response = await call_next(request)
    response.headers["x-request-id"] = request.state.request_id
    response.headers["cache-control"] = "no-store"
    return response


# ---------- sessions ----------

def get_db() -> Iterator[Session]:
    db = new_session()
    try:
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def get_ctx(request: Request) -> Iterator[Ctx]:
    claims = read_token(request.cookies.get(COOKIE, ""))
    if not claims:
        raise AppError("UNAUTHENTICATED", "Sign in to continue", 401)
    db = new_session()
    try:
        bind_tenant(db, int(claims["cid"]))
        u = db.get(User, int(claims["sub"]))
        if not u or not u.active or u.token_version != claims.get("tv"):
            raise AppError("UNAUTHENTICATED", "Your session ended. Sign in again.", 401)
        yield Ctx(db=db, company_id=u.company_id, user_id=u.id, user_name=u.name, role=u.role, request_id=request.state.request_id)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


# commit happens before the response is sent, so a 200 always means the data is saved
DB = Annotated[Session, Depends(get_db, scope="function")]
C = Annotated[Ctx, Depends(get_ctx, scope="function")]


def _set_cookie(resp: Response, u_id: int, cid: int, tv: int) -> None:
    resp.set_cookie(COOKIE, make_token(u_id, cid, tv), httponly=True, samesite="lax", secure=settings().cookie_secure,
                    max_age=settings().session_hours * 3600, path="/")


_attempts: dict[str, deque] = defaultdict(deque)


def _throttle(key: str, limit: int = 10, window: float = 900, record: bool = True) -> None:
    q, now = _attempts[key], time.monotonic()
    while q and now - q[0] > window:
        q.popleft()
    if len(q) >= limit:
        raise AppError("TOO_MANY", "Too many attempts. Wait 15 minutes and try again.", 429)
    if record:
        q.append(now)
    elif not q:
        _attempts.pop(key, None)


def _client_ip(request: Request) -> str:
    peer = request.client.host if request.client else ""
    # the web server (web/server.mjs) proxies /api from this machine and overwrites X-Forwarded-For with
    # the socket address. Only then is the header trusted, and only its right-most hop: anything to the
    # left of it was written by the client and can be made up.
    if peer in {"127.0.0.1", "::1"}:
        fwd = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        if fwd:
            return fwd
    return peer


def _me(ctx: Ctx) -> dict:
    c = ctx.company
    return {"user": {"id": ctx.user_id, "name": ctx.user_name, "role": ctx.role},
            "company": {"id": c.id, "name": c.name, "city": c.city, "approval_limit": V.d(c.approval_limit),
                        "price_tolerance_pct": V.d(c.price_tolerance_pct), "auto_confidence": V.d(c.auto_confidence),
                        "review_confidence": V.d(c.review_confidence)},
            "can": sorted(a for a in PERMS if can(ctx.role, a))}


class SignupIn(BaseModel):
    company: str = Field(max_length=200)
    city: str = Field("", max_length=100)
    name: str = Field(max_length=120)
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


@app.get("/api/health")
def health(db: DB):
    db.execute(select(1))
    return {"ok": True}


@app.post("/api/auth/signup")
def signup(body: SignupIn, request: Request, response: Response, db: DB):
    _throttle(f"signup:{_client_ip(request)}", limit=5, window=3600)
    u = A.signup(db, body.company, body.city, body.name, body.email, body.password)
    _set_cookie(response, u.id, u.company_id, u.token_version)
    return {"ok": True}


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: DB):
    # only failures count; keyed by email and address so a stranger cannot lock someone else out
    ip = _client_ip(request)
    keys = [(f"login:{body.email.strip().lower()}:{ip}", 10), (f"login-ip:{ip}", 100)]
    for k, n in keys:
        _throttle(k, limit=n, record=False)
    try:
        row = A.login(db, body.email, body.password)
    except AppError:
        for k, n in keys:
            _throttle(k, limit=n + 1)
        raise
    _set_cookie(response, row["id"], row["company_id"], row["token_version"])
    return {"ok": True}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    # bump the token version so a copied token stops working too, not just this browser's cookie
    claims = read_token(request.cookies.get(COOKIE, ""))
    if claims:
        db = new_session()
        try:
            bind_tenant(db, int(claims["cid"]))
            u = db.get(User, int(claims["sub"]))
            if u and u.token_version == claims.get("tv"):
                u.token_version += 1
                db.commit()
        finally:
            db.close()
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(ctx: C):
    return _me(ctx)


class PasswordIn(BaseModel):
    old: str = Field(max_length=200)
    new: str = Field(max_length=200)


@app.post("/api/me/password")
def change_password(body: PasswordIn, ctx: C, response: Response):
    A.change_password(ctx, body.old, body.new)
    u = ctx.db.get(User, ctx.user_id)
    _set_cookie(response, u.id, u.company_id, u.token_version)
    return {"ok": True}


# ---------- company and users ----------

class SettingsIn(BaseModel):
    approval_limit: str | None = None
    price_tolerance_pct: str | None = None


@app.patch("/api/company")
def update_company(body: SettingsIn, ctx: C):
    ctx.require("settings")
    c = ctx.company
    if body.approval_limit is not None:
        c.approval_limit = MS.dec(body.approval_limit, "Approval limit")
    if body.price_tolerance_pct is not None:
        v = MS.dec(body.price_tolerance_pct, "Price tolerance")
        if v > 50:
            raise invalid("Price tolerance above 50% would hide real mistakes")
        c.price_tolerance_pct = v
    ctx.audit("settings.update", "company", c.id, f"approval limit {c.approval_limit}, tolerance {c.price_tolerance_pct}%")
    return _me(ctx)


@app.get("/api/users")
def users(ctx: C):
    ctx.require("users.manage")
    return [V.user(u) for u in A.list_users(ctx)]


class UserIn(BaseModel):
    name: str = Field(max_length=120)
    email: str = Field(max_length=254)
    role: str


@app.post("/api/users")
def add_user(body: UserIn, ctx: C):
    u, temp = A.add_user(ctx, body.name, body.email, body.role)
    return {"user": V.user(u), "temporary_password": temp}


class UserPatch(BaseModel):
    role: str | None = None
    active: bool | None = None


@app.patch("/api/users/{user_id}")
def update_user(user_id: int, body: UserPatch, ctx: C):
    return V.user(A.update_user(ctx, user_id, body.role, body.active))


# ---------- today ----------

@app.post("/api/checks")
def run_checks(ctx: C):
    """Late-dispatch and low-stock checks; the web app calls this when the Today page opens."""
    O.scan_late(ctx, date.today())
    for p in ctx.db.scalars(select(Product)).all():
        INV.check_low(ctx, p)
    return {"ok": True}


@app.get("/api/today")
def today(ctx: C):
    names = V.customer_names(ctx)
    open_orders = ctx.db.scalars(select(Order).where(Order.status.in_(O.OPEN)).order_by(Order.id.desc())).all()
    exc = X.list_open(ctx)
    docs_waiting = ctx.db.scalar(select(func.count()).select_from(Document).where(Document.status.in_(["queued", "needs_review", "failed"])))
    lv = INV.levels(ctx)
    day = date.today()
    flags = [IN.order_flags(o, day) for o in open_orders]
    plan = IN.reorder_plan(ctx)
    steps = IN.setup_steps(ctx)
    # most pressing first: late, then due soon, then the rest by newest
    ranked = sorted(open_orders, key=lambda o: (not IN.order_flags(o, day)["late"], not IN.order_flags(o, day)["due_soon"], -o.id))
    return {
        "kpis": {
            "open_orders": len(open_orders),
            "open_value": O.money(sum((O.total(o) for o in open_orders), start=O.Decimal(0))),
            "needs_review": sum(1 for o in open_orders if o.status == "Needs Review"),
            "backordered": sum(1 for o in open_orders if o.status == "Backordered"),
            "exceptions": len(exc),
            "high": sum(1 for e in exc if e.severity == "high"),
            "documents_waiting": docs_waiting,
            "low_stock": sum(1 for r in lv if r["product"].reorder_level and r["available"] < r["product"].reorder_level),
            "late": sum(1 for f in flags if f["late"]),
            "due_soon": sum(1 for f in flags if f["due_soon"]),
            "to_buy": sum(1 for r in plan if r["status"] == "buy"),
        },
        "brief": IN.brief(ctx, day, plan),
        "setup": steps if not all(s["done"] for s in steps) else [],
        "needs_you": [V.exception(e) for e in exc[:12]],
        "orders": [V.order_summary(o, names) for o in ranked[:20]],
    }


@app.get("/api/search")
def search(ctx: C, q: str = ""):
    return IN.search(ctx, q[:80])


@app.get("/api/stock/reorder")
def stock_reorder(ctx: C):
    return IN.clean_rows(IN.reorder_plan(ctx))


# ---------- masters ----------

class CustomerIn(BaseModel):
    name: str = Field(max_length=200)
    gstin: str = Field("", max_length=20)
    city: str = Field("", max_length=100)
    phone: str = Field("", max_length=40)
    credit_days: int = Field(0, ge=0, le=365)
    aliases: list[str] = []
    allow_duplicate_name: bool = False


class CustomerPatch(BaseModel):
    name: str | None = Field(None, max_length=200)
    gstin: str | None = Field(None, max_length=20)
    city: str | None = Field(None, max_length=100)
    phone: str | None = Field(None, max_length=40)
    credit_days: int | None = Field(None, ge=0, le=365)
    aliases: list[str] | None = None
    allow_duplicate_name: bool = False


@app.get("/api/customers")
def customers(ctx: C):
    return [V.customer(c) for c in ctx.db.scalars(select(Customer).order_by(Customer.name)).all()]


@app.post("/api/customers")
def add_customer(body: CustomerIn, ctx: C):
    return V.customer(MS.add_customer(ctx, body.name, body.gstin, body.city, body.phone, body.credit_days, body.aliases,
                                      allow_duplicate_name=body.allow_duplicate_name))


@app.patch("/api/customers/{customer_id}")
def edit_customer(customer_id: int, body: CustomerPatch, ctx: C):
    fields = body.model_dump(exclude={"allow_duplicate_name"})
    return V.customer(MS.update_customer(ctx, customer_id, fields, allow_duplicate_name=body.allow_duplicate_name))


class ProductIn(BaseModel):
    code: str = Field(max_length=60)
    name: str = Field(max_length=200)
    unit: str = Field("pcs", max_length=20)
    price: str = "0"
    cost: str | None = None
    reorder_level: str = "0"
    supplier: str = Field("", max_length=200)


@app.get("/api/products")
def products(ctx: C):
    return [V.product(r["product"], r) for r in INV.levels(ctx)]


@app.post("/api/products")
def add_product(body: ProductIn, ctx: C):
    return V.product(MS.add_product(ctx, body.code, body.name, body.unit, body.price, body.cost, body.reorder_level, body.supplier))


class ProductPatch(BaseModel):
    name: str | None = Field(None, max_length=200)
    unit: str | None = Field(None, max_length=20)
    price: str | None = None
    cost: str | None = None
    reorder_level: str | None = None
    supplier: str | None = Field(None, max_length=200)


@app.patch("/api/products/{product_id}")
def edit_product(product_id: int, body: ProductPatch, ctx: C):
    p = MS.update_product(ctx, product_id, body.model_dump())
    INV.check_low(ctx, p)
    row = next(r for r in INV.levels(ctx) if r["product"].id == p.id)
    return V.product(p, row)


class CsvIn(BaseModel):
    csv: str = Field(max_length=2_000_000)


@app.post("/api/import/{kind}")
def import_csv(kind: str, body: CsvIn, ctx: C):
    rows = MS.parse_csv(body.csv)
    if kind in ("customers", "products"):
        ctx.require("masters.edit")
        return MS.import_rows(ctx, kind, rows)
    if kind == "stock":
        return INV.import_count(ctx, rows)
    raise not_found("Import type")


# ---------- stock ----------

class MoveIn(BaseModel):
    product_id: int
    qty: str
    type: str
    ref: str = Field("", max_length=80)
    note: str = Field("", max_length=1000)


@app.post("/api/stock/moves")
def stock_move(body: MoveIn, ctx: C):
    if body.type == "dispatch":
        raise invalid("Dispatch stock by moving the order to Dispatched")
    if body.type == "opening":
        ctx.require("stock.import")
    elif body.type in ("receipt", "return"):
        ctx.require("order.move")
    m = INV.move(ctx, body.product_id, MS.dec(body.qty.lstrip("-"), "Quantity") * (-1 if body.qty.strip().startswith("-") else 1), body.type, body.ref, body.note)
    return {"id": m.id}


class BlockIn(BaseModel):
    qty: str
    note: str = Field("", max_length=1000)


@app.post("/api/products/{product_id}/block")
def block(product_id: int, body: BlockIn, ctx: C):
    p = INV.set_blocked(ctx, product_id, body.qty, body.note)
    return V.product(p)


@app.get("/api/products/{product_id}/moves")
def product_moves(product_id: int, ctx: C):
    from .models import StockMovement

    rows = ctx.db.scalars(select(StockMovement).where(StockMovement.product_id == product_id).order_by(StockMovement.id.desc()).limit(200)).all()
    return [{"id": m.id, "qty": V.d(m.qty), "type": m.type, "ref": m.ref, "note": m.note, "at": m.created_at.isoformat()} for m in rows]


# ---------- orders ----------

class LineIn(BaseModel):
    product_id: int | None = None
    text: str = Field("", max_length=300)
    qty: str
    price: str | None = None


class OrderIn(BaseModel):
    customer_id: int
    lines: list[LineIn] = Field(max_length=200)
    po_number: str = Field("", max_length=80)
    po_date: date | None = None
    due_date: date | None = None
    channel: str = Field("manual", pattern="^(manual|phone|walk-in|email|whatsapp)$")
    notes: str = Field("", max_length=2000)


@app.get("/api/orders")
def list_orders(ctx: C, status: str | None = None, q: str | None = None, due: str | None = None):
    """q matches order number, PO number or customer name; due=late or due=soon keeps only orders not yet dispatched."""
    query = select(Order).order_by(Order.id.desc()).limit(300)
    if status:
        query = query.where(Order.status == status)
    if q and q.strip():
        like = f"%{q.strip()[:60]}%"
        cust_ids = select(Customer.id).where(Customer.name.ilike(like))
        query = query.where(Order.number.ilike(like) | Order.po_number.ilike(like) | Order.customer_id.in_(cust_ids))
    if due in ("late", "soon"):
        day = date.today()
        query = query.where(Order.status.in_(IN.NOT_DISPATCHED), Order.due_date.is_not(None))
        query = query.where(Order.due_date < day) if due == "late" else query.where(Order.due_date >= day, Order.due_date <= day + timedelta(days=2))
    names = V.customer_names(ctx)
    return [V.order_summary(o, names) for o in ctx.db.scalars(query).all()]


@app.post("/api/orders")
def create_order(body: OrderIn, ctx: C):
    if body.due_date and body.due_date < date.today():
        raise invalid(f"Due date {body.due_date:%d %b %Y} is in the past. Pick today or a later date.")
    o, warnings = O.create(ctx, body.customer_id, [l.model_dump() for l in body.lines], body.po_number, body.po_date, body.due_date,
                           channel=body.channel, notes=body.notes)
    return {"order": V.order_detail(ctx, o), "warnings": warnings}


@app.get("/api/orders/{order_id}")
def order(order_id: int, ctx: C):
    return V.order_detail(ctx, O.get(ctx, order_id))


class LinesIn(BaseModel):
    lines: list[LineIn] = Field(max_length=200)
    version: int


@app.put("/api/orders/{order_id}/lines")
def order_lines(order_id: int, body: LinesIn, ctx: C):
    return V.order_detail(ctx, O.update_lines(ctx, order_id, [l.model_dump() for l in body.lines], body.version))


class MoveOrderIn(BaseModel):
    to: str
    note: str = Field("", max_length=1000)
    version: int | None = None


@app.post("/api/orders/{order_id}/move")
def order_move(order_id: int, body: MoveOrderIn, ctx: C):
    r = O.transition(ctx, order_id, body.to, body.note, body.version)
    return {"result": r["result"], "short": r.get("short"), "order": V.order_detail(ctx, r["order"])}


class ApproveIn(BaseModel):
    reason: str = Field("", max_length=300)


@app.post("/api/orders/{order_id}/approve")
def order_approve(order_id: int, ctx: C, body: ApproveIn | None = None):
    r = O.approve(ctx, order_id, body.reason if body else "")
    return {"result": r["result"], "order": V.order_detail(ctx, r["order"])}


# ---------- documents ----------

class PasteIn(BaseModel):
    name: str = Field("Pasted text", max_length=255)
    kind: str = "text"
    text: str = Field(max_length=200_000)


def _drain_after(bg: BackgroundTasks) -> None:
    if settings().worker_inline:
        bg.add_task(worker.drain, 10)


@app.post("/api/documents/paste")
def paste(body: PasteIn, ctx: C, bg: BackgroundTasks):
    d = D.upload(ctx, body.name, body.kind, text=body.text)
    _drain_after(bg)
    return V.document(d)


@app.post("/api/documents/upload")
async def upload(ctx: C, bg: BackgroundTasks, file: UploadFile = File(...), kind: str = Form("text")):
    limit = settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise invalid(f"File is larger than {settings().max_upload_mb} MB")
    d = D.upload(ctx, file.filename or "upload", kind, data=data, content_type=(file.content_type or "").split(";")[0])
    _drain_after(bg)
    return V.document(d)


@app.get("/api/documents")
def documents(ctx: C):
    return [V.document(d) for d in D.inbox(ctx)]


@app.get("/api/documents/{doc_id}")
def document(doc_id: int, ctx: C):
    d = D.get(ctx, doc_id)
    out = V.document(d, full=True)
    out["exceptions"] = [V.exception(e) for e in X.open_for(ctx, "document", d.id)]
    return out


@app.get("/api/documents/{doc_id}/file")
def document_file(doc_id: int, ctx: C):
    from . import storage

    d = D.get(ctx, doc_id)
    if not d.storage_key:
        raise not_found("File")
    return Response(storage.get(d.storage_key), media_type=d.content_type,
                    headers={"content-disposition": "inline", "x-content-type-options": "nosniff",
                             "content-security-policy": "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox"})


class ReviewIn(BaseModel):
    customer_id: int
    po_number: str = Field("", max_length=80)
    po_date: str | None = None
    due_date: str | None = None
    channel: str = "email"
    lines: list[LineIn] = Field(max_length=200)


@app.post("/api/documents/{doc_id}/order")
def document_order(doc_id: int, body: ReviewIn, ctx: C):
    r = D.create_order(ctx, doc_id, {**body.model_dump(), "lines": [l.model_dump() for l in body.lines]})
    return {"order": V.order_detail(ctx, r["order"]), "warnings": r["warnings"], "changed": r["changed"]}


class RejectIn(BaseModel):
    reason: str = Field(max_length=500)


@app.post("/api/documents/{doc_id}/reject")
def document_reject(doc_id: int, body: RejectIn, ctx: C):
    return V.document(D.reject(ctx, doc_id, body.reason))


@app.post("/api/documents/{doc_id}/retry")
def document_retry(doc_id: int, ctx: C, bg: BackgroundTasks):
    from .models import Job

    ctx.require("document.upload")
    d = D.get(ctx, doc_id)
    if d.status != "failed":
        raise AppError("BAD_MOVE", "Only a failed document can be read again", 409)
    ctx.db.add(Job(company_id=ctx.company_id, kind="extract", payload={"document_id": d.id}))
    _drain_after(bg)
    return V.document(d)


# ---------- exceptions and audit ----------

@app.get("/api/exceptions")
def exceptions(ctx: C, status: str = "open"):
    if status == "open":
        return [V.exception(e) for e in X.list_open(ctx)]
    rows = ctx.db.scalars(select(ExceptionItem).where(ExceptionItem.status == "resolved").order_by(ExceptionItem.resolved_at.desc()).limit(200)).all()
    return [V.exception(e) for e in rows]


class ResolveIn(BaseModel):
    note: str = Field(max_length=1000)
    accept: bool | None = None


@app.post("/api/exceptions/{exc_id}/resolve")
def resolve(exc_id: int, body: ResolveIn, ctx: C):
    e = ctx.db.get(ExceptionItem, exc_id)
    if not e:
        raise not_found("Exception")
    if e.code == "IMPORT_CONFLICT":
        if body.accept is None:
            raise AppError("BAD_MOVE", "Choose the counted figure or keep the ledger", 409)
        return V.exception(INV.resolve_import_conflict(ctx, exc_id, body.accept))
    if e.code in ("APPROVAL_NEEDED",):
        raise AppError("BAD_MOVE", "Approve or cancel the order instead", 409)
    if not body.note.strip():
        raise invalid("Say what was done")
    return V.exception(X.resolve(ctx, exc_id, body.note.strip()))


@app.get("/api/audit")
def audit(ctx: C, entity: str | None = None, entity_id: str | None = None):
    ctx.require("audit.view")
    q = select(AuditEntry).order_by(AuditEntry.id.desc()).limit(300)
    if entity:
        q = q.where(AuditEntry.entity == entity)
    if entity_id:
        q = q.where(AuditEntry.entity_id == entity_id)
    return [V.audit(a) for a in ctx.db.scalars(q).all()]


@app.get("/api/{rest:path}")
def unknown(rest: str):
    raise not_found("Endpoint")
