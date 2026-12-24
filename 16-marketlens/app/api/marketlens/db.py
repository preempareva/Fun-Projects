"""Database engine and sessions.

Every request runs in one transaction. Before any per-user query, `bind_user` sets the Postgres
setting app.user_id for that transaction; row-level security policies on every per-user table only
show that user's rows. So a query that forgets its user filter still cannot see someone else's data.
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
    global _engine, _factory
    if _engine is not None:
        _engine.dispose()
    _engine = create_engine(url or settings().database_url, pool_pre_ping=True, pool_size=10, max_overflow=10)
    _factory = sessionmaker(bind=_engine, expire_on_commit=False)


def new_session() -> Session:
    engine()
    assert _factory is not None
    return _factory()


def bind_user(db: Session, user_id: int) -> None:
    # set_config(..., true) lasts until the end of the current transaction
    db.execute(text("select set_config('app.user_id', :u, true)"), {"u": str(int(user_id))})


@contextmanager
def user_session(user_id: int) -> Iterator[Session]:
    """A committed unit of work for one user (worker, scripts, tests)."""
    db = new_session()
    try:
        bind_user(db, user_id)
        yield db
        db.commit()
    except Exception:
        db.rollback()
        raise
    finally:
        db.close()
