"""Who is acting, inside which transaction. Passed to every service function."""
from dataclasses import dataclass, field

from sqlalchemy.orm import Session

from .models import AuditEntry, User

DEFAULT_SETTINGS = {"capital": 700000.0, "risk_pct": 1.0, "start_cash": 700000.0, "stock_limit_pct": 25.0,
                    "sector_limit_pct": 40.0, "data_mode": "live", "costs": {}}


@dataclass
class Ctx:
    db: Session
    user_id: int
    user_name: str
    request_id: str = ""
    cache: dict = field(default_factory=dict, repr=False)

    @property
    def user(self) -> User:
        u = self.cache.get("_user")
        if u is None:
            u = self.cache["_user"] = self.db.get(User, self.user_id)
        return u

    @property
    def settings(self) -> dict:
        return {**DEFAULT_SETTINGS, **(self.user.settings or {})}

    def audit(self, action: str, entity: str, entity_id: object = "", detail: str = "") -> None:
        self.db.add(AuditEntry(user_id=self.user_id, action=action, entity=entity, entity_id=str(entity_id)[:80],
                               detail=detail[:4000], request_id=self.request_id))
