"""Strategy lab: rules in a safe language, honest backtests, versions, and the Draft > Tested > Paper > Paused lifecycle."""
import math
from datetime import datetime, timezone

from sqlalchemy import select

from ..context import Ctx
from ..core import analysis as A
from ..core import backtest as B
from ..core import rules as R
from ..core.costs import DEFAULT_COSTS
from ..errors import conflict, invalid, not_found
from ..market import service as M
from ..models import Strategy, StrategyVersion
from . import paper as P

LIFECYCLE = {"Draft": ["Tested"], "Tested": ["Paper", "Draft"], "Paper": ["Paused"], "Paused": ["Paper", "Draft"]}
TIMING = ("Rules are checked on each day's close; the trade fills at the next day's open, worse by slippage. "
          "Charges (brokerage, STT, exchange, SEBI, stamp duty, GST) are paid on both sides. Past results do not predict future returns.")


def _clean_rules(rules: dict) -> dict:
    r = {"entry": [str(x).strip() for x in rules.get("entry") or [] if str(x).strip()],
         "exit": [str(x).strip() for x in rules.get("exit") or [] if str(x).strip()],
         "stop_loss_pct": rules.get("stop_loss_pct") or None, "take_profit_pct": rules.get("take_profit_pct") or None,
         "position_pct": rules.get("position_pct") or 100.0, "template": rules.get("template"), "params": rules.get("params") or {}}
    errs = R.validate(r)
    if errs:
        raise invalid(errs[0], errs)
    return r


def _current(ctx: Ctx, st: Strategy) -> StrategyVersion:
    return ctx.db.scalars(select(StrategyVersion).where(StrategyVersion.strategy_id == st.id, StrategyVersion.version == st.version)).one()


def _get(ctx: Ctx, sid: int) -> Strategy:
    st = ctx.db.get(Strategy, sid)
    if not st:
        raise not_found("Strategy")
    return st


def view(ctx: Ctx, st: Strategy, full: bool = True) -> dict:
    v = _current(ctx, st)
    out = {"id": st.id, "name": st.name, "symbol": st.symbol, "status": st.status, "version": st.version, "rules": v.rules,
           "plain": rule_text(v.rules), "has_results": v.results is not None, "has_split": bool(v.results and v.results.get("split")),
           "next": LIFECYCLE.get(st.status, []), "updated_at": st.updated_at.isoformat() if st.updated_at else None}
    if v.results:
        out["headline"] = {k: v.results["metrics"].get(k) for k in ("total_return", "cagr", "max_drawdown", "trades")}
        out["verdict"] = A.backtest_verdict(v.results["metrics"], (v.results.get("hold") or {}).get("metrics"), st.symbol)
    if full:
        out["results"] = v.results
        out["versions"] = [{"version": x.version, "rules": x.rules, "plain": rule_text(x.rules), "created_at": x.created_at.isoformat(),
                            "headline": {k: x.results["metrics"].get(k) for k in ("total_return", "max_drawdown", "trades")} if x.results else None}
                           for x in ctx.db.scalars(select(StrategyVersion).where(StrategyVersion.strategy_id == st.id).order_by(StrategyVersion.version.desc())).all()]
        out["timing"] = TIMING
    return out


def rule_text(r: dict) -> str:
    parts = ["Buy when " + " AND ".join(r.get("entry") or [])]
    ex = list(r.get("exit") or [])
    if r.get("stop_loss_pct"):
        ex.append(f"price falls {r['stop_loss_pct']:g}% below the buy price (stop loss)")
    if r.get("take_profit_pct"):
        ex.append(f"price rises {r['take_profit_pct']:g}% above the buy price (target)")
    parts.append("sell when " + " OR ".join(ex))
    parts.append(f"use {r.get('position_pct') or 100:g}% of the money per trade")
    return "; ".join(parts) + "."


def listing(ctx: Ctx) -> list[dict]:
    return [view(ctx, s, full=False) for s in ctx.db.scalars(select(Strategy).order_by(Strategy.id)).all()]


def create(ctx: Ctx, name: str, symbol: str, rules: dict | None = None, template: str | None = None, params: dict | None = None) -> Strategy:
    inst = M.instrument(ctx, symbol)
    if inst.kind != "stock":
        raise invalid("Pick a stock, not an index")
    if not (name or "").strip():
        raise invalid("Give the strategy a name")
    if template:
        try:
            if not R.template_valid(template, {**R.TEMPLATES[template]["params"], **(params or {})}):
                raise invalid("Those settings do not make sense together (for example the short average must be shorter than the long one)")
            rules = R.from_template(template, params)
        except (KeyError, R.RuleError):
            raise invalid("Unknown template")
    r = _clean_rules(rules or {})
    st = Strategy(user_id=ctx.user_id, name=name.strip()[:120], symbol=inst.symbol, status="Draft", version=1)
    ctx.db.add(st)
    ctx.db.flush()
    ctx.db.add(StrategyVersion(user_id=ctx.user_id, strategy_id=st.id, version=1, rules=r))
    ctx.db.flush()
    ctx.audit("strategy.create", "strategy", st.id, f"{st.name} on {st.symbol}: {rule_text(r)}")
    return st


def new_version(ctx: Ctx, sid: int, rules: dict) -> Strategy:
    """Editing rules never overwrites: it adds a version and sends the strategy back to Draft."""
    st = _get(ctx, sid)
    r = _clean_rules(rules)
    if r == _current(ctx, st).rules:
        raise conflict("NO_CHANGE", "These are the same rules as the current version")
    st.version += 1
    st.status = "Draft"
    ctx.db.add(StrategyVersion(user_id=ctx.user_id, strategy_id=st.id, version=st.version, rules=r))
    ctx.db.flush()
    ctx.audit("strategy.version", "strategy", st.id, f"v{st.version}: {rule_text(r)}")
    return st


def _thin(points: list[dict], n: int = 260) -> list[dict]:
    step = max(1, math.ceil(len(points) / n))
    out = [p for i, p in enumerate(points) if i % step == 0]
    if out[-1] is not points[-1]:
        out.append(points[-1])
    return [{"d": p["d"].isoformat(), "v": round(p["v"], 2)} for p in out]


def run(ctx: Ctx, sid: int, capital: float = 100000.0) -> dict:
    st = _get(ctx, sid)
    v = _current(ctx, st)
    s = M.series(ctx, st.symbol)
    bars, costs = s["bars"], ctx.settings.get("costs") or {}
    if len(bars) < 120:
        raise invalid(f"Need at least 120 days of prices for {st.symbol}; there are {len(bars)}")
    try:
        full = B.backtest(bars, v.rules, capital=capital, costs=costs)
        hold = B.buy_and_hold(bars, capital=capital, costs=costs)
        split = B.split_test(bars, v.rules, capital=capital, costs=costs)
        sens = B.sensitivity(bars, v.rules["template"], v.rules["params"], {k: v.rules[k] for k in ("stop_loss_pct", "take_profit_pct", "position_pct")},
                             capital=capital, costs=costs) if v.rules.get("template") in R.TEMPLATES else None
    except R.RuleError as e:
        raise invalid(str(e))
    results = {"ran_at": datetime.now(timezone.utc).isoformat(), "capital": capital, "metrics": full["metrics"], "trades": full["trades"][-100:],
               "trade_count": len(full["trades"]), "equity": _thin(full["equity"]), "hold": {"metrics": hold["metrics"], "equity": _thin(hold["equity"])},
               "split": split, "sensitivity": sens, "pending_at_end": full["pending_at_end"], "from": full["from"], "to": full["to"],
               "costs": {**DEFAULT_COSTS, **costs}, "data": M.meta_of(s), "timing": TIMING}
    v.results = results
    st.updated_at = datetime.now(timezone.utc)
    ctx.audit("strategy.backtest", "strategy", st.id, f"v{v.version}: return {full['metrics']['total_return'] * 100:.1f}%, {len(full['trades'])} trades"
              + (" [SAMPLE data]" if s["sample"] else ""))
    return view(ctx, st)


def move(ctx: Ctx, sid: int, to: str) -> Strategy:
    st = _get(ctx, sid)
    if to not in LIFECYCLE.get(st.status, []):
        raise conflict("BAD_MOVE", f"A {st.status} strategy cannot move to {to}")
    v = _current(ctx, st)
    if to == "Tested" and not v.results:
        raise conflict("NEEDS_BACKTEST", "Run a backtest on this version first")
    if to == "Paper" and not (v.results and v.results.get("split")):
        raise conflict("NEEDS_SPLIT", "Run the out-of-sample check on this version before paper trading")
    old, st.status = st.status, to
    ctx.audit("strategy.move", "strategy", st.id, f"v{st.version}: {old} to {to}")
    return st


def paper_check(ctx: Ctx, sid: int) -> dict:
    """For a strategy in Paper: check the rules on the latest close and place a SIMULATED order if they say so."""
    st = _get(ctx, sid)
    if st.status != "Paper":
        raise conflict("NOT_PAPER", "Only a strategy in the Paper stage places paper orders")
    v = _current(ctx, st)
    s = M.series(ctx, st.symbol)
    bars = s["bars"]
    i = len(bars) - 1
    series = R.Series(bars)
    held = P.positions(ctx).get(st.symbol, 0)
    day = bars[i]["d"].isoformat()
    entry = all(c.test(i) for c in R.compile_all(bars, v.rules["entry"], series))
    exits = [c.cond.text for c in R.compile_all(bars, v.rules["exit"], series) if c.test(i)]
    base = {"day": day, "data": M.meta_of(s), "held": held}
    if not held and entry:
        ov = P.overview(ctx)
        pct = min(v.rules.get("position_pct") or 100, ov["risk"]["max_position_pct"])
        qty = math.floor(ov["equity"] * pct / 100 / bars[i]["c"])
        if qty < 1:
            return {**base, "action": "none", "text": "Entry rules are met but the position would be under one share."}
        r = P.place(ctx, f"st{st.id}-v{v.version}-{st.symbol}-{day}-buy", st.symbol, "buy", qty, source="strategy", strategy_id=st.id)
        return {**base, "action": "buy", "text": f"Entry rules met on {day}: SIMULATED buy of {qty} {st.symbol}", **r}
    if held and exits:
        r = P.place(ctx, f"st{st.id}-v{v.version}-{st.symbol}-{day}-sell", st.symbol, "sell", held, source="strategy", strategy_id=st.id)
        return {**base, "action": "sell", "text": f"Exit rule met on {day} ({exits[0]}): SIMULATED sell of {held} {st.symbol}", **r}
    return {**base, "action": "none", "text": f"No rule fired on {day}. " + ("Holding; no exit rule met." if held else "Not holding; entry rules not all met.")}


def templates() -> dict:
    return {"templates": R.TEMPLATES, "functions": R.FUNCS, "fields": list(R.FIELDS), "ops": list(R.OPS), "max_rules": R.MAX_RULES}
