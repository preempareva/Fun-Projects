"""NSE / Google News parsers and clients, offline: no database, no network, no conftest fixtures.

Fixtures in tests/fixtures/nse are real responses saved by india-day-trader-skill (MIT).
Run alone with: uv run pytest tests/test_nse_parse.py -q -p no:cacheprovider --noconftest
"""
import json
import re
from datetime import date, datetime
from pathlib import Path

import httpx
import pytest

from marketlens.core import nse_parse as p
from marketlens.core.sample import IST
from marketlens.market import nse
from marketlens.market.providers import ProviderError

FIX = Path(__file__).parent / "fixtures" / "nse"


def raw(name: str) -> bytes:
    return (FIX / name).read_bytes()


# ---------------------------------------------------------------- tags


def test_tag_item_announcements():
    t = p.tag_item
    assert t("HDFC Bank Limited has submitted to the Exchange, the financial results", "Outcome of Board Meeting") == "results"
    assert t("", "Outcome of Board Meeting") == "board meeting"
    assert t("Record date for the purpose of Dividend", "Record Date") == "dividend/bonus/split"
    assert t("Update on acquisition of 100% equity stake", "Acquisition") == "deal"
    assert t("Resignation of Chief Financial Officer", "Change in Director(s)") == "management"
    assert t("Disclosure under Regulation 30", "Action(s) taken or orders passed") == "regulatory"
    assert t("informed the Exchange about Credit Rating", "Credit Rating") == "rating"
    assert t("Buyback of equity shares", "Buyback") == "dividend/bonus/split"
    assert t("Newspaper clippings", "Copy of Newspaper Publication") == "other"


def test_tag_item_headlines():
    t = p.tag_item
    assert t("RBI keeps repo rate unchanged") == "macro"
    assert t("Promoter sells 2% stake via block deal") == "block/bulk deal"  # more specific than "deal"
    assert t("Company to acquire rival for Rs 500 crore") == "deal"
    assert t("Big block deal in TCS today") == "block/bulk deal"
    assert t("Jefferies upgrades the stock") == "rating"
    assert t("SEBI probe into trading") == "regulatory"
    assert t("A nice day") == "other"
    assert all(p.tag_item(x) in p.TAGS for x in ("", "Q2 results", "CEO resigns"))


# ---------------------------------------------------------------- announcements


def test_announcements_reliance():
    items = p.parse_announcements(raw("announcements-RELIANCE.json"), "RELIANCE")
    assert len(items) == 7
    rating = items[1]
    assert rating["subject"] == "Credit Rating"
    assert rating["company"] == "Reliance Industries"
    assert rating["tag"] == "rating"
    assert rating["important"] is True
    assert rating["source"] == "NSE announcement"
    assert rating["symbol"] == "RELIANCE"
    assert rating["url"].startswith("https://nsearchives.nseindia.com/corporate/")
    assert rating["published_at"] == datetime(2026, 10, 21, 20, 43, 30, tzinfo=IST)
    assert rating["published_at"].utcoffset().total_seconds() == 5.5 * 3600
    assert rating["key"] == p._key("nse-ann", "106823937")
    papers = [i for i in items if i["subject"] == "Copy of Newspaper Publication"]
    assert papers and all(i["routine"] and not i["important"] for i in papers)
    assert len({i["key"] for i in items}) == 7


def test_announcements_hdfcbank_results_tag():
    items = p.parse_announcements(raw("announcements-HDFCBANK.json"), "HDFCBANK")
    assert len(items) == 9
    outcome = [i for i in items if i["subject"] == "Outcome of Board Meeting"][0]
    assert outcome["tag"] == "results"
    assert outcome["tags"] == ["results", "board meeting"]


def test_announcement_keys_are_stable():
    a = p.parse_announcements(raw("announcements-RELIANCE.json"), "RELIANCE")
    b = p.parse_announcements(json.loads(raw("announcements-RELIANCE.json")), "RELIANCE")
    assert [i["key"] for i in a] == [i["key"] for i in b]
    assert all(re.fullmatch(r"[0-9a-f]{40}", i["key"]) for i in a)


def test_announcements_bad_input():
    assert p.parse_announcements(b"", "X") == []
    assert p.parse_announcements(None, "X") == []
    assert p.parse_announcements(b"[]", "X") == []
    assert p.parse_announcements({"data": []}, "X") == []
    with pytest.raises(ValueError, match="not JSON"):
        p.parse_announcements(b"<html>Access Denied</html>", "X")
    with pytest.raises(ValueError):
        p.parse_announcements(b'"just a string"', "X")


# ---------------------------------------------------------------- Google News


def test_google_news_hdfcbank():
    items = p.parse_google_news(raw("gnews-HDFCBANK.xml"), "HDFCBANK")
    assert len(items) == 25
    fall = [i for i in items if i["title"].startswith("HDFC Bank Shares Fall 2.3%")][0]
    assert fall["source"] == "Google News: Goodreturns"
    assert fall["publisher"] == "Goodreturns"
    assert not fall["title"].endswith("Goodreturns")
    assert fall["url"].startswith("https://news.google.com/")
    assert fall["tag"] == "results"
    assert fall["tags"][:2] == ["results", "analyst"]
    assert fall["published_at"].tzinfo is not None and fall["published_at"].utcoffset().total_seconds() == 5.5 * 3600
    vs = [i for i in items if i["title"].startswith("HDFC Bank vs ICICI Bank")][0]
    assert vs["tag"] == "rating"  # Bernstein note: the pack's "analyst" folds into "rating"
    assert len({i["key"] for i in items}) == 25
    again = p.parse_google_news(raw("gnews-HDFCBANK.xml"), "HDFCBANK")
    assert [i["key"] for i in items] == [i["key"] for i in again]


def test_google_news_same_story_same_key_across_symbols():
    a = p.parse_google_news(raw("gnews-RELIANCE.xml"), "RELIANCE")
    b = p.parse_google_news(raw("gnews-RELIANCE.xml"), "JIOFIN")
    assert len(a) == 25
    assert [i["key"] for i in a] == [i["key"] for i in b]
    assert {i["symbol"] for i in b} == {"JIOFIN"}


def test_google_news_bad_input():
    assert p.parse_google_news(b"", "X") == []
    assert p.parse_google_news(b"<rss><channel></channel></rss>", "X") == []
    with pytest.raises(ValueError, match="not valid XML"):
        p.parse_google_news(b"<html><body>oops", "X")


# ---------------------------------------------------------------- insider trades


def test_insider_trades_reliance():
    rows = p.parse_insider_trades(raw("pit-RELIANCE.json"), "RELIANCE")
    assert len(rows) == 11
    assert rows[0]["disclosed_at"] == datetime(2026, 2, 18, 19, 6, tzinfo=IST)
    sell = next(r for r in rows if r["key"] == p._key("sebi-pit", "563850"))
    assert sell["person"] == "BALANADU NARAYAN"
    assert sell["symbol"] == "RELIANCE"
    assert (sell["action"], sell["mode"]) == ("sell", "off-market")
    assert (sell["shares"], sell["value_inr"]) == (2320, 3294168)
    assert (sell["before_shares"], sell["after_shares"]) == (3920, 1600)
    assert (sell["trade_from"], sell["trade_to"]) == (date(2026, 2, 13), date(2026, 2, 13))
    assert (sell["delay_days"], sell["delay_trading_days"], sell["late"]) == (5, 3, False)
    assert sell["category"] == "other"
    revoke = next(r for r in rows if r["person"] == "Poornima Dileep Choksi")
    assert revoke["action"] == "revoke" and revoke["category"] == "relative"
    pledge = next(r for r in rows if r["person"] == "Anuradha Sethuraman")
    assert pledge["action"] == "pledge" and pledge["action_detail"] == "pledge created"
    promoter = next(r for r in rows if r["category"] == "promoter group")
    assert promoter["shares"] == 240942006 and promoter["value_inr"] is None  # filed as 0
    assert promoter["after_pct"] == 3.56
    assert {r["action"] for r in rows} <= {"buy", "sell", "pledge", "revoke", "other"}
    assert len({r["key"] for r in rows}) == 11


def test_insider_trades_filter_and_bad_input():
    assert p.parse_insider_trades(raw("pit-RELIANCE.json"), "TCS") == []
    assert len(p.parse_insider_trades(raw("pit-RELIANCE.json"))) == 11
    assert p.parse_insider_trades(b"") == []
    assert p.parse_insider_trades({"data": []}) == []
    with pytest.raises(ValueError, match="corporates-pit"):
        p.parse_insider_trades({"error": "nope"})
    with pytest.raises(ValueError):
        p.parse_insider_trades(b"<html>")


def test_trading_days_skip_holidays():
    assert p.trading_days_between(date(2026, 2, 13), date(2026, 2, 18)) == 3
    assert p.trading_days_between(date(2026, 10, 19), date(2026, 10, 21)) == 1  # Diwali on the 20th
    assert p.trading_days_between(date(2026, 10, 22), date(2026, 10, 22)) == 0


# ---------------------------------------------------------------- deals


def test_csv_fixtures_exist_and_are_not_git_ignored():
    """The root .gitignore has *.csv: these fixtures need its exemption, or a fresh clone fails 5 tests."""
    import shutil
    import subprocess
    names = ["bulk.csv", "block.csv", "sec_list.csv"]
    assert all((FIX / n).is_file() for n in names)
    if not shutil.which("git"):
        pytest.skip("git not installed")
    r = subprocess.run(["git", "check-ignore", *[str(FIX / n) for n in names]], cwd=FIX, capture_output=True, text=True)
    if r.returncode == 128:
        pytest.skip("not inside a git checkout")
    assert r.stdout.strip() == "", "ignored by git: " + r.stdout


def test_bulk_and_block_csv():
    bulk = p.parse_deals(raw("bulk.csv"), "bulk")
    assert len(bulk) == 24
    assert bulk[0]["symbol"] == "AISL" and bulk[0]["d"] == date(2026, 10, 22)
    assert (bulk[0]["side"], bulk[0]["qty"], bulk[0]["price"]) == ("buy", 166800, 29.0)
    block = p.parse_deals(raw("block.csv").decode(), "block")
    assert len(block) == 4
    lt = block[0]
    assert (lt["symbol"], lt["client"], lt["kind"]) == ("CAPINVIT", "LARSEN & TOUBRO LIMITED", "block")
    assert lt["value_inr"] == 502259191.21
    assert {r["side"] for r in block} == {"buy", "sell"}
    assert [r["key"] for r in block] == [r["key"] for r in p.parse_deals(raw("block.csv"), "block")]
    assert len({r["key"] for r in bulk}) == len(bulk)


def test_deals_historical_json():
    rows = p.parse_deals(json.loads(raw("hist-block.json")), "block")
    assert len(rows) == 14
    assert rows[0]["symbol"] == "ABCAPITAL" and rows[0]["d"] == date(2026, 10, 21)
    ravita = p.parse_deals(raw("hist-bulk-RAVITA.json"), "bulk")
    assert len(ravita) == 4 and {r["symbol"] for r in ravita} == {"RAVITA"}
    assert ravita[0]["price"] == 112.0


def test_deals_bad_input():
    assert p.parse_deals(b"", "bulk") == []
    with pytest.raises(ValueError, match="expected columns"):
        p.parse_deals(b"<html>blocked</html>", "bulk")
    with pytest.raises(ValueError, match="bulk"):
        p.parse_deals(raw("bulk.csv"), "huge")
    with pytest.raises(ValueError):
        p.parse_deals({"nope": 1}, "block")


# ---------------------------------------------------------------- price bands


def test_sec_list():
    bands = p.parse_sec_list(raw("sec_list.csv"))
    assert len(bands) == 22  # EQ, BE and BZ only (the SM rows are left out, as in the pack)
    assert bands["RELIANCE"] == {"series": "EQ", "band_pct": None, "note": None}
    assert bands["MRF"]["band_pct"] == 20.0
    assert bands["21STCENMGM"]["band_pct"] == 5.0
    assert bands["AGSTRA"]["series"] == "BZ" and bands["AGSTRA"]["band_pct"] == 2.0
    assert "GSM STAGE - 0" in bands["AGSTRA"]["note"] and "trade-to-trade" in bands["AGSTRA"]["note"]
    assert "AAKAAR" not in bands


def test_sec_list_eq_wins_and_bad_input():
    text = "Symbol,Series,Security Name,Band,Remarks\nFOO,BE,Foo,5,-\nFOO,EQ,Foo,10,-\n"
    assert p.parse_sec_list(text)["FOO"] == {"series": "EQ", "band_pct": 10.0, "note": None}
    assert p.parse_sec_list("") == {}
    with pytest.raises(ValueError, match="sec_list"):
        p.parse_sec_list("<html>blocked</html>")


# ---------------------------------------------------------------- results


def test_results_xbrl_ind_as():
    q = p.parse_results_xbrl(raw("xbrl-RELIANCE-2026Q1-consolidated.xml"))
    assert (q["period_start"], q["period_end"]) == (date(2026, 4, 1), date(2026, 6, 30))
    assert q["consolidated"] is True and q["is_bank"] is False
    assert q["revenue_cr"] == 311850.0
    assert q["net_profit_cr"] == 20946.0
    assert q["eps_diluted"] == 15.48 and q["eps_basic"] == 15.48
    assert q["other_income_cr"] == 6550.0
    assert q["total_expenses_cr"] == 287770.0
    assert q["profit_before_tax_cr"] == 30630.0
    assert q["exceptional_cr"] == 0.0


def test_results_xbrl_march_reads_the_quarter_not_the_year():
    q = p.parse_results_xbrl(raw("xbrl-RELIANCE-2026-03-consolidated.xml"))
    assert (q["period_start"], q["period_end"]) == (date(2026, 1, 1), date(2026, 3, 31))
    assert q["revenue_cr"] == 298621.0


def test_results_xbrl_bank_and_legacy():
    q = p.parse_results_xbrl(raw("xbrl-HDFCBANK-2026-09-bank.xml"))
    assert q["is_bank"] is True
    assert q["revenue_cr"] == 129358.69  # total income
    assert q["nii_cr"] == round((951316300000 - 506674300000) / 1e7, 2)
    assert q["ppop_cr"] == 32871.54 and q["ebitda_cr"] is None
    assert q["exceptional_cr"] == -837.06
    old = p.parse_results_xbrl(raw("xbrl-RELIANCE-2024-12-legacy.xml"))
    assert old["period_end"] == date(2024, 12, 31) and old["revenue_cr"] == 243865.0


def test_results_xbrl_bad_input():
    with pytest.raises(ValueError, match="empty"):
        p.parse_results_xbrl(b"")
    with pytest.raises(ValueError, match="not valid XML"):
        p.parse_results_xbrl(b"<html>")
    with pytest.raises(ValueError, match="three-month"):
        p.parse_results_xbrl(b'<x xmlns="http://www.xbrl.org/2003/instance"></x>')


def test_results_filings_merge():
    rows = p.parse_results_filings(raw("results-integrated-RELIANCE.json"), "RELIANCE",
                                   legacy=raw("results-legacy-RELIANCE.json"))
    cons = [r for r in rows if r["consolidated"]]
    ends = [r["period_end"] for r in cons]
    assert ends[:7] == [date(2026, 6, 30), date(2026, 3, 31), date(2025, 12, 31), date(2025, 9, 30),
                        date(2025, 6, 30), date(2025, 3, 31), date(2024, 12, 31)]
    assert len(ends) == len(set(ends))
    assert cons[0]["list"] == "integrated filing" and cons[6]["list"] == "financial results"
    assert rows[0]["xbrl_url"].endswith("INTEGRATED_FILING_INDAS_1695741_17072026075004_WEB.xml")
    assert rows[0]["filed_at"] == datetime(2026, 7, 17, 19, 50, 3, tzinfo=IST)
    assert rows[0]["symbol"] == "RELIANCE"
    assert rows[1]["period_end"] == date(2026, 6, 30) and rows[1]["consolidated"] is False
    assert rows[0]["key"] == p._key("nse-xbrl", rows[0]["xbrl_url"])
    only_new = p.parse_results_filings(json.loads(raw("results-integrated-RELIANCE.json")), "RELIANCE")
    assert len(only_new) == 12
    only_old = p.parse_results_filings(raw("results-legacy-RELIANCE.json"), "RELIANCE")
    assert only_old and all(r["list"] == "financial results" for r in only_old)
    bank = p.parse_results_filings(raw("results-integrated-HDFCBANK.json"), "HDFCBANK")
    assert bank and all(r["is_bank"] for r in bank)


def test_results_filings_bad_input():
    assert p.parse_results_filings(b"", "X") == []
    with pytest.raises(ValueError):
        p.parse_results_filings(b"<html>", "X")
    with pytest.raises(ValueError):
        p.parse_results_filings(b'"text"', "X")


# ---------------------------------------------------------------- clients (httpx.MockTransport)

XBRL_FILES = {
    "INTEGRATED_FILING_INDAS_1695741_17072026075004_WEB.xml": "xbrl-RELIANCE-2026Q1-consolidated.xml",
    "INTEGRATED_FILING_INDAS_1658776_24042026105714_WEB.xml": "xbrl-RELIANCE-2026-03-consolidated.xml",
}
PERSONAL = re.compile(r"preem|@|india-day-trader|\\Users\\", re.I)


class FakeNse:
    """Serves fixtures by path; sets a cookie on the home page; can refuse the first API calls."""

    def __init__(self, refuse_api: int = 0, status: int | None = None, body: bytes | None = None):
        self.requests: list[httpx.Request] = []
        self.refuse_api = refuse_api
        self.status, self.body = status, body

    def __call__(self, req: httpx.Request) -> httpx.Response:
        self.requests.append(req)
        path = req.url.path
        if req.url.host == "www.nseindia.com" and not path.startswith("/api/"):
            return httpx.Response(200, text="<html>home</html>", headers={"Set-Cookie": "nsit=abc; Path=/"})
        if path.startswith("/api/"):
            if self.refuse_api > 0:
                self.refuse_api -= 1
                return httpx.Response(403, text="<html>Access Denied</html>")
            if self.status is not None:
                return httpx.Response(self.status, content=self.body or b"")
            if self.body is not None:
                return httpx.Response(200, content=self.body)
            name = {
                "/api/corporate-announcements": "announcements-RELIANCE.json",
                "/api/corporates-pit": "pit-RELIANCE.json",
                "/api/historicalOR/bulk-block-short-deals": "hist-bulk-RAVITA.json",
                "/api/integrated-filing-results": "results-integrated-RELIANCE.json",
                "/api/corporates-financial-results": "results-legacy-RELIANCE.json",
            }[path]
            return httpx.Response(200, content=raw(name), headers={"Content-Type": "application/json"})
        if req.url.host == "nsearchives.nseindia.com":
            base = path.rsplit("/", 1)[-1]
            if base in ("bulk.csv", "block.csv", "sec_list.csv"):
                return httpx.Response(200, content=raw(base))
            if base in XBRL_FILES:
                return httpx.Response(200, content=raw(XBRL_FILES[base]))
            return httpx.Response(404)
        return httpx.Response(404)

    def api_calls(self) -> list[httpx.Request]:
        return [r for r in self.requests if r.url.path.startswith("/api/")]


def nse_client(fake: FakeNse) -> nse.NseClient:
    return nse.NseClient(client=httpx.Client(transport=httpx.MockTransport(fake)), delay=0,
                         today=lambda: date(2026, 10, 23))


def assert_no_personal_data(requests: list[httpx.Request]) -> None:
    allowed = {"host", "user-agent", "accept", "accept-language", "accept-encoding", "referer", "connection", "cookie"}
    for r in requests:
        assert set(k.lower() for k in r.headers.keys()) <= allowed, r.headers
        assert r.headers["user-agent"] == nse.BROWSER_UA
        for k, v in r.headers.items():
            assert not PERSONAL.search(v), (k, v)
            if k.lower() == "cookie":
                assert v == "nsit=abc"
        assert not PERSONAL.search(str(r.url))


def test_nse_warms_cookies_then_calls_api_with_referer():
    fake = FakeNse()
    items = nse_client(fake).announcements("reliance", days=30)
    assert len(items) == 7
    first, api = fake.requests[0], fake.api_calls()[0]
    assert str(first.url) == "https://www.nseindia.com/"
    assert api.headers["referer"] == "https://www.nseindia.com/"
    assert api.headers["cookie"] == "nsit=abc"
    assert api.url.params["symbol"] == "RELIANCE"
    assert api.url.params["from_date"] == "23-09-2026" and api.url.params["to_date"] == "23-10-2026"
    assert_no_personal_data(fake.requests)


def test_nse_retries_warm_up_once_after_403():
    fake = FakeNse(refuse_api=1)
    rows = nse_client(fake).insider_trades("RELIANCE", days=90)
    assert len(rows) == 11
    homes = [r for r in fake.requests if r.url.path == "/"]
    assert len(homes) == 2 and len(fake.api_calls()) == 2
    assert_no_personal_data(fake.requests)


def test_nse_gives_up_after_second_403():
    fake = FakeNse(refuse_api=5)
    with pytest.raises(ProviderError, match="HTTP 403"):
        nse_client(fake).announcements("RELIANCE")
    assert len(fake.api_calls()) == 2  # no aggressive retrying


def test_nse_429_is_a_provider_error():
    fake = FakeNse(status=429)
    with pytest.raises(ProviderError, match="slow down"):
        nse_client(fake).announcements("RELIANCE")
    assert len(fake.api_calls()) == 1


def test_nse_garbage_is_a_provider_error():
    with pytest.raises(ProviderError, match="web page"):
        nse_client(FakeNse(body=b"<html>Please enable JavaScript</html>")).announcements("RELIANCE")
    with pytest.raises(ProviderError, match="unexpected shape"):
        nse_client(FakeNse(body=b'{"error": true}')).insider_trades("RELIANCE")
    with pytest.raises(ProviderError, match="not valid JSON"):
        nse_client(FakeNse(body=b"{not json")).announcements("RELIANCE")


def test_nse_network_failure_is_a_provider_error():
    def boom(req):
        raise httpx.ConnectError("down", request=req)

    c = nse.NseClient(client=httpx.Client(transport=httpx.MockTransport(boom)), delay=0)
    with pytest.raises(ProviderError, match="Could not reach NSE"):
        c.sec_list()


def test_nse_deals_sec_list_results():
    fake = FakeNse()
    c = nse_client(fake)
    assert len(c.deals("bulk", days=1)) == 24
    assert c.sec_list()["MRF"]["band_pct"] == 20.0
    hist = c.deals("bulk", days=3)  # 21, 22, 23 Oct 2026: three weekdays
    assert len([r for r in fake.api_calls() if "bulk-block" in r.url.path]) == 3
    assert len(hist) == 12
    one = c.deals("bulk", days=30, symbol="ravita")
    assert len(one) == 4 and fake.api_calls()[-1].url.params["symbol"] == "RAVITA"
    with pytest.raises(ProviderError):
        c.deals("huge")
    res = c.results("RELIANCE", quarters=2)
    assert [q["period_end"] for q in res] == [date(2026, 6, 30), date(2026, 3, 31)]
    assert all(q["consolidated"] for q in res)
    assert res[0]["revenue_cr"] == 311850.0 and res[0]["symbol"] == "RELIANCE"
    assert res[0]["filed_at"] == datetime(2026, 7, 17, 19, 50, 3, tzinfo=IST)
    assert not any("corporates-financial-results" in r.url.path for r in fake.requests)  # enough filings
    assert_no_personal_data(fake.requests)


def test_nse_results_falls_back_to_standalone_and_skips_unreadable_files():
    data = json.loads(raw("results-integrated-RELIANCE.json"))
    data["data"] = [x for x in data["data"] if x["consolidated"] == "Standalone"]
    fake = FakeNse(body=json.dumps(data).encode())
    with pytest.raises(ProviderError, match="could be read"):  # standalone XBRL files are not in the fixtures
        nse_client(fake).results("RELIANCE", quarters=2)
    xbrl = [r for r in fake.requests if r.url.host == "nsearchives.nseindia.com"]
    assert len(xbrl) == 2 and "1695739" in str(xbrl[0].url)  # the standalone June 2026 file


def test_nse_waits_between_calls(monkeypatch):
    slept = []
    monkeypatch.setattr(nse.time, "sleep", lambda s: slept.append(s))
    c = nse.NseClient(client=httpx.Client(transport=httpx.MockTransport(FakeNse())), delay=3.0)
    c.sec_list()
    c.sec_list()
    assert slept and all(2.9 < s <= 3.0 for s in slept[-1:])
    assert nse.NSE_DELAY >= 3.0 and nse.TIMEOUT == 20.0


def test_google_news_client():
    seen = []

    def handler(req):
        seen.append(req)
        return httpx.Response(200, content=raw("gnews-HDFCBANK.xml"))

    c = nse.GoogleNewsClient(client=httpx.Client(transport=httpx.MockTransport(handler)), delay=0)
    items = c.headlines("HDFCBANK", "HDFC Bank Limited", days=14)
    assert len(items) == 25
    q = seen[0].url.params
    assert q["q"] == '"HDFC Bank" when:14d'
    assert (q["hl"], q["gl"], q["ceid"]) == ("en-IN", "IN", "IN:en")
    assert nse.GoogleNewsClient.query("M&M", None, 2) == '"M&M" NSE share when:2d'
    assert_no_personal_data(seen)


@pytest.mark.parametrize("status,body,match", [
    (429, b"", "slow down"),
    (500, b"", "HTTP 500"),
    (200, b"<html><body>captcha", "not a news feed"),
])
def test_google_news_errors(status, body, match):
    c = nse.GoogleNewsClient(client=httpx.Client(transport=httpx.MockTransport(
        lambda req: httpx.Response(status, content=body))), delay=0)
    with pytest.raises(ProviderError, match=match):
        c.headlines("HDFCBANK", "HDFC Bank")


def test_labels():
    assert nse.NSE_LABEL == "From NSE's website (unofficial, personal use)"
    assert nse.GNEWS_LABEL == "Headlines from Google News (India)"
