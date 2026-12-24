"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, day, inr, Instrument, newId, num, pct } from "@/lib/api";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { Empty, Help, Term } from "@/lib/ui";

type Size = { qty: number; value: number; capped_by: string; risk_budget: number; loss_at_stop: number; loss_at_stop_pct: number; loss_if_gap: number; position_pct: number; stop_pct: number; reward_to_risk: number | null; gain_at_target: number | null; capital: number; risk_pct: number };
type PlanRow = { id: number; symbol: string; entry: number; stop: number; target: number | null; qty: number; notes: string; created_at: string };

function Planner() {
  const { me } = useMe();
  const qs = useSearchParams();
  const inst = useLoad<Instrument[]>("/instruments");
  const plans = useLoad<PlanRow[]>("/plans");
  const [f, setF] = useState({ symbol: qs.get("symbol") ?? "", entry: qs.get("entry") ?? "", stop: "", target: "", capital: String(me.settings.capital), risk_pct: String(me.settings.risk_pct), notes: "" });
  const [size, setSize] = useState<Size | null>(null);
  const [err, setErr] = useState("");
  const a = useAction();
  useEffect(() => {
    if (!f.symbol || !f.entry || !f.stop) { setSize(null); setErr(""); return; }
    const t = setTimeout(() => {
      api.post<Size>("/plans/size", { symbol: f.symbol, entry: Number(f.entry), stop: Number(f.stop), target: f.target ? Number(f.target) : null, capital: Number(f.capital), risk_pct: Number(f.risk_pct) })
        .then((s) => { setSize(s); setErr(""); }).catch((e) => { setSize(null); setErr(e.message); });
    }, 250);
    return () => clearTimeout(t);
  }, [f.symbol, f.entry, f.stop, f.target, f.capital, f.risk_pct]);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const save = () => a.run(async () => { await api.post("/plans", { ...f, entry: Number(f.entry), stop: Number(f.stop), target: f.target ? Number(f.target) : null, capital: Number(f.capital), risk_pct: Number(f.risk_pct) }); plans.load(); });
  const practise = () => a.run(async () => {
    if (!size) return;
    const r = await api.post<{ order: { status: string; reason: string } }>("/paper/orders", { client_order_id: newId("plan"), symbol: f.symbol, side: "buy", qty: size.qty });
    a.setError(r.order.status === "filled" ? `SIMULATED buy of ${size.qty} ${f.symbol} filled. See Paper trading.` : `Paper order ${r.order.status}: ${r.order.reason}`);
  });
  return (
    <>
      <h1>Plan a trade</h1>
      <p className="lead">Decide how many shares to buy so that, if your stop is hit, you lose only the amount you chose.</p>
      <Help id="plan" title="How sizing works">
        Shares = (capital × risk %) ÷ (entry − stop), rounded down, and never more than your per-stock limit ({me.settings.stock_limit_pct}% of capital). Charges are included in the loss figures. A gap down can skip your stop, so the &ldquo;bad gap&rdquo; line shows a loss of twice the stop distance.
      </Help>
      <div className="grid two">
        <section className="card">
          <div className="field"><label htmlFor="ps">Stock</label><select id="ps" value={f.symbol} onChange={set("symbol")}><option value="">Choose…</option>{(inst.data ?? []).filter((i) => i.kind === "stock").map((i) => <option key={i.symbol}>{i.symbol}</option>)}</select></div>
          <div className="row">
            <div className="field"><label htmlFor="pe">Entry price (₹)</label><input id="pe" type="number" step="0.05" value={f.entry} onChange={set("entry")} /></div>
            <div className="field"><label htmlFor="pst"><Term tip="The price where you admit you were wrong and sell.">Stop loss</Term> (₹)</label><input id="pst" type="number" step="0.05" value={f.stop} onChange={set("stop")} /></div>
            <div className="field"><label htmlFor="pt">Target (₹, optional)</label><input id="pt" type="number" step="0.05" value={f.target} onChange={set("target")} /></div>
          </div>
          <details><summary className="small">Capital and risk ({inr(Number(f.capital), 0)}, {f.risk_pct}% per trade)</summary>
            <div className="row" style={{ marginTop: ".5rem" }}>
              <div className="field"><label htmlFor="pc">Capital (₹)</label><input id="pc" type="number" value={f.capital} onChange={set("capital")} /></div>
              <div className="field"><label htmlFor="pr">Risk per trade (% of capital)</label><input id="pr" type="number" step="0.1" value={f.risk_pct} onChange={set("risk_pct")} /></div>
            </div>
          </details>
          <div className="field"><label htmlFor="pn">Notes (why, and what would make you cancel)</label><textarea id="pn" value={f.notes} onChange={set("notes")} /></div>
        </section>
        <section className="card" aria-live="polite">
          <h2>Result</h2>
          {size ? (
            <>
              <p style={{ fontSize: "1.6rem", margin: ".2rem 0" }}><b>{num(size.qty)} shares</b></p>
              <p className="small muted">{inr(size.value, 0)} · {pct(size.position_pct, 1, false)} of capital · limited by {size.capped_by}</p>
              <table className="tbl"><tbody>
                <tr><td>Loss if the stop is hit (with charges)</td><td className="num down">{inr(size.loss_at_stop, 0)} ({pct(size.loss_at_stop_pct, 2, false)})</td></tr>
                <tr><td>Loss on a bad gap (2× the stop distance)</td><td className="num down">{inr(size.loss_if_gap, 0)}</td></tr>
                <tr><td>Stop distance</td><td className="num">{pct(size.stop_pct, 1, false)} below entry</td></tr>
                {size.reward_to_risk != null ? <tr><td><Term tip="How much you aim to make for each rupee you risk.">Reward to risk</Term></td><td className="num">{num(size.reward_to_risk, 1)} : 1</td></tr> : null}
                {size.gain_at_target != null ? <tr><td>Gain at target (after charges)</td><td className="num up">{inr(size.gain_at_target, 0)}</td></tr> : null}
              </tbody></table>
              <div className="row" style={{ marginTop: ".8rem" }}>
                <button className="primary" onClick={save} disabled={a.busy}>Save plan</button>
                <button onClick={practise} disabled={a.busy || size.qty < 1}>Practise it on paper (SIMULATED)</button>
              </div>
            </>
          ) : <Empty title={err || "Enter a stock, an entry and a stop"}>The answer updates as you type.</Empty>}
          <p className="err" role="alert">{a.error}</p>
        </section>
      </div>
      <section className="card" style={{ marginTop: "1rem" }}>
        <h2>Saved plans</h2>
        {plans.data?.length ? (
          <table className="tbl"><thead><tr><th>Saved</th><th>Stock</th><th className="num">Entry ₹</th><th className="num">Stop ₹</th><th className="num">Target ₹</th><th className="num">Shares</th><th>Notes</th></tr></thead>
            <tbody>{plans.data.map((p) => <tr key={p.id}><td>{day(p.created_at)}</td><td>{p.symbol}</td><td className="num">{num(p.entry, 2)}</td><td className="num">{num(p.stop, 2)}</td><td className="num">{num(p.target, 2)}</td><td className="num">{num(p.qty)}</td><td className="small">{p.notes}</td></tr>)}</tbody></table>
        ) : <Empty title="No saved plans" />}
      </section>
    </>
  );
}

export default function PlanPage() {
  return <Suspense fallback={<p className="muted">Loading…</p>}><Planner /></Suspense>;
}
