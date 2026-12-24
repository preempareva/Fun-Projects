"""Paper trading: SIMULATED orders with pretend money. Nothing here can reach a broker.

Order safety:
  - The account row is locked (SELECT ... FOR UPDATE) for the whole order, so two orders from
    the same user are checked one after the other against up-to-date cash and positions.
  - The client order id is unique per user in the database: a retry or a double click returns
    the first order instead of placing a second one.
  - Fills are append-only rows.
"""
from datetime import datetime, timezone

from sqlalchemy import select

from ..context import Ctx
from ..core import costs as K
from ..core import paper as R
from ..core.sample import today_ist
from ..errors import conflict, invalid, not_found
from ..market import service as M
from ..models import PaperAccount, PaperFill, PaperOrder

START_CASH = 1_000_000.0
SIMULATED = "SIMULATED: paper trading with pretend money. No order is sent to any broker."


def account(ctx: Ctx, lock: bool = False) -> PaperAccount:
    q = select(PaperAccount).where(PaperAccount.user_id == ctx.user_id)
    a = ctx.db.scalars(q.with_for_update() if lock else q).first()
    if not a:
        a = PaperAccount(user_id=ctx.user_id, cash=START_CASH, start_cash=START_CASH, risk=dict(R.DEFAULT_RISK))
        ctx.db.add(a)
        ctx.db.flush()
        if lock:
            a = ctx.db.scalars(q.with_for_update()).first()
    return a


def positions(ctx: Ctx) -> dict[str, int]:
    pos: dict[str, int] = {}
    for f in ctx.db.scalars(select(PaperFill).order_by(PaperFill.id)).all():
        pos[f.symbol] = pos.get(f.symbol, 0) + (f.qty if f.side == "buy" else -f.qty)
    return {s: q for s, q in pos.items() if q}


def _price(ctx: Ctx, symbol: str):
    s = M.series(ctx, symbol)
    return (s["bars"][-1]["c"] if s["bars"] else None), s["last_day"], s


def _order_dict(o: PaperOrder) -> dict:
    return {"id": o.id, "client_order_id": o.client_order_id, "symbol": o.symbol, "side": o.side, "qty": o.qty, "order_type": o.order_type,
            "limit_price": o.limit_price, "status": o.status, "checks": o.checks, "reason": o.reason, "data_day": o.data_day.isoformat() if o.data_day else None,
            "source": o.source, "strategy_id": o.strategy_id, "created_at": o.created_at.isoformat() if o.created_at else None,
            "filled_at": o.filled_at.isoformat() if o.filled_at else None, "simulated": True}


def _fill(ctx: Ctx, a: PaperAccount, o: PaperOrder, price: float, day) -> PaperFill | None:
    costs = ctx.settings.get("costs")
    px = R.fill_price(o.side, o.order_type, o.limit_price, price, costs)
    if px is None:
        return None
    value = o.qty * px
    c = K.trade_costs(o.side, value, costs)["total"]
    if o.side == "buy" and value + c > a.cash + 1e-6:
        o.status, o.reason = "rejected", "Not enough cash at fill time"
        return None
    a.cash = round(a.cash + (-(value + c) if o.side == "buy" else value - c), 2)
    f = PaperFill(user_id=ctx.user_id, order_id=o.id, symbol=o.symbol, side=o.side, qty=o.qty, price=px, costs=c, d=day,
                  basis=f"last close ₹{price:,.2f} with {({**K.DEFAULT_COSTS, **(costs or {})})['slippage_bps']:g} bps slippage")
    ctx.db.add(f)
    o.status, o.filled_at = "filled", datetime.now(timezone.utc)
    ctx.db.flush()
    return f


def place(ctx: Ctx, client_order_id: str, symbol: str, side: str, qty: int, order_type: str = "market", limit_price: float | None = None,
          source: str = "manual", strategy_id: int | None = None) -> dict:
    cid = (client_order_id or "").strip()
    if not cid or len(cid) > 80:
        raise invalid("Every order needs a client order id (up to 80 characters)")
    inst = M.instrument(ctx, symbol)
    a = account(ctx, lock=True)
    existing = ctx.db.scalars(select(PaperOrder).where(PaperOrder.client_order_id == cid)).first()
    if existing:
        if (existing.symbol, existing.side, existing.qty, existing.order_type) != (inst.symbol, side, qty, order_type):
            raise conflict("ORDER_ID_REUSED", f"Client order id {cid} was already used for a different order")
        return {"order": _order_dict(existing), "duplicate": True, "simulated": SIMULATED}
    if side not in ("buy", "sell"):
        raise invalid("Side must be buy or sell")
    if order_type not in ("market", "limit"):
        raise invalid("Order type must be market or limit")
    if order_type == "limit" and not (limit_price and limit_price > 0):
        raise invalid("A limit order needs a limit price above 0")
    if inst.kind != "stock":
        raise invalid("An index cannot be traded")
    price, day, s = _price(ctx, inst.symbol)
    pos = positions(ctx)
    price_of = lambda sym: _price(ctx, sym)[0]  # noqa: E731
    eq = R.equity(a.cash, pos, price_of)
    if day and a.day != day:  # the daily loss limit is measured from the account value at the start of the data day
        a.day, a.day_start_equity = day, round(eq, 2)
    checks = R.pre_trade_checks(cash=a.cash, positions=pos, price_of=price_of, risk=a.risk, kill_switch=a.kill_switch, kill_reason=a.kill_reason,
                                side=side, symbol=inst.symbol, qty=qty, order_type=order_type, limit=limit_price, price=price, data_day=day,
                                today=today_ist(), day_start_equity=a.day_start_equity, costs=ctx.settings.get("costs"))
    failed = [c for c in checks if not c["ok"]]
    o = PaperOrder(user_id=ctx.user_id, client_order_id=cid, symbol=inst.symbol, side=side, qty=qty, order_type=order_type, limit_price=limit_price,
                   status="rejected" if failed else "open", checks=checks, reason="; ".join(f"{c['name']}: {c['detail']}" for c in failed),
                   data_day=day, source=source, strategy_id=strategy_id)
    ctx.db.add(o)
    ctx.db.flush()
    fill = _fill(ctx, a, o, price, day) if o.status == "open" else None
    ctx.audit("paper.order", "paper_order", o.id, f"SIMULATED {side} {qty} {inst.symbol}: {o.status}" + (f" ({o.reason})" if o.reason else ""))
    return {"order": _order_dict(o), "duplicate": False, "fill": _fill_dict(fill) if fill else None, "data": M.meta_of(s), "simulated": SIMULATED}


def _fill_dict(f: PaperFill) -> dict:
    return {"id": f.id, "order_id": f.order_id, "symbol": f.symbol, "side": f.side, "qty": f.qty, "price": f.price, "costs": f.costs,
            "d": f.d.isoformat(), "basis": f.basis, "simulated": True}


def process_open(ctx: Ctx) -> list[dict]:
    """Re-check open limit orders against the latest prices. The kill switch freezes them."""
    a = account(ctx, lock=True)
    if a.kill_switch:
        return []
    out = []
    for o in ctx.db.scalars(select(PaperOrder).where(PaperOrder.status == "open").order_by(PaperOrder.id)).all():
        price, day, _ = _price(ctx, o.symbol)
        f = _fill(ctx, a, o, price, day) if price else None
        if f:
            out.append(_fill_dict(f))
            ctx.audit("paper.fill", "paper_order", o.id, f"SIMULATED fill {o.side} {o.qty} {o.symbol} @ {f.price}")
    return out


def cancel(ctx: Ctx, order_id: int) -> dict:
    account(ctx, lock=True)
    o = ctx.db.get(PaperOrder, order_id)
    if not o:
        raise not_found("Order")
    if o.status != "open":
        raise conflict("NOT_OPEN", "Only open orders can be cancelled")
    o.status = "cancelled"
    ctx.audit("paper.cancel", "paper_order", o.id)
    return _order_dict(o)


def set_kill_switch(ctx: Ctx, on: bool, reason: str = "") -> PaperAccount:
    a = account(ctx, lock=True)
    if on and not (reason or "").strip():
        raise invalid("Say why you are stopping (one line), so future you knows")
    a.kill_switch, a.kill_reason = on, (reason or "").strip()[:200] if on else ""
    ctx.audit("paper.kill_switch", "paper_account", ctx.user_id, ("ON: " + a.kill_reason) if on else "OFF")
    return a


def update_risk(ctx: Ctx, changes: dict) -> dict:
    a = account(ctx, lock=True)
    limits = {"max_position_pct": (1, 100), "max_exposure_pct": (1, 100), "daily_loss_pct": (0.1, 50), "stale_days": (0, 30)}
    r = {**R.DEFAULT_RISK, **(a.risk or {})}
    for k, v in changes.items():
        if v is None:
            continue
        if k not in limits:
            raise invalid(f"Unknown limit {k}")
        lo, hi = limits[k]
        if not lo <= float(v) <= hi:
            raise invalid(f"{k.replace('_', ' ')} must be between {lo:g} and {hi:g}")
        r[k] = float(v)
    a.risk = r
    ctx.audit("paper.risk", "paper_account", ctx.user_id, ", ".join(f"{k}={v:g}" for k, v in r.items()))
    return r


def overview(ctx: Ctx) -> dict:
    a = account(ctx)
    pos = positions(ctx)
    rows, invested = [], 0.0
    fills = list(ctx.db.scalars(select(PaperFill).order_by(PaperFill.id)).all())
    for sym, q in pos.items():
        price, day, s = _price(ctx, sym)
        buys = [f for f in fills if f.symbol == sym and f.side == "buy"]
        avg = sum(f.qty * f.price + f.costs for f in buys) / max(1, sum(f.qty for f in buys))
        value = q * (price or 0)
        invested += value
        rows.append({"symbol": sym, "qty": q, "avg_price": avg, "price": price, "value": value, "pnl": value - q * avg, "data": M.meta_of(s)})
    eq = a.cash + invested
    orders = [_order_dict(o) for o in ctx.db.scalars(select(PaperOrder).order_by(PaperOrder.id.desc()).limit(50)).all()]
    return {"cash": a.cash, "start_cash": a.start_cash, "equity": eq, "pnl": eq - a.start_cash, "invested": invested, "positions": rows,
            "orders": orders, "fills": [_fill_dict(f) for f in reversed(fills[-50:])], "kill_switch": a.kill_switch, "kill_reason": a.kill_reason,
            "risk": {**R.DEFAULT_RISK, **(a.risk or {})}, "day": a.day.isoformat() if a.day else None, "day_start_equity": a.day_start_equity,
            "simulated": SIMULATED}


def preview(ctx: Ctx, symbol: str, side: str, qty: int, order_type: str = "market", limit_price: float | None = None) -> list[dict]:
    """The same checks an order would get, without placing it."""
    inst = M.instrument(ctx, symbol)
    a = account(ctx)
    price, day, _ = _price(ctx, inst.symbol)
    pos = positions(ctx)
    price_of = lambda sym: _price(ctx, sym)[0]  # noqa: E731
    ds = a.day_start_equity if a.day == day else None
    return R.pre_trade_checks(cash=a.cash, positions=pos, price_of=price_of, risk=a.risk, kill_switch=a.kill_switch, kill_reason=a.kill_reason,
                              side=side, symbol=inst.symbol, qty=qty, order_type=order_type, limit=limit_price, price=price, data_day=day,
                              today=today_ist(), day_start_equity=ds, costs=ctx.settings.get("costs"))


BROKER = {
    "available": False,
    "title": "Live trading is not available",
    "reasons": [
        "Sending real orders needs a broker's official API, your own API keys and the broker's approval. None is connected.",
        "SEBI's rules for retail algorithmic trading (2025) require broker-approved, registered strategies and audit trails before automated live orders.",
        "A research app should not be able to move real money by a bug or a mistaken click. Paper trading lets you practise with the same checks and no risk.",
    ],
    "what_you_can_do": "Use paper trading (SIMULATED). Place real trades yourself in your broker's own app.",
}
