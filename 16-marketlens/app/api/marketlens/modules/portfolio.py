"""Your real holdings (entered by hand or from CSV), trade plans and the journal."""
from datetime import date

from sqlalchemy import select

from ..context import Ctx
from ..core import analysis as A
from ..core import costs as K
from ..core import nse_market as NM
from ..core import odds as OD
from ..core.backtest import max_drawdown
from ..core.csvio import CsvError, parse_transactions_report
from ..errors import invalid, not_found
from ..market import service as M
from ..models import JournalEntry, Plan, Txn
from . import marketinfo as MI


def _txn_dict(t: Txn) -> dict:
    return {"id": t.id, "d": t.d, "symbol": t.symbol, "side": t.side, "qty": t.qty, "price": t.price, "fees": t.fees, "note": t.note}


def txns(ctx: Ctx) -> list[dict]:
    return [_txn_dict(t) for t in ctx.db.scalars(select(Txn).order_by(Txn.d, Txn.id)).all()]


def _check(rows: list[dict]) -> None:
    try:
        A.positions_from(rows)
    except ValueError as e:
        raise invalid(str(e))


def add_txn(ctx: Ctx, d: date, symbol: str, side: str, qty: int, price: float, fees: float | None = None, note: str = "") -> Txn:
    inst = M.instrument(ctx, symbol)
    if side not in ("buy", "sell"):
        raise invalid("Side must be buy or sell")
    if qty <= 0 or price <= 0:
        raise invalid("Quantity and price must be above 0")
    if d > date.today():
        raise invalid("A transaction cannot be in the future")
    if fees is None:  # estimate the usual charges when none are given
        fees = K.trade_costs(side, qty * price, ctx.settings.get("costs"))["total"]
    row = {"d": d, "symbol": inst.symbol, "side": side, "qty": qty, "price": price, "fees": fees}
    _check([*txns(ctx), row])
    t = Txn(user_id=ctx.user_id, d=d, symbol=inst.symbol, side=side, qty=qty, price=round(price, 2), fees=round(fees, 2), note=(note or "")[:200])
    ctx.db.add(t)
    ctx.db.flush()
    ctx.audit("txn.add", "transaction", t.id, f"{side} {qty} {inst.symbol} @ {price:.2f} on {d}")
    return t


def delete_txn(ctx: Ctx, txn_id: int) -> None:
    t = ctx.db.get(Txn, txn_id)
    if not t:
        raise not_found("Transaction")
    _check([x for x in txns(ctx) if x["id"] != txn_id])
    ctx.db.delete(t)
    ctx.audit("txn.delete", "transaction", txn_id, f"{t.side} {t.qty} {t.symbol} on {t.d}")


def _fkey(r: dict) -> tuple:
    return (r["d"], r["symbol"].upper(), r["side"], int(r["qty"]), round(float(r["price"]), 2))


def import_txns(ctx: Ctx, text: str) -> dict:
    """Bad rows (bad date, future date, unknown side or symbol) are skipped and reported, like the prototype.
    Rows already held (same trade_id, or same date, symbol, side, qty and price) are skipped as duplicates."""
    known = {i.symbol for i in M.instruments(ctx)}
    try:
        rows, errors = parse_transactions_report(text, known, date.today())
    except CsvError as e:
        raise invalid(str(e))
    have = txns(ctx)
    have_ids = {x["note"][9:] for x in have if (x["note"] or "").startswith("trade_id ")}
    have_all = {_fkey(x) for x in have}
    have_no_id = {_fkey(x) for x in have if not (x["note"] or "").startswith("trade_id ")}
    new, duplicates = [], 0
    for r in rows:
        tid = r.pop("trade_id", "")
        k = _fkey(r)
        if (tid in have_ids or k in have_no_id) if tid else k in have_all:
            duplicates += 1
            continue
        if tid:
            have_ids.add(tid)
        new.append(r)
    if not new and not duplicates:
        raise invalid("No usable rows: " + (errors[0] if errors else "no transaction rows found"))
    _check([*have, *new])  # the kept rows must still make sense together (no selling more than held)
    for r in new:
        ctx.db.add(Txn(user_id=ctx.user_id, **{**r, "price": round(r["price"], 2), "fees": round(r["fees"], 2)}))
    ctx.audit("txn.import", "transaction", "", f"{len(new)} transactions from CSV, {duplicates} duplicates and {len(errors)} bad rows skipped")
    return {"imported": len(new), "duplicates": duplicates, "skipped": len(errors), "errors": errors[:20]}


def summary(ctx: Ctx) -> dict:
    s = ctx.settings
    rows = txns(ctx)
    sectors = {i.symbol: i.sector for i in M.instruments(ctx)}
    live = s["data_mode"] == "live"
    # live mode never mixes real and SAMPLE prices in one total: a symbol that fell back to SAMPLE is left out, visibly
    fell_back = {sym for sym in {r["symbol"] for r in rows} if live and M.series(ctx, sym)["sample"]}
    price_of = lambda sym: None if sym in fell_back else M.last_close(ctx, sym)  # noqa: E731
    out = A.portfolio_summary(rows, s["start_cash"], price_of, sectors.get, s["stock_limit_pct"], s["sector_limit_pct"])
    for h in out["holdings"]:
        h["data"] = M.meta_of(M.series(ctx, h["symbol"]))
        h["excluded"] = h["symbol"] in fell_back
    excluded = [h["symbol"] for h in out["holdings"] if h["excluded"]]
    out["warnings"] = [w for w in out["warnings"] if not (w["code"] == "NO_PRICE" and any(w["text"].startswith(f"No price for {x}:") for x in excluded))]
    if excluded:
        out["warnings"].insert(0, {"code": "PARTIAL_TOTAL", "text": f"Partial total: live prices unavailable for {', '.join(excluded)}, so they are left out of the account value (never valued at SAMPLE prices)."})
    out["partial"] = bool(excluded)
    out["excluded_symbols"] = excluded
    out["transactions"] = rows
    out["any_sample"] = any(h["data"]["sample"] for h in out["holdings"])
    out["moved"] = moved(rows, out, s["stock_limit_pct"], s["sector_limit_pct"])
    return out


def moved(rows: list[dict], pf: dict, stock_pct: float, sector_pct: float) -> dict:
    """Biggest rupee gains and losses per stock (unrealised plus anything already sold, after fees), and concentration against your limits."""
    by_h = {h["symbol"]: h for h in pf["holdings"]}
    items = [{"symbol": p["symbol"], "gain": (p["realized"] or 0) + ((by_h[p["symbol"]]["unrealized"] or 0) if p["symbol"] in by_h else 0), "sold": p["qty"] == 0}
             for p in A.positions_from(rows)["positions"]]
    mv = A.movers(items, 3)
    conc = [w["text"] for w in pf["warnings"] if w["code"].endswith("CONCENTRATION")]
    top_h = max((h for h in pf["holdings"] if h["weight"] is not None), key=lambda h: h["weight"], default=None)
    top_s = pf["sectors"][0] if pf["sectors"] else None
    if conc:
        note = " ".join(f"Concentration: {c}. If it falls, a big share of your account falls with it." for c in conc)
    else:
        largest = ", ".join(x for x in [f"{top_h['symbol']} {A.fmt_pct(top_h['weight'], 0, False)}" if top_h else "", f"{top_s['sector']} {A.fmt_pct(top_s['weight'], 0, False)}" if top_s else ""] if x)
        note = f"Concentration: nothing is over your limits ({stock_pct:g}% in one stock, {sector_pct:g}% in one sector)." + (f" Largest: {largest}." if largest else "")
    return {**mv, "concentration": conc, "note": note}


def performance(ctx: Ctx) -> dict:
    """Account value each day against the Nifty 50 from the first transaction, plus drawdown."""
    rows = txns(ctx)
    idx = M.series(ctx, "NIFTY50")
    if not rows:
        return {"points": [], "benchmark": M.meta_of(idx), "max_drawdown": 0, "note": "Add a transaction to see performance."}
    first = min(r["d"] for r in rows)
    days = [b["d"] for b in idx["bars"] if b["d"] >= first]
    if not days:
        return {"points": [], "benchmark": M.meta_of(idx), "max_drawdown": 0, "note": "No index prices after your first transaction."}
    acct = A.account_series(rows, ctx.settings["start_cash"], lambda s: M.series(ctx, s)["bars"], days)
    ib = {b["d"]: b["c"] for b in idx["bars"]}
    base_a, base_i = acct[0]["v"], ib[days[0]]
    peak, pts = 0.0, []
    for p in acct:
        peak = max(peak, p["v"])
        pts.append({"d": p["d"].isoformat(), "account": p["v"] / base_a * 100, "index": ib[p["d"]] / base_i * 100,
                    "drawdown": p["v"] / peak - 1 if peak > 0 else 0, "value": p["v"]})
    acct_ret, idx_ret = acct[-1]["v"] / base_a - 1, ib[days[-1]] / base_i - 1
    vs = A.vs_index(acct_ret, idx_ret, days[0].strftime("%d %b %Y").lstrip("0"), "the Nifty 50" + (" (SAMPLE)" if idx["sample"] else ""))
    return {"points": pts, "benchmark": M.meta_of(idx), "max_drawdown": max_drawdown([p["v"] for p in acct]),
            "account_return": acct_ret, "index_return": idx_ret, "vs_index": vs["text"] if vs else "",
            "note": "Both start at 100 on your first transaction day. Deposits and withdrawals are not modelled."}


# ---------- trade plans ----------

def costs_for(ctx: Ctx, product: str = "delivery") -> dict:
    """Delivery uses the rates in Settings; intraday (MIS) uses Zerodha's intraday list."""
    return {**(ctx.settings.get("costs") or {}), **NM.INTRADAY_COSTS} if product == "intraday" else ctx.settings.get("costs") or {}


def nse_checks(ctx: Ctx, symbol: str, entry: float, stop: float, target: float | None) -> dict:
    """NSE tick sizes and, when NSE data is on, today's price band around the last close."""
    sug = {"entry": NM.round_to_tick(entry), "stop": NM.round_to_tick(stop, "down"),
           "target": NM.round_to_tick(target, "down") if target else None}
    off = [k for k, v in (("entry", entry), ("stop", stop), ("target", target)) if v and abs(sug[k] - v) > 1e-9]
    out = {"tick": NM.tick_size(entry), "off_tick": off, "suggested": sug, "band": None, "warnings": []}
    if off:
        out["warnings"].append(f"NSE only accepts prices in steps of ₹{NM.tick_size(entry):g} at this level: "
                               + ", ".join(f"{k} {sug[k]:,.2f}" for k in off) + ".")
    b = MI.band(ctx, symbol)
    last = M.last_close(ctx, symbol)
    if b and b.get("band_pct") and last:
        lo, hi = last * (1 - b["band_pct"] / 100), last * (1 + b["band_pct"] / 100)
        out["band"] = {"pct": b["band_pct"], "lower": round(lo, 2), "upper": round(hi, 2), "series": b.get("series"), "source": b["source"]}
        if entry >= hi:
            out["warnings"].append(f"The entry is at or above today's upper circuit (₹{hi:,.2f}): buy orders may not fill.")
        if stop <= lo:
            out["warnings"].append(f"The stop is below today's lower circuit (₹{lo:,.2f}): it cannot trigger today and may not fill at a circuit.")
    elif b and b.get("band_pct") is None:
        out["band"] = {"pct": None, "series": b.get("series"), "source": b["source"], "note": "No fixed price band (F&O stock: dynamic limits apply)"}
    return out


def size(ctx: Ctx, symbol: str, entry: float, stop: float, target: float | None, capital: float | None, risk_pct: float | None,
         product: str = "delivery") -> dict:
    M.instrument(ctx, symbol)
    s = ctx.settings
    try:
        r = K.position_size(capital or s["capital"], risk_pct or s["risk_pct"], entry, stop, target, s["stock_limit_pct"], costs_for(ctx, product))
    except ValueError as e:
        raise invalid(str(e))
    r["capital"], r["risk_pct"], r["product"] = capital or s["capital"], risk_pct or s["risk_pct"], product
    r["nse"] = nse_checks(ctx, symbol, entry, stop, target)
    return r


def odds(ctx: Ctx, symbol: str, entry: float, stop: float, target: float | None, capital: float | None, risk_pct: float | None,
         product: str = "delivery", horizon: int = 20, runs: int = 10000) -> dict:
    if not target:
        raise invalid("Add a target to see the odds of reaching it before the stop")
    sz = size(ctx, symbol, entry, stop, target, capital, risk_pct, product)
    ser = M.series(ctx, symbol)
    try:
        r = OD.simulate(ser["bars"], entry, stop, target, horizon=horizon, runs=runs, qty=sz["qty"] or None, costs=costs_for(ctx, product))
    except ValueError as e:
        raise invalid(str(e))
    r["data"] = M.meta_of(ser)
    if product == "intraday":
        r["limits"] = ["Built from daily bars, so for an intraday trade it only shows whether moves this big are usual for the stock, "
                       "not how one session will go."] + r["limits"]
    if ser["sample"]:
        r["limits"] = ["These replays use SAMPLE prices (generated, not real), so the odds describe made-up data."] + r["limits"]
    return r


def save_plan(ctx: Ctx, symbol: str, entry: float, stop: float, target: float | None, capital: float | None, risk_pct: float | None, notes: str = "") -> Plan:
    r = size(ctx, symbol, entry, stop, target, capital, risk_pct)
    p = Plan(user_id=ctx.user_id, symbol=symbol.upper(), entry=entry, stop=stop, target=target, capital=r["capital"], risk_pct=r["risk_pct"], qty=r["qty"], notes=(notes or "")[:2000])
    ctx.db.add(p)
    ctx.db.flush()
    ctx.audit("plan.save", "plan", p.id, f"{p.symbol}: {p.qty} shares, entry {entry}, stop {stop}")
    return p


def plans(ctx: Ctx) -> list[dict]:
    return [{"id": p.id, "symbol": p.symbol, "entry": p.entry, "stop": p.stop, "target": p.target, "capital": p.capital, "risk_pct": p.risk_pct,
             "qty": p.qty, "notes": p.notes, "created_at": p.created_at.isoformat()} for p in ctx.db.scalars(select(Plan).order_by(Plan.id.desc())).all()]


# ---------- journal ----------

def journal(ctx: Ctx) -> list[dict]:
    return [{"id": j.id, "d": j.d.isoformat(), "symbol": j.symbol, "title": j.title, "body": j.body, "lesson": j.lesson}
            for j in ctx.db.scalars(select(JournalEntry).order_by(JournalEntry.d.desc(), JournalEntry.id.desc())).all()]


def add_journal(ctx: Ctx, d: date, title: str, body: str = "", lesson: str = "", symbol: str = "") -> JournalEntry:
    if not (title or "").strip():
        raise invalid("Give the entry a title")
    if symbol:
        symbol = M.instrument(ctx, symbol).symbol
    j = JournalEntry(user_id=ctx.user_id, d=d, symbol=symbol or "", title=title.strip()[:200], body=(body or "")[:5000], lesson=(lesson or "")[:2000])
    ctx.db.add(j)
    ctx.db.flush()
    ctx.audit("journal.add", "journal", j.id, j.title)
    return j


def delete_journal(ctx: Ctx, jid: int) -> None:
    j = ctx.db.get(JournalEntry, jid)
    if not j:
        raise not_found("Journal entry")
    ctx.db.delete(j)
    ctx.audit("journal.delete", "journal", jid, j.title)
