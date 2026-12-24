"""Passwords, session tokens and who may do what."""
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerifyMismatchError

from .config import settings
from .errors import forbidden

_ph = PasswordHasher()
# verified against when the email does not exist, so a wrong email takes as long as a wrong password
_DUMMY = _ph.hash("not-a-real-password")

ROLES = {"owner": "Owner", "bid_manager": "Bid manager", "finance": "Finance", "operations": "Operations", "consultant": "External consultant"}
ALL = set(ROLES)
PERMS: dict[str, set[str]] = {
    "tender.create": {"owner", "bid_manager"},
    "tender.view": ALL,
    "req.edit": {"owner", "bid_manager", "consultant"},
    "decision.make": {"owner", "bid_manager"},
    "decision.override": {"owner"},
    "task.edit": ALL,
    "task.approve": {"owner", "bid_manager"},
    "pricing.view": {"owner", "bid_manager", "finance"},
    "pricing.edit": {"owner", "bid_manager", "finance"},
    "pricing.approve": {"owner", "bid_manager"},
    "pricing.approve_high": {"owner"},
    "submission.record": {"owner", "bid_manager"},
    "signoff": {"owner", "bid_manager"},
    "vault.view": {"owner", "bid_manager", "finance", "operations"},
    "vault.edit": {"owner", "bid_manager", "finance"},
    "profile.edit": {"owner", "bid_manager"},
    "contract.view": {"owner", "bid_manager", "finance", "operations"},
    "contract.edit": {"owner", "bid_manager", "operations"},
    "contract.approve_change": {"owner"},
    "money.view": {"owner", "bid_manager", "finance"},
    "money.edit": {"owner", "finance"},
    "insights.view": {"owner", "bid_manager", "finance"},
    "users.manage": {"owner"},
    "settings": {"owner"},
    "audit.view": {"owner", "bid_manager"},
}


def hash_password(pw: str) -> str:
    return _ph.hash(pw)


def verify_password(pw: str, hashed: str | None) -> bool:
    try:
        return _ph.verify(hashed or _DUMMY, pw) and hashed is not None
    except (VerifyMismatchError, InvalidHashError):
        return False


def password_problem(pw: str) -> str | None:
    if len(pw) < 10:
        return "Use at least 10 characters"
    if pw.lower() in {"password123", "1234567890", "qwertyuiop"}:
        return "That password is too common"
    return None


def make_token(user_id: int, company_id: int, token_version: int) -> str:
    now = datetime.now(timezone.utc)
    return jwt.encode({"sub": str(user_id), "cid": company_id, "tv": token_version, "iat": now,
                       "exp": now + timedelta(hours=settings().session_hours)}, settings().jwt_secret, algorithm="HS256")


def read_token(token: str) -> dict | None:
    try:
        return jwt.decode(token, settings().jwt_secret, algorithms=["HS256"], options={"require": ["exp", "sub", "cid"]})
    except jwt.PyJWTError:
        return None


def can(role: str, action: str) -> bool:
    return role in PERMS.get(action, set())


def require(role: str, action: str) -> None:
    if not can(role, action):
        raise forbidden(f"{ROLES.get(role, role)} cannot do this ({action}). Ask the owner or the bid manager.")
