"use client";
import { confClass, inr, Product } from "./api";
import { useMe } from "./shell";

export type EditLine = { product_id: number | null; text: string; qty: string; price: string; hint?: { conf: number; source: string } };

/** How far a typed rate is from the list price, when it is beyond the company's tolerance (the server would stop the order). */
export function offList(price: string, p: Product | undefined, tolerancePct: number): number | null {
  if (!p || price === "" || !Number(p.price)) return null;
  const pct = ((Number(price) - Number(p.price)) / Number(p.price)) * 100;
  return Math.abs(pct) > tolerancePct ? Math.round(pct * 10) / 10 : null;
}

/** Editable order lines. Price left empty means the list price. On a phone each line stacks into a small card. */
export function LinesEditor({ lines, setLines, products }: { lines: EditLine[]; setLines: (l: EditLine[]) => void; products: Product[] }) {
  const { me } = useMe();
  const tol = Number(me.company.price_tolerance_pct || 5);
  const byId = new Map(products.map((p) => [p.id, p]));
  const upd = (i: number, patch: Partial<EditLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((a, l) => {
    const p = l.product_id ? byId.get(l.product_id) : undefined;
    const price = l.price !== "" ? Number(l.price) : Number(p?.price ?? 0);
    return a + (Number(l.qty) || 0) * (price || 0);
  }, 0);
  return (
    <div className="table-wrap">
      <table className="tbl lines">
        <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Available</th><th><span className="sr-only">Remove</span></th></tr></thead>
        <tbody>
          {lines.map((l, i) => {
            const p = l.product_id ? byId.get(l.product_id) : undefined;
            const short = p && Number(l.qty) > Number(p.available ?? 0);
            const off = offList(l.price, p, tol);
            return (
              <tr key={i}>
                <td className="item">
                  {l.text && !p && <div className="small warn">“{l.text}” is not in the product list</div>}
                  <select aria-label={`Product for line ${i + 1}`} value={l.product_id ?? ""} onChange={(e) => upd(i, { product_id: e.target.value ? Number(e.target.value) : null })}>
                    <option value="">Pick a product…</option>
                    {products.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                  </select>
                  {l.hint && <span className="src">{l.hint.source}<span className={`conf ${confClass(l.hint.conf)}`}>{Math.round(l.hint.conf * 100)}%</span></span>}
                </td>
                <td className="num" data-label="Qty"><input inputMode="decimal" aria-label={`Quantity for line ${i + 1}`} value={l.qty} onChange={(e) => upd(i, { qty: e.target.value })} /></td>
                <td className="num" data-label="Rate">
                  <input inputMode="decimal" aria-label={`Rate for line ${i + 1}`} placeholder={p ? p.price : ""} value={l.price} onChange={(e) => upd(i, { price: e.target.value })} />
                  {off !== null && p && (
                    <span className="src warn" title={`More than ${tol}% from the list price: the order will wait for a manager to accept the price`}>
                      list {inr(p.price)} ({off > 0 ? "+" : ""}{off}%) <button className="link small" onClick={() => upd(i, { price: "" })}>use list</button>
                    </span>
                  )}
                </td>
                <td className={`num ${short ? "neg" : ""}`} data-label="Available" title={short ? "Less available than ordered: the order will be backordered" : undefined}>
                  {p ? Number(p.available ?? 0).toLocaleString("en-IN") : ""}{short ? " (short)" : ""}
                </td>
                <td className="rm"><button className="link" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={`Remove line ${i + 1}`} title="Remove line">✕</button></td>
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
