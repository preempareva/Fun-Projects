"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, day, inr, num, Quote, Read, Signal, Thesis } from "@/lib/api";
import { RefreshPrices } from "@/lib/refresh";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { Change, DataLine, Empty, Help, LineChart, PlainRead, SignalCard, Term } from "@/lib/ui";

type Research = Quote & {
  read?: Read[];
  chart: { d: string; c: number; sma50: number | null; sma200: number | null }[];
  fundamentals: { unit: string; source: string; quarters: { period: string; period_end: string; revenue: number; net_profit: number; op_margin_pct: number; eps: number }[]; debt_to_equity: number; roe_pct: number } | null;
  facts: { period: string; source: string; revenue_growth_yoy: number | null; profit_growth_yoy: number | null; op_margin_pct: number; pe: number | null; ttm_eps: number | null; roe_pct: number; debt_to_equity: number } | null;
  fundamentals_note: string; high_52w: number | null; low_52w: number | null; signals: Signal[]; theses: Thesis[]; watching: boolean;
};
const METRICS: Record<string, string> = { revenue_growth_yoy: "Revenue growth vs a year ago (%)", profit_growth_yoy: "Profit growth vs a year ago (%)", op_margin_pct: "Operating margin (%)", roe_pct: "Return on equity (%)", debt_to_equity: "Debt to equity (x)", pe: "P/E (x)", above_sma200: "Price vs 200-day average (% above)" };

export default function ResearchPage() {
  const { symbol } = useParams<{ symbol: string }>();
  const { me } = useMe();
  const [range, setRange] = useState(260);
  const { data: r, error, load } = useLoad<Research>(`/research/${symbol}?days=${range}`);
  const a = useAction();
  const [form, setForm] = useState<null | { title: string; bull: string; bear: string; review_date: string; metric: string; op: string; value: string; text: string }>(null);
  const [ev, setEv] = useState({ text: "", stance: "supports" });
  if (error) return <p className="err">{error} <Link href="/research">Back to the list</Link></p>;
  if (!r) return <p className="muted">Loading {symbol}…</p>;
  const f = r.facts;
  const saveThesis = () => a.run(async () => {
    if (!form) return;
    await api.post("/theses", { symbol: r.symbol, title: form.title, bull: form.bull, bear: form.bear, review_date: form.review_date || null,
      assumptions: form.metric ? [{ text: form.text, metric: form.metric, op: form.op, value: Number(form.value) }] : form.text ? [{ text: form.text }] : [] });
    setForm(null); load();
  });
  const addEvidence = (id: number) => a.run(async () => { await api.post(`/theses/${id}/evidence`, ev); setEv({ text: "", stance: "supports" }); load(); });
  const reviewed = (id: number) => a.run(async () => { const d = new Date(Date.now() + 90 * 864e5).toISOString().slice(0, 10); await api.post(`/theses/${id}/review`, { next_review: d }); load(); });
  return (
    <>
      <div className="row spread">
        <div><h1>{r.symbol} · {r.name}</h1><p className="lead">{r.sector} · last close <b>{inr(r.close)}</b> <Change v={r.change_pct} /> on {day(r.day)}</p></div>
        <div className="row">
          {r.watching ? <span className="pill">On your watchlist</span> : <button onClick={() => a.run(async () => { await api.post("/watchlist", { symbol: r.symbol }); load(); })}>Add to watchlist</button>}
          <Link className="btn" href={`/plan?symbol=${r.symbol}&entry=${r.close ?? ""}`}>Plan a trade</Link>
          {me.settings.data_mode === "live" ? <RefreshPrices symbols={[r.symbol]} onDone={load} label="Refresh this stock" /> : null}
        </div>
      </div>
      <Help id="research" title="Reading this page">
        <ul>
          <li>The chart shows daily closes with the 50-day and 200-day <Term tip="Average close of the last N days, to see the trend.">moving averages</Term>.</li>
          <li>Key numbers come from the latest quarter; each says its period and source. Results here are SAMPLE because no free licensed source is connected.</li>
          <li>A thesis is your reason for owning the stock. Add a measurable line (for example ROE at least 15%) and MarketLens flags it when new data crosses it.</li>
        </ul>
      </Help>
      <section className="card">
        <div className="row spread"><h2>Price (₹ per share, daily close)</h2>
          <div className="row">{[[66, "3M"], [260, "1Y"], [2000, "All"]].map(([d, l]) => <button key={l} className={range === d ? "primary" : ""} onClick={() => setRange(d as number)}>{l}</button>)}</div></div>
        <LineChart dates={r.chart.map((p) => p.d)} series={[
          { name: "Close", color: "var(--s1)", values: r.chart.map((p) => p.c) },
          { name: "50-day average", color: "var(--s2)", values: r.chart.map((p) => p.sma50) },
          { name: "200-day average", color: "var(--s3)", values: r.chart.map((p) => p.sma200), dashed: true },
        ]} />
        <p className="small muted">52-week range: {inr(r.low_52w)} to {inr(r.high_52w)}</p>
        <DataLine data={r.data} />
      </section>
      <PlainRead lines={r.read ?? []} asOf={r.day} data={r.data} />
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <section className="card">
          <h2>Key numbers {f ? <span className="muted small">({f.period}, {f.source})</span> : null}</h2>
          {f ? (
            <div className="metrics">
              <div className="metric"><small><Term tip="Share price divided by the last four quarters' earnings per share.">P/E</Term> (x)</small><b>{num(f.pe, 1)}</b></div>
              <div className="metric"><small>Revenue growth vs a year ago</small><b><Change v={f.revenue_growth_yoy} dp={1} /></b></div>
              <div className="metric"><small>Profit growth vs a year ago</small><b><Change v={f.profit_growth_yoy} dp={1} /></b></div>
              <div className="metric"><small>Operating margin (quarter)</small><b>{num(f.op_margin_pct, 1)}%</b></div>
              <div className="metric"><small><Term tip="Return on equity: yearly profit as a % of shareholders' money.">ROE</Term> (latest year)</small><b>{num(f.roe_pct, 1)}%</b></div>
              <div className="metric"><small>Debt to equity (x)</small><b>{num(f.debt_to_equity, 2)}</b></div>
            </div>
          ) : <Empty title="No company results for an index" />}
          {r.fundamentals ? (
            <details><summary className="small">Last 8 quarters ({r.fundamentals.unit})</summary>
              <div className="table-wrap"><table className="tbl"><thead><tr><th>Quarter</th><th className="num">Revenue</th><th className="num">Net profit</th><th className="num">Op. margin %</th><th className="num">EPS ₹</th></tr></thead>
                <tbody>{r.fundamentals.quarters.map((q) => <tr key={q.period}><td>{q.period}</td><td className="num">{num(q.revenue)}</td><td className="num">{num(q.net_profit)}</td><td className="num">{num(q.op_margin_pct, 1)}</td><td className="num">{num(q.eps, 2)}</td></tr>)}</tbody></table></div>
            </details>) : null}
          {r.fundamentals_note ? <p className="dataline"><span className="tag tag-sample">SAMPLE</span> {r.fundamentals_note}</p> : null}
        </section>
        <section className="card">
          <h2>Signals on the last close</h2>
          {r.signals.length ? r.signals.map((s) => <SignalCard key={s.id} s={s} />) : <Empty title="No rule fired on the last close">Rules checked: new 20-day high, cross above or below the 50-day average, RSI below 30.</Empty>}
        </section>
      </div>
      <section className="card" style={{ marginTop: "1rem" }}>
        <div className="row spread"><h2>Your thesis</h2>{!form ? <button onClick={() => setForm({ title: "", bull: "", bear: "", review_date: "", metric: "", op: ">=", value: "", text: "" })}>Write a thesis</button> : null}</div>
        {form ? (
          <div>
            <div className="field"><label htmlFor="tt">In one line, why would you own it?</label><input id="tt" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} /></div>
            <div className="row">
              <div className="field"><label htmlFor="tb">Bull case (what goes right)</label><textarea id="tb" value={form.bull} onChange={(e) => setForm({ ...form, bull: e.target.value })} /></div>
              <div className="field"><label htmlFor="tr">Bear case (what could go wrong)</label><textarea id="tr" value={form.bear} onChange={(e) => setForm({ ...form, bear: e.target.value })} /></div>
            </div>
            <fieldset><legend>One assumption to watch (optional)</legend>
              <div className="row">
                <div className="field"><label htmlFor="am">Measure</label><select id="am" value={form.metric} onChange={(e) => setForm({ ...form, metric: e.target.value })}><option value="">Not measurable (I will judge it)</option>{Object.entries(METRICS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
                {form.metric ? <><div className="field" style={{ maxWidth: 130 }}><label htmlFor="ao">Must be</label><select id="ao" value={form.op} onChange={(e) => setForm({ ...form, op: e.target.value })}><option value=">=">at least</option><option value="<=">at most</option></select></div>
                  <div className="field" style={{ maxWidth: 110 }}><label htmlFor="av">Number</label><input id="av" type="number" value={form.value} onChange={(e) => setForm({ ...form, value: e.target.value })} /></div></> : null}
                <div className="field"><label htmlFor="ax">In your words</label><input id="ax" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} /></div>
              </div>
            </fieldset>
            <div className="field" style={{ maxWidth: 220 }}><label htmlFor="rd">Review it by</label><input id="rd" type="date" value={form.review_date} onChange={(e) => setForm({ ...form, review_date: e.target.value })} /></div>
            <div className="row"><button className="primary" disabled={!form.title || a.busy} onClick={saveThesis}>Save thesis</button><button onClick={() => setForm(null)}>Cancel</button></div>
          </div>
        ) : null}
        {r.theses.length ? r.theses.map((t) => (
          <div key={t.id} className={t.check.challenged ? "flag-bad" : t.check.overdue ? "flag" : "note"}>
            <div className="row spread"><b>{t.title}</b><span className="pill">{t.check.status}</span></div>
            {t.bull ? <p className="small"><b>Bull:</b> {t.bull}</p> : null}
            {t.bear ? <p className="small"><b>Bear:</b> {t.bear}</p> : null}
            <ul className="checks">{t.check.results.map((x, i) => <li key={i} className={x.status === "challenged" ? "no" : ""}>{x.text}: <span className="muted">{x.detail}</span></li>)}</ul>
            <p className="small muted">Review by {day(t.review_date)}{t.check.overdue ? " (overdue)" : ""} · <button className="link small" onClick={() => reviewed(t.id)}>Mark reviewed (next in 90 days)</button></p>
            {t.evidence.length ? <ul className="small">{t.evidence.map((e, i) => <li key={i}>{day(e.d)} · <b>{e.stance}</b>: {e.text}</li>)}</ul> : null}
            <div className="row">
              <input aria-label="New evidence" placeholder="New evidence, e.g. results beat estimates" value={ev.text} onChange={(e) => setEv({ ...ev, text: e.target.value })} style={{ flex: 1, minWidth: 180 }} />
              <select aria-label="Stance" value={ev.stance} onChange={(e) => setEv({ ...ev, stance: e.target.value })} style={{ width: "auto" }}><option value="supports">supports</option><option value="challenges">challenges</option><option value="neutral">neutral</option></select>
              <button disabled={!ev.text || a.busy} onClick={() => addEvidence(t.id)}>Add</button>
            </div>
          </div>
        )) : !form ? <Empty title="No thesis yet">Writing down why you own a stock makes it easier to know when to stop owning it.</Empty> : null}
        <p className="err" role="alert">{a.error}</p>
      </section>
    </>
  );
}
