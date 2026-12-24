"""Price providers behind one small interface, so the source is a setting and not a code change.

Provider 1, Yahoo Finance's public chart endpoint: free, unofficial, delayed, for personal use.
It can change or stop without notice, so every failure falls back cleanly and is reported.
Provider 2, SAMPLE: generated prices, always available, always labelled as not real.

NSE's own website is not scraped (it blocks automated clients and its terms forbid it).
"""
import threading
import time
from datetime import date, datetime, timezone
from typing import Protocol

import httpx

from ..config import settings
from ..core.sample import IST, sample_bars

YAHOO_LABEL = "Delayed, from Yahoo Finance (unofficial, personal use)"
SAMPLE_LABEL = "SAMPLE prices (generated, not real)"


class ProviderError(Exception):
    pass


class Provider(Protocol):
    name: str

    def daily_bars(self, provider_symbol: str, symbol: str, years: int = 2) -> list[dict]: ...


def drop_unfinished(bars: list[dict], now: datetime | None = None) -> list[dict]:
    """Today's bar is not final until the market has closed (15:30 IST, plus a margin)."""
    now = (now or datetime.now(timezone.utc)).astimezone(IST)
    today = now.date()
    final = now.hour * 60 + now.minute >= 16 * 60
    return [b for b in bars if b["d"] < today or (b["d"] == today and final)]


class YahooProvider:
    name = "yahoo"
    _lock = threading.Lock()
    _last_call = 0.0

    def __init__(self, url: str | None = None, delay: float | None = None, client: httpx.Client | None = None):
        self.url = url or settings().yahoo_url
        self.delay = settings().yahoo_delay_seconds if delay is None else delay
        # a generic browser-style agent; no personal details are sent
        self.client = client or httpx.Client(timeout=15.0, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64)", "Accept": "application/json"})

    def daily_bars(self, provider_symbol: str, symbol: str, years: int = 2) -> list[dict]:
        # one request at a time across the whole process, with a pause between them
        with YahooProvider._lock:
            wait = self.delay - (time.monotonic() - YahooProvider._last_call)
            if wait > 0:
                time.sleep(wait)
            try:
                r = self.client.get(self.url.format(symbol=provider_symbol), params={"range": f"{years}y", "interval": "1d"})
            except httpx.HTTPError as e:
                raise ProviderError(f"Could not reach Yahoo Finance ({e.__class__.__name__})") from e
            finally:
                YahooProvider._last_call = time.monotonic()
        if r.status_code == 429:
            raise ProviderError("Yahoo Finance asked us to slow down (HTTP 429); try again later")
        if r.status_code != 200:
            raise ProviderError(f"Yahoo Finance answered HTTP {r.status_code}")
        try:
            res = r.json()["chart"]["result"][0]
            ts = res.get("timestamp") or []
            q = res["indicators"]["quote"][0]
        except (KeyError, IndexError, TypeError, ValueError) as e:
            raise ProviderError("Yahoo Finance returned data in an unexpected shape") from e
        bars = {}
        for i, t in enumerate(ts):
            o, h, l, c, v = (q.get(k, [None] * len(ts))[i] for k in ("open", "high", "low", "close", "volume"))
            if None in (o, h, l, c) or min(o, h, l, c) <= 0:
                continue  # holidays and gaps come back as nulls
            d = datetime.fromtimestamp(t, IST).date()
            bars[d] = {"d": d, "o": round(o, 4), "h": round(max(h, o, c), 4), "l": round(min(l, o, c), 4), "c": round(c, 4), "v": int(v or 0)}
        out = drop_unfinished([bars[k] for k in sorted(bars)])
        if len(out) < 2:
            raise ProviderError("Yahoo Finance returned no usable daily prices")
        return out


class SampleProvider:
    name = "sample"

    def daily_bars(self, provider_symbol: str, symbol: str, years: int = 2) -> list[dict]:
        return sample_bars(symbol)


_override: Provider | None = None


def use_provider(p: Provider | None) -> None:
    """Tests install a fake provider here."""
    global _override
    _override = p


def live_provider() -> Provider | None:
    if _override is not None:
        return _override
    if settings().market_provider == "yahoo":
        return YahooProvider()
    return None


def last_day_of(bars: list[dict]) -> date | None:
    return bars[-1]["d"] if bars else None
