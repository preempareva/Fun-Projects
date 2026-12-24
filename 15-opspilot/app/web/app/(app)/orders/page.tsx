"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, OrderSummary, statusClass } from "@/lib/api";
import { DueCell } from "@/lib/due";

const STATUSES = ["", "Draft", "Needs Review", "Confirmed", "Backordered", "Allocated", "Picking", "Packed", "Dispatched", "Delivered", "On Hold", "Closed", "Cancelled"];

function Orders() {
  // the Today tiles and quick find link here with ?status=, ?due= or ?q= already set
  const sp = useSearchParams();
  const [rows, setRows] = useState<OrderSummary[] | null>(null);
  const [status, setStatus] = useState(sp.get("status") ?? "");
  const [due, setDue] = useState(sp.get("due") ?? "");
  const [q, setQ] = useState(sp.get("q") ?? "");
  const [err, setErr] = useState("");
  useEffect(() => { setStatus(sp.get("status") ?? ""); setDue(sp.get("due") ?? ""); setQ(sp.get("q") ?? ""); }, [sp]);
  useEffect(() => {
    const t = setTimeout(() => {
      const p = new URLSearchParams();
      if (status) p.set("status", status);
      if (due) p.set("due", due);
      if (q.trim()) p.set("q", q.trim());
      api.get<OrderSummary[]>(`/orders?${p}`).then(setRows).catch((e) => setErr(e.message));
    }, 200);
    return () => clearTimeout(t);
  }, [status, due, q]);
  const filtered = !!(status || due || q.trim());
  return (
    <>
      <div className="row spread"><h1>Orders</h1><Link className="btn" href="/orders/new">New order <kbd>N</kbd></Link></div>
      <div className="row" style={{ marginBottom: "1rem" }}>
        <div className="field" style={{ maxWidth: 220 }}><label htmlFor="st">Status</label>
          <select id="st" value={status} onChange={(e) => setStatus(e.target.value)}>{STATUSES.map((s) => <option key={s} value={s}>{s || "All"}</option>)}</select></div>
        <div className="field" style={{ maxWidth: 240 }}><label htmlFor="due">Promised date</label>
          <select id="due" value={due} onChange={(e) => setDue(e.target.value)}>
            <option value="">Any</option><option value="late">Late (date passed, not dispatched)</option><option value="soon">Due in the next 2 days</option>
          </select></div>
        <div className="field" style={{ maxWidth: 300 }}><label htmlFor="q">Order, PO or customer</label><input id="q" value={q} onChange={(e) => setQ(e.target.value)} /></div>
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
                <td><DueCell o={o} /></td><td className="small muted">{o.certainty}</td>
              </tr>
            ))}
            {rows && !rows.length && (
              <tr><td colSpan={7} className="muted">
                {due === "late" ? "Nothing is past its promised date." : due === "soon" ? "Nothing is due in the next 2 days." : filtered ? "No orders match." : "No orders yet. Press N for a new one, or paste a purchase order into Inbox."}
                {filtered && <> <button className="link" onClick={() => { setStatus(""); setDue(""); setQ(""); }}>Show all orders</button></>}
              </td></tr>
            )}
            {!rows && <tr><td colSpan={7} className="muted">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function OrdersPage() {
  return <Suspense fallback={<p className="muted">Loading…</p>}><Orders /></Suspense>;
}
