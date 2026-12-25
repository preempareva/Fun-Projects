"""Company profile, turnover, past work and the document vault (versions and expiry)."""
import re

from sqlalchemy import select

from .. import storage
from ..context import Ctx
from ..errors import conflict, invalid, not_found
from ..models import Experience, Turnover, VaultDocument, VaultVersion
from .common import clean, day, dec, today

DOC_TYPES = {
    "gst": "GST registration", "pan": "PAN card", "udyam": "Udyam (MSE) registration", "iso_9001": "ISO 9001 certificate",
    "bis": "BIS licence", "oem_auth": "Manufacturer (OEM) authorisation", "turnover_cert": "Turnover certificate (CA)",
    "experience": "Work order / completion certificate", "epf": "EPF / ESI registration", "datasheet": "Product datasheet", "other": "Other",
}


def update_profile(ctx: Ctx, patch: dict) -> None:
    ctx.require("profile.edit")
    c, changed = ctx.company, []
    for k in ("name", "city", "gstin", "udyam"):
        if patch.get(k) is not None and clean(patch[k], 200) != getattr(c, k):
            if k == "name" and not clean(patch[k]):
                raise invalid("Company name is needed")
            setattr(c, k, clean(patch[k], 200 if k == "name" else 100 if k == "city" else 40))
            changed.append(k)
    for k in ("products", "sectors", "states"):
        if patch.get(k) is not None:
            v = [clean(x, 100) for x in patch[k] if clean(x)][:50]
            if v != getattr(c, k):
                setattr(c, k, v)
                changed.append(k)
    if changed:
        ctx.audit("profile.update", "company", c.id, ", ".join(changed))


def set_turnover(ctx: Ctx, fy: str, amount: object, document_id: int | None = None) -> Turnover:
    ctx.require("profile.edit")
    if not re.fullmatch(r"\d{4}-\d{2}", fy or ""):
        raise invalid("Financial year looks like 2025-26")
    amt = dec(amount, "Turnover")
    if amt <= 0:
        raise invalid("Turnover must be above 0")
    if document_id and not ctx.db.get(VaultDocument, document_id):
        raise not_found("Document")
    row = ctx.db.get(Turnover, (ctx.company_id, fy))
    if row:
        row.amount, row.document_id = amt, document_id
    else:
        row = Turnover(company_id=ctx.company_id, fy=fy, amount=amt, document_id=document_id)
        ctx.db.add(row)
    ctx.audit("profile.turnover", "company", fy, f"{amt}")
    return row


def turnover(ctx: Ctx) -> list[Turnover]:
    return list(ctx.db.scalars(select(Turnover).order_by(Turnover.fy)).all())


def add_experience(ctx: Ctx, title: str, buyer: str, value: object, completed_on: object = None, document_id: int | None = None) -> Experience:
    ctx.require("profile.edit")
    if not clean(title):
        raise invalid("Past work needs a title")
    v = dec(value, "Order value")
    if v <= 0:
        raise invalid("Order value must be above 0")
    e = Experience(company_id=ctx.company_id, title=clean(title, 200), buyer=clean(buyer, 200), value=v, completed_on=day(completed_on), document_id=document_id)
    ctx.db.add(e)
    ctx.db.flush()
    ctx.audit("profile.experience", "experience", e.id, f"{e.title}, {v}")
    return e


def experience(ctx: Ctx) -> list[Experience]:
    return list(ctx.db.scalars(select(Experience).order_by(Experience.value.desc())).all())


# ---------- vault ----------

def current(ctx: Ctx, doc_id: int) -> VaultVersion | None:
    return ctx.db.scalars(select(VaultVersion).where(VaultVersion.document_id == doc_id).order_by(VaultVersion.v.desc()).limit(1)).first()


def status(ctx: Ctx, v: VaultVersion | None) -> dict:
    if not v:
        return {"code": "missing", "label": "No file"}
    if not v.expires_on:
        return {"code": "valid", "label": "No expiry"}
    left = (v.expires_on - today()).days
    if left < 0:
        return {"code": "expired", "label": f"Expired {v.expires_on.isoformat()}", "days": left}
    if left <= ctx.company.expiring_days:
        return {"code": "expiring", "label": f"Expires in {left} day{'' if left == 1 else 's'}", "days": left}
    return {"code": "valid", "label": f"Valid to {v.expires_on.isoformat()}", "days": left}


def add_document(ctx: Ctx, type_: str, title: str, file_name: str, data: bytes | None = None, issued_on: object = None, expires_on: object = None) -> VaultDocument:
    ctx.require("vault.edit")
    if type_ not in DOC_TYPES:
        raise invalid("Pick what kind of document this is")
    d = VaultDocument(company_id=ctx.company_id, type=type_, title=clean(title, 200) or DOC_TYPES[type_])
    ctx.db.add(d)
    ctx.db.flush()
    _add_version(ctx, d, file_name, data, issued_on, expires_on)
    ctx.audit("vault.add", "vault", d.id, d.title + (f", expires {expires_on}" if expires_on else ""))
    return d


def _add_version(ctx: Ctx, d: VaultDocument, file_name: str, data: bytes | None, issued_on: object, expires_on: object) -> VaultVersion:
    issued, expires = day(issued_on, "Issued on"), day(expires_on, "Expires on")
    if issued and expires and expires < issued:
        raise invalid("Expiry is before the issue date")
    cur = current(ctx, d.id)
    payload = data if data is not None else f"{d.id}:{file_name}:{expires}:{(cur.v if cur else 0) + 1}".encode()
    key = storage.put(ctx.company_id, data, (file_name or "").rsplit(".", 1)[-1] if "." in (file_name or "") else "bin") if data else None
    v = VaultVersion(company_id=ctx.company_id, document_id=d.id, v=(cur.v if cur else 0) + 1, file_name=clean(file_name, 255) or d.title,
                     storage_key=key, sha256=storage.digest(payload), issued_on=issued, expires_on=expires, created_by=ctx.user_id)
    ctx.db.add(v)
    ctx.db.flush()
    ctx.cache.pop("vault", None)
    return v


def renew(ctx: Ctx, doc_id: int, file_name: str, data: bytes | None = None, issued_on: object = None, expires_on: object = None) -> VaultVersion:
    """A renewal is a new version; the old one stays, so earlier bids still show what was used."""
    ctx.require("vault.edit")
    d = ctx.db.get(VaultDocument, doc_id)
    if not d:
        raise not_found("Document")
    v = _add_version(ctx, d, file_name, data, issued_on, expires_on)
    ctx.audit("vault.renew", "vault", d.id, f"{d.title} v{v.v}" + (f", expires {v.expires_on}" if v.expires_on else ""))
    return v


def verify(ctx: Ctx, doc_id: int) -> VaultDocument:
    ctx.require("vault.edit")
    d = ctx.db.get(VaultDocument, doc_id)
    if not d:
        raise not_found("Document")
    if d.verified:
        raise conflict("ALREADY", "Already checked")
    d.verified = True
    ctx.audit("vault.verify", "vault", d.id, f"{d.title} checked against the original")
    return d


def documents(ctx: Ctx) -> list[tuple[VaultDocument, VaultVersion | None, dict, int]]:
    """Every document with its current version, status and version count.

    Two queries, remembered for the rest of the request (eligibility, Today and the bid score each ask many times);
    any vault write in this request clears it. The status is worked out fresh each call because it depends on today().
    """
    rows = ctx.cache.get("vault")
    if rows is None:
        docs = ctx.db.scalars(select(VaultDocument).order_by(VaultDocument.id)).all()
        latest: dict[int, VaultVersion] = {}
        count: dict[int, int] = {}
        for v in ctx.db.scalars(select(VaultVersion).order_by(VaultVersion.document_id, VaultVersion.v)).all():
            latest[v.document_id] = v
            count[v.document_id] = count.get(v.document_id, 0) + 1
        rows = [(d, latest.get(d.id), count.get(d.id, 0)) for d in docs]
        ctx.cache["vault"] = rows
    return [(d, v, status(ctx, v), n) for d, v, n in rows]


def best(ctx: Ctx, type_: str) -> tuple[VaultDocument | None, VaultVersion | None, dict]:
    """Best document of a type: valid first, then expiring, then expired (so the expired one can be named)."""
    rank = {"valid": 0, "expiring": 1, "expired": 2, "missing": 3}
    cands = [(d, v, s) for d, v, s, _ in documents(ctx) if d.type == type_]
    if not cands:
        return None, None, {"code": "missing", "label": "Not in the vault"}
    return sorted(cands, key=lambda x: rank[x[2]["code"]])[0]
