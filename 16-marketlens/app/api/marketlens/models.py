"""Tables. Per-user tables have user_id and a row-level security policy (see the migration).

instruments, price_bars and price_fetches are shared market data (public prices), not per user.
Money is stored as numeric(14,2) and read back as float for the maths.
"""
from datetime import date, datetime

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base

Money = Numeric(14, 2, asdecimal=False)
Price = Numeric(14, 4, asdecimal=False)


def _id() -> Mapped[int]:
    return mapped_column(BigInteger, primary_key=True, autoincrement=True)


def _user() -> Mapped[int]:
    return mapped_column(BigInteger, ForeignKey("users.id"), nullable=False, index=True)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = _id()
    email: Mapped[str] = mapped_column(String(254), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    # capital, risk_pct, stock_limit_pct, sector_limit_pct, start_cash, data_mode ("sample" | "live"), costs
    settings: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    created_at: Mapped[datetime] = _created()


class Instrument(Base):
    __tablename__ = "instruments"
    symbol: Mapped[str] = mapped_column(String(20), primary_key=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    sector: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    kind: Mapped[str] = mapped_column(String(10), nullable=False, default="stock")  # stock | index
    yahoo_symbol: Mapped[str] = mapped_column(String(30), nullable=False)


class PriceBar(Base):
    __tablename__ = "price_bars"
    symbol: Mapped[str] = mapped_column(String(20), ForeignKey("instruments.symbol"), primary_key=True)
    source: Mapped[str] = mapped_column(String(10), primary_key=True)  # yahoo
    d: Mapped[date] = mapped_column(Date, primary_key=True)
    o: Mapped[float] = mapped_column(Price, nullable=False)
    h: Mapped[float] = mapped_column(Price, nullable=False)
    l: Mapped[float] = mapped_column(Price, nullable=False)
    c: Mapped[float] = mapped_column(Price, nullable=False)
    v: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class PriceFetch(Base):
    __tablename__ = "price_fetches"
    id: Mapped[int] = _id()
    symbol: Mapped[str] = mapped_column(String(20), nullable=False, index=True)
    provider: Mapped[str] = mapped_column(String(20), nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False)
    bars: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_day: Mapped[date | None] = mapped_column(Date)
    message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class MarketItem(Base):
    """Shared public market information: news, NSE announcements, insider trades, deals, results, price bands."""
    __tablename__ = "market_items"
    id: Mapped[int] = _id()
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), nullable=False)
    key: Mapped[str] = mapped_column(String(80), nullable=False, unique=True)
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    title: Mapped[str] = mapped_column(Text, nullable=False, default="")
    tag: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    url: Mapped[str] = mapped_column(Text, nullable=False, default="")
    source: Mapped[str] = mapped_column(Text, nullable=False, default="")
    data: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class MarketFetch(Base):
    __tablename__ = "market_fetches"
    id: Mapped[int] = _id()
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    provider: Mapped[str] = mapped_column(String(20), nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False)
    items: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class UserBar(Base):
    """Daily prices a user imported from CSV. They win over every other source for that user."""
    __tablename__ = "user_bars"
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), primary_key=True)
    symbol: Mapped[str] = mapped_column(String(20), primary_key=True)
    d: Mapped[date] = mapped_column(Date, primary_key=True)
    o: Mapped[float] = mapped_column(Price, nullable=False)
    h: Mapped[float] = mapped_column(Price, nullable=False)
    l: Mapped[float] = mapped_column(Price, nullable=False)
    c: Mapped[float] = mapped_column(Price, nullable=False)
    v: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)


class WatchItem(Base):
    __tablename__ = "watchlist"
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), primary_key=True)
    symbol: Mapped[str] = mapped_column(String(20), ForeignKey("instruments.symbol"), primary_key=True)
    note: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class Alert(Base):
    __tablename__ = "alerts"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    symbol: Mapped[str] = mapped_column(String(20), ForeignKey("instruments.symbol"), nullable=False)
    kind: Mapped[str] = mapped_column(String(12), nullable=False)
    value: Mapped[float] = mapped_column(Money, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    last_bar: Mapped[date | None] = mapped_column(Date)  # fires at most once per bar
    last_message: Mapped[str] = mapped_column(Text, nullable=False, default="")
    triggered_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


class Txn(Base):
    __tablename__ = "transactions"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    d: Mapped[date] = mapped_column(Date, nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), nullable=False)
    side: Mapped[str] = mapped_column(String(4), nullable=False)
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    price: Mapped[float] = mapped_column(Money, nullable=False)
    fees: Mapped[float] = mapped_column(Money, nullable=False, default=0)
    note: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class Thesis(Base):
    __tablename__ = "theses"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    symbol: Mapped[str] = mapped_column(String(20), ForeignKey("instruments.symbol"), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    bull: Mapped[str] = mapped_column(Text, nullable=False, default="")
    bear: Mapped[str] = mapped_column(Text, nullable=False, default="")
    assumptions: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)  # [{text, metric?, op?, value?}]
    evidence: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)  # [{d, text, stance}]
    review_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="open")
    created_at: Mapped[datetime] = _created()


class Plan(Base):
    __tablename__ = "plans"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    symbol: Mapped[str] = mapped_column(String(20), nullable=False)
    entry: Mapped[float] = mapped_column(Money, nullable=False)
    stop: Mapped[float] = mapped_column(Money, nullable=False)
    target: Mapped[float | None] = mapped_column(Money)
    capital: Mapped[float] = mapped_column(Money, nullable=False)
    risk_pct: Mapped[float] = mapped_column(Money, nullable=False)
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class Strategy(Base):
    __tablename__ = "strategies"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), ForeignKey("instruments.symbol"), nullable=False)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="Draft")  # Draft | Tested | Paper | Paused
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class StrategyVersion(Base):
    """Every rule change is a new row; results attach to the version they were run on."""
    __tablename__ = "strategy_versions"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    strategy_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("strategies.id"), nullable=False, index=True)
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    rules: Mapped[dict] = mapped_column(JSONB, nullable=False)
    results: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = _created()


class PaperAccount(Base):
    __tablename__ = "paper_accounts"
    user_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("users.id"), primary_key=True)
    cash: Mapped[float] = mapped_column(Money, nullable=False)
    start_cash: Mapped[float] = mapped_column(Money, nullable=False)
    kill_switch: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    kill_reason: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    risk: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    day: Mapped[date | None] = mapped_column(Date)
    day_start_equity: Mapped[float | None] = mapped_column(Money)


class PaperOrder(Base):
    __tablename__ = "paper_orders"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    client_order_id: Mapped[str] = mapped_column(String(80), nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), nullable=False)
    side: Mapped[str] = mapped_column(String(4), nullable=False)
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    order_type: Mapped[str] = mapped_column(String(6), nullable=False, default="market")
    limit_price: Mapped[float | None] = mapped_column(Money)
    status: Mapped[str] = mapped_column(String(10), nullable=False)  # open | filled | rejected | cancelled
    checks: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    data_day: Mapped[date | None] = mapped_column(Date)
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    strategy_id: Mapped[int | None] = mapped_column(BigInteger)
    created_at: Mapped[datetime] = _created()
    filled_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class PaperFill(Base):
    __tablename__ = "paper_fills"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    order_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("paper_orders.id"), nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), nullable=False)
    side: Mapped[str] = mapped_column(String(4), nullable=False)
    qty: Mapped[int] = mapped_column(Integer, nullable=False)
    price: Mapped[float] = mapped_column(Money, nullable=False)
    costs: Mapped[float] = mapped_column(Money, nullable=False)
    d: Mapped[date] = mapped_column(Date, nullable=False)
    basis: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class JournalEntry(Base):
    __tablename__ = "journal"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    d: Mapped[date] = mapped_column(Date, nullable=False)
    symbol: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    body: Mapped[str] = mapped_column(Text, nullable=False, default="")
    lesson: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class AuditEntry(Base):
    __tablename__ = "audit_log"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    entity: Mapped[str] = mapped_column(String(30), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    detail: Mapped[str] = mapped_column(Text, nullable=False, default="")
    request_id: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class Job(Base):
    __tablename__ = "jobs"
    id: Mapped[int] = _id()
    user_id: Mapped[int] = _user()
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="queued")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    result: Mapped[dict | None] = mapped_column(JSONB)
    run_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_at: Mapped[datetime] = _created()
