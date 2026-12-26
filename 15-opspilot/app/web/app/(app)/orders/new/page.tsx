"use client";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, Customer, OrderDetail, Product } from "@/lib/api";
import { EditLine, LinesEditor, toApi } from "@/lib/lines";
import { useAction } from "@/lib/shell";

export default function NewOrder() {
  const router = useRouter();
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [products, setProducts] = useState<Product[]>([]);
  const [f, setF] = useState({ customer_id: "", po_number: "", due_date: "", channel: "phone", notes: "" });
  const [lines, setLines] = useState<EditLine[]>([{ product_id: null, text: "", qty: "", price: "" }]);
  const a = useAction();
  useEffect(() => {
    api.get<Customer[]>("/customers").then(setCustomers).catch((e) => a.setError(e.message));
    api.get<Product[]>("/products").then(setProducts).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const save = () => a.run(async () => {
    const r = await api.post<{ order: OrderDetail; warnings: string[] }>("/orders", {
      customer_id: Number(f.customer_id), po_number: f.po_number, due_date: f.due_date || null, channel: f.channel, notes: f.notes, lines: toApi(lines),
    });
    router.push(`/orders/${r.order.id}`);
  });
  return (
    <>
      <h1>New order</h1>
      <div className="card">
        <div className="row">
          <div className="field"><label htmlFor="cu">Customer</label>
            <select id="cu" value={f.customer_id} onChange={(e) => setF({ ...f, customer_id: e.target.value })}>
              <option value="">Pick a customer…</option>{customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select></div>
          <div className="field"><label htmlFor="po">PO number</label><input id="po" value={f.po_number} onChange={(e) => setF({ ...f, po_number: e.target.value })} /></div>
          <div className="field"><label htmlFor="due">Promised dispatch</label><input id="due" type="date" min={new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 10)} value={f.due_date} onChange={(e) => setF({ ...f, due_date: e.target.value })} /></div>
          <div className="field"><label htmlFor="ch">Received by</label>
            <select id="ch" value={f.channel} onChange={(e) => setF({ ...f, channel: e.target.value })}>
              <option value="phone">Phone (verbal)</option><option value="walk-in">Walk-in</option><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="manual">Other</option>
            </select></div>
        </div>
        <LinesEditor lines={lines} setLines={setLines} products={products} />
        <div className="field" style={{ marginTop: ".8rem" }}><label htmlFor="nt">Notes</label><input id="nt" value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></div>
        <div className="row"><button className="primary" disabled={a.busy || !f.customer_id} onClick={save}>{a.busy ? "Saving…" : "Save as draft"}</button></div>
        <p className="err" role="alert">{a.error}</p>
      </div>
    </>
  );
}
