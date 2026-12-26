"""Watchlist, alerts, company research, signals, theses, the screener and the Today briefing."""
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select

from ..context import Ctx
from ..core import analysis as A
from ..core import indicators as ind
from ..core import nse_market as NM
from ..core.sample import fundamental_facts, sample_fundamentals, today_ist
from ..errors import conflict, invalid, not_found
from ..market import service as M
from ..models import Alert, PaperAccount, PaperOrder, Strategy, Thesis, WatchItem
from . import marketinfo as MI

FUNDAMENTALS_NOTE = "SAMPLE quarterly results (generated, not real). No free licensed source for Indian company results is connected."


def quote(ctx: Ctx, symbol: str) -> dict:
    return _quote_of(M.series(ctx, symbol))


def _quote_of(s: dict) -> dict:
    b = s["bars"]
    last, prev = (b[-1] if b else None), (b[-2] if len(b) > 1 else None)
    return {"symbol": s["symbol"], "name": s["name"], "sector": s["sector"], "close": last["c"] if last else None,
            "change_pct": last["c"] / prev["c"] - 1 if last and prev else None, "day": last["d"].isoformat() if last else None, "data": M.meta_of(s)}


# ---------- watchlist ----------

def _trend_fields(bars: list[dict]) -> dict:
    """Last month of closes for a sparkline, the 1-month change, RSI, distance to the 200-day average and a plain trend word."""
    closes = [b["c"] for b in bars]
    if not closes:
        return {"spark": [], "chg1m": None, "rsi14": None, "above_sma200": None, "trend": A.trend_word(None, None, None)}
    s50, s200 = ind.sma(closes, 50)[-1], ind.sma(closes, 200)[-1]
    r = ind.rsi(closes, 14)[-1] if len(closes) > 14 else None
    return {"spark": [round(c, 2) for c in closes[-22:]], "chg1m": closes[-1] / closes[-22] - 1 if len(closes) >= 22 else None,
            "rsi14": r if ind.finite(r) else None, "above_sma200": closes[-1] / s200 - 1 if ind.finite(s200) else None,
            "trend": A.trend_word(closes[-1], s50 if ind.finite(s50) else None, s200 if ind.finite(s200) else None)}


def watchlist(ctx: Ctx) -> list[dict]:
    out = []
    for w in ctx.db.scalars(select(WatchItem).order_by(WatchItem.created_at)).all():
        s = M.series(ctx, w.symbol)
        out.append({**_quote_of(s), "note": w.note, **_trend_fields(s["bars"])})
    return out


def overview(ctx: Ctx) -> dict:
    """Every instrument with its last close, day and month change, trend and whether you watch it: the Research list."""
    watched = {w.symbol for w in ctx.db.scalars(select(WatchItem)).all()}
    rows = []
    for i in M.instruments(ctx):
        s = M.series(ctx, i.symbol)
        rows.append({**_quote_of(s), "kind": i.kind, "watching": i.symbol in watched, **_trend_fields(s["bars"])})
    stocks = [r for r in rows if r["kind"] == "stock"]
    return {"rows": rows, "summary": A.watch_summary(stocks)["text"].replace(" up today", " stocks up today") if stocks else "",
            "note": "15 large NSE companies and the Nifty 50 index. Company names are real; results figures are SAMPLE. Prices follow your data setting."}


def watch_summary(ctx: Ctx, rows: list[dict] | None = None) -> dict:
    return A.watch_summary(rows if rows is not None else watchlist(ctx))


def watch(ctx: Ctx, symbol: str, note: str = "") -> None:
    inst = M.instrument(ctx, symbol)
    w = ctx.db.get(WatchItem, (ctx.user_id, inst.symbol))
    if w:
        w.note = (note or w.note)[:300]
    else:
        ctx.db.add(WatchItem(user_id=ctx.user_id, symbol=inst.symbol, note=(note or "")[:300]))
        ctx.audit("watch.add", "symbol", inst.symbol)


def unwatch(ctx: Ctx, symbol: str) -> None:
    w = ctx.db.get(WatchItem, (ctx.user_id, symbol.upper()))
    if not w:
        raise not_found("Watchlist item")
    ctx.db.delete(w)
    ctx.audit("watch.remove", "symbol", symbol.upper())


# ---------- alerts ----------

def _alert_dict(a: Alert) -> dict:
    label, unit = A.ALERT_KINDS[a.kind]
    shown = A.money(a.value, 0 if a.value == int(a.value) else 2) if unit == "₹" else f"{a.value:g}{unit}"
    return {"id": a.id, "symbol": a.symbol, "kind": a.kind, "value": a.value, "active": a.active, "text": f"{label} {shown}",
            "last_bar": a.last_bar.isoformat() if a.last_bar else None, "last_message": a.last_message,
            "triggered_at": a.triggered_at.isoformat() if a.triggered_at else None}


def alerts(ctx: Ctx) -> list[dict]:
    return [_alert_dict(a) for a in ctx.db.scalars(select(Alert).order_by(Alert.id)).all()]


def add_alert(ctx: Ctx, symbol: str, kind: str, value: float) -> Alert:
    inst = M.instrument(ctx, symbol)
    if kind not in A.ALERT_KINDS:
        raise invalid("Unknown alert type")
    if kind in ("above", "below", "move") and value <= 0:
        raise invalid("Value must be above 0")
    if kind.startswith("rsi") and not 0 < value < 100:
        raise invalid("RSI is between 0 and 100")
    same = ctx.db.scalars(select(Alert).where(Alert.symbol == inst.symbol, Alert.kind == kind, Alert.value == value, Alert.active.is_(True))).first()
    if same:
        raise conflict("DUPLICATE_ALERT", f"You already have this alert for {inst.symbol}: {_alert_dict(same)['text'].lower()}")
    a = Alert(user_id=ctx.user_id, symbol=inst.symbol, kind=kind, value=value)
    ctx.db.add(a)
    ctx.db.flush()
    ctx.audit("alert.add", "alert", a.id, _alert_dict(a)["text"] + " " + inst.symbol)
    return a


def delete_alert(ctx: Ctx, alert_id: int) -> None:
    a = ctx.db.get(Alert, alert_id)
    if not a:
        raise not_found("Alert")
    ctx.db.delete(a)
    ctx.audit("alert.delete", "alert", alert_id)


def check_alerts(ctx: Ctx) -> list[dict]:
    """Fires each alert at most once per bar, so a refresh never repeats a notification."""
    fired = []
    for a in ctx.db.scalars(select(Alert).where(Alert.active.is_(True))).all():
        s = M.series(ctx, a.symbol)
        if not s["bars"] or a.last_bar == s["last_day"]:
            continue
        hit, detail = A.check_alert(a.kind, a.value, s["bars"])
        if hit:
            a.last_bar, a.triggered_at = s["last_day"], datetime.now(timezone.utc)
            a.last_message = f"{a.symbol} {detail} on {s['last_day'].isoformat()} ({_alert_dict(a)['text'].lower()})" + (" [SAMPLE]" if s["sample"] else "")
            fired.append(_alert_dict(a))
            ctx.audit("alert.fired", "alert", a.id, a.last_message)
    return fired


# ---------- research ----------

LIVE_FUNDAMENTALS_NOTE = ("Company results, P/E and results-based checks are not available in live mode: the only results here are SAMPLE "
                          "(generated), and mixing them with real prices would give made-up ratios. Switch to SAMPLE mode in Settings to explore them.")


def live_mode(ctx: Ctx) -> bool:
    return ctx.settings.get("data_mode") == "live"


def results_of(ctx: Ctx, symbol: str) -> dict | None:
    """SAMPLE quarterly results, or None in live mode (never shown next to real prices)."""
    return None if live_mode(ctx) else sample_fundamentals(symbol)


def facts(ctx: Ctx, symbol: str) -> dict | None:
    f = results_of(ctx, symbol)
    return fundamental_facts(f, M.last_close(ctx, symbol)) if f else None


def signals(ctx: Ctx, symbol: str) -> list[dict]:
    s = M.series(ctx, symbol)
    return A.signals_for(s["symbol"], s["bars"], M.label_of(s))


def above_sma200(bars: list[dict]) -> float | None:
    if len(bars) < 200:
        return None
    return bars[-1]["c"] / ind.sma([b["c"] for b in bars], 200)[-1] - 1


def company(ctx: Ctx, symbol: str, days: int = 260) -> dict:
    s = M.series(ctx, symbol)
    closes = [b["c"] for b in s["bars"]]
    s50, s200 = ind.sma(closes, 50), ind.sma(closes, 200)
    tail = max(0, len(closes) - days)
    chart = [{"d": b["d"].isoformat(), "c": b["c"], "sma50": s50[i] if ind.finite(s50[i]) else None, "sma200": s200[i] if ind.finite(s200[i]) else None}
             for i, b in enumerate(s["bars"]) if i >= tail]
    f = results_of(ctx, s["symbol"])
    note = FUNDAMENTALS_NOTE if f else (LIVE_FUNDAMENTALS_NOTE if live_mode(ctx) and sample_fundamentals(s["symbol"]) else "")
    th = [thesis_view(ctx, t) for t in ctx.db.scalars(select(Thesis).where(Thesis.symbol == s["symbol"])).all()]
    b = s["bars"]
    rng = A.range_position(b)
    snap = snapshot(ctx, s, rng)
    return {**_quote_of(s), "kind": M.instrument(ctx, s["symbol"]).kind, "chart": chart, "risk": risk(ctx, s), "read": plain_read(ctx, s, closes, s50, s200), "fundamentals": f, "facts": facts(ctx, symbol), "fundamentals_note": note,
            "high_52w": max(x["h"] for x in b[-252:]) if b else None, "low_52w": min(x["l"] for x in b[-252:]) if b else None, "range": rng, **snap,
            "signals": signals(ctx, symbol), "theses": th, "watching": ctx.db.get(WatchItem, (ctx.user_id, s["symbol"])) is not None,
            "watchlist": sorted(w.symbol for w in ctx.db.scalars(select(WatchItem)).all())}


def risk(ctx: Ctx, s: dict) -> dict | None:
    """How bumpy the price has been, next to the Nifty 50 and the median stock here. Uses each stock's own price source."""
    is_index = s["symbol"] == "NIFTY50"
    idx = None if is_index else M.series(ctx, "NIFTY50")
    others = [A.avg_weekly_move(M.series(ctx, i.symbol)["bars"]) for i in M.instruments(ctx) if i.kind == "stock"]
    r = A.risk_profile(s["bars"], idx["bars"] if idx else None, "the Nifty 50" if is_index else s["symbol"],"the Nifty 50" + (" (SAMPLE)" if idx and idx["sample"] else ""), others)
    if r:
        r["data"] = M.meta_of(s)
        r["index_data"] = M.meta_of(idx) if idx else None
    return r


def peer_rows(ctx: Ctx) -> list[dict]:
    """Every stock with results: 1-year price return plus the latest-quarter numbers, for the peer table."""
    rows = []
    for i in M.instruments(ctx):
        if i.kind != "stock":
            continue
        pf = facts(ctx, i.symbol)
        if not pf:
            continue
        cl = [x["c"] for x in M.series(ctx, i.symbol)["bars"]]
        rows.append({"symbol": i.symbol, "name": i.name, "sector": i.sector, "ret1y": cl[-1] / cl[-253] - 1 if len(cl) > 252 else None,
                     **{k: pf.get(k) for k in ("pe", "roe_pct", "op_margin_pct", "revenue_growth_yoy", "debt_to_equity")}})
    return rows


def snapshot(ctx: Ctx, s: dict, rng: dict | None) -> dict:
    """Performance against the Nifty 50 over 1M / 3M / 1Y, the peer table and the strengths / things-to-check list."""
    if s["symbol"] == "NIFTY50":
        return {"perf": None, "peers": None, "checklist": None}
    idx = M.series(ctx, "NIFTY50")
    perf = A.relative_performance(s["bars"], idx["bars"], s["symbol"], "the Nifty 50" + (" (SAMPLE)" if idx["sample"] else ""))
    perf["index_data"] = M.meta_of(idx)
    f, fu = facts(ctx, s["symbol"]), results_of(ctx, s["symbol"])
    if not f or not fu:
        return {"perf": perf, "peers": None, "checklist": None}
    pc = A.peer_compare(s["symbol"], peer_rows(ctx))
    pe_f = next((x for x in pc["fields"] if x["key"] == "pe"), None) if pc else None
    group = (f"the {pc['group_size']} {s['sector']} stocks here" if pc["group"] == "sector" else f"all {pc['group_size']} stocks here") if pc else None
    ck = A.checklist({"sector": s["sector"], "roe_pct": f.get("roe_pct"), "debt_to_equity": f.get("debt_to_equity"), "revenue_growth_yoy": f.get("revenue_growth_yoy"),
                      "profit_growth_yoy": f.get("profit_growth_yoy"), "op_margins": [q["op_margin_pct"] for q in fu["quarters"]], "pe": f.get("pe"),
                      "pe_median": pe_f["median"] if pe_f else None, "pe_group": group, "from_high": rng["from_high"] if rng else None})
    return {"perf": perf, "peers": pc, "checklist": ck}


def plain_read(ctx: Ctx, s: dict, closes: list[float], s50: list[float], s200: list[float]) -> list[dict]:
    """Trend, momentum, valuation against the stock's sector peers here, quality. Descriptive, never advice."""
    if not closes:
        return []
    f = facts(ctx, s["symbol"]) or {}
    peers = []
    for i in M.instruments(ctx):
        if i.kind == "stock":
            pf = facts(ctx, i.symbol)
            if pf:
                peers.append({"symbol": i.symbol, "sector": i.sector, "pe": pf.get("pe")})
    r = ind.rsi(closes, 14)[-1] if len(closes) > 14 else None
    fin = lambda v: v if ind.finite(v) else None  # noqa: E731
    if M.instrument(ctx, s["symbol"]).kind == "index":
        # an index level is in points, and it has no single company's results to value
        lines = A.plain_read({"symbol": s["symbol"], "sector": s["sector"], "price": closes[-1], "sma50": fin(s50[-1]), "sma200": fin(s200[-1]), "rsi14": fin(r),
                              "cross": A.recent_cross(closes, 60)}, [])
        for ln in lines:
            ln["text"] = ln["text"].replace("₹", "")
        return [ln if ln["key"] != "valuation" else {**ln, "headline": "Not shown for an index", "text": "An index is a basket of 50 companies; MarketLens only has SAMPLE results for single companies, so no index P/E is shown.",
                                                     "why": "Compare single companies on valuation; use the index as the yardstick for price moves."} for ln in lines]
    return A.plain_read({"symbol": s["symbol"], "sector": s["sector"], "price": closes[-1], "sma50": fin(s50[-1]), "sma200": fin(s200[-1]), "rsi14": fin(r),
                         "pe": f.get("pe"), "roe_pct": f.get("roe_pct"), "debt_to_equity": f.get("debt_to_equity"), "cross": A.recent_cross(closes, 60)}, peers)


# ---------- theses ----------

def thesis_view(ctx: Ctx, t: Thesis) -> dict:
    s = M.series(ctx, t.symbol)
    chk = A.check_thesis(t.assumptions, t.review_date, facts(ctx, t.symbol), above_sma200(s["bars"]), today_ist())
    if live_mode(ctx):  # results-based assumptions: say why there is no number, never a SAMPLE one
        for r in chk.get("results", []):
            if r.get("status") == "no data" and str(r.get("detail", "")).startswith("No data for"):
                r["detail"] = r["detail"].replace("No data for", "Not available in live mode:", 1) + " (results are SAMPLE only)"
    return {"id": t.id, "symbol": t.symbol, "title": t.title, "bull": t.bull, "bear": t.bear, "assumptions": t.assumptions, "evidence": t.evidence,
            "review_date": t.review_date.isoformat() if t.review_date else None, "state": t.status, "check": chk, "data": M.meta_of(s)}


def theses(ctx: Ctx) -> list[dict]:
    return [thesis_view(ctx, t) for t in ctx.db.scalars(select(Thesis).order_by(Thesis.id)).all()]


def _assumptions(items: list[dict]) -> list[dict]:
    out = []
    for a in items or []:
        text = (a.get("text") or "").strip()[:300]
        m = a.get("metric") or None
        if m and m not in A.THESIS_METRICS:
            raise invalid(f"Unknown measure {m}")
        if m and (a.get("op") not in (">=", "<=") or a.get("value") is None):
            raise invalid("A measurable assumption needs 'at least' or 'at most' and a number")
        if not text and not m:
            continue
        out.append({"text": text or A.THESIS_METRICS[m]["label"], **({"metric": m, "op": a["op"], "value": float(a["value"])} if m else {})})
    if len(out) > 10:
        raise invalid("At most 10 assumptions")
    return out


def save_thesis(ctx: Ctx, symbol: str, title: str, bull: str, bear: str, assumptions: list[dict], review_date: date | None, thesis_id: int | None = None) -> Thesis:
    inst = M.instrument(ctx, symbol)
    if not (title or "").strip():
        raise invalid("Give the thesis a one-line title")
    t = ctx.db.get(Thesis, thesis_id) if thesis_id else None
    if thesis_id and not t:
        raise not_found("Thesis")
    if not t:
        t = Thesis(user_id=ctx.user_id, symbol=inst.symbol, evidence=[])
        ctx.db.add(t)
    t.title, t.bull, t.bear = title.strip()[:200], (bull or "")[:3000], (bear or "")[:3000]
    t.assumptions, t.review_date = _assumptions(assumptions), review_date
    ctx.db.flush()
    ctx.audit("thesis.save", "thesis", t.id, f"{inst.symbol}: {t.title}")
    return t


def add_evidence(ctx: Ctx, thesis_id: int, text: str, stance: str) -> Thesis:
    t = ctx.db.get(Thesis, thesis_id)
    if not t:
        raise not_found("Thesis")
    if stance not in ("supports", "challenges", "neutral") or not (text or "").strip():
        raise invalid("Evidence needs text and whether it supports or challenges the thesis")
    t.evidence = [*t.evidence, {"d": today_ist().isoformat(), "text": text.strip()[:1000], "stance": stance}]
    ctx.audit("thesis.evidence", "thesis", t.id, f"{stance}: {text[:200]}")
    return t


def review_thesis(ctx: Ctx, thesis_id: int, next_review: date | None, close: bool = False) -> Thesis:
    t = ctx.db.get(Thesis, thesis_id)
    if not t:
        raise not_found("Thesis")
    t.review_date = next_review
    if close:
        t.status = "closed"
    ctx.audit("thesis.review", "thesis", t.id, "closed" if close else f"next review {next_review}")
    return t


# ---------- screener ----------

def screen(ctx: Ctx, filters: list[dict], sort_by: str | None = None) -> dict:
    rows = []
    for i in M.instruments(ctx):
        if i.kind != "stock":
            continue
        s = M.series(ctx, i.symbol)
        r = A.screen_row(i.symbol, i.name, i.sector, s["bars"], facts(ctx, i.symbol))
        r["data"] = M.meta_of(s)
        rows.append(r)
    try:
        out = A.screen(rows, filters, sort_by)
    except ValueError as e:
        raise invalid(str(e))
    return {"rows": out, "passed": sum(1 for r in out if r["passed"]), "summary": A.screen_summary(out, filters), "fields": A.SCREEN_FIELDS, "presets": A.PRESET_SCREENS,
            "note": "Price fields use each stock's own data source (shown per row). " + (
                "Results fields (P/E, growth, margin, ROE, debt) are not available in live mode: the only results here are SAMPLE." if live_mode(ctx)
                else "Results fields (P/E, growth, margin, ROE, debt) are SAMPLE.")}


# ---------- today ----------

def sample_events(ctx: Ctx, symbols: list[str]) -> list[dict]:
    """SAMPLE results dates: there is no free licensed corporate-calendar feed."""
    today, out = today_ist(), []
    for i, s in enumerate(sorted(set(symbols))):
        d = today + timedelta(days=3 + (sum(map(ord, s)) % 25))
        out.append({"symbol": s, "d": d.isoformat(), "what": "Quarterly results (SAMPLE date)", "sample": True})
    return sorted(out, key=lambda e: e["d"])[:6]


def today(ctx: Ctx) -> dict:
    from . import paper as P
    from . import portfolio as PF

    wl = watchlist(ctx)
    idx = quote(ctx, "NIFTY50")
    pf = PF.summary(ctx)
    th = theses(ctx)
    fired = check_alerts(ctx)
    needs = []
    for a in fired:
        needs.append({"kind": "alert", "text": a["last_message"], "link": f"/research/{a['symbol']}",
                      "why": "You asked to hear about this move. Check whether it changes your reason for watching or owning it."})
    for t in th:
        if t["state"] == "open" and t["check"]["challenged"]:
            needs.append({"kind": "thesis", "text": f"{t['symbol']}: thesis \"{t['title']}\" is challenged by new data", "link": f"/research/{t['symbol']}",
                          "why": "A reason you wrote down for this stock no longer matches the numbers."})
        elif t["state"] == "open" and t["check"]["overdue"]:
            needs.append({"kind": "thesis", "text": f"{t['symbol']}: thesis review was due {t['review_date']}", "link": f"/research/{t['symbol']}",
                          "why": "Reviewing on schedule stops an old reason from quietly going stale."})
    for w in pf["warnings"]:
        why = ("The maths assumes money you did not have, so returns look better than they are." if w["code"] == "NEGATIVE_CASH"
               else "Without a price this holding counts as zero in your totals." if w["code"] == "NO_PRICE"
               else "If that one stock or sector falls, a big share of your account falls with it.")
        needs.append({"kind": "portfolio", "text": w["text"], "link": "/portfolio", "why": why})
    acct = ctx.db.get(PaperAccount, ctx.user_id)
    if acct and acct.kill_switch:
        needs.append({"kind": "paper", "text": "Paper trading kill switch is ON" + (f" ({acct.kill_reason})" if acct.kill_reason else ""), "link": "/paper",
                      "why": "You cannot practise new trades until you turn it off."})
    open_orders = ctx.db.scalars(select(PaperOrder).where(PaperOrder.status == "open")).all()
    if open_orders:
        needs.append({"kind": "paper", "text": f"{len(open_orders)} open paper order(s) waiting for their price", "link": "/paper",
                      "why": "They fill on their own if a close reaches your price."})
    for st in ctx.db.scalars(select(Strategy).where(Strategy.status == "Paper")).all():
        needs.append({"kind": "strategy", "text": f"Strategy \"{st.name}\" is paper trading: run today's check", "link": f"/strategies/{st.id}",
                      "why": "Its practice orders are only placed when you run the check on the latest close."})
    syms = sorted({*(w["symbol"] for w in wl), *(h["symbol"] for h in pf["holdings"]), "NIFTY50"})
    status = M.data_status(ctx, syms)
    if status["stale"]:
        needs.append({"kind": "data", "text": f"Prices are old for {', '.join(status['stale'][:5])}: get the latest prices or import a CSV", "link": "/settings",
                      "why": "Old prices make values, alerts and checks wrong."})
    held = {h["symbol"] for h in pf["holdings"]}
    info = MI.recent_for(ctx, [s for s in syms if s != "NIFTY50"], held)
    for i in info["insider_alerts"]:
        d = i["data"]
        val = f" worth about ₹{d['value_inr'] / 1e7:,.2f} crore" if d.get("value_inr") else ""
        needs.append({"kind": "insider", "text": f"{i['symbol']}: {d.get('person') or 'an insider'} ({d.get('category') or 'insider'}) reported a {i['tag']}{val}",
                      "link": f"/research/{i['symbol']}",
                      "why": "You hold this stock. Insiders sell or pledge for many reasons, but it is worth reading the filing. " + i["source"]})
    movers = sorted([w for w in wl if w["change_pct"] is not None], key=lambda w: -abs(w["change_pct"]))[:5]
    sig = []
    for s in syms:
        if s != "NIFTY50":
            sig.extend(signals(ctx, s))
    return {"index": idx, "watchlist": wl, "movers": movers, "watch_summary": A.watch_summary(wl)["text"] if wl else "", "needs": needs, "signals": sig[:8],
            "portfolio": {"total": pf["total"], "unrealized": pf["unrealized"], "cash": pf["cash"], "holdings": len(pf["holdings"])},
            "paper": P.overview(ctx), "events": sample_events(ctx, [w["symbol"] for w in wl]), "data": status,
            "market": NM.market_status(), "news": info["items"]}
