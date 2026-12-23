"""Tables. Every tenant table has company_id and a row-level security policy (see the migration)."""
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base

Money = Numeric(14, 2)
Qty = Numeric(14, 3)


def _id() -> Mapped[int]:
    return mapped_column(BigInteger, primary_key=True, autoincrement=True)


def _company() -> Mapped[int]:
    return mapped_column(BigInteger, ForeignKey("companies.id"), nullable=False, index=True)


def _created() -> Mapped[datetime]:
    return mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())


class Company(Base):
    __tablename__ = "companies"
    id: Mapped[int] = _id()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    city: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    approval_limit: Mapped[Decimal] = mapped_column(Money, nullable=False, default=Decimal("200000"))
    price_tolerance_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=Decimal("5"))
    auto_confidence: Mapped[Decimal] = mapped_column(Numeric(3, 2), nullable=False, default=Decimal("0.85"))
    review_confidence: Mapped[Decimal] = mapped_column(Numeric(3, 2), nullable=False, default=Decimal("0.60"))
    created_at: Mapped[datetime] = _created()


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    email: Mapped[str] = mapped_column(String(254), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)  # owner | manager | operator
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    created_at: Mapped[datetime] = _created()


class Counter(Base):
    """Per-company running numbers (SO-0001, DOC-0001...)."""
    __tablename__ = "counters"
    company_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("companies.id"), primary_key=True)
    name: Mapped[str] = mapped_column(String(20), primary_key=True)
    value: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)


class Customer(Base):
    __tablename__ = "customers"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    gstin: Mapped[str | None] = mapped_column(String(15))
    city: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    phone: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    credit_days: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    aliases: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    created_at: Mapped[datetime] = _created()


class Product(Base):
    __tablename__ = "products"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    code: Mapped[str] = mapped_column(String(60), nullable=False)
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    unit: Mapped[str] = mapped_column(String(20), nullable=False, default="pcs")
    price: Mapped[Decimal] = mapped_column(Money, nullable=False, default=Decimal("0"))
    cost: Mapped[Decimal | None] = mapped_column(Money)
    reorder_level: Mapped[Decimal] = mapped_column(Qty, nullable=False, default=Decimal("0"))
    blocked: Mapped[Decimal] = mapped_column(Qty, nullable=False, default=Decimal("0"))
    supplier: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class StockMovement(Base):
    """Append-only: a database trigger refuses UPDATE and DELETE."""
    __tablename__ = "stock_movements"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    product_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("products.id"), nullable=False, index=True)
    qty: Mapped[Decimal] = mapped_column(Qty, nullable=False)
    type: Mapped[str] = mapped_column(String(20), nullable=False)  # opening | receipt | dispatch | adjustment | return
    ref: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id"))
    created_at: Mapped[datetime] = _created()


class Reservation(Base):
    __tablename__ = "reservations"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    product_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("products.id"), nullable=False, index=True)
    order_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("orders.id"), nullable=False, index=True)
    qty: Mapped[Decimal] = mapped_column(Qty, nullable=False)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="active")  # active | released | consumed
    created_at: Mapped[datetime] = _created()


class Document(Base):
    __tablename__ = "documents"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    number: Mapped[str] = mapped_column(String(20), nullable=False)
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="text")  # text | email | whatsapp | pdf | photo
    content_type: Mapped[str] = mapped_column(String(100), nullable=False, default="text/plain")
    storage_key: Mapped[str | None] = mapped_column(String(255))
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    text: Mapped[str] = mapped_column(Text, nullable=False, default="")
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="queued")  # queued | needs_review | order_created | rejected | failed
    extraction: Mapped[dict | None] = mapped_column(JSONB)
    order_id: Mapped[int | None] = mapped_column(BigInteger)
    reviewed_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id"))
    created_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id"))
    created_at: Mapped[datetime] = _created()


class Order(Base):
    __tablename__ = "orders"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    number: Mapped[str] = mapped_column(String(20), nullable=False)
    customer_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("customers.id"), nullable=False, index=True)
    po_number: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    po_date: Mapped[date | None] = mapped_column(Date)
    due_date: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="Draft")
    hold_from: Mapped[str | None] = mapped_column(String(20))
    channel: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    source: Mapped[str] = mapped_column(String(20), nullable=False, default="manual")
    certainty: Mapped[str] = mapped_column(String(60), nullable=False)
    document_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("documents.id"))
    approved_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id"))
    notes: Mapped[str] = mapped_column(Text, nullable=False, default="")
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    created_by: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id"))
    created_at: Mapped[datetime] = _created()
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    lines: Mapped[list["OrderLine"]] = relationship(order_by="OrderLine.position", cascade="all, delete-orphan", lazy="selectin")


class OrderLine(Base):
    __tablename__ = "order_lines"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    order_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("orders.id", ondelete="CASCADE"), nullable=False, index=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False)
    product_id: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("products.id"))
    text: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    qty: Mapped[Decimal] = mapped_column(Qty, nullable=False)
    price: Mapped[Decimal] = mapped_column(Money, nullable=False)


class OrderEvent(Base):
    __tablename__ = "order_events"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    order_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("orders.id"), nullable=False, index=True)
    from_status: Mapped[str | None] = mapped_column(String(20))
    to_status: Mapped[str] = mapped_column(String(20), nullable=False)
    by_user: Mapped[int | None] = mapped_column(BigInteger, ForeignKey("users.id"))
    by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class ExceptionItem(Base):
    __tablename__ = "exceptions"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    key: Mapped[str] = mapped_column(String(120), nullable=False)
    code: Mapped[str] = mapped_column(String(40), nullable=False)
    severity: Mapped[str] = mapped_column(String(10), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    detail: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ref_type: Mapped[str] = mapped_column(String(20), nullable=False, default="")
    ref_id: Mapped[int | None] = mapped_column(BigInteger)
    data: Mapped[dict | None] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(10), nullable=False, default="open")
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by: Mapped[str | None] = mapped_column(String(120))
    resolution_note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    cleared: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = _created()


class AuditEntry(Base):
    """Append-only: a database trigger refuses UPDATE and DELETE."""
    __tablename__ = "audit_log"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    user_id: Mapped[int | None] = mapped_column(BigInteger)
    user_name: Mapped[str] = mapped_column(String(120), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    action: Mapped[str] = mapped_column(String(60), nullable=False)
    entity: Mapped[str] = mapped_column(String(30), nullable=False)
    entity_id: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    detail: Mapped[str] = mapped_column(Text, nullable=False, default="")
    request_id: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class Job(Base):
    """Background work queue in Postgres (SELECT ... FOR UPDATE SKIP LOCKED)."""
    __tablename__ = "jobs"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="queued")  # queued | running | done | failed
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    run_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_at: Mapped[datetime] = _created()
