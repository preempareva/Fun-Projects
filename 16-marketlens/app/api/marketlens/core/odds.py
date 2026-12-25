"""Odds simulator: replays a trade plan thousands of times from the stock's own past daily moves.

Adapted from the Time Machine in india-day-trader-skill (MIT, https://github.com/niftytrader36/india-day-trader-skill),
itself from Jake Schincariol's day-trader-skill (MIT). The source replays one intraday session from
5-minute bars; MarketLens works on daily bars, so this replays the next `horizon` trading days instead.

How it works, and what it cannot know:
- Each simulated day copies a real past day's open, high, low and close as moves from the previous close,
  drawn in blocks of consecutive days so calm and wild spells stay together (a block bootstrap).
- A day that gaps through the stop fills at the open; a day that touches both the stop and the target is
  counted as a stop, because daily bars cannot say which came first (the same cautious rule as the backtester).
- "History" re-runs the same stop and target distances from every past close with enough days after it.
- It describes past price behaviour only. It knows nothing about news, results or the market's mood, and
  it is not a forecast or advice.
"""
import random
import statistics

from .costs import trade_costs

MIN_BARS = 60


def _moves(bars: list[dict]) -> list[tuple[float, float, float, float]]:
    out = []
    for prev, b in zip(bars, bars[1:]):
        pc = prev["c"]
        if pc and pc > 0 and min(b["o"], b["h"], b["l"], b["c"]) > 0:
            out.append((b["o"] / pc, b["h"] / pc, b["l"] / pc, b["c"] / pc))
    return out


def _walk(entry: float, stop: float, target: float, days) -> tuple[str, float, int]:
    """Follow one path of (open, high, low, close) ratios. Returns (outcome, exit price, day number)."""
    p = entry
    n = 0
    for n, (ro, rh, rl, rc) in enumerate(days, start=1):
        o, h, l, c = p * ro, p * rh, p * rl, p * rc
        if o <= stop:
            return "stop", o, n            # gapped through the stop: fills at the open
        if o >= target:
            return "target", target, n    # a sell limit at the target fills at the target or better
        if l <= stop:
            return "stop", stop, n         # also when the target was touched the same day (cautious)
        if h >= target:
            return "target", target, n
        p = c
    return "neither", p, n


def simulate(bars: list[dict], entry: float, stop: float, target: float, horizon: int = 20, runs: int = 10000,
             seed: int = 19, lookback: int = 250, block: int = 5, qty: int | None = None, costs: dict | None = None) -> dict:
    if not (entry > 0 and 0 < stop < entry):
        raise ValueError("For a buy, the stop loss must be below the entry price")
    if not target > entry:
        raise ValueError("For a buy, the target must be above the entry price")
    if not 1 <= horizon <= 60:
        raise ValueError("Days to hold must be between 1 and 60")
    if not 100 <= runs <= 20000:
        raise ValueError("Runs must be between 100 and 20,000")
    recent = bars[-(lookback + 1):]
    moves = _moves(recent)
    if len(moves) < MIN_BARS:
        raise ValueError(f"Needs at least {MIN_BARS} days of prices; this stock has {len(moves)}")

    risk = entry - stop
    qty = qty if qty and qty > 0 else max(1, int(100000 // entry))  # charges are per position, so size matters
    cost = trade_costs("buy", qty * entry, costs)["total"]

    def r_of(px: float) -> tuple[float, float]:
        gross = (px - entry) / risk
        net = gross - (cost + trade_costs("sell", qty * px, costs)["total"]) / (qty * risk)
        return gross, net

    rng = random.Random(seed)
    counts = {"target": 0, "stop": 0, "neither": 0}
    gross_rs, net_rs, days_to_exit = [], [], []
    n_moves = len(moves)
    for _ in range(runs):
        path = []
        while len(path) < horizon:
            start = rng.randrange(n_moves)
            path.extend(moves[start:start + block])
        outcome, px, n = _walk(entry, stop, target, path[:horizon])
        counts[outcome] += 1
        g, nt = r_of(px)
        gross_rs.append(g)
        net_rs.append(nt)
        if outcome != "neither":
            days_to_exit.append(n)

    # history: the same distances from every past close that has `horizon` days after it
    stop_pct, target_pct = stop / entry, target / entry
    hist = {"target": 0, "stop": 0, "neither": 0}
    hist_r = []
    for i in range(len(moves) - horizon + 1):
        ref = recent[i]["c"]
        outcome, px, _ = _walk(ref, ref * stop_pct, ref * target_pct, moves[i:i + horizon])
        hist[outcome] += 1
        hist_r.append((px / ref - 1) / (1 - stop_pct))
    hist_n = sum(hist.values())

    pct = lambda k: counts[k] / runs
    q = statistics.quantiles(gross_rs, n=20)  # 5% steps
    avg_g, avg_n = statistics.fmean(gross_rs), statistics.fmean(net_rs)
    first = "target" if counts["target"] > counts["stop"] else "stop" if counts["stop"] > counts["target"] else "neither"
    verdict = (f"In {runs:,} replays of the next {horizon} trading days, the "
               + {"target": "target came first more often than the stop",
                  "stop": "stop came first more often than the target",
                  "neither": "target and the stop came first equally often"}[first]
               + f" ({pct('target'):.0%} against {pct('stop'):.0%}; {pct('neither'):.0%} hit neither). "
               + f"The average result was {avg_g:+.2f}R before charges and {avg_n:+.2f}R after them.")
    if avg_g > 0 >= avg_n:
        verdict += " Charges turn a small edge negative."
    return {
        "runs": runs, "horizon": horizon, "seed": seed, "days_used": n_moves, "block": block, "qty": qty,
        "reward_to_risk": (target - entry) / risk,
        "p_target": pct("target"), "p_stop": pct("stop"), "p_neither": pct("neither"),
        "avg_r_gross": avg_g, "avg_r_net": avg_n,
        "r_percentiles": {"p5": q[0], "p25": q[4], "p50": q[9], "p75": q[14], "p95": q[18]},
        "median_days_to_exit": statistics.median(days_to_exit) if days_to_exit else None,
        "history": {"starts": hist_n, "target": hist["target"], "stop": hist["stop"], "neither": hist["neither"],
                    "avg_r_gross": statistics.fmean(hist_r) if hist_r else None},
        "charges_round_trip_at_stop": round(cost + trade_costs("sell", qty * stop, costs)["total"], 2),
        "verdict": verdict,
        "limits": ["Replays past daily moves of this stock; it knows nothing about news, results or the wider market.",
                   "When the stop and the target are both touched on one day, it counts a stop (daily bars cannot tell which came first).",
                   "A description of past behaviour, not a forecast and not advice."],
    }
