"""Which prices a user sees for a symbol, and refreshing the shared cache.

Order of preference for one user and one symbol:
  1. their own CSV import (they chose it, so it wins);
  2. in "live" mode, Yahoo bars cached in Postgres (labelled delayed, with fetch time; marked stale if old);
  3. SAMPLE bars, labelled as generated and not real.
A price is never invented and shown as real: if live data is missing, the screen says SAMPLE.
"""
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.dialects.postgresql import insert

from ..config import settings
from ..context import Ctx
from ..core.nse_market import last_complete_trading_day
from ..core.sample import meta, sample_bars, today_ist
from ..errors import not_found
from ..models import Instrument, PriceBar, PriceFetch, UserBar
from .providers import SAMPLE_LABEL, YAHOO_LABEL, ProviderError, live_provider

STALE_DAYS = 4


def instruments(ctx: Ctx) -> list[Instrument]:
    if "_instruments" not in ctx.cache:
        ctx.cache["_instruments"] = list(ctx.db.scalars(select(Instrument).order_by(Instrument.symbol)).all())
    return ctx.cache["_instruments"]


def instrument(ctx: Ctx, symbol: str) -> Instrument:
    s = (symbol or "").strip().upper()
    for i in instruments(ctx):
        if i.symbol == s:
            return i
    raise not_found(f"Symbol {symbol}")


def _rows(rows) -> list[dict]:
    return [{"d": r.d, "o": r.o, "h": r.h, "l": r.l, "c": r.c, "v": int(r.v)} for r in rows]


def _last_fetch(ctx: Ctx, symbol: str) -> PriceFetch | None:
    return ctx.db.scalars(select(PriceFetch).where(PriceFetch.symbol == symbol).order_by(PriceFetch.fetched_at.desc(), PriceFetch.id.desc()).limit(1)).first()


def series(ctx: Ctx, symbol: str) -> dict:
    """Bars plus a label saying exactly where they came from."""
    inst = instrument(ctx, symbol)
    key = "_series:" + inst.symbol
    if key in ctx.cache:
        return ctx.cache[key]
    today = today_ist()
    csv = _rows(ctx.db.scalars(select(UserBar).where(UserBar.symbol == inst.symbol).order_by(UserBar.d)).all())
    out = None
    if csv:
        out = {"source": "csv", "label": "Your CSV import", "bars": csv, "fetched_at": None, "note": ""}
    elif ctx.settings["data_mode"] == "live" and settings().market_provider != "sample":
        y = _rows(ctx.db.scalars(select(PriceBar).where(PriceBar.symbol == inst.symbol, PriceBar.source == "yahoo").order_by(PriceBar.d)).all())
        lf = _last_fetch(ctx, inst.symbol)
        if y:
            fetched = ctx.db.scalar(select(func.max(PriceBar.fetched_at)).where(PriceBar.symbol == inst.symbol, PriceBar.source == "yahoo"))
            note = "" if not lf or lf.ok else f"Last refresh failed ({lf.message}); showing the cached prices."
            out = {"source": "yahoo", "label": YAHOO_LABEL, "bars": y, "fetched_at": fetched, "note": note}
        else:
            why = lf.message if lf and not lf.ok else "prices have not been fetched yet: press Get latest prices"
            out = {"source": "sample", "label": SAMPLE_LABEL, "bars": sample_bars(inst.symbol), "fetched_at": None, "note": f"Live prices unavailable ({why})."}
    else:
        out = {"source": "sample", "label": SAMPLE_LABEL, "bars": sample_bars(inst.symbol), "fetched_at": None, "note": ""}
    last = out["bars"][-1]["d"] if out["bars"] else None
    age = (today - last).days if last else None
    out.update({"symbol": inst.symbol, "name": inst.name, "sector": inst.sector, "last_day": last, "age_days": age,
                "stale": age is None or age > STALE_DAYS, "sample": out["source"] == "sample"})
    ctx.cache[key] = out
    return out


def label_of(s: dict) -> str:
    parts = [s["label"]]
    if s["last_day"]:
        parts.append(f"last close {s['last_day'].isoformat()}")
    if s.get("fetched_at"):
        parts.append(f"fetched {s['fetched_at'].astimezone(timezone(timedelta(hours=5, minutes=30))).strftime('%d %b %H:%M IST')}")
    if s["stale"] and s["age_days"] is not None:
        parts.append(f"{s['age_days']} days old")
    return " · ".join(parts)


def meta_of(s: dict) -> dict:
    """The label fields every API answer carries next to a price."""
    return {"source": s["source"], "label": label_of(s), "sample": s["sample"], "stale": s["stale"], "note": s.get("note", ""),
            "last_day": s["last_day"].isoformat() if s["last_day"] else None,
            "fetched_at": s["fetched_at"].isoformat() if s.get("fetched_at") else None}


def last_close(ctx: Ctx, symbol: str) -> float | None:
    b = series(ctx, symbol)["bars"]
    return b[-1]["c"] if b else None


def data_status(ctx: Ctx, symbols: list[str]) -> dict:
    counts: dict[str, int] = {}
    stale = []
    for s in symbols:
        x = series(ctx, s)
        counts[x["source"]] = counts.get(x["source"], 0) + 1
        if x["stale"]:
            stale.append(s)
    return {"mode": ctx.settings["data_mode"], "provider": settings().market_provider, "counts": counts, "stale": stale,
            "any_sample": counts.get("sample", 0) > 0, "expected_last_day": last_complete_trading_day().isoformat()}


def refresh(ctx: Ctx, symbols: list[str] | None = None, force: bool = False) -> list[dict]:
    """Fetch daily bars for each symbol, one at a time. A failure is recorded and the old cache stays."""
    prov = live_provider()
    insts = [instrument(ctx, s) for s in symbols] if symbols else instruments(ctx)
    if prov is None:
        return [{"symbol": i.symbol, "ok": False, "status": "off", "message": "Live prices are switched off on this server (MARKETLENS_MARKET_PROVIDER=sample)"} for i in insts]
    out = []
    fresh_after = datetime.now(timezone.utc) - timedelta(minutes=settings().yahoo_cache_minutes)
    for inst in insts:
        lf = _last_fetch(ctx, inst.symbol)
        if not force and lf and lf.ok and lf.fetched_at >= fresh_after:
            out.append({"symbol": inst.symbol, "ok": True, "status": "cached", "bars": lf.bars, "last_day": lf.last_day.isoformat() if lf.last_day else None,
                        "message": "fetched recently; using the cache"})
            continue
        try:
            bars = prov.daily_bars(inst.yahoo_symbol, inst.symbol)
        except ProviderError as e:
            ctx.db.add(PriceFetch(symbol=inst.symbol, provider=prov.name, ok=False, message=str(e)[:500]))
            ctx.db.flush()
            out.append({"symbol": inst.symbol, "ok": False, "status": "failed", "message": str(e)})
            continue
        now = datetime.now(timezone.utc)
        first = bars[0]["d"]
        # replace the cached window with what the provider now says (it may have corrected old bars)
        ctx.db.execute(delete(PriceBar).where(PriceBar.symbol == inst.symbol, PriceBar.source == "yahoo", PriceBar.d >= first))
        ctx.db.execute(insert(PriceBar), [{"symbol": inst.symbol, "source": "yahoo", "d": b["d"], "o": b["o"], "h": b["h"], "l": b["l"],
                                           "c": b["c"], "v": b["v"], "fetched_at": now} for b in bars])
        ctx.db.add(PriceFetch(symbol=inst.symbol, provider=prov.name, ok=True, bars=len(bars), last_day=bars[-1]["d"], message=""))
        ctx.db.flush()
        ctx.cache.pop("_series:" + inst.symbol, None)
        out.append({"symbol": inst.symbol, "ok": True, "status": "fetched", "bars": len(bars), "last_day": bars[-1]["d"].isoformat(), "last_close": bars[-1]["c"]})
    return out


def import_bars(ctx: Ctx, symbol: str, bars: list[dict]) -> int:
    inst = instrument(ctx, symbol)
    ctx.db.execute(delete(UserBar).where(UserBar.symbol == inst.symbol))
    ctx.db.execute(insert(UserBar), [{"user_id": ctx.user_id, "symbol": inst.symbol, **b} for b in bars])
    ctx.cache.pop("_series:" + inst.symbol, None)
    ctx.audit("prices.import", "symbol", inst.symbol, f"{len(bars)} daily bars from CSV ({bars[0]['d']} to {bars[-1]['d']})")
    return len(bars)


def clear_import(ctx: Ctx, symbol: str) -> None:
    inst = instrument(ctx, symbol)
    ctx.db.execute(delete(UserBar).where(UserBar.symbol == inst.symbol))
    ctx.cache.pop("_series:" + inst.symbol, None)
    ctx.audit("prices.clear", "symbol", inst.symbol, "removed CSV prices")


def sources(ctx: Ctx) -> list[dict]:
    rows = []
    for i in instruments(ctx):
        s = series(ctx, i.symbol)
        lf = _last_fetch(ctx, i.symbol)
        rows.append({"symbol": i.symbol, "name": i.name, "kind": i.kind, "provider_symbol": i.yahoo_symbol, **meta_of(s),
                     "last_fetch": {"ok": lf.ok, "message": lf.message, "at": lf.fetched_at.isoformat(), "bars": lf.bars} if lf else None})
    return rows


__all__ = ["series", "meta_of", "label_of", "refresh", "import_bars", "clear_import", "sources", "instrument", "instruments", "last_close", "data_status", "meta"]
