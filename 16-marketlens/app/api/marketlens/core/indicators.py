"""Indicators. Each value at index i uses only bars 0..i (highest/lowest use bars before i), so
nothing here can see the future."""
import math

NAN = float("nan")


def sma(vals: list[float], n: int) -> list[float]:
    out, s = [NAN] * len(vals), 0.0
    for i, v in enumerate(vals):
        s += v
        if i >= n:
            s -= vals[i - n]
        if i >= n - 1:
            out[i] = s / n
    return out


def ema(vals: list[float], n: int) -> list[float]:
    out, k, e = [NAN] * len(vals), 2 / (n + 1), NAN
    for i, v in enumerate(vals):
        if i == n - 1:
            e = sum(vals[:n]) / n
        elif i >= n:
            e = v * k + e * (1 - k)
        if i >= n - 1:
            out[i] = e
    return out


def rsi(vals: list[float], n: int = 14) -> list[float]:
    """Wilder's RSI, 0..100."""
    out, g, l = [NAN] * len(vals), 0.0, 0.0
    for i in range(1, len(vals)):
        ch = vals[i] - vals[i - 1]
        up, dn = max(ch, 0.0), max(-ch, 0.0)
        if i <= n:
            g += up
            l += dn
            if i == n:
                g, l = g / n, l / n
                out[i] = 100.0 if l == 0 else 100 - 100 / (1 + g / l)
        else:
            g = (g * (n - 1) + up) / n
            l = (l * (n - 1) + dn) / n
            out[i] = 100.0 if l == 0 else 100 - 100 / (1 + g / l)
    return out


def highest_prev(vals: list[float], n: int) -> list[float]:
    """Highest of the n values BEFORE i, so 'close > highest(20)' is a real breakout."""
    return [NAN if i < n else max(vals[i - n:i]) for i in range(len(vals))]


def lowest_prev(vals: list[float], n: int) -> list[float]:
    return [NAN if i < n else min(vals[i - n:i]) for i in range(len(vals))]


def change_pct(vals: list[float], n: int) -> list[float]:
    return [NAN if i < n else (vals[i] / vals[i - n] - 1) * 100 for i in range(len(vals))]


def atr(bars: list[dict], n: int = 14) -> list[float]:
    tr = [b["h"] - b["l"] if i == 0 else max(b["h"] - b["l"], abs(b["h"] - bars[i - 1]["c"]), abs(b["l"] - bars[i - 1]["c"]))
          for i, b in enumerate(bars)]
    out, a = [NAN] * len(bars), NAN
    for i in range(len(bars)):
        if i == n - 1:
            a = sum(tr[:n]) / n
        elif i >= n:
            a = (a * (n - 1) + tr[i]) / n
        if i >= n - 1:
            out[i] = a
    return out


def finite(v) -> bool:
    return v is not None and not (isinstance(v, float) and (math.isnan(v) or math.isinf(v)))
