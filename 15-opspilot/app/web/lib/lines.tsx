"use client";
import { confClass, inr, Product } from "./api";

export type EditLine = { product_id: number | null; text: string; qty: string; price: string; hint?: { conf: number; source: string } };

/** Editable order lines. Price left empty means the list price. */
export function LinesEditor({ lines, setLines, products }: { lines: EditLine[]; setLines: (l: EditLine[]) => void; products: Product[] }) {
  const byId = new Map(products.map((p) => [p.id, p]));
  const upd = (i: number, patch: Partial<EditLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((a, l) => {
    const p = l.product_id ? byId.get(l.product_id) : undefined;
    const price = l.price !== "" ? Number(l.price) : Number(p?.price ?? 0);
    return a + (Number(l.qty) || 0) * (price || 0);
  }, 0);
  return (
    <div className="table-wrap">
      <table className="tbl">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Available</th><th></th></tr></thead>
        <tbody>
          {lines.map((l, i) => {
            const p = l.product_id ? byId.get(l.product_id) : undefined;
            const short = p && Number(l.qty) > Number(p.available ?? 0);
            return (
              <tr key={i}>
                <td style={{ minWidth: 210 }}>
                  {l.text && !p && <div className="small warn">“{l.text}” is not in the product list</div>}
                  <select aria-label={`Product for line ${i + 1}`} value={l.product_id ?? ""} onChange={(e) => upd(i, { product_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Pick a product…</option>
                    {products.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                  </select>
                  {l.hint && <span className="src">{l.hint.source}<span className={`conf ${confClass(l.hint.conf)}`}>{Math.round(l.hint.conf * 100)}%</span></span>}
                </td>
                <td className="num"><input inputMode="decimal" aria-label={`Quantity for line ${i + 1}`} value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></td>
                <td className="num"><input inputMode="decimal" aria-label={`Rate for line ${i + 1}`} placeholder={p ? p.price : ""} value={l.price} onChange={(e) => upd(i, { price: e.target.value })} /></td>
                <td className={`num ${short ? "neg" : ""}`}>{p ? Number(p.available ?? 0).toLocaleString("en-IN") : ""}</td>
                <td><button className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`} title="Remove line">✕</button></td>
              </tr>
            );
          })}
          <tr className="total"><td><button className="link" onClick={() => setLines([...lines, { product_id: null, text: "", qty: "", price: "" }])}>+ Add line</button></td><td></td><td className="num">Total</td><td className="num">{inr(total.toFixed(2))}</td><td></td></tr>
        </tbody>
      </table>
    </div>
  );
}

export const toApi = (lines: EditLine[]) =>
  lines.filter((l) => l.qty !== "" || l.product_id).map((l) => ({ product_id: l.product_id, text: l.text, qty: l.qty || "0", price: l.price === "" ? null : l.price }));
