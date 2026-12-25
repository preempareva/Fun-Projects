"""The market watcher: every trading day after the close it watches the Nifty 200, makes calls, and grades its old ones.

It never places an order, real or paper. Run it with `python -m marketlens.watcher` (scheduled daily on this
computer by scripts/watch-daily.cmd). One run:
  1. fetches two years of daily bars for each stock and the Nifty 50 from Yahoo, one at a time, 1.5 s apart;
  2. grades every open call whose day has closed (what happened, kept for good);
  3. retrains the model from scratch on all history and backtests it on the last 60 days;
  4. records a call for every stock on the three questions in core/forecast.py, never overwriting a call;
  5. lists the day's biggest gainers and losers, volume spikes and new 52-week highs, with headlines;
  6. writes a scorecard of the live record against the simplest baseline, in plain English.
A rerun for the same close changes nothing unless forced, and even then it never replaces a call already made.
"""
import csv
import json
import logging
import time
from datetime import date, datetime, timezone
from pathlib import Path

import numpy as np
from sqlalchemy import text
from sqlalchemy.orm import Session

from ..config import settings
from ..core import forecast as F
from ..core import nse_market as NM
from ..market import providers
from ..market.providers import ProviderError

log = logging.getLogger("marketlens.watch")
UNIVERSE_FILE = Path(__file__).resolve().parent.parent / "data" / "nifty200.csv"
INDEX = ("NIFTY50", "^NSEI")
NOTE = ("A forward test: the model makes calls after each close and is graded when the day it was about has closed. "
        "It never trades. Past accuracy does not promise future accuracy, and none of this is advice.")


def universe() -> list[dict]:
    """The Nifty 200 as NSE listed it (bundled file, ind_nifty200list.csv)."""
    with UNIVERSE_FILE.open(encoding="utf-8") as f:
        return [{"symbol": r["Symbol"].strip(), "name": r["Company Name"].strip(), "industry": r["Industry"].strip()}
                for r in csv.DictReader(f) if r.get("Symbol")]


def _due(made_on: date, h: int) -> date:
    d = made_on
    for _ in range(h):
        d = NM.next_trading_day(d)
    return d


def _jsonable(o):
    if isinstance(o, dict):
        return {k: _jsonable(v) for k, v in o.items()}
    if isinstance(o, (list, tuple)):
        return [_jsonable(v) for v in o]
    if isinstance(o, (date, datetime)):
        return o.isoformat()
    if isinstance(o, (np.floating, float)):
        return None if not np.isfinite(o) else round(float(o), 6)
    if isinstance(o, np.integer):
        return int(o)
    return o


def fetch(stocks: list[dict], provider, log_every: int = 25) -> tuple[dict[str, list[dict]], list[dict]]:
    bars, failed = {}, []
    for i, s in enumerate([{"symbol": INDEX[0], "ysym": INDEX[1]}] + [{**s, "ysym": s["symbol"] + ".NS"} for s in stocks]):
        try:
            bars[s["symbol"]] = provider.daily_bars(s["ysym"], s["symbol"], years=2)
        except ProviderError as e:
            failed.append({"symbol": s["symbol"], "message": str(e)})
        if i and i % log_every == 0:
            log.info("fetched %d of %d", i, len(stocks) + 1)
    return bars, failed


def grade(db: Session, bars: dict[str, list[dict]], made_on: date) -> int:
    """Settle every open call whose day has closed. Returns how many were graded."""
    rows = db.execute(text("SELECT id, made_on, symbol, target, close, due_on FROM watch_predictions "
                           "WHERE event IS NULL AND due_on <= :d"), {"d": made_on}).mappings().all()
    n = 0
    for r in rows:
        b = bars.get(r["symbol"])
        if not b:
            continue
        ds = [x["d"] for x in b]
        after = [x for x in b if r["made_on"] < x["d"] <= r["due_on"]]
        if not after or ds[-1] < r["due_on"]:
            continue  # the stock has not closed on the due day yet (suspended, or data missing)
        last = after[-1]["c"]
        ev = (max(x["c"] for x in after) >= r["close"] * (1 + F.BIG)) if r["target"] == "big5" else last > r["close"]
        db.execute(text("UPDATE watch_predictions SET ret_pct = :ret, event = :ev, resolved_at = now() WHERE id = :id"),
                   {"ret": (last / r["close"] - 1) * 100, "ev": bool(ev), "id": r["id"]})
        n += 1
    return n


def live_scores(db: Session, model: str = F.MODEL, since: date | None = None) -> dict:
    out = {}
    for t in F.TARGETS:
        rows = db.execute(text("SELECT prob, event FROM watch_predictions WHERE target = :t AND model = :m AND event IS NOT NULL"
                               + (" AND made_on >= :s" if since else "")), {"t": t, "m": model, "s": since}).all()
        out[t] = F.score(t, [r[0] for r in rows], [r[1] for r in rows])
    return out


def movers(stocks: list[dict], bars: dict[str, list[dict]], made_on: date, yesterday_calls: dict) -> dict:
    rows = []
    names = {s["symbol"]: s for s in stocks}
    for sym, b in bars.items():
        if sym == INDEX[0] or len(b) < 22 or b[-1]["d"] != made_on:
            continue
        c, prev = b[-1]["c"], b[-2]["c"]
        avg_v = sum(x["v"] for x in b[-21:-1]) / 20
        hi = max(x["c"] for x in b[-253:-1])
        rows.append({"symbol": sym, "name": names.get(sym, {}).get("name", sym), "industry": names.get(sym, {}).get("industry", ""),
                     "close": c, "change_pct": (c / prev - 1) * 100, "volume_x": (b[-1]["v"] / avg_v) if avg_v else None,
                     "new_high": c > hi, "called_up1": yesterday_calls.get(sym)})
    by = sorted(rows, key=lambda r: -r["change_pct"])
    up = sum(r["change_pct"] > 0 for r in rows)
    return {"gainers": by[:10], "losers": by[::-1][:10],
            "volume_spikes": sorted([r for r in rows if r["volume_x"] and r["volume_x"] >= 3], key=lambda r: -r["volume_x"])[:10],
            "new_highs": [r for r in by if r["new_high"]][:15], "breadth": {"up": up, "down": len(rows) - up, "n": len(rows)}}


def headlines(news, items: list[dict], per: int = 3) -> None:
    for m in items:
        try:
            m["headlines"] = [{"title": h["title"], "url": h["url"], "source": h["source"], "published_at": h.get("published_at")}
                              for h in news.headlines(m["symbol"], m["name"], days=2)[:per]]
        except ProviderError as e:
            m["headlines"], m["headline_error"] = [], str(e)


def run(db: Session, force: bool = False, provider=None, news=None, now: datetime | None = None, stocks: list[dict] | None = None) -> dict:
    made_on = NM.last_complete_trading_day(now)
    done = db.execute(text("SELECT ok FROM watch_runs WHERE run_on = :d"), {"d": made_on}).scalar()
    if done and not force:
        return {"skipped": True, "run_on": made_on.isoformat(), "message": f"Already watched the close of {made_on}."}
    t0 = time.monotonic()
    db.execute(text("INSERT INTO watch_runs (run_on) VALUES (:d) ON CONFLICT (run_on) DO UPDATE SET started_at = now()"), {"d": made_on})
    db.commit()
    stocks = stocks if stocks is not None else universe()
    provider = provider or providers.live_provider()
    if provider is None:
        raise RuntimeError("The watcher needs live prices: MARKETLENS_MARKET_PROVIDER is set to sample")
    bars, failed = fetch(stocks, provider)
    # never use a bar after the close being watched (a late run on the next day must not peek)
    bars = {k: [x for x in v if x["d"] <= made_on] for k, v in bars.items()}
    graded = grade(db, bars, made_on)
    db.commit()

    idx = {x["d"]: x["c"] for x in bars.get(INDEX[0], [])}
    series = {s: F.features(b, idx) for s, b in bars.items() if s != INDEX[0] and len(b) > F.MIN_HISTORY + 10}
    models, backtest, drivers, made = {}, {}, {}, 0
    for t, h in F.TARGETS.items():
        X, y, _, _ = F.dataset(series.values(), t)
        models[t] = F.train(X, y)
        backtest[t] = F.walk_forward(series.values(), t)
        drivers[t] = F.drivers(models[t])
        due = _due(made_on, h)
        for sym, (ds, Xs, cs) in series.items():
            if ds[-1] != made_on or np.isnan(Xs[-1]).any():
                continue
            p = float(F.predict(models[t], Xs[-1])[0])
            r = db.execute(text("INSERT INTO watch_predictions (made_on, symbol, target, model, prob, close, due_on) "
                                "VALUES (:m, :s, :t, :mo, :p, :c, :due) ON CONFLICT DO NOTHING"),
                           {"m": made_on, "s": sym, "t": t, "mo": F.MODEL, "p": p, "c": float(cs[-1]), "due": due})
            made += r.rowcount
    db.commit()

    prev_day = NM.previous_trading_day(made_on)
    ycalls = dict(db.execute(text("SELECT symbol, prob FROM watch_predictions WHERE made_on = :d AND target = 'up1' AND model = :m"),
                             {"d": prev_day, "m": F.MODEL}).all())
    mv = movers(stocks, bars, made_on, ycalls)
    news = news if news is not None else _news_client()
    if news is not None:
        headlines(news, mv["gainers"][:5] + mv["losers"][:5])
    live = live_scores(db)
    lines = [l for t in F.TARGETS for l in F.summary_lines(t, live[t], True)]
    summary = {"universe": len(stocks), "fetched": len(bars), "failed": failed, "graded": graded, "made": made,
               "model": F.MODEL, "trained_rows": {t: m["rows"] for t, m in models.items()}, "backtest": backtest,
               "backtest_lines": [l for t in F.TARGETS for l in F.summary_lines(t, backtest[t], False)],
               "drivers": drivers, "movers": mv, "live": live, "live_lines": lines,
               "nifty": {"close": bars[INDEX[0]][-1]["c"], "change_pct": (bars[INDEX[0]][-1]["c"] / bars[INDEX[0]][-2]["c"] - 1) * 100}
               if len(bars.get(INDEX[0], [])) > 1 else None,
               "seconds": round(time.monotonic() - t0, 1)}
    db.execute(text("UPDATE watch_runs SET ok = true, finished_at = now(), summary = CAST(:s AS jsonb) WHERE run_on = :d"),
               {"s": json.dumps(_jsonable(summary)), "d": made_on})
    db.commit()
    return {"run_on": made_on.isoformat(), **_jsonable({k: summary[k] for k in ("fetched", "graded", "made", "seconds")}),
            "failed": len(failed), "live_lines": lines, "backtest_lines": summary["backtest_lines"]}


def _news_client():
    if not settings().news_enabled:
        return None
    from ..market.nse import GoogleNewsClient
    return GoogleNewsClient()


def report(db: Session) -> dict:
    """Everything the Watch page shows: the latest run, today's strongest calls, the live record and its history."""
    last = db.execute(text("SELECT run_on, ok, started_at, finished_at, summary FROM watch_runs WHERE ok ORDER BY run_on DESC LIMIT 1")).mappings().first()
    runs = db.execute(text("SELECT run_on, ok, summary->'graded' AS graded, summary->'made' AS made, summary->'live' AS live "
                           "FROM watch_runs ORDER BY run_on DESC LIMIT 30")).mappings().all()
    counts = db.execute(text("SELECT count(*) FILTER (WHERE event IS NULL), count(*) FILTER (WHERE event IS NOT NULL), "
                             "min(made_on) FROM watch_predictions")).one()
    out = {"note": NOTE, "questions": F.QUESTIONS, "open": counts[0], "graded": counts[1], "since": counts[2].isoformat() if counts[2] else None,
           "market": NM.market_status(), "last": None, "calls": {}, "live": live_scores(db),
           "runs": [{"run_on": r["run_on"].isoformat(), "ok": r["ok"], "graded": r["graded"], "made": r["made"],
                     "hit_up1": ((r["live"] or {}).get("up1") or {}).get("hit_rate"), "hit_up5": ((r["live"] or {}).get("up5") or {}).get("hit_rate")}
                    for r in runs]}
    out["live_lines"] = [l for t in F.TARGETS for l in F.summary_lines(t, out["live"][t], True)]
    if last:
        out["last"] = {"run_on": last["run_on"].isoformat(), "finished_at": last["finished_at"].isoformat() if last["finished_at"] else None,
                       **last["summary"]}
        names = {s["symbol"]: s["name"] for s in universe()}
        for t in F.TARGETS:
            rows = db.execute(text("SELECT symbol, prob, close, due_on FROM watch_predictions WHERE made_on = :d AND target = :t AND model = :m "
                                   "ORDER BY prob DESC"), {"d": last["run_on"], "t": t, "m": F.MODEL}).mappings().all()
            fmt = lambda r: {"symbol": r["symbol"], "name": names.get(r["symbol"], r["symbol"]), "prob": r["prob"], "close": r["close"], "due_on": r["due_on"].isoformat()}
            out["calls"][t] = {"top": [fmt(r) for r in rows[:10]], "bottom": [fmt(r) for r in rows[::-1][:10]] if t != "big5" else [],
                               "n": len(rows), "avg": float(np.mean([r["prob"] for r in rows])) if rows else None}
    return out
