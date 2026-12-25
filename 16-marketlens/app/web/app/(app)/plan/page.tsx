"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { api, DataMeta, day, inr, Instrument, newId, num, pct } from "@/lib/api";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { DataTag, Empty, Help, Term } from "@/lib/ui";

type Size = { qty: number; value: number; capped_by: string; risk_budget: number; loss_at_stop: number; loss_at_stop_pct: number; loss_if_gap: number; position_pct: number; stop_pct: number; reward_to_risk: number | null; gain_at_target: number | null; capital: number; risk_pct: number;
  product: string; nse: { tick: number; off_tick: string[]; suggested: Record<string, number | null>; warnings: string[];
    band: { pct: number | null; lower?: number; upper?: number; series: string; source: string; note?: string } | null } };
type Odds = { runs: number; horizon: number; days_used: number; reward_to_risk: number; p_target: number; p_stop: number; p_neither: number;
  avg_r_gross: number; avg_r_net: number; r_percentiles: Record<string, number>; median_days_to_exit: number | null;
  history: { starts: number; target: number; stop: number; neither: number; avg_r_gross: number | null };
  charges_round_trip_at_stop: number; verdict: string; limits: string[]; data: DataMeta };
type PlanRow = { id: number; symbol: string; entry: number; stop: number; target: number | null; qty: number; notes: string; created_at: string };

function Planner() {
  const { me } = useMe();
  const qs = useSearchParams();
  const inst = useLoad<Instrument[]>("/instruments");
  const plans = useLoad<PlanRow[]>("/plans");
  const [f, setF] = useState({ symbol: qs.get("symbol") ?? "", entry: qs.get("entry") ?? "", stop: "", target: "", capital: String(me.settings.capital), risk_pct: String(me.settings.risk_pct), notes: "", product: "delivery", horizon: "20" });
  const [odds, setOdds] = useState<Odds | null>(null);
  const oa = useAction();
  const [size, setSize] = useState<Size | null>(null);
  const [err, setErr] = useState("");
  const a = useAction();
  useEffect(() => {
    if (!f.symbol || !f.entry || !f.stop) { setSize(null); setErr(""); return; }
    const t = setTimeout(() => {
      api.post<Size>("/plans/size", { symbol: f.symbol, entry: Number(f.entry), stop: Number(f.stop), target: f.target ? Number(f.target) : null, capital: Number(f.capital), risk_pct: Number(f.risk_pct), product: f.product })
        .then((s) => { setSize(s); setErr(""); }).catch((e) => { setSize(null); setErr(e.message); });
    }, 250);
    return () => clearTimeout(t);
  }, [f.symbol, f.entry, f.stop, f.target, f.capital, f.risk_pct, f.product]);
  useEffect(() => setOdds(null), [f.symbol, f.entry, f.stop, f.target, f.product, f.horizon]);
  const runOdds = () => oa.run(async () => {
    setOdds(await api.post<Odds>("/plans/odds", { symbol: f.symbol, entry: Number(f.entry), stop: Number(f.stop), target: Number(f.target),
      capital: Number(f.capital), risk_pct: Number(f.risk_pct), product: f.product, horizon: Number(f.horizon) }));
  });
  const useSuggested = () => size && setF({ ...f, ...Object.fromEntries(size.nse.off_tick.map((k) => [k, String(size.nse.suggested[k])])) });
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
          <div className="row">
          <div className="field"><label htmlFor="ps">Stock</label><select id="ps" value={f.symbol} onChange={set("symbol")}><option value="">Choose…</option>{(inst.data ?? []).filter((i) => i.kind === "stock").map((i) => <option key={i.symbol}>{i.symbol}</option>)}</select></div>
          <div className="field"><label htmlFor="pp"><Term tip="Delivery (CNC) holds the shares; intraday (MIS) must be closed the same day and has lower charges (STT on the sell side only).">Product</Term></label>
            <select id="pp" value={f.product} onChange={set("product")}><option value="delivery">Delivery (CNC)</option><option value="intraday">Intraday (MIS)</option></select></div>
          </div>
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
              {size.nse.warnings.length ? (
                <div className="small warn" role="status" style={{ marginTop: ".6rem" }}>
                  {size.nse.warnings.map((w) => <p key={w} style={{ margin: ".2rem 0" }}>{w}</p>)}
                  {size.nse.off_tick.length ? <button className="link small" onClick={useSuggested}>Use NSE tick prices</button> : null}
                </div>) : null}
              {size.nse.band ? <p className="small muted">{size.nse.band.pct != null
                ? <>Today&rsquo;s price band {size.nse.band.pct}%: {inr(size.nse.band.lower)} to {inr(size.nse.band.upper)} ({size.nse.band.series}).</>
                : <>{size.nse.band.note ?? "No fixed price band"} ({size.nse.band.series}).</>} {size.nse.band.source}</p> : null}
              {f.product === "intraday" ? <p className="small muted">Intraday: close it the same day; brokers square off open MIS positions automatically shortly before 15:30. Charges use Zerodha&rsquo;s intraday (MIS) rates.</p> : null}
              <div className="row" style={{ marginTop: ".8rem" }}>
                <button className="primary" onClick={save} disabled={a.busy}>Save plan</button>
                <button onClick={practise} disabled={a.busy || size.qty < 1}>Practise it on paper (SIMULATED)</button>
              </div>
            </>
          ) : <Empty title={err || "Enter a stock, an entry and a stop"}>The answer updates as you type.</Empty>}
          <p className="err" role="alert">{a.error}</p>
        </section>
      </div>
      <section className="card" style={{ marginTop: "1rem" }} aria-live="polite">
        <div className="row spread">
          <h2 style={{ margin: 0 }}>Odds: target or stop first?</h2>
          <div className="row">
            <label htmlFor="ph" className="small">Within</label>
            <select id="ph" value={f.horizon} onChange={set("horizon")} style={{ width: "auto" }}>{[5, 10, 20, 40, 60].map((h) => <option key={h} value={h}>{h} trading days</option>)}</select>
            <button onClick={runOdds} disabled={oa.busy || !size || !f.target}>{oa.busy ? "Replaying…" : "Run 10,000 replays"}</button>
          </div>
        </div>
        <Help id="odds" title="How the odds are worked out">
          MarketLens takes this stock&rsquo;s own daily moves from the last year, shuffles them in 5-day blocks to build 10,000 possible futures, and checks whether each one reaches your target or your stop first.
          It also replays every past day as if you had bought then. A gap through the stop fills at the open, and when both are touched on one day it counts the stop. This describes the past; it is not a forecast.
        </Help>
        {odds ? (
          <>
            <div className="grid kpis">
              <div className="card"><div className="small muted">Target first</div><div style={{ fontSize: "1.5rem" }} className="up">{pct(odds.p_target, 0, false)}</div></div>
              <div className="card"><div className="small muted">Stop first</div><div style={{ fontSize: "1.5rem" }} className="down">{pct(odds.p_stop, 0, false)}</div></div>
              <div className="card"><div className="small muted">Neither in {odds.horizon} days</div><div style={{ fontSize: "1.5rem" }}>{pct(odds.p_neither, 0, false)}</div></div>
              <div className="card"><div className="small muted">Average result after charges</div><div style={{ fontSize: "1.5rem" }} className={odds.avg_r_net >= 0 ? "up" : "down"}>{odds.avg_r_net >= 0 ? "+" : ""}{num(odds.avg_r_net, 2)}R</div></div>
            </div>
            <p>{odds.verdict}</p>
            <table className="tbl"><tbody>
              <tr><td>Reward to risk</td><td className="num">{num(odds.reward_to_risk, 1)} : 1</td></tr>
              <tr><td>Middle half of outcomes</td><td className="num">{num(odds.r_percentiles.p25, 2)}R to {num(odds.r_percentiles.p75, 2)}R</td></tr>
              <tr><td>Typical days until an exit</td><td className="num">{odds.median_days_to_exit != null ? num(odds.median_days_to_exit, 0) : "-"}</td></tr>
              <tr><td>History: {num(odds.history.starts)} past starting days</td><td className="num">{num(odds.history.target)} target · {num(odds.history.stop)} stop · {num(odds.history.neither)} neither</td></tr>
              <tr><td>Round-trip charges if stopped out</td><td className="num">{inr(odds.charges_round_trip_at_stop, 0)}</td></tr>
            </tbody></table>
            <p className="dataline"><DataTag data={odds.data} /> {odds.days_used} daily moves used.</p>
            <ul className="small muted">{odds.limits.map((l) => <li key={l}>{l}</li>)}</ul>
          </>
        ) : <p className="small muted">{!f.target ? "Add a target to see how often it came before the stop." : "Press the button to replay this plan."}</p>}
        <p className="err" role="alert">{oa.error}</p>
      </section>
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
