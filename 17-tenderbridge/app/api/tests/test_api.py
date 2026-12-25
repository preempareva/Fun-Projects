"""The HTTP layer: sessions, the CSRF header, permissions per role, uploads, the CSV checklist and the sample company."""
import pytest
from conftest import TENDER
from fastapi.testclient import TestClient

from tenderbridge import worker
from tenderbridge.main import app

H = {"X-TenderBridge": "1"}


@pytest.fixture
def client():
    from tenderbridge import main
    main._attempts.clear()  # every test signs up from the same test address
    return TestClient(app)


def signup(client, email="owner@api.sample.example"):
    r = client.post("/api/auth/signup", json={"company": "API Pumps (sample)", "city": "Pune", "name": "Owner", "email": email,
                                              "password": "long-enough-pw"}, headers=H)
    assert r.status_code == 200, r.text
    return client


def test_signup_login_and_session(client):
    signup(client)
    me = client.get("/api/me").json()
    assert me["user"]["role"] == "owner" and "pricing.approve_high" in me["can"]
    client.post("/api/auth/logout", headers=H)
    assert client.get("/api/me").status_code == 401
    bad = client.post("/api/auth/login", json={"email": "owner@api.sample.example", "password": "wrong-password"}, headers=H)
    assert bad.status_code == 401 and bad.json()["error"]["code"] == "BAD_LOGIN"
    ok = client.post("/api/auth/login", json={"email": "owner@api.sample.example", "password": "long-enough-pw"}, headers=H)
    assert ok.status_code == 200 and client.get("/api/me").status_code == 200


def test_state_changes_need_the_header(client):
    signup(client)
    r = client.post("/api/tenders", json={"title": "x", "text": "y"})
    assert r.status_code == 403 and "X-TenderBridge" in r.json()["error"]["message"]


def test_errors_have_one_shape(client):
    signup(client)
    r = client.get("/api/tenders/999")
    body = r.json()["error"]
    assert r.status_code == 404 and body["code"] == "NOT_FOUND" and body["request_id"]


def test_tender_flow_over_http_with_csv(client):
    signup(client)
    r = client.post("/api/tenders", json={"title": "Pumps (sample)", "buyer": "Sample Board", "channel": "email", "text": TENDER}, headers=H)
    assert r.status_code == 200, r.text
    tid = r.json()["id"]
    worker.drain()
    t = client.get(f"/api/tenders/{tid}").json()
    assert t["versions"][0]["status"] == "read" and len(t["requirements"]) >= 8
    assert t["next"]["risk"] in ("low", "medium", "high") and t["next"]["text"] and t["owner"] == "Owner"
    v = client.get(f"/api/tenders/{tid}/versions/1").json()
    assert v["checksum_ok"] and v["text"].startswith("SAMPLE")
    csv = client.get(f"/api/tenders/{tid}/checklist.csv")
    assert csv.status_code == 200 and csv.text.startswith("\ufeffrequirement,value") and "Bid submission deadline" in csv.text
    up = client.post("/api/tenders/upload", files={"file": ("nit.txt", TENDER.replace("SWB/2026/01", "SWB/2026/05").encode(), "text/plain")},
                     data={"title": "Uploaded (sample)", "channel": "gem"}, headers=H)
    assert up.status_code == 200 and up.json()["versions"][0]["file_name"] == "nit.txt"
    bad = client.post("/api/tenders/upload", files={"file": ("photo.jpg", b"\xff\xd8\xff", "image/jpeg")}, data={"title": "Photo"}, headers=H)
    assert bad.status_code == 422 and "OCR" in bad.json()["error"]["message"]


def test_roles_over_http(client):
    signup(client)
    made = client.post("/api/users", json={"name": "Ops", "email": "ops@api.sample.example", "role": "operations"}, headers=H).json()
    ops = TestClient(app)
    ops.post("/api/auth/login", json={"email": "ops@api.sample.example", "password": made["temporary_password"]}, headers=H)
    assert ops.get("/api/me").json()["user"]["role"] == "operations"
    assert ops.get("/api/money").status_code == 403
    assert ops.get("/api/audit").status_code == 403
    assert ops.post("/api/tenders", json={"title": "x", "text": TENDER}, headers=H).status_code == 403
    assert ops.get("/api/contracts").status_code == 200
    # deactivating signs them out at once
    client.patch(f"/api/users/{made['user']['id']}", json={"active": False, "reason": "Left"}, headers=H)
    assert ops.get("/api/me").status_code == 401


def test_vault_upload_and_expiry_over_http(client):
    signup(client)
    r = client.post("/api/vault", data={"type": "iso_9001", "title": "ISO", "expires_on": "2020-01-01"},
                    files={"file": ("iso.pdf", b"%PDF-1.4 sample", "application/pdf")}, headers=H)
    assert r.status_code == 200 and r.json()["status"]["code"] == "expired"
    v = client.get("/api/vault").json()
    assert v["documents"][0]["current"]["file_name"] == "iso.pdf"
    today = client.get("/api/today").json()
    assert today["kpis"]["expired_documents"] == 1 and any("expired" in n["title"] for n in today["needs_you"])


def test_sample_company_loads_and_tells_a_consistent_story():
    from tenderbridge.sample import load
    out = load(domain="s.sample.example")
    c = TestClient(app)
    assert c.post("/api/auth/login", json={"email": out["logins"]["anita"], "password": out["password"]}, headers=H).status_code == 200
    ts = {t["number"]: t for t in c.get("/api/tenders").json()}
    stages = sorted(t["stage"] for t in ts.values())
    assert stages == ["Bidding", "Lost", "No bid", "Reviewing", "Won"]
    pump = next(t for t in ts.values() if t["stage"] == "Bidding")
    d = c.get(f"/api/tenders/{pump['id']}").json()
    assert d["amendments"][0]["changes"] and not d["amendments"][0]["acknowledged_by"]
    assert d["pricing"]["approval_id"] is None and any(not a["formal"] for a in d["pricing"]["approvals"])
    amc = next(t for t in ts.values() if t["stage"] == "Reviewing")
    assert amc["flags"] == 1
    money = c.get("/api/money").json()
    assert money["aging"]["total"] > 0 and any(i["status"].startswith("Part paid") for i in money["invoices"])
    contract = c.get(f"/api/contracts/{c.get('/api/contracts').json()[0]['id']}").json()
    assert any(x["acceptance"] == "verbal" for x in contract["deliveries"]) and contract["changes"][0]["status"] == "Pending approval"
    today = c.get("/api/today").json()
    assert len(today["needs_you"]) >= 8
    ins = c.get("/api/insights").json()
    assert ins["win_rate"] == 50 and ins["funnel"][0]["n"] == 5
    # research round: deposits, MSME interest, invoices that name their shipment, a bid score per live tender, the calendar file
    dep = money["deposits"]
    lost = next(r for r in dep["rows"] if r["kind"] == "emd" and r["title"].startswith("Sluice"))
    assert lost["amount"] == 40000 and lost["overdue"] and lost["state"] == "Refund due: bid lost 50 days ago"
    assert dep["refund_due"] == 40000 and any(n["title"].startswith("EMD refund due: Sluice") for n in today["needs_you"])
    assert all(r["inferred"] is False for r in money["msme"]["rows"]) and money["msme"]["bank_rate_pct"] == 5.5
    assert all(i["shipments"] for i in money["invoices"])
    assert pump["score"]["score"] > amc["score"]["score"] and d["bid_score"]["factors"][1]["key"] == "fit"
    ics = c.get("/api/calendar.ics")
    assert ics.status_code == 200 and ics.text.startswith("BEGIN:VCALENDAR\r\n") and ics.text.count("BEGIN:VEVENT") >= 3
    k = TestClient(app)
    k.post("/api/auth/login", json={"email": out["logins"]["kulkarni"], "password": out["password"]}, headers=H)
    seen = k.get("/api/tenders").json()
    assert [t["id"] for t in seen] == [pump["id"]]
    kd = k.get(f"/api/tenders/{pump['id']}").json()
    assert "pricing" not in kd and kd["eligibility"] is None and kd["bid_score"] is None and seen[0]["score"] is None
    assert k.get("/api/money").status_code == 403
