"""Order rules: states, approvals, roles, duplicates, prices and reservations."""
from datetime import date, timedelta

import pytest
from sqlalchemy import select

from opspilot.errors import AppError
from opspilot.models import Customer, Product, Reservation
from opspilot.modules import exceptions as X
from opspilot.modules import inventory as INV
from opspilot.modules import orders as O


def ids(co):
    def f(c):
        return ({p.code: p.id for p in c.db.scalars(select(Product)).all()},
                {cu.name.split()[0]: cu.id for cu in c.db.scalars(select(Customer)).all()})
    return co.run(f)


def test_full_happy_path_moves_stock(sample):
    P, C = ids(sample)
    o, warnings = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HB-M10-50"], "qty": "1500"}], po_number="DPW/1"), role="operator")
    assert warnings == [] and o.status == "Draft" and o.number == "SO-0001"
    for step in ["Confirmed", "Allocated", "Picking", "Packed", "Dispatched", "Delivered", "Closed"]:
        r = sample.run(lambda c: O.transition(c, o.id, step), role="operator")
        assert r["order"].status == step
    assert sample.run(lambda c: INV.on_hand(c, P["HB-M10-50"])) == 6200 - 1500
    res = sample.run(lambda c: c.db.scalars(select(Reservation).where(Reservation.order_id == o.id)).all())
    assert [r.status for r in res] == ["consumed"]


def test_bad_move_and_stale_version(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M10"], "qty": "10"}]))
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.transition(c, o.id, "Dispatched"))
    assert e.value.code == "BAD_MOVE"
    sample.run(lambda c: O.transition(c, o.id, "Confirmed", expected_version=o.version))
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.transition(c, o.id, "Allocated", expected_version=o.version))
    assert e.value.code == "STALE"


def test_large_order_needs_manager(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Konkan"], [{"product_id": P["AB-M16-200"], "qty": "4000"}, {"product_id": P["TR-M10-1M"], "qty": "100"}]),
                      role="operator")
    assert O.total(o) > 200000
    r = sample.run(lambda c: O.transition(c, o.id, "Confirmed"), role="operator")
    assert r["result"] == "needs_approval" and r["order"].status == "Draft"
    # the request was saved, so managers see it in the queue
    assert sample.run(lambda c: [e.code for e in X.open_for(c, "order", o.id)]) == ["APPROVAL_NEEDED"]
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.approve(c, o.id), role="operator")
    assert e.value.code == "FORBIDDEN"
    r = sample.run(lambda c: O.approve(c, o.id), role="manager")
    assert r["order"].status == "Confirmed" and r["order"].certainty == O.CERTAINTY["manager"]


def test_operator_cannot_cancel(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M10"], "qty": "10"}]))
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.transition(c, o.id, "Cancelled"), role="operator")
    assert e.value.code == "FORBIDDEN"


def test_duplicate_po_blocks_confirm_until_resolved(sample):
    P, C = ids(sample)
    lines = [{"product_id": P["HB-M12-60"], "qty": "800"}]
    a, _ = sample.run(lambda c: O.create(c, C["Sahyadri"], lines, po_number="SAC-7781"))
    b, w = sample.run(lambda c: O.create(c, C["Sahyadri"], lines, po_number="sac 7781"))
    assert b.status == "Needs Review" and "Same PO number" in w[0]
    with pytest.raises(AppError, match="duplicate"):
        sample.run(lambda c: O.transition(c, b.id, "Confirmed"))
    exc = sample.run(lambda c: X.open_for(c, "order", b.id))
    assert [e.code for e in exc] == ["DUPLICATE_PO"] and exc[0].data["other"] == a.number
    with pytest.raises(AppError) as err:
        sample.run(lambda c: X.resolve(c, exc[0].id, "Looks fine to me"), role="operator")
    assert err.value.code == "FORBIDDEN"
    sample.run(lambda c: X.resolve(c, exc[0].id, "Customer confirmed it is a second order"), role="manager")
    assert sample.run(lambda c: O.transition(c, b.id, "Confirmed"))["result"] == "confirmed"


def test_editing_lines_rechecks_duplicates(sample):
    P, C = ids(sample)
    sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M10"], "qty": "500"}]))
    b, w = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M10"], "qty": "400"}]))
    assert w == []
    sample.run(lambda c: O.update_lines(c, b.id, [{"product_id": P["HN-M10"], "qty": "500"}]))
    assert [e.code for e in sample.run(lambda c: X.open_for(c, "order", b.id))] == ["DUPLICATE_PO"]
    sample.run(lambda c: O.update_lines(c, b.id, [{"product_id": P["HN-M10"], "qty": "450"}]))
    assert sample.run(lambda c: X.open_for(c, "order", b.id)) == []


def test_price_mismatch_and_unknown_line(sample):
    P, C = ids(sample)
    o, w = sample.run(lambda c: O.create(c, C["Narmada"], [{"product_id": P["SS-M6-20"], "qty": "1000", "price": "3.50"},
                                                          {"text": "brass cable gland 20mm", "qty": "150", "price": "0"}]))
    assert o.status == "Needs Review"
    codes = sorted(e.code for e in sample.run(lambda c: X.open_for(c, "order", o.id)))
    assert codes == ["PRICE_MISMATCH", "UNKNOWN_SKU"]
    # fixing the lines clears both by themselves
    sample.run(lambda c: O.update_lines(c, o.id, [{"product_id": P["SS-M6-20"], "qty": "1000", "price": "3.2"}], o.version))
    assert sample.run(lambda c: X.open_for(c, "order", o.id)) == []


def test_short_stock_backorders_then_allocates_after_receipt(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Vidarbha"], [{"product_id": P["TR-M10-1M"], "qty": "200"}]))
    sample.run(lambda c: O.transition(c, o.id, "Confirmed"))
    r = sample.run(lambda c: O.transition(c, o.id, "Allocated"))
    assert r["result"] == "backordered" and r["short"][0]["available"] == "140"
    assert sample.run(lambda c: [e.code for e in X.open_for(c, "order", o.id)]) == ["STOCK_SHORT"]
    sample.run(lambda c: INV.move(c, P["TR-M10-1M"], "100", "receipt", "GRN-1"))
    assert sample.run(lambda c: O.transition(c, o.id, "Allocated"))["result"] == "allocated"
    assert sample.run(lambda c: X.open_for(c, "order", o.id)) == []


def test_cancel_releases_reservation_and_hold_resumes(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["UB-M10"], "qty": "100"}]))
    sample.run(lambda c: O.transition(c, o.id, "Confirmed"))
    sample.run(lambda c: O.transition(c, o.id, "Allocated"))
    sample.run(lambda c: O.transition(c, o.id, "On Hold", "customer asked"))
    assert sample.run(lambda c: O.transition(c, o.id, "Resume"))["order"].status == "Allocated"
    assert sample.run(lambda c: INV.reserved(c, P["UB-M10"])) == 100
    sample.run(lambda c: O.transition(c, o.id, "Cancelled", "customer cancelled"), role="manager")
    assert sample.run(lambda c: INV.reserved(c, P["UB-M10"])) == 0


def test_late_scan_raises_and_clears(sample):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M12"], "qty": "10"}], due_date=date.today() - timedelta(days=1)))
    sample.run(lambda c: O.transition(c, o.id, "Confirmed"))
    sample.run(lambda c: O.scan_late(c, date.today()))
    sample.run(lambda c: O.scan_late(c, date.today()))  # idempotent
    assert sample.run(lambda c: [e.code for e in X.open_for(c, "order", o.id)]) == ["DISPATCH_LATE"]
    for s in ["Allocated", "Picking", "Packed", "Dispatched"]:
        sample.run(lambda c: O.transition(c, o.id, s))
    assert sample.run(lambda c: X.open_for(c, "order", o.id)) == []


def test_resolved_exception_not_raised_again_until_cleared(sample):
    P, C = ids(sample)
    pid = P["TR-M10-1M"]  # reorder 200, on hand 140: low
    sample.run(lambda c: INV.check_low(c, c.db.get(Product, pid)))
    e = sample.run(lambda c: [x for x in X.list_open(c) if x.code == "LOW_STOCK" and x.ref_id == pid])[0]
    sample.run(lambda c: X.resolve(c, e.id, "PO raised with supplier"))
    sample.run(lambda c: INV.check_low(c, c.db.get(Product, pid)))
    assert sample.run(lambda c: [x for x in X.list_open(c) if x.code == "LOW_STOCK" and x.ref_id == pid]) == []


def test_numbers_are_per_company(sample):
    from conftest import Company
    from opspilot.modules import masters as MS

    P, C = ids(sample)
    sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M10"], "qty": "1"}]))
    other = Company("Other", "b@other.example")
    cu = other.run(lambda c: MS.add_customer(c, "Someone"))
    pr = other.run(lambda c: MS.add_product(c, "A-1", "Thing", price="1"))
    o, _ = other.run(lambda c: O.create(c, cu.id, [{"product_id": pr.id, "qty": "1"}]))
    assert o.number == "SO-0001"


def test_cleared_price_does_not_cover_a_later_price_edit(sample):
    P, C = ids(sample)
    o, w = sample.run(lambda c: O.create(c, C["Deccan"], [{"product_id": P["HN-M10"], "qty": "10", "price": "3.00"}]), role="operator")
    exc = sample.run(lambda c: [e for e in X.open_for(c, "order", o.id) if e.code == "PRICE_MISMATCH"])
    assert len(exc) == 1
    sample.run(lambda c: X.resolve(c, exc[0].id, "Customer agreed 3.00"), role="owner")
    # the operator now changes the agreed price to 0.01: that must be checked again, not ride on the old OK
    sample.run(lambda c: O.update_lines(c, o.id, [{"product_id": P["HN-M10"], "qty": "10", "price": "0.01"}]), role="operator")
    fresh = sample.run(lambda c: [e for e in X.open_for(c, "order", o.id) if e.code == "PRICE_MISMATCH"])
    assert len(fresh) == 1 and "0.01" in fresh[0].detail
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.transition(c, o.id, "Confirmed"), role="operator")
    assert e.value.code == "BLOCKED"
    # going back to the price the owner already accepted needs no new approval
    sample.run(lambda c: O.update_lines(c, o.id, [{"product_id": P["HN-M10"], "qty": "10", "price": "3"}]), role="operator")
    assert sample.run(lambda c: O.transition(c, o.id, "Confirmed"), role="operator")["result"] == "confirmed"


def test_receipts_and_returns_cannot_remove_stock(sample):
    P, _ = ids(sample)
    before = sample.run(lambda c: INV.on_hand(c, P["HN-M10"]))
    for t in ("receipt", "return"):
        with pytest.raises(AppError) as e:
            sample.run(lambda c: INV.move(c, P["HN-M10"], "-50", t, "GRN-1"), role="operator")
        assert e.value.code == "INVALID" and "adjustment" in e.value.message
    assert sample.run(lambda c: INV.on_hand(c, P["HN-M10"])) == before
    sample.run(lambda c: INV.move(c, P["HN-M10"], "50", "receipt", "GRN-2"), role="operator")
    assert sample.run(lambda c: INV.on_hand(c, P["HN-M10"])) == before + 50


def _big(sample, role):
    P, C = ids(sample)
    o, _ = sample.run(lambda c: O.create(c, C["Konkan"], [{"product_id": P["AB-M16-200"], "qty": "4000"}, {"product_id": P["TR-M10-1M"], "qty": "100"}]),
                      role=role)
    assert O.total(o) > 200000
    return o


def test_creator_cannot_approve_own_large_order_when_another_approver_exists(sample):
    o = _big(sample, "manager")
    r = sample.run(lambda c: O.transition(c, o.id, "Confirmed"), role="manager")
    assert r["result"] == "needs_approval" and r["order"].status == "Draft"
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.approve(c, o.id), role="manager")
    assert e.value.code == "SELF_APPROVAL"
    r = sample.run(lambda c: O.approve(c, o.id), role="owner")
    assert r["order"].status == "Confirmed" and r["order"].approved_by == sample.owner_id


def test_single_approver_may_self_approve_only_with_a_reason(sample):
    from opspilot.models import AuditEntry as AuditLog
    from opspilot.modules import auth as A

    sample.run(lambda c: A.update_user(c, sample.manager_id, active=False))
    o = _big(sample, "owner")
    with pytest.raises(AppError) as e:
        sample.run(lambda c: O.transition(c, o.id, "Confirmed"))
    assert e.value.code == "REASON_NEEDED"
    r = sample.run(lambda c: O.transition(c, o.id, "Confirmed", "Advance received, customer of 10 years"))
    assert r["result"] == "confirmed"
    logs = sample.run(lambda c: [a.detail for a in c.db.scalars(select(AuditLog).where(AuditLog.action == "order.self_approve")).all()])
    assert len(logs) == 1 and "Advance received" in logs[0]


def test_money_format():
    from decimal import Decimal

    assert O.money(Decimal("204240")) == "₹2,04,240"
    assert O.money(Decimal("999")) == "₹999"
    assert O.money(Decimal("12345678.4")) == "₹1,23,45,678"
