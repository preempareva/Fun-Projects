"""Tests run against the marketlens_test database as the app role, so row-level security is live.

Start the dev database first: uv run --project api python scripts/devdb.py start (from the app folder).
"""
import os

os.environ["MARKETLENS_DATABASE_URL"] = "postgresql+psycopg://marketlens_app:devapp@127.0.0.1:54330/marketlens_test"
os.environ["MARKETLENS_MIGRATION_DATABASE_URL"] = "postgresql+psycopg://marketlens:devpass@127.0.0.1:54330/marketlens_test"
os.environ["MARKETLENS_AI_PROVIDER"] = "none"
os.environ["MARKETLENS_WORKER_INLINE"] = "false"
os.environ["MARKETLENS_MARKET_PROVIDER"] = "yahoo"  # tests always install a fake provider; nothing goes to the internet
os.environ["MARKETLENS_YAHOO_DELAY_SECONDS"] = "0"

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, text

from marketlens.config import settings
from marketlens.context import Ctx
from marketlens.db import bind_user, new_session, reset_engine
from marketlens import main as main_module
from marketlens.main import app
from marketlens.market import providers
from marketlens.models import User
from marketlens.modules import ask
from marketlens.modules import marketinfo as MI
from marketlens.modules import auth as AU

TABLES = ("jobs, audit_log, journal, paper_fills, paper_orders, paper_accounts, strategy_versions, strategies, plans, theses, "
          "transactions, alerts, watchlist, user_bars, price_fetches, price_bars, market_items, market_fetches, watch_predictions, watch_runs, users")
_owner = create_engine(settings().migration_database_url)
reset_engine()


class OfflineNews:
    """News client for tests: never touches the network."""

    def headlines(self, symbol, name=None):
        raise providers.ProviderError("offline in tests")


class Offline:
    name = "offline"

    def daily_bars(self, provider_symbol, symbol, years=2):
        raise providers.ProviderError("offline in tests")


@pytest.fixture(autouse=True)
def clean():
    with _owner.begin() as c:
        c.execute(text(f"TRUNCATE {TABLES} RESTART IDENTITY CASCADE"))
    providers.use_provider(Offline())
    MI.use_clients(news=OfflineNews())
    ask.use_analyst(None)
    main_module._attempts.clear()  # sign-up throttling is per process; each test starts fresh
    yield
    providers.use_provider(None)
    MI.use_clients()


class Person:
    """A signed-up user and a way to act as them, each call in its own committed transaction."""

    def __init__(self, email: str, data_mode: str = "sample"):
        db = new_session()
        u = AU.signup(db, "User " + email.split("@")[0], email, "long-enough-pw", data_mode)
        self.id = u.id
        db.commit()
        db.close()

    def run(self, fn):
        db = new_session()
        try:
            bind_user(db, self.id)
            u = db.get(User, self.id)
            out = fn(Ctx(db=db, user_id=u.id, user_name=u.name))
            db.commit()
            return out
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()


@pytest.fixture
def alice():
    return Person("alice@example.com")


@pytest.fixture
def bob():
    return Person("bob@example.com")


def client_for(email: str, password: str = "long-enough-pw", signup: bool = True) -> TestClient:
    c = TestClient(app)
    c.headers["X-MarketLens"] = "1"
    if signup:
        r = c.post("/api/auth/signup", json={"name": email.split("@")[0], "email": email, "password": password, "data_mode": "sample"})
        assert r.status_code == 200, r.text
    else:
        r = c.post("/api/auth/login", json={"email": email, "password": password})
        assert r.status_code == 200, r.text
    return c


@pytest.fixture
def api():
    return client_for("carol@example.com")
