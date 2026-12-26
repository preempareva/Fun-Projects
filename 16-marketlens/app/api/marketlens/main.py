"""HTTP API. Run: uvicorn marketlens.main:app --port 8011 (the web app proxies /api to it)."""
import json
import logging
import math
import time
import uuid
from collections import defaultdict, deque
from collections.abc import Iterator
from datetime import date
from typing import Annotated, Any, Literal

from fastapi import BackgroundTasks, Depends, FastAPI, Request, Response
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.orm import Session

from . import worker
from .config import settings
from .context import Ctx
from .core import nse_market as NM
from .core import rules as R
from .core.csvio import CsvError, parse_bars
from .db import bind_user, new_session
from .errors import AppError, invalid, not_found
from .market import service as M
from .models import AuditEntry, Job, User
from .modules import ask as AK
from .modules import auth as AU
from .modules import marketinfo as MI
from .modules import paper as P
from .modules import portfolio as PF
from .modules import research as RS
from .modules import strategies as ST
from .modules import watch as WA
from .security import make_token, read_token

log = logging.getLogger("marketlens.api")
COOKIE = "ml_session"
HEADER = "x-marketlens"
DISCLAIMER = ("MarketLens is a research and practice tool, not investment advice. Prices may be delayed or SAMPLE (not real). "
              "Paper trades are SIMULATED. Past results do not predict future returns.")
if settings().env != "development" and (settings().jwt_secret.startswith("dev-only") or len(settings().jwt_secret) < 32):
    raise RuntimeError("Set MARKETLENS_JWT_SECRET to a long random value outside development")


def _finite(o: Any) -> Any:
    if isinstance(o, float):
        return o if math.isfinite(o) else None
    if isinstance(o, dict):
        return {k: _finite(v) for k, v in o.items()}
    if isinstance(o, list):
        return [_finite(v) for v in o]
    return o


class SafeJSON(JSONResponse):
    """JSON has no NaN or infinity: such values (an indicator before it has enough days) become null."""

    def render(self, content: Any) -> bytes:
        return json.dumps(_finite(content), ensure_ascii=False, separators=(",", ":")).encode("utf-8")


app = FastAPI(title="MarketLens API", version="0.1.0", docs_url="/api/docs", openapi_url="/api/openapi.json", default_response_class=SafeJSON)


def _err(request: Request, status: int, code: str, message: str, details: Any = None) -> JSONResponse:
    return SafeJSON({"error": {"code": code, "message": message, "details": details, "request_id": getattr(request.state, "request_id", "")}}, status_code=status)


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
    if request.method in ("POST", "PUT", "PATCH", "DELETE") and request.url.path.startswith("/api/") and request.headers.get(HEADER) != "1":
        return _err(request, 403, "FORBIDDEN", "Missing the 'X-MarketLens: 1' header. The web app sends it on every change; scripts and curl must add it too.")
    response = await call_next(request)
    response.headers["x-request-id"] = request.state.request_id
    response.headers["cache-control"] = "no-store"
    return response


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
        uid = int(claims["sub"])
        bind_user(db, uid)
        u = db.get(User, uid)
        if not u or u.token_version != claims.get("tv"):
            raise AppError("UNAUTHENTICATED", "Your session ended. Sign in again.", 401)
        yield Ctx(db=db, user_id=u.id, user_name=u.name, request_id=request.state.request_id)
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


DB = Annotated[Session, Depends(get_db, scope="function")]
C = Annotated[Ctx, Depends(get_ctx, scope="function")]


def _set_cookie(resp: Response, uid: int, tv: int) -> None:
    resp.set_cookie(COOKIE, make_token(uid, tv), httponly=True, samesite="lax", secure=settings().cookie_secure,
                    max_age=settings().session_hours * 3600, path="/")


_attempts: dict[str, deque] = defaultdict(deque)


def _throttle(key: str, limit: int = 10, window: float = 900) -> None:
    q, now = _attempts[key], time.monotonic()
    while q and now - q[0] > window:
        q.popleft()
    if len(q) >= limit:
        raise AppError("TOO_MANY", "Too many attempts. Wait 15 minutes and try again.", 429)
    q.append(now)


def _ip(request: Request) -> str:
    """The client address for throttling. Only the web proxy on this machine is trusted, and only for the
    hop it appended itself (the LAST X-Forwarded-For entry; web/server.mjs overwrites the header with the
    real peer). Earlier entries are whatever the client sent, so they are ignored."""
    peer = request.client.host if request.client else ""
    if peer in {"127.0.0.1", "::1"}:
        fwd = request.headers.get("x-forwarded-for", "").split(",")[-1].strip()
        if fwd:
            return fwd
    return peer


def _me(ctx: Ctx) -> dict:
    return {"user": {"id": ctx.user_id, "name": ctx.user_name, "email": ctx.user.email}, "settings": ctx.settings,
            "provider": settings().market_provider, "ai": settings().ai_provider != "none", "disclaimer": DISCLAIMER}


# ---------- auth ----------

class SignupIn(BaseModel):
    name: str = Field(max_length=120)
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)
    data_mode: str = "live"


class LoginIn(BaseModel):
    email: str = Field(max_length=254)
    password: str = Field(max_length=200)


@app.get("/api/health")
def health(db: DB):
    db.execute(select(1))
    return {"ok": True}


@app.get("/api/auth/demo")
def demo_account(db: DB):
    """Whether the SAMPLE-data demo account exists here (made by `python -m marketlens.sample`), so the sign-in page can offer it.
    Its password is public on purpose: the account holds only made-up data. Set MARKETLENS_PUBLIC=1 on any
    server other people can reach, and the endpoint reports no demo account."""
    import os
    if os.environ.get("MARKETLENS_PUBLIC") == "1":
        return {"available": False}
    from .sample import DEMO_EMAIL, DEMO_PASSWORD
    there = bool(db.execute(text("select email_taken(:e)"), {"e": DEMO_EMAIL}).scalar())
    return {"available": there, **({"email": DEMO_EMAIL, "password": DEMO_PASSWORD} if there else {})}


@app.post("/api/auth/signup")
def signup(body: SignupIn, request: Request, response: Response, db: DB):
    _throttle("signup:" + _ip(request), 20)
    u = AU.signup(db, body.name, body.email, body.password, body.data_mode)
    _set_cookie(response, u.id, u.token_version)
    return {"ok": True, "user": {"id": u.id, "name": u.name}}


@app.post("/api/auth/login")
def login(body: LoginIn, request: Request, response: Response, db: DB):
    _throttle("login:" + _ip(request))
    _throttle("login:" + body.email.strip().lower())
    row = AU.login(db, body.email, body.password)
    _set_cookie(response, row["id"], row["token_version"])
    return {"ok": True, "user": {"id": row["id"], "name": row["name"]}}


@app.post("/api/auth/logout")
def logout(request: Request, response: Response):
    """Bumps the token version, so a copy of the old session cookie stops working too (not just this browser's)."""
    claims = read_token(request.cookies.get(COOKIE, ""))
    if claims:
        db = new_session()
        try:
            uid = int(claims["sub"])
            bind_user(db, uid)
            u = db.get(User, uid)
            if u and u.token_version == claims.get("tv"):
                u.token_version += 1
            db.commit()
        except Exception:
            db.rollback()  # signing out never fails: the cookie is cleared either way
        finally:
            db.close()
    response.delete_cookie(COOKIE, path="/")
    return {"ok": True}


@app.get("/api/me")
def me(ctx: C):
    return _me(ctx)


class SettingsIn(BaseModel):
    capital: float | None = None
    risk_pct: float | None = None
    start_cash: float | None = None
    stock_limit_pct: float | None = None
    sector_limit_pct: float | None = None
    data_mode: str | None = None
    costs: dict[str, float] | None = None


@app.put("/api/settings")
def put_settings(body: SettingsIn, ctx: C):
    AU.update_settings(ctx, body.model_dump())
    return _me(ctx)


class PasswordIn(BaseModel):
    old: str = Field(max_length=200)
    new: str = Field(max_length=200)


@app.post("/api/auth/password")
def password(body: PasswordIn, response: Response, ctx: C):
    AU.change_password(ctx, body.old, body.new)
    _set_cookie(response, ctx.user_id, ctx.user.token_version)
    return {"ok": True}


# ---------- market data ----------

@app.get("/api/instruments")
def instruments(ctx: C):
    return [{"symbol": i.symbol, "name": i.name, "sector": i.sector, "kind": i.kind} for i in M.instruments(ctx)]


@app.get("/api/data/sources")
def data_sources(ctx: C):
    return {"rows": M.sources(ctx), "mode": ctx.settings["data_mode"], "provider": settings().market_provider,
            "note": "Yahoo Finance's chart endpoint is free but unofficial: delayed, for personal use, and it can change or stop. "
                    "When it fails, MarketLens shows SAMPLE prices and says so. "
                    + ("NSE data is on: announcements, insider trades, results, deals and price bands are read from NSE's public pages, "
                       "slowly and cached. NSE does not offer them as an official free API, so they can stop working."
                       if settings().nse_data else
                       "NSE's website is not read. Set MARKETLENS_NSE_DATA=true to add announcements, insider trades, results, deals "
                       "and price bands from NSE's public pages."),
            "nse_data": settings().nse_data, "news": settings().news_enabled}


class RefreshIn(BaseModel):
    symbols: list[str] | None = None
    force: bool = False


@app.post("/api/data/refresh")
def data_refresh(body: RefreshIn, background: BackgroundTasks, ctx: C):
    syms = [M.instrument(ctx, s).symbol for s in body.symbols] if body.symbols else None
    j = worker.enqueue(ctx, "refresh_prices", {"symbols": syms, "force": body.force})
    ctx.audit("prices.refresh", "job", j.id, ", ".join(syms) if syms else "all symbols")
    if settings().worker_inline:
        background.add_task(worker.drain)
    return {"job_id": j.id, "status": "queued", "note": "Prices are fetched one symbol at a time, about 1.5 seconds apart."}


@app.get("/api/market/status")
def market_status():
    """Open or closed, why, and when it next opens, from the NSE 2026 holiday list."""
    return NM.market_status()


@app.get("/api/info/status")
def info_status(ctx: C):
    return MI.status(ctx)


@app.post("/api/info/refresh")
def info_refresh(body: RefreshIn, background: BackgroundTasks, ctx: C):
    syms = [M.instrument(ctx, s).symbol for s in body.symbols] if body.symbols else None
    j = worker.enqueue(ctx, "refresh_info", {"symbols": syms, "force": body.force})
    ctx.audit("info.refresh", "job", j.id, ", ".join(syms) if syms else "all symbols")
    if settings().worker_inline:
        background.add_task(worker.drain)
    return {"job_id": j.id, "status": "queued", "note": "News and filings are fetched one source at a time, a second or two apart."}


@app.get("/api/info/{symbol}")
def info(symbol: str, ctx: C):
    return MI.for_symbol(ctx, M.instrument(ctx, symbol).symbol)


@app.get("/api/watch")
def watch_report(ctx: C):
    """The market watcher's forward test: latest calls, graded record, movers. It never trades."""
    return WA.report(ctx.db)


@app.get("/api/jobs/{job_id}")
def job(job_id: int, ctx: C):
    j = ctx.db.get(Job, job_id)
    if not j:
        raise not_found("Job")
    return {"id": j.id, "kind": j.kind, "status": j.status, "attempts": j.attempts, "last_error": j.last_error, "result": j.result}


class CsvIn(BaseModel):
    csv: str = Field(max_length=3_000_000)


@app.post("/api/data/import/{symbol}")
def import_prices(symbol: str, body: CsvIn, ctx: C):
    try:
        bars = parse_bars(body.csv)
    except CsvError as e:
        raise invalid(str(e))
    n = M.import_bars(ctx, symbol, bars)
    return {"imported": n, "from": bars[0]["d"], "to": bars[-1]["d"]}


@app.delete("/api/data/import/{symbol}")
def clear_prices(symbol: str, ctx: C):
    M.clear_import(ctx, symbol)
    return {"ok": True}


# ---------- today, research ----------

@app.get("/api/today")
def today(ctx: C):
    return {**RS.today(ctx), "disclaimer": DISCLAIMER}


@app.get("/api/research")
def research_list(ctx: C):
    """Every instrument with last close, day and month change and trend, for the Research list."""
    return RS.overview(ctx)


@app.get("/api/research/{symbol}")
def research(symbol: str, ctx: C, days: int = 260):
    return RS.company(ctx, symbol, max(20, min(days, 2000)))


@app.get("/api/watchlist")
def watchlist(ctx: C):
    return RS.watchlist(ctx)


@app.get("/api/watchlist/summary")
def watchlist_summary(ctx: C):
    """One line computed from the watchlist: how many rose, the biggest move, how many are far below their 200-day average."""
    return RS.watch_summary(ctx)


class WatchIn(BaseModel):
    symbol: str
    note: str = ""


@app.post("/api/watchlist")
def watch(body: WatchIn, ctx: C):
    RS.watch(ctx, body.symbol, body.note)
    return RS.watchlist(ctx)


@app.delete("/api/watchlist/{symbol}")
def unwatch(symbol: str, ctx: C):
    RS.unwatch(ctx, symbol)
    return RS.watchlist(ctx)


@app.get("/api/alerts")
def alerts(ctx: C):
    return {"alerts": RS.alerts(ctx), "kinds": {k: {"label": v[0], "unit": v[1]} for k, v in RS.A.ALERT_KINDS.items()}}


class AlertIn(BaseModel):
    symbol: str
    kind: str
    value: float


@app.post("/api/alerts")
def add_alert(body: AlertIn, ctx: C):
    RS.add_alert(ctx, body.symbol, body.kind, body.value)
    return {"alerts": RS.alerts(ctx)}


@app.delete("/api/alerts/{alert_id}")
def delete_alert(alert_id: int, ctx: C):
    RS.delete_alert(ctx, alert_id)
    return {"alerts": RS.alerts(ctx)}


@app.post("/api/alerts/check")
def check_alerts(ctx: C):
    return {"fired": RS.check_alerts(ctx)}


class AssumptionIn(BaseModel):
    text: str = ""
    metric: str | None = None
    op: str | None = None
    value: float | None = None


class ThesisIn(BaseModel):
    symbol: str
    title: str = Field(max_length=200)
    bull: str = ""
    bear: str = ""
    assumptions: list[AssumptionIn] = []
    review_date: date | None = None


@app.get("/api/theses")
def theses(ctx: C):
    return {"theses": RS.theses(ctx), "metrics": RS.A.THESIS_METRICS}


@app.post("/api/theses")
def add_thesis(body: ThesisIn, ctx: C):
    t = RS.save_thesis(ctx, body.symbol, body.title, body.bull, body.bear, [a.model_dump() for a in body.assumptions], body.review_date)
    return RS.thesis_view(ctx, t)


@app.put("/api/theses/{thesis_id}")
def edit_thesis(thesis_id: int, body: ThesisIn, ctx: C):
    t = RS.save_thesis(ctx, body.symbol, body.title, body.bull, body.bear, [a.model_dump() for a in body.assumptions], body.review_date, thesis_id)
    return RS.thesis_view(ctx, t)


class EvidenceIn(BaseModel):
    text: str = Field(max_length=1000)
    stance: str


@app.post("/api/theses/{thesis_id}/evidence")
def evidence(thesis_id: int, body: EvidenceIn, ctx: C):
    return RS.thesis_view(ctx, RS.add_evidence(ctx, thesis_id, body.text, body.stance))


class ReviewIn(BaseModel):
    next_review: date | None = None
    close: bool = False


@app.post("/api/theses/{thesis_id}/review")
def review(thesis_id: int, body: ReviewIn, ctx: C):
    return RS.thesis_view(ctx, RS.review_thesis(ctx, thesis_id, body.next_review, body.close))


class FilterIn(BaseModel):
    field: str
    op: str
    value: float


class ScreenIn(BaseModel):
    filters: list[FilterIn] = Field(default=[], max_length=10)
    sort_by: str | None = None


@app.post("/api/screener")
def screener(body: ScreenIn, ctx: C):
    return RS.screen(ctx, [f.model_dump() for f in body.filters], body.sort_by)


# ---------- portfolio, plans, journal ----------

@app.get("/api/portfolio")
def portfolio(ctx: C):
    return PF.summary(ctx)


@app.get("/api/portfolio/performance")
def performance(ctx: C):
    return PF.performance(ctx)


class TxnIn(BaseModel):
    d: date
    symbol: str
    side: str
    qty: int = Field(gt=0, le=10_000_000)
    price: float = Field(gt=0)
    fees: float | None = Field(default=None, ge=0)
    note: str = ""


@app.post("/api/transactions")
def add_txn(body: TxnIn, ctx: C):
    t = PF.add_txn(ctx, body.d, body.symbol, body.side, body.qty, body.price, body.fees, body.note)
    return {"id": t.id, "fees": t.fees}


@app.delete("/api/transactions/{txn_id}")
def delete_txn(txn_id: int, ctx: C):
    PF.delete_txn(ctx, txn_id)
    return {"ok": True}


@app.post("/api/transactions/import")
def import_txns(body: CsvIn, ctx: C):
    return PF.import_txns(ctx, body.csv)


class PlanIn(BaseModel):
    symbol: str
    entry: float
    stop: float
    target: float | None = None
    capital: float | None = None
    risk_pct: float | None = None
    notes: str = ""
    product: Literal["delivery", "intraday"] = "delivery"


class OddsIn(PlanIn):
    horizon: int = Field(20, ge=1, le=60)
    runs: int = Field(10000, ge=100, le=20000)


@app.post("/api/plans/size")
def plan_size(body: PlanIn, ctx: C):
    return PF.size(ctx, body.symbol, body.entry, body.stop, body.target, body.capital, body.risk_pct, body.product)


@app.post("/api/plans/odds")
def plan_odds(body: OddsIn, ctx: C):
    """Odds of target before stop: 10,000 bootstrapped paths plus a replay of history. Not a forecast."""
    return PF.odds(ctx, body.symbol, body.entry, body.stop, body.target, body.capital, body.risk_pct, body.product,
                   body.horizon, body.runs)


@app.post("/api/plans")
def save_plan(body: PlanIn, ctx: C):
    p = PF.save_plan(ctx, body.symbol, body.entry, body.stop, body.target, body.capital, body.risk_pct, body.notes)
    return {"id": p.id, "qty": p.qty}


@app.get("/api/plans")
def plans(ctx: C):
    return PF.plans(ctx)


class JournalIn(BaseModel):
    d: date
    title: str = Field(max_length=200)
    body: str = ""
    lesson: str = ""
    symbol: str = ""


@app.get("/api/journal")
def journal(ctx: C):
    return PF.journal(ctx)


@app.post("/api/journal")
def add_journal(body: JournalIn, ctx: C):
    j = PF.add_journal(ctx, body.d, body.title, body.body, body.lesson, body.symbol)
    return {"id": j.id}


@app.delete("/api/journal/{jid}")
def delete_journal(jid: int, ctx: C):
    PF.delete_journal(ctx, jid)
    return {"ok": True}


# ---------- strategies ----------

class RulesIn(BaseModel):
    entry: list[str] = Field(default=[], max_length=R.MAX_RULES)
    exit: list[str] = Field(default=[], max_length=R.MAX_RULES)
    stop_loss_pct: float | None = None
    take_profit_pct: float | None = None
    position_pct: float | None = 100
    template: str | None = None
    params: dict[str, float] = {}


class StrategyIn(BaseModel):
    name: str = Field(max_length=120)
    symbol: str
    template: str | None = None
    params: dict[str, float] | None = None
    rules: RulesIn | None = None


@app.get("/api/strategies")
def strategies(ctx: C):
    return ST.listing(ctx)


@app.get("/api/strategies/templates")
def strategy_templates():
    return ST.templates()


@app.post("/api/strategies")
def create_strategy(body: StrategyIn, ctx: C):
    st = ST.create(ctx, body.name, body.symbol, body.rules.model_dump() if body.rules else None, body.template, body.params)
    return ST.view(ctx, st)


@app.get("/api/strategies/{sid}")
def strategy(sid: int, ctx: C):
    return ST.view(ctx, ST._get(ctx, sid))


@app.post("/api/strategies/{sid}/versions")
def strategy_version(sid: int, body: RulesIn, ctx: C):
    return ST.view(ctx, ST.new_version(ctx, sid, body.model_dump()))


class BacktestIn(BaseModel):
    capital: float = Field(100000, ge=10000, le=1e9)


@app.post("/api/strategies/{sid}/backtest")
def backtest(sid: int, body: BacktestIn, ctx: C):
    return ST.run(ctx, sid, body.capital)


class MoveIn(BaseModel):
    to: str


@app.post("/api/strategies/{sid}/move")
def move(sid: int, body: MoveIn, ctx: C):
    return ST.view(ctx, ST.move(ctx, sid, body.to))


@app.post("/api/strategies/{sid}/paper-check")
def paper_check(sid: int, ctx: C):
    return ST.paper_check(ctx, sid)


# ---------- paper trading (SIMULATED) ----------

class OrderIn(BaseModel):
    client_order_id: str = Field(max_length=80)
    symbol: str
    side: str
    qty: int = Field(gt=0, le=10_000_000)
    order_type: str = "market"
    limit_price: float | None = None


@app.get("/api/paper")
def paper(ctx: C):
    return P.overview(ctx)


@app.post("/api/paper/orders")
def place_order(body: OrderIn, ctx: C):
    return P.place(ctx, body.client_order_id, body.symbol, body.side, body.qty, body.order_type, body.limit_price)


@app.post("/api/paper/preview")
def preview(body: OrderIn, ctx: C):
    return {"checks": P.preview(ctx, body.symbol, body.side, body.qty, body.order_type, body.limit_price)}


@app.post("/api/paper/orders/{order_id}/cancel")
def cancel(order_id: int, ctx: C):
    return P.cancel(ctx, order_id)


class KillIn(BaseModel):
    on: bool
    reason: str = ""


@app.post("/api/paper/kill-switch")
def kill_switch(body: KillIn, ctx: C):
    P.set_kill_switch(ctx, body.on, body.reason)
    return P.overview(ctx)


class RiskIn(BaseModel):
    max_position_pct: float | None = None
    max_exposure_pct: float | None = None
    daily_loss_pct: float | None = None
    stale_days: float | None = None


@app.put("/api/paper/risk")
def risk(body: RiskIn, ctx: C):
    P.update_risk(ctx, body.model_dump())
    return P.overview(ctx)


@app.post("/api/paper/process")
def process(ctx: C):
    return {"fills": P.process_open(ctx)}


@app.get("/api/broker")
def broker():
    return P.BROKER


# ---------- ask, audit ----------

class AskIn(BaseModel):
    question: str = Field(max_length=500)


@app.post("/api/ask")
def ask(body: AskIn, ctx: C):
    return AK.answer(ctx, body.question)


@app.get("/api/audit")
def audit(ctx: C, limit: int = 100):
    rows = ctx.db.scalars(select(AuditEntry).order_by(AuditEntry.id.desc()).limit(max(1, min(limit, 500)))).all()
    return [{"id": a.id, "action": a.action, "entity": a.entity, "entity_id": a.entity_id, "detail": a.detail, "at": a.created_at.isoformat()} for a in rows]
