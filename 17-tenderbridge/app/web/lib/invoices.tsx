"use client";
import { useState } from "react";
import { api, dayText, inr, Invoice } from "./api";
import { useAction, useMe } from "./shell";

export function InvoiceTable({ rows, onDone }: { rows: Invoice[]; onDone: () => void }) {
  const { can } = useMe();
  const a = useAction();
  const [pay, setPay] = useState<{ id: number; amount: string; mode: string; utr: string; tds: string } | null>(null);
  return (
    <div className="table-wrap">
      <table className="tbl stack">
        <thead><tr><th>Invoice</th><th>Due</th><th className="num">Amount</th><th className="num">Received</th><th className="num">Balance</th><th>Status</th><th></th></tr></thead>
        <tbody>{rows.map((i) => (
          <tr key={i.id}>
            <td data-l="Invoice"><b>{i.number}</b>{i.contract ? <div className="small muted">{i.contract} · {i.buyer}</div> : null}<div className="small muted">{i.channel_label}{i.channel_ref ? `: ${i.channel_ref}` : ""} · {i.evidence}{i.shipments?.length ? ` · for shipment ${i.shipments.join(", ")}` : ""}</div></td>
            <td data-l="Due">{dayText(i.due)}</td>
            <td data-l="Amount" className="num">{inr(i.amount)}</td>
            <td data-l="Received" className="num">{inr(i.paid)}{i.deducted ? <div className="small muted">+{inr(i.deducted)} TDS/deductions</div> : null}</td>
            <td data-l="Balance" className="num">{inr(i.balance)}</td>
            <td data-l="Status"><span className={"pill " + (i.status === "Paid" ? "good" : i.status.includes("overdue") ? "bad" : "warn")}>{i.status}{i.overdue_days ? ` ${i.overdue_days}d` : ""}</span>
              {i.payments.map((p) => <div key={p.id} className="small muted">{inr(p.amount)} {p.mode} {p.utr} · {dayText(p.paid_on)}</div>)}</td>
            <td data-l="">{can("money.edit") && i.balance > 0 && !i.closed_reason && <>
              <button className="small" onClick={() => setPay({ id: i.id, amount: String(i.balance), mode: "NEFT", utr: "", tds: "0" })}>Record payment</button>
              <button className="small" onClick={() => { const r = prompt("Why is it short? (e.g. buyer deducted LD)"); if (r) a.run(async () => { await api.post(`/invoices/${i.id}/close-short`, { reason: r }); onDone(); }); }}>Close as short</button>
            </>}
              {pay?.id === i.id && (
                <div style={{ marginTop: ".3rem" }}>
                  <input aria-label="Amount received" inputMode="decimal" value={pay.amount} onChange={(e) => setPay({ ...pay, amount: e.target.value })} />
                  <select aria-label="Mode" value={pay.mode} onChange={(e) => setPay({ ...pay, mode: e.target.value })}>{["NEFT", "RTGS", "UPI", "Cheque", "Adjustment"].map((m) => <option key={m}>{m}</option>)}</select>
                  <input aria-label="UTR or cheque number" placeholder="UTR / cheque no." value={pay.utr} onChange={(e) => setPay({ ...pay, utr: e.target.value })} />
                  <input aria-label="TDS deducted" placeholder="TDS deducted" inputMode="decimal" value={pay.tds} onChange={(e) => setPay({ ...pay, tds: e.target.value })} />
                  <button className="small primary" onClick={() => a.run(async () => { await api.post(`/invoices/${i.id}/payments`, pay); setPay(null); onDone(); })}>Save</button>
                </div>
              )}
            </td>
          </tr>
        ))}</tbody>
      </table>
      <p className="err" role="alert">{a.error}</p>
    </div>
  );
}
