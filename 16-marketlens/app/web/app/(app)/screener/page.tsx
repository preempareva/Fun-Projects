"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, DataMeta, inr, num, pct } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { commonSource, DataTag, Empty, Help, Insight, RowTag } from "@/lib/ui";

type Filter = { field: string; op: string; value: number };
type Result = {
  rows: ({ symbol: string; name: string; sector: string; price: number; chg1m: number | null; pe: number | null; roe_pct: number | null; rsi14: number | null; passed: boolean; checks: { ok: boolean; text: string }[]; data: DataMeta })[];
  passed: number; summary: { text: string } | null; fields: Record<string, { label: string; unit: string }>; presets: { id: string; name: string; filters: Filter[]; sort_by: string }[]; note: string;
};

export default function ScreenerPage() {
  const [filters, setFilters] = useState<Filter[]>([{ field: "roe_pct", op: ">=", value: 15 }, { field: "debt_to_equity", op: "<=", value: 1 }, { field: "pe", op: "<=", value: 40 }]);
  const [sortBy, setSortBy] = useState("roe_pct");
  const [res, setRes] = useState<Result | null>(null);
  const a = useAction();
  const run = (f = filters, s = sortBy) => a.run(async () => setRes(await api.post<Result>("/screener", { filters: f, sort_by: s })));
  const wl = useLoad<{ symbol: string }[]>("/watchlist");
  const watching = new Set((wl.data ?? []).map((w) => w.symbol));
  const newPass = (res?.rows ?? []).filter((r) => r.passed && !watching.has(r.symbol)).map((r) => r.symbol);
  const watch = (syms: string[]) => a.run(async () => { for (const s of syms) await api.post("/watchlist", { symbol: s }); wl.load(); a.setError(""); });
  useEffect(() => { run(); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const src = commonSource((res?.rows ?? []).map((r) => r.data));
  const set = (i: number, k: keyof Filter, v: string) => setFilters(filters.map((f, j) => (j === i ? { ...f, [k]: k === "value" ? Number(v) : v } : f)));
  return (
    <>
      <h1>Screener</h1>
      <p className="lead">Filter the 15 stocks by simple rules. Every result says which checks it passed or failed, and why.</p>
      <Help id="screener" title="How screening works">Each filter is applied to the latest value. Percent fields use percent (15 means 15%). A stock with no data for a filter fails it and says so. Results fields (P/E, growth, margin, ROE, debt) are SAMPLE.</Help>
      <section className="card">
        <div className="row" style={{ marginBottom: ".6rem" }}>
          <span className="small muted">Start from:</span>
          {res?.presets.map((p) => <button key={p.id} onClick={() => { setFilters(p.filters); setSortBy(p.sort_by); run(p.filters, p.sort_by); }}>{p.name}</button>)}
        </div>
        {filters.map((f, i) => (
          <div className="row" key={i} style={{ marginBottom: ".4rem" }}>
            <select aria-label="Field" value={f.field} onChange={(e) => set(i, "field", e.target.value)} style={{ maxWidth: 260 }}>{Object.entries(res?.fields ?? {}).map(([k, d]) => <option key={k} value={k}>{d.label}{d.unit && d.unit !== "₹" ? ` (${d.unit})` : d.unit === "₹" ? " (₹)" : ""}</option>)}</select>
            <select aria-label="Comparison" value={f.op} onChange={(e) => set(i, "op", e.target.value)} style={{ width: "auto" }}><option value=">=">at least</option><option value="<=">at most</option><option value=">">above</option><option value="<">below</option></select>
            <input aria-label="Value" type="number" value={f.value} onChange={(e) => set(i, "value", e.target.value)} style={{ maxWidth: 110 }} />
            <button className="link small" onClick={() => setFilters(filters.filter((_, j) => j !== i))}>Remove</button>
          </div>
        ))}
        <div className="row"><button onClick={() => setFilters([...filters, { field: "chg1m", op: ">", value: 0 }])} disabled={filters.length >= 10}>Add a filter</button><button className="primary" onClick={() => run()} disabled={a.busy}>Run screen</button></div>
        <p className="err" role="alert">{a.error}</p>
      </section>
      <section className="card">
        <div className="row spread"><h2 style={{ margin: 0 }}>{res ? `${res.passed} of ${res.rows.length} pass` : "Results"}</h2>
          <div className="row">{newPass.length ? <button disabled={a.busy} onClick={() => watch(newPass)}>Watch the {newPass.length} passing stock{newPass.length > 1 ? "s" : ""} you do not follow yet</button> : res?.passed ? <small className="muted">You already watch every stock that passes.</small> : null}<DataTag data={src} /></div></div>
        {res?.summary ? <Insight>{res.summary.text}</Insight> : null}
        {res?.rows.length ? (
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Stock</th><th className="num">Price ₹</th><th className="num hide-m">1 month</th><th className="num hide-m">P/E (x)</th><th className="num hide-m">ROE %</th><th>Rules</th><th /></tr></thead>
            <tbody>{res.rows.map((r) => (
              <tr key={r.symbol} className={r.passed ? "" : "fail"}>
                <td><Link href={`/research/${r.symbol}`}>{r.symbol}</Link> <RowTag data={r.data} common={src} /></td>
                <td className="num">{inr(r.price)}</td><td className="num hide-m">{pct(r.chg1m)}</td><td className="num hide-m">{num(r.pe, 1)}</td><td className="num hide-m">{num(r.roe_pct, 1)}</td>
                <td className="small">{r.passed
                  ? <span><span className="up">✓</span> {r.checks.length === 1 ? "The rule passes" : `All ${r.checks.length} rules pass`}</span>
                  : <ul className="checks">{r.checks.filter((c) => !c.ok).map((c, i) => <li key={i} className="no">{c.text}</li>)}</ul>}</td>
                <td>{watching.has(r.symbol) ? <span className="pill">watching</span> : <button className="small" disabled={a.busy} onClick={() => watch([r.symbol])}>Watch</button>}</td>
              </tr>
            ))}</tbody>
          </table></div>
        ) : <Empty title="Run a screen to see results" />}
        {res ? <p className="dataline">{res.note}</p> : null}
      </section>
    </>
  );
}
