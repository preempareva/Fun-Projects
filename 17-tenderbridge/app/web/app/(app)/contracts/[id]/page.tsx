"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, ContractDetail, dayText, inr } from "@/lib/api";
import { InvoiceTable } from "@/lib/invoices";
import { Empty, LoadState, useAction, useMe } from "@/lib/shell";

export default function ContractPage() {
  const { id } = useParams<{ id: string }>();
  const { can } = useMe();
  const [c, setC] = useState<ContractDetail | null>(null);
  const a = useAction();
  const [err, setErr] = useState("");
  const load = useCallback(() => api.get<ContractDetail>(`/contracts/${id}`).then(setC).catch((e) => setErr(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  const [ms, setMs] = useState({ title: "", due: "" });
  const [dl, setDl] = useState({ qty: "", dispatched_on: "", transport_doc: "" });
  const [ch, setCh] = useState({ description: "", via: "phone", participants: "", value_change: "", days_change: "" });
  const [inv, setInv] = useState({ number: "", invoice_date: "", amount: "", channel: "portal", channel_ref: "", credit_days: "30" });
  const [ack, setAck] = useState("");
  const [picked, setPicked] = useState<number[] | null>(null);
  if (!c) return <LoadState err={err} />;
  // received shipments no invoice names yet are ticked by default
  const billed = new Set((c.invoices ?? []).flatMap((i) => i.delivery_ids ?? []));
  const suggested = c.deliveries.filter((d) => d.received_on && !billed.has(d.id)).map((d) => d.id);
  const post = (path: string, body: unknown) => a.run(async () => setC(await api.post<ContractDetail>(path, body)));
  const edit = can("contract.edit");
  const s = c.summary;
  return (
    <>
      <h1 style={{ marginBottom: ".2rem" }}>{c.number}</h1>
      <p className="muted small">{c.title} · {c.buyer}{c.tender_id ? <> · <Link href={`/tenders/${c.tender_id}`}>from the tender</Link></> : null}</p>
      <div className="factstrip">
        <div><span>Value now</span><b>{inr(c.value)}</b>{c.value !== c.base_value ? <span>was {inr(c.base_value)}</span> : null}</div>
        {s.invoiced !== undefined && <div><span>Invoiced</span><b>{inr(s.invoiced)}</b>{s.not_invoiced ? <span>{inr(s.not_invoiced)} not invoiced yet</span> : null}</div>}
        {s.received !== undefined && <div><span>Received</span><b>{inr(s.received)}</b><span>{s.collected_pct}% of the value{s.deducted ? `, ${inr(s.deducted)} deducted (TDS etc.)` : ""}</span></div>}
        {s.outstanding !== undefined && <div><span>Outstanding</span><b className={s.outstanding ? "late" : ""}>{inr(s.outstanding)}</b>{s.shortfall ? <span>{inr(s.shortfall)} closed short</span> : null}</div>}
        <div><span>Delivered</span><b>{s.delivered_pct != null ? `${s.delivered_pct}%` : s.delivered}</b>
          <span>{s.ordered ? `${s.delivered} of ${s.ordered}` : "order quantity not recorded"}{s.accepted_pct != null ? `; ${s.accepted_pct}% accepted in writing` : ""}</span>
          {!s.ordered && edit && <button className="small" onClick={() => {
            const q = prompt("Quantity on the purchase order");
            if (q) post(`/contracts/${c.id}/po-qty`, { qty: q, note: "" });
          }}>Record it</button>}</div>
        <div><span>Dates</span><b>{dayText(c.starts_on)}</b><span>to {dayText(c.ends_on) || "not set"}</span></div>
      </div>
      {s.pending > 0 && (
        <div className="flag-warn">
          <b>{s.pending} change request{s.pending > 1 ? "s" : ""} waiting for the owner.</b> If approved, the contract value goes {s.pending_value >= 0 ? "up" : "down"} by {inr(Math.abs(s.pending_value))} ({s.pending_value >= 0 ? "+" : "-"}{Math.abs(s.pending_pct)}%) to {inr(s.value_if_approved)}{s.pending_days ? ` and the end date moves by ${s.pending_days} days` : ""}. Until then, do not supply the extra scope.
        </div>
      )}
      {c.differences.length > 0 && (
        <div className={c.diff_ack ? "note" : "flag-bad"}>
          <b>The order differs from the tender:</b> {c.differences.join(" ")}
          {c.diff_ack ? <div>Reviewed by {c.diff_ack.by}: {c.diff_ack.note}</div> : can("contract.approve_change") && (
            <div className="row" style={{ marginTop: ".4rem" }}>
              <input className="grow" aria-label="What was agreed" placeholder="What was agreed with the buyer?" value={ack} onChange={(e) => setAck(e.target.value)} />
              <button onClick={() => post(`/contracts/${c.id}/ack`, { note: ack })}>Mark reviewed</button>
            </div>
          )}
        </div>
      )}
      <p className="err" role="alert">{a.error}</p>
      <div className="grid two">
        <div className="card">
          <h2>Milestones</h2>
          {c.milestones.length ? <ul className="timeline">{c.milestones.map((m) => (
            <li key={m.id} className="row spread"><span><b>{m.title}</b> · due {dayText(m.due)}{m.note ? <span className="small muted"> · {m.note}</span> : null}</span>
              <span className="row"><span className={"pill " + (m.state === "Done" ? "good" : m.state === "Overdue" ? "bad" : m.state === "At risk" ? "warn" : "")}>{m.state}</span>
                {edit && !m.done_at && <button className="small" onClick={() => post(`/milestones/${m.id}/done`, { note: "" })}>Done</button>}</span></li>
          ))}</ul> : <Empty>No milestones yet.</Empty>}
          {edit && <form className="row" style={{ marginTop: ".5rem" }} onSubmit={(e) => { e.preventDefault(); post(`/contracts/${c.id}/milestones`, ms); setMs({ title: "", due: "" }); }}>
            <input aria-label="Milestone" placeholder="Milestone" required className="grow" value={ms.title} onChange={(e) => setMs({ ...ms, title: e.target.value })} />
            <input aria-label="Due" type="date" required style={{ width: 160 }} value={ms.due} onChange={(e) => setMs({ ...ms, due: e.target.value })} />
            <button>Add</button>
          </form>}
        </div>
        <div className="card">
          <h2>Shipments and acceptance</h2>
          {c.deliveries.length ? <ul className="timeline">{c.deliveries.map((d) => (
            <li key={d.id}>
              <b>Shipment {d.shipment}</b>: {d.qty} dispatched {dayText(d.dispatched_on)} ({d.transport_doc}){d.received_on ? `, received ${dayText(d.received_on)}${d.received_by ? ` by ${d.received_by}` : ""}` : ""}
              <div><span className={"pill " + (d.acceptance === "certified" ? "good" : d.acceptance === "verbal" ? "warn" : d.acceptance === "rejected" ? "bad" : "")}>{d.acceptance_label}</span> {d.certificate}{d.accepted_on && d.acceptance === "certified" ? <span className="small muted"> · accepted {dayText(d.accepted_on)}</span> : null}{d.follow_up ? <span className="warn small"> · {d.follow_up}</span> : null}</div>
              {edit && d.acceptance !== "certified" && (
                <div className="row" style={{ marginTop: ".3rem" }}>
                  {!d.received_on && <button className="small" onClick={() => { const by = prompt("Who received it?") ?? ""; post(`/deliveries/${d.id}/receipt`, { received_on: new Date().toISOString().slice(0, 10), received_by: by }); }}>Received today</button>}
                  <button className="small" onClick={() => { const cert = prompt("Acceptance / inspection certificate number"); if (cert) post(`/deliveries/${d.id}/acceptance`, { status: "certified", certificate: cert }); }}>Certificate received</button>
                  {d.acceptance === "pending" && <button className="small" onClick={() => { const who = prompt("Who said it was accepted, and how (phone, visit)?"); if (who) post(`/deliveries/${d.id}/acceptance`, { status: "verbal", who }); }}>Accepted verbally</button>}
                </div>
              )}
            </li>
          ))}</ul> : <Empty>No shipments yet.</Empty>}
          {edit && <form className="row" style={{ marginTop: ".5rem" }} onSubmit={(e) => { e.preventDefault(); post(`/contracts/${c.id}/deliveries`, dl); setDl({ qty: "", dispatched_on: "", transport_doc: "" }); }}>
            <input aria-label="Quantity" placeholder="Qty" required inputMode="decimal" style={{ width: 80 }} value={dl.qty} onChange={(e) => setDl({ ...dl, qty: e.target.value })} />
            <input aria-label="Dispatched on" type="date" required style={{ width: 160 }} value={dl.dispatched_on} onChange={(e) => setDl({ ...dl, dispatched_on: e.target.value })} />
            <input aria-label="LR / e-way bill" placeholder="LR / e-way bill no." required className="grow" value={dl.transport_doc} onChange={(e) => setDl({ ...dl, transport_doc: e.target.value })} />
            <button>Record shipment</button>
          </form>}
        </div>
      </div>
      <div className="card" style={{ marginTop: "1rem" }}>
        <h2>Change requests</h2>
        {c.changes.length ? <ul className="timeline">{c.changes.map((x) => (
          <li key={x.id} className="row spread"><span>{x.description} <span className="small muted">(via {x.via}{x.participants ? `, ${x.participants}` : ""}; {x.value_change ? inr(x.value_change) : "no value change"}{x.days_change ? `, ${x.days_change} days` : ""})</span></span>
            <span className="row"><span className={"pill " + (x.status === "Approved" ? "good" : x.status === "Rejected" ? "bad" : "warn")}>{x.status}</span>
              {x.status === "Pending approval" && can("contract.approve_change") && <><button className="small" onClick={() => post(`/changes/${x.id}/decide`, { approve: true })}>Approve</button><button className="small" onClick={() => post(`/changes/${x.id}/decide`, { approve: false })}>Reject</button></>}</span></li>
        ))}</ul> : <p className="muted small">None.</p>}
        {edit && <details className="more"><summary>Record a change the buyer asked for</summary>
          <form onSubmit={(e) => { e.preventDefault(); post(`/contracts/${c.id}/changes`, { ...ch, value_change: ch.value_change || "0", days_change: Number(ch.days_change || 0) }); }} style={{ marginTop: ".5rem" }}>
            <div className="field"><label htmlFor="cd">What changed</label><input id="cd" required value={ch.description} onChange={(e) => setCh({ ...ch, description: e.target.value })} /></div>
            <div className="row">
              <div className="field"><label htmlFor="cv">How it was asked</label><select id="cv" value={ch.via} onChange={(e) => setCh({ ...ch, via: e.target.value })}><option value="phone">Phone</option><option value="meeting">Meeting</option><option value="email">Email</option><option value="letter">Letter</option></select></div>
              <div className="field"><label htmlFor="cp">Who was there</label><input id="cp" value={ch.participants} onChange={(e) => setCh({ ...ch, participants: e.target.value })} /></div>
              <div className="field"><label htmlFor="cx">Value change (₹)</label><input id="cx" inputMode="decimal" value={ch.value_change} onChange={(e) => setCh({ ...ch, value_change: e.target.value })} /></div>
              <div className="field"><label htmlFor="cy">Extra days</label><input id="cy" type="number" value={ch.days_change} onChange={(e) => setCh({ ...ch, days_change: e.target.value })} /></div>
            </div>
            <button>Save (needs owner approval)</button>
          </form></details>}
      </div>
      {c.invoices && (
        <div className="card" style={{ marginTop: "1rem" }}>
          <h2>Invoices</h2>
          {c.invoices.length ? <InvoiceTable rows={c.invoices} onDone={load} /> : <p className="muted small">No invoices yet.</p>}
          {can("money.edit") && <details className="more"><summary>Add an invoice</summary>
            <form className="row" style={{ marginTop: ".5rem" }} onSubmit={(e) => { e.preventDefault(); post(`/contracts/${c.id}/invoices`, { ...inv, credit_days: Number(inv.credit_days), delivery_ids: picked ?? suggested }); setPicked(null); }}>
              <div className="field"><label htmlFor="in">Invoice no.</label><input id="in" required value={inv.number} onChange={(e) => setInv({ ...inv, number: e.target.value })} /></div>
              <div className="field"><label htmlFor="idt">Date</label><input id="idt" type="date" required value={inv.invoice_date} onChange={(e) => setInv({ ...inv, invoice_date: e.target.value })} /></div>
              <div className="field"><label htmlFor="ia">Amount (₹)</label><input id="ia" required inputMode="decimal" value={inv.amount} onChange={(e) => setInv({ ...inv, amount: e.target.value })} /></div>
              <div className="field"><label htmlFor="ic">Sent by</label><select id="ic" value={inv.channel} onChange={(e) => setInv({ ...inv, channel: e.target.value })}><option value="portal">Buyer portal</option><option value="email">Email</option><option value="physical">Physical copy</option></select></div>
              <div className="field"><label htmlFor="ir">Proof (portal ref, email date…)</label><input id="ir" value={inv.channel_ref} onChange={(e) => setInv({ ...inv, channel_ref: e.target.value })} /></div>
              <div className="field" style={{ maxWidth: 120 }}><label htmlFor="icd">Credit days</label><input id="icd" type="number" value={inv.credit_days} onChange={(e) => setInv({ ...inv, credit_days: e.target.value })} /></div>
              <fieldset className="checks">
                <legend>Shipments this invoice bills</legend>
                {c.deliveries.length ? c.deliveries.map((d) => {
                  const on = (picked ?? suggested).includes(d.id);
                  return (
                    <label key={d.id} className="check-opt">
                      <input type="checkbox" checked={on} onChange={() => { const cur = picked ?? suggested; setPicked(on ? cur.filter((x) => x !== d.id) : [...cur, d.id]); }} />
                      Shipment {d.shipment}: {d.qty} on {dayText(d.dispatched_on)}{d.received_on ? "" : " (not received yet)"}{billed.has(d.id) ? " (already invoiced)" : ""}
                    </label>
                  );
                }) : <span className="muted small">No shipments recorded. The 45-day MSME clock then runs from the invoice date.</span>}
              </fieldset>
              <button>Add invoice</button>
            </form></details>}
        </div>
      )}
    </>
  );
}
