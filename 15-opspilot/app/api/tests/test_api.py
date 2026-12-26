"""The HTTP layer: sessions, the header check, the error shape and isolation through the API."""
import pytest
from fastapi.testclient import TestClient

from opspilot.main import _attempts, app

H = {"X-OpsPilot": "1"}


@pytest.fixture
def client():
    _attempts.clear()
    with TestClient(app) as c:
        yield c


def signup(c: TestClient, company="Shakti", email="owner@shakti.example"):
    r = c.post("/api/auth/signup", json={"company": company, "name": "Meera", "email": email, "password": "long-enough-pw"}, headers=H)
    assert r.status_code == 200, r.text
    return r


def test_signup_me_logout(client):
    assert client.get("/api/me").json()["error"]["code"] == "UNAUTHENTICATED"
    signup(client)
    me = client.get("/api/me").json()
    assert me["user"]["role"] == "owner" and me["company"]["approval_limit"] == "200000" and "users.manage" in me["can"]
    client.post("/api/auth/logout", headers=H)
    assert client.get("/api/me").status_code == 401


def test_header_required_for_changes(client):
    r = client.post("/api/auth/login", json={"email": "x@y.example", "password": "whatever-123"})
    assert r.status_code == 403 and r.json()["error"]["message"] == "Missing X-OpsPilot header"


def test_error_shape_and_request_id(client):
    signup(client)
    r = client.post("/api/customers", json={"name": "Bad", "gstin": "NOTAGSTIN"}, headers={**H, "X-Request-Id": "abc123"})
    body = r.json()
    assert r.status_code == 422 and body["error"]["code"] == "INVALID" and "not a valid GSTIN" in body["error"]["message"]
    assert body["error"]["request_id"] == "abc123" and r.headers["x-request-id"] == "abc123"
    r = client.post("/api/orders", json={"customer_id": "x"}, headers=H)
    assert r.status_code == 422 and r.json()["error"]["details"]


def test_wrong_password_and_duplicate_email(client):
    signup(client)
    client.post("/api/auth/logout", headers=H)
    r = client.post("/api/auth/login", json={"email": "owner@shakti.example", "password": "wrong-password"}, headers=H)
    assert r.status_code == 401 and r.json()["error"]["code"] == "BAD_LOGIN"
    r = client.post("/api/auth/signup", json={"company": "X", "name": "Y", "email": "OWNER@shakti.example", "password": "long-enough-pw"}, headers=H)
    # neutral: the message must not confirm that the email has an account
    msg = r.json()["error"]["message"]
    assert r.status_code == 422 and "exists" not in msg and "already" not in msg.split("If you")[0]
    assert client.post("/api/auth/login", json={"email": "owner@shakti.example", "password": "long-enough-pw"}, headers=H).status_code == 200


def test_login_throttle(client):
    for _ in range(10):
        client.post("/api/auth/login", json={"email": "a@b.example", "password": "nope-nope-nope"}, headers=H)
    r = client.post("/api/auth/login", json={"email": "a@b.example", "password": "nope-nope-nope"}, headers=H)
    assert r.status_code == 429


def test_login_throttle_ignores_spoofed_forwarded_for(client):
    # a new made-up X-Forwarded-For on every try must not reset the counter
    for i in range(10):
        client.post("/api/auth/login", json={"email": "s@b.example", "password": "nope-nope-nope"},
                    headers={**H, "X-Forwarded-For": f"10.0.0.{i}"})
    r = client.post("/api/auth/login", json={"email": "s@b.example", "password": "nope-nope-nope"},
                    headers={**H, "X-Forwarded-For": "10.9.9.9"})
    assert r.status_code == 429


def test_client_ip_uses_only_the_proxy_hop():
    from types import SimpleNamespace
    from opspilot.main import _client_ip
    req = lambda peer, fwd: SimpleNamespace(client=SimpleNamespace(host=peer), headers={"x-forwarded-for": fwd})
    # behind the local web proxy: the right-most hop is the one the proxy wrote
    assert _client_ip(req("127.0.0.1", "6.6.6.6, 203.0.113.7")) == "203.0.113.7"
    # from anywhere else the header is ignored
    assert _client_ip(req("198.51.100.2", "6.6.6.6")) == "198.51.100.2"


def test_edit_customer_and_product_with_audit_and_duplicate_warning(client):
    signup(client)
    a = client.post("/api/customers", json={"name": "Bharat Engineering", "city": "Rajkot"}, headers=H).json()
    # exact same name (case and spacing aside) is a 409 the UI shows; "add anyway" goes through
    r = client.post("/api/customers", json={"name": "bharat  engineering"}, headers=H)
    assert r.status_code == 409 and r.json()["error"]["code"] == "DUPLICATE_NAME"
    assert client.post("/api/customers", json={"name": "bharat engineering", "allow_duplicate_name": True}, headers=H).status_code == 200
    r = client.patch(f"/api/customers/{a['id']}", json={"gstin": "27AAACA1111A1Z1", "credit_days": 45, "aliases": ["BEW"]}, headers=H)
    assert r.status_code == 200 and r.json()["credit_days"] == 45 and r.json()["gstin"] == "27AAACA1111A1Z1"
    b = client.post("/api/customers", json={"name": "Other Co"}, headers=H).json()
    assert client.patch(f"/api/customers/{b['id']}", json={"gstin": "27AAACA1111A1Z1"}, headers=H).status_code == 422
    client.post("/api/import/products", json={"csv": "code,name,price,reorder\nGR-10,Grinder Disc,40,50"}, headers=H)
    pid = client.get("/api/products").json()[0]["id"]
    r = client.patch(f"/api/products/{pid}", json={"price": "42.5", "reorder_level": "80", "name": "Grinder Disc 4in"}, headers=H)
    assert r.status_code == 200 and r.json()["price"] == "42.5" and r.json()["name"] == "Grinder Disc 4in"
    audit = [x for x in client.get("/api/audit", headers=H).json() if x["action"] in ("customer.edit", "product.edit")]
    assert len(audit) == 2 and any("price: 40 -> 42.5" in x["detail"] for x in audit) and any("credit_days: 0 -> 45" in x["detail"] for x in audit)


def test_upload_checks_magic_bytes(client):
    signup(client)
    up = lambda name, data, ct: client.post("/api/documents/upload", files={"file": (name, data, ct)}, headers=H)
    assert up("po.pdf", b"MZ\x90\x00 fake", "application/pdf").status_code == 422
    assert up("po.png", b"%PDF-1.4", "image/png").status_code == 422
    assert up("po.txt", b"Order\x00\x01binary", "text/plain").status_code == 422
    assert up("po.txt", "PO 12\nHex Nut M10 100 pcs".encode(), "text/plain").status_code == 200
    assert up("po.jpg", b"\xff\xd8\xff\xe0" + b"0" * 20, "image/jpeg").status_code == 200


def test_logout_revokes_the_token(client):
    from opspilot.main import COOKIE
    signup(client)
    old = client.cookies.get(COOKIE)
    assert old and client.get("/api/me", headers=H).status_code == 200
    client.post("/api/auth/logout", headers=H)
    client.cookies.clear()
    client.cookies.set(COOKIE, old)
    assert client.get("/api/me", headers=H).status_code == 401


def test_login_throttle_counts_failures_per_email_only(client):
    signup(client)
    client.post("/api/auth/logout", headers=H)
    good = {"email": "owner@shakti.example", "password": "long-enough-pw"}
    for _ in range(12):  # successful logins never count towards the limit
        assert client.post("/api/auth/login", json=good, headers=H).status_code == 200
    for _ in range(10):
        client.post("/api/auth/login", json={"email": "someone@else.example", "password": "guess-guess"}, headers=H)
    # a stranger hammering another address does not lock this user out
    assert client.post("/api/auth/login", json=good, headers=H).status_code == 200


def test_other_company_ids_return_404(client):
    signup(client)
    cust = client.post("/api/customers", json={"name": "Deccan"}, headers=H).json()
    prod = client.post("/api/products", json={"code": "HB-1", "name": "Bolt", "price": "6.5"}, headers=H).json()
    order = client.post("/api/orders", json={"customer_id": cust["id"], "lines": [{"product_id": prod["id"], "qty": "10"}]}, headers=H).json()["order"]
    assert order["total"] == "65" and order["number"] == "SO-0001"
    client.post("/api/auth/logout", headers=H)
    signup(client, "Rival", "boss@rival.example")
    assert client.get(f"/api/orders/{order['id']}").status_code == 404
    assert client.get("/api/orders").json() == []
    r = client.post(f"/api/orders/{order['id']}/move", json={"to": "Confirmed"}, headers=H)
    assert r.status_code == 404
    # using the other company's product on our own order is refused too
    mine = client.post("/api/customers", json={"name": "Mine"}, headers=H).json()
    r = client.post("/api/orders", json={"customer_id": mine["id"], "lines": [{"product_id": prod["id"], "qty": "1"}]}, headers=H)
    assert r.status_code == 422


def test_deactivated_user_is_signed_out_at_once(client):
    signup(client)
    added = client.post("/api/users", json={"name": "Sana", "email": "sana@shakti.example", "role": "operator"}, headers=H).json()
    temp = added["temporary_password"]
    other = TestClient(app)
    assert other.post("/api/auth/login", json={"email": "sana@shakti.example", "password": temp}, headers=H).status_code == 200
    assert other.get("/api/me").json()["user"]["role"] == "operator"
    assert other.get("/api/users").status_code == 403
    client.patch(f"/api/users/{added['user']['id']}", json={"active": False}, headers=H)
    assert other.get("/api/me").status_code == 401
    r = client.patch("/api/users/1", json={"role": "operator"}, headers=H)
    assert r.json()["error"]["code"] == "LAST_OWNER"


def test_paste_and_review_flow_over_http(client):
    from opspilot import worker
    from opspilot.sample import DOCS

    signup(client)
    client.post("/api/import/customers", json={"csv": "name,gstin,city\nDeccan Pump Works Pvt Ltd,27AADCD4821K1Z3,Pune"}, headers=H)
    r = client.post("/api/import/products", json={"csv": "code,name,price,reorder\nHB-M10-50,Hex Bolt M10 x 50,6.5,10\nHN-M10,Hex Nut M10,1.6,10\nPW-M10,Plain Washer M10,0.8,10\nbad,,,"}, headers=H)
    assert r.json()["added"] == 3 and len(r.json()["skipped"]) == 1
    client.post("/api/import/stock", json={"csv": "code,qty\nHB-M10-50,6200\nHN-M10,9000\nPW-M10,12000"}, headers=H)
    d = client.post("/api/documents/paste", json={"name": DOCS[0][0], "kind": "email", "text": DOCS[0][2]}, headers=H).json()
    worker.drain()
    doc = client.get(f"/api/documents/{d['id']}").json()
    ex = doc["extraction"]
    assert doc["status"] == "needs_review" and len(ex["lines"]) == 3
    body = {"customer_id": ex["customer"]["value"], "po_number": ex["po_number"]["value"], "po_date": ex["po_date"]["value"],
            "due_date": ex["due"]["value"], "lines": [{"product_id": l["product"]["value"], "qty": str(l["qty"]["value"]),
                                                       "price": str(l["price"]["value"])} for l in ex["lines"]]}
    o = client.post(f"/api/documents/{d['id']}/order", json=body, headers=H).json()["order"]
    for step in ["Confirmed", "Allocated"]:
        r = client.post(f"/api/orders/{o['id']}/move", json={"to": step}, headers=H)
        assert r.status_code == 200, r.text
    stock = {p["code"]: p for p in client.get("/api/products").json()}
    assert stock["HB-M10-50"]["reserved"] == "1500" and stock["HB-M10-50"]["available"] == "4700"
    today = client.get("/api/today").json()
    assert today["kpis"]["open_orders"] == 1 and today["kpis"]["documents_waiting"] == 0
    audit = client.get("/api/audit").json()
    assert any(a["action"] == "doc.review" for a in audit)
