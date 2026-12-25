"""NSE calendar and tick rules, intraday charges, the odds simulator, and news / NSE data with fake clients."""
from datetime import date, datetime, timedelta, timezone

import pytest

from marketlens import worker
from marketlens.core import costs as C
from marketlens.core import nse_market as NM
from marketlens.core import odds as OD
from marketlens.core.sample import sample_bars
from marketlens.market.providers import ProviderError
from marketlens.modules import marketinfo as MI

IST = timezone(timedelta(hours=5, minutes=30))


# ---------- calendar ----------

def test_holidays_and_weekends():
    assert NM.holiday_name(date(2026, 12, 25)) == "Christmas"
    assert not NM.is_trading_day(date(2026, 12, 25))
    assert not NM.is_trading_day(date(2026, 12, 26))  # Saturday
    assert NM.is_trading_day(date(2026, 12, 24))
    assert NM.next_trading_day(date(2026, 12, 25)) == date(2026, 12, 28)
    assert NM.previous_trading_day(date(2026, 12, 28)) == date(2026, 12, 24)


def test_market_status_closed_on_holiday():
    s = NM.market_status(datetime(2026, 12, 25, 11, 0, tzinfo=IST))
    assert s["state"] == "holiday" and s["holiday"] == "Christmas"
    assert s["next_open"].startswith("2026-12-28T09:15")
    assert s["last_complete_day"] == "2026-12-24"


def test_market_status_open_and_after_close():
    assert NM.market_status(datetime(2026, 12, 24, 10, 0, tzinfo=IST))["state"] == "open"
    after = NM.market_status(datetime(2026, 12, 24, 16, 0, tzinfo=IST))
    assert after["state"] != "open" and after["last_complete_day"] == "2026-12-24"
    # before 15:30 the day is not complete yet
    assert NM.last_complete_trading_day(datetime(2026, 12, 24, 12, 0, tzinfo=IST)) == date(2026, 12, 23)


def test_tick_sizes():
    assert NM.tick_size(99) == 0.01
    assert NM.tick_size(500) == 0.05
    assert NM.tick_size(3500) == 0.10
    assert NM.tick_size(7000) == 0.50
    assert NM.tick_size(15000) == 1.00
    assert NM.tick_size(30000) == 5.00
    assert NM.round_to_tick(3456.17, "down") == 3456.1
    assert NM.round_to_tick(3456.17, "up") == 3456.2
    assert NM.round_to_tick(500.03) == 500.05
    assert NM.on_tick(500.05) and not NM.on_tick(500.03)


def test_intraday_stt_on_sell_side_only():
    costs = {**NM.INTRADAY_COSTS}
    buy, sell = C.trade_costs("buy", 100000, costs), C.trade_costs("sell", 100000, costs)
    assert sell["stt"] == pytest.approx(25.0)
    assert buy["stt"] == 0
    assert buy["stamp"] == pytest.approx(3.0)


# ---------- odds ----------

def test_odds_are_reproducible_and_sum_to_one():
    bars = sample_bars("TCS")
    last = bars[-1]["c"]
    a = OD.simulate(bars, last, last * 0.95, last * 1.10, runs=2000)
    b = OD.simulate(bars, last, last * 0.95, last * 1.10, runs=2000)
    assert a["p_target"] == b["p_target"]
    assert a["p_target"] + a["p_stop"] + a["p_neither"] == pytest.approx(1.0, abs=1e-6)
    assert a["reward_to_risk"] == pytest.approx(2.0, rel=1e-3)
    assert a["history"]["starts"] > 0


def test_odds_reject_bad_plans():
    bars = sample_bars("TCS")
    with pytest.raises(ValueError):
        OD.simulate(bars, 100, 105, 120)
    with pytest.raises(ValueError):
        OD.simulate(bars, 100, 95, 90)
    with pytest.raises(ValueError):
        OD.simulate(bars[:30], 100, 95, 120)


# ---------- API ----------

def test_market_status_route(api):
    r = api.get("/api/market/status").json()
    assert r["state"] and r["label"]
    assert "next_open" in r and r["source"]


def test_plan_size_intraday_and_ticks(api):
    r = api.post("/api/plans/size", json={"symbol": "TCS", "entry": 3456.17, "stop": 3400.03, "target": 3600,
                                          "capital": 100000, "risk_pct": 1, "product": "intraday"}).json()
    assert r["product"] == "intraday"
    assert r["nse"]["off_tick"]
    assert r["nse"]["suggested"]["stop"] == 3400.0
    assert api.post("/api/plans/size", json={"symbol": "TCS", "entry": 100, "stop": 95, "product": "margin"}).status_code == 422


def test_plan_odds_route(api):
    last = api.get("/api/research/TCS").json()
    price = (last.get("last") or {}).get("c") or last.get("price") or 3500
    r = api.post("/api/plans/odds", json={"symbol": "TCS", "entry": price, "stop": round(price * 0.95, 1),
                                          "target": round(price * 1.1, 1), "runs": 500}).json()
    assert 0 <= r["p_target"] <= 1 and "verdict" in r
    assert any("SAMPLE" in w for w in r.get("warnings", [])) or r["data"]["source"]
    assert api.post("/api/plans/odds", json={"symbol": "TCS", "entry": 100, "stop": 95}).status_code == 422
    assert api.post("/api/plans/odds", json={"symbol": "TCS", "entry": 100, "stop": 95, "target": 110, "runs": 5}).status_code == 422


class FakeNews:
    def __init__(self):
        self.calls = 0

    def headlines(self, symbol, name=None, days=14):
        self.calls += 1
        return [{"key": f"gn:{symbol}:1", "symbol": symbol, "published_at": datetime.now(timezone.utc),
                 "title": f"{symbol} wins a big order", "tag": "order", "url": "https://example.com/a", "source": MI.GNEWS_LABEL}]


class FakeNse:
    def announcements(self, symbol, days=30):
        return [{"key": f"ann:{symbol}:1", "symbol": symbol, "published_at": datetime.now(timezone.utc),
                 "title": "Board meeting to consider results", "tag": "board meeting", "url": "https://example.com/b", "source": MI.NSE_LABEL}]

    def insider_trades(self, symbol, days=90):
        return [{"key": f"pit:{symbol}:1", "symbol": symbol, "person": "A Promoter", "category": "Promoter", "action": "sell",
                 "value_inr": 5e7, "disclosed_at": date.today(), "trade_to": date.today()}]

    def results(self, symbol, quarters=6):
        return [{"period_end": date(2026, 9, 30), "consolidated": True, "filed_at": date(2026, 10, 15), "xbrl_url": "https://example.com/x",
                 "revenue": 100.0, "net_profit": 20.0},
                {"period_end": date(2026, 9, 30), "consolidated": False, "filed_at": date(2026, 10, 15), "xbrl_url": "https://example.com/y",
                 "revenue": 90.0, "net_profit": 18.0}]

    def deals(self, kind, days=30, symbol=None):
        return [{"key": f"{kind}:TCS:1", "symbol": "TCS", "d": date.today(), "client": "Big Fund", "side": "buy", "qty": 100000},
                {"key": f"{kind}:ZZZ:1", "symbol": "ZZZ", "d": date.today(), "client": "Other", "side": "sell", "qty": 5}]

    def sec_list(self):
        return {"TCS": {"band_pct": 20.0, "series": "EQ"}, "ZZZ": {"band_pct": 5.0, "series": "BE"}}


def test_info_off_by_default_for_nse(api):
    r = api.get("/api/info/TCS").json()
    assert r["status"]["nse"]["enabled"] is False and "MARKETLENS_NSE_DATA" in r["status"]["nse"]["note"]
    assert r["news"] == []


def test_info_refresh_with_fake_clients(api, monkeypatch):
    news = FakeNews()
    MI.use_clients(news=news, nse=FakeNse())
    j = api.post("/api/info/refresh", json={"symbols": ["TCS"]}).json()
    worker.drain()
    assert api.get(f"/api/jobs/{j['job_id']}").json()["status"] == "done"
    r = api.get("/api/info/TCS").json()
    assert r["news"][0]["title"] == "TCS wins a big order" and r["news"][0]["source"] == MI.GNEWS_LABEL
    assert r["announcements"][0]["source"] == MI.NSE_LABEL
    assert r["insiders"][0]["tag"] == "sell"
    assert len(r["results"]) == 1 and r["results"][0]["data"]["consolidated"] is True
    assert [d["symbol"] for d in r["deals"]] == ["TCS", "TCS"]  # bulk and block; ZZZ is not one of ours
    assert r["band"]["band_pct"] == 20.0
    # cached: a second refresh inside the cache window does not call again
    api.post("/api/info/refresh", json={"symbols": ["TCS"]})
    worker.drain()
    assert news.calls == 1
    st = api.get("/api/info/status").json()
    assert st["news"]["last"]["ok"] and st["nse"]["enabled"]
    # the plan now shows the band
    p = api.post("/api/plans/size", json={"symbol": "TCS", "entry": 100, "stop": 95, "target": 110}).json()
    assert p["nse"]["band"]["pct"] == 20.0


def test_info_refresh_failure_is_recorded(api):
    j = api.post("/api/info/refresh", json={"symbols": ["TCS"]}).json()  # conftest's offline news client fails
    worker.drain()
    assert api.get(f"/api/jobs/{j['job_id']}").json()["status"] == "done"
    r = api.get("/api/info/TCS").json()
    assert r["status"]["news"]["ok"] is False and "offline" in r["status"]["news"]["note"]


def test_today_shows_market_and_insider_selling(api):
    MI.use_clients(news=FakeNews(), nse=FakeNse())
    api.post("/api/transactions", json={"symbol": "TCS", "side": "buy", "qty": 10, "price": 3000, "d": "2026-01-05"})
    api.post("/api/info/refresh", json={"symbols": ["TCS"]})
    worker.drain()
    t = api.get("/api/today").json()
    assert "state" in t["market"]
    assert any("A Promoter" in (n.get("text") or n.get("title") or str(n)) for n in t["needs"])


def test_data_sources_mentions_nse_switch(api):
    r = api.get("/api/data/sources").json()
    assert r["nse_data"] is False and "MARKETLENS_NSE_DATA" in r["note"]
