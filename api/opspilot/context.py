"""Who is acting, in which company, inside which transaction. Passed to every service function."""
from dataclasses import dataclass, field

from sqlalchemy import text
from sqlalchemy.orm import Session

from .models import AuditEntry, Company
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

    @property
    def company(self) -> Company:
        if self._company is None:
            self._company = self.db.get(Company, self.company_id)
        return self._company

    def require(self, action: str) -> None:
        require(self.role, action)

    def audit(self, action: str, entity: str, entity_id: object = "", detail: str = "", auto: bool = False) -> None:
        self.db.add(AuditEntry(company_id=self.company_id, user_id=None if auto else self.user_id,
                               user_name="OpsPilot check" if auto else self.user_name, role="auto" if auto else self.role,
                               action=action, entity=entity, entity_id=str(entity_id), detail=detail[:4000], request_id=self.request_id))

    def next_number(self, name: str, prefix: str) -> str:
        """Gap-free per-company numbering; the row lock makes concurrent orders get different numbers."""
        v = self.db.execute(text(
            "insert into counters (company_id, name, value) values (:c, :n, 1) "
            "on conflict (company_id, name) do update set value = counters.value + 1 returning value"),
            {"c": self.company_id, "n": name}).scalar_one()
        return f"{prefix}-{v:04d}"


def system_ctx(db: Session, company_id: int, request_id: str = "") -> Ctx:
    return Ctx(db=db, company_id=company_id, user_id=None, user_name="OpsPilot", role="owner", request_id=request_id)
