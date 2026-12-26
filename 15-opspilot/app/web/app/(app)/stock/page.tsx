"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";
import { api, inr, Product, qty, ReorderRow, when } from "@/lib/api";
import { useAction, useMe } from "@/lib/shell";

const MOVE: Record<string, string> = { opening: "Opening stock", receipt: "Goods received", dispatch: "Dispatched", adjustment: "Adjustment", return: "Customer return" };
type Move = { id: number; qty: string; type: string; ref: string; note: string; at: string };
type ImportResult = { added?: number; updated?: number; skipped?: unknown[]; opening?: number; same?: number; conflicts?: number; unknown?: string[] };

/** Import results in words, not JSON. */
function describeImport(kind: string, r: ImportResult): string {
  const parts: string[] = [];
  if (kind === "stock") {
    parts.push(`${r.opening ?? 0} set as opening stock`, `${r.same ?? 0} matched the ledger`);
    if (r.conflicts) parts.push(`${r.conflicts} differ from the ledger (see Exceptions; the ledger was not changed)`);
  } else {
    if (r.added != null) parts.push(`${r.added} added`);
    if (r.updated) parts.push(`${r.updated} updated`);
    if (r.skipped?.length) parts.push(`${r.skipped.length} skipped: ${r.skipped.slice(0, 3).map(String).join("; ")}`);
  }
  if (r.unknown?.length) parts.push(`unknown codes: ${r.unknown.slice(0, 5).join(", ")}${r.unknown.length > 5 ? "…" : ""}`);
  return parts.join(" · ") + ".";
}

function Stock() {
  const { can, refresh } = useMe();
  const sp = useSearchParams();
  const [rows, setRows] = useState<Product[] | null>(null);
  const [sel, setSel] = useState<number | null>(sp.get("p") ? Number(sp.get("p")) : null);
  const [moves, setMoves] = useState<Move[]>([]);
  const [mv, setMv] = useState({ type: "receipt", qty: "", ref: "", note: "" });
  const [block, setBlock] = useState("");
  const [edit, setEdit] = useState<{ id: number; name: string; price: string; cost: string; reorder_level: string; supplier: string } | null>(null);
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState("");
  const [plan, setPlan] = useState<ReorderRow[]>([]);
  const [onlyBuy, setOnlyBuy] = useState(sp.get("buy") === "1");
  const a = useAction();
  const imp = useAction();
  const detail = useRef<HTMLElement>(null);
  // on a phone the ledger sits below the long product list: bring it into view when a product is picked
  const pick = (id: number) => { setSel(id); if (window.innerWidth < 860) setTimeout(() => detail.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  const load = useCallback(() => {
    api.get<Product[]>("/products").then(setRows).catch((e) => a.setError(e.message));
    api.get<ReorderRow[]>("/stock/reorder").then(setPlan).catch(() => setPlan([]));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  useEffect(() => { if (sp.get("p")) setSel(Number(sp.get("p"))); setOnlyBuy(sp.get("buy") === "1"); }, [sp]);
  const onPlan = new Set(plan.map((r) => r.product_id));
  const shown = rows?.filter((r) => !onlyBuy || onPlan.has(r.id));
  useEffect(() => { if (sel) api.get<Move[]>(`/products/${sel}/moves`).then(setMoves).catch(() => setMoves([])); }, [sel, rows]);
  const p = rows?.find((r) => r.id === sel);

  const saveProduct = () => a.run(async () => {
    const { id, ...body } = edit!;
    await api.patch(`/products/${id}`, body); setEdit(null); load(); refresh();
  });
  const record = () => a.run(async () => {
    if (mv.type !== "adjustment" && !(Number(mv.qty.replace(/,/g, "")) > 0)) throw new Error("Goods received and customer returns must be more than 0. To remove stock, use an adjustment.");
    await api.post("/stock/moves", { product_id: sel, qty: mv.qty.trim(), type: mv.type, ref: mv.ref, note: mv.note });
    setMv({ ...mv, qty: "", ref: "", note: "" }); load(); refresh();
  });
  const setBlocked = () => a.run(async () => { await api.post(`/products/${sel}/block`, { qty: block || "0", note: mv.note }); setBlock(""); load(); refresh(); });
  const importCsv = (kind: string) => imp.run(async () => {
    const r = await api.post<ImportResult>(`/import/${kind}`, { csv });
    setResult(describeImport(kind, r)); setCsv(""); load(); refresh();
  });

  return (
    <>
      <h1>Stock</h1>
      <section className="card" style={{ marginBottom: "1rem" }}>
        <div className="row spread"><h2>Buy list</h2><span className="small muted">Projected = available − what backordered orders need. Suggested buys bring it to twice the reorder level.</span></div>
        {plan.length ? (
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>Product</th><th className="num">Available</th><th className="num">Backorders need</th><th className="num">Projected</th><th className="num">Reorder at</th><th className="num">Suggested buy</th><th>Supplier</th></tr></thead>
              <tbody>
                {plan.map((r) => (
                  <tr key={r.product_id} onClick={() => pick(r.product_id)} style={{ cursor: "pointer" }}>
                    <td><button className="link mono" onClick={(e) => { e.stopPropagation(); pick(r.product_id); }}>{r.code}</button> {r.name}{r.orders.length > 0 && <div className="small muted">waiting: {r.orders.join(", ")}</div>}</td>
                    <td className="num">{qty(r.available)}</td><td className="num">{Number(r.waiting) ? qty(r.waiting) : ""}</td>
                    <td className={`num ${r.status === "buy" ? "neg" : ""}`}>{qty(r.projected)}</td><td className="num">{qty(r.reorder_level)}</td>
                    <td className="num">{r.status === "buy" ? <b>{qty(r.suggest)} {r.unit}</b> : <span className="pill ok-pill">Free stock covers the backorders</span>}</td>
                    <td className="small">{r.supplier || <span className="muted">not set</span>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <p className="muted">Nothing to buy. Every product is at or above its reorder level, after what backordered orders need.</p>}
      </section>
      <label className="row small" style={{ marginBottom: ".6rem", gap: ".4rem" }}>
        <input type="checkbox" checked={onlyBuy} onChange={(e) => setOnlyBuy(e.target.checked)} style={{ width: "auto" }} /> Only products on the buy list
      </label>
      <div className="grid two">
        <section className="card table-wrap">
          <table className="tbl">
            <thead><tr><th>Code</th><th>Name</th><th className="num">On hand</th><th className="num">Reserved</th><th className="num">Blocked</th><th className="num">Available</th><th className="num">Price</th></tr></thead>
            <tbody>
              {shown?.map((r) => (
                <tr key={r.id} onClick={() => pick(r.id)} style={{ cursor: "pointer", background: r.id === sel ? "var(--panel-2)" : undefined }}>
                  <td><button className="link mono" aria-pressed={r.id === sel} onClick={(e) => { e.stopPropagation(); pick(r.id); }}>{r.code}</button></td><td>{r.name}</td>
                  <td className="num">{qty(r.on_hand)}</td><td className="num">{qty(r.reserved)}</td><td className="num">{qty(r.blocked)}</td>
                  <td className={`num ${r.low ? "neg" : ""}`}>{qty(r.available)}{r.low ? " ▼" : ""}</td><td className="num">{inr(r.price)}</td>
                </tr>
              ))}
              {rows && !rows.length && <tr><td colSpan={7} className="muted">No products yet. Import them below.</td></tr>}
              {rows && rows.length > 0 && shown && !shown.length && <tr><td colSpan={7} className="muted">Nothing on the buy list.</td></tr>}
            </tbody>
          </table>
          <p className="small muted">Available to promise = on hand − reserved for orders − blocked. ▼ = below reorder level.</p>
        </section>
        <section className="card" ref={detail} aria-live="polite">
          {p ? (
            <>
              <h2><span className="mono">{p.code}</span> {p.name}</h2>
              <p className="small muted">Reorder at {qty(p.reorder_level)} · supplier {p.supplier || "not set"} · cost {p.cost ? inr(p.cost) : "not set"}</p>
              {can("masters.edit") && (edit?.id === p.id ? (
                <div className="row wrap">
                  <div className="field"><label htmlFor="pn">Name</label><input id="pn" value={edit.name} onChange={(e) => setEdit({ ...edit, name: e.target.value })} /></div>
                  <div className="field"><label htmlFor="pp">List price (₹)</label><input id="pp" inputMode="decimal" value={edit.price} onChange={(e) => setEdit({ ...edit, price: e.target.value })} /></div>
                  <div className="field"><label htmlFor="pc">Cost (₹)</label><input id="pc" inputMode="decimal" value={edit.cost} onChange={(e) => setEdit({ ...edit, cost: e.target.value })} /></div>
                  <div className="field"><label htmlFor="pr">Reorder level</label><input id="pr" inputMode="decimal" value={edit.reorder_level} onChange={(e) => setEdit({ ...edit, reorder_level: e.target.value })} /></div>
                  <div className="field"><label htmlFor="ps">Supplier</label><input id="ps" value={edit.supplier} onChange={(e) => setEdit({ ...edit, supplier: e.target.value })} /></div>
                  <button className="primary" disabled={a.busy} onClick={saveProduct}>Save product</button> <button onClick={() => setEdit(null)}>Cancel</button>
                </div>
              ) : <button onClick={() => setEdit({ id: p.id, name: p.name, price: p.price, cost: p.cost ?? "", reorder_level: p.reorder_level, supplier: p.supplier })}>Edit product</button>)}
              {(() => { const r = plan.find((x) => x.product_id === p.id); return r?.status === "buy" ? <p className="note">On the buy list: suggested purchase {qty(r.suggest)} {r.unit}{r.supplier ? ` from ${r.supplier}` : ""}. Record it below as goods received when it arrives.</p> : null; })()}
              <div className="row">
                <div className="field"><label htmlFor="ty">Movement</label>
                  <select id="ty" value={mv.type} onChange={(e) => setMv({ ...mv, type: e.target.value })}>
                    <option value="receipt">Goods received</option><option value="return">Customer return</option>
                    {can("stock.adjust") && <option value="adjustment">Adjustment (+ or −)</option>}
                    {can("stock.import") && <option value="opening">Opening stock</option>}
                  </select></div>
                <div className="field"><label htmlFor="mq">Quantity</label><input id="mq" inputMode="decimal" value={mv.qty} onChange={(e) => setMv({ ...mv, qty: e.target.value })} placeholder={mv.type === "adjustment" ? "-12 or 12" : "more than 0"} /></div>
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
                {moves.map((m) => <li key={m.id}><b className={Number(m.qty) < 0 ? "neg" : ""}>{Number(m.qty) > 0 ? "+" : ""}{qty(m.qty)}</b> {MOVE[m.type] ?? m.type} {m.ref && <span className="mono">{m.ref}</span>} <span className="muted small">{when(m.at)}</span>{m.note && <div className="small">{m.note}</div>}</li>)}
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
            <button disabled={imp.busy || !csv.trim()} onClick={() => importCsv("products")}>Import products</button>
            <button disabled={imp.busy || !csv.trim()} onClick={() => importCsv("stock")}>Import stock count</button>
          </div>
          <p className="err" role="alert">{imp.error}</p>
          {result && <p className="ok-text mono small">{result}</p>}
        </section>
      )}
    </>
  );
}

export default function StockPage() {
  return <Suspense fallback={<p className="muted">Loading…</p>}><Stock /></Suspense>;
}
