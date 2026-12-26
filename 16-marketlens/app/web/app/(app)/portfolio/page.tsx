"use client";
import Link from "next/link";
import { useState } from "react";
import { api, DataMeta, day, inr, Instrument, num, pct } from "@/lib/api";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { Change, commonSource, DataLine, DataTag, Empty, Gain, Help, Insight, Kpi, LineChart, RowTag, Term } from "@/lib/ui";

type Holding = { symbol: string; qty: number; avg_cost: number; cost: number; price: number | null; value: number | null; unrealized: number | null; unrealized_pct: number | null; weight: number | null; sector: string; data: DataMeta };
type Summary = {
  holdings: Holding[]; cash: number; invested: number; total: number; realized: number; unrealized: number; fees: number; start_cash: number;
  cash_tracked: boolean; partial: boolean; excluded_symbols: string[];
  sectors: { sector: string; value: number; weight: number }[]; warnings: { code: string; text: string }[];
  transactions: { id: number; d: string; symbol: string; side: string; qty: number; price: number; fees: number; note: string }[]; any_sample: boolean;
  moved?: { up: Mover[]; down: Mover[]; total: number; concentration: string[]; note: string };
};
type Mover = { symbol: string; gain: number; sold: boolean };
type Perf = { points: { d: string; account: number; index: number; drawdown: number }[]; benchmark: DataMeta; max_drawdown: number; account_return?: number; index_return?: number; vs_index?: string; note: string };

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
  const importCsv = () => a.run(async () => { const r = await api.post<{ imported: number; duplicates: number; skipped: number; errors: string[] }>("/transactions/import", { csv }); setCsv(""); a.setError(`Imported ${r.imported} transactions.` + (r.duplicates ? ` ${r.duplicates} already held, skipped.` : "") + (r.skipped ? ` ${r.skipped} bad rows skipped: ${r.errors.slice(0, 3).join("; ")}` : "")); reload(); });
  const d = s.data;
  if (s.error) return <p className="err">{s.error}</p>;
  if (!d) return <p className="muted">Loading your portfolio…</p>;
  const src = commonSource(d.holdings.map((h) => h.data));
  const mv = d.moved;
  const otherWarn = d.warnings.filter((w) => !w.code.endsWith("CONCENTRATION"));
  return (
    <>
      <div className="row spread">
        <div><h1>Portfolio</h1><p className="lead">Your real holdings, from the transactions you enter or import. Nothing is linked to a broker.</p></div>
        <button className="primary" onClick={() => setShow(!show)}>{show ? "Close" : "Add a transaction"}</button>
      </div>
      <Help id="portfolio" title="How the numbers are worked out">
        <ul>
          <li>Average cost: each buy adds its price plus charges; a sell takes out shares at the average cost, and the difference is your realised gain.</li>
          <li>{d.cash_tracked ? <>Account value = cash + holdings at the last close. Cash starts at your opening cash ({inr(d.start_cash, 0)}, in Settings); deposits are not modelled.</> : <>Account value = holdings at the last close. No cash is assumed: set your opening cash in Settings to track cash too.</>}</li>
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
      <div className="grid kpis k4">
        <Kpi label={d.partial ? "Account value (partial)" : "Account value"} value={inr(d.total, 0)} sub={d.partial ? `leaves out ${d.excluded_symbols.join(", ")} (no live price)` : d.cash_tracked ? "shares + cash" : "shares only (no opening cash set)"} />
        <Kpi label="In shares" value={inr(d.invested, 0)} sub={`${pct(d.total ? d.invested / d.total : 0, 0, false)} of the account`} />
        <Kpi label="Cash" value={inr(d.cash, 0)} sub={`${pct(d.total ? d.cash / d.total : 0, 0, false)} of the account`} />
        <Kpi label="Unrealised gain" value={<Gain v={d.unrealized} />} sub="on shares you still hold" />
      </div>
      <div className="grid kpis k3">
        <Kpi label="Realised gain" value={<Gain v={d.realized} />} sub="from sales, after charges" />
        <Kpi label="Since first trade" value={<Change v={p.data?.account_return} dp={1} />} sub={<>Nifty 50: {pct(p.data?.index_return ?? null, 1)}</>} />
        <Kpi label={"Worst fall from a peak"} value={<span className="down">{pct(p.data?.max_drawdown ?? null, 1)}</span>} sub={<Term tip="Drawdown: how far the account value fell from its previous high.">drawdown, since first trade</Term>} />
      </div>
      {otherWarn.length ? <div className="flag">{otherWarn.map((w) => <p key={w.text} className="small">⚠ {w.text}</p>)}</div> : null}
      <section className="card">
        <div className="row spread"><h2 style={{ margin: 0 }}>Holdings</h2><DataTag data={src} /></div>
        {d.holdings.length ? (
          <div className="table-wrap"><table className="tbl stack">
            <thead><tr><th>Stock</th><th className="num">Shares</th><th className="num hide-t">Avg cost ₹</th><th className="num">Last close ₹</th><th className="num">Value ₹</th><th className="num">Gain</th><th className="num hide-t">Of account</th></tr></thead>
            <tbody>{d.holdings.map((h) => (
              <tr key={h.symbol}><td className="sym"><Link href={`/research/${h.symbol}`}>{h.symbol}</Link> <RowTag data={h.data} common={src} /> <span className="small muted">{h.sector}</span></td>
                <td className="num" data-label="Shares">{num(h.qty)}</td><td className="num hide-t" data-label="Average cost">{num(h.avg_cost, 2)}</td><td className="num" data-label="Last close">{num(h.price, 2)}</td><td className="num" data-label="Value">{num(h.value)}</td>
                <td className="num wide" data-label="Gain or loss"><span><Gain v={h.unrealized} /> <Change v={h.unrealized_pct} dp={1} /></span></td>
                <td className="num hide-t" data-label="Share of account">{pct(h.weight, 1, false)}</td></tr>
            ))}</tbody>
          </table></div>
        ) : <Empty title="No holdings yet">Add a transaction, or import your broker&apos;s tradebook as CSV.</Empty>}
        {d.any_sample ? <p className="dataline"><span className="tag tag-sample">SAMPLE</span> Some holdings are valued at SAMPLE prices (not real). {me.settings.data_mode === "sample" ? "Switch to live prices in Settings & data." : "Get the latest prices on Today."}</p> : null}
      </section>
      {mv && (mv.up.length || mv.down.length) ? (
        <section className="card">
          <h2>What moved your account</h2>
          <p className="small muted">Gain or loss in rupees per stock since you bought it, after charges, including shares already sold. Together: <Gain v={mv.total} />.</p>
          <div className="grid two">
            {([["Helped most", mv.up, "No stock is up yet."], ["Held back most", mv.down, "No stock is down."]] as const).map(([title, xs, empty]) => (
              <div key={title}><h3 className="h3">{title}</h3>
                {xs.length ? <table className="tbl"><tbody>{xs.map((x) => <tr key={x.symbol}><td><Link href={`/research/${x.symbol}`}>{x.symbol}</Link>{x.sold ? <small className="muted"> sold</small> : null}</td><td className="num"><Gain v={x.gain} /></td></tr>)}</tbody></table>
                  : <p className="small muted">{empty}</p>}
              </div>
            ))}
          </div>
          <p className={"small " + (mv.concentration.length ? "warn" : "muted")} style={{ marginTop: ".5rem" }}>{mv.note}</p>
        </section>
      ) : null}
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <section className="card">
          <h2>You vs the Nifty 50 (both start at 100)</h2>
          {p.data?.points.length ? (
            <>
              <Insight>{p.data.vs_index}</Insight>
              <LineChart dates={p.data.points.map((x) => x.d)} format={(v) => num(v, 0)} series={[
                { name: "Your account", color: "var(--s1)", values: p.data.points.map((x) => x.account) },
                { name: "Nifty 50", color: "var(--s2)", values: p.data.points.map((x) => x.index) },
              ]} />
              <p className="small muted">{p.data.note}</p>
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
          <div className="table-wrap"><table className="tbl sticky1">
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
