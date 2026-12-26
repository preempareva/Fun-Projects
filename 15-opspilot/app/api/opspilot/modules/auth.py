"""Sign-up, sign-in and the people in a company."""
import secrets

from sqlalchemy import select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..context import Ctx
from ..db import bind_tenant
from ..errors import AppError, conflict, invalid, not_found
from ..models import User
from ..security import ROLES, hash_password, password_problem, verify_password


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
        # neutral wording: signup must not confirm which emails have accounts
        raise invalid("We could not create an account with these details. If you already use OpsPilot, sign in or ask your owner to add you.")
    cid = db.execute(text("select create_company(:n, :c)"), {"n": company[:200], "c": (city or "").strip()[:100]}).scalar_one()
    bind_tenant(db, cid)
    u = User(company_id=cid, email=email, name=name[:120], role="owner", password_hash=hash_password(password))
    db.add(u)
    db.flush()
    ctx = Ctx(db=db, company_id=cid, user_id=u.id, user_name=u.name, role="owner")
    ctx.audit("company.create", "company", cid, company)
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
        raise invalid("Role must be owner, manager or operator")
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
    ctx.audit("user.add", "user", u.id, f"{u.name} as {role}")
    return u, temp


def update_user(ctx: Ctx, user_id: int, role: str | None = None, active: bool | None = None) -> User:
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
            raise invalid("Role must be owner, manager or operator")
        changes.append(f"role {u.role} to {role}")
        u.role = role
    if active is not None and active != u.active:
        changes.append("reactivated" if active else "deactivated")
        u.active = active
    if changes:
        u.token_version += 1  # signs them out everywhere, so the new rights apply at once
        ctx.audit("user.update", "user", u.id, f"{u.name}: " + ", ".join(changes))
    return u


def change_password(ctx: Ctx, old: str, new: str) -> None:
    u = ctx.db.get(User, ctx.user_id)
    if not verify_password(old or "", u.password_hash):
        raise AppError("BAD_LOGIN", "Current password is wrong", 401)
    u.password_hash = hash_password(_password(new))
    u.token_version += 1
    ctx.audit("user.password", "user", u.id, "changed own password")
