"""After the award: contract differences, deliveries, acceptance, change requests, invoices, payments and aging."""
from datetime import date, timedelta

import pytest
from conftest import iso
from sqlalchemy import text

from tenderbridge.errors import AppError
from tenderbridge.models import Contract
from tenderbridge.modules import contracts as K
from tenderbridge.modules.common import set_today


def contract(company, value=100000):
    return company.run(lambda c: K.create(c, "PO/2026/1 (sample)", value, title="Pumps (sample)", buyer="Sample Board").id, "operations")


def test_order_that_differs_from_the_approved_quote_needs_review(company):
    from test_workspace import bidding, finish
    from tenderbridge.modules import workspace as W
    tid, _ = bidding(company)
    with pytest.raises(AppError) as e:
        company.run(lambda c: K.create(c, "PO-X", 1000, tid), "operations")
    assert "won" in e.value.message
    finish(company, tid)
    company.run(lambda c: W.sign_off(c, tid, "I confirm the declarations are true"))
    company.run(lambda c: W.record_submission(c, tid, "success", "ACK-1"), "bid_manager")
    company.run(lambda c: W.record_outcome(c, tid, "won", "L1"), "bid_manager")
    c1 = company.run(lambda c: K.create(c, "PO-9", 500000, tid, po_qty=25), "operations")
    assert len(c1.differences) == 2 and "approved quote" in c1.differences[0] and "quantity 25" in c1.differences[1]
    with pytest.raises(AppError):
        company.run(lambda c: K.ack_differences(c, c1.id, "Agreed"), "operations")
    assert company.run(lambda c: K.ack_differences(c, c1.id, "Buyer revised quantity by letter")).diff_ack["note"]


def test_delivery_needs_transport_proof_and_verbal_acceptance_is_unverified(company):
    ct = contract(company)
    with pytest.raises(AppError):
        company.run(lambda c: K.add_delivery(c, ct, 10, iso(-5), ""), "operations")
    d = company.run(lambda c: K.add_delivery(c, ct, 10, iso(-5), "LR 123 (sample)"), "operations")
    with pytest.raises(AppError):
        company.run(lambda c: K.set_acceptance(c, d.id, "verbal"), "operations")  # who said it?
    d = company.run(lambda c: K.set_acceptance(c, d.id, "verbal", who="Site engineer (phone)"), "operations")
    assert d.acceptance == "verbal" and "written acceptance" in d.follow_up
    with pytest.raises(AppError):
        company.run(lambda c: K.set_acceptance(c, d.id, "certified"), "operations")  # certificate number needed
    d = company.run(lambda c: K.set_acceptance(c, d.id, "certified", certificate="IC/41"), "operations")
    assert d.certificate == "IC/41" and d.follow_up == ""


def test_change_request_needs_participants_and_owner_approval(company):
    ct = contract(company)
    with pytest.raises(AppError):
        company.run(lambda c: K.raise_change(c, ct, "4 more panels", "phone"), "operations")
    ch = company.run(lambda c: K.raise_change(c, ct, "4 more panels", "phone", "Buyer, our ops", 20000, 10), "operations")
    with pytest.raises(AppError) as e:
        company.run(lambda c: K.decide_change(c, ch.id, True), "bid_manager")
    assert e.value.code == "FORBIDDEN"
    assert company.run(lambda c: c.db.get(Contract, ct).value) == 100000  # nothing moves while pending
    company.run(lambda c: K.decide_change(c, ch.id, True))
    assert company.run(lambda c: c.db.get(Contract, ct).value) == 120000


def test_payments_part_upi_tds_and_reconciliation(company):
    ct = contract(company)
    inv = company.run(lambda c: K.add_invoice(c, ct, "INV-1", iso(-10), 118000, "portal", "Bill 9", 30), "finance")
    with pytest.raises(AppError) as e:
        company.run(lambda c: K.add_invoice(c, ct, "INV-1", iso(-10), 1, "email"), "finance")
    assert e.value.code == "DUPLICATE"
    with pytest.raises(AppError):
        company.run(lambda c: K.add_payment(c, inv.id, 50000, "NEFT"), "finance")  # no UTR
    company.run(lambda c: K.add_payment(c, inv.id, 50000, "NEFT", "UTR1", tds=2000), "finance")
    company.run(lambda c: K.add_payment(c, inv.id, 30000, "UPI", "UPI 99"), "finance")
    st = company.run(lambda c: K.invoice_state(c, c.db.get(K.Invoice, inv.id)))
    assert st["paid"] == 80000 and st["deducted"] == 2000 and st["balance"] == 36000 and st["status"] == "Part paid"
    with pytest.raises(AppError) as e:
        company.run(lambda c: K.add_payment(c, inv.id, 40000, "NEFT", "UTR2"), "finance")
    assert "more than the balance" in e.value.message
    company.run(lambda c: K.close_short(c, inv.id, "Buyer deducted for late delivery; disputed"), "finance")
    st = company.run(lambda c: K.invoice_state(c, c.db.get(K.Invoice, inv.id)))
    assert st["status"].startswith("Short paid")
    with pytest.raises(AppError):
        company.run(lambda c: K.add_payment(c, inv.id, 1, "UPI", "x"), "finance")


def test_operations_cannot_record_money(company):
    ct = contract(company)
    with pytest.raises(AppError) as e:
        company.run(lambda c: K.add_invoice(c, ct, "INV-9", iso(0), 1000, "email"), "operations")
    assert e.value.code == "FORBIDDEN"


def test_aging_buckets(company):
    ct = contract(company)

    def invoices(c):
        K.add_invoice(c, ct, "A", iso(-10), 1000, "email", credit_days=30)   # not yet due
        K.add_invoice(c, ct, "B", iso(-45), 2000, "email", credit_days=30)   # 15 days late
        K.add_invoice(c, ct, "C", iso(-130), 4000, "physical", credit_days=30)  # 100 days late
        paid = K.add_invoice(c, ct, "D", iso(-50), 500, "email", credit_days=30)
        K.add_payment(c, paid.id, 500, "UPI", "UPI 1")
    company.run(invoices, "finance")
    ag = company.run(K.aging, "finance")
    assert ag["buckets"] == {"Not yet due": 1000, "1-30 days": 2000, "31-60 days": 0, "61-90 days": 0, "Over 90 days": 4000}
    assert ag["total"] == 7000 and ag["rows"][0]["invoice"] == "C"


def test_milestone_states(company):
    ct = contract(company)
    m = company.run(lambda c: K.add_milestone(c, ct, "Deliver", iso(5)), "operations")
    assert K.milestone_state(m) == "At risk"
    set_today(date.today() + timedelta(days=6))
    assert K.milestone_state(m) == "Overdue"
    m = company.run(lambda c: K.complete_milestone(c, m.id, "Done"), "operations")
    assert K.milestone_state(m) == "Done"


def test_payments_are_append_only(company):
    ct = contract(company)
    inv = company.run(lambda c: K.add_invoice(c, ct, "INV-2", iso(0), 1000, "email"), "finance")
    company.run(lambda c: K.add_payment(c, inv.id, 500, "UPI", "UPI 7"), "finance")
    with pytest.raises(Exception):
        company.run(lambda c: c.db.execute(text("update payments set amount = 1")), "finance")
    with pytest.raises(Exception):
        company.run(lambda c: c.db.execute(text("delete from payments")), "finance")
