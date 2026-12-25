"""Background jobs from the Postgres queue. Run `python -m marketlens.worker` beside the API.

claim_job() takes one queued job with FOR UPDATE SKIP LOCKED, so several workers never take the
same job. A failed job is retried with a growing delay, then marked failed.
Jobs: refresh_prices (fetch daily bars one symbol at a time), refresh_info (news and NSE filings), check_alerts.
"""
import logging
import time
from datetime import datetime, timedelta, timezone

from sqlalchemy import text

from .context import Ctx
from .db import bind_user, new_session
from .models import Job, User
from .market import service as M
from .modules import marketinfo as MI
from .modules import paper as P
from .modules import research as RS

log = logging.getLogger("marketlens.worker")
MAX_ATTEMPTS = 3


def enqueue(ctx: Ctx, kind: str, payload: dict | None = None) -> Job:
    j = Job(user_id=ctx.user_id, kind=kind, payload=payload or {})
    ctx.db.add(j)
    ctx.db.flush()
    return j


def _run(kind: str, payload: dict, user_id: int, job_id: int) -> dict:
    db = new_session()
    try:
        bind_user(db, user_id)
        u = db.get(User, user_id)
        ctx = Ctx(db=db, user_id=user_id, user_name=u.name, request_id=f"job-{job_id}")
        if kind == "refresh_prices":
            res = M.refresh(ctx, payload.get("symbols") or None, force=bool(payload.get("force")))
            ctx.cache.clear()
            fills = P.process_open(ctx)
            fired = RS.check_alerts(ctx)
            out = {"results": res, "fills": len(fills), "alerts": len(fired)}
        elif kind == "refresh_info":
            out = {"results": MI.refresh(ctx, payload.get("symbols") or None, force=bool(payload.get("force")))}
        elif kind == "check_alerts":
            out = {"alerts": len(RS.check_alerts(ctx))}
        else:
            raise ValueError(f"unknown job kind {kind}")
        j = db.get(Job, job_id)
        j.status, j.result = "done", out
        db.commit()
        return out
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()


def run_once() -> bool:
    db = new_session()
    try:
        row = db.execute(text("select * from claim_job()")).mappings().first()
        db.commit()
    finally:
        db.close()
    if not row:
        return False
    try:
        _run(row["kind"], row["payload"], row["user_id"], row["id"])
    except Exception as e:
        log.exception("job %s failed", row["id"])
        db = new_session()
        try:
            bind_user(db, row["user_id"])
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
