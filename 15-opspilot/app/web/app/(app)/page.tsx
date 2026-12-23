"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, Exc, OrderSummary, statusClass } from "@/lib/api";
import { ExcCard } from "@/lib/exc";

type Today = { kpis: Record<string, number | string>; needs_you: Exc[]; orders: OrderSummary[] };

export default function TodayPage() {
  const [t, setT] = useState<Today | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api.get<Today>("/today").then(setT).catch((e) => setErr(e.message)), []);
  useEffect(() => {
    // run the late and low-stock checks first, so the page shows today's truth
    api.post("/checks").catch(() => {}).finally(load);
  }, [load]);
  if (!t) return <p className="muted">{err || "Loading…"}</p>;
  const k = t.kpis;
  const tiles: [string, string | number, string, boolean][] = [
    ["Open orders", k.open_orders, `${k.open_value} in total`, false],
    ["Need review", k.needs_review, "orders held by a check", Number(k.needs_review) > 0],
    ["Documents waiting", k.documents_waiting, "purchase orders to review", Number(k.documents_waiting) > 0],
    ["Exceptions", k.exceptions, `${k.high} high`, Number(k.high) > 0],
    ["Backordered", k.backordered, "short of stock", Number(k.backordered) > 0],
    ["Low stock", k.low_stock, "below reorder level", Number(k.low_stock) > 0],
  ];
  return (
    <>
      <h1>Today</h1>
      <div className="grid kpis">
        {tiles.map(([label, v, sub, hot]) => (
          <div key={label} className={`card kpi ${hot ? "hot" : ""}`}><small>{label}</small><b>{v}</b><small>{sub}</small></div>
        ))}
      </div>
      <div className="grid two">
        <section className="card">
          <h2>Needs you</h2>
          {t.needs_you.length ? t.needs_you.map((e) => <ExcCard key={e.id} e={e} onDone={load} />) : <p className="muted">Nothing is waiting. The exception queue is empty.</p>}
        </section>
        <section className="card">
          <div className="row spread"><h2>Open orders</h2><Link href="/orders/new">New order</Link></div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th className="num">Value</th><th>Due</th></tr></thead>
              <tbody>
                {t.orders.map((o) => (
                  <tr key={o.id}>
                    <td><Link href={`/orders/${o.id}`}>{o.number}</Link></td><td>{o.customer}</td>
                    <td><span className={`pill ${statusClass(o.status)}`}>{o.status}</span></td>
                    <td className="num">{o.total_text}</td><td>{o.due_date ?? ""}</td>
                  </tr>
                ))}
                {!t.orders.length && <tr><td colSpan={5} className="muted">No open orders.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
