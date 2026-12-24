"""Portfolio maths, signals, thesis checks, the screener and alerts. Pure functions, no database."""
import math
from datetime import date

from . import indicators as ind
from . import rules as R


def money(v: float | None) -> str:
    if v is None:
        return "-"
    return ("-" if v < 0 else "") + "₹" + f"{abs(v):,.2f}"


# ---------- portfolio (average cost) ----------

def _sorted(txns: list[dict]) -> list[dict]:
    return [t for _, t in sorted(enumerate(txns), key=lambda x: (x[1]["d"], x[0]))]


def positions_from(txns: list[dict]) -> dict:
    """Apply transactions in date order. Selling more than you hold is refused."""
    pos: dict[str, dict] = {}
    realized = cash_flow = fees = 0.0
    for t in _sorted(txns):
        p = pos.setdefault(t["symbol"], {"symbol": t["symbol"], "qty": 0, "cost": 0.0, "realized": 0.0})
        f = float(t.get("fees") or 0)
        fees += f
        qty, px = int(t["qty"]), float(t["price"])
        if t["side"] == "buy":
            p["qty"] += qty
            p["cost"] += qty * px + f
            cash_flow -= qty * px + f
        else:
            if qty > p["qty"]:
                raise ValueError(f"Cannot sell {qty} {t['symbol']} on {t['d']}: only {p['qty']} held")
            avg = p["cost"] / p["qty"]
            gain = qty * px - f - avg * qty
            p["realized"] += gain
            realized += gain
            p["cost"] -= avg * qty
            p["qty"] -= qty
            cash_flow += qty * px - f
            if p["qty"] == 0:
                p["cost"] = 0.0
    return {"positions": list(pos.values()), "realized": realized, "cash_flow": cash_flow, "fees": fees}


def portfolio_summary(txns: list[dict], start_cash: float, price_of, sector_of, stock_pct: float = 25, sector_pct: float = 40) -> dict:
    r = positions_from(txns)
    cash = start_cash + r["cash_flow"]
    holdings = []
    for p in r["positions"]:
        if p["qty"] <= 0:
            continue
        px = price_of(p["symbol"])
        value = None if px is None else px * p["qty"]
        holdings.append({"symbol": p["symbol"], "qty": p["qty"], "avg_cost": p["cost"] / p["qty"], "cost": p["cost"], "price": px, "value": value,
                         "unrealized": None if value is None else value - p["cost"], "unrealized_pct": None if value is None else value / p["cost"] - 1,
                         "realized": p["realized"], "sector": sector_of(p["symbol"]) or "Unknown"})
    invested = sum(h["value"] or 0 for h in holdings)
    total = invested + cash
    for h in holdings:
        h["weight"] = h["value"] / total if total > 0 and h["value"] is not None else None
    sectors: dict[str, float] = {}
    for h in holdings:
        sectors[h["sector"]] = sectors.get(h["sector"], 0) + (h["value"] or 0)
    sector_rows = sorted(({"sector": s, "value": v, "weight": v / total if total else 0} for s, v in sectors.items()), key=lambda x: -x["value"])
    warnings = []
    for h in holdings:
        if h["weight"] is not None and h["weight"] > stock_pct / 100:
            warnings.append({"code": "STOCK_CONCENTRATION", "text": f"{h['symbol']} is {h['weight'] * 100:.0f}% of the account (your limit {stock_pct:g}%)"})
        if h["price"] is None:
            warnings.append({"code": "NO_PRICE", "text": f"No price for {h['symbol']}: import its daily prices (CSV) to value it"})
    for s in sector_rows:
        if s["weight"] > sector_pct / 100:
            warnings.append({"code": "SECTOR_CONCENTRATION", "text": f"{s['sector']} is {s['weight'] * 100:.0f}% of the account (your limit {sector_pct:g}%)"})
    if cash < -0.005:
        warnings.append({"code": "NEGATIVE_CASH", "text": f"Cash is below zero ({money(cash)}): raise the starting cash in Settings so it covers your buys"})
    holdings.sort(key=lambda h: -(h["value"] or 0))
    return {"holdings": holdings, "cash": cash, "invested": invested, "total": total, "realized": r["realized"],
            "unrealized": sum(h["unrealized"] or 0 for h in holdings), "fees": r["fees"], "sectors": sector_rows,
            "warnings": warnings, "start_cash": start_cash}


def account_series(txns: list[dict], start_cash: float, bars_of, days: list[date]) -> list[dict]:
    """Account value each trading day: cash plus holdings at that day's close."""
    s, k, qty, cash, last_px, idx = _sorted(txns), 0, {}, start_cash, {}, {}
    out = []
    for d in days:
        while k < len(s) and s[k]["d"] <= d:
            t = s[k]
            k += 1
            sg = 1 if t["side"] == "buy" else -1
            qty[t["symbol"]] = qty.get(t["symbol"], 0) + sg * int(t["qty"])
            cash -= sg * int(t["qty"]) * float(t["price"]) + float(t.get("fees") or 0)
        v = cash
        for sym, q in qty.items():
            if not q:
                continue
            bars, i = bars_of(sym) or [], idx.get(sym, 0)
            while i < len(bars) and bars[i]["d"] <= d:
                last_px[sym] = bars[i]["c"]
                i += 1
            idx[sym] = i
            v += q * last_px.get(sym, 0)
        out.append({"d": d, "v": v})
    return out


# ---------- signals: inspectable objects, never a bare BUY/SELL ----------

SIGNAL_RULES = [
    {"id": "breakout-20", "version": 2, "name": "New 20-day high", "kind": "setup", "when": ["close > highest(20)"], "level": "highest(20)",
     "contrary": [("rsi(14) > 75", "RSI above 75: the move is already stretched"), ("close < sma(200)", "Still below the 200-day average: the long trend is down"),
                  ("volume < avgvolume(20)", "Volume below its 20-day average: weak participation")],
     "invalidation": "A close back below the old 20-day high ({level}) would undo the breakout."},
    {"id": "trend-cross", "version": 1, "name": "Price crossed above its 50-day average", "kind": "setup", "when": ["close crosses above sma(50)"], "level": "sma(50)",
     "contrary": [("sma(50) < sma(200)", "50-day average is below the 200-day: the bigger trend is still down"), ("rsi(14) > 70", "RSI above 70: overbought in the short term")],
     "invalidation": "A close back below the 50-day average ({level})."},
    {"id": "rsi-oversold", "version": 1, "name": "RSI below 30 (sold off)", "kind": "setup", "when": ["rsi(14) < 30"], "level": "lowest(10)",
     "contrary": [("close < sma(200)", "Below the 200-day average: falling stocks can keep falling"), ("change(5) < -8", "Down more than 8% in 5 days: something may have changed")],
     "invalidation": "A close below the recent 10-day low ({level})."},
    {"id": "trend-break", "version": 1, "name": "Price fell below its 50-day average", "kind": "warning", "when": ["close crosses below sma(50)"], "level": "sma(50)",
     "contrary": [("close > sma(200)", "Still above the 200-day average: the long trend is intact")],
     "invalidation": "A close back above the 50-day average ({level}) cancels the warning."},
]


def _fmt(o: R.Operand, v: float) -> str:
    if o.kind == "num":
        return f"{o.value:g}"
    if o.name == "rsi":
        return f"{v:.1f}"
    if o.name == "change":
        return f"{v:.1f}%"
    if o.name in ("volume", "avgvolume"):
        return f"{v:,.0f}"
    return money(v)


def signals_for(symbol: str, bars: list[dict], data_label: str) -> list[dict]:
    """Evaluate every rule on the latest complete bar. Each signal records exactly what it saw."""
    if not bars or len(bars) < 210:
        return []
    i, b, s, out = len(bars) - 1, bars[-1], R.Series(bars), []
    a = ind.atr(bars, 14)[i]

    def shown(c: R.Compiled) -> str:
        lv, rv = c.values(i)
        return f"{c.cond.text}: {_fmt(c.cond.left, lv)} vs {_fmt(c.cond.right, rv)}"

    for rule in SIGNAL_RULES:
        conds = R.compile_all(bars, rule["when"], s)
        if not all(c.test(i) for c in conds):
            continue
        contrary = []
        for t, why in rule["contrary"]:
            c = R.compile_all(bars, [t], s)[0]
            if c.test(i):
                contrary.append({"rule": t, "text": why, "detail": shown(c)})
        level = s.of(R.parse_operand(rule["level"]))[i]
        stop = None
        if rule["kind"] == "setup":
            stop = b["c"] - 2 * a
            if rule["id"] == "rsi-oversold":
                stop = min(stop, level)
        out.append({
            "id": f"{symbol}:{rule['id']}:{b['d'].isoformat()}", "symbol": symbol, "rule_id": rule["id"], "rule_version": rule["version"],
            "name": rule["name"], "kind": rule["kind"], "data_time": b["d"].isoformat(), "close": b["c"],
            "conditions": [{"text": shown(c), "met": True} for c in conds], "contrary": contrary,
            "invalidation": rule["invalidation"].format(level=money(level)),
            "risk": {"stop": round(stop, 2), "stop_pct": (b["c"] - stop) / b["c"], "atr": a,
                     "note": "Example stop two average daily ranges (ATR 14) below the close. Size the position in Plan a trade."}
            if stop else {"note": "A warning, not a setup: review your reason for holding."},
            "limitations": ["Daily bars only; nothing about today's live price.", "No news, results or announcements are checked by this rule.", data_label],
            "evidence": {"supporting": len(conds), "contrary": len(contrary)},
        })
    return out


# ---------- thesis tracker ----------

THESIS_METRICS = {
    "revenue_growth_yoy": {"label": "Revenue growth vs a year ago", "unit": "%", "scale": 100},
    "profit_growth_yoy": {"label": "Profit growth vs a year ago", "unit": "%", "scale": 100},
    "op_margin_pct": {"label": "Operating margin", "unit": "%", "scale": 1},
    "roe_pct": {"label": "Return on equity", "unit": "%", "scale": 1},
    "debt_to_equity": {"label": "Debt to equity", "unit": "x", "scale": 1},
    "pe": {"label": "P/E", "unit": "x", "scale": 1},
    "above_sma200": {"label": "Price vs 200-day average (% above)", "unit": "%", "scale": 100},
}


def check_thesis(assumptions: list[dict], review_date: date | None, facts: dict | None, above_sma200: float | None, today: date) -> dict:
    results = []
    for a in assumptions or []:
        if not a.get("metric"):
            results.append({"text": a.get("text", ""), "status": "manual", "detail": "Not measurable here: review it yourself"})
            continue
        m = THESIS_METRICS.get(a["metric"])
        if not m:
            results.append({"text": a.get("text", ""), "status": "no data", "detail": "Unknown measure"})
            continue
        raw = above_sma200 if a["metric"] == "above_sma200" else (facts or {}).get(a["metric"])
        if not ind.finite(raw):
            results.append({"text": a.get("text", ""), "status": "no data", "detail": f"No data for {m['label']}"})
            continue
        v = raw * m["scale"]
        ok = v >= a["value"] if a.get("op", ">=") == ">=" else v <= a["value"]
        where = f"{facts['period']}, {facts['source']}" if facts and a["metric"] != "above_sma200" else "latest close"
        results.append({"text": a.get("text", ""), "status": "holds" if ok else "challenged", "value": v,
                        "detail": f"{m['label']} is {v:.1f}{m['unit']} ({where}); your line: {'at least' if a.get('op', '>=') == '>=' else 'at most'} {a['value']:g}{m['unit']}"})
    overdue = bool(review_date and review_date < today)
    challenged = sum(1 for r in results if r["status"] == "challenged")
    return {"results": results, "challenged": challenged, "overdue": overdue,
            "status": "Challenged by new data" if challenged else "Review overdue" if overdue else "On track"}


# ---------- screener ----------

SCREEN_FIELDS = {
    "price": {"label": "Price", "unit": "₹", "scale": 1},
    "chg1d": {"label": "Change, 1 day", "unit": "%", "scale": 100},
    "chg1m": {"label": "Change, 1 month (21 days)", "unit": "%", "scale": 100},
    "above_sma200": {"label": "Above 200-day average", "unit": "%", "scale": 100},
    "rsi14": {"label": "RSI (14)", "unit": "", "scale": 1},
    "pe": {"label": "P/E", "unit": "x", "scale": 1},
    "revenue_growth_yoy": {"label": "Revenue growth vs a year ago", "unit": "%", "scale": 100},
    "op_margin_pct": {"label": "Operating margin", "unit": "%", "scale": 1},
    "roe_pct": {"label": "ROE", "unit": "%", "scale": 1},
    "debt_to_equity": {"label": "Debt to equity", "unit": "x", "scale": 1},
}
PRESET_SCREENS = [
    {"id": "quality", "name": "Quality at a fair price", "filters": [{"field": "roe_pct", "op": ">=", "value": 15}, {"field": "debt_to_equity", "op": "<=", "value": 1}, {"field": "pe", "op": "<=", "value": 40}], "sort_by": "roe_pct"},
    {"id": "uptrend", "name": "In an uptrend", "filters": [{"field": "above_sma200", "op": ">", "value": 0}, {"field": "chg1m", "op": ">", "value": 0}], "sort_by": "chg1m"},
    {"id": "oversold", "name": "Sold off recently", "filters": [{"field": "rsi14", "op": "<", "value": 40}], "sort_by": "rsi14"},
]
_OPS = {">=": lambda a, b: a >= b, "<=": lambda a, b: a <= b, ">": lambda a, b: a > b, "<": lambda a, b: a < b}


def screen(rows: list[dict], filters: list[dict], sort_by: str | None = None) -> list[dict]:
    """Each row says which filters it passed, with the value it was judged on."""
    for f in filters:
        if f["field"] not in SCREEN_FIELDS or f["op"] not in _OPS:
            raise ValueError(f"Unknown filter {f['field']} {f['op']}")
    out = []
    for r in rows:
        checks = []
        for f in filters:
            d, raw = SCREEN_FIELDS[f["field"]], r.get(f["field"])
            if not ind.finite(raw):
                checks.append({"field": f["field"], "ok": False, "text": f"{d['label']}: no data"})
                continue
            v = raw * d["scale"]
            ok = _OPS[f["op"]](v, f["value"])
            unit = "" if d["unit"] == "₹" else d["unit"]
            checks.append({"field": f["field"], "ok": ok, "value": v, "text": f"{d['label']} {v:,.1f}{unit} {'passes' if ok else 'fails'} {f['op']} {f['value']:g}{unit}"})
        out.append({**r, "checks": checks, "passed": all(c["ok"] for c in checks)})
    key = sort_by or "chg1m"
    out.sort(key=lambda x: (not x["passed"], -(x.get(key) if ind.finite(x.get(key)) else -math.inf)))
    return out


def screen_row(symbol: str, name: str, sector: str, bars: list[dict], facts: dict | None) -> dict:
    closes = [b["c"] for b in bars]
    i = len(closes) - 1
    s200 = ind.sma(closes, 200)[i] if len(closes) >= 200 else None
    return {"symbol": symbol, "name": name, "sector": sector, "price": closes[i] if closes else None,
            "chg1d": closes[i] / closes[i - 1] - 1 if i >= 1 else None, "chg1m": closes[i] / closes[i - 21] - 1 if i >= 21 else None,
            "above_sma200": closes[i] / s200 - 1 if s200 else None, "rsi14": ind.rsi(closes, 14)[i] if i >= 14 else None,
            "pe": (facts or {}).get("pe"), "revenue_growth_yoy": (facts or {}).get("revenue_growth_yoy"),
            "op_margin_pct": (facts or {}).get("op_margin_pct"), "roe_pct": (facts or {}).get("roe_pct"),
            "debt_to_equity": (facts or {}).get("debt_to_equity"), "as_of": bars[-1]["d"].isoformat() if bars else None}


# ---------- alerts ----------

ALERT_KINDS = {"above": ("Price closes above", "₹"), "below": ("Price closes below", "₹"), "move": ("Moves more than (1 day, either way)", "%"),
               "rsi_below": ("RSI (14) falls below", ""), "rsi_above": ("RSI (14) rises above", "")}


def check_alert(kind: str, value: float, bars: list[dict]) -> tuple[bool, str]:
    """Is the alert met on the latest bar, and what did it see?"""
    if len(bars) < 2:
        return False, "not enough prices"
    b = bars[-1]
    if kind == "above":
        return b["c"] > value, f"closed at {money(b['c'])}"
    if kind == "below":
        return b["c"] < value, f"closed at {money(b['c'])}"
    if kind == "move":
        ch = b["c"] / bars[-2]["c"] - 1
        return abs(ch) * 100 >= value, f"moved {ch * 100:+.2f}%"
    r = ind.rsi([x["c"] for x in bars], 14)[-1]
    if not ind.finite(r):
        return False, "not enough prices for RSI"
    return (r < value if kind == "rsi_below" else r > value), f"RSI {r:.1f}"
