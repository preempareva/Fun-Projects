"use client";
import Link from "next/link";
import { useState } from "react";
import { api, inr, Instrument, Quote } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { Change, DataTag, Empty, Help } from "@/lib/ui";

type Alerts = { alerts: { id: number; symbol: string; kind: string; value: number; text: string; last_message: string; triggered_at: string | null }[]; kinds: Record<string, { label: string; unit: string }> };

export default function WatchlistPage() {
  const wl = useLoad<Quote[]>("/watchlist");
  const al = useLoad<Alerts>("/alerts");
  const inst = useLoad<Instrument[]>("/instruments");
  const [sym, setSym] = useState("");
  const [alert, setAlert] = useState({ symbol: "", kind: "above", value: "" });
  const a = useAction();
  const stocks = (inst.data ?? []).filter((i) => i.kind === "stock");
  const add = () => a.run(async () => { wl.setData(await api.post<Quote[]>("/watchlist", { symbol: sym })); setSym(""); });
  const remove = (s: string) => a.run(async () => wl.setData(await api.del<Quote[]>(`/watchlist/${s}`)));
  const addAlert = () => a.run(async () => { await api.post("/alerts", { ...alert, value: Number(alert.value) }); setAlert({ ...alert, value: "" }); al.load(); });
  const delAlert = (id: number) => a.run(async () => { await api.del(`/alerts/${id}`); al.load(); });
  return (
    <>
      <h1>Watchlist & alerts</h1>
      <p className="lead">Stocks you follow, and simple alerts checked on each daily close.</p>
      <Help id="watchlist" title="How alerts work">
        Alerts are checked against the last daily close whenever prices update. Each alert fires at most once per day, so you never get the same one twice. They appear under &ldquo;Needs you&rdquo; on Today.
      </Help>
      <div className="grid two">
        <section className="card">
          <h2>Watchlist</h2>
          <div className="row" style={{ marginBottom: ".6rem" }}>
            <select aria-label="Stock to add" value={sym} onChange={(e) => setSym(e.target.value)} style={{ maxWidth: 260 }}>
              <option value="">Choose a stock…</option>
              {stocks.map((i) => <option key={i.symbol} value={i.symbol}>{i.symbol} · {i.name}</option>)}
            </select>
            <button className="primary" disabled={!sym || a.busy} onClick={add}>Add</button>
          </div>
          {wl.data?.length ? (
            <div className="table-wrap"><table className="tbl">
              <thead><tr><th>Stock</th><th className="num">Last close (₹)</th><th className="num">1 day</th><th></th></tr></thead>
              <tbody>{wl.data.map((q) => (
                <tr key={q.symbol}>
                  <td><Link href={`/research/${q.symbol}`}>{q.symbol}</Link> <span className="small muted">{q.name}</span> <DataTag data={q.data} /></td>
                  <td className="num">{inr(q.close)}</td><td className="num"><Change v={q.change_pct} /></td>
                  <td><button className="link small" onClick={() => remove(q.symbol)}>Remove</button></td>
                </tr>
              ))}</tbody>
            </table></div>
          ) : <Empty title="Nothing on your watchlist">Choose a stock above to follow it.</Empty>}
        </section>
        <section className="card">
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
                <td><button className="link small" onClick={() => delAlert(x.id)}>Delete</button></td></tr>
            ))}</tbody></table>
          ) : <Empty title="No alerts yet">For example: &ldquo;TCS closes below ₹3,000&rdquo; or &ldquo;moves more than 3% in a day&rdquo;.</Empty>}
        </section>
      </div>
    </>
  );
}
