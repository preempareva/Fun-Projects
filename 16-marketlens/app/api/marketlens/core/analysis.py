"""Portfolio maths, signals, thesis checks, the screener and alerts. Pure functions, no database."""
import math
from datetime import date

from . import indicators as ind
from . import rules as R


def sign_of(v: float | None, dp: int = 2) -> int:
    """Sign after rounding to dp decimals: -0.004 at 2 dp is 0, so nothing prints as "-0.00"."""
    if v is None or not ind.finite(v) or abs(v) < 0.5 * 10 ** -dp:
        return 0
    return 1 if v > 0 else -1


def _group_in(s: str) -> str:
    """Indian digit grouping for the whole-number part: 1234567 -> 12,34,567."""
    if len(s) <= 3:
        return s
    head, tail = s[:-3], s[-3:]
    parts = []
    while len(head) > 2:
        parts.insert(0, head[-2:])
        head = head[:-2]
    if head:
        parts.insert(0, head)
    return ",".join(parts) + "," + tail


def fmt_num(v: float | None, dp: int = 2) -> str:
    if v is None or not ind.finite(v):
        return "-"
    x = 0.0 if sign_of(v, dp) == 0 else float(v)
    s = f"{abs(x):.{dp}f}"
    whole, _, frac = s.partition(".")
    return ("-" if x < 0 else "") + _group_in(whole) + ("." + frac if frac else "")


def fmt_pct(v: float | None, dp: int = 1, sign: bool = True) -> str:
    if v is None or not ind.finite(v):
        return "-"
    return ("+" if sign and sign_of(v * 100, dp) > 0 else "") + fmt_num(v * 100, dp) + "%"


def money(v: float | None, dp: int = 2, plus: bool = False) -> str:
    """Rupees with Indian grouping. Never prints "-₹0"; plus=True adds "+" to gains."""
    if v is None or not ind.finite(v):
        return "-"
    sg = sign_of(v, dp)
    return ("-₹" if sg < 0 else "+₹" if sg > 0 and plus else "₹") + fmt_num(abs(v), dp)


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
    cash_tracked = (start_cash or 0) > 0  # 0 = no opening cash set: account value is the holdings only
    cash = start_cash + r["cash_flow"] if cash_tracked else 0.0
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
            "warnings": warnings, "start_cash": start_cash, "cash_tracked": cash_tracked}


def account_series(txns: list[dict], start_cash: float, bars_of, days: list[date]) -> list[dict]:
    """Account value each trading day: cash plus holdings at that day's close (holdings only when no opening cash is set)."""
    tracked = (start_cash or 0) > 0
    s, k, qty, cash, last_px, idx = _sorted(txns), 0, {}, (start_cash if tracked else 0.0), {}, {}
    out = []
    for d in days:
        while k < len(s) and s[k]["d"] <= d:
            t = s[k]
            k += 1
            sg = 1 if t["side"] == "buy" else -1
            qty[t["symbol"]] = qty.get(t["symbol"], 0) + sg * int(t["qty"])
            if tracked:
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


OP_WORDS = {">=": "at least", "<=": "at most", ">": "above", "<": "below"}


def screen_summary(rows: list[dict], filters: list[dict]) -> dict | None:
    """Which rule removed the most stocks: how many fail each rule, and how many fail only that one."""
    if not filters or not rows:
        return None
    per = []
    for i, f in enumerate(filters):
        d = SCREEN_FIELDS.get(f["field"], {"label": f["field"], "unit": ""})
        unit = "" if d["unit"] in ("₹", "") else d["unit"]
        failed = sum(1 for r in rows if not r["checks"][i]["ok"])
        only = sum(1 for r in rows if not r["checks"][i]["ok"] and sum(1 for c in r["checks"] if not c["ok"]) == 1)
        per.append({"index": i, "field": f["field"], "label": f"{d['label']} {OP_WORDS.get(f['op'], f['op'])} {f['value']:g}{unit}", "failed": failed, "only_this": only})
    top = sorted(per, key=lambda p: (-p["failed"], -p["only_this"]))[0]
    if top["failed"] == 0:
        text = "Every stock passes every rule."
    else:
        text = (f"\"{top['label']}\" removed the most: {top['failed']} of {len(rows)} stocks fail it"
                + (f" ({top['only_this']} fail only that rule, so loosening it would add them)" if top["only_this"] else "") + ".")
    return {"top": top, "per": per, "passed": sum(1 for r in rows if r["passed"]), "total": len(rows), "text": text}


# ---------- plain-English reads (descriptive only, never advice) ----------

def _fin(v) -> bool:
    return v is not None and ind.finite(v)


def median(vals: list) -> float | None:
    a = sorted(v for v in vals if _fin(v))
    if not a:
        return None
    m = len(a) // 2
    return a[m] if len(a) % 2 else (a[m - 1] + a[m]) / 2


def trend_word(close, sma50, sma200) -> dict:
    """Uptrend: close above both the 50- and 200-day averages; Downtrend: below both; Sideways: in between."""
    if not _fin(close) or (not _fin(sma50) and not _fin(sma200)):
        return {"word": "Not enough data", "key": "none", "text": "Needs at least 50 days of prices."}
    parts = [(close > v, name, v) for name, v in (("50-day", sma50), ("200-day", sma200)) if _fin(v)]
    key = "up" if all(p[0] for p in parts) else "down" if not any(p[0] for p in parts) else "side"
    word = {"up": "Uptrend", "down": "Downtrend", "side": "Sideways"}[key]
    text = f"Close {money(close)} is " + " and ".join(f"{'above' if a else 'below'} its {n} average ({money(v)})" for a, n, v in parts) + "."
    return {"word": word, "key": key, "text": text}


def recent_cross(closes: list[float], lookback: int = 30) -> dict | None:
    """The most recent cross of the 50-day over the 200-day average in the last `lookback` bars."""
    a, b, n = ind.sma(closes, 50), ind.sma(closes, 200), len(closes)
    for i in range(n - 1, max(1, n - lookback) - 1, -1):
        if not all(_fin(x) for x in (a[i], b[i], a[i - 1], b[i - 1])):
            break
        now, before = a[i] - b[i], a[i - 1] - b[i - 1]
        if now > 0 and before <= 0:
            return {"kind": "golden", "index": i, "bars_ago": n - 1 - i}
        if now < 0 and before >= 0:
            return {"kind": "death", "index": i, "bars_ago": n - 1 - i}
    return None


def rsi_band(v) -> dict:
    if not _fin(v):
        return {"band": "none", "word": "no reading", "text": "Needs at least 15 days of prices."}
    if v < 30:
        return {"band": "oversold", "word": "oversold", "text": "Below 30: recent down days have far outweighed up days. Traders call this oversold."}
    if v > 70:
        return {"band": "overbought", "word": "overbought", "text": "Above 70: recent up days have far outweighed down days. Traders call this overbought."}
    return {"band": "neutral", "word": "neutral", "text": "Between 30 and 70: up days and down days have been roughly balanced lately."}


def plain_read(f: dict, peers: list[dict]) -> list[dict]:
    """Trend, momentum, valuation against sector peers in this dataset, quality: what each says, why it matters, the numbers used.
    f: {symbol, sector, price, sma50, sma200, rsi14, pe, roe_pct, debt_to_equity, cross}; peers: [{symbol, sector, pe}]."""
    lines = []
    tr = trend_word(f.get("price"), f.get("sma50"), f.get("sma200"))
    cross_txt = ""
    c = f.get("cross")
    if c:
        when = "on the last close" if c["bars_ago"] == 0 else f"{c['bars_ago']} trading day{'' if c['bars_ago'] == 1 else 's'} ago"
        cross_txt = f" The 50-day average crossed {'above' if c['kind'] == 'golden' else 'below'} the 200-day {when} (a \"{c['kind']} cross\")."
    lines.append({"key": "trend", "title": "Trend", "tone": {"up": "up", "down": "down"}.get(tr["key"], ""), "headline": tr["word"], "text": tr["text"] + cross_txt,
                  "why": "Moving averages smooth out daily noise. Price above its long averages means it has been rising on balance; below, falling. It describes the past, not the future."})
    rb = rsi_band(f.get("rsi14"))
    lines.append({"key": "momentum", "title": "Momentum", "tone": "", "headline": f"RSI {fmt_num(f['rsi14'], 0)}: {rb['word']}" if _fin(f.get("rsi14")) else "No RSI yet",
                  "text": rb["text"], "why": "RSI shows how one-sided recent trading was. Extreme readings can last for weeks, so on their own they do not time anything."})
    pe = f.get("pe")
    if _fin(pe):
        same = [p for p in peers if p.get("sector") == f.get("sector") and _fin(p.get("pe"))]
        use_sector = len(same) >= 2
        group = same if use_sector else [p for p in peers if _fin(p.get("pe"))]
        med = median([p["pe"] for p in group])
        name = f"the {f.get('sector')} stocks here" if use_sector else f"all {len(group)} stocks here"
        rel = None if not med else pe / med - 1
        where = "" if rel is None else "close to" if abs(rel) < 0.1 else "above" if rel > 0 else "below"
        lines.append({"key": "valuation", "title": "Valuation", "tone": "", "headline": f"P/E {fmt_num(pe, 1)}x, {where} the median {fmt_num(med, 1) + 'x' if med is not None else '-'}",
                      "text": f"Compared with {name} ({len(group)} stock{'' if len(group) == 1 else 's'}, median P/E {fmt_num(med, 1)}x)."
                              + ("" if use_sector else f" {f.get('sector')} has only {len(same)} stock in this dataset, so the whole list is used."),
                      "why": "P/E is the price paid for each rupee of yearly profit. A higher one usually means buyers expect faster growth or steadier profits; a lower one, the opposite. It is a comparison, not a verdict.",
                      "median": med, "group": len(group)})
    else:
        lines.append({"key": "valuation", "title": "Valuation", "tone": "", "headline": "No P/E", "text": "No company results for this stock, so there is nothing to compare.", "why": "P/E needs earnings figures."})
    roe, de = f.get("roe_pct"), f.get("debt_to_equity")
    if _fin(roe) or _fin(de):
        roe_w = "no ROE figure" if not _fin(roe) else "high" if roe >= 15 else "moderate" if roe >= 10 else "low"
        de_w = "no debt figure" if not _fin(de) else "low debt" if de < 0.5 else "moderate debt" if de <= 1 else "more debt than equity"
        lines.append({"key": "quality", "title": "Quality", "tone": "", "headline": f"ROE {fmt_num(roe, 1)}% ({roe_w}), debt {fmt_num(de, 2)}x equity ({de_w})",
                      "text": "Return on equity of 15% or more is usually called high, under 10% low. Debt to equity under 0.5 is low; above 1 means the company owes more than its shareholders own.",
                      "why": "A company that earns well on its own money and borrows little has more room to get through a bad year."})
    return lines


def watch_summary(rows: list[dict], far_below: float = -0.10) -> dict:
    """One line: how many rose, the biggest move, how many sit far below their 200-day average. rows: [{symbol, change_pct, above_sma200}]."""
    r = [x for x in rows if _fin(x.get("change_pct"))]
    if not r:
        return {"up": 0, "total": 0, "far": [], "text": "No prices yet for your watchlist."}
    up = sum(1 for x in r if sign_of(x["change_pct"] * 100, 1) > 0)
    big = max(r, key=lambda x: abs(x["change_pct"]))
    far = [x["symbol"] for x in rows if _fin(x.get("above_sma200")) and x["above_sma200"] < far_below]
    lim = fmt_num(-far_below * 100, 0)
    far_txt = (f"None is more than {lim}% below its 200-day average." if not far else
               f"{len(far)} stock{' is' if len(far) == 1 else 's are'} more than {lim}% below {'its' if len(far) == 1 else 'their'} 200-day average.")
    return {"up": up, "total": len(r), "biggest": big["symbol"], "far": far,
            "text": f"{up} of {len(r)} up today. Biggest move: {big['symbol']} {fmt_pct(big['change_pct'], 1)}. {far_txt}"}


def movers(items: list[dict], n: int = 3) -> dict:
    """Top contributors and drags by rupee gain or loss. items: [{symbol, gain}]."""
    ok = [x for x in items if _fin(x.get("gain"))]
    return {"up": sorted((x for x in ok if x["gain"] > 0), key=lambda x: -x["gain"])[:n],
            "down": sorted((x for x in ok if x["gain"] < 0), key=lambda x: x["gain"])[:n], "total": sum(x["gain"] for x in ok)}


def vs_index(mine, bench, from_day: str, index_name: str = "the index") -> dict | None:
    """Account against the index over the same dates, in words. mine and bench are total returns (0.1 = 10%)."""
    if not _fin(mine) or not _fin(bench):
        return None
    pp = (mine - bench) * 100
    sg = sign_of(pp, 1)

    def verb(v: float) -> str:
        return ("up " if sign_of(v * 100, 1) >= 0 else "down ") + fmt_pct(abs(v), 1, False)
    tail = "That is level with the index." if sg == 0 else f"That puts you {fmt_num(abs(pp), 1)} percentage points {'ahead of' if sg > 0 else 'behind'} the index."
    return {"pp": pp, "text": f"Since {from_day} your account is {verb(mine)}; the same money in {index_name} would be {verb(bench)}. {tail}"}


# ---------- research snapshot: performance vs the index, 52-week range, peers, checklist ----------

PERF_PERIODS = [("1M", "1 month", 21), ("3M", "3 months", 63), ("1Y", "1 year", 252)]


def relative_performance(bars: list[dict], idx_bars: list[dict], symbol: str, index_name: str = "the index") -> dict:
    """Stock against the index over the same dates. The start is the stock's close n bars ago; the index uses its own
    close on that date (or the last one before it). Dates may be date objects or ISO strings, as long as both match."""
    idx = [b for b in (idx_bars or []) if _fin(b.get("c"))]

    def idx_at(d):
        v = None
        for b in idx:
            if b["d"] <= d:
                v = b["c"]
            else:
                break
        return v
    last = bars[-1] if bars else None
    idx_last = idx[-1]["c"] if idx else None
    rows = []
    for key, label, n in PERF_PERIODS:
        if not last or len(bars) <= n:
            rows.append({"key": key, "label": label, "stock": None, "index": None, "gap": None})
            continue
        start = bars[-1 - n]
        st = last["c"] / start["c"] - 1
        i0 = idx_at(start["d"])
        ix = idx_last / i0 - 1 if i0 and idx_last else None
        rows.append({"key": key, "label": label, "from": str(start["d"]), "stock": st, "index": ix, "gap": None if ix is None else st - ix})
    best = next((r for r in reversed(rows) if _fin(r["stock"]) and _fin(r["index"])), None)
    text = f"Not enough price history to compare with {index_name}."
    if best:
        def verb(v: float) -> str:
            return ("up " if sign_of(v * 100, 1) >= 0 else "down ") + fmt_pct(abs(v), 1, False)
        g = best["gap"] * 100
        sg = sign_of(g, 1)
        text = (f"Over {best['label']} {symbol} is {verb(best['stock'])}; {index_name} is {verb(best['index'])} over the same days. "
                + ("That is level with the index." if sg == 0 else f"{symbol} {'beat' if sg > 0 else 'trailed'} it by {fmt_num(abs(g), 1)} percentage points."))
    return {"rows": rows, "text": text, "basis": best["key"] if best else None}


def range_position(bars: list[dict]) -> dict | None:
    """Where the last close sits between the 52-week low (0) and high (1), from the last 252 daily bars."""
    b = (bars or [])[-252:]
    if not b:
        return None
    hi = max(x["h"] if _fin(x.get("h")) else x["c"] for x in b)
    lo = min(x["l"] if _fin(x.get("l")) else x["c"] for x in b)
    price = b[-1]["c"]
    pos = 0.5 if hi == lo else max(0.0, min(1.0, (price - lo) / (hi - lo)))
    from_high, from_low = price / hi - 1, price / lo - 1
    where = "near the top of" if pos >= 0.8 else "near the bottom of" if pos <= 0.2 else "in the middle of"
    span = "52-week" if len(b) >= 250 else f"{len(b)}-day"
    return {"low": lo, "high": hi, "price": price, "pos": pos, "from_high": from_high, "from_low": from_low, "days": len(b),
            "text": f"The last close is {where} its {span} range: {fmt_pct(abs(from_high), 1, False)} below the high and {fmt_pct(from_low, 1, False)} above the low."}


def _weekly_moves(closes: list[float]) -> list[float]:
    """Size of each 5-trading-day move, stepping back from the last close (non-overlapping weeks)."""
    out, i = [], len(closes) - 1
    while i - 5 >= 0:
        if closes[i - 5] > 0:
            out.append(abs(closes[i] / closes[i - 5] - 1))
        i -= 5
    return out


def avg_weekly_move(bars: list[dict], n: int = 252) -> float | None:
    """Average size of a week's move (up or down) over the last n daily bars."""
    w = _weekly_moves([b["c"] for b in (bars or [])[-(n + 1):] if _fin(b.get("c"))])
    return sum(w) / len(w) if len(w) >= 8 else None


def risk_profile(bars: list[dict], idx_bars: list[dict] | None, symbol: str, index_name: str = "the index", others_weekly: list | None = None) -> dict | None:
    """How bumpy the price has been over the last year (or the history there is): the average weekly move next to the index
    and the median stock here, yearly volatility, beta against the index, the worst fall from a peak and the worst day.
    Price-only and descriptive: it says how the price moved, not how it will move. Needs 60+ daily bars."""
    b = [x for x in (bars or [])[-253:] if _fin(x.get("c")) and x["c"] > 0]
    if len(b) < 60:
        return None
    closes = [x["c"] for x in b]
    rets = [closes[i] / closes[i - 1] - 1 for i in range(1, len(closes))]
    mean = sum(rets) / len(rets)
    vol = math.sqrt(sum((r - mean) ** 2 for r in rets) / (len(rets) - 1)) * math.sqrt(252)
    weekly = avg_weekly_move(b, len(b))
    # beta: daily returns on the days both have a close, against the index's return over the same pair of days
    beta = idx_weekly = None
    if idx_bars:
        ic = {x["d"]: x["c"] for x in idx_bars if _fin(x.get("c")) and x["c"] > 0}
        pairs = [(b[i]["c"] / b[i - 1]["c"] - 1, ic[b[i]["d"]] / ic[b[i - 1]["d"]] - 1) for i in range(1, len(b)) if b[i]["d"] in ic and b[i - 1]["d"] in ic]
        if len(pairs) >= 40:
            ms, mi = sum(p[0] for p in pairs) / len(pairs), sum(p[1] for p in pairs) / len(pairs)
            var_i = sum((p[1] - mi) ** 2 for p in pairs)
            if var_i > 0:
                beta = sum((p[0] - ms) * (p[1] - mi) for p in pairs) / var_i
        start = b[0]["d"]
        idx_weekly = avg_weekly_move([x for x in idx_bars if x["d"] >= start], len(b))
    peak, peak_d, worst, worst_from, worst_to = closes[0], b[0]["d"], 0.0, None, None
    for x in b:
        if x["c"] > peak:
            peak, peak_d = x["c"], x["d"]
        dd = x["c"] / peak - 1
        if dd < worst:
            worst, worst_from, worst_to = dd, peak_d, x["d"]
    wi = min(range(len(rets)), key=lambda i: rets[i])
    others = [v for v in (others_weekly or []) if _fin(v)]
    med = median(others) if len(others) >= 3 else None
    span = "the last year" if len(b) >= 250 else f"the last {len(b)} trading days"
    text = f"Over {span} {symbol} moved about {fmt_pct(weekly, 1, False)} in a typical week"
    if _fin(idx_weekly):
        ratio = weekly / idx_weekly if idx_weekly else None
        word = ("calmer than" if ratio < 0.8 else "about as bumpy as" if ratio <= 1.25 else "bumpier than") if _fin(ratio) else ""
        text += f"; {index_name} moved about {fmt_pct(idx_weekly, 1, False)}" + (f", so {symbol} has been {word} the index" if word else "")
    text += "."
    if _fin(beta):
        text += f" Beta {fmt_num(beta, 2)}: on days {index_name} moved 1%, {symbol} moved about {fmt_num(abs(beta), 2)}% on average" + (" the other way." if beta < 0 else ".")
    level = None
    if _fin(med) and med > 0:
        r = weekly / med
        level = "low" if r < 0.8 else "high" if r > 1.25 else "medium"
    return {"weekly": weekly, "index_weekly": idx_weekly, "median_weekly": med, "volatility": vol, "beta": beta, "level": level,
            "max_drawdown": worst, "drawdown_from": str(worst_from) if worst_from else None, "drawdown_to": str(worst_to) if worst_to else None,
            "worst_day": rets[wi], "worst_day_date": str(b[wi + 1]["d"]), "days": len(b), "text": text}


PEER_FIELDS = [
    ("ret1y", "1-year return", "higher 1-year return", "lower 1-year return"),
    ("pe", "P/E", "higher P/E", "lower P/E"),
    ("roe_pct", "ROE", "higher ROE", "lower ROE"),
    ("op_margin_pct", "Op. margin", "wider operating margin", "narrower operating margin"),
    ("revenue_growth_yoy", "Revenue growth", "faster revenue growth", "slower revenue growth"),
    ("debt_to_equity", "Debt/equity", "more debt", "less debt"),
]


def peer_compare(symbol: str, rows: list[dict]) -> dict | None:
    """Side-by-side numbers for a stock and the others in its sector, with the sector median and the median of every stock
    here. Each field is compared with the sector median when the sector has 2+ stocks, else with the whole list."""
    me = next((r for r in rows if r["symbol"] == symbol), None)
    if not me:
        return None
    sector = [r for r in rows if r["sector"] == me["sector"]]

    def med(lst: list[dict]) -> dict:
        return {k: median([r.get(k) for r in lst]) for k, *_ in PEER_FIELDS}
    sector_median = med(sector) if len(sector) >= 2 else None
    all_median = med(rows)
    base = sector_median or all_median
    base_name = f"the {len(sector)} {me['sector']} stocks here" if sector_median else f"all {len(rows)} stocks here"
    fields, above, below = [], [], []
    for k, label, hi_w, lo_w in PEER_FIELDS:
        v, m = me.get(k), base.get(k)
        vs = None
        if _fin(v) and _fin(m):
            scale = max(abs(m), 0.1 if k == "debt_to_equity" else 0.02 if k in ("ret1y", "revenue_growth_yoy") else 1e-9)
            vs = "close" if abs(v - m) / scale < 0.1 else "above" if v > m else "below"
        if vs == "above":
            above.append(hi_w)
        elif vs == "below":
            below.append(lo_w)
        fields.append({"key": k, "label": label, "value": v, "median": m, "vs": vs})
    words = above + below
    joined = words[0] if len(words) == 1 else ", ".join(words[:-1]) + " and " + words[-1] if words else ""
    text = (f"{symbol} is close to the median of {base_name} on every number shown." if not words
            else f"Against the median of {base_name}, {symbol} has {joined}." + ("" if sector_median else f" {me['sector']} has no other stock in this list, so the whole list is used."))
    peers = sorted(sector, key=lambda r: (r["symbol"] != symbol, r["symbol"]))
    others = [] if sector_median else sorted((r for r in rows if r["symbol"] != symbol), key=lambda r: (r["sector"], r["symbol"]))
    return {"symbol": symbol, "sector": me["sector"], "peers": peers, "others": others, "sector_median": sector_median, "all_median": all_median,
            "fields": fields, "text": text, "group": "sector" if sector_median else "all", "group_size": len(sector) if sector_median else len(rows),
            "columns": [{"key": k, "label": label} for k, label, *_ in PEER_FIELDS]}


def checklist(f: dict) -> dict:
    """Strengths and things to check, each from a fixed, stated rule on the latest data. A place to start reading, not a
    score and not advice. f: {sector, roe_pct, debt_to_equity, revenue_growth_yoy, profit_growth_yoy, op_margins (oldest
    first), pe, pe_median, pe_group, from_high}."""
    good: list[dict] = []
    check: list[dict] = []
    notes: list[str] = []

    def add(lst, key, text, rule):
        lst.append({"key": key, "text": text, "rule": rule})
    roe, de = f.get("roe_pct"), f.get("debt_to_equity")
    if _fin(roe):
        if roe >= 15:
            add(good, "roe", f"Return on equity is {fmt_num(roe, 1)}%", "ROE of 15% or more")
        elif roe < 10:
            add(check, "roe", f"Return on equity is only {fmt_num(roe, 1)}%", "ROE under 10%")
    if f.get("sector") == "Banks":
        notes.append("Debt to equity is not used for banks: borrowing and lending is their business.")
    elif _fin(de):
        if de < 0.5:
            add(good, "debt", f"Low debt: {fmt_num(de, 2)}x equity", "debt to equity under 0.5")
        elif de > 1:
            add(check, "debt", f"Owes more than shareholders own: debt {fmt_num(de, 2)}x equity", "debt to equity above 1")
    rg, pg = f.get("revenue_growth_yoy"), f.get("profit_growth_yoy")
    if _fin(rg):
        if rg >= 0.10:
            add(good, "rev", f"Revenue grew {fmt_pct(rg, 1, False)} on a year ago", "revenue growth of 10% or more")
        elif rg < 0:
            add(check, "rev", f"Revenue fell {fmt_pct(-rg, 1, False)} on a year ago", "revenue lower than a year ago")
    if _fin(pg):
        if pg >= 0.10:
            add(good, "profit", f"Profit grew {fmt_pct(pg, 1, False)} on a year ago", "profit growth of 10% or more")
        elif pg < 0:
            add(check, "profit", f"Profit fell {fmt_pct(-pg, 1, False)} on a year ago", "profit lower than a year ago")
    m = [x for x in (f.get("op_margins") or []) if _fin(x)]
    if len(m) >= 5:
        d = m[-1] - m[-5]
        if d >= 1:
            add(good, "margin", f"Operating margin widened {fmt_num(d, 1)} points on the same quarter a year ago", "margin up 1 point or more")
        elif d <= -1:
            add(check, "margin", f"Operating margin narrowed {fmt_num(-d, 1)} points on the same quarter a year ago", "margin down 1 point or more")
    pe, pm = f.get("pe"), f.get("pe_median")
    if _fin(pe) and _fin(pm) and pe > 1.5 * pm:
        add(check, "pe", f"P/E {fmt_num(pe, 1)}x is more than 1.5 times the median of {f.get('pe_group') or 'its peers'} ({fmt_num(pm, 1)}x): the price already expects a lot",
            "P/E above 1.5x the peer median")
    fh = f.get("from_high")
    if _fin(fh) and fh <= -0.20:
        add(check, "drawdown", f"Price is {fmt_pct(-fh, 1, False)} below its 52-week high", "more than 20% below the 52-week high")

    def n(k: int, w: str) -> str:
        return f"{k} {w}{'' if k == 1 else 's'}"
    return {"strengths": good, "checks": check, "notes": notes, "text": f"{n(len(good), 'strength')}, {n(len(check), 'thing')} to check."}


def backtest_verdict(m: dict | None, hold: dict | None, symbol: str) -> str:
    """The strategy against simply holding the stock over the same dates. m, hold: backtest metrics."""
    if not m:
        return ""

    def word(v: float, a: str, b: str) -> str:
        return a if sign_of(v * 100, 1) >= 0 else b
    t = word(m["total_return"], "Made ", "Lost ") + fmt_pct(abs(m["total_return"]), 1, False)
    if hold and _fin(hold.get("total_return")):
        t += f" while simply holding {symbol} " + word(hold["total_return"], "made ", "lost ") + fmt_pct(abs(hold["total_return"]), 1, False) + ". "
        gap = (m["total_return"] - hold["total_return"]) * 100
        t += "That is about the same as holding. " if sign_of(gap, 1) == 0 else f"The rules did {fmt_num(abs(gap), 1)} points {'better' if gap > 0 else 'worse'} than holding. "
    else:
        t += ". "
    wr = m.get("win_rate")
    if not m.get("trades"):
        t += "No trades were made."
    elif _fin(wr):
        t += f"Win rate {fmt_pct(wr, 0, False)}" + (", so most trades lost." if wr < 0.5 else ", so most trades made money." if wr > 0.5 else ", half the trades made money.")
    return t.strip()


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
        return abs(ch) * 100 >= value, f"moved {fmt_pct(ch, 2)}"
    r = ind.rsi([x["c"] for x in bars], 14)[-1]
    if not ind.finite(r):
        return False, "not enough prices for RSI"
    return (r < value if kind == "rsi_below" else r > value), f"RSI {r:.1f}"
