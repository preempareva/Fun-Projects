"""Audit fixes (Dec 2026): lost updates, logout revocation, forwarded address, upload sniffing, input bounds,
maker-checker on price approval, task permissions, consultant user list, duplicates, archive / line edit / payment
reversal, and the bid score on a near-empty reading."""
from concurrent.futures import ThreadPoolExecutor
from types import SimpleNamespace

import pytest
from conftest import TENDER, iso
from fastapi.testclient import TestClient
from sqlalchemy import select

from tenderbridge import main, worker
from tenderbridge.db import bind_tenant, new_session
from tenderbridge.errors import AppError
from tenderbridge.main import app
from tenderbridge.models import AuditEntry, User
from tenderbridge.modules import advice as AD
from tenderbridge.modules import auth as A
from tenderbridge.modules import contracts as K
from tenderbridge.modules import tenders as T
from tenderbridge.modules import workspace as W
from tenderbridge.security import make_token

H = {"X-TenderBridge": "1"}


def as_role(company, role):
    """A client signed in as that role of the fixture company (a real session token)."""
    db = new_session()
    bind_tenant(db, company.id)
    u = db.get(User, company.ids[role])
    tok = make_token(u.id, company.id, u.token_version)
    db.close()
    cl = TestClient(app)
    cl.cookies.set(main.COOKIE, tok)
    return cl


def new_tender(company, text=TENDER, role="bid_manager"):
    tid = company.run(lambda c: T.create(c, "Pump sets (sample)", "Sample Water Board", "SWB/1", "portal", text=text)[0].id, role)
    worker.drain(50)
    return tid


def audits(company, action):
    return company.run(lambda c: [a.detail for a in c.db.scalars(select(AuditEntry).where(AuditEntry.action == action)).all()])


# ---------- 1. lost updates ----------

def test_parallel_prebid_and_pricing_writes_are_all_kept(company):
    tid = new_tender(company)
    clients = [as_role(company, "bid_manager") for _ in range(8)]

    def ask(i):
        return clients[i].post(f"/api/tenders/{tid}/prebid", json={"question": f"Question {i}: please clarify clause {i}", "clause": f"Clause {i}"}, headers=H).status_code
    with ThreadPoolExecutor(8) as ex:
        codes = list(ex.map(ask, range(8)))
    assert codes == [200] * 8
    qs = company.run(lambda c: T.get(c, tid).prebid_queries)
    assert len(qs) == 8 and len({q["id"] for q in qs}) == 8

    fields = {"freight": "1000", "other_costs": "2000", "gst_pct": "18", "margin_pct": "12", "emd_amount": "50000", "interest_pct": "9"}
    fin = [as_role(company, "finance") for _ in fields]

    def patch(kv):
        i, (k, v) = kv
        return fin[i].patch(f"/api/tenders/{tid}/pricing", json={k: v}, headers=H).status_code
    with ThreadPoolExecutor(len(fields)) as ex:
        assert list(ex.map(patch, enumerate(fields.items()))) == [200] * len(fields)
    p = company.run(lambda c: T.get(c, tid).pricing)
    assert {k: p[k] for k in fields} == {k: float(v) for k, v in fields.items()}


# ---------- 2. logout revokes ----------

def test_logout_revokes_the_token_everywhere():
    main._attempts.clear()
    cl = TestClient(app)
    r = cl.post("/api/auth/signup", json={"company": "Logout Co (sample)", "name": "O", "email": "o@logout.sample.example", "password": "long-enough-pw"}, headers=H)
    assert r.status_code == 200
    stolen = cl.cookies.get(main.COOKIE)
    assert cl.post("/api/auth/logout", headers=H).status_code == 200
    other = TestClient(app)
    other.cookies.set(main.COOKIE, stolen)
    assert other.get("/api/me").status_code == 401


# ---------- 3. forwarded address and signup message ----------

def test_forwarded_address_uses_the_proxy_hop_not_the_client_claim():
    req = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"), headers={"x-forwarded-for": "6.6.6.6, 10.0.0.5"})
    assert main._client_ip(req) == "10.0.0.5"
    direct = SimpleNamespace(client=SimpleNamespace(host="203.0.113.9"), headers={"x-forwarded-for": "6.6.6.6"})
    assert main._client_ip(direct) == "203.0.113.9"


def test_signup_does_not_reveal_an_existing_email(company):
    main._attempts.clear()
    r = TestClient(app).post("/api/auth/signup", json={"company": "X (sample)", "name": "X", "email": "a@pumps.sample.example", "password": "long-enough-pw"}, headers=H)
    assert r.status_code == 409 and "already exists" not in r.json()["error"]["message"]


# ---------- 4. uploads ----------

def test_uploads_are_checked_by_their_bytes(company):
    cl = as_role(company, "bid_manager")

    def up(data, ctype, name="t.txt"):
        return cl.post("/api/tenders/upload", files={"file": (name, data, ctype)}, data={"title": "Upload (sample)"}, headers=H)
    assert up(b"tender text\x00with a NUL", "text/plain").status_code == 422
    assert up(b"PK\x03\x04zipzip", "text/plain", "t.zip").status_code == 422
    assert up(b"\x89PNG\r\n\x1a\n....", "application/pdf", "fake.pdf").status_code == 422  # a picture claiming to be a PDF
    assert main.sniff_type(b"%PDF-1.7 ...", "text/plain") == "application/pdf"
    assert main.sniff_type(b"PK\x03\x04", "application/vnd.openxmlformats-officedocument.wordprocessingml.document").endswith("document")
    assert up(TENDER.encode(), "text/plain").status_code == 200


# ---------- 5. input bounds ----------

def test_numbers_and_dates_are_bounded(company):
    tid = new_tender(company)
    cl = as_role(company, "bid_manager")
    r = cl.post(f"/api/tenders/{tid}/lines", json={"item": "Pump", "qty": "1e30", "unit_cost": "100"}, headers=H)
    assert r.status_code == 422 and "too large" in r.json()["error"]["message"]
    assert cl.patch(f"/api/tenders/{tid}/pricing", json={"gst_pct": "500"}, headers=H).status_code == 422
    assert cl.patch(f"/api/tenders/{tid}/pricing", json={"freight": "-5"}, headers=H).status_code == 422
    assert cl.patch(f"/api/tenders/{tid}/pricing", json={"emd_amount": "1e20"}, headers=H).status_code == 422
    assert cl.patch(f"/api/tenders/{tid}/pricing", json={"gst_pct": "28"}, headers=H).status_code == 200
    company.run(lambda c: T.decide(c, tid, "bid", "Core product"), "bid_manager")
    k = company.run(lambda c: T.tasks(c, T.get(c, tid))[0].id)
    assert cl.post(f"/api/tasks/{k}/assign", json={"due": "1900-01-01"}, headers=H).status_code == 422
    assert cl.post(f"/api/tasks/{k}/assign", json={"due": iso(0)}, headers=H).status_code == 200


# ---------- 6. maker-checker ----------

def test_the_person_who_priced_cannot_approve_while_someone_else_can(company):
    tid = new_tender(company)
    company.run(lambda c: W.add_line(c, tid, "Pump", 2, 1000, "written"), "bid_manager")
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.approve_pricing(c, tid), "bid_manager")
    assert "last change" in e.value.message
    assert company.run(lambda c: W.approve_pricing(c, tid)).formal  # the owner checks it


def test_only_approver_may_self_approve_with_a_recorded_reason(company):
    tid = new_tender(company)
    company.run(lambda c: A.update_user(c, company.ids["bid_manager"], active=False, reason="left"))
    company.run(lambda c: W.add_line(c, tid, "Pump", 2, 1000, "written"))
    with pytest.raises(AppError):
        company.run(lambda c: W.approve_pricing(c, tid))
    company.run(lambda c: W.approve_pricing(c, tid, override_reason="Only approver this week"))
    assert any("self-approved" in d and "Only approver" in d for d in audits(company, "pricing.approve"))


# ---------- 7. task permissions ----------

def test_only_the_assignee_or_a_manager_moves_a_task(company):
    tid = new_tender(company)
    company.run(lambda c: T.decide(c, tid, "bid", "Core product"), "bid_manager")
    k = company.run(lambda c: next(x.id for x in T.tasks(c, T.get(c, tid)) if not x.needs_evidence))
    for role in ("operations", "finance"):
        with pytest.raises(AppError) as e:
            company.run(lambda c: W.move_task(c, k, "In progress"), role)
        assert e.value.code == "FORBIDDEN"
    company.run(lambda c: W.assign_task(c, k, company.ids["operations"]), "bid_manager")
    with pytest.raises(AppError):  # an assignee cannot hand the task to someone else
        company.run(lambda c: W.assign_task(c, k, company.ids["finance"]), "operations")
    assert company.run(lambda c: W.move_task(c, k, "In progress"), "operations").status == "In progress"


# ---------- 8. consultant user list ----------

def test_consultant_sees_names_on_shared_tenders_only(company):
    tid = new_tender(company)
    company.run(lambda c: A.share_tender(c, tid, company.ids["consultant"]))
    rows = as_role(company, "consultant").get("/api/users").json()
    assert rows and all("email" not in r for r in rows)
    assert {r["id"] for r in rows} <= {company.ids["bid_manager"], company.ids["consultant"]}  # the tender owner and themselves
    assert "email" in as_role(company, "finance").get("/api/users").json()[0]


# ---------- 10. duplicates ----------

def test_the_same_tender_text_twice_is_refused_with_a_link(company):
    tid = new_tender(company)
    r = as_role(company, "bid_manager").post("/api/tenders", json={"title": "Again", "text": TENDER}, headers=H)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DUPLICATE_TENDER" and r.json()["error"]["details"]["tender_id"] == tid


# ---------- 11. archive, line edits, payment reversal ----------

def test_archive_is_soft_audited_and_blocks_changes_until_restored(company):
    tid = new_tender(company)
    cl = as_role(company, "bid_manager")
    assert cl.post(f"/api/tenders/{tid}/archive", json={"reason": ""}, headers=H).status_code == 422
    assert cl.post(f"/api/tenders/{tid}/archive", json={"reason": "Entered twice"}, headers=H).json()["archived"]["reason"] == "Entered twice"
    assert all(t["id"] != tid for t in cl.get("/api/tenders").json())
    assert [t["id"] for t in cl.get("/api/tenders?stage=archived").json()] == [tid]
    r = cl.post(f"/api/tenders/{tid}/prebid", json={"question": "Is this still open?", "clause": "1.1"}, headers=H)
    assert r.status_code == 409 and r.json()["error"]["code"] == "ARCHIVED"
    assert cl.post(f"/api/tenders/{tid}/restore", json={"reason": "Wrong one archived"}, headers=H).json()["archived"] is None
    assert audits(company, "tender.archive") == ["Entered twice"] and audits(company, "tender.restore") == ["Wrong one archived"]


def test_price_lines_can_be_fixed_and_removed_with_an_audit(company):
    tid = new_tender(company)
    line = company.run(lambda c: W.add_line(c, tid, "Pump", 2, 1000, "written").id, "bid_manager")
    company.run(lambda c: W.approve_pricing(c, tid))
    cl = as_role(company, "finance")
    assert cl.patch(f"/api/lines/{line}", json={"reason": "typo", "qty": "1e30"}, headers=H).status_code == 422
    d = cl.patch(f"/api/lines/{line}", json={"reason": "Typed 2 for 20", "qty": "20"}, headers=H).json()
    assert d["price_stale"]  # the approval no longer holds
    assert "Typed 2 for 20" in audits(company, "pricing.line_edit")[0]
    assert cl.request("DELETE", f"/api/lines/{line}", json={"reason": "Supplier withdrew"}, headers=H).status_code == 200
    assert company.run(lambda c: W.lines(c, T.get(c, tid))) == [] and audits(company, "pricing.line_remove")


def test_payment_reversal_is_a_new_row_and_restores_the_balance(company):
    ct = company.run(lambda c: K.create(c, "PO/REV/1 (sample)", 100000, title="Pumps (sample)", buyer="Sample Board").id, "operations")
    inv = company.run(lambda c: K.add_invoice(c, ct, "INV-R1", iso(-5), 100000, "portal", "Bill 1", 30).id, "finance")
    p = company.run(lambda c: K.add_payment(c, inv, 40000, "NEFT", "UTR-R1").id, "finance")
    cl = as_role(company, "finance")
    r = cl.post(f"/api/payments/{p}/reverse", json={"reason": "Booked on the wrong invoice"}, headers=H)
    assert r.status_code == 200 and r.json()["balance"] == 100000 and len(r.json()["payments"]) == 2
    assert cl.post(f"/api/payments/{p}/reverse", json={"reason": "again"}, headers=H).status_code == 409
    assert as_role(company, "operations").post(f"/api/payments/{p}/reverse", json={"reason": "x"}, headers=H).status_code == 403


# ---------- 12. bid score ----------

def test_no_score_on_a_near_empty_reading(company):
    tid = new_tender(company, text="Supply of pumps. Contact the office.")
    s = company.run(lambda c: AD.bid_score(c, T.get(c, tid)), "bid_manager")
    assert s["score"] is None and s["label"] == "Not enough read to score"
