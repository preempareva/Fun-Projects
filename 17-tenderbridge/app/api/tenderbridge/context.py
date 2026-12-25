"""Who is acting, in which company, inside which transaction. Passed to every service function."""
from dataclasses import dataclass, field

from sqlalchemy import text
from sqlalchemy.orm import Session

from .models import Company
from .modules.common import now
from .security import require


@dataclass
class Ctx:
    db: Session
    company_id: int
    user_id: int | None
    user_name: str
    role: str
    request_id: str = ""
    _company: Company | None = field(default=None, repr=False)
    # read-only lookups remembered for this request (cleared by the writes that change them)
    cache: dict = field(default_factory=dict, repr=False)

    @property
    def company(self) -> Company:
        if self._company is None:
            self._company = self.db.get(Company, self.company_id)
        return self._company

    def require(self, action: str) -> None:
        require(self.role, action)

    def audit(self, action: str, entity: str, entity_id: object = "", detail: str = "", auto: bool = False) -> None:
        # a plain INSERT without RETURNING: an external consultant may write audit rows but never read them back
        self.db.execute(text(
            "insert into audit_log (company_id, user_id, user_name, role, action, entity, entity_id, detail, request_id, created_at) "
            "values (:c, :u, :n, :r, :a, :e, :i, :d, :q, :t)"),
            {"c": self.company_id, "u": None if auto else self.user_id, "n": "TenderBridge check" if auto else self.user_name,
             "r": "auto" if auto else self.role, "a": action, "e": entity, "i": str(entity_id), "d": detail[:4000], "q": self.request_id, "t": now()})

    def next_number(self, name: str, prefix: str) -> str:
        """Gap-free per-company numbering; the row lock gives concurrent requests different numbers."""
        v = self.db.execute(text(
            "insert into counters (company_id, name, value) values (:c, :n, 1) "
            "on conflict (company_id, name) do update set value = counters.value + 1 returning value"),
            {"c": self.company_id, "n": name}).scalar_one()
        return f"{prefix}-{v:04d}"


def system_ctx(db: Session, company_id: int, request_id: str = "") -> Ctx:
    return Ctx(db=db, company_id=company_id, user_id=None, user_name="TenderBridge", role="owner", request_id=request_id)
