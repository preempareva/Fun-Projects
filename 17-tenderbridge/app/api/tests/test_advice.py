"""Plain-language advice: readiness checklist, stale approvals, LD worst case, eligibility summary,
aging strip, the MSME 45-day flag, biggest blocker, the 30-day timeline, contract header and insights."""
from datetime import date, timedelta

from conftest import TENDER, iso
from test_tenders import good_profile, new_tender

from tenderbridge.models import Contract
from tenderbridge.modules import advice as AD
from tenderbridge.modules import contracts as K
from tenderbridge.modules import insights as I
from tenderbridge.modules import profile as P
from tenderbridge.modules import tenders as T
from tenderbridge.modules import workspace as W
from tenderbridge.modules.common import set_today

LD_TENDER = TENDER + """
5.3 Liquidated damages: 0.5% of the order value per week of delay, subject to a maximum of 10%.
5.4 The successful bidder shall furnish a performance bank guarantee of 5% of the contract value.
5.5 Warranty: 24 months from the date of commissioning."""


def bidding(company, body=TENDER, iso_expires=None):
    good_profile(company, iso_expires)
    tid = new_tender(company, body)
    company.run(lambda c: T.decide(c, tid, "bid", "Core product"), "bid_manager")
    return tid


def priced(company, tid):
    def go(c):
        W.add_line(c, tid, "Pump", 10, 10000, "written")
        W.set_pricing(c, tid, {"margin_pct": 10, "gst_pct": 18, "emd_mode": "bg", "emd_amount": 50000, "bg_commission_pct": 1.5, "emd_months": 6})
    company.run(go, "finance")


def test_readiness_checklist_counts_what_is_left(company):
    tid = bidding(company)
    rc = company.run(lambda c: AD.readiness_checklist(c, T.get(c, tid)))
    keys = [i["key"] for i in rc["items"]]
    assert keys == ["corrigendum", "eligibility", "requirements", "tasks", "prices", "approval", "signoff"]
    assert rc["left"] == sum(1 for i in rc["items"] if i["state"] != "ok")
    assert rc["summary"].startswith(f"{rc['left']} things left before you can submit") and "20 days to the deadline" in rc["summary"]
    tasks = next(i for i in rc["items"] if i["key"] == "tasks")
    assert tasks["state"] == "warn" and "0 approved" in tasks["detail"] and tasks["next"]
    assert all(i["next"] == "" for i in rc["items"] if i["state"] == "ok")
    # finance sees prices; operations does not
    ops = company.run(lambda c: AD.readiness_checklist(c, T.get(c, tid)), "operations")
    assert "prices" not in [i["key"] for i in ops["items"]]


def test_phone_approval_for_an_older_amount_is_stale(company):
    tid = bidding(company)
    priced(company, tid)
    company.run(lambda c: W.approve_pricing(c, tid, "phone", "Owner (phone)"), "finance")
    st = company.run(lambda c: AD.approval_status(c, T.get(c, tid)))
    assert st["state"] == "informal" and not st["stale"]
    company.run(lambda c: W.add_line(c, tid, "Cable", 10, 500, "written"), "finance")
    st = company.run(lambda c: AD.approval_status(c, T.get(c, tid)))
    assert st["state"] == "stale" and st["diff"] > 0 and "does not cover the new amount" in st["text"]
    ny = company.run(I.needs_you, "bid_manager")
    phone = next(n for n in ny if n["title"].startswith("Phone approval to confirm"))
    assert "needs a fresh approval" in phone["why"]
    assert all("why" in n for n in ny)


def test_ld_worst_case_and_guarantee_costs(company):
    tid = bidding(company, LD_TENDER)
    priced(company, tid)
    rk = company.run(lambda c: AD.pricing_risks(c, T.get(c, tid)))
    sheet = company.run(lambda c: W.tender_sheet(c, T.get(c, tid)))
    ld = rk["ld"]
    assert ld["cap_pct"] == 10 and ld["worst"] == round(sheet["quote"] * 0.10)
    assert ld["margin_left"] == sheet["margin"] - ld["worst"] and ld["weeks_to_cap"] == 20
    assert ld["weeks_to_wipe"] == int(sheet["margin"] // round(sheet["quote"] * 0.005))
    assert rk["pbg"]["pct"] == 5 and rk["pbg"]["amount"] == round(sheet["quote"] * 0.05)
    assert rk["pbg"]["months"] == round(45 / 30) + 24  # delivery 45 days + 24 months warranty
    assert rk["emd"]["cost"] == 375 and not rk["emd"]["mismatch"]  # 50,000 x 1.5% x 6/12
    assert rk["sensitivity"].startswith("As planned you keep")


def test_eligibility_summary_and_blocked_bids(company):
    tid = bidding(company, iso_expires=iso(-2))
    el = company.run(lambda c: T.eligibility(c, T.get(c, tid)))
    ex = company.run(lambda c: AD.eligibility_extras(c, el))
    assert "1 blocked by an expired document" in ex["summary"]
    doc = company.run(lambda c: P.best(c, "iso_9001")[0].id)
    assert ex["blocks"][str(doc)]["count"] == 1 and ex["blocks"][str(doc)]["text"] == "Blocks 1 live bid"
    assert AD.blocked_text([{"value": 3289628}, {"value": 0}]) == "Blocks 2 live bids (1 priced, worth ₹32.9L)"
    assert AD.short_money(21000000) == "₹2.1 crore"


def contract_with_invoices(company, udyam=True):
    def profile(c):
        if udyam:
            P.update_profile(c, {"udyam": "UDYAM-XX-00-0000000 (sample)"})
            P.add_document(c, "udyam", "Udyam registration (small)", "udyam.pdf")
    company.run(profile)
    set_today(date.today() - timedelta(days=80))
    ct = company.run(lambda c: K.create(c, "PO/1 (sample)", 200000, title="Pumps (sample)", buyer="Sample Board", po_qty=20).id, "operations")

    def ship(c):
        d1 = K.add_delivery(c, ct, 10, iso(-80), "LR 1")
        K.record_receipt(c, d1.id, iso(-70))
        K.set_acceptance(c, d1.id, "certified", certificate="IC/1")
        d2 = K.add_delivery(c, ct, 10, iso(-45), "LR 2")
        K.record_receipt(c, d2.id, iso(-40))
        K.set_acceptance(c, d2.id, "verbal", who="Site engineer (phone)")
        K.raise_change(c, ct, "2 more pumps", "phone", "Buyer, ops", 20000, 10)
    company.run(ship, "operations")
    set_today(None)

    def bill(c):
        a = K.add_invoice(c, ct, "INV-A", iso(-69), 100000, "portal", "Bill 1", 30)
        K.add_payment(c, a.id, 40000, "NEFT", "UTR1")
        K.add_invoice(c, ct, "INV-B", iso(-38), 100000, "physical", "Receipt", 30)
    company.run(bill, "finance")
    return ct


def test_msme_45_day_flag_aging_strip_and_blocker(company):
    ct = contract_with_invoices(company)
    ms = company.run(AD.msme_status, "finance")
    assert ms["applies"]
    a = next(r for r in ms["rows"] if r["invoice"] == "INV-A")
    b = next(r for r in ms["rows"] if r["invoice"] == "INV-B")
    # INV-A: written acceptance on receipt day (70 days ago, the clock never starts before arrival) -> 45 days ran out 25 days ago
    assert a["written"] and a["start"] == iso(-70) and a["past"] and a["days_past"] == 25
    # INV-B: only verbal, received 40 days ago with no written objection -> deemed acceptance, 5 days left
    assert not b["written"] and "deemed acceptance" in b["basis"] and b["days_to"] == 5 and not b["past"]
    assert ms["past"] == 1
    strip = company.run(AD.aging_strip, "finance")
    assert strip["total"] == 160000 and sum(s["amount"] for s in strip["segs"]) == 160000 and all(s["amount"] > 0 for s in strip["segs"])
    bl = company.run(AD.biggest_blocker, "finance")
    assert bl["invoice"] == "INV-B" and "only verbal" in bl["title"] and "written acceptance" in bl["action"]
    assert company.run(AD.msme_status, "operations")["applies"] is False  # no money view, no MSME panel
    s = company.run(lambda c: AD.contract_summary(c, c.db.get(Contract, ct)), "finance")
    assert (s["invoiced"], s["received"], s["outstanding"], s["delivered_pct"], s["accepted_pct"]) == (200000, 40000, 160000, 100, 50)
    assert s["pending_value"] == 20000 and s["value_if_approved"] == 220000 and s["pending_pct"] == 10


def test_no_msme_panel_without_udyam(company):
    contract_with_invoices(company, udyam=False)
    ms = company.run(AD.msme_status, "finance")
    assert ms["applies"] is False and "Udyam" in ms["why"]


def test_timeline_next_30_days(company):
    tid = bidding(company)
    ct = company.run(lambda c: K.create(c, "PO/2 (sample)", 50000, title="Valves", buyer="Sample Board").id, "operations")
    company.run(lambda c: K.add_milestone(c, ct, "Deliver valves", iso(10)), "operations")
    company.run(lambda c: K.add_milestone(c, ct, "Far away", iso(60)), "operations")
    tl = company.run(lambda c: AD.timeline(c, 30))
    kinds = [(x["kind"], x["date"]) for x in tl]
    assert ("bid", iso(20)) in kinds and ("milestone", iso(10)) in kinds
    assert all(x["date"] <= iso(30) for x in tl) and [x["date"] for x in tl] == sorted(x["date"] for x in tl)
    assert next(x for x in tl if x["kind"] == "bid")["ref"] == tid
    consultant = company.run(lambda c: AD.timeline(c, 30), "consultant")
    assert all(x["kind"] in ("bid", "meeting") for x in consultant)


def test_insights_conversion_values_and_sample(company):
    bidding(company)
    out = company.run(I.insights, "finance")
    f = out["funnel"]
    assert f[0]["pct"] is None and f[1]["pct"] == 100
    assert out["sample"]["enough"] is False and "too few" in out["sample"]["note"]
    assert out["values"]["bid"] == 0 and out["scale"] == 1
