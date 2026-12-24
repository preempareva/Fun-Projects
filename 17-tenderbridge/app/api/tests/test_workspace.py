"""Tasks and review gates, evidence, pricing and approvals by role, readiness, sign-off and the submission log."""
import pytest
from conftest import iso
from test_tenders import good_profile, new_tender

from tenderbridge.errors import AppError
from tenderbridge.modules import profile as P
from tenderbridge.modules import tenders as T
from tenderbridge.modules import workspace as W


def bidding(company, iso_expires=None):
    doc = good_profile(company, iso_expires)
    tid = new_tender(company)
    company.run(lambda c: T.decide(c, tid, "bid", "Core product"), "bid_manager")
    return tid, doc


def task(company, tid, key):
    return company.run(lambda c: next(k for k in T.tasks(c, T.get(c, tid)) if k.req_key == key))


def test_expired_evidence_is_refused(company):
    tid, doc = bidding(company, iso(-1))
    k = task(company, tid, "iso_9001")
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.attach_evidence(c, k.id, doc), "bid_manager")
    assert e.value.code == "EXPIRED"


def test_evidence_moves_task_and_review_needs_a_second_person(company):
    tid, _ = bidding(company)
    gst = company.run(lambda c: P.best(c, "gst")[0].id)
    k = task(company, tid, "gst")
    with pytest.raises(AppError):  # no evidence yet
        company.run(lambda c: W.move_task(c, k.id, "Review required"), "bid_manager")
    company.run(lambda c: W.attach_evidence(c, k.id, gst), "bid_manager")
    company.run(lambda c: W.move_task(c, k.id, "Review required"), "bid_manager")
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.move_task(c, k.id, "Approved"), "bid_manager")
    assert "Someone other" in e.value.message
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.move_task(c, k.id, "Approved"), "finance")
    assert e.value.code == "FORBIDDEN"
    assert company.run(lambda c: W.move_task(c, k.id, "Approved")).status == "Approved"
    with pytest.raises(AppError):
        company.run(lambda c: W.move_task(c, k.id, "Complete"))  # Approved only goes back to In progress


def test_pricing_maths(company):
    tid, _ = bidding(company)

    def go(c):
        W.add_line(c, tid, "Pump", 10, 1000, "written")
        W.set_pricing(c, tid, {"freight": 2000, "margin_pct": 10, "gst_pct": 18, "emd_mode": "online", "emd_amount": 50000, "interest_pct": 12, "emd_months": 6})
        return W.tender_sheet(c, T.get(c, tid))
    s = company.run(go, "finance")
    # material 10,000 + freight 2,000 + EMD interest 50,000 x 12% x 6/12 = 3,000 -> cost 15,000
    assert (s["material"], s["emd_cost"], s["cost"], s["price_ex"], s["gst"], s["quote"]) == (10000, 3000, 15000, 16500, 2970, 19470)
    assert s["scenarios"][3]["price_ex"] == 15000 and s["scenarios"][1]["margin_pct"] == 0  # 10% cost rise eats a 10% markup


def test_verbal_quote_blocks_approval_until_written(company):
    tid, _ = bidding(company)
    line = company.run(lambda c: W.add_line(c, tid, "Cable", 10, 500, "verbal", "Sample Cables"), "finance")
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.approve_pricing(c, tid), "bid_manager")
    assert "verbal" in e.value.message
    company.run(lambda c: W.confirm_quote(c, line.id, "Email 12 Dec"), "finance")
    a = company.run(lambda c: W.approve_pricing(c, tid), "bid_manager")
    assert a.formal


def test_phone_approval_is_recorded_but_informal(company):
    tid, _ = bidding(company)
    company.run(lambda c: W.add_line(c, tid, "Pump", 10, 1000, "written"), "finance")
    a = company.run(lambda c: W.approve_pricing(c, tid, "phone", "Owner on a call"), "finance")
    assert not a.formal and a.recorded_by and a.by_name == "Owner on a call"
    assert company.run(lambda c: T.get(c, tid).price_approval_id) is None


def test_approval_threshold_and_roles(company):
    tid, _ = bidding(company)
    company.run(lambda c: W.add_line(c, tid, "Big pump", 100, 40000, "written"), "finance")  # quote above 25 lakh
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.approve_pricing(c, tid), "bid_manager")
    assert e.value.code == "FORBIDDEN"
    with pytest.raises(AppError):
        company.run(lambda c: W.approve_pricing(c, tid), "finance")
    with pytest.raises(AppError):
        company.run(lambda c: W.add_line(c, tid, "x", 1, 1), "operations")
    company.run(lambda c: W.approve_pricing(c, tid))
    assert company.run(lambda c: T.get(c, tid).price_approval_id)
    company.run(lambda c: W.set_pricing(c, tid, {"margin_pct": 20}), "finance")
    t = company.run(lambda c: T.get(c, tid))
    assert t.price_approval_id is None and "approve it again" in t.price_stale


def finish(company, tid):
    def ev(c):
        for k in T.tasks(c, T.get(c, tid)):
            if k.needs_evidence:
                W.attach_evidence(c, k.id, P.best(c, k.doc_type)[0].id)
    company.run(ev, "bid_manager")

    def review(c):
        for k in T.tasks(c, T.get(c, tid)):
            if k.status == "Not started":
                W.move_task(c, k.id, "In progress")
            W.move_task(c, k.id, "Review required")
    company.run(review, "bid_manager")
    company.run(lambda c: [W.move_task(c, k.id, "Approved") for k in T.tasks(c, T.get(c, tid))])
    company.run(lambda c: W.add_line(c, tid, "Pump", 20, 30000, "written"), "finance")
    company.run(lambda c: W.approve_pricing(c, tid), "bid_manager")
    company.run(lambda c: [T.review(c, r.id, "confirm") for r in T.active_reqs(c, T.get(c, tid)) if r.status == "extracted"], "bid_manager")


def test_signoff_blocked_until_ready_then_submission_logged(company):
    tid, _ = bidding(company)
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.sign_off(c, tid, "I confirm the declarations are true"))
    assert e.value.code == "BLOCKED"
    finish(company, tid)
    r = company.run(lambda c: W.readiness(c, T.get(c, tid)))
    assert [i["label"] for i in r["items"] if not i["ok"]] == ["Declarations signed off by a person"]
    with pytest.raises(AppError):
        company.run(lambda c: W.sign_off(c, tid, "ok"))  # must actually confirm
    assert company.run(lambda c: W.sign_off(c, tid, "I confirm the declarations are true")).stage == "Ready"
    s = company.run(lambda c: W.record_submission(c, tid, "failed", error="Portal timed out at the upload step"), "bid_manager")
    assert s.status == "failed" and company.run(lambda c: T.get(c, tid).stage) == "Ready"
    assert "upload failed" in company.run(lambda c: W.next_action(c, T.get(c, tid)))["text"]
    with pytest.raises(AppError):
        company.run(lambda c: W.record_submission(c, tid, "success"), "bid_manager")  # no portal reference
    company.run(lambda c: W.record_submission(c, tid, "success", "ACK-123"), "bid_manager")
    t = company.run(lambda c: T.get(c, tid))
    assert t.stage == "Submitted"
    assert {k.status for k in company.run(lambda c: T.tasks(c, t))} == {"Submitted"}
    assert [s.status for s in company.run(lambda c: W.submissions(c, t))] == ["failed", "success"]


def test_expiry_after_attachment_is_caught_by_readiness(company):
    from tenderbridge.modules.common import set_today
    from datetime import date, timedelta
    tid, _ = bidding(company, iso(10))
    finish(company, tid)
    set_today(date.today() + timedelta(days=11))  # the ISO certificate has expired since it was attached; the deadline is still ahead
    r = company.run(lambda c: W.readiness(c, T.get(c, tid)))
    bad = {i["label"] for i in r["items"] if not i["ok"]}
    assert "No attached document has expired since" in bad and not r["ready"]


def test_consultant_needs_sharing_before_assignment(company):
    from tenderbridge.modules import auth as A
    tid, _ = bidding(company)
    k = task(company, tid, "no_blacklist")
    with pytest.raises(AppError):
        company.run(lambda c: W.assign_task(c, k.id, company.ids["consultant"]), "bid_manager")
    company.run(lambda c: A.share_tender(c, tid, company.ids["consultant"]))
    assert company.run(lambda c: W.assign_task(c, k.id, company.ids["consultant"]), "bid_manager").owner_id == company.ids["consultant"]
