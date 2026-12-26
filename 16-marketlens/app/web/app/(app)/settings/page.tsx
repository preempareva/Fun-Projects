"use client";
import { useState } from "react";
import { api, DataMeta, day, Me } from "@/lib/api";
import { RefreshPrices } from "@/lib/refresh";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { DataTag, Help } from "@/lib/ui";

type Sources = { rows: ({ symbol: string; name: string; kind: string; provider_symbol: string; last_fetch: { ok: boolean; message: string; at: string; bars: number } | null } & DataMeta)[]; mode: string; provider: string; note: string; nse_data: boolean; news: boolean };
type Broker = { available: boolean; title: string; reasons: string[]; what_you_can_do: string };
type Audit = { id: number; action: string; entity: string; entity_id: string; detail: string; at: string }[];
const COSTS: [string, string][] = [["brokerage_pct", "Brokerage (% of value)"], ["brokerage_max", "Brokerage cap per order (₹)"], ["stt_pct", "STT (%)"], ["exchange_pct", "Exchange charge (%)"], ["sebi_per_crore", "SEBI fee (₹ per crore)"], ["stamp_buy_pct", "Stamp duty on buys (%)"], ["gst_pct", "GST on charges (%)"], ["slippage_bps", "Slippage (basis points)"]];
const DEFAULT_COSTS: Record<string, number> = { brokerage_pct: 0.03, brokerage_max: 20, stt_pct: 0.1, exchange_pct: 0.00297, sebi_per_crore: 10, stamp_buy_pct: 0.015, gst_pct: 18, slippage_bps: 5 };

export default function SettingsPage() {
  const { me, reload } = useMe();
  const src = useLoad<Sources>("/data/sources");
  const broker = useLoad<Broker>("/broker");
  const audit = useLoad<Audit>("/audit?limit=50");
  const a = useAction();
  const [s, setS] = useState(me.settings);
  const [costs, setCosts] = useState<Record<string, number>>({ ...DEFAULT_COSTS, ...me.settings.costs });
  const [csv, setCsv] = useState({ symbol: "", text: "" });
  const [ok, setOk] = useState("");
  const save = (body: Partial<Me["settings"]>) => a.run(async () => { await api.put("/settings", body); setOk("Saved."); reload(); src.load(); });
  const importCsv = () => a.run(async () => { const r = await api.post<{ imported: number }>(`/data/import/${csv.symbol}`, { csv: csv.text }); setOk(`Imported ${r.imported} days for ${csv.symbol}.`); setCsv({ symbol: "", text: "" }); src.load(); });
  const clearCsv = (sym: string) => a.run(async () => { await api.del(`/data/import/${sym}`); src.load(); });
  return (
    <>
      <h1>Settings & data</h1>
      <p className="lead">Where prices come from, your money settings, and the activity log.</p>
      <Help id="settings" title="About the data">
        Live mode uses Yahoo Finance&apos;s public chart data: free, unofficial, delayed and for personal use; it can change or stop without notice. When a stock&apos;s price is unavailable you see SAMPLE prices for it, clearly marked. Your own CSV import always wins. NSE&apos;s website is not scraped. Company results are SAMPLE in every mode.
      </Help>
      <section className="card">
        <div className="row spread"><h2>Prices</h2>{me.settings.data_mode === "live" ? <RefreshPrices onDone={src.load} label="Get latest prices for all" /> : null}</div>
        <div className="row">
          <label className="row"><input type="radio" style={{ width: "auto" }} checked={me.settings.data_mode === "live"} onChange={() => save({ data_mode: "live" })} /> Delayed real prices (Yahoo Finance, SAMPLE when unavailable)</label>
          <label className="row"><input type="radio" style={{ width: "auto" }} checked={me.settings.data_mode === "sample"} onChange={() => save({ data_mode: "sample" })} /> SAMPLE prices only</label>
        </div>
        {me.provider === "sample" ? <p className="small warn">Live prices are switched off on this server (MARKETLENS_MARKET_PROVIDER=sample).</p> : null}
        <div className="table-wrap"><table className="tbl" style={{ marginTop: ".6rem" }}>
          <thead><tr><th>Symbol</th><th>Source now</th><th>Last close</th><th>Last fetch</th><th></th></tr></thead>
          <tbody>{src.data?.rows.map((r) => (
            <tr key={r.symbol}><td>{r.symbol} <span className="small muted">{r.provider_symbol}</span></td><td><DataTag data={r} /> <span className="small muted">{r.note}</span></td><td>{day(r.last_day)}</td>
              <td className="small">{r.last_fetch ? `${r.last_fetch.ok ? "ok" : "failed"} · ${new Date(r.last_fetch.at).toLocaleString("en-IN")}${r.last_fetch.ok ? "" : " · " + r.last_fetch.message}` : "never"}</td>
              <td>{r.source === "csv" ? <button className="link small" onClick={() => clearCsv(r.symbol)}>Remove CSV</button> : null}</td></tr>
          ))}</tbody>
        </table></div>
        <details style={{ marginTop: ".6rem" }}><summary className="small">Import daily prices from a CSV</summary>
          <p className="small muted">Columns: date, open, high, low, close, volume (optional). Replaces earlier imports for that stock. Your CSV wins over every other source.</p>
          <div className="row"><select aria-label="Symbol" value={csv.symbol} onChange={(e) => setCsv({ ...csv, symbol: e.target.value })} style={{ maxWidth: 200 }}><option value="">Symbol…</option>{src.data?.rows.map((r) => <option key={r.symbol}>{r.symbol}</option>)}</select></div>
          <textarea aria-label="Prices CSV" value={csv.text} onChange={(e) => setCsv({ ...csv, text: e.target.value })} placeholder={"date,open,high,low,close,volume\n2026-12-01,3450,3480,3440,3471.5,1200000"} />
          <button disabled={!csv.symbol || !csv.text || a.busy} onClick={importCsv}>Import</button>
        </details>
        <p className="dataline">{src.data?.note}</p>
        {src.data ? <p className="small">News headlines (Google News, India): <b>{src.data.news ? "on" : "off"}</b> · NSE announcements, results, insider trades, deals and price bands: <b>{src.data.nse_data ? "on" : "off"}</b>. Both are server settings (MARKETLENS_NEWS_ENABLED, MARKETLENS_NSE_DATA).</p> : null}
      </section>
      <section className="card">
        <h2>Money</h2>
        <div className="row">
          {([["start_cash", "Opening cash for your portfolio (₹, 0 = holdings only)"], ["capital", "Capital for trade plans (₹)"], ["risk_pct", "Risk per trade (% of capital)"], ["stock_limit_pct", "Warn above, per stock (%)"], ["sector_limit_pct", "Warn above, per sector (%)"]] as const).map(([k, l]) => (
            <div className="field" key={k}><label htmlFor={k}>{l}</label><input id={k} type="number" value={s[k]} onChange={(e) => setS({ ...s, [k]: Number(e.target.value) })} /></div>
          ))}
        </div>
        <details><summary className="small">Charges used in plans, backtests and paper trading</summary>
          <div className="row" style={{ marginTop: ".4rem" }}>{COSTS.map(([k, l]) => <div className="field" key={k}><label htmlFor={k}>{l}</label><input id={k} type="number" step="any" value={costs[k]} onChange={(e) => setCosts({ ...costs, [k]: Number(e.target.value) })} /></div>)}</div>
          <p className="small muted">Defaults approximate a discount broker&apos;s delivery charges in India. Check your broker&apos;s current rates.</p>
        </details>
        <button className="primary" onClick={() => save({ start_cash: s.start_cash, capital: s.capital, risk_pct: s.risk_pct, stock_limit_pct: s.stock_limit_pct, sector_limit_pct: s.sector_limit_pct, costs })} disabled={a.busy}>Save</button>
        {ok ? <span className="ok-text" style={{ marginLeft: ".6rem" }}>{ok}</span> : null}
        <p className="err" role="alert">{a.error}</p>
      </section>
      <section className="card" id="broker">
        <h2>{broker.data?.title ?? "Live trading"}</h2>
        <ul className="small">{broker.data?.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        <p className="small"><b>What you can do:</b> {broker.data?.what_you_can_do}</p>
      </section>
      <section className="card">
        <details><summary>Activity log (last 50)</summary>
          <table className="tbl"><tbody>{audit.data?.map((x) => <tr key={x.id}><td className="small muted">{new Date(x.at).toLocaleString("en-IN")}</td><td className="small">{x.action}</td><td className="small">{x.detail}</td></tr>)}</tbody></table>
        </details>
      </section>
    </>
  );
}
