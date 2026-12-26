"""After the award: contract, milestones, shipments, acceptance, change requests, invoices,
payments (part payments, UPI, TDS) and receivables aging."""
from decimal import Decimal

from sqlalchemy import select

from ..context import Ctx
from ..errors import blocked, conflict, invalid, not_found
from ..extraction.rules import money
from ..models import Approval, ChangeRequest, Contract, Delivery, Invoice, Milestone, Payment, Tender
from . import tenders as T
from . import workspace as W
from .common import add_days, clean, day, dec, now, today

ACCEPT = {"pending": "Awaiting acceptance", "verbal": "Verbal acceptance (unverified)", "certified": "Accepted in writing", "rejected": "Rejected"}
INV_CHANNELS = {"portal": "Buyer portal", "email": "Email", "physical": "Physical copy"}
PAY_MODES = ("NEFT", "RTGS", "UPI", "Cheque", "Adjustment")


def get(ctx: Ctx, contract_id: int) -> Contract:
    ctx.require("contract.view")
    c = ctx.db.get(Contract, contract_id)
    if not c:
        raise not_found("Contract")
    return c


def create(ctx: Ctx, number: str, value: object, tender_id: int | None = None, title: str = "", buyer: str = "",
           starts_on: object = None, ends_on: object = None, po_qty: object = None) -> Contract:
    ctx.require("contract.edit")
    t = T.get(ctx, tender_id) if tender_id else None
    if t and t.stage != "Won":
        raise blocked("Only a won tender becomes a contract")
    v = dec(value, "Order value")
    if not clean(number) or v <= 0:
        raise invalid("Enter the contract or PO number and its value")
    c = Contract(company_id=ctx.company_id, tender_id=t.id if t else None, number=clean(number, 80), title=clean(title, 200) or (t.title if t else ""),
                 buyer=clean(buyer, 200) or (t.buyer if t else ""), value=v, base_value=v, starts_on=day(starts_on) or today(), ends_on=day(ends_on), differences=[],
                 po_qty=dec(po_qty, "Order quantity") if po_qty not in (None, "") else None)
    if not c.title:
        raise invalid("Give the contract a title")
    if t:
        appr = ctx.db.get(Approval, t.price_approval_id) if t.price_approval_id else None
        quote = float(appr.quote) if appr else W.tender_sheet(ctx, t)["quote"]
        diffs = []
        if quote and abs(quote - float(v)) / quote > 0.005:
            diffs.append(f"Order value {money(float(v))} differs from our approved quote {money(quote)}.")
        scope = sum(float((r.value or {}).get("qty") or 0) for r in T.active_reqs(ctx, t) if r.key.startswith("scope_") and isinstance(r.value, dict))
        if po_qty not in (None, "") and scope and float(po_qty) != scope:
            diffs.append(f"Order quantity {po_qty} differs from the tender quantity {scope:g}.")
        c.differences = diffs
    ctx.db.add(c)
    ctx.db.flush()
    ctx.audit("contract.create", "contract", c.id, f"{c.number}, {money(float(v))}" + (f"; needs review: {' '.join(c.differences)}" if c.differences else ""))
    return c


def ack_differences(ctx: Ctx, contract_id: int, note: str) -> Contract:
    ctx.require("contract.approve_change")
    c = get(ctx, contract_id)
    if not clean(note):
        raise invalid("Note what was agreed about the difference")
    c.diff_ack = {"by": ctx.user_name, "at": now().isoformat(timespec="seconds"), "note": clean(note)}
    ctx.audit("contract.diff_ack", "contract", c.id, clean(note))
    return c


def add_milestone(ctx: Ctx, contract_id: int, title: str, due: object, kind: str = "milestone") -> Milestone:
    ctx.require("contract.edit")
    c = get(ctx, contract_id)
    if not clean(title):
        raise invalid("A milestone needs a name")
    m = Milestone(company_id=ctx.company_id, contract_id=c.id, title=clean(title, 200), due=day(due, "Due", True), kind=kind if kind in ("milestone", "obligation") else "milestone")
    ctx.db.add(m)
    ctx.db.flush()
    ctx.audit("contract.milestone", "contract", c.id, f"{m.title} by {m.due}")
    return m


def complete_milestone(ctx: Ctx, milestone_id: int, note: str = "") -> Milestone:
    ctx.require("contract.edit")
    m = ctx.db.get(Milestone, milestone_id)
    if not m:
        raise not_found("Milestone")
    if m.done_at:
        raise conflict("ALREADY", "Already done")
    m.done_at, m.note = now(), clean(note)
    ctx.audit("contract.milestone_done", "contract", m.contract_id, m.title + (f" ({clean(note)})" if note else ""))
    return m


def milestone_state(m: Milestone) -> str:
    if m.done_at:
        return "Done"
    if m.due < today():
        return "Overdue"
    return "At risk" if (m.due - today()).days <= 7 else "Pending"


def add_delivery(ctx: Ctx, contract_id: int, qty: object, dispatched_on: object, transport_doc: str) -> Delivery:
    ctx.require("contract.edit")
    c = get(ctx, contract_id)
    q = dec(qty, "Quantity")
    if q <= 0:
        raise invalid("A shipment needs a quantity")
    if not clean(transport_doc):
        raise invalid("Enter the LR, e-way bill or courier number: it proves dispatch")
    n = len(ctx.db.scalars(select(Delivery.id).where(Delivery.contract_id == c.id)).all()) + 1
    d = Delivery(company_id=ctx.company_id, contract_id=c.id, shipment=n, qty=q, dispatched_on=day(dispatched_on, "Dispatch date", True), transport_doc=clean(transport_doc, 200))
    ctx.db.add(d)
    ctx.db.flush()
    ctx.audit("delivery.dispatch", "contract", c.id, f"Shipment {n}: {q}, {d.transport_doc}")
    return d


def record_receipt(ctx: Ctx, delivery_id: int, received_on: object, received_by: str = "") -> Delivery:
    ctx.require("contract.edit")
    d = ctx.db.get(Delivery, delivery_id)
    if not d:
        raise not_found("Shipment")
    d.received_on, d.received_by = day(received_on, "Received on", True), clean(received_by, 120)
    ctx.audit("delivery.receipt", "contract", d.contract_id, f"Shipment {d.shipment} received {d.received_on}")
    return d


def set_acceptance(ctx: Ctx, delivery_id: int, status: str, who: str = "", certificate: str = "", note: str = "") -> Delivery:
    """Verbal acceptance is logged as unverified with a follow-up; only a certificate makes it written."""
    ctx.require("contract.edit")
    d = ctx.db.get(Delivery, delivery_id)
    if not d:
        raise not_found("Shipment")
    if status not in ACCEPT:
        raise invalid("status is pending, verbal, certified or rejected")
    if status == "certified" and not clean(certificate):
        raise invalid("Enter the inspection or acceptance certificate number")
    if status == "verbal" and not clean(who):
        raise invalid("Who said it was accepted, and when?")
    d.acceptance = status
    # the MSME payment clock starts at acceptance; never before the goods arrived
    d.accepted_on = max(today(), d.received_on) if status in ("certified", "verbal") and d.received_on else today() if status in ("certified", "verbal") else None
    d.acceptance_note = clean(note) + (("; " if note else "") + f"said by {clean(who)}" if who else "")
    if status == "certified":
        d.certificate, d.follow_up = clean(certificate, 120), ""
    if status == "verbal":
        d.follow_up = f"Get the written acceptance certificate from {clean(who)}"
    ctx.audit("delivery.acceptance", "contract", d.contract_id, f"Shipment {d.shipment}: {ACCEPT[status]}" + (f" {d.certificate}" if d.certificate else ""))
    return d


def raise_change(ctx: Ctx, contract_id: int, description: str, via: str, participants: str = "", value_change: object = 0, days_change: int = 0) -> ChangeRequest:
    ctx.require("contract.edit")
    c = get(ctx, contract_id)
    if not clean(description):
        raise invalid("Describe the change")
    if via not in ("phone", "meeting", "email", "letter"):
        raise invalid("via is phone, meeting, email or letter")
    if via in ("phone", "meeting") and not clean(participants):
        raise invalid("Who was on the call or in the meeting?")
    ch = ChangeRequest(company_id=ctx.company_id, contract_id=c.id, description=clean(description, 2000), via=via, participants=clean(participants, 300),
                       value_change=dec(value_change or 0, "Value change", None), days_change=int(days_change or 0))
    ctx.db.add(ch)
    ctx.db.flush()
    ctx.audit("change.raise", "contract", c.id, f"{ch.description} (via {via}{', ' + ch.participants if ch.participants else ''})")
    return ch


def decide_change(ctx: Ctx, change_id: int, approve: bool) -> ChangeRequest:
    """Only an approved change order moves the contract value or dates."""
    ctx.require("contract.approve_change")
    ch = ctx.db.get(ChangeRequest, change_id)
    if not ch:
        raise not_found("Change request")
    if ch.status != "Pending approval":
        raise conflict("BAD_MOVE", f"Already {ch.status.lower()}")
    c = get(ctx, ch.contract_id)
    ch.status, ch.decided_by, ch.decided_at = ("Approved" if approve else "Rejected"), ctx.user_name, now()
    if approve:
        c.value = c.value + ch.value_change
        if ch.days_change and c.ends_on:
            c.ends_on = add_days(c.ends_on, ch.days_change)
    ctx.audit(f"change.{'approve' if approve else 'reject'}", "contract", c.id, ch.description + (f"; value now {money(float(c.value))}" if approve else ""))
    return ch


# ---------- invoices and payments ----------

def add_invoice(ctx: Ctx, contract_id: int, number: str, invoice_date: object, amount: object, channel: str, channel_ref: str = "", credit_days: int = 30,
                delivery_ids: list[int] | None = None) -> Invoice:
    """delivery_ids: the shipments this invoice bills. The MSME 45-day clock and the "biggest blocker" use this link."""
    ctx.require("money.edit")
    c = get(ctx, contract_id)
    amt = dec(amount, "Amount")
    if not clean(number) or amt <= 0:
        raise invalid("An invoice needs a number and an amount")
    if channel not in INV_CHANNELS:
        raise invalid("How was it sent: portal, email or physical copy?")
    if ctx.db.scalars(select(Invoice.id).where(Invoice.number == clean(number, 60))).first():
        raise conflict("DUPLICATE", f"Invoice {number} is already recorded")
    by_id = {d.id: d for d in ctx.db.scalars(select(Delivery).where(Delivery.contract_id == c.id)).all()}
    wanted = [int(x) for x in (delivery_ids or [])]
    foreign = [x for x in wanted if x not in by_id]
    if foreign:
        raise invalid("Pick shipments of this contract only")
    linked = [by_id[x] for x in dict.fromkeys(wanted)]
    evidence = ("Acceptance certificates on file" if linked and all(d.acceptance == "certified" for d in linked) else
                "Acceptance only verbal: certificate pending" if any(d.acceptance == "verbal" for d in linked) else
                "Acceptance pending" if linked else "No shipment linked")
    d0 = day(invoice_date, "Invoice date", True)
    i = Invoice(company_id=ctx.company_id, contract_id=c.id, number=clean(number, 60), invoice_date=d0, due=add_days(d0, int(credit_days or 30)), amount=amt,
                channel=channel, channel_ref=clean(channel_ref, 200), evidence=evidence, delivery_ids=[d.id for d in linked])
    ctx.db.add(i)
    ctx.db.flush()
    ctx.audit("invoice.add", "contract", c.id, f"{i.number} {money(float(amt))} via {INV_CHANNELS[channel]}"
              + (f" for shipment {', '.join(str(d.shipment) for d in linked)}" if linked else "; no shipment linked"))
    return i


def set_po_qty(ctx: Ctx, contract_id: int, qty: object, note: str = "") -> Contract:
    """Record the quantity on the order (older contracts often lack it). A mismatch with the tender goes to the owner again."""
    ctx.require("contract.edit")
    c = get(ctx, contract_id)
    q = dec(qty, "Order quantity")
    if q <= 0:
        raise invalid("Enter the quantity on the purchase order")
    before = c.po_qty
    c.po_qty = q
    diffs = [d for d in (c.differences or []) if not d.startswith("Order quantity ")]
    t = ctx.db.get(Tender, c.tender_id) if c.tender_id else None
    scope = sum(float((r.value or {}).get("qty") or 0) for r in T.active_reqs(ctx, t) if r.key.startswith("scope_") and isinstance(r.value, dict)) if t else 0
    if scope and float(q) != scope:
        diffs.append(f"Order quantity {float(q):g} differs from the tender quantity {scope:g}.")
        c.diff_ack = None
    c.differences = diffs
    ctx.audit("contract.po_qty", "contract", c.id, f"Order quantity {f'{float(before):g} to ' if before else ''}{float(q):g}" + (f" ({clean(note)})" if clean(note) else ""))
    return c


def record_deposit_return(ctx: Ctx, kind: str, ref: int, returned_on: object, note: str = "") -> None:
    """The buyer gave back the EMD (kind "emd", ref = tender id) or the performance guarantee (kind "pbg", ref = contract id)."""
    ctx.require("money.edit")
    d0 = day(returned_on, "Returned on", True)
    rec = {"date": d0.isoformat(), "ref": clean(note, 200), "by": ctx.user_name, "at": now().isoformat(timespec="seconds")}
    if kind == "emd":
        t = T.get(ctx, ref, lock=True)
        if t.emd_refund:
            raise conflict("DUPLICATE", f"Already recorded as returned on {t.emd_refund['date']}")
        t.emd_refund = rec
        ctx.audit("deposit.emd_returned", "tender", t.number, f"EMD {money(float((t.pricing or {}).get('emd_amount') or 0))} returned on {rec['date']}" + (f" ({rec['ref']})" if rec["ref"] else ""))
    elif kind == "pbg":
        c = get(ctx, ref)
        if c.pbg_return:
            raise conflict("DUPLICATE", f"Already recorded as returned on {c.pbg_return['date']}")
        c.pbg_return = rec
        ctx.audit("deposit.pbg_returned", "contract", c.id, f"Performance guarantee returned on {rec['date']}" + (f" ({rec['ref']})" if rec["ref"] else ""))
    else:
        raise invalid("kind is emd or pbg")


def payments(ctx: Ctx, invoice_id: int) -> list[Payment]:
    return list(ctx.db.scalars(select(Payment).where(Payment.invoice_id == invoice_id).order_by(Payment.id)).all())


def invoice_state(ctx: Ctx, i: Invoice) -> dict:
    ps = payments(ctx, i.id)
    # a reversal row (reverses_id set) repeats the original's figures and counts as minus them
    paid = sum(((-p.amount if p.reverses_id else p.amount) for p in ps), Decimal(0))
    deducted = sum(((-(p.tds + p.other)) if p.reverses_id else p.tds + p.other for p in ps), Decimal(0))
    balance = i.amount - paid - deducted
    status = "Paid" if balance <= 0 else "Short paid (disputed)" if i.closed_reason else "Part paid" if paid + deducted > 0 else "Unpaid"
    overdue = (today() - i.due).days if balance > 0 else 0
    if status not in ("Paid",) and overdue > 0 and not i.closed_reason:
        status += ", overdue"
    return {"paid": float(paid), "deducted": float(deducted), "balance": float(balance), "status": status, "overdue_days": max(0, overdue)}


def add_payment(ctx: Ctx, invoice_id: int, amount: object, mode: str, utr: str = "", paid_on: object = None, tds: object = 0, other: object = 0, note: str = "") -> Payment:
    ctx.require("money.edit")
    i = ctx.db.get(Invoice, invoice_id, with_for_update=True, populate_existing=True)  # two receipts at once must not both fit the balance
    if not i:
        raise not_found("Invoice")
    amt, t, o = dec(amount or 0, "Amount"), dec(tds or 0, "TDS"), dec(other or 0, "Other deduction")
    if amt + t + o <= 0:
        raise invalid("Enter the amount received and any deductions")
    if mode not in PAY_MODES:
        raise invalid("How was it paid: NEFT, RTGS, UPI, Cheque or Adjustment?")
    if mode != "Adjustment" and amt > 0 and not clean(utr):
        raise invalid("Enter the UTR or cheque number from the bank statement: it is the proof of payment")
    if i.closed_reason:
        raise conflict("CLOSED", f"{i.number} was closed as short paid")
    st = invoice_state(ctx, i)
    if float(amt + t + o) > st["balance"] + 0.5:
        raise invalid(f"That is {money(float(amt + t + o) - st['balance'])} more than the balance of {money(st['balance'])}. Check the invoice it belongs to.")
    p = Payment(company_id=ctx.company_id, invoice_id=i.id, amount=amt, tds=t, other=o, paid_on=day(paid_on) or today(), mode=mode, utr=clean(utr, 80),
                note=clean(note), by_name=ctx.user_name)
    ctx.db.add(p)
    ctx.db.flush()
    ctx.audit("payment.add", "contract", i.contract_id, f"{i.number}: {money(float(amt))} {mode}{' ' + p.utr if p.utr else ''}"
              + (f", TDS {money(float(t))}" if t else "") + f"; balance {money(invoice_state(ctx, i)['balance'])}")
    return p


def reverse_payment(ctx: Ctx, payment_id: int, reason: str) -> Payment:
    """Undo a payment entered by mistake. payments is append-only, so a reversal row is added that cancels it."""
    ctx.require("money.edit")
    orig = ctx.db.get(Payment, payment_id)
    if not orig:
        raise not_found("Payment")
    i = ctx.db.get(Invoice, orig.invoice_id, with_for_update=True, populate_existing=True)
    if orig.reverses_id:
        raise conflict("BAD_MOVE", "This entry is itself a reversal")
    if ctx.db.scalars(select(Payment.id).where(Payment.reverses_id == orig.id)).first():
        raise conflict("DUPLICATE", "This payment was already reversed")
    if not clean(reason):
        raise invalid("Say why the payment is being reversed")
    p = Payment(company_id=ctx.company_id, invoice_id=orig.invoice_id, amount=orig.amount, tds=orig.tds, other=orig.other, paid_on=today(),
                mode=orig.mode, utr=orig.utr, note=f"Reversal: {clean(reason)}", by_name=ctx.user_name, reverses_id=orig.id)
    ctx.db.add(p)
    ctx.db.flush()
    ctx.audit("payment.reverse", "contract", i.contract_id, f"{i.number}: reversed {money(float(orig.amount))} {orig.mode}{' ' + orig.utr if orig.utr else ''}"
              f" ({clean(reason)}); balance {money(invoice_state(ctx, i)['balance'])}")
    return p


def close_short(ctx: Ctx, invoice_id: int, reason: str) -> Invoice:
    ctx.require("money.edit")
    i = ctx.db.get(Invoice, invoice_id)
    if not i:
        raise not_found("Invoice")
    if not clean(reason):
        raise invalid("Why is it short?")
    st = invoice_state(ctx, i)
    if st["balance"] <= 0:
        raise conflict("PAID", "This invoice is fully paid")
    i.closed_reason, i.shortfall = clean(reason), Decimal(str(st["balance"]))
    ctx.audit("invoice.short", "contract", i.contract_id, f"{i.number} short by {money(st['balance'])}: {clean(reason)}")
    return i


def aging(ctx: Ctx) -> dict:
    ctx.require("money.view")
    buckets = {"Not yet due": 0.0, "1-30 days": 0.0, "31-60 days": 0.0, "61-90 days": 0.0, "Over 90 days": 0.0}
    rows = []
    for i in ctx.db.scalars(select(Invoice)).all():
        st = invoice_state(ctx, i)
        if st["balance"] <= 0 or i.closed_reason:
            continue
        late = (today() - i.due).days
        b = "Not yet due" if late <= 0 else "1-30 days" if late <= 30 else "31-60 days" if late <= 60 else "61-90 days" if late <= 90 else "Over 90 days"
        buckets[b] += st["balance"]
        rows.append({"invoice_id": i.id, "invoice": i.number, "contract_id": i.contract_id, "due": i.due.isoformat(), "balance": st["balance"], "bucket": b, "days_late": max(0, late)})
    return {"buckets": buckets, "rows": sorted(rows, key=lambda r: -r["days_late"]), "total": sum(r["balance"] for r in rows)}
