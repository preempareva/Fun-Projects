"""Data isolation between companies, append-only ledgers and the last unit of stock under concurrency."""
import threading
from decimal import Decimal

import pytest
from sqlalchemy import select, text
from sqlalchemy.exc import DBAPIError, ProgrammingError

from opspilot.db import new_session
from opspilot.errors import AppError
from opspilot.models import AuditEntry, Customer, Product, StockMovement
from opspilot.modules import inventory as INV
from opspilot.modules import masters as MS
from opspilot.modules import orders as O

from conftest import Company


def test_unfiltered_query_sees_only_own_company(sample):
    other = Company("Other", "b@other.example")
    other.run(lambda c: MS.add_product(c, "X-1", "Other thing", price="5"))
    mine = sample.run(lambda c: [p.code for p in c.db.scalars(select(Product)).all()])
    theirs = other.run(lambda c: [p.code for p in c.db.scalars(select(Product)).all()])
    assert "X-1" not in mine and len(mine) == 11
    assert theirs == ["X-1"]
    # a direct lookup by id of another company's row finds nothing
    pid = other.run(lambda c: c.db.scalars(select(Product)).first().id)
    assert sample.run(lambda c: c.db.get(Product, pid)) is None


def test_no_tenant_bound_sees_nothing(sample):
    db = new_session()
    try:
        assert db.scalars(select(Customer)).all() == []
        assert db.execute(text("select count(*) from audit_log")).scalar() == 0
    finally:
        db.close()


def test_cannot_write_into_another_company(sample):
    other = Company("Other", "b@other.example")

    def sneak(c):
        c.db.add(Customer(company_id=other.id, name="Planted", aliases=[]))
        c.db.flush()

    with pytest.raises(ProgrammingError, match="row-level security"):
        sample.run(sneak)


def test_ledger_and_audit_are_append_only(sample):
    def edit(c):
        c.db.execute(text("update stock_movements set qty = 1"))

    with pytest.raises(DBAPIError):
        sample.run(edit)

    def delete(c):
        c.db.execute(text("delete from audit_log"))

    with pytest.raises(DBAPIError):
        sample.run(delete)
    assert sample.run(lambda c: c.db.scalar(text("select count(*) from stock_movements"))) == 11


def test_on_hand_never_below_zero(sample):
    pid = sample.run(lambda c: c.db.scalars(select(Product).where(Product.code == "TR-M10-1M")).one().id)
    with pytest.raises(AppError) as e:
        sample.run(lambda c: INV.move(c, pid, "-141", "adjustment", note="count"))
    assert e.value.code == "NEGATIVE_STOCK"

    # bypass the application check: the database trigger still refuses
    def raw(c):
        c.db.add(StockMovement(company_id=c.company_id, product_id=pid, qty=Decimal("-500"), type="adjustment", note="raw"))
        c.db.flush()

    with pytest.raises(DBAPIError, match="below zero"):
        sample.run(raw)


def test_adjustment_needs_reason_and_rights(sample):
    pid = sample.run(lambda c: c.db.scalars(select(Product).where(Product.code == "UB-M10")).one().id)
    with pytest.raises(AppError, match="reason"):
        sample.run(lambda c: INV.move(c, pid, "-5", "adjustment"))
    with pytest.raises(AppError) as e:
        sample.run(lambda c: INV.move(c, pid, "-5", "adjustment", note="damaged"), role="operator")
    assert e.value.code == "FORBIDDEN"


def test_two_orders_race_for_the_last_stock(sample):
    """TR-M10-1M has 140 on hand. Two orders of 100 allocate at the same moment: exactly one wins."""
    pid = sample.run(lambda c: c.db.scalars(select(Product).where(Product.code == "TR-M10-1M")).one().id)
    # two different customers, so duplicate detection does not hold the second order
    cids = sample.run(lambda c: [x.id for x in c.db.scalars(select(Customer).order_by(Customer.id)).all()][:2])
    ids = []
    for cid in cids:
        o, _w = sample.run(lambda c: O.create(c, cid, [{"product_id": pid, "qty": "100"}], channel="phone"))
        sample.run(lambda c, oid=o.id: O.transition(c, oid, "Confirmed"))
        ids.append(o.id)

    results, barrier = {}, threading.Barrier(2)

    def allocate(oid):
        barrier.wait()
        results[oid] = sample.run(lambda c: O.transition(c, oid, "Allocated")["result"], role="manager")

    threads = [threading.Thread(target=allocate, args=(i,)) for i in ids]
    for t in threads:
        t.start()
    for t in threads:
        t.join()
    assert sorted(results.values()) == ["allocated", "backordered"]
    lv = sample.run(lambda c: next(r for r in INV.levels(c) if r["product"].id == pid))
    assert lv["reserved"] == 100 and lv["available"] == 40


def test_import_count_never_overwrites_ledger(sample):
    res = sample.run(lambda c: INV.import_count(c, MS.parse_csv("code,qty\nUB-M10,500\nHN-M10,9000\nZZ-9,4")))
    assert res == {"opening": 0, "same": 1, "conflicts": 1, "unknown": ["ZZ-9"]}
    exc = sample.run(lambda c: [e for e in O.X.list_open(c) if e.code == "IMPORT_CONFLICT"])
    assert len(exc) == 1
    # an operator can neither take the count nor wave it away: both settle what the stock is
    for accept in (True, False):
        with pytest.raises(AppError):
            sample.run(lambda c: INV.resolve_import_conflict(c, exc[0].id, accept), role="operator")
    sample.run(lambda c: INV.resolve_import_conflict(c, exc[0].id, True))
    pid = exc[0].ref_id
    assert sample.run(lambda c: INV.on_hand(c, pid)) == 500
    assert sample.run(lambda c: c.db.scalar(select(StockMovement.note).where(StockMovement.product_id == pid).order_by(StockMovement.id.desc()).limit(1))) == "Stock count from import"


def test_every_change_is_audited(sample):
    actions = sample.run(lambda c: [a.action for a in c.db.scalars(select(AuditEntry)).all()])
    assert actions.count("product.create") == 11 and "stock.opening" in actions and "company.create" in actions
