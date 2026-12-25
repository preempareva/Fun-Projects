# Ported from india-day-trader-skill (MIT, https://github.com/niftytrader36/india-day-trader-skill),
# itself a port of Jake Schincariol's day-trader-skill (MIT).
"""Network clients for NSE's public website data and Google News (India edition).

NSE: corporate announcements, SEBI PIT insider-trading disclosures, bulk and block deals, the
price-band list (sec_list.csv) and quarterly results XBRL. These are NSE's own website endpoints:
unofficial, for personal use, and NSE blocks automated clients at times. The client is polite on
purpose: one request at a time across the whole process, at least 3 seconds apart, a generic
browser User-Agent with nothing personal in it, and no aggressive retries (one cookie warm-up retry
on 401/403, nothing else). Every failure is raised as ProviderError with a plain-English message.

Google News: the India-edition RSS search, 1.5 seconds between requests.

All parsing lives in marketlens.core.nse_parse (pure, tested offline).
"""
from __future__ import annotations

import logging
import threading
import time
import urllib.parse
from datetime import date, datetime, timedelta
from typing import Any, Callable

import httpx

from ..core import nse_parse
from ..core.sample import IST
from .providers import ProviderError

log = logging.getLogger(__name__)

NSE_LABEL = "From NSE's website (unofficial, personal use)"
GNEWS_LABEL = "Headlines from Google News (India)"

NSE_HOME = "https://www.nseindia.com/"
# The home page answers 403 to scripts at times; this page hands out the same cookies.
NSE_WARM_FALLBACK = "https://www.nseindia.com/companies-listing/corporate-filings-insider-trading"
NSE_API = "https://www.nseindia.com/api/"
NSE_ARCHIVES = "https://nsearchives.nseindia.com/content/equities/"
GNEWS_URL = "https://news.google.com/rss/search"

# a generic browser-style agent; no personal details are sent
BROWSER_UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
              "(KHTML, like Gecko) Chrome/130.0 Safari/537.36")
NSE_DELAY = 3.0
GNEWS_DELAY = 1.5
TIMEOUT = 20.0
HIST_CAP = 70  # NSE's historical deals API returns at most 70 rows a call (seen 2026-10-23)

BLOCKED = "NSE refused the request (it blocks automated clients at times); try again in a few minutes"


def _nse_date(d: date) -> str:
    return d.strftime("%d-%m-%Y")


def _today() -> date:
    return datetime.now(IST).date()


class NseClient:
    """NSE website client: cookie session, one global lock, a pause between every call."""

    _lock = threading.Lock()
    _last_call = 0.0

    def __init__(self, client: httpx.Client | None = None, delay: float = NSE_DELAY,
                 today: Callable[[], date] = _today):
        self.delay = delay
        self.today = today
        self.client = client or httpx.Client(timeout=TIMEOUT, follow_redirects=True)
        self._warm = False

    # ------------------------------------------------------------ plumbing

    def _send(self, url: str, params: dict | None = None, headers: dict | None = None) -> httpx.Response:
        """One request, under the global lock, at least `delay` seconds after the previous one."""
        h = {"User-Agent": BROWSER_UA, "Accept-Language": "en-US,en;q=0.9"}
        h.update(headers or {})
        with NseClient._lock:
            wait = self.delay - (time.monotonic() - NseClient._last_call)
            if wait > 0:
                time.sleep(wait)
            try:
                return self.client.get(url, params=params, headers=h, timeout=TIMEOUT)
            except httpx.HTTPError as e:
                raise ProviderError(f"Could not reach NSE ({e.__class__.__name__})") from e
            finally:
                NseClient._last_call = time.monotonic()

    def _warm_up(self) -> None:
        """Visit the home page for NSE's cookies (the pack's way); if that is refused, one page
        that hands out the same cookies. A refusal here is not fatal: the API sometimes answers."""
        self._warm = True
        for page in (NSE_HOME, NSE_WARM_FALLBACK):
            try:
                r = self._send(page, headers={"Accept": "text/html,application/xhtml+xml,*/*"})
            except ProviderError:
                continue
            if r.status_code < 400:
                return

    def _api(self, path: str, params: dict) -> Any:
        """A JSON API call with the cookie session and a Referer; one re-warm on 401/403."""
        if not self._warm:
            self._warm_up()
        headers = {"Accept": "application/json, text/plain, */*", "Referer": NSE_HOME}
        for attempt in (1, 2):
            r = self._send(NSE_API + path, params=params, headers=headers)
            if r.status_code in (401, 403) and attempt == 1:
                self.client.cookies.clear()
                self._warm_up()
                continue
            break
        self._check(r)
        body = r.content.lstrip()
        if body[:1] not in (b"[", b"{"):
            raise ProviderError("NSE sent a web page, not data. " + BLOCKED)
        try:
            return r.json()
        except ValueError as e:
            raise ProviderError("NSE sent data that is not valid JSON. " + BLOCKED) from e

    def _archive(self, url: str) -> bytes:
        """A public nsearchives file (no cookie needed)."""
        r = self._send(url, headers={"Accept": "*/*"})
        self._check(r)
        return r.content

    @staticmethod
    def _check(r: httpx.Response) -> None:
        if r.status_code in (401, 403):
            raise ProviderError(f"HTTP {r.status_code} from NSE. {BLOCKED}")
        if r.status_code == 429:
            raise ProviderError("NSE asked us to slow down (HTTP 429); try again later")
        if r.status_code == 404:
            raise ProviderError("NSE has no such file or page (HTTP 404)")
        if r.status_code != 200:
            raise ProviderError(f"NSE answered HTTP {r.status_code}")

    @staticmethod
    def _parsed(fn: Callable, *args: Any) -> Any:
        try:
            return fn(*args)
        except ValueError as e:
            raise ProviderError(f"NSE returned data in an unexpected shape: {e}") from e

    # ------------------------------------------------------------ endpoints

    def announcements(self, symbol: str, days: int = 30) -> list[dict]:
        """Corporate announcements for one symbol over the last `days` days (newest first)."""
        end = self.today()
        start = end - timedelta(days=max(1, days))
        data = self._api("corporate-announcements", {"index": "equities", "symbol": symbol.upper(),
                                                     "from_date": _nse_date(start), "to_date": _nse_date(end)})
        return self._parsed(nse_parse.parse_announcements, data, symbol.upper())

    def insider_trades(self, symbol: str, days: int = 90) -> list[dict]:
        """SEBI PIT disclosures for one symbol over the last `days` days (newest first)."""
        end = self.today()
        start = end - timedelta(days=max(1, days))
        data = self._api("corporates-pit", {"index": "equities", "symbol": symbol.upper(),
                                            "from_date": _nse_date(start), "to_date": _nse_date(end)})
        return self._parsed(nse_parse.parse_insider_trades, data, symbol.upper())

    def deals(self, kind: str, days: int = 30, symbol: str | None = None) -> list[dict]:
        """Bulk or block deals, all symbols (the caller filters).

        days <= 1: the last trading day's public bulk.csv / block.csv (one call, no cookie).
        Otherwise NSE's historical API, one call per weekday (it returns at most 70 rows a call,
        sorted by symbol, so a busy day can be cut short; that is logged). With `symbol`, one call
        for the whole range for that symbol only.
        """
        if kind not in ("bulk", "block"):
            raise ProviderError('Deal kind must be "bulk" or "block"')
        if days <= 1 and not symbol:
            text = self._archive(NSE_ARCHIVES + f"{kind}.csv")
            return self._parsed(nse_parse.parse_deals, text, kind)
        end = self.today()
        start = end - timedelta(days=max(1, days) - 1)
        if symbol:
            spans = [(start, end)]
        else:
            spans = []
            d = start
            while d <= end:
                if d.weekday() < 5 and d.isoformat() not in nse_parse.HOLIDAYS_2026:
                    spans.append((d, d))
                d += timedelta(days=1)
        out: list[dict] = []
        for a, b in spans:
            params = {"optionType": f"{kind}_deals", "from": _nse_date(a), "to": _nse_date(b)}
            if symbol:
                params["symbol"] = symbol.upper()
            rows = self._parsed(nse_parse.parse_deals, self._api("historicalOR/bulk-block-short-deals", params), kind)
            if len(rows) >= HIST_CAP:
                log.warning("NSE %s deals %s: %d rows, its limit per call; some deals may be missing", kind, a, len(rows))
            out.extend(rows)
        return out

    def sec_list(self) -> dict[str, dict]:
        """Price bands per symbol from NSE's sec_list.csv."""
        return self._parsed(nse_parse.parse_sec_list, self._archive(NSE_ARCHIVES + "sec_list.csv"))

    def results(self, symbol: str, quarters: int = 6) -> list[dict]:
        """The last `quarters` quarterly results, newest first, consolidated when filed, else
        standalone. Each item is parse_results_xbrl's dict plus {key, symbol, xbrl_url, filed_at,
        filing_period_end}. One call for the filing list (a second for filings before 2025 when
        needed), then one per XBRL file. A file that cannot be read is skipped and logged."""
        sym = symbol.upper()
        integrated = self._api("integrated-filing-results", {
            "index": "equities", "symbol": sym, "period_ended": "all",
            "type": "Integrated Filing- Financials"})
        filings = self._parsed(nse_parse.parse_results_filings, integrated, sym)
        cons = sum(1 for f in filings if f["consolidated"])
        if (cons or len(filings)) < quarters:  # not enough since 2025: add the older list
            try:
                legacy = self._api("corporates-financial-results", {"index": "equities", "symbol": sym,
                                                                    "period": "Quarterly"})
                filings = self._parsed(nse_parse.parse_results_filings, integrated, sym, legacy)
            except ProviderError as e:
                if not filings:
                    raise
                log.warning("NSE older results list for %s: %s", sym, e)
        mine = [f for f in filings if f["consolidated"]] or [f for f in filings if not f["consolidated"]]
        if not mine:
            raise ProviderError(f"NSE lists no quarterly results for {sym}")
        out = []
        for f in mine[:quarters]:
            try:
                q = nse_parse.parse_results_xbrl(self._archive(f["xbrl_url"]))
            except (ProviderError, ValueError) as e:
                log.warning("could not read the %s results filing for %s: %s", f["period_end"], sym, e)
                continue
            out.append({**q, "key": f["key"], "symbol": sym, "xbrl_url": f["xbrl_url"],
                        "filed_at": f["filed_at"], "filing_period_end": f["period_end"]})
        if not out:
            raise ProviderError(f"None of NSE's results files for {sym} could be read")
        return out


class GoogleNewsClient:
    """Google News RSS search, India edition (hl=en-IN, gl=IN, ceid=IN:en)."""

    _lock = threading.Lock()
    _last_call = 0.0

    def __init__(self, client: httpx.Client | None = None, delay: float = GNEWS_DELAY):
        self.delay = delay
        self.client = client or httpx.Client(timeout=TIMEOUT, follow_redirects=True)

    @staticmethod
    def query(symbol: str, company_name: str | None, days: int = 14) -> str:
        """The pack's query: the company's short name in quotes, else '"SYMBOL" NSE share'."""
        company = nse_parse.short_name(company_name) if company_name else ""
        q = '"%s"' % company if company else '"%s" NSE share' % symbol.upper()
        return "%s when:%dd" % (q, max(1, min(30, days)))

    def headlines(self, symbol: str, company_name: str | None, days: int = 14) -> list[dict]:
        url = GNEWS_URL + "?" + urllib.parse.urlencode(
            {"q": self.query(symbol, company_name, days), "hl": "en-IN", "gl": "IN", "ceid": "IN:en"})
        headers = {"User-Agent": BROWSER_UA, "Accept": "application/rss+xml, application/xml;q=0.9, */*;q=0.8"}
        with GoogleNewsClient._lock:
            wait = self.delay - (time.monotonic() - GoogleNewsClient._last_call)
            if wait > 0:
                time.sleep(wait)
            try:
                r = self.client.get(url, headers=headers, timeout=TIMEOUT)
            except httpx.HTTPError as e:
                raise ProviderError(f"Could not reach Google News ({e.__class__.__name__})") from e
            finally:
                GoogleNewsClient._last_call = time.monotonic()
        if r.status_code == 429:
            raise ProviderError("Google News asked us to slow down (HTTP 429); try again later")
        if r.status_code != 200:
            raise ProviderError(f"Google News answered HTTP {r.status_code}")
        try:
            return nse_parse.parse_google_news(r.content, symbol)
        except ValueError as e:
            raise ProviderError("Google News returned something that is not a news feed") from e
