"""Pure domain logic: no database needed."""
import math
from datetime import date, timedelta

import httpx
import pytest

from marketlens.core import analysis as A
from marketlens.core import backtest as B
from marketlens.core import costs as K
from marketlens.core import indicators as ind
from marketlens.core import paper as PR
from marketlens.core import rules as R
from marketlens.core.csvio import CsvError, parse_bars, parse_transactions
from marketlens.core.sample import sample_bars, sample_fundamentals, fundamental_facts
from marketlens.market.providers import ProviderError, YahooProvider

ZERO = {k: 0 for k in K.DEFAULT_COSTS}


def bars_from(closes, opens=None, highs=None, lows=None, start=date(2025, 1, 6)):
    out, d = [], start
    for i, c in enumerate(closes):
        while d.weekday() >= 5:
            d += timedelta(days=1)
        o = opens[i] if opens else c
        out.append({"d": d, "o": o, "h": highs[i] if highs else max(o, c), "l": lows[i] if lows else min(o, c), "c": c, "v": 1000})
        d += timedelta(days=1)
    return out


# ---------- indicators and rules ----------

def test_indicators_never_use_future_bars():
    closes = [100 + math.sin(i / 3) * 5 + i * 0.1 for i in range(80)]
    changed = closes[:50] + [c * 3 for c in closes[50:]]
    for f in (lambda v: ind.sma(v, 10), lambda v: ind.ema(v, 10), lambda v: ind.rsi(v, 14), lambda v: ind.highest_prev(v, 20), lambda v: ind.change_pct(v, 5)):
        a, b = f(closes), f(changed)
        assert all((math.isnan(x) and math.isnan(y)) or x == y for x, y in zip(a[:50], b[:50]))


def test_highest_excludes_today_so_breakouts_are_possible():
    h = ind.highest_prev([1, 2, 3, 10], 3)
    assert math.isnan(h[2]) and h[3] == 3


def test_rule_parser_accepts_and_explains():
    c = R.parse_condition("SMA(20)  crosses above sma(50)")
    assert c.op == "crosses above" and c.left.n == 20 and c.right.n == 50
    for bad, msg in (("foo(3) > 2", "Unknown indicator"), ("3 > 2", "two numbers"), ("close sma(5)", "Missing a comparison"), ("sma(0) > 1", "1 to 400")):
        with pytest.raises(R.RuleError, match=msg):
            R.parse_condition(bad)


def test_validate_needs_entry_and_an_exit():
    assert "Add at least one entry rule" in R.validate({"exit": ["close < 1"]})
    assert "Add an exit rule, a stop loss or a target" in R.validate({"entry": ["close > 1"]})
    assert R.validate({"entry": ["close > 1"], "stop_loss_pct": 5}) == []


# ---------- backtest ----------

def test_signal_on_close_fills_at_next_open_with_slippage():
    closes = [10, 10, 10, 12, 13, 14, 14, 9, 9, 9]
    opens = [10, 10, 10, 11, 12.5, 13.5, 14, 10, 9, 9]
    bars = bars_from(closes, opens)
    rules = {"entry": ["close > 11"], "exit": ["close < 10"]}
    r = B.backtest(bars, rules, capital=10000, costs={**ZERO, "slippage_bps": 10})
    t = r["trades"][0]
    assert t["signal_date"] == bars[3]["d"].isoformat()
    assert t["entry_date"] == bars[4]["d"].isoformat()
    assert t["entry_price"] == pytest.approx(12.5 * 1.001, abs=0.01)  # next open, worse by 10 bps
    assert t["exit_date"] == bars[8]["d"].isoformat() and t["exit_price"] == pytest.approx(9 * 0.999, abs=0.01)


def test_backtest_has_no_look_ahead():
    bars = sample_bars("INFY")[:400]
    rules = R.from_template("ma_cross", {"fast": 10, "slow": 30})
    full = B.backtest(bars, rules, costs=ZERO)
    cut = B.backtest(bars[:300], rules, costs=ZERO)
    # the first 298 days of account value cannot depend on days after day 300
    assert [e["v"] for e in full["equity"][:298]] == [e["v"] for e in cut["equity"][:298]]


def test_signal_on_last_bar_is_pending_not_traded():
    bars = bars_from([10, 10, 10, 10, 15])
    r = B.backtest(bars, {"entry": ["close > 12"], "exit": ["close < 5"]}, costs=ZERO)
    assert r["trades"] == [] and r["pending_at_end"]["side"] == "buy"


def test_charges_are_paid_and_lower_the_return():
    bars = sample_bars("ICICIBANK")
    rules = R.from_template("breakout")
    free = B.backtest(bars, rules, costs=ZERO)["metrics"]
    paid = B.backtest(bars, rules)["metrics"]
    assert paid["costs_paid"] > 0 and free["costs_paid"] == 0
    assert paid["end_value"] < free["end_value"]


def test_indian_delivery_charges_for_one_lakh_buy():
    c = K.trade_costs("buy", 100000)
    assert c["brokerage"] == 20  # 0.03% would be 30, capped at 20
    assert c["stt"] == pytest.approx(100) and c["stamp"] == pytest.approx(15)
    assert c["total"] == pytest.approx(20 + 100 + 2.97 + 0.1 + 15 + 0.18 * (20 + 2.97 + 0.1), abs=0.01)
    assert K.trade_costs("sell", 100000)["stamp"] == 0


def test_stop_loss_gap_fills_at_the_open_and_stop_wins_ties():
    closes = [10, 10, 11, 11, 11, 11]
    opens = [10, 10, 10, 11, 8, 11]
    highs = [10, 10, 11, 11, 8.5, 11]
    lows = [10, 10, 10, 11, 7.5, 11]
    bars = bars_from(closes, opens, highs, lows)
    r = B.backtest(bars, {"entry": ["close > 10.5"], "stop_loss_pct": 10}, costs=ZERO)
    t = r["trades"][0]
    assert t["reason"] == "stop loss" and t["exit_price"] == 8  # gapped below the 9.9 stop: filled at the open
    bars2 = bars_from([10, 10, 11, 11, 11], [10, 10, 10, 11, 11], [10, 10, 11, 11, 13], [10, 10, 10, 11, 9])
    t2 = B.backtest(bars2, {"entry": ["close > 10.5"], "stop_loss_pct": 10, "take_profit_pct": 10}, costs=ZERO)["trades"][0]
    assert t2["reason"] == "stop loss"


def test_metrics_profit_factor_and_drawdown():
    assert B.max_drawdown([100, 120, 90, 130]) == pytest.approx(-0.25)
    eq = [{"d": date(2025, 1, 1), "v": 100}, {"d": date(2026, 1, 1), "v": 110}]
    m = B.metrics(eq, [{"pnl": 10}], 2, 100)
    assert m["profit_factor"] is None and m["no_losing_trades"] and m["cagr"] == pytest.approx(0.1, abs=0.002)


def test_buy_and_hold_split_and_sensitivity():
    bars = sample_bars("TCS")
    h = B.buy_and_hold(bars)
    assert h["metrics"]["exposure"] == 1
    s = B.split_test(bars, R.from_template("rsi_revert"))
    assert s["in_to"] < s["out_from"] and "out_of_sample" in s
    grid = B.sensitivity(bars, "ma_cross", {"fast": 20, "slow": 50})
    cells = [c for row in grid["rows"] for c in row["cells"]]
    assert any(c.get("skip") for c in cells)  # fast 50 / slow 50 makes no sense and is skipped
    assert grid["total"] == sum(1 for c in cells if not c.get("skip"))


# ---------- sizing, portfolio, risk ----------

def test_position_size_by_risk_and_cap():
    r = K.position_size(100000, 1, 100, 95, 115, costs=ZERO)
    assert r["qty"] == 200 and r["reward_to_risk"] == 3 and r["capped_by"] == "risk"
    capped = K.position_size(100000, 1, 100, 95, max_position_pct=10)
    assert capped["qty"] == 100 and capped["capped_by"] == "position cap"
    with pytest.raises(ValueError):
        K.position_size(100000, 1, 100, 105)


def test_average_cost_and_realised_gain():
    tx = [{"d": date(2025, 1, 1), "symbol": "X", "side": "buy", "qty": 10, "price": 100, "fees": 0},
          {"d": date(2025, 2, 1), "symbol": "X", "side": "buy", "qty": 10, "price": 120, "fees": 0},
          {"d": date(2025, 3, 1), "symbol": "X", "side": "sell", "qty": 5, "price": 130, "fees": 0}]
    r = A.positions_from(tx)
    p = r["positions"][0]
    assert p["qty"] == 15 and p["cost"] == pytest.approx(1650) and r["realized"] == pytest.approx(100)
    with pytest.raises(ValueError, match="only 15 held"):
        A.positions_from(tx + [{"d": date(2025, 4, 1), "symbol": "X", "side": "sell", "qty": 16, "price": 1}])


def test_portfolio_summary_flags_concentration():
    tx = [{"d": date(2025, 1, 1), "symbol": "A", "side": "buy", "qty": 100, "price": 100, "fees": 0},
          {"d": date(2025, 1, 1), "symbol": "B", "side": "buy", "qty": 10, "price": 100, "fees": 0}]
    s = A.portfolio_summary(tx, 20000, lambda s: 110, {"A": "Banks", "B": "Banks"}.get)
    assert s["cash"] == 9000 and s["total"] == 9000 + 110 * 110
    codes = {w["code"] for w in s["warnings"]}
    assert {"STOCK_CONCENTRATION", "SECTOR_CONCENTRATION"} <= codes


def _checks(**kw):
    base = dict(cash=100000, positions={}, price_of=lambda s: 100, risk={}, kill_switch=False, kill_reason="", side="buy", symbol="X", qty=10,
                order_type="market", limit=None, price=100, data_day=date(2026, 12, 23), today=date(2026, 12, 24), day_start_equity=100000)
    base.update(kw)
    return {c["name"]: c for c in PR.pre_trade_checks(**base)}


def test_risk_checks_kill_switch_stale_data_caps_and_daily_loss():
    assert all(c["ok"] for c in _checks().values())
    assert not _checks(kill_switch=True, kill_reason="cooling off")["Kill switch off"]["ok"]
    assert not _checks(data_day=date(2026, 12, 1))["Price data is fresh"]["ok"]
    assert not _checks(qty=300)["Position cap"]["ok"]
    assert not _checks(day_start_equity=110000)["Daily loss limit"]["ok"]  # down 9% today, limit 3%
    assert not _checks(side="sell")["Have the shares"]["ok"]


# ---------- CSV ----------

def test_price_csv_parses_day_first_dates_and_rejects_bad_rows():
    bars = parse_bars("Date,Open,High,Low,Close,Volume\n02-01-2026,10,11,9,10.5,100\n01-01-2026,9,10,8,9.5,50\n")
    assert [b["d"] for b in bars] == [date(2026, 1, 1), date(2026, 1, 2)]
    with pytest.raises(CsvError, match="Line 2: high must be the highest"):
        parse_bars("date,open,high,low,close\n2026-01-01,10,9,8,10\n")
    with pytest.raises(CsvError, match="Missing column: close"):
        parse_bars("date,open,high,low\n2026-01-01,1,1,1\n")


def test_transaction_csv():
    rows = parse_transactions("date,symbol,side,qty,price,fees\n1-Dec-2026,TCS.NS,BUY,5,3500,12\n", {"TCS"})
    assert rows[0]["symbol"] == "TCS" and rows[0]["side"] == "buy" and rows[0]["d"] == date(2026, 12, 1)
    with pytest.raises(CsvError, match="not in the list"):
        parse_transactions("date,symbol,side,qty,price\n2026-12-01,ACME,buy,1,10\n", {"TCS"})
    with pytest.raises(CsvError, match="whole number"):
        parse_transactions("date,symbol,side,qty,price\n2026-12-01,TCS,buy,1.5,10\n", {"TCS"})


# ---------- sample data, signals, theses, screener ----------

def test_sample_data_is_repeatable_and_weekdays_only():
    a, b = sample_bars("RELIANCE", date(2026, 6, 30)), sample_bars("RELIANCE", date(2026, 6, 30))
    assert a == b and all(x["d"].weekday() < 5 for x in a) and all(x["l"] <= min(x["o"], x["c"]) for x in a)
    f = sample_fundamentals("TCS", date(2026, 12, 23))
    assert f["source"] == "SAMPLE" and f["quarters"][-1]["period"] == "Q2 FY27"


def test_signals_are_structured_objects_not_bare_buy_sell():
    found = []
    for sym in ["RELIANCE", "TCS", "SBIN", "BHARTIARTL", "ICICIBANK", "ITC", "LT", "TITAN"]:
        bars = sample_bars(sym)
        for n in range(len(bars) - 60, len(bars)):
            found += A.signals_for(sym, bars[:n], "SAMPLE")
        if found:
            break
    assert found
    s = found[0]
    assert {"conditions", "contrary", "invalidation", "limitations", "risk", "rule_version", "data_time"} <= set(s)
    assert "BUY" not in str(s) and "SELL" not in str(s)


def test_thesis_check_flags_challenged_and_overdue():
    facts = {"roe_pct": 9.0, "period": "Q2 FY27", "source": "SAMPLE"}
    r = A.check_thesis([{"text": "ROE above 12", "metric": "roe_pct", "op": ">=", "value": 12}, {"text": "Good management"}],
                       date(2026, 1, 1), facts, None, date(2026, 12, 24))
    assert r["status"] == "Challenged by new data" and r["overdue"] and r["results"][1]["status"] == "manual"
    assert "your line: at least 12%" in r["results"][0]["detail"]


def test_screener_explains_each_check():
    rows = [{"symbol": "A", "pe": 20, "roe_pct": 18}, {"symbol": "B", "pe": 60, "roe_pct": None}]
    out = A.screen(rows, [{"field": "pe", "op": "<=", "value": 40}, {"field": "roe_pct", "op": ">=", "value": 15}], "roe_pct")
    assert out[0]["symbol"] == "A" and out[0]["passed"]
    assert "fails" in out[1]["checks"][0]["text"] and out[1]["checks"][1]["text"] == "ROE: no data"


# ---------- Yahoo provider parsing (no network: a fake transport) ----------

def _yahoo(handler):
    return YahooProvider(url="https://example.test/{symbol}", delay=0, client=httpx.Client(transport=httpx.MockTransport(handler)))


def test_yahoo_parser_skips_holiday_nulls():
    ts = [1764561600, 1764648000, 1764734400]  # 1, 2, 3 Dec 2025 (04:00 UTC, IST mornings)
    body = {"chart": {"result": [{"timestamp": ts, "indicators": {"quote": [{"open": [10, None, 11], "high": [11, None, 12], "low": [9, None, 10],
                                                                             "close": [10.5, None, 11.5], "volume": [100, None, 200]}]}}]}}
    p = _yahoo(lambda req: httpx.Response(200, json=body))
    bars = p.daily_bars("TCS.NS", "TCS")
    assert [b["c"] for b in bars] == [10.5, 11.5] and bars[0]["d"] == date(2025, 12, 1)


def test_yahoo_errors_become_provider_errors():
    with pytest.raises(ProviderError, match="429"):
        _yahoo(lambda req: httpx.Response(429)).daily_bars("TCS.NS", "TCS")
    with pytest.raises(ProviderError, match="unexpected shape"):
        _yahoo(lambda req: httpx.Response(200, json={"chart": {"result": None}})).daily_bars("TCS.NS", "TCS")


def test_number_formatting_never_prints_a_negative_zero():
    assert A.fmt_num(-0.004, 2) == "0.00" and A.fmt_pct(-0.0004) == "0.0%" and A.fmt_pct(0.00004) == "0.0%"
    assert A.fmt_pct(-0.0004, 2) == "-0.04%"
    assert A.money(-0.001) == "₹0.00" and A.money(-0.4, 0) == "₹0" and A.money(-0.6, 0) == "-₹1"
    assert A.money(1234567.5, 0, plus=True) == "+₹12,34,568" and A.money(0.2, 0, plus=True) == "₹0"
    assert A.sign_of(-0.004, 2) == 0 and A.sign_of(-0.006, 2) == -1


def test_trend_word_and_recent_cross():
    assert A.trend_word(110, 100, 90)["word"] == "Uptrend"
    assert A.trend_word(80, 100, 90)["word"] == "Downtrend"
    assert A.trend_word(95, 100, 90)["word"] == "Sideways"
    assert A.trend_word(95, 90, None)["word"] == "Uptrend"
    assert A.trend_word(95, None, None)["key"] == "none"
    assert "above its 50-day average (₹100.00) and above its 200-day" in A.trend_word(110, 100, 90)["text"]
    closes = [200 - i * 0.2 if i < 230 else 154 + (i - 229) * 8 for i in range(260)]
    assert A.recent_cross(closes, 40)["kind"] == "golden"


def test_plain_read_compares_pe_with_sector_peers_and_gives_no_advice():
    assert [A.rsi_band(v)["band"] for v in (25, 50, 75)] == ["oversold", "neutral", "overbought"]
    peers = [{"symbol": "A", "sector": "Banks", "pe": 10}, {"symbol": "B", "sector": "Banks", "pe": 20}, {"symbol": "C", "sector": "Banks", "pe": 30}, {"symbol": "D", "sector": "IT", "pe": 50}]
    r = A.plain_read({"symbol": "C", "sector": "Banks", "price": 100, "sma50": 90, "sma200": 80, "rsi14": 50, "pe": 30, "roe_pct": 18, "debt_to_equity": 0.3}, peers)
    assert [x["key"] for x in r] == ["trend", "momentum", "valuation", "quality"]
    val = r[2]
    assert val["median"] == 20 and "above the median 20.0x" in val["headline"]
    assert A.plain_read({"symbol": "D", "sector": "IT", "price": 1, "pe": 50}, peers)[2]["group"] == 4
    assert not any(w in (x["headline"] + x["text"] + x["why"]).lower().split() for x in r for w in ("buy", "sell"))


def test_watch_summary_movers_and_vs_index():
    s = A.watch_summary([{"symbol": "A", "change_pct": 0.01, "above_sma200": 0.05}, {"symbol": "B", "change_pct": -0.02, "above_sma200": -0.15},
                         {"symbol": "C", "change_pct": 0.00001, "above_sma200": -0.12}])
    assert s["text"] == "1 of 3 up today. Biggest move: B -2.0%. 2 stocks are more than 10% below their 200-day average."
    m = A.movers([{"symbol": k, "gain": g} for k, g in [("A", 500), ("B", -300), ("C", 900), ("D", -50), ("E", 10), ("F", 20), ("G", 0)]])
    assert [x["symbol"] for x in m["up"]] == ["C", "A", "F"] and [x["symbol"] for x in m["down"]] == ["B", "D"] and m["total"] == 1080
    v = A.vs_index(0.142, 0.448, "3 Feb 2025", "the Nifty 50")
    assert abs(v["pp"] + 30.6) < 1e-9 and "30.6 percentage points behind the index" in v["text"]
    assert "level with" in A.vs_index(0.1, 0.1004, "3 Feb 2025")["text"]


def test_screen_summary_names_the_rule_that_removed_most():
    filters = [{"field": "roe_pct", "op": ">=", "value": 15}, {"field": "pe", "op": "<=", "value": 40}]
    rows = [{"symbol": "A", "roe_pct": 20, "pe": 50}, {"symbol": "B", "roe_pct": 20, "pe": 60}, {"symbol": "C", "roe_pct": 10, "pe": 70}, {"symbol": "D", "roe_pct": 20, "pe": 10}]
    s = A.screen_summary(A.screen(rows, filters, "roe_pct"), filters)
    assert s["top"]["field"] == "pe" and s["top"]["failed"] == 3 and s["top"]["only_this"] == 2
    assert s["text"].startswith('"P/E at most 40x" removed the most: 3 of 4 stocks fail it (2 fail only that rule')
    assert A.screen_summary(A.screen([{"symbol": "A", "roe_pct": 30, "pe": 5}], filters), filters)["text"] == "Every stock passes every rule."


def test_backtest_verdict_compares_with_buy_and_hold():
    t = A.backtest_verdict({"total_return": -0.196, "trades": 13, "win_rate": 0.23}, {"total_return": 0.275}, "ICICIBANK")
    assert t == "Lost 19.6% while simply holding ICICIBANK made 27.5%. The rules did 47.1 points worse than holding. Win rate 23%, so most trades lost."
    assert A.backtest_verdict({"total_return": 0.3, "trades": 4, "win_rate": 0.75}, {"total_return": -0.1}, "X").startswith("Made 30.0% while simply holding X lost 10.0%. The rules did 40.0 points better")
    assert A.backtest_verdict({"total_return": 0.0, "trades": 0, "win_rate": None}, None, "X") == "Made 0.0%. No trades were made."


# ---------- research snapshot (mirrors the prototype's core.js tests) ----------

def test_relative_performance_against_the_index():
    st = bars_from([100 + i * 0.2 for i in range(300)])
    ix = bars_from([1000.0] * 300)
    r = A.relative_performance(st, ix, "XYZ", "the index")
    assert [x["key"] for x in r["rows"]] == ["1M", "3M", "1Y"] and r["basis"] == "1Y"
    y = r["rows"][2]
    assert math.isclose(y["stock"], st[-1]["c"] / st[-253]["c"] - 1) and math.isclose(y["index"], 0, abs_tol=1e-12)
    assert r["text"].startswith("Over 1 year XYZ is up ") and "XYZ beat it by" in r["text"]
    short = A.relative_performance(st[:40], ix, "XYZ")
    assert short["rows"][2]["stock"] is None and short["basis"] == "1M"
    assert A.relative_performance([], ix, "XYZ")["text"].startswith("Not enough price history")


def test_risk_profile_beta_weekly_move_and_drawdown():
    import random
    rnd = random.Random(7)
    ir = [rnd.gauss(0, 0.01) for _ in range(260)]
    idx, stk = [1000.0], [100.0]
    for r in ir:
        idx.append(idx[-1] * (1 + r))
        stk.append(stk[-1] * (1 + 2 * r))  # moves exactly twice as much as the index every day
    ib, sb = bars_from(idx), bars_from(stk)
    p = A.risk_profile(sb, ib, "XYZ", "the index", others_weekly=[0.01, 0.02, 0.03])
    assert abs(p["beta"] - 2) < 0.02 and p["weekly"] > 1.6 * p["index_weekly"]
    assert "bumpier than the index" in p["text"] and "Beta 2.00" in p["text"] and p["days"] == 253
    assert p["max_drawdown"] < 0 and p["drawdown_from"] < p["drawdown_to"] and p["worst_day"] == min(sb[i]["c"] / sb[i - 1]["c"] - 1 for i in range(len(sb) - 252, len(sb)))
    assert p["level"] in ("low", "medium", "high") and p["median_weekly"] == 0.02
    calm = A.risk_profile(ib, ib, "IDX", "the index")
    assert abs(calm["beta"] - 1) < 1e-9 and "about as bumpy as" in calm["text"] and calm["level"] is None
    assert A.risk_profile(sb[:50], ib, "XYZ") is None
    alone = A.risk_profile(sb, None, "XYZ")
    assert alone["beta"] is None and alone["index_weekly"] is None and "Beta" not in alone["text"]


def test_sample_stocks_move_with_the_index_like_the_prototype():
    end = date(2026, 12, 24)
    ix = sample_bars("NIFTY50", end)
    for sym in ["RELIANCE", "TCS", "HDFCBANK", "INFY", "ICICIBANK", "HINDUNILVR", "ITC", "SBIN", "BHARTIARTL", "LT", "KOTAKBANK", "AXISBANK", "MARUTI", "SUNPHARMA", "TITAN"]:
        b = A.risk_profile(sample_bars(sym, end), ix, sym)["beta"]
        assert 0.3 < b < 1.8, (sym, b)
    assert sample_bars("TCS", end)[-1]["c"] == 4757.02  # same value in tests/unit/marketlens.test.js: the generators match


def test_range_position_and_peer_compare():
    b = bars_from([*(100.0 + i for i in range(260)), 150.0], highs=[*(101.0 + i for i in range(260)), 151.0], lows=[*(99.0 + i for i in range(260)), 149.0])
    r = A.range_position(b)
    assert r["high"] == 360 and r["low"] == 108 and 0.1 < r["pos"] < 0.3 and "52-week range" in r["text"]
    assert A.range_position([]) is None
    rows = [{"symbol": "A", "sector": "IT", "ret1y": 0.10, "pe": 30, "roe_pct": 25, "op_margin_pct": 28, "revenue_growth_yoy": 0.08, "debt_to_equity": 0.1},
            {"symbol": "B", "sector": "IT", "ret1y": -0.05, "pe": 20, "roe_pct": 18, "op_margin_pct": 20, "revenue_growth_yoy": 0.08, "debt_to_equity": 0.3},
            {"symbol": "C", "sector": "Banks", "ret1y": 0.2, "pe": 15, "roe_pct": 14, "op_margin_pct": 35, "revenue_growth_yoy": 0.15, "debt_to_equity": 0}]
    p = A.peer_compare("A", rows)
    assert p["group"] == "sector" and [x["symbol"] for x in p["peers"]] == ["A", "B"] and p["sector_median"]["pe"] == 25 and p["all_median"]["pe"] == 20
    assert p["text"] == "Against the median of the 2 IT stocks here, A has higher 1-year return, higher P/E, higher ROE, wider operating margin and less debt."
    lone = A.peer_compare("C", rows)
    assert lone["group"] == "all" and lone["sector_median"] is None and "Banks has no other stock" in lone["text"] and len(lone["others"]) == 2
    assert A.peer_compare("Z", rows) is None


def test_checklist_rules():
    c = A.checklist({"sector": "IT", "roe_pct": 22, "debt_to_equity": 1.4, "revenue_growth_yoy": 0.12, "profit_growth_yoy": -0.03,
                     "op_margins": [20, 21, 20, 22, 18.5], "pe": 60, "pe_median": 30, "pe_group": "the 2 IT stocks here", "from_high": -0.25})
    assert [x["key"] for x in c["strengths"]] == ["roe", "rev"]
    assert [x["key"] for x in c["checks"]] == ["debt", "profit", "margin", "pe", "drawdown"]
    assert c["text"] == "2 strengths, 5 things to check." and "narrowed 1.5 points" in c["checks"][2]["text"]
    bank = A.checklist({"sector": "Banks", "roe_pct": 12, "debt_to_equity": 0, "revenue_growth_yoy": 0.05})
    assert bank["text"] == "0 strengths, 0 things to check." and "not used for banks" in bank["notes"][0]
    assert A.checklist({"roe_pct": 8})["text"] == "0 strengths, 1 thing to check."
