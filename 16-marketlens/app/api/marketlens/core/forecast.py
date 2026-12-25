"""A small, honest forecaster for the market watcher. It never trades; it only makes calls and gets graded.

Three questions are asked of every stock at each close:
  up1   will the next close be higher than this one?
  up5   will the close 5 trading days later be higher?
  big5  will any of the next 5 closes be at least 5% higher?

Features at a close use only that close and earlier bars (see `features`), and a label needs bars after it,
so a row whose answer is not known yet is never trained on. The model is logistic regression on standardised
features with an L2 penalty: its output is a probability, which is the confidence shown on screen. It is
retrained from scratch on every run with all the history it has, so each day's new answers become training data.

`walk_forward` holds out the most recent days (and drops training rows whose answer falls inside them) to give a
backtest; the real measure is the live record of calls made before the outcome was known.
"""
import math
from datetime import date

import numpy as np

from .indicators import rsi

FEATURES = ["ret_1d", "ret_5d", "ret_20d", "rsi_14", "vs_sma20", "vs_sma50", "volume_vs_20d", "vs_52w_high",
            "day_range", "volatility_20d", "nifty_ret_1d", "nifty_ret_5d"]
LABELS = {"ret_1d": "1-day move", "ret_5d": "5-day move", "ret_20d": "20-day move", "rsi_14": "RSI (14)",
          "vs_sma20": "distance from the 20-day average", "vs_sma50": "distance from the 50-day average",
          "volume_vs_20d": "volume against its 20-day average", "vs_52w_high": "distance below the 52-week high",
          "day_range": "the day's high-low range", "volatility_20d": "20-day volatility",
          "nifty_ret_1d": "Nifty 50's 1-day move", "nifty_ret_5d": "Nifty 50's 5-day move"}
TARGETS = {"up1": 1, "up5": 5, "big5": 5}
QUESTIONS = {"up1": "Higher at the next close?", "up5": "Higher 5 trading days later?", "big5": "A close 5%+ higher within 5 trading days?"}
BIG = 0.05
MIN_HISTORY = 60  # bars before the first usable row (the 50-day average needs 50)
MODEL = "logit-v1"


def _roll_mean(a: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(a), np.nan)
    if len(a) >= n:
        c = np.cumsum(np.insert(a, 0, 0.0))
        out[n - 1:] = (c[n:] - c[:-n]) / n
    return out


def _shift_ret(c: np.ndarray, n: int) -> np.ndarray:
    out = np.full(len(c), np.nan)
    out[n:] = c[n:] / c[:-n] - 1
    return out


def features(bars: list[dict], index_close: dict[date, float] | None = None) -> tuple[list[date], np.ndarray, np.ndarray]:
    """(dates, X, closes) for one stock. Row i uses bars 0..i only; rows before MIN_HISTORY are NaN."""
    n = len(bars)
    d = [b["d"] for b in bars]
    c = np.array([b["c"] for b in bars], float)
    h = np.array([b["h"] for b in bars], float)
    lo = np.array([b["l"] for b in bars], float)
    v = np.array([b.get("v") or 0 for b in bars], float)
    r1 = _shift_ret(c, 1)
    sma20, sma50 = _roll_mean(c, 20), _roll_mean(c, 50)
    prev_vol = np.full(n, np.nan)
    prev_vol[1:] = _roll_mean(v, 20)[:-1]  # average of the 20 days BEFORE today
    with np.errstate(divide="ignore", invalid="ignore"):
        vol_ratio = np.where((prev_vol > 0) & (v > 0), np.log(v / prev_vol), 0.0)
    hi = np.array([c[max(0, i - 251):i + 1].max() for i in range(n)])
    sd = np.full(n, np.nan)
    for i in range(20, n):
        sd[i] = np.std(r1[i - 19:i + 1])
    idx = np.array([np.nan if not index_close else index_close.get(x, np.nan) for x in d], float)
    if index_close:  # carry the index's last level over a day it did not trade
        for i in range(1, n):
            if np.isnan(idx[i]):
                idx[i] = idx[i - 1]
    i1 = _shift_ret(idx, 1) if index_close else np.zeros(n)
    i5 = _shift_ret(idx, 5) if index_close else np.zeros(n)
    X = np.column_stack([r1, _shift_ret(c, 5), _shift_ret(c, 20), np.array(rsi(c.tolist(), 14)) / 100 - 0.5,
                         c / sma20 - 1, c / sma50 - 1, vol_ratio, c / hi - 1, (h - lo) / c, sd,
                         np.nan_to_num(i1), np.nan_to_num(i5)])
    X[:MIN_HISTORY] = np.nan
    return d, X, c


def outcome(closes: np.ndarray | list[float], i: int, target: str) -> bool | None:
    """The answer for the row at i, or None while it is not known yet."""
    h = TARGETS[target]
    if i + h >= len(closes):
        return None
    if target == "big5":
        return bool(max(closes[i + 1:i + h + 1]) >= closes[i] * (1 + BIG))
    return bool(closes[i + h] > closes[i])


def dataset(series: list[tuple[list[date], np.ndarray, np.ndarray]], target: str):
    """Stacked rows with known answers: (X, y, row dates, answer dates)."""
    xs, ys, ds, ends = [], [], [], []
    h = TARGETS[target]
    for d, X, c in series:
        ok = ~np.isnan(X).any(axis=1)
        for i in np.nonzero(ok)[0]:
            y = outcome(c, i, target)
            if y is None:
                continue
            xs.append(X[i]); ys.append(y); ds.append(d[i]); ends.append(d[i + h])
    if not xs:
        return np.zeros((0, len(FEATURES))), np.zeros(0), [], []
    return np.array(xs), np.array(ys, float), ds, ends


def train(X: np.ndarray, y: np.ndarray, l2: float = 1.0, iters: int = 400, lr: float = 0.5) -> dict:
    """Logistic regression by gradient descent on standardised, clipped features."""
    if len(y) < 50 or y.min() == y.max():
        raise ValueError("Not enough history with both answers to train on")
    mu, sd = X.mean(axis=0), X.std(axis=0)
    sd[sd == 0] = 1.0
    Z = np.clip((X - mu) / sd, -5, 5)
    w, b, n = np.zeros(X.shape[1]), math.log(y.mean() / (1 - y.mean())), len(y)
    for _ in range(iters):
        p = 1 / (1 + np.exp(-(Z @ w + b)))
        g = p - y
        w -= lr * (Z.T @ g / n + l2 * w / n)
        b -= lr * g.mean()
    return {"mean": mu.tolist(), "std": sd.tolist(), "w": w.tolist(), "b": float(b), "rows": int(n), "base_rate": float(y.mean())}


def predict(model: dict, X: np.ndarray) -> np.ndarray:
    Z = np.clip((np.atleast_2d(X) - np.array(model["mean"])) / np.array(model["std"]), -5, 5)
    return 1 / (1 + np.exp(-(Z @ np.array(model["w"]) + model["b"])))


def drivers(model: dict, k: int = 4) -> list[dict]:
    """The features with the largest standardised weights: what the model leans on right now."""
    order = sorted(range(len(FEATURES)), key=lambda j: -abs(model["w"][j]))[:k]
    return [{"feature": FEATURES[j], "label": LABELS[FEATURES[j]], "weight": round(model["w"][j], 3),
             "says": "higher means more likely" if model["w"][j] > 0 else "higher means less likely"} for j in order]


def score(target: str, probs, events, base_rate: float | None = None) -> dict:
    """How good the calls were, against the simplest baseline."""
    p, e = np.asarray(probs, float), np.asarray(events, float)
    n = len(p)
    if n == 0:
        return {"n": 0}
    rate = float(e.mean())
    base = rate if base_rate is None else base_rate
    out = {"n": n, "event_rate": rate, "brier": float(np.mean((p - e) ** 2)), "brier_baseline": float(np.mean((base - e) ** 2))}
    if target in ("up1", "up5"):
        said_up = p >= 0.5
        out["hit_rate"] = float(np.mean(said_up == (e == 1)))
        # the strictest simple baseline: the better of "always up" and "always down", chosen with hindsight
        out["always_up_rate"] = rate
        out["baseline_name"] = "always say up" if rate >= 0.5 else "always say down"
        out["baseline_hit_rate"] = max(rate, 1 - rate)
        conf = np.maximum(p, 1 - p)
        buckets = []
        for lo_, hi_ in ((0.5, 0.55), (0.55, 0.6), (0.6, 0.65), (0.65, 1.01)):
            m = (conf >= lo_) & (conf < hi_)
            if m.any():
                buckets.append({"from": lo_, "to": min(hi_, 1.0), "n": int(m.sum()), "said": float(conf[m].mean()),
                                "right": float(np.mean(said_up[m] == (e[m] == 1)))})
        out["calibration"] = buckets
    else:
        top = p >= np.quantile(p, 0.9) if n >= 10 else np.ones(n, bool)
        out["top10_rate"] = float(e[top].mean())
        out["lift"] = float(e[top].mean() / rate) if rate > 0 else None
        buckets = []
        for lo_, hi_ in ((0, 0.1), (0.1, 0.2), (0.2, 0.35), (0.35, 1.01)):
            m = (p >= lo_) & (p < hi_)
            if m.any():
                buckets.append({"from": lo_, "to": min(hi_, 1.0), "n": int(m.sum()), "said": float(p[m].mean()), "right": float(e[m].mean())})
        out["calibration"] = buckets
    out["skill"] = 1 - out["brier"] / out["brier_baseline"] if out["brier_baseline"] > 0 else 0.0
    return out


def walk_forward(series, target: str, test_days: int = 60) -> dict:
    """Train on everything whose answer was known before the last `test_days` trading days, test on those days."""
    X, y, ds, ends = dataset(series, target)
    days = sorted(set(ds))
    if len(days) <= test_days + 100:
        return {"n": 0}
    cut = days[-test_days]
    tr = np.array([e < cut for e in ends])
    te = np.array([x >= cut for x in ds])
    m = train(X[tr], y[tr])
    return {**score(target, predict(m, X[te]), y[te], m["base_rate"]), "from": cut.isoformat(), "to": days[-1].isoformat()}


def summary_lines(target: str, s: dict, live: bool) -> list[str]:
    """Plain-English self-assessment."""
    if not s.get("n"):
        return [f"{QUESTIONS[target]} No graded calls yet." if live else f"{QUESTIONS[target]} Not enough history for a backtest."]
    what = f"{s['n']:,} graded calls" if live else f"a backtest on {s['n']:,} held-out calls"
    if target in ("up1", "up5"):
        better = s["hit_rate"] - s["baseline_hit_rate"]
        line = (f"{QUESTIONS[target]} Right {s['hit_rate']:.0%} of the time over {what}; "
                f"'{s['baseline_name']}' would have been right {s['baseline_hit_rate']:.0%}. ")
        line += ("That beats the baseline." if better > 0.01 else "That is no better than the baseline." if better > -0.01 else "That is worse than the baseline.")
    else:
        line = (f"{QUESTIONS[target]} It happened {s['event_rate']:.0%} of the time over {what}; for the 10% of stocks the model rated most likely, "
                f"{s['top10_rate']:.0%}" + (f" ({s['lift']:.1f}x as often)." if s.get("lift") else "."))
    return [line]
