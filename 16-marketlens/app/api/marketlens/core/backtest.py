"""Backtests of one symbol, long only, on daily bars.

Timing (the part that keeps a backtest honest):
  - Rules are checked on a bar's close; the order fills at the NEXT bar's open, worse by slippage.
  - A signal on the last bar cannot fill: it is reported as pending, never traded.
  - Stop loss and target use each bar's low and high from the fill bar on. If a bar opens beyond
    the stop the fill is the open (a gap). If both could trigger in one bar, the stop wins.
  - Charges are paid on both sides. An open position is closed at the last close ("end of test").
"""
import math
from datetime import date

from . import rules as R
from .costs import DEFAULT_COSTS, slipped, trade_costs


def _days(a: date, b: date) -> int:
    return (b - a).days


def max_drawdown(vals: list[float]) -> float:
    peak, worst = -math.inf, 0.0
    for v in vals:
        peak = max(peak, v)
        if peak > 0:
            worst = min(worst, v / peak - 1)
    return worst


def drawdown_series(vals: list[float]) -> list[float]:
    peak, out = -math.inf, []
    for v in vals:
        peak = max(peak, v)
        out.append(v / peak - 1 if peak > 0 else 0.0)
    return out


def metrics(equity: list[dict], trades: list[dict], in_market: int, capital: float) -> dict:
    vals = [e["v"] for e in equity]
    last = vals[-1]
    years = _days(equity[0]["d"], equity[-1]["d"]) / 365.25
    rets = [vals[i] / vals[i - 1] - 1 for i in range(1, len(vals))]
    mean = sum(rets) / (len(rets) or 1)
    sd = math.sqrt(sum((r - mean) ** 2 for r in rets) / max(1, len(rets) - 1))
    wins, losses = [t for t in trades if t["pnl"] > 0], [t for t in trades if t["pnl"] <= 0]
    gw, gl = sum(t["pnl"] for t in wins), -sum(t["pnl"] for t in losses)
    return {
        "total_return": last / capital - 1,
        "cagr": (last / capital) ** (1 / years) - 1 if years > 0 and last > 0 else None,
        "years": years, "max_drawdown": max_drawdown(vals),
        "sharpe": mean / sd * math.sqrt(252) if sd > 0 else 0.0, "volatility": sd * math.sqrt(252),
        "trades": len(trades), "win_rate": len(wins) / len(trades) if trades else None,
        # JSON has no infinity: no losing trades is reported as null with a flag
        "profit_factor": gw / gl if gl > 0 else None, "no_losing_trades": gl == 0 and gw > 0,
        "avg_win": gw / len(wins) if wins else None, "avg_loss": -gl / len(losses) if losses else None,
        "expectancy": (gw - gl) / len(trades) if trades else None,
        "exposure": in_market / len(vals) if vals else 0.0, "end_value": last,
    }


def backtest(bars: list[dict], rules: dict, capital: float = 100000.0, costs: dict | None = None,
             start: int = 0, end: int | None = None) -> dict:
    errs = R.validate(rules)
    if errs:
        raise R.RuleError(errs[0])
    costs = {**DEFAULT_COSTS, **(costs or {})}
    end = len(bars) - 1 if end is None else min(end, len(bars) - 1)
    start = max(0, start)
    if end - start < 2:
        raise R.RuleError("Not enough bars to test (need at least 3)")
    series = R.Series(bars)
    entry = R.compile_all(bars, rules.get("entry") or [], series)
    exit_ = R.compile_all(bars, rules.get("exit") or [], series)
    size = (rules.get("position_pct") or 100) / 100
    sl, tp = rules.get("stop_loss_pct"), rules.get("take_profit_pct")
    cash, pos, pending = capital, None, None
    trades: list[dict] = []
    equity: list[dict] = []
    in_market, paid, pending_end = 0, 0.0, None

    def close(i: int, px: float, reason: str):
        nonlocal cash, pos, paid
        value = pos["qty"] * px
        c = trade_costs("sell", value, costs)["total"]
        paid += c
        cash += value - c
        pnl = value - c - pos["outlay"]
        trades.append({"signal_date": pos["signal_date"].isoformat(), "entry_date": pos["date"].isoformat(), "entry_price": round(pos["price"], 2),
                       "exit_date": bars[i]["d"].isoformat(), "exit_price": round(px, 2), "qty": pos["qty"], "pnl": round(pnl, 2),
                       "return_pct": pnl / pos["outlay"], "reason": reason, "bars": i - pos["index"]})
        pos = None

    for i in range(start, end + 1):
        b = bars[i]
        if pending:
            if pending["side"] == "buy":
                px = slipped(b["o"], "buy", costs)
                q = math.floor(cash * size / px)
                while q > 0 and q * px + trade_costs("buy", q * px, costs)["total"] > cash:
                    q -= 1
                if q > 0:
                    c = trade_costs("buy", q * px, costs)["total"]
                    paid += c
                    cash -= q * px + c
                    pos = {"qty": q, "price": px, "outlay": q * px + c, "date": b["d"], "index": i, "signal_date": bars[pending["index"]]["d"]}
            elif pos:
                close(i, slipped(b["o"], "sell", costs), "rule")
            pending = None
        if pos:
            stop = pos["price"] * (1 - sl / 100) if sl else None
            target = pos["price"] * (1 + tp / 100) if tp else None
            if stop is not None and b["l"] <= stop:
                close(i, slipped(min(b["o"], stop), "sell", costs), "stop loss")
            elif target is not None and b["h"] >= target:
                close(i, slipped(max(b["o"], target), "sell", costs), "target")
        if pos:
            in_market += 1
        if not pending:
            want_in = not pos and entry and all(c.test(i) for c in entry)
            want_out = pos and exit_ and any(c.test(i) for c in exit_)
            if want_in or want_out:
                side = "buy" if want_in else "sell"
                if i < end:
                    pending = {"side": side, "index": i}
                else:
                    pending_end = {"side": side, "date": b["d"].isoformat()}
        equity.append({"d": b["d"], "v": cash + (pos["qty"] * b["c"] if pos else 0.0)})
    if pos:
        close(end, bars[end]["c"], "end of test")
        equity[-1]["v"] = cash
    m = metrics(equity, trades, in_market, capital)
    m["costs_paid"] = paid
    return {"trades": trades, "equity": equity, "metrics": m, "pending_at_end": pending_end,
            "from": bars[start]["d"].isoformat(), "to": bars[end]["d"].isoformat(), "start": start, "end": end}


def buy_and_hold(bars: list[dict], capital: float = 100000.0, costs: dict | None = None, start: int = 0, end: int | None = None) -> dict:
    costs = {**DEFAULT_COSTS, **(costs or {})}
    end = len(bars) - 1 if end is None else min(end, len(bars) - 1)
    px = slipped(bars[start]["o"], "buy", costs)
    q = math.floor(capital / px)
    while q > 0 and q * px + trade_costs("buy", q * px, costs)["total"] > capital:
        q -= 1
    cash = capital - q * px - trade_costs("buy", q * px, costs)["total"]
    equity = [{"d": bars[i]["d"], "v": cash + q * bars[i]["c"]} for i in range(start, end + 1)]
    equity[-1]["v"] -= trade_costs("sell", q * bars[end]["c"], costs)["total"]
    return {"equity": equity, "metrics": metrics(equity, [{"pnl": equity[-1]["v"] - capital}], len(equity), capital)}


def split_test(bars: list[dict], rules: dict, frac: float = 0.7, **kw) -> dict:
    """In-sample (first part) and out-of-sample (the rest), each run separately."""
    s, e = 0, len(bars) - 1
    cut = s + math.floor((e - s + 1) * frac)
    if cut - s < 30 or e - cut < 30:
        raise R.RuleError("Need at least 30 days on each side of the split")
    a = backtest(bars, rules, start=s, end=cut - 1, **kw)
    b = backtest(bars, rules, start=cut, end=e, **kw)
    return {"split_date": bars[cut]["d"].isoformat(), "in_sample": a["metrics"], "out_of_sample": b["metrics"],
            "in_from": a["from"], "in_to": a["to"], "out_from": b["from"], "out_to": b["to"],
            "hold_in": buy_and_hold(bars, start=s, end=cut - 1, **kw)["metrics"], "hold_out": buy_and_hold(bars, start=cut, end=e, **kw)["metrics"]}


def sensitivity(bars: list[dict], template: str, params: dict, extra: dict | None = None, **kw) -> dict:
    """Re-run a template across a grid of its two parameters."""
    grid = R.TEMPLATES[template]["grid"]
    a, b = list(grid)
    rows, flat = [], []
    for va in grid[a]:
        cells = []
        for vb in grid[b]:
            p = {**params, a: va, b: vb}
            if not R.template_valid(template, p):
                cells.append({b: vb, "skip": True})
                continue
            r = backtest(bars, R.from_template(template, p, **(extra or {})), **kw)["metrics"]
            cell = {b: vb, "total_return": r["total_return"], "cagr": r["cagr"], "max_drawdown": r["max_drawdown"], "trades": r["trades"]}
            cells.append(cell)
            flat.append(cell)
        rows.append({a: va, "cells": cells})
    return {"row_param": a, "col_param": b, "cols": grid[b], "rows": rows, "positive": sum(1 for c in flat if c["total_return"] > 0), "total": len(flat)}
