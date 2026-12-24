"""The risk engine for SIMULATED (paper) orders. Pure functions: the service stores the result.

Every check is recorded on the order, passed or not, so a rejection always says why.
"""
from datetime import date

from .costs import slipped, trade_costs

DEFAULT_RISK = {"max_position_pct": 20.0, "max_exposure_pct": 90.0, "daily_loss_pct": 3.0, "stale_days": 4}


def equity(cash: float, positions: dict[str, int], price_of) -> float:
    return cash + sum(q * (price_of(s) or 0) for s, q in positions.items())


def pre_trade_checks(*, cash: float, positions: dict[str, int], price_of, risk: dict, kill_switch: bool, kill_reason: str,
                     side: str, symbol: str, qty: int, order_type: str, limit: float | None, price: float | None,
                     data_day: date | None, today: date, day_start_equity: float | None, costs: dict | None = None) -> list[dict]:
    r = {**DEFAULT_RISK, **(risk or {})}
    checks: list[dict] = []

    def add(name: str, ok: bool, detail: str):
        checks.append({"name": name, "ok": bool(ok), "detail": detail})

    add("Kill switch off", not kill_switch, f"Kill switch is ON{f' ({kill_reason})' if kill_reason else ''}: no new orders" if kill_switch else "new orders allowed")
    if price is None or data_day is None:
        add("Price available", False, f"no price for {symbol}")
        return checks
    age = (today - data_day).days
    add("Price data is fresh", age <= r["stale_days"], f"last price from {data_day.isoformat()} ({age} day{'s' if age != 1 else ''} old, limit {r['stale_days']:g})")
    add("Whole number of shares", isinstance(qty, int) and qty > 0, f"qty {qty}")
    px = min(limit, price) if order_type == "limit" and limit else price
    held = positions.get(symbol, 0)
    eq = equity(cash, positions, price_of)
    if side == "buy":
        value = qty * slipped(px, "buy", costs)
        need = value + trade_costs("buy", value, costs)["total"]
        add("Enough cash", need <= cash + 1e-6, f"needs ₹{need:,.2f}, cash ₹{cash:,.2f}")
        after = (held + qty) * px
        add("Position cap", eq > 0 and after <= eq * r["max_position_pct"] / 100 + 1e-6,
            f"{symbol} would be {after / eq * 100 if eq else 0:.1f}% of the account (cap {r['max_position_pct']:g}%)")
        exposure = sum(q * (price_of(s) or 0) for s, q in positions.items()) + qty * px
        add("Total exposure cap", eq > 0 and exposure <= eq * r["max_exposure_pct"] / 100 + 1e-6,
            f"invested would be {exposure / eq * 100 if eq else 0:.1f}% (cap {r['max_exposure_pct']:g}%)")
        ds = day_start_equity or eq
        day = (eq - ds) / ds if ds else 0
        add("Daily loss limit", day > -r["daily_loss_pct"] / 100, f"today {0.0 if abs(day) < 0.00005 else day * 100:+.2f}% (limit -{r['daily_loss_pct']:g}%)")
    else:
        add("Have the shares", 0 < qty <= held, f"holding {held}")
    return checks


def fill_price(side: str, order_type: str, limit: float | None, price: float, costs: dict | None = None) -> float | None:
    """Market orders fill at the last close, worse by slippage. Limit orders wait until the close crosses the limit."""
    if order_type == "limit" and limit is not None and (price > limit if side == "buy" else price < limit):
        return None
    return round(slipped(price, side, costs), 2)
