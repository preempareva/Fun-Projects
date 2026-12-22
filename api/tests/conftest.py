"""Tests run against the opspilot_test database as the app role, so row-level security is live.

Start the dev database first: python scripts/devdb.py start (from the repo root).
"""
import os
import tempfile

os.environ["OPSPILOT_DATABASE_URL"] = "postgresql+psycopg://opspilot_app:devapp@127.0.0.1:54329/opspilot_test"
os.environ["OPSPILOT_MIGRATION_DATABASE_URL"] = "postgresql+psycopg://opspilot:devpass@127.0.0.1:54329/opspilot_test"
os.environ["OPSPILOT_STORAGE_DIR"] = tempfile.mkdtemp(prefix="opspilot-test-")
os.environ["OPSPILOT_AI_PROVIDER"] = "none"
os.environ["OPSPILOT_WORKER_INLINE"] = "false"

import pytest
from sqlalchemy import create_engine, text

from opspilot.config import settings
from opspilot.context import Ctx
from opspilot.db import bind_tenant, new_session, reset_engine
from opspilot.extraction import ai
from opspilot.models import User
from opspilot.modules import auth as A

TABLES = "jobs, audit_log, exceptions, order_events, reservations, order_lines, orders, documents, stock_movements, products, customers, counters, users, companies"
_owner = create_engine(settings().migration_database_url)
reset_engine()


@pytest.fixture(autouse=True)
def clean():
    with _owner.begin() as c:
        c.execute(text(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE"))
    ai.use_reader(None)
    yield


class Company:
    """A signed-up company and a way to act as any of its users, each call in its own committed transaction."""

    def __init__(self, name: str, email: str):
        db = new_session()
        u = A.signup(db, name, "Pune", "Owner " + name, email, "long-enough-pw")
        self.id, self.owner_id = u.company_id, u.id
        ctx = Ctx(db=db, company_id=self.id, user_id=u.id, user_name=u.name, role="owner")
        self.manager_id = A.add_user(ctx, "Manager", "m." + email, "manager")[0].id
        self.operator_id = A.add_user(ctx, "Operator", "o." + email, "operator")[0].id
        db.commit()
        db.close()

    def run(self, fn, role: str = "owner"):
        """fn(ctx) inside one transaction as that role; commits on success."""
        uid = {"owner": self.owner_id, "manager": self.manager_id, "operator": self.operator_id}[role]
        db = new_session()
        try:
            bind_tenant(db, self.id)
            u = db.get(User, uid)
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
    return Company("Shakti", "a@shakti.example")


@pytest.fixture
def sample(company):
    from opspilot.sample import load_masters

    company.run(load_masters)
    return company
