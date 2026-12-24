"""Database engine and sessions.

Every request runs in one transaction. Before any tenant query, `bind_tenant` sets the Postgres
settings app.company_id, app.user_id and app.role for that transaction. Row-level security
policies on every tenant table only show rows of that company, and extra restrictive policies
limit an external consultant to the tenders shared with them (and hide money entirely). So a
query that forgets a filter still cannot see what that person is not allowed to see.
"""
from collections.abc import Iterator
from contextlib import contextmanager

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine
from sqlalchemy.orm import DeclarativeBase, Session, sessionmaker

from .config import settings


class Base(DeclarativeBase):
    pass


_engine: Engine | None = None
_factory: sessionmaker | None = None


def engine() -> Engine:
    global _engine, _factory
    if _engine is None:
        _engine = create_engine(settings().database_url, pool_pre_ping=True, pool_size=10, max_overflow=10)
        _factory = sessionmaker(bind=_engine, expire_on_commit=False)
    return _engine


def reset_engine(url: str | None = None) -> None:
    """Used by tests to point at the test database."""
    global _engine, _factory
    if _engine is not None:
        _engine.dispose()
    _engine = create_engine(url or settings().database_url, pool_pre_ping=True, pool_size=10, max_overflow=10)
    _factory = sessionmaker(bind=_engine, expire_on_commit=False)


def new_session() -> Session:
    engine()
    assert _factory is not None
    return _factory()


def bind_tenant(db: Session, company_id: int, user_id: int | None = None, role: str = "system") -> None:
    # set_config(..., true) lasts until the end of the current transaction
    db.execute(text("select set_config('app.company_id', :c, true), set_config('app.user_id', :u, true), set_config('app.role', :r, true)"),
               {"c": str(int(company_id)), "u": str(int(user_id or 0)), "r": role})


@contextmanager
def tenant_session(company_id: int) -> Iterator[Session]:
    """A committed unit of work for one company (worker, scripts, tests)."""
    db = new_session()
    try:
        bind_tenant(db, company_id)
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
