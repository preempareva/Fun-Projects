"""Tenders: intake, immutable versions, reading (rules, then optionally AI), human review,
corrigendum comparison, eligibility and the bid / no-bid decision."""
import io
import re
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from .. import storage
from ..context import Ctx
from ..errors import blocked, conflict, invalid, not_found
from ..extraction import ai as AI
from ..extraction import merge as M
from ..extraction import rules as R
from ..models import Amendment, Job, Requirement, Task, Tender, TenderVersion, User
from ..security import can
from . import profile as P
from .common import add_days, clean, now, today

CHANNELS = {"portal": "Tender portal", "email": "Email", "whatsapp": "WhatsApp forward", "paper": "Paper copy", "gem": "GeM"}
LIVE = ("Reviewing", "Bidding", "Ready")
TEXT_TYPES = {"text/plain", "text/csv", "message/rfc822"}
PDF = "application/pdf"
RESULT = {"meets": "Meets", "fails": "Does not meet", "expired": "Evidence expired", "missing": "Evidence missing",
          "review": "Needs human review", "info": "For information"}


def get(ctx: Ctx, tender_id: int, lock: bool = False, archived_ok: bool = False) -> Tender:
    """lock=True takes SELECT ... FOR UPDATE on the row and re-reads it, so two requests that read-modify-write the
    JSON columns (pricing, decision, sign-off, outcome, EMD refund, pre-bid queries) queue instead of losing an update.
    Every write path that changes the tender row passes lock=True."""
    # row-level security hides tenders not shared with a consultant
    t = ctx.db.get(Tender, tender_id, with_for_update=True, populate_existing=True) if lock else ctx.db.get(Tender, tender_id)
    if not t:
        raise not_found("Tender")
    if lock and t.archived and not archived_ok:
        raise conflict("ARCHIVED", f"{t.number} is archived ({t.archived.get('reason', '')}). Restore it before changing it.")
    return t


def archive(ctx: Ctx, tender_id: int, reason: str) -> Tender:
    """Void a tender entered by mistake (or no longer wanted). Nothing is deleted: the row, versions and audit stay."""
    ctx.require("tender.create")
    t = get(ctx, tender_id, lock=True, archived_ok=True)
    if t.archived:
        raise conflict("ARCHIVED", f"{t.number} is already archived")
    if not clean(reason):
        raise invalid("Say why it is being archived")
    t.archived = {"by": ctx.user_name, "at": now().isoformat(timespec="seconds"), "reason": clean(reason)}
    ctx.audit("tender.archive", "tender", t.number, clean(reason))
    return t


def restore(ctx: Ctx, tender_id: int, reason: str = "") -> Tender:
    ctx.require("tender.create")
    t = get(ctx, tender_id, lock=True, archived_ok=True)
    if not t.archived:
        raise conflict("NOT_ARCHIVED", f"{t.number} is not archived")
    t.archived = None
    ctx.audit("tender.restore", "tender", t.number, clean(reason) or "restored")
    return t


def versions(ctx: Ctx, t: Tender) -> list[TenderVersion]:
    return list(ctx.db.scalars(select(TenderVersion).where(TenderVersion.tender_id == t.id).order_by(TenderVersion.v)).all())


def latest_v(ctx: Ctx, t: Tender) -> int:
    return max((v.v for v in versions(ctx, t)), default=0)


def active_reqs(ctx: Ctx, t: Tender) -> list[Requirement]:
    return list(ctx.db.scalars(select(Requirement).where(Requirement.tender_id == t.id, Requirement.active.is_(True)).order_by(Requirement.id)).all())


def req_by_key(ctx: Ctx, t: Tender, key: str) -> Requirement | None:
    return next((r for r in active_reqs(ctx, t) if r.key == key), None)


def tasks(ctx: Ctx, t: Tender) -> list[Task]:
    return list(ctx.db.scalars(select(Task).where(Task.tender_id == t.id).order_by(Task.id)).all())


def amendments(ctx: Ctx, t: Tender) -> list[Amendment]:
    return list(ctx.db.scalars(select(Amendment).where(Amendment.tender_id == t.id).order_by(Amendment.version)).all())


# ---------- intake ----------

def pdf_text(data: bytes) -> str:
    """Text from a text-based PDF, with page markers so every clause keeps its page. Scans give ''."""
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    return "\n".join(f"--- Page {i} ---\n{page.extract_text() or ''}" for i, page in enumerate(reader.pages[:80], start=1))


def _read_upload(text: str, data: bytes | None, content_type: str) -> tuple[str, str]:
    """(text, note). The text is fixed at upload and never changes afterwards."""
    if data is None:
        return text, ""
    if content_type in TEXT_TYPES:
        return data.decode("utf-8", errors="replace"), ""
    if content_type == PDF:
        try:
            t = pdf_text(data)
        except Exception:
            return "", "The PDF could not be opened."
        if not re.sub(r"--- Page \d+ ---", "", t).strip():
            return "", "This PDF is a scan with no text inside. TenderBridge does not do OCR: paste the text, or type the key clauses."
        return t, ""
    raise invalid("Upload a PDF with text, or a .txt file (scans and photos are not read: there is no OCR)")


def _new_version(ctx: Ctx, t: Tender, kind: str, file_name: str, text: str, data: bytes | None, content_type: str) -> TenderVersion:
    body, note = _read_upload(text or "", data, content_type)
    body = body.replace("\x00", "")  # Postgres text cannot hold NUL; a pasted NUL is never meaningful
    if data is None and not body.strip():
        raise invalid("Paste the tender text or upload a text-based PDF")
    raw = data if data is not None else body.encode()
    sha = storage.digest(raw)
    if ctx.db.scalars(select(TenderVersion).where(TenderVersion.tender_id == t.id, TenderVersion.sha256 == sha)).first():
        raise conflict("DUPLICATE", "This exact file is already a version of this tender.")
    key = storage.put(ctx.company_id, data, (file_name or "").rsplit(".", 1)[-1] if "." in (file_name or "") else "bin") if data is not None else None
    v = TenderVersion(company_id=ctx.company_id, tender_id=t.id, v=latest_v(ctx, t) + 1, kind=kind, file_name=clean(file_name, 255) or f"{t.title}.txt",
                      content_type=content_type, storage_key=key, size_bytes=len(raw), sha256=sha, text=body[:400_000],
                      status="queued" if body.strip() else "failed", extraction=None if body.strip() else {"error": note}, created_by=ctx.user_id)
    ctx.db.add(v)
    try:
        ctx.db.flush()
    except IntegrityError:
        raise conflict("DUPLICATE", "This exact file is already a version of this tender.")
    if body.strip():
        ctx.db.add(Job(company_id=ctx.company_id, kind="extract", payload={"version_id": v.id}))
    ctx.audit("tender.version", "tender", t.number, f"v{v.v} {kind} {v.file_name} (sha256 {sha[:12]})" + (f"; {note}" if note else ""))
    return v


def create(ctx: Ctx, title: str, buyer: str = "", ref: str = "", channel: str = "portal", url: str = "", file_name: str = "",
           text: str = "", data: bytes | None = None, content_type: str = "text/plain", received_at: datetime | None = None) -> tuple[Tender, TenderVersion]:
    ctx.require("tender.create")
    if not clean(title):
        raise invalid("Give the tender a short name")
    if channel not in CHANNELS:
        raise invalid("Where did this tender come from? portal, email, whatsapp, paper or gem")
    if data is None and not (text or "").strip():
        raise invalid("Paste the tender text or upload a text-based PDF")
    # same digest as _new_version stores, so the same file or pasted text is caught across the company
    sha = storage.digest(data if data is not None else (text or "").replace("\x00", "").encode())
    same = ctx.db.execute(select(Tender.id, Tender.number, Tender.title).join(TenderVersion, TenderVersion.tender_id == Tender.id)
                          .where(TenderVersion.sha256 == sha).limit(1)).first()
    if same:
        raise conflict("DUPLICATE_TENDER", f"This document is already in {same.number} ({same.title}). Open that tender instead.",
                       {"tender_id": same.id, "number": same.number, "url": f"/tenders/{same.id}"})
    t = Tender(company_id=ctx.company_id, number=ctx.next_number("tender", "TB"), title=clean(title, 200), buyer=clean(buyer, 200), ref=clean(ref, 120),
               channel=channel, source_url=clean(url, 500), received_at=received_at or now(), owner_id=ctx.user_id,
               pricing=blank_pricing())
    ctx.db.add(t)
    ctx.db.flush()
    ctx.audit("tender.create", "tender", t.number, f"{t.title} ({CHANNELS[channel]})")
    return t, _new_version(ctx, t, "original", file_name, text, data, content_type)


def add_version(ctx: Ctx, tender_id: int, file_name: str = "", text: str = "", data: bytes | None = None, content_type: str = "text/plain") -> TenderVersion:
    ctx.require("tender.create")
    t = get(ctx, tender_id, lock=True)
    if t.stage not in LIVE:
        raise conflict("BAD_MOVE", f"{t.number} is {t.stage}; a corrigendum can only be added while the tender is live")
    return _new_version(ctx, t, "corrigendum", file_name, text, data, content_type)


def blank_pricing() -> dict:
    return {"freight": 0, "other_costs": 0, "gst_pct": 18, "margin_pct": 12, "emd_mode": "bg", "emd_amount": 0,
            "bg_commission_pct": 1.5, "interest_pct": 10, "emd_months": 6}


# ---------- reading (runs in the worker) ----------

def ai_request(ctx: Ctx, version_id: int) -> tuple[str, str] | None:
    """Read-only. The (system, prompt) for the AI reader, or None. The worker sends it with no transaction open."""
    if not AI.reader():
        return None
    v = ctx.db.get(TenderVersion, version_id)
    if not v or v.status != "queued" or not v.text.strip():
        return None
    return M.SYSTEM, M.prompt(v.text, R.extract(v.text))


def ask_ai(req: tuple[str, str] | None) -> tuple[dict | None, str]:
    """(answer, note). Never raises: a missing or failing reader leaves the rules result in charge."""
    reader = AI.reader()
    if not req or not reader:
        return None, ""
    try:
        return reader.read(*req), ""
    except AI.AIUnavailable as e:
        return None, f"AI not used: {e}"


def extract_version(ctx: Ctx, version_id: int, ai: tuple[dict | None, str] | None = None) -> TenderVersion:
    """Idempotent: a version that was already read is left alone, so a retried job changes nothing."""
    v = ctx.db.get(TenderVersion, version_id)
    if not v:
        raise not_found("Tender version")
    if v.status != "queued":
        return v
    t = get(ctx, v.tender_id, lock=True, archived_ok=True)
    ex = R.extract(v.text)
    answer, note = ai if ai is not None else (None, "")
    if answer is not None:
        ex = M.merge(ex, answer, v.text)
    ex["ai_note"] = note
    t.flags = ex["flags"]
    if ex["flags"]:
        ctx.audit("tender.flag", "tender", t.number, f'Instruction-like text found and ignored: "{ex["flags"][0]["text"]}"', auto=True)
    if v.v == 1:
        for r in ex["requirements"]:
            ctx.db.add(_req_row(ctx, t, 1, r))
        ctx.db.flush()
        ctx.audit("tender.extract", "tender", t.number, f"{ex['method']}: {len(ex['requirements'])} requirements, lowest confidence "
                  f"{round(ex['overall'] * 100)}%" + (f"; {note}" if note else ""), auto=True)
    else:
        _amend(ctx, t, v.v, ex)
    _sync_deadline(ctx, t)
    v.extraction = {"method": ex["method"], "overall": ex["overall"], "count": len(ex["requirements"]), "ai_note": note, "clauses": ex["clauses"]}
    v.status = "read"
    return v


def _req_row(ctx: Ctx, t: Tender, version: int, r: dict) -> Requirement:
    return Requirement(company_id=ctx.company_id, tender_id=t.id, version=version, key=r["key"], category=r["category"], label=r["label"][:200],
                       value=r["value"], display=str(r["display"]), clause=r["clause"], page=r["page"], section=(r["section"] or "")[:200],
                       confidence=Decimal(str(r["confidence"])), method=r["method"][:30], mandatory=r["mandatory"], ambiguous=r["ambiguous"],
                       risk=r["risk"], doc_type=r.get("doc_type") or "", note=r.get("note") or "")


def _sync_deadline(ctx: Ctx, t: Tender) -> None:
    ctx.db.flush()
    r = req_by_key(ctx, t, "bid_due")
    t.deadline = str(r.value)[:16] if r and r.value else ""


def _norm(s: str) -> str:
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


def task_needed(r: Requirement) -> bool:
    return r.mandatory and r.status != "removed" and r.category in ("eligibility", "emd", "form")


def task_title(r: Requirement) -> str:
    if r.category == "form":
        return "Fill and sign " + re.sub(r"^Declaration: ", "declaration: ", r.label)
    if r.key == "emd":
        return f"Arrange EMD {r.display}"
    return f"Attach {r.label}"


def deadline_day(t: Tender) -> date | None:
    try:
        return date.fromisoformat(t.deadline[:10]) if t.deadline else None
    except ValueError:
        return None


def new_task(ctx: Ctx, t: Tender, r: Requirement | None, **extra) -> Task:
    dl = deadline_day(t)
    k = Task(company_id=ctx.company_id, tender_id=t.id, req_key=r.key if r else "", title=task_title(r) if r else "", owner_id=t.owner_id,
             due=add_days(dl, -2) if dl else None, status="Not started", needs_evidence=bool(r and r.doc_type), doc_type=(r.doc_type if r else ""),
             deadline_dependent=bool(r and r.key == "emd"), history=[])
    for a, b in extra.items():
        setattr(k, a, b)
    ctx.db.add(k)
    return k


def _amend(ctx: Ctx, t: Tender, vno: int, ex: dict) -> Amendment:
    """Corrigendum: compare by requirement key. Unchanged clauses keep their human review; changed ones are
    replaced (old row kept, inactive), their tasks reopen, and a price or sign-off made for the old terms is cleared."""
    old = active_reqs(ctx, t)
    by_key = {r["key"]: r for r in ex["requirements"]}
    changes = []
    for o in old:
        n = by_key.pop(o.key, None)
        if n is None:
            if o.status == "added":
                continue
            changes.append({"key": o.key, "label": o.label, "type": "removed", "old": o.display, "new": "", "old_clause": o.clause, "new_clause": ""})
            o.active, o.superseded_by = False, vno
            continue
        same = _norm(o.clause) == _norm(n["clause"])
        if same or (str(o.display) == str(n["display"]) and o.status != "corrected"):
            continue
        changes.append({"key": o.key, "label": o.label, "type": "changed", "old": o.display, "new": n["display"], "old_clause": o.clause,
                        "new_clause": n["clause"], "page": n["page"], "section": n["section"], "had_correction": o.status == "corrected"})
        o.active, o.superseded_by = False, vno
        ctx.db.flush()
        ctx.db.add(_req_row(ctx, t, vno, n))
    for n in by_key.values():
        changes.append({"key": n["key"], "label": n["label"], "type": "added", "old": "", "new": n["display"], "old_clause": "",
                        "new_clause": n["clause"], "page": n["page"], "section": n["section"]})
        ctx.db.add(_req_row(ctx, t, vno, n))
    ctx.db.flush()
    keys = {c["key"] for c in changes}
    _sync_deadline(ctx, t)
    dl = deadline_day(t)
    reopened = []
    for k in tasks(ctx, t):
        nr = req_by_key(ctx, t, k.req_key) if k.req_key in keys else None
        if nr:
            k.title = task_title(nr)
        if k.deadline_dependent and "bid_due" in keys and dl:
            k.due = add_days(dl, -1 if k.req_key in ("pricing", "review") else -2)
        hit = k.req_key in keys or (k.deadline_dependent and "bid_due" in keys)
        if hit and k.status != "Not started":
            why = ", ".join(c["label"] for c in changes if c["key"] == k.req_key or (k.deadline_dependent and c["key"] == "bid_due"))
            k.history = k.history + [{"at": _now(), "from": k.status, "to": "In progress", "by": "TenderBridge check", "note": f"Reopened: corrigendum v{vno} changed {why}"}]
            k.status = "In progress"
            reopened.append(k.id)
    if t.decision and t.decision.get("choice") == "bid":
        existing = {k.req_key for k in tasks(ctx, t)}
        for c in changes:
            r = req_by_key(ctx, t, c["key"]) if c["type"] == "added" else None
            if r and task_needed(r) and r.key not in existing:
                new_task(ctx, t, r)
    if any(k == "emd" or k == "delivery_period" or k.startswith("scope_") or k in ("penalty_ld", "payment_terms") for k in keys) and t.price_approval_id:
        t.price_approval_id, t.price_stale = None, f"Terms changed in corrigendum v{vno}: approve the price again."
    t.signoff = None
    if t.stage == "Ready":
        t.stage = "Bidding"
    a = Amendment(company_id=ctx.company_id, tender_id=t.id, version=vno, changes=changes, reopened=reopened)
    ctx.db.add(a)
    ctx.audit("tender.amend", "tender", t.number, f"v{vno}: {len(changes)} change(s)" + (" (" + "; ".join(f"{c['label']} {c['type']}" for c in changes) + ")" if changes else "")
              + (f"; reopened {len(reopened)} task(s)" if reopened else ""), auto=True)
    return a


def _now() -> str:
    return now().isoformat(timespec="seconds")


def acknowledge(ctx: Ctx, tender_id: int, version: int) -> Amendment:
    ctx.require("req.edit")
    t = get(ctx, tender_id, lock=True)
    a = ctx.db.scalars(select(Amendment).where(Amendment.tender_id == t.id, Amendment.version == version)).first()
    if not a:
        raise not_found("Corrigendum")
    a.acknowledged_by, a.acknowledged_at = ctx.user_name, now()
    ctx.audit("tender.amend_ack", "tender", t.number, f"v{version} changes read")
    return a


# ---------- human review ----------

def review(ctx: Ctx, req_id: int, action: str, display: str = "", value: object = None, note: str = "", ambiguous_note: str | None = None) -> Requirement:
    ctx.require("req.edit")
    r = ctx.db.get(Requirement, req_id)
    if not r or not r.active:
        raise not_found("Requirement")
    t = get(ctx, r.tender_id)
    if action == "confirm":
        r.status = "confirmed"
    elif action == "correct":
        if not clean(display):
            raise invalid("Write the correct value")
        if not r.original:
            r.original = {"display": r.display, "value": r.value, "confidence": float(r.confidence)}
        r.display, r.status, r.confidence = clean(display, 1000), "corrected", Decimal("1")
        if value is not None:
            r.value = value
    elif action == "remove":
        if not clean(note):
            raise invalid("Say why this is not a requirement")
        r.status, r.mandatory = "removed", False
    else:
        raise invalid("action must be confirm, correct or remove")
    if ambiguous_note is not None and r.ambiguous:
        if not clean(ambiguous_note):
            raise invalid("Write how the unclear clause should be read, and who confirmed it")
        r.ambiguous_note = clean(ambiguous_note, 1000)
    r.reviewed_by = ctx.user_name
    if note:
        r.note = clean(note, 1000)
    if r.key == "bid_due":
        _sync_deadline(ctx, t)
    ctx.audit(f"req.{action}", "requirement", r.id, f"{t.number} {r.label}: " + (f"{r.original['display']} to {r.display}" if action == "correct" else r.display)
              + (f" ({clean(note)})" if note else ""))
    return r


def add_requirement(ctx: Ctx, tender_id: int, label: str, category: str, display: str, clause: str, page: int | None = None,
                    doc_type: str = "", mandatory: bool = True) -> Requirement:
    ctx.require("req.edit")
    t = get(ctx, tender_id, lock=True)
    if not clean(label) or not clean(clause):
        raise invalid("A requirement needs a name and the clause it comes from")
    if category not in ("eligibility", "scope", "deadline", "emd", "payment", "penalty", "form", "submission"):
        raise invalid("Unknown category")
    if doc_type and doc_type not in P.DOC_TYPES:
        raise invalid("Unknown document type")
    r = Requirement(company_id=ctx.company_id, tender_id=t.id, version=latest_v(ctx, t), key=f"manual_{ctx.next_number('req', 'M').lower()}",
                    category=category, label=clean(label, 200), value=True, display=clean(display, 500) or "See clause", clause=clean(clause, 2000),
                    page=page, confidence=Decimal("1"), method="person", status="added", mandatory=mandatory, doc_type=doc_type, reviewed_by=ctx.user_name)
    ctx.db.add(r)
    ctx.db.flush()
    if t.decision and t.decision.get("choice") == "bid" and task_needed(r):
        new_task(ctx, t, r)
    ctx.audit("req.add", "requirement", r.id, f"{t.number} {r.label}")
    return r


# ---------- eligibility ----------

def _evidence(ctx: Ctx, doc_type: str) -> dict:
    d, v, s = P.best(ctx, doc_type)
    if not d:
        return {"doc": None, "status": "missing", "label": "Not in the vault"}
    return {"doc": d, "status": "valid" if s["code"] == "expiring" else s["code"], "label": s["label"]}


def _avg_turnover(ctx: Ctx, years: int) -> dict:
    rows = P.turnover(ctx)[-years:]
    amts = [float(x.amount) for x in rows]
    return {"avg": sum(amts) / len(amts) if amts else 0, "min": min(amts) if amts else 0, "n": len(rows), "rows": rows}


def _check(ctx: Ctx, r: Requirement) -> dict:
    ev = _evidence(ctx, r.doc_type) if r.doc_type else {"doc": None, "status": "n/a", "label": ""}
    doc_name = f"{ev['doc'].title} ({ev['label']})" if ev["doc"] else ""
    out = {"requirement_id": r.id, "key": r.key, "label": r.label, "clause": r.clause, "page": r.page, "section": r.section,
           "document_id": ev["doc"].id if ev["doc"] else None, "result": "meets", "why": "", "hard": False, "blocking": False}
    reviewed = bool(r.ambiguous and r.ambiguous_note)
    v = r.value if isinstance(r.value, dict) else {}
    if r.key == "turnover_min" and v.get("amount"):
        years = int(v.get("years") or 3)
        tv = _avg_turnover(ctx, years)
        if tv["n"] < years:
            out.update(result="missing", why=f"Turnover recorded for {tv['n']} of {years} years. Add the missing years.", blocking=True)
        elif tv["avg"] < v["amount"]:
            out.update(result="fails", why=f"Average turnover {R.money(tv['avg'])} is below {R.money(v['amount'])}.", hard=True, blocking=True)
        elif tv["min"] < v["amount"] and r.ambiguous and not reviewed:
            out.update(result="review", why=f"Average {R.money(tv['avg'])} meets it, but at least one year is below. {r.ambiguous}", blocking=True)
        else:
            out["why"] = f"Average {R.money(tv['avg'])} over {years} years."
    elif r.key == "experience_min" and v:
        need, amount = int(v.get("count") or 1), float(v.get("amount") or 0)
        ok = [e for e in P.experience(ctx) if float(e.value) >= amount]
        if len(ok) < need:
            out.update(result="fails", why=f"{len(ok)} recorded order(s) of {R.money(amount)} or more; {need} needed.", hard=True, blocking=True)
        else:
            proof = [e for e in ok if e.document_id]
            out["why"] = "; ".join(f"{e.title} ({R.money(float(e.value))})" for e in ok[:need])
            if len(proof) < need:
                out.update(result="missing", why=out["why"] + ". Upload the work order or completion certificate for each.", blocking=True)
            else:
                out["document_id"] = proof[0].document_id
    elif r.doc_type and r.mandatory:
        if ev["status"] == "missing":
            out.update(result="missing", why=f"No {P.DOC_TYPES.get(r.doc_type, r.doc_type)} in the vault.", blocking=True)
        elif ev["status"] == "expired":
            out.update(result="expired", why=f"{doc_name}. Renew it and upload the new version; the expired copy will not be used.", blocking=True)
        else:
            out["why"] = doc_name
    elif not r.mandatory or r.category != "eligibility":
        out.update(result="info", why=r.display)
    if r.key in ("turnover_min", "experience_min") and out["result"] == "meets" and r.doc_type:
        if ev["status"] == "missing":
            out.update(result="missing", why=out["why"] + f" Proof needed: {P.DOC_TYPES[r.doc_type]}.", blocking=True)
        elif ev["status"] == "expired":
            out.update(result="expired", why=out["why"] + f" But {doc_name}.", blocking=True)
    if r.ambiguous and not reviewed and out["result"] in ("meets", "info") and r.category == "eligibility":
        out.update(result="review", why=r.ambiguous + (f" ({out['why']})" if out["why"] else ""), blocking=True)
    if float(r.confidence) < float(ctx.company.review_confidence) and r.status not in ("confirmed", "corrected", "added") and r.category == "eligibility" and out["result"] == "meets":
        out.update(result="review", why=f"Read with low confidence ({round(float(r.confidence) * 100)}%). Check the clause. {out['why']}", blocking=True)
    return out


def eligibility(ctx: Ctx, t: Tender) -> dict:
    reqs = [r for r in active_reqs(ctx, t) if r.status != "removed"]
    items = []
    for r in reqs:
        if r.key == "emd":
            ex = next((x for x in reqs if x.key == "emd_exemption"), None)
            ud = _evidence(ctx, "udyam")
            base = {"requirement_id": r.id, "key": r.key, "label": r.label, "clause": r.clause, "page": r.page, "section": r.section,
                    "result": "info", "hard": False, "blocking": False, "document_id": None}
            if ex and ud["status"] == "valid":
                items.append({**base, "why": "Likely exempt: the tender exempts MSEs and the Udyam registration is valid. Confirm the exemption covers this item.",
                              "document_id": ud["doc"].id})
            else:
                items.append({**base, "why": (R.money(float(r.value)) if r.value else "Amount not read") + " to arrange (bank guarantee or online payment)."})
        elif r.category == "eligibility":
            items.append(_check(ctx, r))
    hard = [i for i in items if i["hard"]]
    gaps = [i for i in items if i["result"] in ("missing", "expired")]
    review_ = [i for i in items if i["result"] == "review"]
    verdict = ("Not eligible as things stand" if hard else "Blocked: evidence missing or expired" if gaps else "Needs human review" if review_
               else "Looks eligible (check before you rely on it)" if items else "No eligibility clauses found: read the tender")
    return {"verdict": verdict, "level": "bad" if hard else "warn" if gaps or review_ else "ok", "items": items, "hard": len(hard), "gaps": len(gaps),
            "review": len(review_), "risks": [{"label": r.label, "risk": r.risk} for r in reqs if r.risk]}


def decide(ctx: Ctx, tender_id: int, choice: str, rationale: str, effort_hours: float = 0, override: str = "") -> Tender:
    ctx.require("decision.make")
    t = get(ctx, tender_id, lock=True)
    if t.stage not in ("Reviewing", "Bidding"):
        raise conflict("BAD_MOVE", f"{t.number} is {t.stage}")
    if choice not in ("bid", "no_bid"):
        raise invalid("Choose bid or no_bid")
    if not clean(rationale):
        raise invalid("Write why, in a line. It helps the next decision.")
    el = eligibility(ctx, t)
    if choice == "bid" and el["hard"]:
        names = ", ".join(i["label"] for i in el["items"] if i["hard"])
        if not can(ctx.role, "decision.override"):
            raise blocked(f"A hard eligibility rule is not met ({names}). Only the owner can decide to bid anyway, with a reason.")
        if not clean(override):
            raise blocked(f"Say why you are bidding although {names} is not met (for example, a consortium partner covers it).")
    t.decision = {"choice": choice, "rationale": clean(rationale, 500), "effort_hours": float(effort_hours or 0), "override": clean(override, 500),
                  "by": ctx.user_name, "role": ctx.role, "at": _now(), "eligibility": {k: el[k] for k in ("verdict", "hard", "gaps", "review")}}
    t.stage = "Bidding" if choice == "bid" else "No bid"
    if choice == "bid" and not tasks(ctx, t):
        for r in active_reqs(ctx, t):
            if task_needed(r):
                new_task(ctx, t, r)
        dl = deadline_day(t)
        due = add_days(dl, -1) if dl else None
        new_task(ctx, t, None, title="Prepare and approve the price", req_key="pricing", due=due, deadline_dependent=True)
        new_task(ctx, t, None, title="Final review of the bid file", req_key="review", due=due, deadline_dependent=True)
    ctx.audit("tender.decide", "tender", t.number, ("Bid" if choice == "bid" else "No bid") + f": {t.decision['rationale']}"
              + (f" (override: {t.decision['override']})" if t.decision["override"] else ""))
    return t


def owner_name(ctx: Ctx, user_id: int | None) -> str:
    u = ctx.db.get(User, user_id) if user_id else None
    return u.name if u else ""


def live_count(ctx: Ctx) -> int:
    return len(ctx.db.scalars(select(Tender.id).where(Tender.stage.in_(LIVE))).all())
