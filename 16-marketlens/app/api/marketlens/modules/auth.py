"""Sign-up, sign-in and personal settings. Each account sees only its own data."""
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..context import DEFAULT_SETTINGS, Ctx
from ..db import bind_user
from ..errors import AppError, conflict, invalid
from ..models import User
from ..security import hash_password, password_problem, verify_password


def _email(v: str) -> str:
    e = (v or "").strip().lower()
    if "@" not in e or "." not in e.split("@")[-1] or len(e) > 254:
        raise invalid("Enter a valid email")
    return e


def signup(db: Session, name: str, email: str, password: str, data_mode: str = "live") -> User:
    """A new account. The caller commits."""
    email, name = _email(email), (name or "").strip()
    if not name:
        raise invalid("Enter your name")
    if p := password_problem(password or ""):
        raise invalid(p)
    if db.execute(text("select email_taken(:e)"), {"e": email}).scalar():
        raise conflict("EMAIL_TAKEN", "An account with this email already exists. Sign in instead.")
    s = {**DEFAULT_SETTINGS, "data_mode": data_mode if data_mode in ("live", "sample") else "live"}
    import json

    uid = db.execute(text("select create_user(:e, :n, :h, cast(:s as jsonb))"),
                     {"e": email, "n": name[:120], "h": hash_password(password), "s": json.dumps(s)}).scalar_one()
    bind_user(db, uid)
    Ctx(db=db, user_id=uid, user_name=name).audit("account.create", "user", uid, email)
    return db.get(User, uid)


def login(db: Session, email: str, password: str) -> dict:
    row = db.execute(text("select * from auth_lookup(:e)"), {"e": (email or "").strip().lower()}).mappings().first()
    ok = verify_password(password or "", row["password_hash"] if row else None)
    if not row or not ok:
        raise AppError("BAD_LOGIN", "Email or password is wrong", 401)
    return dict(row)


SETTING_RULES = {
    "capital": (1000, 1e10), "risk_pct": (0.1, 10), "start_cash": (1000, 1e10), "stock_limit_pct": (1, 100), "sector_limit_pct": (1, 100),
}
COST_RULES = {"brokerage_pct": (0, 5), "brokerage_max": (0, 10000), "stt_pct": (0, 5), "exchange_pct": (0, 1), "sebi_per_crore": (0, 1000),
              "stamp_buy_pct": (0, 1), "gst_pct": (0, 50), "slippage_bps": (0, 500)}


def update_settings(ctx: Ctx, changes: dict) -> dict:
    s = dict(ctx.settings)
    for k, v in changes.items():
        if v is None:
            continue
        if k == "data_mode":
            if v not in ("live", "sample"):
                raise invalid("Data mode must be live or sample")
            s[k] = v
        elif k == "costs":
            c = dict(s.get("costs") or {})
            for ck, cv in (v or {}).items():
                if ck not in COST_RULES:
                    raise invalid(f"Unknown charge {ck}")
                lo, hi = COST_RULES[ck]
                if not lo <= float(cv) <= hi:
                    raise invalid(f"{ck} must be between {lo:g} and {hi:g}")
                c[ck] = float(cv)
            s["costs"] = c
        elif k in SETTING_RULES:
            lo, hi = SETTING_RULES[k]
            if not lo <= float(v) <= hi:
                raise invalid(f"{k.replace('_', ' ')} must be between {lo:g} and {hi:g}")
            s[k] = float(v)
        else:
            raise invalid(f"Unknown setting {k}")
    ctx.user.settings = s
    ctx.cache.clear()
    ctx.audit("settings.update", "user", ctx.user_id, ", ".join(sorted(k for k, v in changes.items() if v is not None)))
    return s


def change_password(ctx: Ctx, old: str, new: str) -> None:
    u = ctx.user
    if not verify_password(old or "", u.password_hash):
        raise AppError("BAD_LOGIN", "Current password is wrong", 401)
    if p := password_problem(new or ""):
        raise invalid(p)
    u.password_hash = hash_password(new)
    u.token_version += 1
    ctx.audit("account.password", "user", u.id, "changed password")
