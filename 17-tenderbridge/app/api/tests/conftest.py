"""Tests run against the tenderbridge_test database as the app role, so row-level security is live.

Start the dev database first: python scripts/devdb.py start (from the app folder).
"""
import os
import tempfile

os.environ["TENDERBRIDGE_DATABASE_URL"] = "postgresql+psycopg://tenderbridge_app:devapp@127.0.0.1:54331/tenderbridge_test"
os.environ["TENDERBRIDGE_MIGRATION_DATABASE_URL"] = "postgresql+psycopg://tenderbridge:devpass@127.0.0.1:54331/tenderbridge_test"
os.environ["TENDERBRIDGE_STORAGE_DIR"] = tempfile.mkdtemp(prefix="tenderbridge-test-")
os.environ["TENDERBRIDGE_AI_PROVIDER"] = "none"
os.environ["TENDERBRIDGE_WORKER_INLINE"] = "false"

from datetime import date, timedelta  # noqa: E402

import pytest  # noqa: E402
from sqlalchemy import create_engine, text  # noqa: E402

from tenderbridge import worker  # noqa: E402
from tenderbridge.config import settings  # noqa: E402
from tenderbridge.context import Ctx  # noqa: E402
from tenderbridge.db import bind_tenant, new_session, reset_engine  # noqa: E402
from tenderbridge.extraction import ai  # noqa: E402
from tenderbridge.models import User  # noqa: E402
from tenderbridge.modules import auth as A  # noqa: E402
from tenderbridge.modules.common import set_today  # noqa: E402

TABLES = ("jobs, audit_log, payments, invoices, change_requests, deliveries, milestones, contracts, submissions, approvals, price_lines, "
          "task_evidence, tasks, amendments, requirements, tender_versions, tender_access, tenders, vault_versions, vault_documents, "
          "experience, turnover, counters, users, companies")
_owner = create_engine(settings().migration_database_url)
reset_engine()
ROLES = ("owner", "bid_manager", "finance", "operations", "consultant")


@pytest.fixture(autouse=True)
def clean():
    with _owner.begin() as c:
        # the append-only triggers refuse DELETE, not TRUNCATE; tests start from an empty database
        c.execute(text(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE"))
    ai.use_reader(None)
    set_today(None)
    yield
    set_today(None)


def D(n: int, sep: str = "-") -> str:
    """A date n days from today, written the Indian way (dd-mm-yyyy) as tenders do."""
    d = date.today() + timedelta(days=n)
    return f"{d.day:02d}{sep}{d.month:02d}{sep}{d.year}"


def iso(n: int) -> str:
    return (date.today() + timedelta(days=n)).isoformat()


class Company:
    """A signed-up company with one user per role, and a way to act as any of them in its own committed transaction."""

    def __init__(self, name: str, email: str):
        db = new_session()
        u = A.signup(db, name, "Pune", "Owner " + name, email, "long-enough-pw")
        self.id = u.company_id
        self.ids = {"owner": u.id}
        ctx = Ctx(db=db, company_id=self.id, user_id=u.id, user_name=u.name, role="owner")
        for r in ROLES[1:]:
            self.ids[r] = A.add_user(ctx, r.replace("_", " ").title() + " " + name, f"{r}.{email}", r)[0].id
        db.commit()
        db.close()

    def run(self, fn, role: str = "owner", user_id: int | None = None):
        """fn(ctx) inside one transaction as that role; commits on success."""
        uid = user_id or self.ids[role]
        db = new_session()
        try:
            bind_tenant(db, self.id)
            u = db.get(User, uid)
            bind_tenant(db, self.id, u.id, u.role)
            out = fn(Ctx(db=db, company_id=self.id, user_id=u.id, user_name=u.name, role=u.role))
            db.commit()
            return out
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()


@pytest.fixture
def company():
    return Company("Sample Pumps", "a@pumps.sample.example")


@pytest.fixture
def drain():
    return lambda: worker.drain(50)


TENDER = f"""SAMPLE WATER BOARD (SAMPLE)
Notice inviting tender No. SWB/2026/01

--- Page 1 ---
1. KEY DATES
1.1 Last date and time for submission of bids: {D(20)} 15:00 hrs
1.2 Bids shall remain valid for 90 days.

2. EARNEST MONEY DEPOSIT
2.1 The bidder shall deposit EMD of Rs. 50,000 by bank guarantee.

--- Page 2 ---
3. ELIGIBILITY CRITERIA
3.1 Average annual turnover of the bidder in the last three financial years shall not be less than Rs. 1 crore. A CA certificate must be enclosed.
3.2 The bidder must hold a valid ISO 9001 certificate. Copy to be enclosed.
3.3 The bidder must submit a valid GST registration certificate.
3.4 The bidder shall submit a declaration that it is not blacklisted (Annexure II).

4. SCOPE OF SUPPLY
4.1 Supply of 20 Nos pump sets 5 HP.

5. COMMERCIAL TERMS
5.1 Delivery within 45 days from the date of order.
5.2 Payment: 100% within 30 days of acceptance."""
