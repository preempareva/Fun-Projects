"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, BriefLine, Exc, OrderSummary, SetupStep, statusClass } from "@/lib/api";
import { DueCell } from "@/lib/due";
import { ExcCard } from "@/lib/exc";

type Today = { kpis: Record<string, number | string>; brief: BriefLine[]; setup: SetupStep[]; needs_you: Exc[]; orders: OrderSummary[] };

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
  // each tile opens its screen already narrowed to what it counted
  const tiles: [string, string | number, string, boolean, string][] = [
    ["Open orders", k.open_orders, `${k.open_value} in total`, false, "/orders"],
    ["Late", k.late, "promised date passed", Number(k.late) > 0, "/orders?due=late"],
    ["Due in 2 days", k.due_soon, "not dispatched yet", false, "/orders?due=soon"],
    ["Need review", k.needs_review, "orders held by a check", Number(k.needs_review) > 0, "/orders?status=Needs%20Review"],
    ["Documents waiting", k.documents_waiting, "purchase orders to review", Number(k.documents_waiting) > 0, "/inbox"],
    ["Exceptions", k.exceptions, `${k.high} high`, Number(k.high) > 0, "/exceptions"],
    ["To buy", k.to_buy, `${k.low_stock} below reorder level`, Number(k.to_buy) > 0, "/stock?buy=1"],
  ];
  const done = t.setup.filter((s) => s.done).length;
  return (
    <>
      <h1>Today</h1>
      {t.setup.length > 0 && (
        <section className="card setup">
          <h2>Get started: {done} of {t.setup.length} done</h2>
          <ol className="checklist">
            {t.setup.map((s) => <li key={s.key} className={s.done ? "done" : ""}><span aria-hidden="true">{s.done ? "✓" : "○"}</span> {s.done ? s.label : <Link href={s.href}>{s.label}</Link>}</li>)}
          </ol>
        </section>
      )}
      <section className="card brief">
        <h2>In plain words</h2>
        <ul className="brief-list">
          {t.brief.map((b, i) => <li key={i} className={`b-${b.sev}`}><Link href={b.href}>{b.text}</Link></li>)}
        </ul>
      </section>
      <div className="grid kpis">
        {tiles.map(([label, v, sub, hot, href]) => (
          <Link key={label} href={href} className={`card kpi ${hot ? "hot" : ""}`}><small>{label}</small><b>{v}</b><small>{sub}</small></Link>
        ))}
      </div>
      <div className="grid two">
        <section className="card">
          <h2>Needs you</h2>
          {t.needs_you.length ? t.needs_you.map((e) => <ExcCard key={e.id} e={e} onDone={load} />) : <p className="muted">Nothing is waiting. The exception queue is empty.</p>}
        </section>
        <section className="card">
          <div className="row spread"><h2>Open orders</h2><Link href="/orders/new">New order</Link></div>
          <p className="small muted">Late and due-soon orders come first.</p>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Order</th><th>Customer</th><th>Status</th><th className="num">Value</th><th>Due</th></tr></thead>
              <tbody>
                {t.orders.map((o) => (
                  <tr key={o.id}>
                    <td><Link href={`/orders/${o.id}`}>{o.number}</Link></td><td>{o.customer}</td>
                    <td><span className={`pill ${statusClass(o.status)}`}>{o.status}</span></td>
                    <td className="num">{o.total_text}</td><td><DueCell o={o} /></td>
                  </tr>
                ))}
                {!t.orders.length && <tr><td colSpan={5} className="muted">No open orders. Press N for a new one, or paste a purchase order into Inbox.</td></tr>}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </>
  );
}
