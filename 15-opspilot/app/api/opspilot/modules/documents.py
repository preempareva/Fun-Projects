"""Incoming purchase orders: upload, read (rules, then optionally AI), review into an order, or reject."""
import io
from datetime import date

from sqlalchemy import select

from ..context import Ctx
from ..errors import conflict, invalid, not_found
from ..extraction import ai as AI
from ..extraction import merge as M
from ..extraction import rules as R
from ..models import Customer, Document, Job, Product
from .. import storage
from . import exceptions as X
from . import orders as O

TEXT_TYPES = {"text/plain", "text/csv", "message/rfc822"}
PDF = "application/pdf"
IMAGES = {"image/jpeg", "image/png", "image/webp"}
KINDS = {"text", "email", "whatsapp", "pdf", "photo"}
EXT = {"text/plain": "txt", "text/csv": "csv", "message/rfc822": "eml", PDF: "pdf", "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}


def content_matches(data: bytes, content_type: str) -> bool:
    """The browser's declared type is only a claim: check the first bytes."""
    if content_type == PDF:
        return data[:1024].lstrip().startswith(b"%PDF-")
    if content_type == "image/png":
        return data.startswith(b"\x89PNG\r\n\x1a\n")
    if content_type == "image/jpeg":
        return data.startswith(b"\xff\xd8\xff")
    if content_type == "image/webp":
        return data[:4] == b"RIFF" and data[8:12] == b"WEBP"
    if content_type in TEXT_TYPES:
        # text, CSV and saved emails: no NUL bytes, and it must decode as UTF-8 (or plain Latin-1 text)
        head = data[:65536]
        if b"\x00" in head:
            return False
        try:
            head.decode("utf-8")
        except UnicodeDecodeError as e:
            if e.start < len(head) - 4:  # a cut multi-byte character at the very end is fine
                return all(b >= 0x20 or b in b"\t\r\n\f" for b in head)
        return True
    return False


def _masters(ctx: Ctx) -> tuple[list[dict], list[dict]]:
    customers = [{"id": c.id, "name": c.name, "gstin": c.gstin, "aliases": c.aliases or []} for c in ctx.db.scalars(select(Customer)).all()]
    products = [{"id": p.id, "code": p.code, "name": p.name, "unit": p.unit, "price": float(p.price)} for p in ctx.db.scalars(select(Product)).all()]
    return customers, products


def get(ctx: Ctx, doc_id: int) -> Document:
    d = ctx.db.get(Document, doc_id)
    if not d:
        raise not_found("Document")
    return d


def pdf_text(data: bytes) -> str:
    from pypdf import PdfReader

    reader = PdfReader(io.BytesIO(data))
    return "\n".join((page.extract_text() or "") for page in reader.pages[:30])


def upload(ctx: Ctx, name: str, kind: str = "text", text: str = "", data: bytes | None = None, content_type: str = "text/plain") -> Document:
    ctx.require("document.upload")
    kind = kind if kind in KINDS else "text"
    key, size = None, len(text.encode())
    if data is not None:
        if content_type not in TEXT_TYPES | {PDF} | IMAGES:
            raise invalid("Upload a PDF, a photo (JPG, PNG, WebP) or a text file")
        if not content_matches(data, content_type):
            raise invalid("The file's contents do not match its type. Upload a real PDF, photo or text file.")
        # the stored extension comes from the checked type, never from the uploaded name
        key, size = storage.put(ctx.company_id, data, EXT[content_type]), len(data)
        if content_type in TEXT_TYPES:
            text = data.decode("utf-8", errors="replace")
        kind = "pdf" if content_type == PDF else "photo" if content_type in IMAGES else kind
    elif not text.strip():
        raise invalid("Paste the order text or choose a file")
    d = Document(company_id=ctx.company_id, number=ctx.next_number("doc", "DOC"), name=(name or "Pasted text")[:255], kind=kind,
                 content_type=content_type, storage_key=key, size_bytes=size, text=text[:200_000], status="queued", created_by=ctx.user_id)
    ctx.db.add(d)
    ctx.db.flush()
    ctx.db.add(Job(company_id=ctx.company_id, kind="extract", payload={"document_id": d.id}))
    ctx.audit("doc.upload", "document", d.number, f"{d.name} ({kind}, {size} bytes)")
    return d


def _doc_text(d: Document) -> str:
    if d.content_type == PDF and d.storage_key:
        try:
            return pdf_text(storage.get(d.storage_key))
        except Exception:
            return ""
    return d.text or ""


def ai_request(ctx: Ctx, doc_id: int) -> tuple[str, str] | None:
    """Read-only. The (system, prompt) pair for the AI reader, or None when there is nothing to ask.
    The worker sends it with no database transaction open, since a model call can take a while."""
    if not AI.reader():
        return None
    d = ctx.db.get(Document, doc_id)
    if not d or d.status not in ("queued", "failed"):
        return None
    text = _doc_text(d)
    if not text.strip():
        return None
    customers, products = _masters(ctx)
    return M.SYSTEM, M.prompt(text, customers, products)


def ask_ai(req: tuple[str, str] | None) -> tuple[dict | None, str]:
    """(answer, note). Never raises: a missing or failing reader leaves the rules result in charge."""
    reader = AI.reader()
    if not req or not reader:
        return None, ""
    try:
        return reader.read(*req), ""
    except AI.AIUnavailable as e:
        return None, f"AI not used: {e}"


def extract(ctx: Ctx, doc_id: int, today: date, ai: tuple[dict | None, str] | None = None) -> Document:
    """Runs in the worker. Never raises for a bad document: it records why and asks a person.
    `ai` is the reader's answer fetched beforehand; without it the reader is asked here."""
    d = get(ctx, doc_id)
    if d.status not in ("queued", "failed"):
        return d
    text = _doc_text(d)
    if d.content_type == PDF and d.storage_key:
        d.text = text[:200_000]
    if not text.strip():
        d.status = "failed"
        why = "Photos need an AI reader or typing in" if d.kind == "photo" else "No text could be read from it"
        X.raise_exc(ctx, "EXTRACTION_FAILED", f"EXTRACT:{d.id}", "document", d.id, f"{d.name}: {why}. Enter the order by hand or paste the text.")
        ctx.audit("doc.extract", "document", d.number, f"failed: {why}", auto=True)
        return d
    customers, products = _masters(ctx)
    auto = float(ctx.company.auto_confidence)
    ex = R.extract(text, customers, products, today, auto)
    answer, note = ai if ai is not None else ask_ai((M.SYSTEM, M.prompt(text, customers, products)))
    if answer is not None:
        ex = M.merge(ex, answer, customers, products, auto)
        if M.truncated(text):
            note = (note + "; " if note else "") + f"AI read only the first {M.TEXT_LIMIT:,} characters; check lines after that by hand"
    ex["ai_note"] = note
    d.extraction, d.status = ex, "needs_review"
    X.resolve_key(ctx, f"EXTRACT:{d.id}", "Read")
    for f in ex["flags"]:
        X.raise_exc(ctx, f["code"], f"{f['code']}:{d.id}", "document", d.id,
                    f'Found "{f["text"]}" in {d.name}. It was treated as text and not acted on. Check the document with the customer.')
    if ex["lines"] and ex["overall"] < float(ctx.company.review_confidence):
        X.raise_exc(ctx, "LOW_CONFIDENCE", f"LOWCONF:{d.id}", "document", d.id,
                    f"{d.name}: lowest field confidence {round(ex['overall'] * 100)}%. Check every highlighted field.")
    ctx.audit("doc.extract", "document", d.number,
              f"{ex['method']}, {len(ex['lines'])} lines, lowest confidence {round(ex['overall'] * 100)}%" + (f"; {note}" if note else ""), auto=True)
    return d


def _parse_day(v: object) -> date | None:
    if not v:
        return None
    try:
        return date.fromisoformat(str(v))
    except ValueError:
        raise invalid(f"{v} is not a date (use YYYY-MM-DD)")


def create_order(ctx: Ctx, doc_id: int, reviewed: dict) -> dict:
    """The reviewer's edits become the order. Fields the reviewer changed are recorded."""
    ctx.require("order.create")
    d = get(ctx, doc_id)
    if d.status != "needs_review":
        raise conflict("BAD_MOVE", f"{d.number} is {d.status.replace('_', ' ')}, not waiting for review")
    ex = d.extraction or {}
    changed = []
    if ex.get("customer") and reviewed.get("customer_id") != ex["customer"]["value"]:
        changed.append("customer")
    if ex.get("po_number") and (reviewed.get("po_number") or "") != ex["po_number"]["value"]:
        changed.append("PO number")
    lines = reviewed.get("lines") or []
    for i, l in enumerate(lines):
        o = (ex.get("lines") or [])[i] if i < len(ex.get("lines") or []) else None
        try:
            same_qty = o is not None and float(l.get("qty") or 0) == float(o["qty"]["value"])
        except (TypeError, ValueError):
            same_qty = False
        if not o or o["product"]["value"] != (l.get("product_id") or None) or not same_qty:
            changed.append(f"line {i + 1}")
    if (gone := len(ex.get("lines") or []) - len(lines)) > 0:
        changed.append(f"{gone} line(s) removed")
    order, warnings = O.create(ctx, int(reviewed.get("customer_id") or 0), lines, reviewed.get("po_number") or "",
                               _parse_day(reviewed.get("po_date")), _parse_day(reviewed.get("due_date")),
                               channel=reviewed.get("channel") or "email", source="document", document_id=d.id)
    d.status, d.order_id, d.reviewed_by = "order_created", order.id, ctx.user_id
    X.resolve_key(ctx, f"LOWCONF:{d.id}", f"Reviewed into {order.number}")
    ctx.audit("doc.review", "document", d.number, f"Order {order.number}" + (f"; reviewer changed {', '.join(changed)}" if changed else "; no changes"))
    return {"order": order, "warnings": warnings, "changed": changed}


def reject(ctx: Ctx, doc_id: int, reason: str) -> Document:
    ctx.require("order.create")
    d = get(ctx, doc_id)
    if d.status == "order_created":
        raise conflict("BAD_MOVE", "An order was already made from this document; cancel the order instead")
    if not (reason or "").strip():
        raise invalid("Say why it is rejected")
    d.status = "rejected"
    for e in X.open_for(ctx, "document", d.id):
        X.resolve(ctx, e.id, f"Document rejected: {reason}", system=True)
    ctx.audit("doc.reject", "document", d.number, reason)
    return d


def inbox(ctx: Ctx) -> list[Document]:
    return list(ctx.db.scalars(select(Document).order_by(Document.id.desc()).limit(200)).all())
