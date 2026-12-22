"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { api, inr, Product, qty, when } from "@/lib/api";
import { useAction, useMe } from "@/lib/shell";

type Move = { id: number; qty: string; type: string; ref: string; note: string; at: string };

function Stock() {
  const { can, refresh } = useMe();
  const sp = useSearchParams();
  const [rows, setRows] = useState<Product[] | null>(null);
  const [sel, setSel] = useState<number | null>(sp.get("p") ? Number(sp.get("p")) : null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [mv, setMv] = useState({ type: "receipt", qty: "", ref: "", note: "" });
  const [block, setBlock] = useState("");
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState("");
  const a = useAction();
  const load = useCallback(() => api.get<Product[]>("/products").then(setRows).catch((e) => a.setError(e.message)), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (sel) api.get<Move[]>(`/products/${sel}/moves`).then(setMoves).catch(() => setMoves([])); }, [sel, rows]);
  const p = rows?.find((r) => r.id === sel);

  const record = () => a.run(async () => {
    await api.post("/stock/moves", { product_id: sel, qty: mv.qty.trim(), type: mv.type, ref: mv.ref, note: mv.note });
    setMv({ ...mv, qty: "", ref: "", note: "" }); load(); refresh();
  });
  const setBlocked = () => a.run(async () => { await api.post(`/products/${sel}/block`, { qty: block || "0", note: mv.note }); setBlock(""); load(); refresh(); });
  const importCsv = (kind: string) => a.run(async () => {
    const r = await api.post<Record<string, unknown>>(`/import/${kind}`, { csv });
    setResult(JSON.stringify(r)); setCsv(""); load(); refresh();
  });

  return (
    <>
      <h1>Stock</h1>
      <div className="grid two">
        <section className="card table-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Name</th><th className="num">On hand</th><th className="num">Reserved</th><th className="num">Blocked</th><th className="num">Available</th><th className="num">Price</th></tr></thead>
            <tbody>
              {rows?.map((r) => (
                <tr key={r.id} onClick={() => setSel(r.id)} style={{ cursor: "pointer", background: r.id === sel ? "var(--panel-2)" : undefined }}>
                  <td><button className="link mono" onClick={() => setSel(r.id)}>{r.code}</button></td><td>{r.name}</td>
                  <td className="num">{qty(r.on_hand)}</td><td className="num">{qty(r.reserved)}</td><td className="num">{qty(r.blocked)}</td>
                  <td className={`num ${r.low ? "neg" : ""}`}>{qty(r.available)}{r.low ? " ▼" : ""}</td><td className="num">{inr(r.price)}</td>
                </tr>
              ))}
              {rows && !rows.length && <tr><td colSpan={7} className="muted">No products yet. Import them below.</td></tr>}
            </tbody>
          </table>
          <p className="small muted">Available to promise = on hand − reserved for orders − blocked. ▼ = below reorder level.</p>
        </section>
        <section className="card">
          {p ? (
            <>
              <h2><span className="mono">{p.code}</span> {p.name}</h2>
              <p className="small muted">Reorder at {qty(p.reorder_level)} · supplier {p.supplier || "not set"} · cost {p.cost ? inr(p.cost) : "not set"}</p>
              <div className="row">
                <div className="field"><label htmlFor="ty">Movement</label>
                  <select id="ty" value={mv.type} onChange={(e) => setMv({ ...mv, type: e.target.value })}>
                    <option value="receipt">Goods received</option><option value="return">Customer return</option>
                    {can("stock.adjust") && <option value="adjustment">Adjustment (+ or −)</option>}
                    {can("stock.import") && <option value="opening">Opening stock</option>}
                  </select></div>
                <div className="field"><label htmlFor="mq">Quantity</label><input id="mq" inputMode="decimal" value={mv.qty} onChange={(e) => setMv({ ...mv, qty: e.target.value })} placeholder={mv.type === "adjustment" ? "-12 or 12" : ""} /></div>
                <div className="field"><label htmlFor="mr">Reference</label><input id="mr" value={mv.ref} onChange={(e) => setMv({ ...mv, ref: e.target.value })} placeholder="GRN or challan no." /></div>
              </div>
              <div className="field"><label htmlFor="mn">Reason / note</label><input id="mn" value={mv.note} onChange={(e) => setMv({ ...mv, note: e.target.value })} /></div>
              <div className="row">
                <button className="primary" disabled={a.busy || !mv.qty} onClick={record}>Record movement</button>
                {can("stock.adjust") && <>
                  <input style={{ maxWidth: 110 }} inputMode="decimal" placeholder={p.blocked} aria-label="Blocked quantity" value={block} onChange={(e) => setBlock(e.target.value)} />
                  <button disabled={a.busy} onClick={setBlocked}>Set blocked</button>
                </>}
              </div>
              <p className="err" role="alert">{a.error}</p>
              <h2 style={{ marginTop: "1rem" }}>Ledger</h2>
              <ul className="timeline">
                {moves.map((m) => <li key={m.id}><b className={Number(m.qty) < 0 ? "neg" : ""}>{Number(m.qty) > 0 ? "+" : ""}{qty(m.qty)}</b> {m.type} {m.ref && <span className="mono">{m.ref}</span>} <span className="muted small">{when(m.at)}</span>{m.note && <div className="small">{m.note}</div>}</li>)}
                {!moves.length && <li className="muted">No movements.</li>}
              </ul>
            </>
          ) : <p className="muted">Pick a product to see its ledger and record movements.</p>}
        </section>
      </div>
      {can("masters.edit") && (
        <section className="card">
          <h2>Import from a spreadsheet</h2>
          <p className="small muted">Paste CSV with a header row. Products: code, name, unit, price, cost, reorder, supplier. Stock count: code, qty (first count becomes opening stock; later differences become exceptions and never overwrite the ledger).</p>
          <textarea value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="CSV" placeholder={"code,name,price,reorder\nHB-M10-50,Hex Bolt M10 x 50,6.5,2000"} />
          <div className="row" style={{ marginTop: ".6rem" }}>
            <button disabled={a.busy || !csv.trim()} onClick={() => importCsv("products")}>Import products</button>
            <button disabled={a.busy || !csv.trim()} onClick={() => importCsv("stock")}>Import stock count</button>
          </div>
          {result && <p className="ok-text mono small">{result}</p>}
        </section>
      )}
    </>
  );
}

export default function StockPage() {
  return <Suspense fallback={<p className="muted">Loading…</p>}><Stock /></Suspense>;
}
