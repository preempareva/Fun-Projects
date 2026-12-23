"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, inr, OrderDetail, Product, qty, statusClass, when } from "@/lib/api";
import { ExcCard } from "@/lib/exc";
import { EditLine, LinesEditor, toApi } from "@/lib/lines";
import { useAction, useMe } from "@/lib/shell";

const LABEL: Record<string, string> = {
  Confirmed: "Confirm", Allocated: "Allocate stock", Picking: "Start picking", Packed: "Mark packed", Dispatched: "Dispatch",
  Delivered: "Mark delivered", Closed: "Close", "On Hold": "Put on hold", Resume: "Resume", Cancelled: "Cancel order",
};

export default function OrderPage() {
  const { id } = useParams<{ id: string }>();
  const { can, refresh } = useMe();
  const [o, setO] = useState<OrderDetail | null>(null);
  const [products, setProducts] = useState<Product[]>([]);
  const [editing, setEditing] = useState<EditLine[] | null>(null);
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const a = useAction();
  const load = useCallback(() => api.get<OrderDetail>(`/orders/${id}`).then(setO).catch((e) => a.setError(e.message)), [id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); api.get<Product[]>("/products").then(setProducts).catch(() => {}); }, [load]);
  if (!o) return <p className="muted">{a.error || "Loading…"}</p>;

  const move = (to: string) => a.run(async () => {
    if ((to === "Cancelled" || to === "On Hold") && !note.trim()) throw new Error("Write a short reason in the note box first");
    const r = await api.post<{ result: string; short?: { code: string; need: string; available: string }[]; order: OrderDetail }>(`/orders/${o.id}/move`, { to, note, version: o.version });
    setO(r.order); setNote(""); refresh();
    setMsg(r.result === "needs_approval" ? "Above the approval limit: sent to a manager or the owner." :
      r.result === "backordered" ? "Not enough stock, so the order is backordered: " + (r.short ?? []).map((s) => `${s.code} need ${s.need}, available ${s.available}`).join("; ") : "");
  });
  const approve = () => a.run(async () => { const r = await api.post<{ order: OrderDetail }>(`/orders/${o.id}/approve`); setO(r.order); setMsg(""); refresh(); });
  const saveLines = () => a.run(async () => { setO(await api.put<OrderDetail>(`/orders/${o.id}/lines`, { lines: toApi(editing!), version: o.version })); setEditing(null); refresh(); });
  const editable = ["Draft", "Needs Review"].includes(o.status) && can("order.create");

  return (
    <>
      <div className="row spread">
        <h1>{o.number} · {o.customer} <span className={`pill ${statusClass(o.status)}`}>{o.status}</span></h1>
        <Link href="/orders">All orders</Link>
      </div>
      <p className="small muted">
        {o.po_number && <>PO <span className="mono">{o.po_number}</span> · </>}{o.channel} · {o.certainty}
        {o.due_date && <> · promised {o.due_date}</>}
        {o.document_id && <> · <Link href={`/inbox/${o.document_id}`}>source document</Link></>}
      </p>
      {o.exceptions.map((e) => <ExcCard key={e.id} e={e} onDone={load} />)}
      {msg && <div className="note">{msg}</div>}
      <div className="grid two">
        <section className="card">
          <div className="row spread"><h2>Lines</h2>{editable && !editing && <button onClick={() => setEditing(o.lines.map((l) => ({ product_id: l.product_id, text: l.text, qty: l.qty, price: l.price })))}>Edit lines</button>}</div>
          {editing ? (
            <>
              <LinesEditor lines={editing} setLines={setEditing} products={products} />
              <div className="row"><button className="primary" disabled={a.busy} onClick={saveLines}>Save lines</button><button onClick={() => setEditing(null)}>Discard</button></div>
            </>
          ) : (
            <div className="table-wrap"><table className="tbl">
              <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Amount</th></tr></thead>
              <tbody>
                {o.lines.map((l) => (
                  <tr key={l.position}><td>{l.code ? <><span className="mono">{l.code}</span> {l.name}</> : <span className="warn">{l.text} (not matched)</span>}</td>
                    <td className="num">{qty(l.qty)}</td><td className="num">{inr(l.price)}</td><td className="num">{inr(l.amount)}</td></tr>
                ))}
                <tr className="total"><td colSpan={3} className="num">Total</td><td className="num">{o.total_text}</td></tr>
              </tbody>
            </table></div>
          )}
          {o.over_limit && !o.approved && <p className="small warn">Above the approval limit: needs a manager or the owner to confirm.</p>}
        </section>
        <section className="card">
          <h2>Next step</h2>
          {o.next.length ? (
            <>
              <div className="field"><label htmlFor="note">Note (needed for hold and cancel)</label><input id="note" value={note} onChange={(e) => setNote(e.target.value)} /></div>
              <div className="row">
                {o.next.filter((t) => t !== "Cancelled" || can("order.cancel")).map((t) => (
                  <button key={t} className={t === o.next[0] ? "primary" : t === "Cancelled" ? "danger" : ""} disabled={a.busy} onClick={() => move(t)}>{LABEL[t] ?? t}</button>
                ))}
                {o.over_limit && !o.approved && can("order.approve_large") && ["Draft", "Needs Review"].includes(o.status) && <button disabled={a.busy} onClick={approve}>Approve and confirm</button>}
              </div>
            </>
          ) : <p className="muted">This order is {o.status.toLowerCase()}. No further steps.</p>}
          <p className="err" role="alert">{a.error}</p>
          <h2 style={{ marginTop: "1rem" }}>History</h2>
          <ul className="timeline">
            {o.events.slice().reverse().map((e, i) => (
              <li key={i}><b>{e.to}</b> <span className="muted small">by {e.by}, {when(e.at)}</span>{e.note && <div className="small">{e.note}</div>}</li>
            ))}
          </ul>
        </section>
      </div>
    </>
  );
}
