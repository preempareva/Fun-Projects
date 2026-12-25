"""Approximate charges for delivery equity trades on NSE, and position sizing.

These are estimates for planning and backtests. Rates differ by broker and change over time;
the user can edit every rate in Settings.
"""
import math

DEFAULT_COSTS = {
    "brokerage_pct": 0.03, "brokerage_max": 20.0,  # % of value, capped per order
    "stt_pct": 0.1,                                 # delivery: buy and sell
    "exchange_pct": 0.00297,                        # exchange transaction charge
    "sebi_per_crore": 10.0,
    "stamp_buy_pct": 0.015,                         # buy side only
    "gst_pct": 18.0,                                # on brokerage + exchange + SEBI
    "slippage_bps": 5.0,                            # 0.05% worse than the reference price
}


def trade_costs(side: str, value: float, cfg: dict | None = None) -> dict:
    c = {**DEFAULT_COSTS, **(cfg or {})}
    brokerage = min(value * c["brokerage_pct"] / 100, c["brokerage_max"])
    # delivery STT is on both sides; intraday STT only on the sell (stt_side="sell")
    stt = value * c["stt_pct"] / 100 if c.get("stt_side", "both") in ("both", side) else 0.0
    exchange = value * c["exchange_pct"] / 100
    sebi = value * c["sebi_per_crore"] / 1e7
    stamp = value * c["stamp_buy_pct"] / 100 if side == "buy" else 0.0
    gst = (brokerage + exchange + sebi) * c["gst_pct"] / 100
    total = brokerage + stt + exchange + sebi + stamp + gst
    return {"brokerage": brokerage, "stt": stt, "exchange": exchange, "sebi": sebi, "stamp": stamp, "gst": gst, "total": round(total, 2)}


def slipped(price: float, side: str, cfg: dict | None = None) -> float:
    bps = {**DEFAULT_COSTS, **(cfg or {})}["slippage_bps"]
    return price * (1 + (1 if side == "buy" else -1) * bps / 1e4)


def position_size(capital: float, risk_pct: float, entry: float, stop: float, target: float | None = None,
                  max_position_pct: float = 100.0, costs: dict | None = None) -> dict:
    """Long only: shares so that a stop-out loses about risk_pct of capital, capped by max_position_pct."""
    if not capital > 0:
        raise ValueError("Capital must be above 0")
    if not entry > 0:
        raise ValueError("Entry price must be above 0")
    if not (stop > 0 and stop < entry):
        raise ValueError("For a buy, the stop loss must be below the entry price")
    if not 0 < risk_pct <= 10:
        raise ValueError("Risk per trade must be between 0 and 10% of capital")
    budget, per_share = capital * risk_pct / 100, entry - stop
    by_risk, by_cap = math.floor(budget / per_share), math.floor(capital * max_position_pct / 100 / entry)
    qty = max(0, min(by_risk, by_cap))
    value = qty * entry
    cin = trade_costs("buy", value, costs)["total"] if qty else 0.0
    cout = trade_costs("sell", qty * stop, costs)["total"] if qty else 0.0
    out = {"qty": qty, "value": value, "capped_by": "position cap" if by_cap < by_risk else "risk", "risk_budget": budget,
           "loss_at_stop": qty * per_share + cin + cout, "loss_at_stop_pct": (qty * per_share + cin + cout) / capital,
           "loss_if_gap": qty * per_share * 2 + cin + cout, "position_pct": value / capital, "stop_pct": per_share / entry,
           "reward_to_risk": None, "gain_at_target": None}
    if target is not None:
        if not target > entry:
            raise ValueError("For a buy, the target must be above the entry price")
        out["reward_to_risk"] = (target - entry) / per_share
        out["gain_at_target"] = qty * (target - entry) - cin - (trade_costs("sell", qty * target, costs)["total"] if qty else 0.0)
    return out
