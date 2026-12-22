"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, OrderSummary, statusClass } from "@/lib/api";

const STATUSES = ["", "Draft", "Needs Review", "Confirmed", "Backordered", "Allocated", "Picking", "Packed", "Dispatched", "Delivered", "On Hold", "Closed", "Cancelled"];

export default function OrdersPage() {
  const [rows, setRows] = useState<OrderSummary[] | null>(null);
  const [status, setStatus] = useState("");
  const [q, setQ] = useState("");
  const [err, setErr] = useState("");
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (status) p.set("status", status);
      if (q.trim()) p.set("q", q.trim());
      api.get<OrderSummary[]>(`/orders?${p}`).then(setRows).catch((e) => setErr(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [status, q]);
  return (
    <>
      <div className="row spread"><h1>Orders</h1><Link className="btn" href="/orders/new">New order</Link></div>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <div className="field" style={{ maxWidth: 220 }}><label htmlFor="st">Status</label>
          <select id="st" value={status} onChange={(e) => setStatus(e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s || "All"}</option>)}</select></div>
        <div className="field" style={{ maxWidth: 300 }}><label htmlFor="q">Order or PO number</label><input id="q" value={q} onChange={(e) => setQ(e.target.value)} /></div>
      </div>
      {err && <p className="err">{err}</p>}
      <div className="card table-wrap">
        <table className="tbl">
          <thead><tr><th>Order</th><th>Customer</th><th>PO</th><th>Status</th><th className="num">Value</th><th>Due</th><th>Certainty</th></tr></thead>
          <tbody>
            {rows?.map((o) => (
              <tr key={o.id}>
                <td><Link href={`/orders/${o.id}`}>{o.number}</Link></td><td>{o.customer}</td><td className="mono">{o.po_number}</td>
                <td><span className={`pill ${statusClass(o.status)}`}>{o.status}</span></td><td className="num">{o.total_text}</td>
                <td>{o.due_date ?? ""}</td><td className="small muted">{o.certainty}</td>
              </tr>
            ))}
            {rows && !rows.length && <tr><td colSpan={7} className="muted">No orders match.</td></tr>}
            {!rows && <tr><td colSpan={7} className="muted">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
