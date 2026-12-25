"use client";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, confClass, Customer, Doc, Field, OrderDetail, Product } from "@/lib/api";
import { ExcCard } from "@/lib/exc";
import { EditLine, LinesEditor, toApi } from "@/lib/lines";
import { useAction, useMe } from "@/lib/shell";

function Conf({ f }: { f?: Field<unknown> }) {
  if (!f) return null;
  return <span className="src">{f.source}<span className={`conf ${confClass(f.conf)}`}>{Math.round(f.conf * 100)}%</span></span>;
}

export default function ReviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { refresh, can } = useMe();
  const [d, setD] = useState<Doc | null>(null);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [head, setHead] = useState({ customer_id: "", po_number: "", po_date: "", due_date: "" });
  const [lines, setLines] = useState<EditLine[]>([]);
  const [reason, setReason] = useState("");
  const a = useAction();

  const load = useCallback(() => api.get<Doc>(`/documents/${id}`).then((doc) => {
    setD(doc);
    const ex = doc.extraction;
    if (ex) {
      setHead({ customer_id: ex.customer.value ? String(ex.customer.value) : "", po_number: ex.po_number.value, po_date: ex.po_date.value, due_date: ex.due.value });
      setLines(ex.lines.map((l) => ({ product_id: l.product.value, text: l.text, qty: String(l.qty.value), price: l.price.value == null ? "" : String(l.price.value), hint: l.product })));
    }
  }).catch((e) => a.setError(e.message)), [id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    load();
    api.get<Customer[]>("/customers").then(setCustomers).catch(() => {});
    api.get<Product[]>("/products").then(setProducts).catch(() => {});
  }, [load]);
  useEffect(() => {
    if (d?.status !== "queued") return;
    const t = setTimeout(load, 1500);
    return () => clearTimeout(t);
  }, [d, load]);

  if (!d) return <p className="muted">{a.error || "Loading…"}</p>;
  const ex = d.extraction;
  const open = d.status === "needs_review";

  const create = () => a.run(async () => {
    const r = await api.post<{ order: OrderDetail; warnings: string[] }>(`/documents/${d.id}/order`, {
      customer_id: Number(head.customer_id), po_number: head.po_number, po_date: head.po_date || null, due_date: head.due_date || null,
      channel: d.kind === "whatsapp" ? "whatsapp" : "email", lines: toApi(lines),
    });
    refresh();
    router.push(`/orders/${r.order.id}`);
  });
  const reject = () => a.run(async () => { setD(await api.post<Doc>(`/documents/${d.id}/reject`, { reason })); refresh(); });
  const retry = () => a.run(async () => { await api.post(`/documents/${d.id}/retry`); load(); });

  return (
    <>
      <div className="row spread"><h1>{d.number} · {d.name}</h1><Link href="/inbox">Inbox</Link></div>
      {d.status === "queued" && <div className="note">Reading the document…</div>}
      {d.status === "order_created" && d.order_id && <div className="note">An order was made from this document: <Link href={`/orders/${d.order_id}`}>open it</Link>.</div>}
      {d.status === "rejected" && <div className="note">Rejected.</div>}
      {d.status === "failed" && <div className="flag-bad">This document could not be read. <button className="link" onClick={retry}>Try again</button> or <Link href="/orders/new">enter the order by hand</Link>.</div>}
      {ex?.flags.map((f, i) => (
        <div key={i} className="flag-bad"><b>Suspicious text:</b> “{f.text}”. OpsPilot treated it as text and did not act on it. The order cannot be confirmed until a person checks this with the customer and resolves the flag.</div>
      ))}
      {d.exceptions?.filter((e) => e.code === "INJECTION_SUSPECT").map((e) => <ExcCard key={e.id} e={e} onDone={load} here="document" />)}
      {d.exceptions?.filter((e) => e.code !== "INJECTION_SUSPECT").map((e) => <ExcCard key={e.id} e={e} onDone={load} here="document" />)}
      <div className="review">
        <section className="card">
          <div className="row spread">
            <h2>What OpsPilot read</h2>
            {ex && <span className="small muted">{ex.method}, lowest confidence {Math.round(ex.overall * 100)}%</span>}
          </div>
          {ex?.ai_note && <p className="small warn">{ex.ai_note}</p>}
          {ex ? (
            <fieldset disabled={!open || !can("order.create")} style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}>
              <div className="row">
                <div className="field"><label htmlFor="cu">Customer</label>
                  <select id="cu" value={head.customer_id} onChange={(e) => setHead({ ...head, customer_id: e.target.value })}>
                    <option value="">Pick a customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                  </select><Conf f={ex.customer} /></div>
                <div className="field"><label htmlFor="po">PO number</label><input id="po" value={head.po_number} onChange={(e) => setHead({ ...head, po_number: e.target.value })} /><Conf f={ex.po_number} /></div>
              </div>
              <div className="row">
                <div className="field"><label htmlFor="pd">PO date</label><input id="pd" type="date" value={head.po_date} onChange={(e) => setHead({ ...head, po_date: e.target.value })} /><Conf f={ex.po_date} /></div>
                <div className="field"><label htmlFor="dd">Delivery by</label><input id="dd" type="date" value={head.due_date} onChange={(e) => setHead({ ...head, due_date: e.target.value })} /><Conf f={ex.due} /></div>
              </div>
              <LinesEditor lines={lines} setLines={setLines} products={products} />
              {open && (
                <>
                  <div className="row" style={{ marginTop: ".8rem" }}>
                    <button className="primary" disabled={a.busy || !head.customer_id} onClick={create}>Create order</button>
                  </div>
                  <div className="row" style={{ marginTop: ".8rem" }}>
                    <input className="grow" style={{ maxWidth: 360 }} placeholder="Reason to reject" value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason to reject" />
                    <button className="danger" disabled={a.busy || !reason.trim()} onClick={reject}>Reject</button>
                  </div>
                </>
              )}
            </fieldset>
          ) : <p className="muted">Nothing read yet.</p>}
          <p className="err" role="alert">{a.error}</p>
        </section>
        <section className="card">
          <div className="row spread"><h2>Document</h2>{d.has_file && <a href={`/api/documents/${d.id}/file`} target="_blank" rel="noreferrer">Open original</a>}</div>
          <pre className="doctext">{d.text || "(no text)"}</pre>
        </section>
      </div>
    </>
  );
}
