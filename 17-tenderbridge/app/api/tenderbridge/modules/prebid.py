"""Pre-bid queries: questions to the buyer about unclear clauses, sent before the pre-bid meeting.

Indian tenders (CPPP, GeM bids with a pre-bid stage, state portals) usually take queries in a table:
serial number, clause, page, the clause as written, and the clarification sought. The buyer's replies come
back as minutes or a corrigendum. Every unclear clause the reading flagged becomes a suggested query, so
nothing ambiguous is left to guesswork at evaluation. A reply to a query on an unclear clause records how the
clause is to be read (the same field a person fills in by hand), with the reply as the reason.
"""
import re
from datetime import date

from ..context import Ctx
from ..errors import conflict, invalid, not_found
from ..models import Requirement, Tender
from . import tenders as T
from .common import clean, now, today

STATUS = {"draft": "Draft", "sent": "Sent to the buyer", "answered": "Answered", "dropped": "Dropped"}
OPEN = ("draft", "sent")


def clause_no(section: str) -> str:
    """"4.2 ELIGIBILITY CRITERIA" -> "4.2"; "Section IV" -> "Section IV"."""
    m = re.match(r"^\s*((?:section|clause|chapter|part)\s+[\dIVX]+(?:\.\d+)*|[\dIVX]+(?:\.\d+)*)", section or "", re.I)
    return m[1] if m else clean(section, 40)


def suggested_question(r: Requirement) -> str:
    """A plain draft question for an unclear clause, in the polite form buyers expect."""
    no = clause_no(r.section)
    where = (no if no.lower().startswith(("section", "clause", "chapter", "part")) else f"clause {no}") if no else "this clause"
    amb = (r.ambiguous or "").lower()
    if "similar" in amb:
        return (f"Please define \"similar work\" in {where}: which items, capacities or kinds of work will be accepted as similar, "
                "and is a supply-only order accepted?")
    if "average" in amb or "every year" in amb:
        return (f"Please confirm whether the turnover in {where} is the average of the last three financial years "
                "or the minimum needed in each of those years, and which financial years are counted.")
    if "equivalent" in amb:
        return f"{where[0].upper() + where[1:]} says \"or equivalent\". Please list the certificates or standards that will be accepted as equivalent."
    if "no amount" in amb or "no order value" in amb:
        return f"Please state the minimum value required in {where}."
    return f"Please clarify how {where} will be evaluated: {r.ambiguous}"


def _queries(t: Tender) -> list[dict]:
    return list(t.prebid_queries or [])


def _save(t: Tender, qs: list[dict]) -> None:
    t.prebid_queries = qs  # a new list, so SQLAlchemy writes the JSON column


def meeting(ctx: Ctx, t: Tender) -> dict | None:
    pb = T.req_by_key(ctx, t, "prebid")
    if not pb or not isinstance(pb.value, str):
        return None
    try:
        d = date.fromisoformat(pb.value[:10])
    except ValueError:
        return None
    return {"date": pb.value, "days": (d - today()).days, "page": pb.page, "section": pb.section}


def overview(ctx: Ctx, t: Tender) -> dict:
    qs = _queries(t)
    asked = {q.get("requirement_id") for q in qs if q.get("requirement_id") and q["status"] != "dropped"}
    sugg = [{"requirement_id": r.id, "label": r.label, "section": r.section, "page": r.page, "clause": r.clause, "why": r.ambiguous,
             "question": suggested_question(r)}
            for r in T.active_reqs(ctx, t) if r.ambiguous and not r.ambiguous_note and r.status != "removed" and r.id not in asked]
    counts = {k: sum(1 for q in qs if q["status"] == k) for k in STATUS}
    return {"queries": qs, "suggestions": sugg, "meeting": meeting(ctx, t), "counts": counts, "status_labels": STATUS,
            "can_send_letter": any(q["status"] in OPEN for q in qs)}


def add(ctx: Ctx, tender_id: int, question: str, requirement_id: int | None = None, section: str = "", page: int | None = None,
        clause: str = "") -> dict:
    ctx.require("req.edit")
    t = T.get(ctx, tender_id, lock=True)
    if t.stage not in T.LIVE:
        raise conflict("CLOSED", "Pre-bid queries are only for tenders still being prepared")
    q = clean(question, 2000)
    if len(q) < 10:
        raise invalid("Write the question in a full sentence")
    qs = _queries(t)
    if requirement_id is not None:
        r = ctx.db.get(Requirement, requirement_id)
        if not r or r.tender_id != t.id or not r.active:
            raise not_found("Requirement")
        if any(x.get("requirement_id") == r.id and x["status"] != "dropped" for x in qs):
            raise conflict("ALREADY", f"There is already a query on {r.label}")
        section, page, clause = clause_no(r.section), r.page, r.clause
    elif not clean(clause):
        raise invalid("Copy the clause the question is about")
    row = {"id": max((x["id"] for x in qs), default=0) + 1, "requirement_id": requirement_id, "section": clean(section, 80),
           "page": page if isinstance(page, int) and page > 0 else None, "clause": clean(clause, 2000), "question": q,
           "status": "draft", "by": ctx.user_name, "at": now().isoformat(timespec="seconds"),
           "sent_on": None, "sent_via": "", "answer": "", "answered_on": None, "answered_by": ""}
    _save(t, qs + [row])
    ctx.audit("prebid.add", "tender", t.number, f"query {row['id']}: {q[:200]}")
    return row


def update(ctx: Ctx, tender_id: int, qid: int, action: str, question: str = "", via: str = "", answer: str = "") -> dict:
    """edit (a draft), sent (with how it was sent), answered (with the reply), dropped, or reopen."""
    ctx.require("req.edit")
    t = T.get(ctx, tender_id, lock=True)
    qs = _queries(t)
    q = next((x for x in qs if x["id"] == qid), None)
    if not q:
        raise not_found("Query")
    q = dict(q)
    detail = ""
    if action == "edit":
        if q["status"] != "draft":
            raise conflict("SENT", "Only a draft can be edited; a sent query stays as it was sent")
        if len(clean(question)) < 10:
            raise invalid("Write the question in a full sentence")
        q["question"], detail = clean(question, 2000), "edited"
    elif action == "sent":
        if q["status"] != "draft":
            raise conflict("NOT_DRAFT", "Only a draft can be marked as sent")
        q.update(status="sent", sent_on=today().isoformat(), sent_via=clean(via, 120) or "not recorded")
        detail = f"sent ({q['sent_via']})"
    elif action == "answered":
        if q["status"] not in OPEN:
            raise conflict("CLOSED", "This query is already closed")
        if not clean(answer):
            raise invalid("Write the buyer's reply, and where it came from (minutes, corrigendum, email)")
        q.update(status="answered", answer=clean(answer, 2000), answered_on=today().isoformat(), answered_by=ctx.user_name)
        detail = "answered"
        r = ctx.db.get(Requirement, q["requirement_id"]) if q.get("requirement_id") else None
        if r and r.active and r.ambiguous and not r.ambiguous_note:
            # the reply settles how the unclear clause is read; the eligibility check then stops asking for a person
            # (as "Resolve unclear clause" does by hand: the reading is confirmed along with the note)
            r.ambiguous_note = clean(f"Buyer's reply to pre-bid query {q['id']}: {q['answer']}", 1000)
            r.reviewed_by = ctx.user_name
            if r.status == "extracted":
                r.status = "confirmed"
            detail += f"; {r.label} now read by the reply"
    elif action == "dropped":
        if q["status"] not in OPEN:
            raise conflict("CLOSED", "This query is already closed")
        q["status"], detail = "dropped", "dropped"
    elif action == "reopen":
        if q["status"] != "dropped":
            raise conflict("OPEN", "Only a dropped query can be reopened")
        if q.get("requirement_id") and any(x.get("requirement_id") == q["requirement_id"] and x["status"] != "dropped" for x in qs):
            raise conflict("ALREADY", "Another query on this clause is open")
        q["status"], detail = ("sent" if q.get("sent_on") else "draft"), "reopened"
    else:
        raise invalid("action must be edit, sent, answered, dropped or reopen")
    _save(t, [q if x["id"] == qid else x for x in qs])
    ctx.audit("prebid." + action, "tender", t.number, f"query {qid}: {detail}")
    return q


def letter_rows(ctx: Ctx, t: Tender) -> list[dict]:
    """The usual pre-bid query table, ready to paste into the buyer's format or attach to an email."""
    out = []
    for n, q in enumerate([x for x in _queries(t) if x["status"] != "dropped"], start=1):
        out.append({"S.No": n, "Tender reference": t.ref or t.number, "Clause / section": q.get("section") or "",
                    "Page": q.get("page") or "", "Clause as written in the tender": q.get("clause") or "",
                    "Query / clarification sought": q["question"], "Status": STATUS[q["status"]],
                    "Buyer's reply": q.get("answer") or ""})
    return out


def needs_you(ctx: Ctx, t: Tender) -> dict | None:
    """A Today item when the pre-bid meeting is within 7 days and unclear clauses are still not asked, or drafts are not sent."""
    m = meeting(ctx, t)
    if not m or m["days"] < 0 or m["days"] > 7:
        return None
    ov = overview(ctx, t)
    drafts, unasked = ov["counts"]["draft"], len(ov["suggestions"])
    if not drafts and not unasked:
        return None
    bits = []
    if unasked:
        bits.append(f"{unasked} unclear clause{'s' if unasked > 1 else ''} not asked yet")
    if drafts:
        bits.append(f"{drafts} draft quer{'ies' if drafts > 1 else 'y'} not sent")
    when = "today" if m["days"] == 0 else "tomorrow" if m["days"] == 1 else f"in {m['days']} days"
    return {"title": f"Pre-bid meeting {when}: {t.title}", "detail": "; ".join(bits) + ".",
            "why": "After the meeting the buyer rarely answers new questions; an unclear eligibility clause is then read against you."}
