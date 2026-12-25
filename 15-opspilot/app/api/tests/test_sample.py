"""The sample company's week of history: every story it promises is really there, and the numbers add up."""
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import func, select

from opspilot.context import Ctx
from opspilot.db import bind_tenant, new_session
from opspilot.models import AuditEntry, ExceptionItem, Order, OrderEvent, User
from opspilot.modules import insights as IN
from opspilot.modules import inventory as INV
from opspilot.sample import load_history, load_masters


def _history(co):
    db = new_session()
    try:
        bind_tenant(db, co.id)
        ctxs = {}
        for role, uid in (("owner", co.owner_id), ("manager", co.manager_id), ("operator", co.operator_id)):
            u = db.get(User, uid)
            ctxs[role] = Ctx(db=db, company_id=co.id, user_id=u.id, user_name=u.name, role=u.role)
        load_masters(ctxs["owner"])
        out = load_history(ctxs)
        db.commit()
        return out
    finally:
        db.close()


def test_sample_week_tells_every_story(company):
    nums = _history(company)
    today = date.today()

    def check(c):
        by = {o.number: o for o in c.db.scalars(select(Order)).all()}
        st = {k: by[v].status for k, v in nums.items()}
        assert st == {"closed": "Closed", "cancelled": "Cancelled", "backordered": "Backordered", "late": "Allocated",
                      "picking": "Picking", "on_hold": "On Hold", "walk_in": "Delivered", "approval": "Draft",
                      "draft": "Draft", "price": "Needs Review", "due_soon": "Allocated"}
        assert IN.order_flags(by[nums["late"]], today)["late"]
        assert IN.order_flags(by[nums["due_soon"]], today)["due_soon"]
        codes = {e.code for e in c.db.scalars(select(ExceptionItem).where(ExceptionItem.status == "open")).all()}
        assert {"DISPATCH_LATE", "STOCK_SHORT", "APPROVAL_NEEDED", "PRICE_MISMATCH", "IMPORT_CONFLICT", "LOW_STOCK"} <= codes
        # timestamps are spread over the week, not all "now"
        oldest = c.db.scalar(select(func.min(Order.created_at)))
        assert datetime.now(timezone.utc) - oldest > timedelta(days=5)
        assert c.db.scalar(select(func.min(AuditEntry.created_at))) < datetime.now(timezone.utc) - timedelta(days=5)
        assert c.db.scalar(select(func.count()).select_from(OrderEvent).where(OrderEvent.created_at > datetime.now(timezone.utc))) == 0
        # no stock went negative, and the brief has real work in it
        assert all(r["on_hand"] >= 0 for r in INV.levels(c))
        sev = [b["sev"] for b in IN.brief(c, today)]
        assert sev.count("high") >= 3
        return True

    assert company.run(check)
