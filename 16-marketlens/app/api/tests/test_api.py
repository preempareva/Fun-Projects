"""The HTTP API and the database rules behind it (row-level security, append-only tables, idempotent orders)."""
from datetime import date, timedelta

import pytest
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from conftest import Person, client_for
from marketlens import worker
from marketlens.core.sample import sample_bars
from marketlens.db import bind_user, new_session
from marketlens.market import providers
from marketlens.market import service as M
from marketlens.modules import ask
from marketlens.modules import paper as P
from marketlens.modules import portfolio as PF
from marketlens.modules import strategies as ST

D = sample_bars("TCS")[-30]["d"].isoformat()


# ---------- auth ----------

def test_signup_login_me_logout(api):
    me = api.get("/api/me").json()
    assert me["user"]["email"] == "carol@example.com" and "not investment advice" in me["disclaimer"]
    api.post("/api/auth/logout")
    api.cookies.clear()
    assert api.get("/api/me").status_code == 401
    c = client_for("carol@example.com", signup=False)
    assert c.get("/api/me").status_code == 200


def test_logout_ends_the_old_token_too(api):
    old = api.cookies.get("ml_session")
    assert old and api.post("/api/auth/logout").status_code == 200
    api.cookies.clear()
    api.cookies.set("ml_session", old)  # someone kept a copy of the cookie
    assert api.get("/api/me").status_code == 401


def test_login_throttle_trusts_only_the_proxy_hop():
    from starlette.requests import Request as SR

    from marketlens.main import _ip

    def req(peer, xff=None):
        headers = [(b"x-forwarded-for", xff.encode())] if xff else []
        return SR({"type": "http", "method": "POST", "path": "/", "headers": headers, "client": (peer, 1234)})
    # the web proxy (web/server.mjs) overwrites the header; if a client value slipped in front, only the last hop counts
    assert _ip(req("127.0.0.1", "6.6.6.6, 203.0.113.9")) == "203.0.113.9"
    assert _ip(req("127.0.0.1", "203.0.113.9")) == "203.0.113.9"
    assert _ip(req("198.51.100.4", "6.6.6.6")) == "198.51.100.4"  # header from a non-local peer is ignored
    assert _ip(req("127.0.0.1")) == "127.0.0.1"


def test_wrong_password_and_duplicate_email(api):
    c = client_for("x@example.com")
    c.cookies.clear()
    r = c.post("/api/auth/login", json={"email": "carol@example.com", "password": "wrong-password-1"})
    assert r.status_code == 401 and r.json()["error"]["code"] == "BAD_LOGIN"
    r = c.post("/api/auth/signup", json={"name": "c", "email": "CAROL@example.com", "password": "long-enough-pw"})
    assert r.status_code == 409


def test_repeated_wrong_passwords_are_throttled(api):
    api.cookies.clear()
    codes = [api.post("/api/auth/login", json={"email": "carol@example.com", "password": f"wrong-{i}-xxxxx"}).status_code for i in range(11)]
    assert codes[:10] == [401] * 10 and codes[10] == 429


def test_state_changes_need_the_app_header(api):
    r = api.post("/api/watchlist", json={"symbol": "TCS"}, headers={"X-MarketLens": "0"})
    assert r.status_code == 403


# ---------- row-level security ----------

def test_users_cannot_see_each_others_data():
    a, b = client_for("a@example.com"), client_for("b@example.com")
    a.post("/api/transactions", json={"d": D, "symbol": "TCS", "side": "buy", "qty": 5, "price": 3000})
    a.post("/api/watchlist", json={"symbol": "INFY"})
    t = a.post("/api/theses", json={"symbol": "TCS", "title": "mine"}).json()
    assert len(a.get("/api/portfolio").json()["transactions"]) == 1
    assert b.get("/api/portfolio").json()["transactions"] == []
    assert b.get("/api/watchlist").json() == []
    assert b.post(f"/api/theses/{t['id']}/evidence", json={"text": "x", "stance": "supports"}).status_code == 404
    txn_id = a.get("/api/portfolio").json()["transactions"][0]["id"]
    assert b.delete(f"/api/transactions/{txn_id}").status_code == 404
    assert len(a.get("/api/portfolio").json()["transactions"]) == 1


def test_database_hides_rows_even_without_a_user_filter(alice, bob):
    alice.run(lambda ctx: PF.add_txn(ctx, date.fromisoformat(D), "TCS", "buy", 1, 3000))
    db = new_session()
    try:
        assert db.execute(text("select count(*) from transactions")).scalar() == 0  # no user bound: nothing visible
        bind_user(db, bob.id)
        assert db.execute(text("select count(*) from transactions")).scalar() == 0
        with pytest.raises(DBAPIError):  # cannot write a row for someone else
            db.execute(text("insert into transactions (user_id, d, symbol, side, qty, price) values (:u, current_date, 'TCS', 'buy', 1, 1)"), {"u": alice.id})
    finally:
        db.rollback()
        db.close()


# ---------- portfolio ----------

def test_portfolio_maths_through_the_api(api):
    b1, b2 = sample_bars("TCS")[-30], sample_bars("TCS")[-20]
    api.post("/api/transactions", json={"d": b1["d"].isoformat(), "symbol": "TCS", "side": "buy", "qty": 10, "price": 3000, "fees": 10})
    api.post("/api/transactions", json={"d": b2["d"].isoformat(), "symbol": "TCS", "side": "sell", "qty": 4, "price": 3300, "fees": 5})
    p = api.get("/api/portfolio").json()
    h = p["holdings"][0]
    assert h["qty"] == 6 and h["avg_cost"] == pytest.approx(3001)
    assert p["realized"] == pytest.approx(4 * 3300 - 5 - 4 * 3001)
    # a new account has no made-up cash: account value is the holdings only
    assert p["cash"] == 0 and p["cash_tracked"] is False and p["total"] == pytest.approx(p["invested"])
    assert api.put("/api/settings", json={"start_cash": 700000}).status_code == 200
    p = api.get("/api/portfolio").json()
    assert p["cash"] == pytest.approx(700000 - 30010 + 13195) and p["cash_tracked"] is True
    assert h["price"] == sample_bars("TCS")[-1]["c"] and h["data"]["sample"] is True
    r = api.post("/api/transactions", json={"d": b2["d"].isoformat(), "symbol": "TCS", "side": "sell", "qty": 7, "price": 3300})
    assert r.status_code == 422 and "only 6 held" in r.json()["error"]["message"]
    perf = api.get("/api/portfolio/performance").json()
    assert perf["points"][0]["account"] == pytest.approx(100) and perf["max_drawdown"] <= 0


def test_transaction_csv_import_is_all_or_nothing(api):
    good = f"date,symbol,side,qty,price\n{D},TCS,buy,5,3000\n{D},INFY,buy,3,1500\n"
    assert api.post("/api/transactions/import", json={"csv": good}).json()["imported"] == 2
    bad = f"date,symbol,side,qty,price\n{D},ITC,buy,5,400\n{D},LT,sell,3,3000\n"
    r = api.post("/api/transactions/import", json={"csv": bad})
    assert r.status_code == 422 and "only 0 held" in r.json()["error"]["message"]
    assert len(api.get("/api/portfolio").json()["transactions"]) == 2


def test_transaction_csv_import_skips_bad_rows_and_duplicates(api):
    future = (date.today() + timedelta(days=30)).isoformat()
    csv = (f"date,symbol,side,qty,price\n{D},TCS,buy,5,3000\n{D},TCS,bonus,5,0.01\n"
           f"31-31-2026,TCS,buy,1,1\n{future},TCS,buy,1,3000\n")
    r = api.post("/api/transactions/import", json={"csv": csv})
    assert r.status_code == 200, r.text
    j = r.json()
    assert j["imported"] == 1 and j["skipped"] == 3 and j["duplicates"] == 0
    assert any("future" in e for e in j["errors"]) and any("buy or sell" in e for e in j["errors"]) and any("Date not understood" in e for e in j["errors"])
    again = api.post("/api/transactions/import", json={"csv": csv}).json()
    assert again["imported"] == 0 and again["duplicates"] == 1
    assert len(api.get("/api/portfolio").json()["transactions"]) == 1
    # a file where nothing is usable is a 4xx with a message, never a 500
    r = api.post("/api/transactions/import", json={"csv": "date,symbol,side,qty,price\n31-31-2026,TCS,buy,1,1\n"})
    assert r.status_code == 422 and "Date not understood" in r.json()["error"]["message"]


def test_zerodha_tradebook_import(api):
    z = ("symbol,isin,trade_date,exchange,segment,series,trade_type,auction,quantity,price,trade_id,order_id,order_execution_time\n"
         f"INFY,INE009A01021,{D},NSE,EQ,EQ,buy,false,10.000000,1500.50,55001,1100000001,{D}T09:20:11\n"
         f"INFY,INE009A01021,{D},NSE,EQ,EQ,buy,false,10.000000,1500.50,55002,1100000001,{D}T09:20:11\n"
         f"TCS,INE467B01029,{D},NSE,EQ,EQ,buy,false,3.000000,3800,55003,1100000002,{D}T10:01:00\n")
    j = api.post("/api/transactions/import", json={"csv": z}).json()
    assert j["imported"] == 3 and j["skipped"] == 0, j
    again = api.post("/api/transactions/import", json={"csv": z}).json()
    assert again["imported"] == 0 and again["duplicates"] == 3


def test_price_csv_import_wins_and_is_labelled(api):
    csv = "date,open,high,low,close,volume\n" + "\n".join(f"{(date(2026, 1, 1) + timedelta(days=i)).isoformat()},100,{101 + i},99,{100 + i},10" for i in range(5))
    r = api.post("/api/data/import/ITC", json={"csv": csv})
    assert r.json()["imported"] == 5
    q = api.get("/api/research/ITC").json()
    assert q["data"]["source"] == "csv" and q["close"] == 104 and "Your CSV import" in q["data"]["label"]
    assert api.post("/api/data/import/ITC", json={"csv": "date,open,high,low,close\n2026-01-01,1,0.5,1,1\n"}).status_code == 422


# ---------- market data providers ----------

class FakeYahoo:
    name = "yahoo"

    def __init__(self, fail=False):
        self.fail, self.calls = fail, []

    def daily_bars(self, provider_symbol, symbol, years=2):
        self.calls.append(provider_symbol)
        if self.fail:
            raise providers.ProviderError("Yahoo Finance answered HTTP 503")
        return [{**b, "c": b["c"] + 1} for b in sample_bars(symbol)[-300:]]


def test_live_mode_falls_back_to_sample_and_says_why():
    live = Person("live@example.com", data_mode="live")
    providers.use_provider(FakeYahoo(fail=True))
    res = live.run(lambda ctx: M.refresh(ctx, ["TCS"]))
    assert res[0]["ok"] is False and "503" in res[0]["message"]
    s = live.run(lambda ctx: M.meta_of(M.series(ctx, "TCS")))
    assert s["sample"] and "SAMPLE" in s["label"] and "503" in s["note"]


def test_live_prices_are_cached_labelled_and_kept_when_a_refresh_fails():
    live = Person("live2@example.com", data_mode="live")
    fake = FakeYahoo()
    providers.use_provider(fake)
    live.run(lambda ctx: M.refresh(ctx, ["TCS", "NIFTY50"]))
    assert fake.calls == ["TCS.NS", "^NSEI"]
    s = live.run(lambda ctx: M.series(ctx, "TCS"))
    assert s["source"] == "yahoo" and s["bars"][-1]["c"] == pytest.approx(sample_bars("TCS")[-1]["c"] + 1)
    assert "Yahoo Finance (unofficial" in M.label_of(s) and "fetched" in M.label_of(s)
    live.run(lambda ctx: M.refresh(ctx, ["TCS"]))  # within the cache window: no second call
    assert fake.calls == ["TCS.NS", "^NSEI"]
    providers.use_provider(FakeYahoo(fail=True))
    live.run(lambda ctx: M.refresh(ctx, ["TCS"], force=True))
    s = live.run(lambda ctx: M.meta_of(M.series(ctx, "TCS")))
    assert s["source"] == "yahoo" and "Last refresh failed" in s["note"]


def test_live_portfolio_never_mixes_real_and_sample_prices():
    live = Person("live-mix@example.com", data_mode="live")
    providers.use_provider(FakeYahoo())
    live.run(lambda ctx: M.refresh(ctx, ["TITAN"], force=True))
    d = sample_bars("TITAN")[-30]["d"]
    live.run(lambda ctx: PF.add_txn(ctx, d, "TITAN", "buy", 2, 3000, 0))
    live.run(lambda ctx: PF.add_txn(ctx, d, "HINDUNILVR", "buy", 3, 2500, 0))  # never fetched: would fall back to SAMPLE
    s = live.run(lambda ctx: PF.summary(ctx))
    assert s["partial"] is True and s["excluded_symbols"] == ["HINDUNILVR"]
    assert s["total"] == pytest.approx(2 * (sample_bars("TITAN")[-1]["c"] + 1))  # the real price only
    assert s["warnings"][0]["code"] == "PARTIAL_TOTAL" and "HINDUNILVR" in s["warnings"][0]["text"]
    assert not any(w["code"] == "NO_PRICE" for w in s["warnings"])


def test_refresh_runs_as_a_background_job():
    c = client_for("jobs@example.com")
    c.put("/api/settings", json={"data_mode": "live"})
    providers.use_provider(FakeYahoo())
    j = c.post("/api/data/refresh", json={"symbols": ["INFY"]}).json()
    assert c.get(f"/api/jobs/{j['job_id']}").json()["status"] == "queued"
    assert worker.drain() == 1
    done = c.get(f"/api/jobs/{j['job_id']}").json()
    assert done["status"] == "done" and done["result"]["results"][0]["status"] == "fetched"
    assert c.get("/api/research/INFY").json()["data"]["source"] == "yahoo"


# ---------- paper trading ----------

def _order(c, cid, symbol="TCS", side="buy", qty=5, **kw):
    return c.post("/api/paper/orders", json={"client_order_id": cid, "symbol": symbol, "side": side, "qty": qty, **kw})


def test_same_client_order_id_never_fills_twice(api):
    r1, r2 = _order(api, "abc-1").json(), _order(api, "abc-1").json()
    assert r1["order"]["status"] == "filled" and not r1["duplicate"] and r2["duplicate"] and r2["order"]["id"] == r1["order"]["id"]
    p = api.get("/api/paper").json()
    assert len(p["fills"]) == 1 and p["positions"][0]["qty"] == 5 and "SIMULATED" in p["simulated"]
    r3 = _order(api, "abc-1", qty=6)
    assert r3.status_code == 409 and r3.json()["error"]["code"] == "ORDER_ID_REUSED"


def test_kill_switch_blocks_new_orders(api):
    assert api.post("/api/paper/kill-switch", json={"on": True}).status_code == 422  # a reason is required
    api.post("/api/paper/kill-switch", json={"on": True, "reason": "three losses in a row"})
    r = _order(api, "k-1").json()
    assert r["order"]["status"] == "rejected" and "Kill switch is ON (three losses in a row)" in r["order"]["reason"]
    assert api.get("/api/paper").json()["fills"] == []
    api.post("/api/paper/kill-switch", json={"on": False})
    assert _order(api, "k-2").json()["order"]["status"] == "filled"


def test_risk_limits_reject_with_reasons(api):
    r = _order(api, "big-1", symbol="MARUTI", qty=500).json()  # far over cash and the 20% position cap
    reasons = r["order"]["reason"]
    assert r["order"]["status"] == "rejected" and "Enough cash" in reasons and "Position cap" in reasons
    s = _order(api, "s-1", side="sell", qty=1).json()
    assert s["order"]["status"] == "rejected" and "Have the shares" in s["order"]["reason"]


def test_limit_order_waits_then_fills_and_can_be_cancelled(api):
    last = sample_bars("ITC")[-1]["c"]
    r = _order(api, "lim-1", symbol="ITC", qty=10, order_type="limit", limit_price=round(last * 0.9, 2)).json()
    assert r["order"]["status"] == "open"
    assert api.post("/api/paper/process").json()["fills"] == []
    oid = r["order"]["id"]
    assert api.post(f"/api/paper/orders/{oid}/cancel").json()["status"] == "cancelled"
    r2 = _order(api, "lim-2", symbol="ITC", qty=10, order_type="limit", limit_price=round(last * 1.1, 2)).json()
    assert r2["order"]["status"] == "filled"


def test_paper_fills_and_audit_log_are_append_only(alice):
    alice.run(lambda ctx: P.place(ctx, "ap-1", "TCS", "buy", 1))
    db = new_session()
    try:
        bind_user(db, alice.id)
        for sql in ("update paper_fills set qty = 2", "delete from audit_log"):
            with pytest.raises(DBAPIError):
                db.execute(text(sql))
            db.rollback()
            bind_user(db, alice.id)
    finally:
        db.close()


def test_live_broker_is_not_available(api):
    b = api.get("/api/broker").json()
    assert b["available"] is False and len(b["reasons"]) >= 3


# ---------- strategies ----------

def test_strategy_lifecycle_versions_and_gates(api):
    st = api.post("/api/strategies", json={"name": "Cross", "symbol": "INFY", "template": "ma_cross", "params": {"fast": 20, "slow": 50}}).json()
    sid = st["id"]
    assert st["status"] == "Draft" and "sma(20) crosses above sma(50)" in st["plain"]
    assert api.post(f"/api/strategies/{sid}/move", json={"to": "Paper"}).json()["error"]["code"] == "BAD_MOVE"
    assert api.post(f"/api/strategies/{sid}/move", json={"to": "Tested"}).json()["error"]["code"] == "NEEDS_BACKTEST"
    r = api.post(f"/api/strategies/{sid}/backtest", json={"capital": 100000}).json()
    res = r["results"]
    assert res["metrics"]["costs_paid"] > 0 and res["split"]["out_of_sample"] and res["sensitivity"]["total"] > 0
    assert res["data"]["sample"] is True and "next day's open" in res["timing"]
    assert api.post(f"/api/strategies/{sid}/move", json={"to": "Tested"}).json()["status"] == "Tested"
    assert api.post(f"/api/strategies/{sid}/move", json={"to": "Paper"}).json()["status"] == "Paper"
    v2 = api.post(f"/api/strategies/{sid}/versions", json={"entry": ["close > sma(30)"], "exit": ["close < sma(30)"]}).json()
    assert v2["version"] == 2 and v2["status"] == "Draft" and v2["has_results"] is False
    assert [v["version"] for v in v2["versions"]] == [2, 1] and v2["versions"][1]["headline"] is not None
    bad = api.post(f"/api/strategies/{sid}/versions", json={"entry": ["import os"], "exit": []})
    assert bad.status_code == 422


def test_strategy_versions_cannot_be_rewritten_in_the_database(alice):
    st = alice.run(lambda ctx: ST.create(ctx, "x", "TCS", template="breakout"))
    db = new_session()
    try:
        bind_user(db, alice.id)
        with pytest.raises(DBAPIError, match="add a new version"):
            db.execute(text("update strategy_versions set rules = '{}' where strategy_id = :s"), {"s": st.id})
    finally:
        db.rollback()
        db.close()


def test_strategy_paper_check_is_idempotent(alice, monkeypatch):
    st = alice.run(lambda ctx: ST.create(ctx, "always", "TCS", rules={"entry": ["close > 1"], "exit": ["close < 1"]}))
    alice.run(lambda ctx: ST.run(ctx, st.id))
    alice.run(lambda ctx: ST.move(ctx, st.id, "Tested"))
    alice.run(lambda ctx: ST.move(ctx, st.id, "Paper"))
    r1 = alice.run(lambda ctx: ST.paper_check(ctx, st.id))
    assert r1["action"] == "buy" and r1["order"]["status"] == "filled" and r1["order"]["source"] == "strategy"
    r2 = alice.run(lambda ctx: ST.paper_check(ctx, st.id))
    assert r2["action"] == "none"  # already holding: entry is not repeated
    assert len(alice.run(lambda ctx: P.overview(ctx))["fills"]) == 1


# ---------- research, today, ask ----------

def test_today_briefing_has_labels_and_needs(api):
    api.post("/api/watchlist", json={"symbol": "TCS"})
    api.post("/api/alerts", json={"symbol": "TCS", "kind": "above", "value": 1})
    t = api.get("/api/today").json()
    assert t["index"]["symbol"] == "NIFTY50" and t["index"]["data"]["sample"]
    assert any(n["kind"] == "alert" for n in t["needs"]) and "SAMPLE" in t["events"][0]["what"]
    t2 = api.get("/api/today").json()
    assert not any(n["kind"] == "alert" for n in t2["needs"])  # fires once per bar


def test_research_thesis_and_screener(api):
    r = api.get("/api/research/HDFCBANK").json()
    assert r["fundamentals"]["source"] == "SAMPLE" and r["facts"]["period"].startswith("Q") and len(r["chart"]) == 260
    t = api.post("/api/theses", json={"symbol": "HDFCBANK", "title": "Compounder", "review_date": "2020-01-01",
                                      "assumptions": [{"text": "ROE high", "metric": "roe_pct", "op": ">=", "value": 99}]}).json()
    assert t["check"]["status"] == "Challenged by new data"
    t = api.post(f"/api/theses/{t['id']}/evidence", json={"text": "Results beat", "stance": "supports"}).json()
    assert t["evidence"][0]["stance"] == "supports"
    s = api.post("/api/screener", json={"filters": [{"field": "rsi14", "op": "<", "value": 101}]}).json()
    assert s["passed"] == 15 and s["rows"][0]["checks"][0]["text"].startswith("RSI (14)")
    assert api.get("/api/research/NOPE").status_code == 404


def test_plan_sizing(api):
    r = api.post("/api/plans/size", json={"symbol": "TCS", "entry": 100, "stop": 95, "target": 120, "capital": 100000, "risk_pct": 1}).json()
    assert r["qty"] == 200 and r["reward_to_risk"] == 4
    assert api.post("/api/plans/size", json={"symbol": "TCS", "entry": 100, "stop": 105}).status_code == 422


class FakeAnalyst:
    name = "fake"

    def __init__(self, refuse=False):
        self.refuse, self.prompts = refuse, []

    def answer(self, system, prompt):
        self.prompts.append(prompt)
        if self.refuse:
            raise ask.AIUnavailable("The model declined to answer this question")
        return "From your data: two holdings."


def test_ask_answers_from_rules_and_optional_ai(api):
    assert "does not tell you to buy or sell" in api.post("/api/ask", json={"question": "Should I buy TCS?"}).json()["answer"]
    assert "RSI" in api.post("/api/ask", json={"question": "what is rsi"}).json()["answer"]
    assert "cannot tell you the reason" in api.post("/api/ask", json={"question": "why did TCS fall"}).json()["answer"]
    assert "switched off" in api.post("/api/ask", json={"question": "tell me a story about my money"}).json()["answer"]
    fake = FakeAnalyst()
    ask.use_analyst(fake)
    r = api.post("/api/ask", json={"question": "tell me a story about my money"}).json()
    assert r["source"] == "fake" and "portfolio" in fake.prompts[0]
    ask.use_analyst(FakeAnalyst(refuse=True))
    r = api.post("/api/ask", json={"question": "tell me a story about my money"}).json()
    assert r["source"] == "rules" and "declined" in r["answer"]


def test_demo_sample_account_loads():
    from marketlens import sample

    anon = client_for("nobody-yet@example.com")
    anon.cookies.clear()
    before = anon.get("/api/auth/demo").json()
    uid = sample.create_demo()
    after = anon.get("/api/auth/demo").json()
    assert after == {"available": True, "email": sample.DEMO_EMAIL, "password": sample.DEMO_PASSWORD} and before == {"available": False}
    c = client_for(sample.DEMO_EMAIL, sample.DEMO_PASSWORD, signup=False)
    t = c.get("/api/today").json()
    assert t["portfolio"]["holdings"] == 8 and len(t["watchlist"]) == 9 and uid
    assert any(s["status"] == "Paper" for s in c.get("/api/strategies").json())
    assert c.get("/api/paper").json()["positions"][0]["symbol"] == "LT"


def test_research_snapshot_peers_and_checklist(api):
    api.post("/api/watchlist", json={"symbol": "INFY"})
    r = api.get("/api/research/TCS").json()
    assert [x["key"] for x in r["perf"]["rows"]] == ["1M", "3M", "1Y"] and "Nifty 50" in r["perf"]["text"]
    assert 0 <= r["range"]["pos"] <= 1 and r["range"]["high"] == r["high_52w"] and r["range"]["low"] == r["low_52w"]
    assert r["peers"]["group"] == "sector" and [p["symbol"] for p in r["peers"]["peers"]] == ["TCS", "INFY"]
    assert r["checklist"]["text"].endswith("to check.") and "INFY" in r["watchlist"]
    lone = api.get("/api/research/RELIANCE").json()["peers"]
    assert lone["group"] == "all" and len(lone["others"]) == 14
    idx = api.get("/api/research/NIFTY50").json()
    assert idx["perf"] is None and idx["peers"] is None and idx["checklist"] is None
    assert r["kind"] == "stock" and idx["kind"] == "index"
    assert not any("₹" in ln["text"] for ln in idx["read"]) and next(ln for ln in idx["read"] if ln["key"] == "valuation")["headline"] == "Not shown for an index"


def test_research_risk_and_list(api):
    r = api.get("/api/research/TCS").json()["risk"]
    assert r["data"]["sample"] and r["index_data"]["sample"] and r["beta"] is not None and r["days"] == 253
    assert "Nifty 50 (SAMPLE)" in r["text"] and r["level"] in ("low", "medium", "high") and r["max_drawdown"] <= 0
    ix = api.get("/api/research/NIFTY50").json()["risk"]
    assert ix["beta"] is None and ix["index_data"] is None and ix["weekly"] > 0
    api.post("/api/watchlist", json={"symbol": "SBIN"})
    lst = api.get("/api/research").json()
    assert len(lst["rows"]) == 16 and "of 15 stocks up" in lst["summary"]
    sb = next(x for x in lst["rows"] if x["symbol"] == "SBIN")
    assert sb["watching"] and sb["data"]["sample"] and len(sb["spark"]) == 22 and sb["trend"]["word"]
    assert next(x for x in lst["rows"] if x["symbol"] == "NIFTY50")["kind"] == "index"


def test_duplicate_alerts_are_refused_and_text_reads_well(api):
    ok = api.post("/api/alerts", json={"symbol": "TCS", "kind": "below", "value": 3500})
    assert ok.status_code == 200 and ok.json()["alerts"][-1]["text"] == "Price closes below ₹3,500"
    dup = api.post("/api/alerts", json={"symbol": "tcs", "kind": "below", "value": 3500})
    assert dup.status_code == 409 and dup.json()["error"]["code"] == "DUPLICATE_ALERT" and "already have" in dup.json()["error"]["message"]
    assert api.post("/api/alerts", json={"symbol": "TCS", "kind": "below", "value": 3400}).status_code == 200
    assert api.post("/api/alerts", json={"symbol": "TCS", "kind": "move", "value": 2.5}).json()["alerts"][-1]["text"].endswith("2.5%")
