"""Read-only insight: the buy list, late and due-soon orders, the plain-words brief, the setup checklist and quick find."""
from datetime import date, timedelta

from fastapi.testclient import TestClient
from sqlalchemy import select

from opspilot.main import _attempts, app
from opspilot.models import Customer, Product
from opspilot.modules import insights as IN
from opspilot.modules import orders as O

H = {"X-OpsPilot": "1"}


def ids(co):
    def f(c):
        return ({p.code: p.id for p in c.db.scalars(select(Product)).all()},
                {cu.name.split()[0]: cu.id for cu in c.db.scalars(select(Customer)).all()})
    return co.run(f)


def row(plan, code):
    return next(r for r in plan if r["code"] == code)


def test_buy_list_counts_backorders_and_suggests_twice_the_reorder_level(sample):
    P, C = ids(sample)
    plan = sample.run(IN.reorder_plan)
    tr = row(plan, "TR-M10-1M")  # 140 on hand, reorder at 200
    assert (tr["status"], tr["available"], tr["suggest"]) == ("buy", "140", "260")
    assert all(r["code"] == "TR-M10-1M" for r in plan)  # everything else is above its level
    o, _ = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["TR-M10-1M"], "qty": "300"}]))
    sample.run(lambda c: O.transition(c, o.id, "Confirmed"))
    assert sample.run(lambda c: O.transition(c, o.id, "Allocated"))["result"] == "backordered"
    tr = row(sample.run(IN.reorder_plan), "TR-M10-1M")
    assert (tr["waiting"], tr["projected"], tr["suggest"], tr["orders"]) == ("300", "-160", "560", [o.number])
    line = next(b for b in sample.run(lambda c: IN.brief(c, date.today())) if o.number in b["text"])
    assert line["sev"] == "high" and "160 pcs TR-M10-1M" in line["text"] and line["href"] == "/stock?buy=1"


def test_backordered_order_with_stock_free_again_is_called_out(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["TR-M10-1M"], "qty": "150"}]))
    sample.run(lambda c: O.transition(c, o.id, "Confirmed"))
    sample.run(lambda c: O.transition(c, o.id, "Allocated"))
    from opspilot.modules import inventory as INV
    sample.run(lambda c: INV.move(c, P["TR-M10-1M"], 400, "receipt", "GRN-1"))
    tr = row(sample.run(IN.reorder_plan), "TR-M10-1M")
    assert tr["status"] == "covered" and tr["suggest"] == "0"
    line = next(b for b in sample.run(lambda c: IN.brief(c, date.today())) if o.number in b["text"])
    assert line["sev"] == "medium" and "reserve again" in line["text"] and line["href"] == f"/orders/{o.id}"


def test_order_flags():
    t = date(2027, 1, 11)
    mk = lambda status, due: O.Order(status=status, due_date=due)
    assert IN.order_flags(mk("Confirmed", t - timedelta(days=1)), t) == {"late": True, "due_soon": False}
    assert IN.order_flags(mk("Packed", t + timedelta(days=2)), t) == {"late": False, "due_soon": True}
    assert IN.order_flags(mk("Draft", t + timedelta(days=3)), t) == {"late": False, "due_soon": False}
    assert IN.order_flags(mk("Dispatched", t - timedelta(days=5)), t) == {"late": False, "due_soon": False}
    assert IN.order_flags(mk("Confirmed", None), t) == {"late": False, "due_soon": False}


def test_brief_says_nothing_needs_you_when_calm(company):
    b = company.run(lambda c: IN.brief(c, date.today()))
    assert b == [{"sev": "ok", "text": "Nothing needs you right now.", "href": "/orders"}]


def test_today_search_and_filters_over_http(monkeypatch):
    import opspilot.main as M
    _attempts.clear()
    with TestClient(app) as c:
        c.post("/api/auth/signup", json={"company": "Neel Tools", "name": "Asha", "email": "asha@neel.example", "password": "long-enough-pw"}, headers=H)
        t = c.get("/api/today").json()
        assert [s["done"] for s in t["setup"]] == [False, False, False, False]
        assert t["brief"][0]["text"] == "Nothing needs you right now."
        c.post("/api/import/products", json={"csv": "code,name,price,reorder\nGR-10,Grinder Disc 4in,40,50"}, headers=H)
        c.post("/api/import/stock", json={"csv": "code,qty\nGR-10,500"}, headers=H)
        cust = c.post("/api/customers", json={"name": "Bharat Engineering Works", "city": "Rajkot"}, headers=H).json()
        pid = c.get("/api/products").json()[0]["id"]
        # a due date in the past is refused when the order is entered
        r = c.post("/api/orders", json={"customer_id": cust["id"], "due_date": str(date.today() - timedelta(days=1)),
                                        "lines": [{"product_id": pid, "qty": "1"}]}, headers=H)
        assert r.status_code == 422 and "in the past" in r.json()["error"]["message"]
        late = c.post("/api/orders", json={"customer_id": cust["id"], "po_number": "BEW-9", "due_date": str(date.today() + timedelta(days=1)),
                                           "lines": [{"product_id": pid, "qty": "10"}]}, headers=H).json()["order"]
        soon = c.post("/api/orders", json={"customer_id": cust["id"], "po_number": "BEW-10", "due_date": str(date.today() + timedelta(days=3)),
                                           "lines": [{"product_id": pid, "qty": "5"}]}, headers=H).json()["order"]
        assert c.post(f"/api/orders/{late['id']}/move", json={"to": "Confirmed"}, headers=H).status_code == 200
        # two days later: BEW-9 is late and BEW-10 is due soon
        real = date.today()
        later = type("Later", (date,), {"today": classmethod(lambda cls: real + timedelta(days=2))})
        import opspilot.views as V
        monkeypatch.setattr(M, "date", later)
        monkeypatch.setattr(V, "date", later)
        t = c.get("/api/today").json()
        assert t["setup"] == []
        assert (t["kpis"]["late"], t["kpis"]["due_soon"], t["kpis"]["to_buy"]) == (1, 1, 0)
        assert t["brief"][0]["sev"] == "high" and late["number"] in t["brief"][0]["text"] and t["brief"][0]["href"] == "/orders?due=late"
        assert t["orders"][0]["number"] == late["number"] and t["orders"][0]["late"] is True
        assert [o["number"] for o in c.get("/api/orders?due=late").json()] == [late["number"]]
        assert [o["number"] for o in c.get("/api/orders?due=soon").json()] == [soon["number"]]
        assert len(c.get("/api/orders?q=bharat").json()) == 2  # customer name, not only order or PO number
        found = c.get("/api/search?q=bew-9").json()
        assert found[0]["type"] == "order" and found[0]["href"] == f"/orders/{late['id']}"
        assert {r["type"] for r in c.get("/api/search?q=bharat").json()} == {"order", "customer"}
        assert c.get("/api/search?q=grinder disc").json()[0]["label"] == "GR-10 · Grinder Disc 4in"
        assert c.get("/api/search?q=").json() == []
        assert c.get("/api/stock/reorder").json() == []
