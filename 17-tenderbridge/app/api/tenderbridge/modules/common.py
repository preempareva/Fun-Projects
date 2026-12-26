"""Small helpers shared by the modules: dates, decimals, clean text."""
import re
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

from ..errors import invalid

_today_override: date | None = None


def today() -> date:
    """The business date. Tests move it; everything date-dependent asks here."""
    return _today_override or date.today()


def now() -> datetime:
    """The business moment: the real time of day on the business date. Records stamped while the sample loader
    or a test has moved the date carry that date, so cycle times and the audit trail add up."""
    if _today_override is None:
        return datetime.now(timezone.utc)
    local = datetime.now().astimezone()  # the business date is a local date, so pair it with the local time of day
    return datetime.combine(_today_override, local.timetz())


def set_today(d: date | None) -> None:
    global _today_override
    _today_override = d


def clean(v: object, n: int = 500) -> str:
    return re.sub(r"\s+", " ", str(v or "").replace("\x00", "")).strip()[:n]


# the money and quantity columns hold up to 10^11 (numeric(14,3) / (16,2)); anything bigger is a typo
MAX_NUMBER = Decimal("99999999999")


def dec(v: object, what: str, minimum: float | None = 0, maximum: float | Decimal | None = MAX_NUMBER) -> Decimal:
    try:
        d = Decimal(str(v).replace(",", "").strip())
    except (InvalidOperation, AttributeError):
        raise invalid(f"{what} must be a number")
    if not d.is_finite() or (minimum is not None and d < Decimal(str(minimum))):
        raise invalid(f"{what} must be {minimum} or more")
    if maximum is not None and d > Decimal(str(maximum)):
        raise invalid(f"{what} is too large (at most {Decimal(str(maximum)):,f})")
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
