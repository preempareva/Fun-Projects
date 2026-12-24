"""Row-level security between companies, the consultant's narrow view, revocation, and the append-only audit log."""
import pytest
from conftest import Company
from sqlalchemy import select, text
from test_tenders import good_profile, new_tender

from tenderbridge.errors import AppError
from tenderbridge.models import AuditEntry, Contract, Invoice, Tender, TenderVersion, User, VaultDocument
from tenderbridge.modules import auth as A
from tenderbridge.modules import contracts as K
from tenderbridge.modules import tenders as T
from tenderbridge.modules import workspace as W


@pytest.fixture
def two(company):
    return company, Company("Other Works", "b@other.sample.example")


def test_companies_never_see_each_other(two):
    a, b = two
    good_profile(a)
    tid = new_tender(a)
    a.run(lambda c: K.create(c, "PO-A", 1000, title="A contract", buyer="Sample"), "operations")
    assert b.run(lambda c: c.db.scalars(select(Tender)).all()) == []
    assert b.run(lambda c: c.db.scalars(select(VaultDocument)).all()) == []
    assert b.run(lambda c: c.db.scalars(select(Contract)).all()) == []
    assert b.run(lambda c: c.db.scalars(select(TenderVersion)).all()) == []
    assert all(e.company_id == b.id for e in b.run(lambda c: c.db.scalars(select(AuditEntry)).all()))
    assert b.run(lambda c: len(c.db.scalars(select(User)).all())) == 5
    with pytest.raises(AppError) as e:
        b.run(lambda c: T.get(c, tid))
    assert e.value.code == "NOT_FOUND"


def test_rls_blocks_writing_into_another_company(two):
    a, b = two
    tid = new_tender(a)

    def sneak(c):
        c.db.execute(text("update tenders set title = 'hacked' where id = :i"), {"i": tid})
    b.run(sneak)  # matches no rows under row-level security
    assert a.run(lambda c: T.get(c, tid).title) == "Pump sets (sample)"
    with pytest.raises(Exception):
        b.run(lambda c: c.db.execute(text("insert into tender_access (company_id, tender_id, user_id) values (:c, :t, :u)"),
                                     {"c": a.id, "t": tid, "u": b.ids["owner"]}))


def test_consultant_sees_only_shared_tenders_and_no_money(company):
    good_profile(company)
    t1 = new_tender(company)
    t2 = new_tender(company, title="Second (sample)", body=__import__("conftest").TENDER.replace("SWB/2026/01", "SWB/2026/09"))
    company.run(lambda c: T.decide(c, t1, "bid", "Core"), "bid_manager")
    company.run(lambda c: W.add_line(c, t1, "Pump", 1, 100, "written"), "finance")
    ct = company.run(lambda c: K.create(c, "PO-1", 1000, title="C", buyer="S").id, "operations")
    company.run(lambda c: K.add_invoice(c, ct, "INV-1", "2026-01-01", 1000, "email"), "finance")
    assert company.run(lambda c: len(c.db.scalars(select(Tender)).all()), "consultant") == 0
    company.run(lambda c: A.share_tender(c, t1, company.ids["consultant"]))

    def look(c):
        from tenderbridge.models import PriceLine, Requirement, Task, VaultVersion
        return {"tenders": [t.id for t in c.db.scalars(select(Tender)).all()],
                "reqs": {r.tender_id for r in c.db.scalars(select(Requirement)).all()},
                "tasks": len(c.db.scalars(select(Task)).all()),
                "lines": c.db.scalars(select(PriceLine)).all(), "vault": c.db.scalars(select(VaultVersion)).all(),
                "contracts": c.db.scalars(select(Contract)).all(), "invoices": c.db.scalars(select(Invoice)).all(),
                "audit": c.db.scalars(select(AuditEntry)).all()}
    v = company.run(look, "consultant")
    assert v["tenders"] == [t1] and v["reqs"] == {t1} and v["tasks"] > 0
    assert v["lines"] == [] and v["vault"] == [] and v["contracts"] == [] and v["invoices"] == [] and v["audit"] == []
    with pytest.raises(AppError):
        company.run(lambda c: T.get(c, t2), "consultant")
    with pytest.raises(AppError) as e:
        company.run(lambda c: W.add_line(c, t1, "x", 1, 1), "consultant")
    assert e.value.code == "FORBIDDEN"
    # a consultant can still correct a requirement on the shared tender, and that is audited
    rid = company.run(lambda c: T.active_reqs(c, T.get(c, t1))[0].id, "consultant")
    company.run(lambda c: T.review(c, rid, "confirm", note="Checked against the PDF"), "consultant")
    assert company.run(lambda c: c.db.scalars(select(AuditEntry).where(AuditEntry.role == "consultant")).first()) is not None


def test_revoking_a_consultant_is_immediate_and_keeps_the_audit(company):
    good_profile(company)
    tid = new_tender(company)
    company.run(lambda c: T.decide(c, tid, "bid", "Core"), "bid_manager")
    company.run(lambda c: A.share_tender(c, tid, company.ids["consultant"]))
    k = company.run(lambda c: next(k for k in T.tasks(c, T.get(c, tid)) if k.req_key == "no_blacklist"))
    company.run(lambda c: W.assign_task(c, k.id, company.ids["consultant"]), "bid_manager")
    company.run(lambda c: W.move_task(c, k.id, "In progress", "Drafting"), "consultant")
    tv = company.run(lambda c: c.db.get(User, company.ids["consultant"]).token_version)
    u = company.run(lambda c: A.update_user(c, company.ids["consultant"], active=False, reason="Engagement ended"))
    assert not u.active and u.revoked_at and u.token_version == tv + 1 and u.revoked_reason == "Engagement ended"
    assert company.run(lambda c: len(c.db.scalars(select(Tender)).all()), "consultant") == 0  # access row closed too
    owner = company.run(lambda c: c.db.get(type(k), k.id).owner_id)
    assert owner == company.run(lambda c: T.get(c, tid).owner_id)
    acts = company.run(lambda c: [a.action for a in c.db.scalars(select(AuditEntry).where(AuditEntry.user_id == company.ids["consultant"])).all()])
    assert "task.move" in acts


def test_last_owner_cannot_be_removed(company):
    with pytest.raises(AppError) as e:
        company.run(lambda c: A.update_user(c, company.ids["owner"], active=False))
    assert e.value.code == "LAST_OWNER"


def test_audit_log_is_append_only(company):
    new_tender(company)
    with pytest.raises(Exception, match="append-only|permission denied"):
        company.run(lambda c: c.db.execute(text("update audit_log set detail = 'x'")))
    with pytest.raises(Exception, match="append-only|permission denied"):
        company.run(lambda c: c.db.execute(text("delete from audit_log")))
    assert company.run(lambda c: len(c.db.scalars(select(AuditEntry)).all())) > 0


def test_approvals_and_vault_versions_are_append_only(company):
    good_profile(company)
    for table in ("approvals", "vault_versions", "submissions", "task_evidence"):
        with pytest.raises(Exception):
            company.run(lambda c: c.db.execute(text(f"delete from {table}")))
