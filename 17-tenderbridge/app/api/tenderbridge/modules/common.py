"""Small helpers shared by the modules: dates, decimals, clean text."""
import re
from datetime import date, timedelta
from decimal import Decimal, InvalidOperation

from ..errors import invalid

_today_override: date | None = None


def today() -> date:
    """The business date. Tests move it; everything date-dependent asks here."""
    return _today_override or date.today()


def set_today(d: date | None) -> None:
    global _today_override
    _today_override = d


def clean(v: object, n: int = 500) -> str:
    return re.sub(r"\s+", " ", str(v or "")).strip()[:n]


def dec(v: object, what: str, minimum: float | None = 0) -> Decimal:
    try:
        d = Decimal(str(v).replace(",", "").strip())
    except (InvalidOperation, AttributeError):
        raise invalid(f"{what} must be a number")
    if not d.is_finite() or (minimum is not None and d < Decimal(str(minimum))):
        raise invalid(f"{what} must be {minimum} or more")
    return d


def day(v: object, what: str = "Date", required: bool = False) -> date | None:
    if v in (None, ""):
        if required:
            raise invalid(f"{what} is needed")
        return None
    if isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        raise invalid(f"{what}: use YYYY-MM-DD")


def add_days(d: date, n: int) -> date:
    return d + timedelta(days=n)


def f(v: Decimal | float | int | None) -> float | None:
    return None if v is None else float(v)
