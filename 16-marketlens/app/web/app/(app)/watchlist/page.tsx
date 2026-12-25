"use client";
import Link from "next/link";
import { useState } from "react";
import { api, inr, Instrument, num, pct, Quote } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { Change, commonSource, DataTag, Empty, Help, Insight, RowTag, Spark, Term, TrendTag } from "@/lib/ui";

type Alerts = { alerts: { id: number; symbol: string; kind: string; value: number; text: string; last_message: string; triggered_at: string | null }[]; kinds: Record<string, { label: string; unit: string }> };

export default function WatchlistPage() {
  const wl = useLoad<Quote[]>("/watchlist");
  const al = useLoad<Alerts>("/alerts");
  const inst = useLoad<Instrument[]>("/instruments");
  const [sym, setSym] = useState("");
  const [alert, setAlert] = useState({ symbol: "", kind: "above", value: "" });
  const a = useAction();
  const wa = useAction(); // watchlist add/remove, so its errors show by the watchlist, not under alerts
  const sum = useLoad<{ text: string }>("/watchlist/summary");
  const stocks = (inst.data ?? []).filter((i) => i.kind === "stock");
  const watched = new Set((wl.data ?? []).map((q) => q.symbol));
  const addable = stocks.filter((i) => !watched.has(i.symbol));
  const add = () => wa.run(async () => { wl.setData(await api.post<Quote[]>("/watchlist", { symbol: sym })); setSym(""); sum.load(); });
  const remove = (s: string) => wa.run(async () => { wl.setData(await api.del<Quote[]>(`/watchlist/${s}`)); sum.load(); });
  const src = commonSource((wl.data ?? []).map((q) => q.data));
  const summary = sum.data?.text ?? "";
  const addAlert = () => a.run(async () => { await api.post("/alerts", { ...alert, value: Number(alert.value) }); setAlert({ ...alert, value: "" }); al.load(); });
  const delAlert = (id: number) => a.run(async () => { await api.del(`/alerts/${id}`); al.load(); });
  return (
    <>
      <h1>Watchlist & alerts</h1>
      <p className="lead">Stocks you follow, and simple alerts checked on each daily close.</p>
      <Help id="watchlist" title="How alerts work">
        Alerts are checked against the last daily close whenever prices update. Each alert fires at most once per day, so you never get the same one twice. They appear under &ldquo;Needs you&rdquo; on Today.
      </Help>
      <section className="card">
        <div className="row spread" style={{ marginBottom: ".6rem" }}>
          <h2 style={{ margin: 0 }}>Watchlist <DataTag data={src} /></h2>
          <div className="row">
            <select aria-label="Stock to add" value={sym} onChange={(e) => setSym(e.target.value)} style={{ maxWidth: 260 }}>
              <option value="">{addable.length || !stocks.length ? "Choose a stock…" : "You watch every stock here"}</option>
              {addable.map((i) => <option key={i.symbol} value={i.symbol}>{i.symbol} · {i.name}</option>)}
            </select>
            <button className="primary" disabled={!sym || wa.busy} onClick={add}>Add</button>
          </div>
        </div>
        {wa.error ? <p className="err" role="alert">{wa.error}</p> : null}
        {wl.error && !wl.data ? <p className="err" role="alert">Could not load your watchlist: {wl.error} <button className="link small" onClick={wl.load}>Try again</button></p> : null}
        {wl.data?.length ? (
          <>
            <Insight>{summary}</Insight>
            <div className="table-wrap"><table className="tbl stack">
              <thead><tr><th>Stock</th><th className="num">Last close ₹</th><th className="num">1 day</th><th className="hide-m">Last month</th>
                <th><Term tip="Uptrend: the close is above both its 50-day and 200-day averages. Downtrend: below both. Sideways: between them. It describes the past only.">Trend</Term></th>
                <th className="num hide-m"><Term tip="RSI (14): a 0 to 100 gauge of recent up days against down days. Below 30 is often called oversold, above 70 overbought.">RSI 14</Term></th>
                <th className="num hide-m">vs 200-day avg</th><th></th></tr></thead>
              <tbody>{wl.data.map((q) => (
                <tr key={q.symbol}>
                  <td className="sym"><Link href={`/research/${q.symbol}`}>{q.symbol}</Link> <RowTag data={q.data} common={src} /><div className="small muted">{q.name}</div></td>
                  <td className="num" data-label="Last close">{inr(q.close)}</td><td className="num" data-label="1 day"><Change v={q.change_pct} /></td>
                  <td className="hide-m nowrap"><Spark values={q.spark} label={q.symbol} /> <small className="muted">{pct(q.chg1m)}</small></td>
                  <td data-label="Trend"><TrendTag t={q.trend} /></td>
                  <td className="num hide-m">{num(q.rsi14, 0)}</td><td className="num hide-m"><Change v={q.above_sma200} dp={1} /></td>
                  <td><button className="link small" disabled={wa.busy} aria-label={`Remove ${q.symbol} from your watchlist`} onClick={() => remove(q.symbol)}>Remove</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          </>
        ) : !wl.data ? <p className="muted" role="status">Loading…</p> : <Empty title="Nothing on your watchlist">Choose a stock above, or use the <Link href="/screener">Screener</Link> to find some.</Empty>}
      </section>
      <div>
        <section className="card" style={{ marginTop: "1rem" }}>
          <h2>Alerts</h2>
          <div className="row">
            <div className="field"><label htmlFor="as">Stock</label>
              <select id="as" value={alert.symbol} onChange={(e) => setAlert({ ...alert, symbol: e.target.value })}>
                <option value="">Choose…</option>{stocks.map((i) => <option key={i.symbol}>{i.symbol}</option>)}
              </select></div>
            <div className="field"><label htmlFor="ak">When</label>
              <select id="ak" value={alert.kind} onChange={(e) => setAlert({ ...alert, kind: e.target.value })}>
                {Object.entries(al.data?.kinds ?? {}).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}
              </select></div>
            <div className="field" style={{ maxWidth: 130 }}><label htmlFor="av">Value {al.data?.kinds[alert.kind]?.unit ? `(${al.data.kinds[alert.kind].unit})` : ""}</label>
              <input id="av" type="number" inputMode="decimal" value={alert.value} onChange={(e) => setAlert({ ...alert, value: e.target.value })} /></div>
          </div>
          <button className="primary" disabled={!alert.symbol || !alert.value || a.busy} onClick={addAlert}>Add alert</button>
          <p className="err" role="alert">{a.error}</p>
          {al.data?.alerts.length ? (
            <table className="tbl"><tbody>{al.data.alerts.map((x) => (
              <tr key={x.id}><td><b>{x.symbol}</b> {x.text}{x.last_message ? <div className="small warn">Last fired: {x.last_message}</div> : null}</td>
                <td><button className="link small" disabled={a.busy} aria-label={`Delete alert: ${x.symbol} ${x.text}`} onClick={() => delAlert(x.id)}>Delete</button></td></tr>
            ))}</tbody></table>
          ) : <Empty title="No alerts yet">For example: &ldquo;TCS closes below ₹3,000&rdquo; or &ldquo;moves more than 3% in a day&rdquo;.</Empty>}
        </section>
      </div>
    </>
  );
}
