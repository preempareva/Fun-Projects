"""Pre-bid queries: suggestions from unclear clauses, the draft / sent / answered flow, a reply settling an unclear
eligibility clause, the CSV letter, the Today reminder before the meeting, the consultant's access, and the
business-dated timestamps and per-request vault cache that came with this round."""
from datetime import date, timedelta

import pytest
from conftest import D, TENDER
from fastapi.testclient import TestClient
from test_tenders import good_profile, new_tender

from tenderbridge.errors import AppError
from tenderbridge.main import app
from tenderbridge.models import AuditEntry
from tenderbridge.modules import auth as A
from tenderbridge.modules import insights as I
from tenderbridge.modules import prebid as PB
from tenderbridge.modules import profile as P
from tenderbridge.modules import tenders as T
from tenderbridge.modules.common import set_today

UNCLEAR = TENDER.replace("1.2 Bids shall remain valid for 90 days.", f"1.2 Pre-bid meeting: {D(4)} at 11:00 hrs\n1.3 Bids shall remain valid for 90 days.") + """
3.5 The bidder must have successfully completed at least two similar work orders, each of value not less than Rs. 20 lakh, in the last five years."""


def exp_req(company, tid):
    return company.run(lambda c: next(r for r in T.active_reqs(c, T.get(c, tid)) if r.key == "experience_min").id)


def test_unclear_clause_becomes_a_suggested_query_with_its_clause(company):
    tid = new_tender(company, UNCLEAR)
    ov = company.run(lambda c: PB.overview(c, T.get(c, tid)))
    s = next(x for x in ov["suggestions"] if "similar" in x["question"])
    assert s["page"] == 2 and "clause 3.5" in s["question"] and "similar work orders" in s["clause"]
    assert ov["meeting"]["days"] == 4 and ov["queries"] == []
    # once asked, the clause is no longer suggested, and asking twice is refused
    company.run(lambda c: PB.add(c, tid, s["question"], requirement_id=s["requirement_id"]), "bid_manager")
    ov = company.run(lambda c: PB.overview(c, T.get(c, tid)))
    assert not any(x["requirement_id"] == s["requirement_id"] for x in ov["suggestions"]) and ov["counts"]["draft"] == 1
    with pytest.raises(AppError, match="already a query"):
        company.run(lambda c: PB.add(c, tid, s["question"], requirement_id=s["requirement_id"]), "bid_manager")


def test_draft_sent_answered_and_the_reply_settles_the_clause(company):
    good_profile(company)
    company.run(lambda c: [P.add_experience(c, f"Pump order {i}", "Sample buyer", 2500000, "2025-06-01",
                                            P.add_document(c, "experience", f"Completion certificate {i}", f"cc{i}.pdf").id) for i in (1, 2)])
    tid = new_tender(company, UNCLEAR)
    rid = exp_req(company, tid)
    el = company.run(lambda c: T.eligibility(c, T.get(c, tid)))
    assert next(i for i in el["items"] if i["requirement_id"] == rid)["result"] == "review"
    q = company.run(lambda c: PB.add(c, tid, "Please define similar work in clause 3.5.", requirement_id=rid), "bid_manager")
    company.run(lambda c: PB.update(c, tid, q["id"], "edit", question="Please define similar work in clause 3.5: is supply of pump sets accepted?"), "bid_manager")
    company.run(lambda c: PB.update(c, tid, q["id"], "sent", via="Email to the tender cell"), "bid_manager")
    with pytest.raises(AppError, match="Only a draft"):
        company.run(lambda c: PB.update(c, tid, q["id"], "edit", question="Changed after it was sent"), "bid_manager")
    with pytest.raises(AppError, match="reply"):
        company.run(lambda c: PB.update(c, tid, q["id"], "answered", answer=" "), "bid_manager")
    company.run(lambda c: PB.update(c, tid, q["id"], "answered", answer="Minutes item 4: supply of pump sets of 5 HP or more counts as similar."), "bid_manager")
    t = company.run(lambda c: T.get(c, tid))
    row = t.prebid_queries[0]
    assert row["status"] == "answered" and row["sent_via"] == "Email to the tender cell" and row["question"].endswith("accepted?")
    note = company.run(lambda c: c.db.get(T.Requirement, rid).ambiguous_note)
    assert note.startswith("Buyer's reply to pre-bid query 1: Minutes item 4")
    el = company.run(lambda c: T.eligibility(c, T.get(c, tid)))
    assert next(i for i in el["items"] if i["requirement_id"] == rid)["result"] == "meets"
    actions = company.run(lambda c: [a.action for a in c.db.query(AuditEntry).order_by(AuditEntry.id)])
    assert ["prebid.add", "prebid.edit", "prebid.sent", "prebid.answered"] == [a for a in actions if a.startswith("prebid")]


def test_free_query_needs_a_clause_and_closed_tenders_take_none(company):
    tid = new_tender(company, UNCLEAR)
    with pytest.raises(AppError, match="Copy the clause"):
        company.run(lambda c: PB.add(c, tid, "Is the warranty from delivery or commissioning?"), "bid_manager")
    with pytest.raises(AppError, match="full sentence"):
        company.run(lambda c: PB.add(c, tid, "why?", clause="5.1 Delivery within 45 days"), "bid_manager")
    q = company.run(lambda c: PB.add(c, tid, "Does the 45 days run from the order or from drawing approval?", section="5.1", page=2,
                                     clause="5.1 Delivery within 45 days from the date of order."), "bid_manager")
    company.run(lambda c: PB.update(c, tid, q["id"], "dropped"), "bid_manager")
    company.run(lambda c: PB.update(c, tid, q["id"], "reopen"), "bid_manager")
    assert company.run(lambda c: T.get(c, tid).prebid_queries[0]["status"]) == "draft"
    with pytest.raises(AppError):  # finance cannot edit requirements, so cannot write to the buyer either
        company.run(lambda c: PB.add(c, tid, "A question from finance about payment?", clause="5.2 Payment"), "finance")
    company.run(lambda c: T.decide(c, tid, "no_bid", "Not our product"), "bid_manager")
    with pytest.raises(AppError, match="still being prepared"):
        company.run(lambda c: PB.add(c, tid, "One more question about delivery?", clause="5.1"), "bid_manager")


def test_today_reminds_before_the_meeting_and_csv_is_the_standard_table(company):
    tid = new_tender(company, UNCLEAR)
    items = company.run(lambda c: I.needs_you(c))
    pre = next(n for n in items if n["title"].startswith("Pre-bid meeting in 4 days"))
    assert pre["tab"] == "prebid" and "unclear clause" in pre["detail"]
    # a week earlier the meeting is too far off to nag about
    set_today(date.today() - timedelta(days=5))
    assert not any(n["title"].startswith("Pre-bid meeting") for n in company.run(lambda c: I.needs_you(c)))
    set_today(None)

    c = TestClient(app)
    H = {"X-TenderBridge": "1"}
    assert c.post("/api/auth/login", json={"email": "a@pumps.sample.example", "password": "long-enough-pw"}, headers=H).status_code == 200
    detail = c.get(f"/api/tenders/{tid}").json()
    s = detail["prebid"]["suggestions"][0]
    r = c.post(f"/api/tenders/{tid}/prebid", json={"question": "=HYPERLINK(\"x\") " + s["question"], "requirement_id": s["requirement_id"]}, headers=H)
    assert r.status_code == 200 and r.json()["prebid"]["counts"]["draft"] == 1
    assert c.post(f"/api/tenders/{tid}/prebid", json={"question": "No header question here at all"}).status_code == 403  # CSRF header missing
    out = c.get(f"/api/tenders/{tid}/prebid.csv")
    assert out.status_code == 200 and out.text.startswith("\ufeffS.No,Tender reference,Clause / section,Page")
    assert "SWB/2026/01" in out.text and "'=HYPERLINK" in out.text  # formula-safe
    qid = r.json()["prebid"]["queries"][0]["id"]
    sent = c.post(f"/api/tenders/{tid}/prebid/{qid}", json={"action": "sent", "via": "Portal clarification form"}, headers=H).json()
    assert sent["prebid"]["queries"][0]["status"] == "sent"


def test_consultant_on_a_shared_tender_can_draft_queries(company):
    tid = new_tender(company, UNCLEAR)
    with pytest.raises(AppError):
        company.run(lambda c: PB.add(c, tid, "Question before it is shared with me?", clause="3.5"), "consultant")
    company.run(lambda c: A.share_tender(c, tid, company.ids["consultant"]))
    q = company.run(lambda c: PB.add(c, tid, "Please define similar work orders in clause 3.5.", requirement_id=exp_req(company, tid)), "consultant")
    assert q["by"].startswith("Consultant")


def test_records_carry_the_business_date_and_vault_reads_are_batched(company):
    set_today(date.today() - timedelta(days=30))
    tid = new_tender(company)
    t = company.run(lambda c: T.get(c, tid))
    assert t.received_at.date() == date.today() - timedelta(days=30)
    audit = company.run(lambda c: c.db.query(AuditEntry).filter(AuditEntry.action == "tender.create").one())
    assert audit.created_at.date() == date.today() - timedelta(days=30)
    set_today(None)

    def renew_in_one_request(c):
        d = P.add_document(c, "iso_9001", "ISO", "iso.pdf", expires_on=(date.today() - timedelta(days=2)).isoformat())
        assert next(s for dd, _, s, _ in P.documents(c) if dd.id == d.id)["code"] == "expired"
        P.renew(c, d.id, "iso-2027.pdf", expires_on=(date.today() + timedelta(days=300)).isoformat())
        # the cache is cleared by the renewal, so the same request sees the new version
        row = next(r for r in P.documents(c) if r[0].id == d.id)
        return row[1].v, row[2]["code"], row[3]
    assert company.run(renew_in_one_request) == (2, "valid", 2)
