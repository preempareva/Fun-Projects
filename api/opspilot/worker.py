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
from .models import Job
from .modules import documents

log = logging.getLogger("opspilot.worker")
MAX_ATTEMPTS = 3


def _run(kind: str, payload: dict, company_id: int) -> None:
    db = new_session()
    try:
        bind_tenant(db, company_id)
        ctx = system_ctx(db, company_id, request_id=f"job")
        if kind == "extract":
            documents.extract(ctx, int(payload["document_id"]), date.today())
        else:
            raise ValueError(f"unknown job kind {kind}")
        job = db.get(Job, payload["_job_id"])
        job.status = "done"
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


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
            if row["attempts"] >= MAX_ATTEMPTS:
                job.status = "failed"
            else:
                job.status, job.run_after = "queued", datetime.now(timezone.utc) + timedelta(seconds=10 * 2 ** row["attempts"])
            db.commit()
        finally:
            db.close()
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
