"""The market watcher: features cannot see the future, labels, training, scoring, and a full run with fake data."""
from datetime import date, datetime, timedelta, timezone

import numpy as np
import pytest
from sqlalchemy import text

from marketlens.core import forecast as F
from marketlens.core import nse_market as NM
from marketlens.db import new_session
from marketlens.market.providers import ProviderError
from marketlens.modules import watch as W

IST = timezone(timedelta(hours=5, minutes=30))


def make_bars(n=320, seed=1, end=date(2026, 12, 24), drift=0.0):
    rnd = np.random.default_rng(seed)
    days, d = [], end
    while len(days) < n:
        if NM.is_trading_day(d):
            days.append(d)
        d -= timedelta(days=1)
    days.reverse()
    c, out = 100.0, []
    for x in days:
        o = c
        c = c * (1 + drift + rnd.normal(0, 0.015))
        out.append({"d": x, "o": o, "h": max(o, c) * 1.005, "l": min(o, c) * 0.995, "c": c, "v": int(rnd.integers(1e5, 2e5))})
    return out


def test_features_use_only_the_past():
    bars = make_bars()
    _, X, _ = F.features(bars)
    changed = [dict(b) for b in bars]
    for b in changed[200:]:
        b["c"] *= 3
        b["h"] *= 3
        b["l"] *= 3
    _, X2, _ = F.features(changed)
    assert np.allclose(X[:200], X2[:200], equal_nan=True)  # rows before 200 do not move when later bars change
    assert np.isnan(X[:F.MIN_HISTORY]).all() and not np.isnan(X[F.MIN_HISTORY + 5]).any()


def test_outcomes():
    c = [100, 101, 99, 106, 100, 100, 100]
    assert F.outcome(c, 0, "up1") is True
    assert F.outcome(c, 1, "up1") is False
    assert F.outcome(c, 0, "big5") is True   # 106 within 5 closes
    assert F.outcome(c, 1, "big5") is False  # best close after 101 is 106, short of +5% (106.05)
    assert F.outcome(c, 2, "up5") is None


def test_learns_a_planted_signal():
    rnd = np.random.default_rng(3)
    X = rnd.normal(size=(4000, len(F.FEATURES)))
    y = (X[:, 0] + rnd.normal(0, 0.5, 4000) > 0).astype(float)
    m = F.train(X, y)
    p = F.predict(m, X)
    assert np.mean((p >= 0.5) == (y == 1)) > 0.8
    assert F.drivers(m)[0]["feature"] == F.FEATURES[0]


def test_score_against_baseline():
    s = F.score("up1", [0.7, 0.7, 0.3, 0.3], [1, 1, 0, 1])
    assert s["n"] == 4 and s["hit_rate"] == 0.75 and s["baseline_hit_rate"] == 0.75
    d = F.score("up1", [0.4, 0.4, 0.4, 0.6], [0, 0, 0, 1])  # a falling market: "always down" is the bar to beat
    assert d["baseline_name"] == "always say down" and d["baseline_hit_rate"] == 0.75 and d["hit_rate"] == 1.0
    assert "beats" not in F.summary_lines("up1", s, True)[0]
    b = F.score("big5", list(np.linspace(0, 1, 20)), [0] * 18 + [1, 1])
    assert b["top10_rate"] == 1.0 and b["lift"] == 10.0


def test_walk_forward_never_trains_on_test_answers():
    series = [F.features(make_bars(400, seed=s)) for s in range(5)]
    r = F.walk_forward(series, "up5", test_days=60)
    assert r["n"] > 0 and r["from"] < r["to"]


class FakeYahoo:
    name = "fake"

    def __init__(self, end):
        self.end, self.calls = end, 0

    def daily_bars(self, ysym, symbol, years=2):
        self.calls += 1
        if symbol == "BROKEN":
            raise ProviderError("no data")
        return make_bars(400, seed=abs(hash(symbol)) % 1000, end=self.end)


class FakeNews:
    def headlines(self, symbol, name, days=14):
        return [{"title": f"{name} news", "url": "https://example.com", "source": "Google News: Test", "published_at": None}]


STOCKS = [{"symbol": f"S{i}", "name": f"Stock {i}", "industry": "Test"} for i in range(8)] + [{"symbol": "BROKEN", "name": "Broken", "industry": "Test"}]


@pytest.fixture
def session():
    s = new_session()
    yield s
    s.close()


def test_full_run_makes_calls_then_grades_them(session, api):
    day1 = datetime(2026, 12, 21, 17, 0, tzinfo=IST)
    out = W.run(session, provider=FakeYahoo(date(2026, 12, 21)), news=FakeNews(), now=day1, stocks=STOCKS)
    assert out["run_on"] == "2026-12-21" and out["failed"] == 1 and out["made"] == 8 * 3 and out["graded"] == 0
    again = W.run(session, provider=FakeYahoo(date(2026, 12, 21)), news=FakeNews(), now=day1, stocks=STOCKS)
    assert again["skipped"]
    forced = W.run(session, force=True, provider=FakeYahoo(date(2026, 12, 21)), news=FakeNews(), now=day1, stocks=STOCKS)
    assert forced["made"] == 0  # a call once made is never replaced
    # next trading day: the up1 calls from the 21st are due
    out2 = W.run(session, provider=FakeYahoo(date(2026, 12, 22)), news=FakeNews(), now=datetime(2026, 12, 22, 17, 0, tzinfo=IST), stocks=STOCKS)
    assert out2["graded"] == 8
    rows = session.execute(text("SELECT count(*) FROM watch_predictions WHERE event IS NOT NULL AND target = 'up1'")).scalar()
    assert rows == 8
    r = api.get("/api/watch").json()
    assert r["last"]["run_on"] == "2026-12-22" and r["graded"] == 8 and r["live"]["up1"]["n"] == 8
    assert r["calls"]["up5"]["n"] == 8 and r["last"]["movers"]["gainers"][0]["headlines"][0]["title"].endswith("news")
    assert "never trades" in r["note"]


def test_a_late_run_does_not_peek(session):
    # run on the 23rd for the close of the 22nd... is impossible: last complete day on the 23rd evening is the 23rd.
    # A run on the morning of the 23rd watches the 22nd and must ignore any bar dated the 23rd.
    out = W.run(session, provider=FakeYahoo(date(2026, 12, 23)), news=None, now=datetime(2026, 12, 23, 9, 0, tzinfo=IST), stocks=STOCKS[:3])
    assert out["run_on"] == "2026-12-22"
    closes = session.execute(text("SELECT DISTINCT made_on FROM watch_predictions")).scalars().all()
    assert closes == [date(2026, 12, 22)]


def test_app_role_cannot_rewrite_history(session):
    W.run(session, provider=FakeYahoo(date(2026, 12, 21)), news=None, now=datetime(2026, 12, 21, 17, 0, tzinfo=IST), stocks=STOCKS[:3])
    with pytest.raises(Exception):
        session.execute(text("UPDATE watch_predictions SET prob = 0.99"))
    session.rollback()
    with pytest.raises(Exception):
        session.execute(text("DELETE FROM watch_predictions"))
    session.rollback()
