"""Background jobs from the Postgres queue. Run `python -m opspilot.worker` beside the API.

claim_job() takes one queued job with FOR UPDATE SKIP LOCKED, so several workers never take
the same job. A failed job is retried with a growing delay, then marked failed.
"""
import logging
import time
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import text

from .context import system_ctx
from .db import bind_tenant, new_session
from .models import Document, Job
from .modules import documents
from .modules import exceptions as X

log = logging.getLogger("opspilot.worker")
MAX_ATTEMPTS = 3


def _in_tenant(company_id: int, job_id: int, fn, commit: bool = True):
    db = new_session()
    try:
        bind_tenant(db, company_id)
        out = fn(system_ctx(db, company_id, request_id=f"job-{job_id}"), db)
        if commit:
            db.commit()
        return out
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def _done(db, job_id: int) -> None:
    db.get(Job, job_id).status = "done"


def _run(kind: str, payload: dict, company_id: int) -> None:
    job_id = payload["_job_id"]
    if kind == "extract":
        doc_id = int(payload["document_id"])
        # the model call happens with no transaction open; only the result is written
        req = _in_tenant(company_id, job_id, lambda ctx, db: documents.ai_request(ctx, doc_id), commit=False)
        ai = documents.ask_ai(req)
        _in_tenant(company_id, job_id, lambda ctx, db: (documents.extract(ctx, doc_id, date.today(), ai=ai), _done(db, job_id)))
    else:
        raise ValueError(f"unknown job kind {kind}")


def _give_up(kind: str, payload: dict, company_id: int, job_id: int) -> None:
    """After the last attempt, tell a person instead of leaving the document waiting forever."""
    if kind != "extract":
        return
    doc_id = int(payload["document_id"])

    def mark(ctx, db):
        d = db.get(Document, doc_id)
        if d and d.status in ("queued", "failed"):
            d.status = "failed"
            X.raise_exc(ctx, "EXTRACTION_FAILED", f"EXTRACT:{d.id}", "document", d.id,
                        f"{d.name}: reading it failed {MAX_ATTEMPTS} times. Enter the order by hand or paste the text.")
    _in_tenant(company_id, job_id, mark)


def run_once() -> bool:
    """Process one job. Returns False when the queue is empty."""
    db = new_session()
    try:
        row = db.execute(text("select * from claim_job()")).mappings().first()
        db.commit()
    finally:
        db.close()
    if not row:
        return False
    try:
        _run(row["kind"], {**row["payload"], "_job_id": row["id"]}, row["company_id"])
    except Exception as e:  # record and retry later
        log.exception("job %s failed", row["id"])
        db = new_session()
        try:
            bind_tenant(db, row["company_id"])
            job = db.get(Job, row["id"])
            job.last_error = f"{e.__class__.__name__}: {e}"[:2000]
            give_up = row["attempts"] >= MAX_ATTEMPTS
            if give_up:
                job.status = "failed"
            else:
                job.status, job.run_after = "queued", datetime.now(timezone.utc) + timedelta(seconds=10 * 2 ** row["attempts"])
            db.commit()
        finally:
            db.close()
        if give_up:
            try:
                _give_up(row["kind"], row["payload"], row["company_id"], row["id"])
            except Exception:
                log.exception("could not mark job %s as given up", row["id"])
    return True


def drain(limit: int = 50) -> int:
    n = 0
    while n < limit and run_once():
        n += 1
    return n


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s %(message)s")
    log.info("worker started")
    while True:
        if not run_once():
            time.sleep(1.0)


if __name__ == "__main__":
    main()
