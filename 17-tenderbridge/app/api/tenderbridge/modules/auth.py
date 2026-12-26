"""Sign-up, sign-in, the people in a company, and sharing tenders with an external consultant."""
import secrets
from datetime import datetime, timezone

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..context import Ctx
from ..db import bind_tenant
from ..errors import AppError, conflict, invalid, not_found
from ..models import Task, Tender, TenderAccess, User
from ..security import ROLES, hash_password, password_problem, verify_password
from .common import clean

ROLE_HELP = "Role must be owner, bid_manager, finance, operations or consultant"


def _email(v: str) -> str:
    e = (v or "").strip().lower()
    if "@" not in e or "." not in e.split("@")[-1] or len(e) > 254:
        raise invalid("Enter a valid email")
    return e


def _password(pw: str) -> str:
    if p := password_problem(pw or ""):
        raise invalid(p)
    return pw


def email_taken(db: Session, email: str) -> bool:
    return bool(db.execute(text("select email_taken(:e)"), {"e": email}).scalar())


def signup(db: Session, company: str, city: str, name: str, email: str, password: str) -> User:
    """A new company with its first user as owner. The caller commits."""
    email, company, name = _email(email), (company or "").strip(), (name or "").strip()
    if not company or not name:
        raise invalid("Company name and your name are needed")
    _password(password)
    if email_taken(db, email):
        raise conflict("SIGNUP_FAILED", "We could not create an account with these details. If you already use TenderBridge, sign in or ask your company owner to add you.")
    cid = db.execute(text("select create_company(:n, :c)"), {"n": company[:200], "c": (city or "").strip()[:100]}).scalar_one()
    bind_tenant(db, cid, None, "owner")
    u = User(company_id=cid, email=email, name=name[:120], role="owner", password_hash=hash_password(password))
    db.add(u)
    db.flush()
    Ctx(db=db, company_id=cid, user_id=u.id, user_name=u.name, role="owner").audit("company.create", "company", cid, company)
    return u


def login(db: Session, email: str, password: str) -> dict:
    row = db.execute(text("select * from auth_lookup(:e)"), {"e": (email or "").strip().lower()}).mappings().first()
    ok = verify_password(password or "", row["password_hash"] if row else None)
    if not row or not ok or not row["active"]:
        raise AppError("BAD_LOGIN", "Email or password is wrong", 401)
    return dict(row)


def list_users(ctx: Ctx) -> list[User]:
    return list(ctx.db.scalars(select(User).order_by(User.id)).all())


def add_user(ctx: Ctx, name: str, email: str, role: str) -> tuple[User, str]:
    """Returns the user and a one-time password to hand over; they should change it."""
    ctx.require("users.manage")
    email = _email(email)
    if role not in ROLES:
        raise invalid(ROLE_HELP)
    if not (name or "").strip():
        raise invalid("Enter a name")
    if email_taken(ctx.db, email):
        raise conflict("EMAIL_TAKEN", "Someone already uses this email")
    temp = secrets.token_urlsafe(9)
    u = User(company_id=ctx.company_id, email=email, name=name.strip()[:120], role=role, password_hash=hash_password(temp))
    ctx.db.add(u)
    try:
        ctx.db.flush()
    except IntegrityError:
        raise conflict("EMAIL_TAKEN", "Someone already uses this email")
    ctx.audit("user.add", "user", u.id, f"{u.name} as {ROLES[role]}")
    return u, temp


def update_user(ctx: Ctx, user_id: int, role: str | None = None, active: bool | None = None, reason: str = "") -> User:
    """Deactivating someone signs them out at once (token_version), closes their tender access and hands their
    open tasks back to each tender's owner. The audit trail of what they did stays."""
    ctx.require("users.manage")
    u = ctx.db.get(User, user_id)
    if not u:
        raise not_found("User")
    owners = [x for x in list_users(ctx) if x.role == "owner" and x.active]
    losing_owner = u.role == "owner" and ((role and role != "owner") or active is False)
    if losing_owner and len(owners) <= 1:
        raise conflict("LAST_OWNER", "The company needs at least one active owner")
    changes = []
    if role and role != u.role:
        if role not in ROLES:
            raise invalid(ROLE_HELP)
        changes.append(f"role {u.role} to {role}")
        u.role = role
    if active is not None and active != u.active:
        u.active = active
        if active:
            u.revoked_at, u.revoked_reason = None, ""
            changes.append("reactivated")
        else:
            now = datetime.now(timezone.utc)
            u.revoked_at, u.revoked_reason = now, clean(reason) or "Access removed"
            for a in ctx.db.scalars(select(TenderAccess).where(TenderAccess.user_id == u.id, TenderAccess.revoked_at.is_(None))).all():
                a.revoked_at = now
            moved = 0
            for k in ctx.db.scalars(select(Task).where(Task.owner_id == u.id, Task.status.notin_(("Approved", "Submitted", "Complete")))).all():
                t = ctx.db.get(Tender, k.tender_id)
                k.owner_id = t.owner_id if t and t.owner_id != u.id else ctx.user_id
                moved += 1
            changes.append(f"access revoked ({u.revoked_reason})" + (f", {moved} open task(s) handed back" if moved else ""))
    if changes:
        u.token_version += 1  # signs them out everywhere, so the change applies at once
        ctx.audit("user.update", "user", u.id, f"{u.name}: " + ", ".join(changes))
    return u


def share_tender(ctx: Ctx, tender_id: int, user_id: int) -> TenderAccess:
    """An external consultant sees only the tenders shared with them."""
    ctx.require("users.manage")
    t = ctx.db.get(Tender, tender_id)
    u = ctx.db.get(User, user_id)
    if not t:
        raise not_found("Tender")
    if not u or not u.active:
        raise invalid("Pick someone who still has access")
    if u.role != "consultant":
        raise invalid(f"{u.name} already sees every tender; sharing is only for external consultants")
    if ctx.db.scalars(select(TenderAccess).where(TenderAccess.user_id == u.id, TenderAccess.tender_id == t.id, TenderAccess.revoked_at.is_(None))).first():
        raise conflict("ALREADY", f"{t.number} is already shared with {u.name}")
    a = TenderAccess(company_id=ctx.company_id, tender_id=t.id, user_id=u.id, granted_by=ctx.user_id)
    ctx.db.add(a)
    ctx.db.flush()
    ctx.audit("access.share", "tender", t.number, f"shared with {u.name} (consultant)")
    return a


def unshare_tender(ctx: Ctx, tender_id: int, user_id: int) -> None:
    ctx.require("users.manage")
    t = ctx.db.get(Tender, tender_id)
    a = ctx.db.scalars(select(TenderAccess).where(TenderAccess.user_id == user_id, TenderAccess.tender_id == tender_id, TenderAccess.revoked_at.is_(None))).first()
    if not t or not a:
        raise not_found("Sharing")
    a.revoked_at = datetime.now(timezone.utc)
    u = ctx.db.get(User, user_id)
    for k in ctx.db.scalars(select(Task).where(Task.tender_id == t.id, Task.owner_id == user_id)).all():
        k.owner_id = t.owner_id
    ctx.audit("access.unshare", "tender", t.number, f"no longer shared with {u.name if u else user_id}")


def shares(ctx: Ctx, tender_id: int) -> list[TenderAccess]:
    return list(ctx.db.scalars(select(TenderAccess).where(TenderAccess.tender_id == tender_id).order_by(TenderAccess.id)).all())


def change_password(ctx: Ctx, old: str, new: str) -> None:
    u = ctx.db.get(User, ctx.user_id)
    if not verify_password(old or "", u.password_hash):
        raise AppError("BAD_LOGIN", "Current password is wrong", 401)
    u.password_hash = hash_password(_password(new))
    u.token_version += 1
    ctx.audit("user.password", "user", u.id, "changed own password")
