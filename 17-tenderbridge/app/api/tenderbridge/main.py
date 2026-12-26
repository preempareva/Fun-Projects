"""HTTP API. Run: uvicorn tenderbridge.main:app --port 8012 (the web app proxies /api to it).

TenderBridge never submits a bid and never signs anything: it prepares, checks and records.
"""
import csv
import io
import logging
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Iterator
from datetime import datetime, timezone
from typing import Annotated, Any

from fastapi import BackgroundTasks, Depends, FastAPI, File, Form, Request, Response, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.exc import DataError
from sqlalchemy.orm import Session

from . import storage
from . import views as V
from . import worker
from .config import settings
from .context import Ctx
from .db import bind_tenant, new_session
from .errors import AppError, invalid, not_found
from .models import AuditEntry, Contract, Invoice, Task, Tender, TenderVersion, User
from .modules import advice as AD
from .modules import auth as A
from .modules import contracts as K
from .modules import insights as I
from .modules import prebid as PB
from .modules import profile as P
from .modules import tenders as T
from .modules import workspace as W
from .modules.common import dec, today as business_today
from .security import PERMS, ROLES, can, make_token, read_token

log = logging.getLogger("tenderbridge.api")
COOKIE = "tb_session"
HEADER = "x-tenderbridge"
if settings().env != "development" and (settings().jwt_secret.startswith("dev-only") or len(settings().jwt_secret) < 32):
    raise RuntimeError("Set TENDERBRIDGE_JWT_SECRET to a long random value outside development")
app = FastAPI(title="TenderBridge API", version="0.1.0", docs_url="/api/docs", openapi_url="/api/openapi.json")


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


@app.exception_handler(DataError)
async def data_error(request: Request, e: DataError):
    # the database refused a value the checks above let through (numeric overflow, a NUL byte in text)
    log.warning("data error: %s", str(e.orig).splitlines()[0] if e.orig else e)
    return _err(request, 422, "INVALID", "A value is too large or contains characters that cannot be stored. Check the numbers and text.")


@app.exception_handler(Exception)
async def unexpected(request: Request, e: Exception):
    log.exception("unhandled error")
    return _err(request, 500, "INTERNAL", "Something went wrong on our side. It has been logged.")


@app.middleware("http")
async def request_id(request: Request, call_next):
    request.state.request_id = request.headers.get("x-request-id", "")[:40] or uuid.uuid4().hex[:16]
    # state-changing calls must come from our own web app (a plain cross-site form cannot set this header)
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/") and request.headers.get(HEADER) != "1":
        return _err(request, 403, "FORBIDDEN", "Missing X-TenderBridge header")
    response = await call_next(request)
    response.headers["x-request-id"] = request.state.request_id
    response.headers.setdefault("cache-control", "no-store")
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
        # re-bind with the person and role, so the consultant policies apply to everything that follows
        bind_tenant(db, u.company_id, u.id, u.role)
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
    # the web server proxies /api from this machine; only then is its forwarded address trusted.
    # The proxy appends the address it saw, so take the right-most hop: anything to its left came
    # from the client and can be forged.
    if peer in {"127.0.0.1", "::1"}:
        fwd = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        if fwd:
            return fwd
    return peer


def _drain_after(bg: BackgroundTasks) -> None:
    if settings().worker_inline:
        bg.add_task(worker.drain, 10)


async def _read_file(file: UploadFile) -> tuple[bytes, str, str]:
    limit = settings().max_upload_mb * 1024 * 1024
    data = await file.read(limit + 1)
    if len(data) > limit:
        raise invalid(f"File is larger than {settings().max_upload_mb} MB")
    return data, file.filename or "upload", sniff_type(data, (file.content_type or "").split(";")[0].strip().lower())


OFFICE = {"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
          "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "application/zip"}


def sniff_type(data: bytes, declared: str) -> str:
    """The type the bytes really are; the browser's declared type is only a hint. Refuses what we do not accept."""
    if data.startswith(b"%PDF-"):
        return "application/pdf"
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if data.startswith(b"PK\x03\x04"):
        if declared in OFFICE:
            return declared
        raise invalid("This file is a zip archive. Upload a PDF, image, .docx, .xlsx or text file.")
    if b"\x00" in data:
        raise invalid("This file is not a PDF, image, .docx, .xlsx or plain text file (it has binary content).")
    return declared if declared in {"text/plain", "text/csv", "message/rfc822"} else "text/plain"


def _me(ctx: Ctx) -> dict:
    c = ctx.company
    return {"user": {"id": ctx.user_id, "name": ctx.user_name, "role": ctx.role, "role_label": ROLES[ctx.role]},
            "company": {"id": c.id, "name": c.name, "city": c.city, "owner_approval_above": float(c.owner_approval_above),
                        "review_confidence": float(c.review_confidence), "expiring_days": c.expiring_days},
            "can": sorted(a for a in PERMS if can(ctx.role, a)), "today": business_today().isoformat()}


# ---------- auth ----------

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
    # bump the token version so a copied cookie stops working too, not just this browser's
    claims = read_token(request.cookies.get(COOKIE, ""))
    if claims:
        db = new_session()
        try:
            bind_tenant(db, int(claims["cid"]))
            u = db.get(User, int(claims["sub"]))
            if u and u.token_version == claims.get("tv"):
                bind_tenant(db, u.company_id, u.id, u.role)
                u.token_version += 1
                db.commit()
        except Exception:
            db.rollback()
            raise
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


# ---------- company profile and vault ----------

class ProfileIn(BaseModel):
    name: str | None = Field(None, max_length=200)
    city: str | None = Field(None, max_length=100)
    gstin: str | None = Field(None, max_length=15)
    udyam: str | None = Field(None, max_length=40)
    products: list[str] | None = None
    sectors: list[str] | None = None
    states: list[str] | None = None
    owner_approval_above: str | None = None
    review_confidence: str | None = None
    expiring_days: int | None = Field(None, ge=1, le=365)
    bank_rate_pct: str | None = None


@app.get("/api/company")
def company(ctx: C):
    c = ctx.company
    out = {"name": c.name, "city": c.city, "gstin": c.gstin, "udyam": c.udyam, "products": c.products, "sectors": c.sectors, "states": c.states,
           "owner_approval_above": float(c.owner_approval_above), "review_confidence": float(c.review_confidence), "expiring_days": c.expiring_days,
           "bank_rate_pct": float(c.bank_rate_pct)}
    if can(ctx.role, "vault.view"):
        out["turnover"] = [{"fy": t.fy, "amount": float(t.amount), "document_id": t.document_id} for t in P.turnover(ctx)]
        out["experience"] = [{"id": e.id, "title": e.title, "buyer": e.buyer, "value": float(e.value), "completed_on": V.iso(e.completed_on),
                              "document_id": e.document_id} for e in P.experience(ctx)]
    return out


@app.patch("/api/company")
def update_company(body: ProfileIn, ctx: C):
    P.update_profile(ctx, body.model_dump(include={"name", "city", "gstin", "udyam", "products", "sectors", "states"}))
    if body.bank_rate_pct is not None:
        ctx.require("settings")
        v = dec(body.bank_rate_pct, "Bank rate")
        if not 0 < v <= 20:
            raise invalid("Bank rate is a percentage between 0 and 20, for example 5.5")
        before = ctx.company.bank_rate_pct
        ctx.company.bank_rate_pct = v
        ctx.audit("settings.bank_rate", "company", ctx.company.id, f"RBI bank rate for MSME interest {before}% to {v}%")
    if body.owner_approval_above is not None or body.review_confidence is not None or body.expiring_days is not None:
        ctx.require("settings")
        c = ctx.company
        if body.owner_approval_above is not None:
            c.owner_approval_above = dec(body.owner_approval_above, "Owner approval limit")
        if body.review_confidence is not None:
            v = dec(body.review_confidence, "Review confidence")
            if v > 1:
                raise invalid("Review confidence is between 0 and 1 (for example 0.70)")
            c.review_confidence = v
        if body.expiring_days is not None:
            c.expiring_days = body.expiring_days
        ctx.audit("settings.update", "company", c.id, f"owner approval above {c.owner_approval_above}, review below {c.review_confidence}, warn {c.expiring_days} days")
    return company(ctx)


class TurnoverIn(BaseModel):
    fy: str = Field(max_length=7)
    amount: str
    document_id: int | None = None


@app.post("/api/company/turnover")
def turnover(body: TurnoverIn, ctx: C):
    P.set_turnover(ctx, body.fy, body.amount, body.document_id)
    return company(ctx)


class ExperienceIn(BaseModel):
    title: str = Field(max_length=200)
    buyer: str = Field("", max_length=200)
    value: str
    completed_on: str | None = None
    document_id: int | None = None


@app.post("/api/company/experience")
def experience(body: ExperienceIn, ctx: C):
    P.add_experience(ctx, body.title, body.buyer, body.value, body.completed_on, body.document_id)
    return company(ctx)


@app.get("/api/vault")
def vault(ctx: C):
    ctx.require("vault.view")
    return {"types": P.DOC_TYPES, "documents": [V.document(ctx, *row) for row in P.documents(ctx)]}


@app.post("/api/vault")
async def vault_add(ctx: C, type: str = Form(...), title: str = Form(""), issued_on: str = Form(""), expires_on: str = Form(""),
                    file: UploadFile | None = File(None)):
    data, name, _ = await _read_file(file) if file else (None, title or type, "")
    d = P.add_document(ctx, type, title, name, data, issued_on or None, expires_on or None)
    return V.document(ctx, d, P.current(ctx, d.id), P.status(ctx, P.current(ctx, d.id)), 1)


@app.post("/api/vault/{doc_id}/renew")
async def vault_renew(doc_id: int, ctx: C, issued_on: str = Form(""), expires_on: str = Form(""), file_name: str = Form(""),
                      file: UploadFile | None = File(None)):
    data, name, _ = await _read_file(file) if file else (None, file_name or "renewed copy", "")
    P.renew(ctx, doc_id, name, data, issued_on or None, expires_on or None)
    return vault(ctx)


@app.post("/api/vault/{doc_id}/verify")
def vault_verify(doc_id: int, ctx: C):
    P.verify(ctx, doc_id)
    return vault(ctx)


# ---------- people ----------

@app.get("/api/users")
def users(ctx: C):
    """Staff see names (to assign tasks); only the owner manages them. An external consultant sees only the names
    (no emails) of people on the tenders shared with them: tender owners and task assignees."""
    if ctx.role == "consultant":
        # row-level security already limits tenders and tasks to the shared ones
        ids = set(ctx.db.scalars(select(Tender.owner_id)).all()) | set(ctx.db.scalars(select(Task.owner_id)).all()) | {ctx.user_id}
        return [{"id": u.id, "name": u.name, "role": u.role, "role_label": ROLES.get(u.role, u.role), "active": True}
                for u in A.list_users(ctx) if u.active and u.id in ids]
    return [V.user(u) for u in A.list_users(ctx) if u.active or can(ctx.role, "users.manage")]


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
    reason: str = Field("", max_length=500)


@app.patch("/api/users/{user_id}")
def update_user(user_id: int, body: UserPatch, ctx: C):
    return V.user(A.update_user(ctx, user_id, body.role, body.active, body.reason))


class ShareIn(BaseModel):
    user_id: int


@app.post("/api/tenders/{tender_id}/share")
def share(tender_id: int, body: ShareIn, ctx: C):
    A.share_tender(ctx, tender_id, body.user_id)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


@app.post("/api/tenders/{tender_id}/unshare")
def unshare(tender_id: int, body: ShareIn, ctx: C):
    A.unshare_tender(ctx, tender_id, body.user_id)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


# ---------- today ----------

@app.get("/api/today")
def today(ctx: C):
    ts = ctx.db.scalars(select(Tender).where(Tender.stage.in_(T.LIVE), Tender.archived.is_(None)).order_by(Tender.deadline)).all()
    summaries = [V.tender_summary(ctx, t) for t in ts]
    kpis = {"live": len(ts), "closing_7_days": sum(1 for s in summaries if s["next"]["days_left"] is not None and 0 <= s["next"]["days_left"] <= 7),
            "high_risk": sum(1 for s in summaries if s["next"]["risk"] == "high")}
    if can(ctx.role, "vault.view"):
        kpis["expired_documents"] = sum(1 for _, _, s, _ in P.documents(ctx) if s["code"] == "expired")
    if can(ctx.role, "money.view"):
        ag = K.aging(ctx)
        kpis["receivable"] = ag["total"]
        kpis["overdue"] = sum(v for k, v in ag["buckets"].items() if k != "Not yet due")
    return {"kpis": kpis, "needs_you": I.needs_you(ctx)[:20], "tenders": summaries, "timeline": AD.timeline(ctx, 30)}


# ---------- tenders ----------

class TenderIn(BaseModel):
    title: str = Field(max_length=200)
    buyer: str = Field("", max_length=200)
    ref: str = Field("", max_length=120)
    channel: str = "portal"
    url: str = Field("", max_length=500)
    file_name: str = Field("", max_length=255)
    text: str = Field(max_length=400_000)


@app.get("/api/tenders")
def tenders(ctx: C, stage: str | None = None):
    q = select(Tender).order_by(Tender.id.desc()).limit(300)
    # archived (voided) tenders stay in the database and audit trail but leave the lists; ?stage=archived shows them
    if stage == "archived":
        return [V.tender_summary(ctx, t) for t in ctx.db.scalars(q.where(Tender.archived.is_not(None))).all()]
    q = q.where(Tender.archived.is_(None))
    if stage == "live":
        q = q.where(Tender.stage.in_(T.LIVE))
    elif stage:
        q = q.where(Tender.stage == stage)
    return [V.tender_summary(ctx, t) for t in ctx.db.scalars(q).all()]


@app.post("/api/tenders")
def tender_create(body: TenderIn, ctx: C, bg: BackgroundTasks):
    t, _ = T.create(ctx, body.title, body.buyer, body.ref, body.channel, body.url, body.file_name, text=body.text)
    _drain_after(bg)
    return V.tender_detail(ctx, t)


@app.post("/api/tenders/upload")
async def tender_upload(ctx: C, bg: BackgroundTasks, file: UploadFile = File(...), title: str = Form(...), buyer: str = Form(""),
                        ref: str = Form(""), channel: str = Form("portal"), url: str = Form("")):
    data, name, ctype = await _read_file(file)
    t, _ = T.create(ctx, title, buyer, ref, channel, url, name, data=data, content_type=ctype)
    _drain_after(bg)
    return V.tender_detail(ctx, t)


@app.get("/api/tenders/{tender_id}")
def tender(tender_id: int, ctx: C):
    return V.tender_detail(ctx, T.get(ctx, tender_id))


class VersionIn(BaseModel):
    file_name: str = Field("", max_length=255)
    text: str = Field(max_length=400_000)


@app.post("/api/tenders/{tender_id}/versions")
def version_add(tender_id: int, body: VersionIn, ctx: C, bg: BackgroundTasks):
    T.add_version(ctx, tender_id, body.file_name, text=body.text)
    _drain_after(bg)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


@app.post("/api/tenders/{tender_id}/versions/upload")
async def version_upload(tender_id: int, ctx: C, bg: BackgroundTasks, file: UploadFile = File(...)):
    data, name, ctype = await _read_file(file)
    T.add_version(ctx, tender_id, name, data=data, content_type=ctype)
    _drain_after(bg)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


@app.get("/api/tenders/{tender_id}/versions/{v}")
def version_text(tender_id: int, v: int, ctx: C):
    t = T.get(ctx, tender_id)
    row = ctx.db.scalars(select(TenderVersion).where(TenderVersion.tender_id == t.id, TenderVersion.v == v)).first()
    if not row:
        raise not_found("Version")
    out = V.version(row, full=True)
    out["checksum_ok"] = storage.digest(storage.get(row.storage_key) if row.storage_key else row.text.encode()) == row.sha256
    return out


class AckIn(BaseModel):
    version: int


@app.post("/api/tenders/{tender_id}/acknowledge")
def acknowledge(tender_id: int, body: AckIn, ctx: C):
    T.acknowledge(ctx, tender_id, body.version)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


class ReviewIn(BaseModel):
    action: str
    display: str = Field("", max_length=1000)
    value: Any = None
    note: str = Field("", max_length=1000)
    ambiguous_note: str | None = Field(None, max_length=1000)


@app.post("/api/requirements/{req_id}/review")
def review(req_id: int, body: ReviewIn, ctx: C):
    r = T.review(ctx, req_id, body.action, body.display, body.value, body.note, body.ambiguous_note)
    return V.requirement(r)


class RequirementIn(BaseModel):
    label: str = Field(max_length=200)
    category: str
    display: str = Field("", max_length=500)
    clause: str = Field(max_length=2000)
    page: int | None = None
    doc_type: str = ""
    mandatory: bool = True


@app.post("/api/tenders/{tender_id}/requirements")
def requirement_add(tender_id: int, body: RequirementIn, ctx: C):
    return V.requirement(T.add_requirement(ctx, tender_id, body.label, body.category, body.display, body.clause, body.page, body.doc_type, body.mandatory))


class DecideIn(BaseModel):
    choice: str
    rationale: str = Field(max_length=500)
    effort_hours: float = Field(0, ge=0, le=10000)
    override: str = Field("", max_length=500)


@app.post("/api/tenders/{tender_id}/decide")
def decide(tender_id: int, body: DecideIn, ctx: C):
    return V.tender_detail(ctx, T.decide(ctx, tender_id, body.choice, body.rationale, body.effort_hours, body.override))


# ---------- workspace ----------

class TaskMoveIn(BaseModel):
    to: str
    note: str = Field("", max_length=1000)


@app.post("/api/tasks/{task_id}/move")
def task_move(task_id: int, body: TaskMoveIn, ctx: C):
    k = W.move_task(ctx, task_id, body.to, body.note)
    return V.task(ctx, k, can(ctx.role, "vault.view"))


class AssignIn(BaseModel):
    owner_id: int | None = None
    due: str | None = None


@app.post("/api/tasks/{task_id}/assign")
def task_assign(task_id: int, body: AssignIn, ctx: C):
    return V.task(ctx, W.assign_task(ctx, task_id, body.owner_id, body.due), can(ctx.role, "vault.view"))


class EvidenceIn(BaseModel):
    document_id: int


@app.post("/api/tasks/{task_id}/evidence")
def task_evidence(task_id: int, body: EvidenceIn, ctx: C):
    return V.task(ctx, W.attach_evidence(ctx, task_id, body.document_id), True)


class PricingIn(BaseModel):
    freight: str | None = None
    other_costs: str | None = None
    gst_pct: str | None = None
    margin_pct: str | None = None
    emd_mode: str | None = None
    emd_amount: str | None = None
    bg_commission_pct: str | None = None
    interest_pct: str | None = None
    emd_months: str | None = None


@app.patch("/api/tenders/{tender_id}/pricing")
def pricing(tender_id: int, body: PricingIn, ctx: C):
    W.set_pricing(ctx, tender_id, body.model_dump())
    return V.tender_detail(ctx, T.get(ctx, tender_id))


class PriceLineIn(BaseModel):
    item: str = Field(max_length=200)
    qty: str
    unit_cost: str
    basis: str = "estimate"
    supplier: str = Field("", max_length=200)


@app.post("/api/tenders/{tender_id}/lines")
def price_line(tender_id: int, body: PriceLineIn, ctx: C):
    W.add_line(ctx, tender_id, body.item, body.qty, body.unit_cost, body.basis, body.supplier)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


class ConfirmIn(BaseModel):
    ref: str = Field(max_length=200)
    unit_cost: str | None = None


@app.post("/api/lines/{line_id}/confirm")
def confirm_line(line_id: int, body: ConfirmIn, ctx: C):
    line = W.confirm_quote(ctx, line_id, body.ref, body.unit_cost)
    return V.tender_detail(ctx, T.get(ctx, line.tender_id))


class ApproveIn(BaseModel):
    channel: str = "in_app"
    approver_name: str = Field("", max_length=120)
    note: str = Field("", max_length=1000)
    override_reason: str = Field("", max_length=1000)


@app.post("/api/tenders/{tender_id}/approve")
def approve(tender_id: int, body: ApproveIn, ctx: C):
    W.approve_pricing(ctx, tender_id, body.channel, body.approver_name, body.note, body.override_reason)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


class LineEditIn(BaseModel):
    reason: str = Field(max_length=500)
    item: str | None = Field(None, max_length=200)
    qty: str | None = None
    unit_cost: str | None = None
    supplier: str | None = Field(None, max_length=200)


class ReasonIn(BaseModel):
    reason: str = Field(max_length=1000)


@app.patch("/api/lines/{line_id}")
def line_edit(line_id: int, body: LineEditIn, ctx: C):
    line = W.update_line(ctx, line_id, body.reason, body.item, body.qty, body.unit_cost, body.supplier)
    return V.tender_detail(ctx, T.get(ctx, line.tender_id))


@app.delete("/api/lines/{line_id}")
def line_remove(line_id: int, body: ReasonIn, ctx: C):
    return V.tender_detail(ctx, W.remove_line(ctx, line_id, body.reason))


@app.post("/api/tenders/{tender_id}/archive")
def tender_archive(tender_id: int, body: ReasonIn, ctx: C):
    return V.tender_detail(ctx, T.archive(ctx, tender_id, body.reason))


@app.post("/api/tenders/{tender_id}/restore")
def tender_restore(tender_id: int, body: ReasonIn, ctx: C):
    return V.tender_detail(ctx, T.restore(ctx, tender_id, body.reason))


class SignoffIn(BaseModel):
    statement: str = Field(max_length=500)


@app.post("/api/tenders/{tender_id}/signoff")
def signoff(tender_id: int, body: SignoffIn, ctx: C):
    return V.tender_detail(ctx, W.sign_off(ctx, tender_id, body.statement))


class SubmissionIn(BaseModel):
    status: str
    portal_ref: str = Field("", max_length=120)
    error: str = Field("", max_length=2000)


@app.post("/api/tenders/{tender_id}/submissions")
def submission(tender_id: int, body: SubmissionIn, ctx: C):
    W.record_submission(ctx, tender_id, body.status, body.portal_ref, body.error)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


class OutcomeIn(BaseModel):
    result: str
    reason: str = Field("", max_length=500)
    our_rank: str = Field("", max_length=20)
    l1_price: str | None = None


@app.post("/api/tenders/{tender_id}/outcome")
def outcome(tender_id: int, body: OutcomeIn, ctx: C):
    return V.tender_detail(ctx, W.record_outcome(ctx, tender_id, body.result, body.reason, body.our_rank, body.l1_price))


def csv_response(rows: list[dict], filename: str, header: list[str] | None = None) -> Response:
    buf = io.StringIO()
    # a byte-order mark first, so Excel on Windows reads the file as UTF-8 and shows ₹ instead of garbled characters
    buf.write("\ufeff")
    fields = list(rows[0].keys()) if rows else (header or [])
    if fields:
        w = csv.DictWriter(buf, fieldnames=fields)
        w.writeheader()
        for r in rows:
            # a cell starting with = + - @ (or a tab / carriage return) would run as a formula in a spreadsheet
            w.writerow({k: ("'" + str(v)) if str(v)[:1] in ("=", "+", "-", "@", "\t", "\r") else v for k, v in r.items()})
    return Response(buf.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"content-disposition": f'attachment; filename="{filename}"'})


@app.get("/api/tenders/{tender_id}/checklist.csv")
def checklist(tender_id: int, ctx: C):
    t = T.get(ctx, tender_id)
    return csv_response(W.checklist(ctx, t), f"{t.number}-checklist.csv")


# ---------- pre-bid queries ----------

class PrebidIn(BaseModel):
    question: str = Field(max_length=2000)
    requirement_id: int | None = None
    section: str = Field("", max_length=80)
    page: int | None = Field(None, ge=1, le=10000)
    clause: str = Field("", max_length=2000)


class PrebidUpdateIn(BaseModel):
    action: str
    question: str = Field("", max_length=2000)
    via: str = Field("", max_length=120)
    answer: str = Field("", max_length=2000)


@app.post("/api/tenders/{tender_id}/prebid")
def prebid_add(tender_id: int, body: PrebidIn, ctx: C):
    PB.add(ctx, tender_id, body.question, body.requirement_id, body.section, body.page, body.clause)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


@app.post("/api/tenders/{tender_id}/prebid/{qid}")
def prebid_update(tender_id: int, qid: int, body: PrebidUpdateIn, ctx: C):
    PB.update(ctx, tender_id, qid, body.action, body.question, body.via, body.answer)
    return V.tender_detail(ctx, T.get(ctx, tender_id))


@app.get("/api/tenders/{tender_id}/prebid.csv")
def prebid_csv(tender_id: int, ctx: C):
    t = T.get(ctx, tender_id)
    return csv_response(PB.letter_rows(ctx, t), f"{t.number}-prebid-queries.csv",
                        ["S.No", "Tender reference", "Clause / section", "Page", "Clause as written in the tender", "Query / clarification sought", "Status", "Buyer's reply"])


# ---------- contracts ----------

class ContractIn(BaseModel):
    number: str = Field(max_length=80)
    value: str
    tender_id: int | None = None
    title: str = Field("", max_length=200)
    buyer: str = Field("", max_length=200)
    starts_on: str | None = None
    ends_on: str | None = None
    po_qty: str | None = None


@app.get("/api/contracts")
def contracts(ctx: C):
    ctx.require("contract.view")
    return [V.contract_summary(ctx, c) for c in ctx.db.scalars(select(Contract).order_by(Contract.id.desc())).all()]


@app.post("/api/contracts")
def contract_create(body: ContractIn, ctx: C):
    c = K.create(ctx, body.number, body.value, body.tender_id, body.title, body.buyer, body.starts_on, body.ends_on, body.po_qty)
    return V.contract_detail(ctx, c)


@app.get("/api/contracts/{contract_id}")
def contract(contract_id: int, ctx: C):
    return V.contract_detail(ctx, K.get(ctx, contract_id))


class NoteIn(BaseModel):
    note: str = Field("", max_length=1000)


@app.post("/api/contracts/{contract_id}/ack")
def contract_ack(contract_id: int, body: NoteIn, ctx: C):
    return V.contract_detail(ctx, K.ack_differences(ctx, contract_id, body.note))


class MilestoneIn(BaseModel):
    title: str = Field(max_length=200)
    due: str
    kind: str = "milestone"


@app.post("/api/contracts/{contract_id}/milestones")
def milestone_add(contract_id: int, body: MilestoneIn, ctx: C):
    K.add_milestone(ctx, contract_id, body.title, body.due, body.kind)
    return V.contract_detail(ctx, K.get(ctx, contract_id))


@app.post("/api/milestones/{milestone_id}/done")
def milestone_done(milestone_id: int, body: NoteIn, ctx: C):
    m = K.complete_milestone(ctx, milestone_id, body.note)
    return V.contract_detail(ctx, K.get(ctx, m.contract_id))


class DeliveryIn(BaseModel):
    qty: str
    dispatched_on: str
    transport_doc: str = Field("", max_length=200)


@app.post("/api/contracts/{contract_id}/deliveries")
def delivery_add(contract_id: int, body: DeliveryIn, ctx: C):
    K.add_delivery(ctx, contract_id, body.qty, body.dispatched_on, body.transport_doc)
    return V.contract_detail(ctx, K.get(ctx, contract_id))


class ReceiptIn(BaseModel):
    received_on: str
    received_by: str = Field("", max_length=120)


@app.post("/api/deliveries/{delivery_id}/receipt")
def delivery_receipt(delivery_id: int, body: ReceiptIn, ctx: C):
    d = K.record_receipt(ctx, delivery_id, body.received_on, body.received_by)
    return V.contract_detail(ctx, K.get(ctx, d.contract_id))


class AcceptanceIn(BaseModel):
    status: str
    who: str = Field("", max_length=120)
    certificate: str = Field("", max_length=120)
    note: str = Field("", max_length=1000)


@app.post("/api/deliveries/{delivery_id}/acceptance")
def delivery_acceptance(delivery_id: int, body: AcceptanceIn, ctx: C):
    d = K.set_acceptance(ctx, delivery_id, body.status, body.who, body.certificate, body.note)
    return V.contract_detail(ctx, K.get(ctx, d.contract_id))


class ChangeIn(BaseModel):
    description: str = Field(max_length=2000)
    via: str
    participants: str = Field("", max_length=300)
    value_change: str = "0"
    days_change: int = Field(0, ge=-3650, le=3650)


@app.post("/api/contracts/{contract_id}/changes")
def change_add(contract_id: int, body: ChangeIn, ctx: C):
    K.raise_change(ctx, contract_id, body.description, body.via, body.participants, body.value_change, body.days_change)
    return V.contract_detail(ctx, K.get(ctx, contract_id))


class DecideChangeIn(BaseModel):
    approve: bool


@app.post("/api/changes/{change_id}/decide")
def change_decide(change_id: int, body: DecideChangeIn, ctx: C):
    x = K.decide_change(ctx, change_id, body.approve)
    return V.contract_detail(ctx, K.get(ctx, x.contract_id))


# ---------- money ----------

class InvoiceIn(BaseModel):
    number: str = Field(max_length=60)
    invoice_date: str
    amount: str
    channel: str
    channel_ref: str = Field("", max_length=200)
    credit_days: int = Field(30, ge=0, le=365)
    delivery_ids: list[int] = Field(default_factory=list, max_length=200)


@app.post("/api/contracts/{contract_id}/invoices")
def invoice_add(contract_id: int, body: InvoiceIn, ctx: C):
    K.add_invoice(ctx, contract_id, body.number, body.invoice_date, body.amount, body.channel, body.channel_ref, body.credit_days, body.delivery_ids)
    return V.contract_detail(ctx, K.get(ctx, contract_id))


class PoQtyIn(BaseModel):
    qty: str
    note: str = Field("", max_length=300)


@app.post("/api/contracts/{contract_id}/po-qty")
def contract_po_qty(contract_id: int, body: PoQtyIn, ctx: C):
    return V.contract_detail(ctx, K.set_po_qty(ctx, contract_id, body.qty, body.note))


class DepositReturnIn(BaseModel):
    kind: str
    ref: int
    returned_on: str
    note: str = Field("", max_length=200)


@app.post("/api/deposits/return")
def deposit_return(body: DepositReturnIn, ctx: C):
    K.record_deposit_return(ctx, body.kind, body.ref, body.returned_on, body.note)
    return AD.deposits(ctx)


@app.get("/api/calendar.ics")
def calendar(ctx: C):
    """Every dated item of the next 90 days, for a phone calendar. A one-off file, not a live feed."""
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    body = AD.to_ics(AD.timeline(ctx, 90), f"{ctx.company.name} (TenderBridge)", stamp)
    return Response(body, media_type="text/calendar; charset=utf-8",
                    headers={"content-disposition": f'attachment; filename="tenderbridge-dates-{business_today().isoformat()}.ics"'})


class PaymentIn(BaseModel):
    amount: str = "0"
    mode: str
    utr: str = Field("", max_length=80)
    paid_on: str | None = None
    tds: str = "0"
    other: str = "0"
    note: str = Field("", max_length=1000)


@app.post("/api/invoices/{invoice_id}/payments")
def payment_add(invoice_id: int, body: PaymentIn, ctx: C):
    K.add_payment(ctx, invoice_id, body.amount, body.mode, body.utr, body.paid_on, body.tds, body.other, body.note)
    return V.invoice(ctx, ctx.db.get(Invoice, invoice_id))


class ShortIn(BaseModel):
    reason: str = Field(max_length=1000)


@app.post("/api/invoices/{invoice_id}/close-short")
def invoice_short(invoice_id: int, body: ShortIn, ctx: C):
    return V.invoice(ctx, K.close_short(ctx, invoice_id, body.reason))


@app.post("/api/payments/{payment_id}/reverse")
def payment_reverse(payment_id: int, body: ShortIn, ctx: C):
    p = K.reverse_payment(ctx, payment_id, body.reason)
    return V.invoice(ctx, ctx.db.get(Invoice, p.invoice_id))


@app.get("/api/money")
def money(ctx: C):
    ctx.require("money.view")
    names = {c.id: (c.number, c.buyer) for c in ctx.db.scalars(select(Contract)).all()}
    inv = [{**V.invoice(ctx, i), "contract_id": i.contract_id, "contract": names[i.contract_id][0], "buyer": names[i.contract_id][1]}
           for i in ctx.db.scalars(select(Invoice).order_by(Invoice.due)).all()]
    return {"aging": K.aging(ctx), "strip": AD.aging_strip(ctx), "blocker": AD.biggest_blocker(ctx), "msme": AD.msme_status(ctx), "deposits": AD.deposits(ctx),
            "invoices": inv}


# ---------- insights and audit ----------

@app.get("/api/insights")
def insights(ctx: C):
    return I.insights(ctx)


@app.get("/api/audit")
def audit(ctx: C, entity: str | None = None, entity_id: str | None = None, q: str | None = None):
    ctx.require("audit.view")
    query = select(AuditEntry).order_by(AuditEntry.id.desc()).limit(300)
    if entity:
        query = query.where(AuditEntry.entity == entity)
    if entity_id:
        query = query.where(AuditEntry.entity_id == entity_id)
    if q:
        like = f"%{q.strip()[:60]}%"
        query = query.where(AuditEntry.detail.ilike(like) | AuditEntry.user_name.ilike(like) | AuditEntry.action.ilike(like))
    return [V.audit(a) for a in ctx.db.scalars(query).all()]


@app.get("/api/{rest:path}")
def unknown(rest: str):
    raise not_found("Endpoint")
