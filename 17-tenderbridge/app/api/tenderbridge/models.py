"""Tables. Every tenant table has company_id and row-level security policies (see the migration)."""
from datetime import date, datetime
from decimal import Decimal

from sqlalchemy import BigInteger, Boolean, Date, DateTime, ForeignKey, Integer, Numeric, String, Text, func
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from .db import Base
from .modules.common import now

Money = Numeric(16, 2)


def _id() -> Mapped[int]:
    return mapped_column(BigInteger, primary_key=True, autoincrement=True)


def _company() -> Mapped[int]:
    return mapped_column(BigInteger, ForeignKey("companies.id"), nullable=False, index=True)


def _created() -> Mapped[datetime]:
    # stamped in Python on the business date (common.now), so backdated sample history reads true; the server default stays as a fallback
    return mapped_column(DateTime(timezone=True), nullable=False, default=now, server_default=func.now())


def _fk(table: str, nullable: bool = False) -> Mapped:
    return mapped_column(BigInteger, ForeignKey(f"{table}.id"), nullable=nullable)


class Company(Base):
    __tablename__ = "companies"
    id: Mapped[int] = _id()
    name: Mapped[str] = mapped_column(String(200), nullable=False)
    city: Mapped[str] = mapped_column(String(100), nullable=False, default="")
    gstin: Mapped[str] = mapped_column(String(15), nullable=False, default="")
    udyam: Mapped[str] = mapped_column(String(40), nullable=False, default="")
    products: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    sectors: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    states: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    owner_approval_above: Mapped[Decimal] = mapped_column(Money, nullable=False, default=Decimal("2500000"))
    review_confidence: Mapped[Decimal] = mapped_column(Numeric(3, 2), nullable=False, default=Decimal("0.70"))
    expiring_days: Mapped[int] = mapped_column(Integer, nullable=False, default=30)
    bank_rate_pct: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False, default=Decimal("5.50"))
    created_at: Mapped[datetime] = _created()


class User(Base):
    __tablename__ = "users"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    email: Mapped[str] = mapped_column(String(254), nullable=False, unique=True)
    name: Mapped[str] = mapped_column(String(120), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    password_hash: Mapped[str] = mapped_column(Text, nullable=False)
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    token_version: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    revoked_reason: Mapped[str] = mapped_column(Text, nullable=False, default="")
    created_at: Mapped[datetime] = _created()


class Counter(Base):
    __tablename__ = "counters"
    company_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("companies.id"), primary_key=True)
    name: Mapped[str] = mapped_column(String(20), primary_key=True)
    value: Mapped[int] = mapped_column(BigInteger, nullable=False, default=0)


class VaultDocument(Base):
    __tablename__ = "vault_documents"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    type: Mapped[str] = mapped_column(String(30), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    verified: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    created_at: Mapped[datetime] = _created()


class VaultVersion(Base):
    __tablename__ = "vault_versions"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    document_id: Mapped[int] = _fk("vault_documents")
    v: Mapped[int] = mapped_column(Integer, nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    storage_key: Mapped[str | None] = mapped_column(String(255))
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    issued_on: Mapped[date | None] = mapped_column(Date)
    expires_on: Mapped[date | None] = mapped_column(Date)
    created_by: Mapped[int | None] = _fk("users", True)
    created_at: Mapped[datetime] = _created()


class Turnover(Base):
    __tablename__ = "turnover"
    company_id: Mapped[int] = mapped_column(BigInteger, ForeignKey("companies.id"), primary_key=True)
    fy: Mapped[str] = mapped_column(String(7), primary_key=True)
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)
    document_id: Mapped[int | None] = _fk("vault_documents", True)


class Experience(Base):
    __tablename__ = "experience"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    buyer: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    value: Mapped[Decimal] = mapped_column(Money, nullable=False)
    completed_on: Mapped[date | None] = mapped_column(Date)
    document_id: Mapped[int | None] = _fk("vault_documents", True)


class Tender(Base):
    __tablename__ = "tenders"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    number: Mapped[str] = mapped_column(String(20), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    buyer: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    ref: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    channel: Mapped[str] = mapped_column(String(20), nullable=False)
    source_url: Mapped[str] = mapped_column(String(500), nullable=False, default="")
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    stage: Mapped[str] = mapped_column(String(20), nullable=False, default="Reviewing")
    owner_id: Mapped[int] = _fk("users")
    deadline: Mapped[str] = mapped_column(String(16), nullable=False, default="")
    flags: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    decision: Mapped[dict | None] = mapped_column(JSONB)
    pricing: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    price_approval_id: Mapped[int | None] = mapped_column(BigInteger)
    price_stale: Mapped[str] = mapped_column(Text, nullable=False, default="")
    signoff: Mapped[dict | None] = mapped_column(JSONB)
    outcome: Mapped[dict | None] = mapped_column(JSONB)
    emd_refund: Mapped[dict | None] = mapped_column(JSONB)
    prebid_queries: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    archived: Mapped[dict | None] = mapped_column(JSONB)  # {by, at, reason}: voided by a person, kept for the audit trail
    created_at: Mapped[datetime] = _created()


class TenderAccess(Base):
    __tablename__ = "tender_access"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    user_id: Mapped[int] = _fk("users")
    granted_by: Mapped[int | None] = _fk("users", True)
    granted_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class TenderVersion(Base):
    __tablename__ = "tender_versions"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    v: Mapped[int] = mapped_column(Integer, nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False)
    file_name: Mapped[str] = mapped_column(String(255), nullable=False)
    content_type: Mapped[str] = mapped_column(String(100), nullable=False, default="text/plain")
    storage_key: Mapped[str | None] = mapped_column(String(255))
    size_bytes: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    text: Mapped[str] = mapped_column(Text, nullable=False)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="queued")
    extraction: Mapped[dict | None] = mapped_column(JSONB)
    created_by: Mapped[int | None] = _fk("users", True)
    created_at: Mapped[datetime] = _created()


class Requirement(Base):
    __tablename__ = "requirements"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    key: Mapped[str] = mapped_column(String(60), nullable=False)
    category: Mapped[str] = mapped_column(String(20), nullable=False)
    label: Mapped[str] = mapped_column(String(200), nullable=False)
    value: Mapped[object] = mapped_column(JSONB)
    display: Mapped[str] = mapped_column(Text, nullable=False, default="")
    clause: Mapped[str] = mapped_column(Text, nullable=False, default="")
    page: Mapped[int | None] = mapped_column(Integer)
    section: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    confidence: Mapped[Decimal] = mapped_column(Numeric(3, 2), nullable=False)
    method: Mapped[str] = mapped_column(String(30), nullable=False, default="rules")
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="extracted")
    mandatory: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    ambiguous: Mapped[str] = mapped_column(Text, nullable=False, default="")
    ambiguous_note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    risk: Mapped[str] = mapped_column(Text, nullable=False, default="")
    doc_type: Mapped[str] = mapped_column(String(30), nullable=False, default="")
    original: Mapped[dict | None] = mapped_column(JSONB)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    reviewed_by: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    superseded_by: Mapped[int | None] = mapped_column(Integer)


class Amendment(Base):
    __tablename__ = "amendments"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    changes: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    reopened: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    acknowledged_by: Mapped[str | None] = mapped_column(String(120))
    acknowledged_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


class Task(Base):
    __tablename__ = "tasks"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    req_key: Mapped[str] = mapped_column(String(60), nullable=False, default="")
    title: Mapped[str] = mapped_column(String(300), nullable=False)
    owner_id: Mapped[int | None] = _fk("users", True)
    due: Mapped[date | None] = mapped_column(Date)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="Not started")
    needs_evidence: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    doc_type: Mapped[str] = mapped_column(String(30), nullable=False, default="")
    deadline_dependent: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    history: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    created_at: Mapped[datetime] = _created()


class TaskEvidence(Base):
    __tablename__ = "task_evidence"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    task_id: Mapped[int] = _fk("tasks")
    version_id: Mapped[int] = _fk("vault_versions")
    by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class PriceLine(Base):
    __tablename__ = "price_lines"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    item: Mapped[str] = mapped_column(String(200), nullable=False)
    qty: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    unit_cost: Mapped[Decimal] = mapped_column(Numeric(14, 2), nullable=False)
    basis: Mapped[str] = mapped_column(String(10), nullable=False)
    supplier: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    quote_ref: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    confirmed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Approval(Base):
    __tablename__ = "approvals"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    quote: Mapped[Decimal] = mapped_column(Money, nullable=False)
    channel: Mapped[str] = mapped_column(String(12), nullable=False)
    formal: Mapped[bool] = mapped_column(Boolean, nullable=False)
    by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    role: Mapped[str] = mapped_column(String(20), nullable=False)
    recorded_by: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    created_at: Mapped[datetime] = _created()


class Submission(Base):
    __tablename__ = "submissions"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int] = _fk("tenders")
    status: Mapped[str] = mapped_column(String(10), nullable=False)
    portal_ref: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    version: Mapped[int] = mapped_column(Integer, nullable=False)
    by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    created_at: Mapped[datetime] = _created()


class Contract(Base):
    __tablename__ = "contracts"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    tender_id: Mapped[int | None] = _fk("tenders", True)
    number: Mapped[str] = mapped_column(String(80), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    buyer: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    value: Mapped[Decimal] = mapped_column(Money, nullable=False)
    base_value: Mapped[Decimal] = mapped_column(Money, nullable=False)
    starts_on: Mapped[date] = mapped_column(Date, nullable=False)
    ends_on: Mapped[date | None] = mapped_column(Date)
    po_qty: Mapped[Decimal | None] = mapped_column(Numeric(14, 3))
    differences: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    diff_ack: Mapped[dict | None] = mapped_column(JSONB)
    pbg_return: Mapped[dict | None] = mapped_column(JSONB)
    created_at: Mapped[datetime] = _created()


class Milestone(Base):
    __tablename__ = "milestones"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    contract_id: Mapped[int] = _fk("contracts")
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    kind: Mapped[str] = mapped_column(String(20), nullable=False, default="milestone")
    due: Mapped[date] = mapped_column(Date, nullable=False)
    done_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")


class Delivery(Base):
    __tablename__ = "deliveries"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    contract_id: Mapped[int] = _fk("contracts")
    shipment: Mapped[int] = mapped_column(Integer, nullable=False)
    qty: Mapped[Decimal] = mapped_column(Numeric(14, 3), nullable=False)
    dispatched_on: Mapped[date] = mapped_column(Date, nullable=False)
    transport_doc: Mapped[str] = mapped_column(String(200), nullable=False)
    received_on: Mapped[date | None] = mapped_column(Date)
    received_by: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    acceptance: Mapped[str] = mapped_column(String(10), nullable=False, default="pending")
    accepted_on: Mapped[date | None] = mapped_column(Date)
    certificate: Mapped[str] = mapped_column(String(120), nullable=False, default="")
    acceptance_note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    follow_up: Mapped[str] = mapped_column(Text, nullable=False, default="")


class ChangeRequest(Base):
    __tablename__ = "change_requests"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    contract_id: Mapped[int] = _fk("contracts")
    description: Mapped[str] = mapped_column(Text, nullable=False)
    via: Mapped[str] = mapped_column(String(10), nullable=False)
    participants: Mapped[str] = mapped_column(String(300), nullable=False, default="")
    value_change: Mapped[Decimal] = mapped_column(Money, nullable=False, default=Decimal(0))
    days_change: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    status: Mapped[str] = mapped_column(String(20), nullable=False, default="Pending approval")
    decided_by: Mapped[str | None] = mapped_column(String(120))
    decided_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = _created()


class Invoice(Base):
    __tablename__ = "invoices"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    contract_id: Mapped[int] = _fk("contracts")
    number: Mapped[str] = mapped_column(String(60), nullable=False)
    invoice_date: Mapped[date] = mapped_column(Date, nullable=False)
    due: Mapped[date] = mapped_column(Date, nullable=False)
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)
    channel: Mapped[str] = mapped_column(String(10), nullable=False)
    channel_ref: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    evidence: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    delivery_ids: Mapped[list] = mapped_column(JSONB, nullable=False, default=list)
    closed_reason: Mapped[str | None] = mapped_column(Text)
    shortfall: Mapped[Decimal | None] = mapped_column(Money)


class Payment(Base):
    __tablename__ = "payments"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    invoice_id: Mapped[int] = _fk("invoices")
    amount: Mapped[Decimal] = mapped_column(Money, nullable=False)
    tds: Mapped[Decimal] = mapped_column(Money, nullable=False, default=Decimal(0))
    other: Mapped[Decimal] = mapped_column(Money, nullable=False, default=Decimal(0))
    paid_on: Mapped[date] = mapped_column(Date, nullable=False)
    mode: Mapped[str] = mapped_column(String(12), nullable=False)
    utr: Mapped[str] = mapped_column(String(80), nullable=False, default="")
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")
    by_name: Mapped[str] = mapped_column(String(120), nullable=False)
    reverses_id: Mapped[int | None] = mapped_column(BigInteger)  # set on a reversal row; it counts as minus the original
    created_at: Mapped[datetime] = _created()


class AuditEntry(Base):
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
    __tablename__ = "jobs"
    id: Mapped[int] = _id()
    company_id: Mapped[int] = _company()
    kind: Mapped[str] = mapped_column(String(40), nullable=False)
    payload: Mapped[dict] = mapped_column(JSONB, nullable=False, default=dict)
    status: Mapped[str] = mapped_column(String(12), nullable=False, default="queued")
    attempts: Mapped[int] = mapped_column(Integer, nullable=False, default=0)
    last_error: Mapped[str] = mapped_column(Text, nullable=False, default="")
    run_after: Mapped[datetime] = mapped_column(DateTime(timezone=True), nullable=False, server_default=func.now())
    created_at: Mapped[datetime] = _created()
