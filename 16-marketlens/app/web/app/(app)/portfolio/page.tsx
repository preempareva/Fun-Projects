"use client";
import Link from "next/link";
import { useState } from "react";
import { api, DataMeta, day, inr, Instrument, num, pct } from "@/lib/api";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { Change, DataLine, DataTag, Empty, Help, Kpi, LineChart, Term } from "@/lib/ui";

type Holding = { symbol: string; qty: number; avg_cost: number; cost: number; price: number | null; value: number | null; unrealized: number | null; unrealized_pct: number | null; weight: number | null; sector: string; data: DataMeta };
type Summary = {
  holdings: Holding[]; cash: number; invested: number; total: number; realized: number; unrealized: number; fees: number; start_cash: number;
  sectors: { sector: string; value: number; weight: number }[]; warnings: { code: string; text: string }[];
  transactions: { id: number; d: string; symbol: string; side: string; qty: number; price: number; fees: number; note: string }[]; any_sample: boolean;
};
type Perf = { points: { d: string; account: number; index: number; drawdown: number }[]; benchmark: DataMeta; max_drawdown: number; account_return?: number; index_return?: number; note: string };

export default function PortfolioPage() {
  const { me } = useMe();
  const s = useLoad<Summary>("/portfolio");
  const p = useLoad<Perf>("/portfolio/performance");
  const inst = useLoad<Instrument[]>("/instruments");
  const a = useAction();
  const [show, setShow] = useState(false);
  const [csv, setCsv] = useState("");
  const [t, setT] = useState({ d: new Date().toISOString().slice(0, 10), symbol: "", side: "buy", qty: "", price: "", fees: "" });
  const reload = () => { s.load(); p.load(); };
  const add = () => a.run(async () => {
    await api.post("/transactions", { ...t, qty: Number(t.qty), price: Number(t.price), fees: t.fees === "" ? null : Number(t.fees) });
    setT({ ...t, qty: "", price: "", fees: "" }); setShow(false); reload();
  });
  const del = (id: number) => a.run(async () => { await api.del(`/transactions/${id}`); reload(); });
  const importCsv = () => a.run(async () => { const r = await api.post<{ imported: number }>("/transactions/import", { csv }); setCsv(""); a.setError(`Imported ${r.imported} transactions.`); reload(); });
  const d = s.data;
  if (s.error) return <p className="err">{s.error}</p>;
  if (!d) return <p className="muted">Loading your portfolio…</p>;
  return (
    <>
      <div className="row spread">
        <div><h1>Portfolio</h1><p className="lead">Your real holdings, from the transactions you enter or import. Nothing is linked to a broker.</p></div>
        <button className="primary" onClick={() => setShow(!show)}>{show ? "Close" : "Add a transaction"}</button>
      </div>
      <Help id="portfolio" title="How the numbers are worked out">
        <ul>
          <li>Average cost: each buy adds its price plus charges; a sell takes out shares at the average cost, and the difference is your realised gain.</li>
          <li>Account value = cash + holdings at the last close. Cash starts at your starting cash ({inr(d.start_cash, 0)}, in Settings); deposits are not modelled.</li>
          <li>If you leave charges empty, MarketLens estimates them (brokerage, STT, exchange, SEBI, stamp duty, GST).</li>
        </ul>
      </Help>
      {show ? (
        <section className="card">
          <h2>Add a transaction</h2>
          <div className="row">
            <div className="field"><label htmlFor="td">Date</label><input id="td" type="date" value={t.d} onChange={(e) => setT({ ...t, d: e.target.value })} /></div>
            <div className="field"><label htmlFor="ts">Stock</label><select id="ts" value={t.symbol} onChange={(e) => setT({ ...t, symbol: e.target.value })}><option value="">Choose…</option>{(inst.data ?? []).filter((i) => i.kind === "stock").map((i) => <option key={i.symbol}>{i.symbol}</option>)}</select></div>
            <div className="field"><label htmlFor="tside">Buy or sell</label><select id="tside" value={t.side} onChange={(e) => setT({ ...t, side: e.target.value })}><option value="buy">Buy</option><option value="sell">Sell</option></select></div>
            <div className="field"><label htmlFor="tq">Shares</label><input id="tq" type="number" min={1} step={1} value={t.qty} onChange={(e) => setT({ ...t, qty: e.target.value })} /></div>
            <div className="field"><label htmlFor="tp">Price per share (₹)</label><input id="tp" type="number" step="0.05" value={t.price} onChange={(e) => setT({ ...t, price: e.target.value })} /></div>
            <div className="field"><label htmlFor="tf">Charges (₹, empty = estimate)</label><input id="tf" type="number" step="0.01" value={t.fees} onChange={(e) => setT({ ...t, fees: e.target.value })} /></div>
          </div>
          <button className="primary" disabled={!t.symbol || !t.qty || !t.price || a.busy} onClick={add}>Save</button>
          <details style={{ marginTop: ".8rem" }}><summary className="small">Or import many from a CSV</summary>
            <p className="small muted">Columns: date, symbol, side, qty, price, fees (optional). Dates like 2026-12-01 or 01-12-2026. All rows are checked first; if one is wrong, nothing is saved.</p>
            <textarea aria-label="Transactions CSV" value={csv} onChange={(e) => setCsv(e.target.value)} placeholder={"date,symbol,side,qty,price,fees\n2026-11-02,TCS,buy,10,3450,25"} />
            <button disabled={!csv || a.busy} onClick={importCsv}>Import</button>
          </details>
        </section>
      ) : null}
      <p className="err" role="alert">{a.error}</p>
      <div className="grid kpis">
        <Kpi label="Account value" value={inr(d.total, 0)} sub={`cash ${inr(d.cash, 0)}`} />
        <Kpi label="Unrealised gain" value={<span className={d.unrealized >= 0 ? "up" : "down"}>{inr(d.unrealized, 0)}</span>} sub="on shares you still hold" />
        <Kpi label="Realised gain" value={<span className={d.realized >= 0 ? "up" : "down"}>{inr(d.realized, 0)}</span>} sub="from sales, after charges" />
        <Kpi label={"Worst fall from a peak"} value={pct(p.data?.max_drawdown ?? null, 1)} sub={<Term tip="Drawdown: how far the account value fell from its previous high.">drawdown, since first trade</Term>} />
      </div>
      {d.warnings.length ? <div className="flag">{d.warnings.map((w) => <p key={w.text} className="small">⚠ {w.text}</p>)}</div> : null}
      <section className="card">
        <h2>Holdings</h2>
        {d.holdings.length ? (
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Stock</th><th className="num">Shares</th><th className="num">Avg cost ₹</th><th className="num">Last close ₹</th><th className="num">Value ₹</th><th className="num">Gain</th><th className="num">Of account</th></tr></thead>
            <tbody>{d.holdings.map((h) => (
              <tr key={h.symbol}><td><Link href={`/research/${h.symbol}`}>{h.symbol}</Link> <DataTag data={h.data} /> <span className="small muted">{h.sector}</span></td>
                <td className="num">{num(h.qty)}</td><td className="num">{num(h.avg_cost, 2)}</td><td className="num">{num(h.price, 2)}</td><td className="num">{num(h.value)}</td>
                <td className="num"><span className={(h.unrealized ?? 0) >= 0 ? "up" : "down"}>{inr(h.unrealized, 0)}</span> <Change v={h.unrealized_pct} dp={1} /></td>
                <td className="num">{pct(h.weight, 1, false)}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty title="No holdings yet">Add a transaction, or import your broker&apos;s tradebook as CSV.</Empty>}
        {d.any_sample ? <p className="dataline"><span className="tag tag-sample">SAMPLE</span> Some holdings are valued at SAMPLE prices (not real). {me.settings.data_mode === "sample" ? "Switch to live prices in Settings & data." : "Get the latest prices on Today."}</p> : null}
      </section>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <section className="card">
          <h2>You vs the Nifty 50 (both start at 100)</h2>
          {p.data?.points.length ? (
            <>
              <LineChart dates={p.data.points.map((x) => x.d)} format={(v) => num(v, 0)} series={[
                { name: "Your account", color: "var(--s1)", values: p.data.points.map((x) => x.account) },
                { name: "Nifty 50", color: "var(--s2)", values: p.data.points.map((x) => x.index) },
              ]} />
              <p className="small">Your account <Change v={p.data.account_return} dp={1} /> vs Nifty 50 <Change v={p.data.index_return} dp={1} /> over the same days. {p.data.note}</p>
              <DataLine data={p.data.benchmark} />
            </>
          ) : <Empty title="Not enough history">{p.data?.note}</Empty>}
        </section>
        <section className="card">
          <h2>By sector (% of account)</h2>
          {d.sectors.length ? d.sectors.map((x) => (
            <div className="bar" key={x.sector}><span>{x.sector}</span><span className="track"><span className={"fill" + (x.weight * 100 > me.settings.sector_limit_pct ? " over" : "")} style={{ width: `${Math.min(100, x.weight * 100)}%` }} /></span><span className="small">{pct(x.weight, 0, false)}</span></div>
          )) : <Empty title="No holdings" />}
          <p className="small muted">Your limits: {me.settings.stock_limit_pct}% per stock, {me.settings.sector_limit_pct}% per sector (change in Settings).</p>
        </section>
      </div>
      <section className="card" style={{ marginTop: "1rem" }}>
        <details><summary>Transactions ({d.transactions.length})</summary>
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Date</th><th>Stock</th><th>Side</th><th className="num">Shares</th><th className="num">Price ₹</th><th className="num">Charges ₹</th><th></th></tr></thead>
            <tbody>{[...d.transactions].reverse().map((x) => (
              <tr key={x.id}><td>{day(x.d)}</td><td>{x.symbol}</td><td>{x.side}</td><td className="num">{num(x.qty)}</td><td className="num">{num(x.price, 2)}</td><td className="num">{num(x.fees, 2)}</td>
                <td><button className="link small" onClick={() => { if (confirm(`Delete ${x.side} ${x.qty} ${x.symbol} on ${x.d}?`)) del(x.id); }}>Delete</button></td></tr>
            ))}</tbody>
          </table></div>
        </details>
      </section>
    </>
  );
}
