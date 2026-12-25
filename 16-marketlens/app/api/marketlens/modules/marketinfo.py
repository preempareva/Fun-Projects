"""News, NSE announcements, insider trades, bulk and block deals, reported results and price bands.

Sources (all free, no keys):
  - Google News (India edition) RSS headlines: on unless MARKETLENS_NEWS_ENABLED=false.
  - NSE's own website: off unless MARKETLENS_NSE_DATA=true. NSE does not offer these as an API, blocks
    automated clients and restricts automated use in its terms, so it is a personal-use opt-in.
Everything is cached in the shared market_items table, refreshed at most every info_cache_minutes per
symbol and kind, and every refresh attempt (ok or failed, with the reason) is kept in market_fetches.
A screen always says where an item came from and when it was fetched; nothing here is SAMPLE.
"""
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.dialects.postgresql import insert

from ..config import settings
from ..context import Ctx
from ..market import service as M
from ..market.providers import ProviderError
from ..models import MarketFetch, MarketItem

NSE_LABEL = "From NSE's website (unofficial, personal use)"
GNEWS_LABEL = "Headlines from Google News (India)"
NSE_OFF = ("NSE data is switched off on this server. Set MARKETLENS_NSE_DATA=true to read announcements, results, "
           "insider trades, deals and price bands from NSE's website (personal use; NSE may block it).")
NEWS_OFF = "News is switched off on this server (MARKETLENS_NEWS_ENABLED=false)."

_clients: dict = {}
_COLS = ("key", "symbol", "published_at", "title", "tag", "url", "source")


def use_clients(news=None, nse=None) -> None:
    """Tests install fake clients here; None restores the real ones."""
    _clients.clear()
    if news is not None:
        _clients["news"] = news
    if nse is not None:
        _clients["nse"] = nse


def _news_client():
    if "news" in _clients:
        return _clients["news"]
    if not settings().news_enabled:
        return None
    from ..market.nse import GoogleNewsClient
    return GoogleNewsClient()


def _nse_client():
    if "nse" in _clients:
        return _clients["nse"]
    if not settings().nse_data:
        return None
    from ..market.nse import NseClient
    return NseClient()


def _iso(x):
    return x.isoformat() if hasattr(x, "isoformat") else x


def _jsonable(d: dict) -> dict:
    return {k: _iso(v) if not isinstance(v, (dict, list)) else v for k, v in d.items()}


def _last_fetch(ctx: Ctx, kind: str, symbol: str) -> MarketFetch | None:
    return ctx.db.scalars(select(MarketFetch).where(MarketFetch.kind == kind, MarketFetch.symbol == symbol)
                          .order_by(MarketFetch.fetched_at.desc(), MarketFetch.id.desc()).limit(1)).first()


def _fresh(ctx: Ctx, kind: str, symbol: str) -> bool:
    lf = _last_fetch(ctx, kind, symbol)
    after = datetime.now(timezone.utc) - timedelta(minutes=settings().info_cache_minutes)
    return bool(lf and lf.ok and lf.fetched_at >= after)


def _save(ctx: Ctx, kind: str, rows: list[dict], replace_symbol: str | None = None, update: bool = False) -> int:
    """Upsert by key. News never changes once seen; results and bands are replaced with the latest reading."""
    if replace_symbol is not None:
        ctx.db.execute(delete(MarketItem).where(MarketItem.kind == kind, MarketItem.symbol == replace_symbol))
    if not rows:
        return 0
    now = datetime.now(timezone.utc)
    vals = [{"kind": kind, "symbol": r["symbol"], "key": r["key"][:80], "published_at": r.get("published_at"),
             "title": (r.get("title") or "")[:1000], "tag": (r.get("tag") or "")[:40], "url": r.get("url") or "",
             "source": r.get("source") or "", "data": r.get("data") or {}, "fetched_at": now} for r in rows]
    vals = list({v["key"]: v for v in vals}.values())  # one upsert cannot touch the same key twice
    stmt = insert(MarketItem).values(vals)
    if update:
        stmt = stmt.on_conflict_do_update(index_elements=["key"], set_={"data": stmt.excluded.data, "title": stmt.excluded.title,
                                                                       "published_at": stmt.excluded.published_at, "fetched_at": now})
    else:
        stmt = stmt.on_conflict_do_nothing(index_elements=["key"])
    ctx.db.execute(stmt)
    return len(vals)


def _record(ctx: Ctx, kind: str, symbol: str, provider: str, ok: bool, items: int = 0, message: str = "") -> dict:
    ctx.db.add(MarketFetch(kind=kind, symbol=symbol, provider=provider, ok=ok, items=items, message=message[:500]))
    ctx.db.flush()
    return {"kind": kind, "symbol": symbol, "ok": ok, "items": items, "message": message}


def _as_dt(d):
    """A date becomes midnight IST so news, filings and deals sort together."""
    if d is None or isinstance(d, datetime):
        return d
    return datetime(d.year, d.month, d.day, tzinfo=timezone(timedelta(hours=5, minutes=30)))


def refresh(ctx: Ctx, symbols: list[str] | None = None, force: bool = False) -> list[dict]:
    """Fetch news (and NSE data when switched on) for these stocks, politely, one request at a time."""
    insts = [M.instrument(ctx, s) for s in symbols] if symbols else [i for i in M.instruments(ctx) if i.kind == "stock"]
    news, nse = _news_client(), _nse_client()
    out: list[dict] = []
    for inst in insts:
        sym = inst.symbol
        if news is not None and (force or not _fresh(ctx, "news", sym)):
            try:
                rows = news.headlines(sym, inst.name)
                # Google News keys are per story, not per stock: prefix the symbol so one story can sit under two stocks
                n = _save(ctx, "news", [{**{k: r.get(k) for k in _COLS}, "symbol": sym, "key": f"{sym}:{r['key']}"[:80], "data": {}} for r in rows])
                out.append(_record(ctx, "news", sym, "google-news", True, n))
            except ProviderError as e:
                out.append(_record(ctx, "news", sym, "google-news", False, message=str(e)))
        if nse is None:
            continue
        for kind, call, update in (("announcement", lambda: nse.announcements(sym), False),
                                   ("insider", lambda: nse.insider_trades(sym), False),
                                   ("results", lambda: nse.results(sym), True)):
            if not force and _fresh(ctx, kind, sym):
                continue
            try:
                rows = call()
                if kind == "announcement":
                    n = _save(ctx, kind, [{**{k: r.get(k) for k in _COLS}, "data": {"subject": r.get("subject"), "summary": r.get("summary")}} for r in rows])
                elif kind == "insider":
                    n = _save(ctx, kind, [{"symbol": sym, "key": r["key"], "published_at": _as_dt(r.get("disclosed_at") or r.get("trade_to")),
                                            "title": f"{r.get('person') or 'Insider'} ({r.get('category') or 'insider'}) {r.get('action')}",
                                            "tag": r.get("action") or "", "source": NSE_LABEL, "data": _jsonable(r)} for r in rows])
                else:
                    n = _save(ctx, kind, [{"symbol": sym, "key": f"results:{sym}:{r.get('period_end')}:{'c' if r.get('consolidated') else 's'}",
                                            "published_at": _as_dt(r.get("filed_at") or r.get("period_end")),
                                            "title": f"Quarter to {_iso(r.get('period_end'))}", "tag": "consolidated" if r.get("consolidated") else "standalone",
                                            "url": r.get("xbrl_url") or "", "source": NSE_LABEL, "data": _jsonable(r)} for r in rows], update=True)
                out.append(_record(ctx, kind, sym, "nse", True, n))
            except ProviderError as e:
                out.append(_record(ctx, kind, sym, "nse", False, message=str(e)))
    if nse is not None:
        out += _refresh_market_wide(ctx, nse, {i.symbol for i in M.instruments(ctx)}, force)
    return out


def _refresh_market_wide(ctx: Ctx, nse, ours: set[str], force: bool) -> list[dict]:
    out = []
    for kind in ("bulk", "block"):
        if not force and _fresh(ctx, "deal", kind):
            continue
        try:
            rows = [r for r in nse.deals(kind, days=1) if r.get("symbol") in ours]  # yesterday's archive file: one request
            n = _save(ctx, "deal", [{"symbol": r["symbol"], "key": r["key"], "published_at": _as_dt(r.get("d")),
                                      "title": f"{r.get('client')} {r.get('side')} {r.get('qty'):,} shares ({kind} deal)" if r.get("qty") else f"{r.get('client')} {r.get('side')} ({kind} deal)",
                                      "tag": kind, "source": NSE_LABEL, "data": _jsonable(r)} for r in rows])
            out.append(_record(ctx, "deal", kind, "nse", True, n))
        except ProviderError as e:
            out.append(_record(ctx, "deal", kind, "nse", False, message=str(e)))
    if force or not _fresh(ctx, "band", ""):
        try:
            bands = nse.sec_list()
            rows = [{"symbol": s, "key": f"band:{s}", "title": "Price band", "tag": "band", "source": NSE_LABEL,
                     "data": {"band_pct": b.get("band_pct"), "series": b.get("series"), "note": b.get("note", "")}}
                    for s, b in bands.items() if s in ours]
            n = _save(ctx, "band", rows, update=True)
            out.append(_record(ctx, "band", "", "nse", True, n))
        except ProviderError as e:
            out.append(_record(ctx, "band", "", "nse", False, message=str(e)))
    return out


def _items(ctx: Ctx, kind: str, symbol: str, limit: int = 20) -> list[MarketItem]:
    return list(ctx.db.scalars(select(MarketItem).where(MarketItem.kind == kind, MarketItem.symbol == symbol)
                               .order_by(MarketItem.published_at.desc().nullslast(), MarketItem.id.desc()).limit(limit)).all())


def _row(i: MarketItem) -> dict:
    return {"kind": i.kind, "symbol": i.symbol, "title": i.title, "tag": i.tag, "url": i.url, "source": i.source,
            "published_at": i.published_at.isoformat() if i.published_at else None, "fetched_at": i.fetched_at.isoformat(), "data": i.data}


def _status(ctx: Ctx, kind: str, symbol: str, enabled: bool, off_note: str, label: str) -> dict:
    lf = _last_fetch(ctx, kind, symbol)
    if not enabled:
        return {"enabled": False, "label": label, "note": off_note, "fetched_at": None, "ok": None}
    note = "" if lf and lf.ok else (f"Last refresh failed: {lf.message}" if lf else "Not fetched yet: press Get news and filings.")
    return {"enabled": True, "label": label, "note": note, "fetched_at": lf.fetched_at.isoformat() if lf else None, "ok": lf.ok if lf else None}


def band(ctx: Ctx, symbol: str) -> dict | None:
    """Today's price band for a stock, when NSE data has been fetched: {band_pct, series, fetched_at}."""
    rows = _items(ctx, "band", symbol.upper(), 1)
    if not rows:
        return None
    return {**rows[0].data, "fetched_at": rows[0].fetched_at.isoformat(), "source": NSE_LABEL}


def for_symbol(ctx: Ctx, symbol: str) -> dict:
    inst = M.instrument(ctx, symbol)
    sym = inst.symbol
    news_on, nse_on = ("news" in _clients) or settings().news_enabled, ("nse" in _clients) or settings().nse_data
    results = [_row(i) for i in _items(ctx, "results", sym, 12)]
    # one row per quarter: consolidated preferred
    by_q: dict[str, dict] = {}
    for r in results:
        q = r["data"].get("period_end")
        if q and (q not in by_q or r["data"].get("consolidated")):
            by_q[q] = r
    quarters = [by_q[k] for k in sorted(by_q, reverse=True)][:8]
    return {
        "symbol": sym,
        "news": [_row(i) for i in _items(ctx, "news", sym, 15)],
        "announcements": [_row(i) for i in _items(ctx, "announcement", sym, 15)],
        "insiders": [_row(i) for i in _items(ctx, "insider", sym, 20)],
        "deals": [_row(i) for i in _items(ctx, "deal", sym, 20)],
        "results": quarters,
        "band": band(ctx, sym),
        "status": {
            "news": _status(ctx, "news", sym, news_on, NEWS_OFF, GNEWS_LABEL),
            "nse": _status(ctx, "announcement", sym, nse_on, NSE_OFF, NSE_LABEL),
        },
    }


def recent_for(ctx: Ctx, symbols: list[str], held: set[str], days: int = 3) -> dict:
    """For Today: new filings and headlines on your stocks, and insider selling or pledging in stocks you hold."""
    since = datetime.now(timezone.utc) - timedelta(days=days)
    if not symbols:
        return {"items": [], "insider_alerts": []}
    rows = ctx.db.scalars(select(MarketItem).where(MarketItem.symbol.in_(symbols), MarketItem.kind.in_(["news", "announcement", "deal"]),
                                                   MarketItem.published_at >= since)
                          .order_by(MarketItem.published_at.desc()).limit(12)).all()
    ins = ctx.db.scalars(select(MarketItem).where(MarketItem.symbol.in_(sorted(held)), MarketItem.kind == "insider",
                                                  MarketItem.tag.in_(["sell", "pledge"]),
                                                  MarketItem.published_at >= datetime.now(timezone.utc) - timedelta(days=30))
                         .order_by(MarketItem.published_at.desc()).limit(5)).all() if held else []
    return {"items": [_row(i) for i in rows], "insider_alerts": [_row(i) for i in ins]}


def status(ctx: Ctx) -> dict:
    s = settings()
    lf_news = ctx.db.scalars(select(MarketFetch).where(MarketFetch.kind == "news").order_by(MarketFetch.fetched_at.desc()).limit(1)).first()
    lf_nse = ctx.db.scalars(select(MarketFetch).where(MarketFetch.provider == "nse").order_by(MarketFetch.fetched_at.desc()).limit(1)).first()
    f = lambda lf: {"at": lf.fetched_at.isoformat(), "ok": lf.ok, "message": lf.message} if lf else None
    return {"news": {"enabled": ("news" in _clients) or s.news_enabled, "label": GNEWS_LABEL, "note": "" if s.news_enabled else NEWS_OFF, "last": f(lf_news)},
            "nse": {"enabled": ("nse" in _clients) or s.nse_data, "label": NSE_LABEL, "note": "" if s.nse_data else NSE_OFF, "last": f(lf_nse)},
            "cache_minutes": s.info_cache_minutes}
