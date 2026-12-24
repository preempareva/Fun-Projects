"""The strategy rule language: parsed into data, evaluated by lookups. Never executed as code.

One condition:  operand OP operand
  operand = number | close | open | high | low | volume | NAME(n)
  NAME    = sma | ema | rsi | highest | lowest | change | avgvolume
  OP      = > | < | >= | <= | crosses above | crosses below
"""
import re
from dataclasses import dataclass

from . import indicators as ind

FUNCS = {"sma": "Simple moving average of closes", "ema": "Exponential moving average of closes", "rsi": "Relative strength index",
         "highest": "Highest high of the previous n days", "lowest": "Lowest low of the previous n days",
         "change": "Change in % over n days", "avgvolume": "Average volume of n days"}
FIELDS = ("close", "open", "high", "low", "volume")
OPS = ("crosses above", "crosses below", ">=", "<=", ">", "<")
MAX_RULES = 8


class RuleError(ValueError):
    pass


@dataclass(frozen=True)
class Operand:
    kind: str  # num | field | fn
    name: str = ""
    n: int = 0
    value: float = 0.0

    @property
    def text(self) -> str:
        return f"{self.value:g}" if self.kind == "num" else self.name if self.kind == "field" else f"{self.name}({self.n})"


@dataclass(frozen=True)
class Condition:
    left: Operand
    op: str
    right: Operand

    @property
    def text(self) -> str:
        return f"{self.left.text} {self.op} {self.right.text}"


def parse_operand(s: str) -> Operand:
    t = s.strip().lower()
    if re.fullmatch(r"-?\d+(\.\d+)?", t):
        return Operand("num", value=float(t))
    if t in FIELDS:
        return Operand("field", name=t)
    m = re.fullmatch(r"([a-z]+)\s*\(\s*(\d+)\s*\)", t)
    if m:
        if m[1] not in FUNCS:
            raise RuleError(f'Unknown indicator "{m[1]}". Use one of: {", ".join(FUNCS)}')
        n = int(m[2])
        if not 1 <= n <= 400:
            raise RuleError(f"{m[1]}({n}): the period must be 1 to 400 days")
        return Operand("fn", name=m[1], n=n)
    raise RuleError(f'Not understood: "{s.strip()}". Examples: close, sma(50), rsi(14), 30')


def parse_condition(text: str) -> Condition:
    t = re.sub(r"\s+", " ", str(text or "").strip())
    if not t:
        raise RuleError("Empty rule")
    if len(t) > 120:
        raise RuleError("Rule too long")
    low = t.lower()
    for op in OPS:
        i = low.find(op)
        if i > 0:
            left, right = parse_operand(t[:i]), parse_operand(t[i + len(op):])
            if left.kind == "num" and right.kind == "num":
                raise RuleError("Compare a price or indicator, not two numbers")
            return Condition(left, op, right)
    raise RuleError(f'Missing a comparison in "{t}". Use >, <, >=, <=, crosses above or crosses below')


def validate(rules: dict) -> list[str]:
    errors: list[str] = []
    entry, exit_ = rules.get("entry") or [], rules.get("exit") or []
    if not entry:
        errors.append("Add at least one entry rule")
    sl, tp, pos = rules.get("stop_loss_pct"), rules.get("take_profit_pct"), rules.get("position_pct", 100)
    if not exit_ and not (sl and sl > 0) and not (tp and tp > 0):
        errors.append("Add an exit rule, a stop loss or a target")
    if len(entry) + len(exit_) > MAX_RULES:
        errors.append(f"At most {MAX_RULES} rules in total")
    for t in [*entry, *exit_]:
        try:
            parse_condition(t)
        except RuleError as e:
            errors.append(str(e))
    if sl is not None and not 0 < sl < 50:
        errors.append("Stop loss must be between 0 and 50%")
    if tp is not None and not 0 < tp <= 500:
        errors.append("Target must be between 0 and 500%")
    if pos is not None and not 0 < pos <= 100:
        errors.append("Position size must be 1 to 100% of the money")
    return errors


class Series:
    """Indicator series for one bar list, built once per operand."""

    def __init__(self, bars: list[dict]):
        self.bars, self.cache, self.closes = bars, {}, [b["c"] for b in bars]

    def of(self, o: Operand) -> list[float] | None:
        if o.kind == "num":
            return None
        if o.text in self.cache:
            return self.cache[o.text]
        b = self.bars
        if o.kind == "field":
            key = {"close": "c", "open": "o", "high": "h", "low": "l", "volume": "v"}[o.name]
            s = [float(x[key]) for x in b]
        elif o.name == "sma":
            s = ind.sma(self.closes, o.n)
        elif o.name == "ema":
            s = ind.ema(self.closes, o.n)
        elif o.name == "rsi":
            s = ind.rsi(self.closes, o.n)
        elif o.name == "highest":
            s = ind.highest_prev([x["h"] for x in b], o.n)
        elif o.name == "lowest":
            s = ind.lowest_prev([x["l"] for x in b], o.n)
        elif o.name == "change":
            s = ind.change_pct(self.closes, o.n)
        else:
            s = ind.sma([float(x["v"]) for x in b], o.n)
        self.cache[o.text] = s
        return s


class Compiled:
    def __init__(self, cond: Condition, series: Series):
        self.cond, self.L, self.R = cond, series.of(cond.left), series.of(cond.right)

    def _at(self, o: Operand, s, i):
        return o.value if o.kind == "num" else s[i]

    def values(self, i: int) -> tuple[float, float]:
        return self._at(self.cond.left, self.L, i), self._at(self.cond.right, self.R, i)

    def test(self, i: int) -> bool:
        a, b = self.values(i)
        if not (ind.finite(a) and ind.finite(b)):
            return False
        op = self.cond.op
        if op == ">":
            return a > b
        if op == "<":
            return a < b
        if op == ">=":
            return a >= b
        if op == "<=":
            return a <= b
        if i < 1:
            return False
        pa, pb = self.values(i - 1)
        if not (ind.finite(pa) and ind.finite(pb)):
            return False
        return (pa <= pb and a > b) if op == "crosses above" else (pa >= pb and a < b)


def compile_all(bars: list[dict], texts: list[str], series: Series | None = None) -> list[Compiled]:
    s = series or Series(bars)
    return [Compiled(parse_condition(t), s) for t in texts]


TEMPLATES = {
    "ma_cross": {"name": "Moving-average crossover", "params": {"fast": 20, "slow": 50},
                 "grid": {"fast": [10, 20, 30, 50], "slow": [50, 100, 150, 200]},
                 "plain": "Buy when the short average crosses above the long average; sell when it crosses back below."},
    "breakout": {"name": "Breakout", "params": {"entry_days": 20, "exit_days": 10},
                 "grid": {"entry_days": [10, 20, 40, 55], "exit_days": [5, 10, 20]},
                 "plain": "Buy when the close beats the highest high of the last N days; sell below the lowest low of the last M days."},
    "rsi_revert": {"name": "RSI mean reversion", "params": {"buy_below": 30, "sell_above": 55},
                   "grid": {"buy_below": [20, 25, 30, 35], "sell_above": [50, 55, 60, 70]},
                   "plain": "Buy when RSI(14) falls below a low level; sell when it recovers above a higher level."},
}


def template_valid(key: str, p: dict) -> bool:
    if key == "ma_cross":
        return p["fast"] < p["slow"]
    if key == "rsi_revert":
        return p["buy_below"] < p["sell_above"]
    return True


def from_template(key: str, params: dict | None = None, **extra) -> dict:
    if key not in TEMPLATES:
        raise RuleError("Unknown template")
    p = {**TEMPLATES[key]["params"], **(params or {})}
    p = {k: int(v) for k, v in p.items()}
    if key == "ma_cross":
        entry, exit_ = [f"sma({p['fast']}) crosses above sma({p['slow']})"], [f"sma({p['fast']}) crosses below sma({p['slow']})"]
    elif key == "breakout":
        entry, exit_ = [f"close > highest({p['entry_days']})"], [f"close < lowest({p['exit_days']})"]
    else:
        entry, exit_ = [f"rsi(14) < {p['buy_below']}"], [f"rsi(14) > {p['sell_above']}"]
    out = {"template": key, "params": p, "entry": entry, "exit": exit_, "stop_loss_pct": 8.0, "take_profit_pct": None, "position_pct": 100.0}
    out.update({k: v for k, v in extra.items()})
    return out
