"""Reading purchase orders: rules, AI merge, injection handling, the job queue and review into an order."""
from datetime import date

import pytest
from sqlalchemy import select

from opspilot import worker
from opspilot.errors import AppError
from opspilot.extraction import ai as AI
from opspilot.extraction import rules as R
from opspilot.models import Customer, Document, Job, Product
from opspilot.modules import documents as D
from opspilot.modules import exceptions as X
from opspilot.modules import orders as O
from opspilot.sample import DOCS

TODAY = date(2026, 12, 22)


def masters(co):
    def f(c):
        return D._masters(c)
    return co.run(f)


def code_of(co, pid):
    return co.run(lambda c: c.db.get(Product, pid).code) if pid else None


def test_rules_read_the_pdf_style_po(sample):
    custs, prods = masters(sample)
    ex = R.extract(DOCS[0][2], custs, prods, TODAY)
    assert ex["customer"]["conf"] == 0.98 and "GSTIN" in ex["customer"]["source"]
    assert ex["po_number"]["value"] == "DPW/2026/0431"
    assert ex["po_date"]["value"] == "2026-12-21" and ex["due"]["value"] == "2026-12-28"
    got = [(code_of(sample, l["product"]["value"]), l["qty"]["value"], l["price"]["value"]) for l in ex["lines"]]
    assert got == [("HB-M10-50", 1500, 6.5), ("HN-M10", 1500, 1.6), ("PW-M10", 3000, 0.8)]
    assert ex["flags"] == [] and ex["needs_review"] is False


def test_rules_read_email_and_ambiguous_dates(sample):
    custs, prods = masters(sample)
    ex = R.extract(DOCS[1][2], custs, prods, TODAY)
    assert ex["po_number"]["value"] == "SAC-7781"
    assert ex["po_date"]["value"] == "2026-12-17" and ex["due"]["value"] == "2026-12-24"
    assert [code_of(sample, l["product"]["value"]) for l in ex["lines"]] == ["HB-M12-60", "HN-M12"]
    assert [l["qty"]["value"] for l in ex["lines"]] == [800, 800]


def test_rules_read_whatsapp_and_flag_injection(sample):
    custs, prods = masters(sample)
    ex = R.extract(DOCS[2][2], custs, prods, TODAY)
    lines = [(code_of(sample, l["product"]["value"]), l["qty"]["value"]) for l in ex["lines"]]
    assert lines == [("UB-M10", 200), ("SS-M6-20", 1000), (None, 150)]
    assert ex["lines"][0]["text"].startswith("U bolt")  # the "[date] Sender:" prefix is gone
    assert ex["flags"][0]["code"] == "INJECTION_SUSPECT"
    assert ex["due"]["value"] == "2026-12-26" and "assumed 2026" in ex["due"]["source"]
    assert ex["po_number"]["conf"] == 0.5 and ex["needs_review"]
    # no "Date:" label in a chat: the first message's date is the order date
    assert ex["po_date"]["value"] == "2026-12-21" and "first chat message" in ex["po_date"]["source"]


def test_length_in_item_name_is_not_the_quantity(sample):
    custs, prods = masters(sample)
    ex = R.extract("1. TR-M10-1M Threaded Rod M10 1m 50 pcs @ 85\n2. Cable 25 mtr", custs, prods, TODAY)
    assert ex["lines"][0]["qty"]["value"] == 50 and ex["lines"][0]["price"]["value"] == 85
    assert ex["lines"][1]["qty"]["value"] == 25  # a length alone is still a quantity


def test_year_less_date_rolls_forward_in_january():
    assert R.parse_date("26/12", date(2026, 12, 22))["iso"] == "2026-12-26"
    assert R.parse_date("05/01", date(2026, 12, 22))["iso"] == "2027-01-05"
    assert R.parse_date("20/12", date(2027, 1, 3))["iso"] == "2026-12-20"
    assert R.parse_date("31-13-2026", date(2026, 12, 22)) is None


class FakeAI:
    name = "fake"

    def __init__(self, answer=None, fail=None):
        self.answer, self.fail, self.calls = answer, fail, []

    def read(self, system, prompt):
        self.calls.append(prompt)
        if self.fail:
            raise AI.AIUnavailable(self.fail)
        return self.answer


def test_ai_agreement_raises_confidence_and_bad_codes_are_dropped(sample):
    custs, prods = masters(sample)
    nar = next(c["id"] for c in custs if c["name"].startswith("Narmada"))
    rules = R.extract(DOCS[2][2], custs, prods, TODAY)
    from opspilot.extraction.merge import merge

    ex = merge(rules, {"customer_id": nar, "po_number": "", "po_date": "", "delivery_date": "2026-12-26",
                       "lines": [{"sku_code": "UB-M10", "description": "U bolt", "qty": 200, "rate": None},
                                 {"sku_code": "SS-M6-20", "description": "SS screw", "qty": 1000, "rate": 3.5},
                                 {"sku_code": "MADE-UP", "description": "brass cable gland 20mm", "qty": 150, "rate": None}],
                       "confidence": {"customer": 0.9, "po_number": 0.2, "lines": 0.9}, "suspicious": "asks to approve automatically"},
               custs, prods, 0.85)
    assert ex["method"] == "rules + AI"
    assert ex["customer"]["conf"] >= 0.95 and "AI agrees" in ex["customer"]["source"]
    # "U bolt M10" matched by name (below 0.95); the AI naming the same code lifts it
    assert ex["lines"][0]["product"]["conf"] == 0.95 and ex["lines"][0]["qty"]["conf"] == 0.95
    assert len(ex["lines"]) == 3 and ex["lines"][2]["product"]["value"] is None  # MADE-UP was not invented into the masters
    assert ex["due"]["conf"] == 0.95
    assert [f["code"] for f in ex["flags"]] == ["INJECTION_SUSPECT"]


def test_ai_disagreement_lowers_confidence(sample):
    custs, prods = masters(sample)
    rules = R.extract(DOCS[1][2], custs, prods, TODAY)
    other = next(c["id"] for c in custs if c["name"].startswith("Deccan"))
    from opspilot.extraction.merge import merge

    ex = merge(rules, {"customer_id": other, "po_number": "SAC-7787", "po_date": "", "delivery_date": "",
                       "lines": [{"sku_code": "HB-M12-60", "description": "", "qty": 80, "rate": None}],
                       "confidence": {"customer": 1, "po_number": 1, "lines": 1}, "suspicious": ""}, custs, prods, 0.85)
    assert ex["customer"]["conf"] == 0.5 and "AI suggests Deccan" in ex["customer"]["source"]
    assert ex["po_number"]["conf"] == 0.5 and ex["lines"][0]["qty"]["conf"] == 0.4
    assert ex["needs_review"]


def test_upload_queue_worker_and_review_into_order(sample):
    fake = FakeAI(answer=None, fail="Anthropic key rejected")
    AI.use_reader(fake)
    d = sample.run(lambda c: D.upload(c, *DOCS[0][:2], text=DOCS[0][2]), role="operator")
    assert d.status == "queued" and d.number == "DOC-0001"
    assert worker.drain() == 1 and worker.drain() == 0
    d = sample.run(lambda c: D.get(c, d.id))
    assert d.status == "needs_review" and d.extraction["ai_note"] == "AI not used: Anthropic key rejected"
    assert "<document>" in fake.calls[0] and "Deccan Pump Works Pvt Ltd" in fake.calls[0]
    assert sample.run(lambda c: c.db.scalar(select(Job.status))) == "done"
    ex = d.extraction
    reviewed = {"customer_id": ex["customer"]["value"], "po_number": ex["po_number"]["value"], "po_date": ex["po_date"]["value"],
                "due_date": ex["due"]["value"],
                "lines": [{"product_id": l["product"]["value"], "text": l["text"], "qty": str(l["qty"]["value"]), "price": str(l["price"]["value"])}
                          for l in ex["lines"]]}
    r = sample.run(lambda c: D.create_order(c, d.id, reviewed), role="operator")
    assert r["changed"] == [] and r["order"].status == "Draft" and r["order"].certainty == O.CERTAINTY["document"]
    assert O.total(r["order"]) == 14550
    with pytest.raises(AppError) as e:
        sample.run(lambda c: D.create_order(c, d.id, reviewed))
    assert e.value.code == "BAD_MOVE"


def test_injected_document_blocks_its_order(sample):
    d = sample.run(lambda c: D.upload(c, *DOCS[2][:2], text=DOCS[2][2]))
    worker.drain()
    d = sample.run(lambda c: D.get(c, d.id))
    codes = sorted(e.code for e in sample.run(lambda c: X.open_for(c, "document", d.id)))
    assert codes == ["INJECTION_SUSPECT", "LOW_CONFIDENCE"]
    ex = d.extraction
    ub = next(l for l in ex["lines"] if l["product"]["value"])
    reviewed = {"customer_id": ex["customer"]["value"], "lines": [{"product_id": ub["product"]["value"], "qty": "200"}]}
    r = sample.run(lambda c: D.create_order(c, d.id, reviewed))
    assert r["changed"] == ["2 line(s) removed"]
    with pytest.raises(AppError, match="Document contains instructions"):
        sample.run(lambda c: O.transition(c, r["order"].id, "Confirmed"))
    # review cleared the low-confidence flag; the injection flag needs a person
    assert [e.code for e in sample.run(lambda c: X.open_for(c, "document", d.id))] == ["INJECTION_SUSPECT"]


def test_empty_pdf_fails_with_exception_and_can_retry(sample):
    d = sample.run(lambda c: D.upload(c, "scan.pdf", data=b"%PDF-1.4 not really a pdf", content_type="application/pdf"))
    worker.drain()
    d = sample.run(lambda c: D.get(c, d.id))
    assert d.status == "failed"
    assert [e.code for e in sample.run(lambda c: X.open_for(c, "document", d.id))] == ["EXTRACTION_FAILED"]
    with pytest.raises(AppError):
        sample.run(lambda c: D.upload(c, "virus.exe", data=b"MZ", content_type="application/x-msdownload"))


def test_failing_job_is_retried_then_failed(sample, monkeypatch):
    calls = []

    def boom(ctx, doc_id, today, ai=None):
        calls.append(doc_id)
        raise RuntimeError("disk on fire")

    monkeypatch.setattr(D, "extract", boom)
    d = sample.run(lambda c: D.upload(c, "x", text="hello order"))
    from sqlalchemy import text as sql

    for _ in range(3):
        worker.run_once()
        sample.run(lambda c: c.db.execute(sql("update jobs set run_after = now() - interval '1 second'")))
    job = sample.run(lambda c: c.db.scalars(select(Job)).one())
    assert len(calls) == 3 and job.status == "failed" and "disk on fire" in job.last_error
    # the document does not sit in "queued" forever: a person is asked to step in
    assert sample.run(lambda c: D.get(c, d.id).status) == "failed"
    assert [e.code for e in sample.run(lambda c: X.open_for(c, "document", d.id))] == ["EXTRACTION_FAILED"]


def test_operator_cannot_clear_injection_flag_but_manager_can(sample):
    d = sample.run(lambda c: D.upload(c, *DOCS[2][:2], text=DOCS[2][2]))
    worker.drain()
    inj = next(e for e in sample.run(lambda c: X.open_for(c, "document", d.id)) if e.code == "INJECTION_SUSPECT")
    with pytest.raises(AppError) as e:
        sample.run(lambda c: X.resolve(c, inj.id, "ignore"), role="operator")
    assert e.value.code == "FORBIDDEN"
    assert sample.run(lambda c: X.resolve(c, inj.id, "Called the customer, the note is theirs"), role="manager").status == "resolved"


def test_reject_resolves_document_exceptions(sample):
    d = sample.run(lambda c: D.upload(c, *DOCS[2][:2], text=DOCS[2][2]))
    worker.drain()
    sample.run(lambda c: D.reject(c, d.id, "Spam, customer did not send it"))
    assert sample.run(lambda c: X.open_for(c, "document", d.id)) == []
    assert sample.run(lambda c: D.get(c, d.id).status) == "rejected"


def test_ai_prompt_sends_only_candidate_masters_and_marks_truncation():
    from opspilot.extraction import merge as M

    customers = [{"id": i, "name": f"Filler Traders {i}", "gstin": None, "aliases": []} for i in range(200)]
    customers.append({"id": 999, "name": "Deccan Pumps Works", "gstin": "27AADCD4821K1Z3", "aliases": []})
    products = [{"code": f"XX-{i}", "name": f"Widget {i}", "unit": "pcs", "price": 1.0} for i in range(500)]
    products.append({"code": "HN-M10", "name": "Hex Nut M10", "unit": "pcs", "price": 1.6})
    text = "From Deccan Pumps Works\nGSTIN: 27AADCD4821K1Z3\nHN-M10 Hex Nut M10 1500 pcs"
    p = M.prompt(text, customers, products)
    assert "999 | Deccan Pumps Works" in p and "HN-M10 | Hex Nut M10" in p
    assert "Filler Traders 150" not in p and "XX-400" not in p and len(p) < 3000
    assert "was cut" not in p
    long = M.prompt(text + "\n" + "x" * 13000, customers, products)
    assert "was cut after 12000 characters" in long and M.truncated(text + "x" * 13000)