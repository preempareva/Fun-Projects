"""SAMPLE market data: generated prices and quarterly results for well-known NSE names.

The numbers are NOT real. They are deterministic (the same every run, the same as the browser
prototype's generator) so tests and demos are repeatable. Anything built from them is labelled SAMPLE.
"""
import math
from datetime import date, datetime, timedelta, timezone

IST = timezone(timedelta(hours=5, minutes=30))
M32 = 0xFFFFFFFF

UNIVERSE = [
    {"symbol": "RELIANCE", "name": "Reliance Industries", "sector": "Energy", "base": 1280, "drift": 0.06, "vol": 0.22},
    {"symbol": "TCS", "name": "Tata Consultancy Services", "sector": "IT", "base": 3900, "drift": 0.04, "vol": 0.20},
    {"symbol": "HDFCBANK", "name": "HDFC Bank", "sector": "Banks", "base": 1650, "drift": 0.08, "vol": 0.18},
    {"symbol": "INFY", "name": "Infosys", "sector": "IT", "base": 1550, "drift": 0.05, "vol": 0.24},
    {"symbol": "ICICIBANK", "name": "ICICI Bank", "sector": "Banks", "base": 1000, "drift": 0.12, "vol": 0.20},
    {"symbol": "HINDUNILVR", "name": "Hindustan Unilever", "sector": "FMCG", "base": 2500, "drift": 0.02, "vol": 0.17},
    {"symbol": "ITC", "name": "ITC", "sector": "FMCG", "base": 430, "drift": 0.07, "vol": 0.18},
    {"symbol": "SBIN", "name": "State Bank of India", "sector": "Banks", "base": 620, "drift": 0.13, "vol": 0.27},
    {"symbol": "BHARTIARTL", "name": "Bharti Airtel", "sector": "Telecom", "base": 1050, "drift": 0.18, "vol": 0.22},
    {"symbol": "LT", "name": "Larsen & Toubro", "sector": "Construction", "base": 3300, "drift": 0.10, "vol": 0.23},
    {"symbol": "KOTAKBANK", "name": "Kotak Mahindra Bank", "sector": "Banks", "base": 1800, "drift": 0.03, "vol": 0.21},
    {"symbol": "AXISBANK", "name": "Axis Bank", "sector": "Banks", "base": 1050, "drift": 0.06, "vol": 0.24},
    {"symbol": "MARUTI", "name": "Maruti Suzuki", "sector": "Auto", "base": 10200, "drift": 0.09, "vol": 0.22},
    {"symbol": "SUNPHARMA", "name": "Sun Pharmaceutical", "sector": "Pharma", "base": 1250, "drift": 0.14, "vol": 0.20},
    {"symbol": "TITAN", "name": "Titan Company", "sector": "Consumer", "base": 3400, "drift": 0.05, "vol": 0.25},
]
INDEX = {"symbol": "NIFTY50", "name": "Nifty 50", "sector": "Index", "base": 21500, "drift": 0.09, "vol": 0.14}
SAMPLE_START = date(2024, 1, 1)
_META = {u["symbol"]: u for u in [*UNIVERSE, INDEX]}


def meta(symbol: str) -> dict | None:
    return _META.get(symbol)


def today_ist() -> date:
    return datetime.now(IST).date()


def last_complete_day(today: date | None = None) -> date:
    """The last weekday before today: today's bar is not final until the market closes."""
    d = (today or today_ist()) - timedelta(days=1)
    while d.weekday() >= 5:
        d -= timedelta(days=1)
    return d


def r2(x: float, dp: int = 2) -> float:
    f = 10 ** dp
    return math.floor(x * f + 0.5) / f


def hash_str(s: str) -> int:
    h = 2166136261
    for ch in s:
        h ^= ord(ch)
        h = (h * 16777619) & M32
    return h


def mulberry32(seed: int):
    a = seed & M32

    def rnd() -> float:
        nonlocal a
        a = (a + 0x6D2B79F5) & M32
        t = ((a ^ (a >> 15)) * (1 | a)) & M32
        t = ((t + (((t ^ (t >> 7)) * (61 | t)) & M32)) & M32) ^ t
        return ((t ^ (t >> 14)) & M32) / 4294967296

    return rnd


def _gauss(rnd) -> float:
    u = v = 0.0
    while u == 0:
        u = rnd()
    while v == 0:
        v = rnd()
    return math.sqrt(-2 * math.log(u)) * math.cos(2 * math.pi * v)


_cache: dict[tuple[str, date], list[dict]] = {}


def market_link(symbol: str) -> float:
    """How strongly a SAMPLE stock's daily moves follow the SAMPLE Nifty 50 (correlation 0.45 to 0.75, fixed per symbol).
    Real large caps move with the index, so their beta lands near 0.6 to 1.3; independent random walks would show ~0."""
    return 0.0 if symbol == INDEX["symbol"] else 0.45 + (hash_str("beta:" + symbol) % 1000) / 1000 * 0.30


def _market_shocks(end: date) -> list[float]:
    """The SAMPLE Nifty 50's daily random shock, one per weekday, in order (the same draws sample_bars uses for it)."""
    key = ("_shocks", end)
    if not _cache.get(key):
        _cache.pop((INDEX["symbol"], end), None)  # regenerate the index so its shocks are recorded again
        sample_bars(INDEX["symbol"], end)
    return _cache[key]  # type: ignore[return-value]


def sample_bars(symbol: str, end: date | None = None) -> list[dict]:
    """Daily SAMPLE bars from 2024-01-01 to `end` (weekdays only, holidays not modelled). Each stock's daily shock mixes its
    own random draw with the SAMPLE Nifty 50's shock on the same day (see market_link), so stocks move with the index."""
    m = meta(symbol)
    if not m:
        raise KeyError(f"No sample data for {symbol}")
    end = end or last_complete_day()
    key = (symbol, end)
    if key in _cache:
        return _cache[key]
    is_index = symbol == INDEX["symbol"]
    shocks: list[float] = [] if is_index else _market_shocks(end)
    rho = market_link(symbol)
    rest = math.sqrt(1 - rho * rho)
    rnd = mulberry32(hash_str("ml:" + symbol))
    out, close, regime, left, n = [], float(m["base"]), 0.0, 0, 0
    d = SAMPLE_START
    while d <= end:
        if d.weekday() < 5:
            if left <= 0:
                regime = (rnd() - 0.45) * 0.9
                left = 40 + math.floor(rnd() * 80)
            left -= 1
            dv, mu = m["vol"] / math.sqrt(252), (m["drift"] + regime * m["vol"]) / 252
            z = _gauss(rnd)
            if is_index:
                shocks.append(z)
            else:
                z = rho * shocks[n] + rest * z
            n += 1
            r = mu + dv * z
            o = close * (1 + dv * 0.35 * _gauss(rnd))
            c = max(1.0, close * math.exp(r))
            h = max(o, c) * (1 + abs(_gauss(rnd)) * dv * 0.5)
            lo = min(o, c) * (1 - abs(_gauss(rnd)) * dv * 0.5)
            v = round((2e6 + rnd() * 3e6) * (1 + abs(r) * 40) * (0 if symbol == "NIFTY50" else 1))
            out.append({"d": d, "o": r2(o), "h": r2(h), "l": r2(lo), "c": r2(c), "v": v})
            close = c
        d += timedelta(days=1)
    if len(_cache) > 200:
        _cache.clear()
    _cache[key] = out
    if is_index:
        _cache[("_shocks", end)] = shocks  # type: ignore[assignment]
    return out


def quarter_labels(end: date, n: int) -> list[dict]:
    """The last n reported quarters in Indian financial-year terms (Q1 = Apr-Jun)."""
    d = end - timedelta(days=45)
    y, q = d.year, (d.month - 1) // 3
    q -= 1
    if q < 0:
        q, y = 3, y - 1
    out = []
    for _ in range(n):
        fy_q = ((q + 3) % 4) + 1
        fy = y + 1 if q >= 1 else y
        end_month = q * 3 + 3
        last = (date(y + (end_month // 12), end_month % 12 + 1, 1) - timedelta(days=1))
        out.insert(0, {"label": f"Q{fy_q} FY{str(fy)[2:]}", "period_end": last})
        q -= 1
        if q < 0:
            q, y = 3, y - 1
    return out


def sample_fundamentals(symbol: str, end: date | None = None) -> dict | None:
    m = meta(symbol)
    if not m or m["sector"] == "Index":
        return None
    end = end or last_complete_day()
    rnd = mulberry32(hash_str("fund:" + symbol))
    qs = quarter_labels(end, 8)
    rev = 2000 + rnd() * 60000
    growth = 0.02 + rnd() * 0.04 - (0.03 if symbol == "HINDUNILVR" else 0)
    margin = 0.30 + rnd() * 0.1 if m["sector"] == "Banks" else 0.12 + rnd() * 0.18
    shares = rev * 4 * margin / (40 + rnd() * 60)
    de = 0.0 if m["sector"] == "Banks" else r2(rnd() * 1.4)
    rows = []
    for q in qs:
        rev = rev * (1 + growth + (rnd() - 0.5) * 0.05)
        opm = margin + (rnd() - 0.5) * 0.04
        profit = rev * opm * 0.72
        rows.append({"period": q["label"], "period_end": q["period_end"].isoformat(), "revenue": r2(rev, 0),
                     "net_profit": r2(profit, 0), "op_margin_pct": r2(opm * 100, 1), "eps": r2(profit / shares)})
    return {"symbol": symbol, "source": "SAMPLE", "unit": "₹ crore (EPS in ₹)", "quarters": rows,
            "debt_to_equity": de, "roe_pct": r2(10 + rnd() * 18, 1)}


def fundamental_facts(f: dict | None, price: float | None) -> dict | None:
    if not f or not f["quarters"]:
        return None
    q = f["quarters"]
    last, year_ago = q[-1], (q[-5] if len(q) >= 5 else None)
    ttm = sum(r["eps"] for r in q[-4:]) if len(q) >= 4 else None
    return {"period": last["period"], "period_end": last["period_end"], "source": f["source"], "unit": f["unit"],
            "revenue": last["revenue"], "net_profit": last["net_profit"], "op_margin_pct": last["op_margin_pct"],
            "revenue_growth_yoy": last["revenue"] / year_ago["revenue"] - 1 if year_ago else None,
            "profit_growth_yoy": last["net_profit"] / year_ago["net_profit"] - 1 if year_ago else None,
            "ttm_eps": ttm, "pe": price / ttm if ttm and ttm > 0 and price else None,
            "debt_to_equity": f["debt_to_equity"], "roe_pct": f["roe_pct"]}
