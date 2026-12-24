"""CSV import of daily prices and of transactions. Every problem is reported with its line number."""
import csv
import io
import re
from datetime import date, datetime

MAX_ROWS = 20000
_MONTHS = {m: i + 1 for i, m in enumerate(["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"])}


class CsvError(ValueError):
    pass


def parse_day(s: str) -> date:
    """2026-12-01, 01-12-2026, 01/12/2026 (day first, as in India) or 1-Dec-2026."""
    t = (s or "").strip()
    if re.fullmatch(r"\d{4}-\d{2}-\d{2}", t):
        return date.fromisoformat(t)
    m = re.fullmatch(r"(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})", t)
    if m:
        return date(int(m[3]), int(m[2]), int(m[1]))
    m = re.fullmatch(r"(\d{1,2})[- ]([A-Za-z]{3})[a-z]*[- ,]+(\d{4})", t)
    if m and m[2].lower() in _MONTHS:
        return date(int(m[3]), _MONTHS[m[2].lower()], int(m[1]))
    try:
        return datetime.fromisoformat(t).date()
    except ValueError:
        raise CsvError(f'Date not understood: "{t}". Use 2026-12-01 or 01-12-2026')


def _rows(text: str) -> tuple[list[str], list[list[str]]]:
    rdr = list(csv.reader(io.StringIO((text or "").lstrip("\ufeff"))))
    rdr = [r for r in rdr if any(c.strip() for c in r)]
    if not rdr:
        raise CsvError("The file is empty")
    if len(rdr) > MAX_ROWS + 1:
        raise CsvError(f"At most {MAX_ROWS} rows per file")
    return [h.strip().lower().replace(" ", "_") for h in rdr[0]], rdr[1:]


def _col(head: list[str], *names: str, required: bool = True) -> int | None:
    for n in names:
        if n in head:
            return head.index(n)
    if required:
        raise CsvError(f"Missing column: {names[0]} (found: {', '.join(head)})")
    return None


def _num(v: str, line: int, what: str) -> float:
    try:
        return float(v.replace(",", "").replace("₹", "").strip())
    except ValueError:
        raise CsvError(f"Line {line}: {what} is not a number ({v!r})")


def parse_bars(text: str) -> list[dict]:
    """Columns: date, open, high, low, close, volume (volume optional). Sorted, one row per day."""
    head, rows = _rows(text)
    di, oi, hi, li = _col(head, "date", "day"), _col(head, "open"), _col(head, "high"), _col(head, "low")
    ci = _col(head, "close", "adj_close", "price")
    vi = _col(head, "volume", "vol", required=False)
    out: dict[date, dict] = {}
    for n, r in enumerate(rows, start=2):
        try:
            d = parse_day(r[di])
        except CsvError as e:
            raise CsvError(f"Line {n}: {e}")
        except IndexError:
            raise CsvError(f"Line {n}: too few columns")
        o, h, lo, c = (_num(r[i], n, k) for i, k in ((oi, "open"), (hi, "high"), (li, "low"), (ci, "close")))
        if min(o, h, lo, c) <= 0:
            raise CsvError(f"Line {n}: prices must be above 0")
        if h < max(o, c, lo) - 1e-9 or lo > min(o, c, h) + 1e-9:
            raise CsvError(f"Line {n}: high must be the highest and low the lowest price of the day")
        v = int(_num(r[vi], n, "volume")) if vi is not None and vi < len(r) and r[vi].strip() else 0
        out[d] = {"d": d, "o": o, "h": h, "l": lo, "c": c, "v": v}
    if not out:
        raise CsvError("No price rows found")
    return [out[k] for k in sorted(out)]


def parse_transactions(text: str, known: set[str] | None = None) -> list[dict]:
    """Columns: date, symbol, side (buy/sell), qty, price, fees (optional), note (optional)."""
    head, rows = _rows(text)
    di, si, sd = _col(head, "date", "trade_date"), _col(head, "symbol", "stock", "ticker"), _col(head, "side", "type", "action")
    qi, pi = _col(head, "qty", "quantity", "shares"), _col(head, "price", "rate")
    fi, ni = _col(head, "fees", "charges", "brokerage", required=False), _col(head, "note", "notes", required=False)
    out = []
    for n, r in enumerate(rows, start=2):
        try:
            d = parse_day(r[di])
        except CsvError as e:
            raise CsvError(f"Line {n}: {e}")
        except IndexError:
            raise CsvError(f"Line {n}: too few columns")
        sym = re.sub(r"\.(NS|BO)$", "", r[si].strip().upper())
        if not re.fullmatch(r"[A-Z0-9&\-]{1,20}", sym):
            raise CsvError(f"Line {n}: symbol {r[si]!r} is not valid")
        if known is not None and sym not in known:
            raise CsvError(f"Line {n}: {sym} is not in the list of supported symbols")
        side = r[sd].strip().lower()
        side = {"b": "buy", "s": "sell", "purchase": "buy"}.get(side, side)
        if side not in ("buy", "sell"):
            raise CsvError(f"Line {n}: side must be buy or sell")
        q = _num(r[qi], n, "qty")
        if q <= 0 or q != int(q):
            raise CsvError(f"Line {n}: qty must be a whole number above 0")
        p = _num(r[pi], n, "price")
        if p <= 0:
            raise CsvError(f"Line {n}: price must be above 0")
        fees = _num(r[fi], n, "fees") if fi is not None and fi < len(r) and r[fi].strip() else 0.0
        if fees < 0:
            raise CsvError(f"Line {n}: fees cannot be negative")
        out.append({"d": d, "symbol": sym, "side": side, "qty": int(q), "price": p, "fees": fees,
                    "note": (r[ni].strip()[:200] if ni is not None and ni < len(r) else "")})
    if not out:
        raise CsvError("No transaction rows found")
    return out
