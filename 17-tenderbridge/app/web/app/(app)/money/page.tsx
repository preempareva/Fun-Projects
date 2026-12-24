"use client";
import { useCallback, useEffect, useState } from "react";
import { Aging, api, inr, Invoice } from "@/lib/api";
import { InvoiceTable } from "@/lib/invoices";
import { Empty, Help } from "@/lib/shell";

export default function Money() {
  const [d, setD] = useState<{ aging: Aging; invoices: Invoice[] } | null>(null);
  const [all, setAll] = useState(false);
  const load = useCallback(() => api.get<{ aging: Aging; invoices: Invoice[] }>("/money").then(setD), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <p className="muted">Loading…</p>;
  const open = d.invoices.filter((i) => i.balance > 0 && !i.closed_reason);
  return (
    <>
      <h1>Money to collect</h1>
      <Help id="money" title="How payments are matched">
        Record each payment against its invoice with the UTR or cheque number from the bank statement. Part payments, UPI and TDS are fine; a payment
        larger than the balance is refused so it is not booked to the wrong invoice. A short payment you will not chase can be closed with a reason.
      </Help>
      <div className="grid kpis">
        {Object.entries(d.aging.buckets).map(([k, v]) => <div key={k} className={"card kpi" + (k === "Over 90 days" && v ? " hot" : "")}><b>{inr(v)}</b><small>{k}</small></div>)}
      </div>
      <div className="card">
        <div className="row spread">
          <h2>{all ? "All invoices" : `Open invoices (${open.length})`}</h2>
          <button className="small" onClick={() => setAll(!all)}>{all ? "Show open only" : "Show all"}</button>
        </div>
        {(all ? d.invoices : open).length ? <InvoiceTable rows={all ? d.invoices : open} onDone={load} /> : <Empty>Nothing to collect.</Empty>}
      </div>
    </>
  );
}
