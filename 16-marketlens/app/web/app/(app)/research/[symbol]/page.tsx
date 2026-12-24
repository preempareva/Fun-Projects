"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useState } from "react";
import { api, DataMeta, day, inr, num, pct, Quote, Read, Signal, Thesis, tone } from "@/lib/api";
import { RefreshPrices } from "@/lib/refresh";
import { useAction, useLoad, useMe } from "@/lib/shell";
import { Change, DataLine, DataTag, Empty, Help, Insight, LineChart, PlainRead, SignalCard, Term } from "@/lib/ui";

type Research = Quote & {
  read?: Read[];
  chart: { d: string; c: number; sma50: number | null; sma200: number | null }[];
  fundamentals: { unit: string; source: string; quarters: { period: string; period_end: string; revenue: number; net_profit: number; op_margin_pct: number; eps: number }[]; debt_to_equity: number; roe_pct: number } | null;
  facts: { period: string; source: string; revenue_growth_yoy: number | null; profit_growth_yoy: number | null; op_margin_pct: number; pe: number | null; ttm_eps: number | null; roe_pct: number; debt_to_equity: number } | null;
  fundamentals_note: string; high_52w: number | null; low_52w: number | null; signals: Signal[]; theses: Thesis[]; watching: boolean; watchlist: string[];
  range: { low: number; high: number; price: number; pos: number; from_high: number; text: string } | null;
  perf: { rows: { key: string; label: string; stock: number | null; index: number | null; gap: number | null }[]; text: string; index_data: DataMeta } | null;
  peers: Peers | null;
  checklist: { strengths: CheckItem[]; checks: CheckItem[]; notes: string[]; text: string } | null;
};
type CheckItem = { key: string; text: string; rule: string };
type PeerRow = { symbol: string; name?: string; sector: string } & Record<string, number | string | null | undefined>;
type Peers = { symbol: string; sector: string; peers: PeerRow[]; others: PeerRow[]; sector_median: Record<string, number | null> | null; all_median: Record<string, number | null>; text: string; group: string; group_size: number; columns: { key: string; label: string }[] };
const PEER_FMT: Record<string, (v: number) => string> = { ret1y: (v) => pct(v), pe: (v) => num(v, 1) + "x", roe_pct: (v) => num(v, 1) + "%", op_margin_pct: (v) => num(v, 1) + "%", revenue_growth_yoy: (v) => pct(v), debt_to_equity: (v) => num(v, 2) + "x" };
const ALERT_PRESETS = (r: { close: number | null; low_52w: number | null }) => [
  { label: "Moves more than 5% in a day", kind: "move", value: 5 },
  ...(r.close ? [{ label: `Closes 10% below today (${inr(r.close * 0.9, 0)})`, kind: "below", value: Math.round(r.close * 0.9) }] : []),
  ...(r.low_52w ? [{ label: `Closes below the 52-week low (${inr(r.low_52w, 0)})`, kind: "below", value: Math.round(r.low_52w * 100) / 100 }] : []),
  { label: "RSI falls below 30", kind: "rsi_below", value: 30 },
];
const METRICS: Record<string, string> = { revenue_growth_yoy: "Revenue growth vs a year ago (%)", profit_growth_yoy: "Profit growth vs a year ago (%)", op_margin_pct: "Operating margin (%)", roe_pct: "Return on equity (%)", debt_to_equity: "Debt to equity (x)", pe: "P/E (x)", above_sma200: "Price vs 200-day average (% above)" };

/** The stock next to the others in its sector, with the sector median and the median of every stock here. */
function PeerCard({ p, watchlist, onWatch, busy }: { p: Peers; watchlist: string[]; onWatch: (s: string) => void; busy: boolean }) {
  const cell = (k: string, v: unknown) => <td key={k} className="num">{typeof v === "number" && isFinite(v) ? PEER_FMT[k](v) : "-"}</td>;
  const head = <thead><tr><th>Stock</th>{p.columns.map((c) => <th key={c.key} className="num">{c.label}</th>)}<th /></tr></thead>;
  const row = (x: PeerRow) => (
    <tr key={x.symbol} className={x.symbol === p.symbol ? "self" : ""}>
      <td>{x.symbol === p.symbol ? <b>{x.symbol}</b> : <Link href={`/research/${x.symbol}`}>{x.symbol}</Link>} <span className="small muted">{x.sector}</span></td>
      {p.columns.map((c) => cell(c.key, x[c.key]))}
      <td>{x.symbol === p.symbol ? <span className="pill">this stock</span> : watchlist.includes(x.symbol) ? <span className="pill">watching</span> : <button className="small" disabled={busy} onClick={() => onWatch(x.symbol)}>Watch</button>}</td>
    </tr>
  );
  const med = (label: string, m: Record<string, number | null> | null) => (m ? <tr className="median"><td><i>{label}</i></td>{p.columns.map((c) => cell(c.key, m[c.key]))}<td /></tr> : null);
  return (
    <section className="card" style={{ marginTop: "1rem" }}>
      <div className="row spread"><h2 style={{ margin: 0 }}>Compared with peers</h2><span className="tag tag-sample">SAMPLE</span></div>
      <Insight>{p.text}</Insight>
      <div className="table-wrap"><table className="tbl sticky1">{head}<tbody>{p.peers.map(row)}{med(`Median, ${p.sector} here`, p.sector_median)}{med("Median, all stocks here", p.all_median)}</tbody></table></div>
      {p.others.length ? <details><summary className="small">See the other {p.others.length} stocks</summary><div className="table-wrap"><table className="tbl sticky1">{head}<tbody>{p.others.map(row)}</tbody></table></div></details> : null}
      <p className="small muted">1-year return is the price change over the last 252 trading days. Results are the latest SAMPLE quarter. Only the 15 stocks in MarketLens are compared.</p>
    </section>
  );
}

export default function ResearchPage() {
  const { symbol } = useParams<{ symbol: string }>();
  const { me } = useMe();
  const [range, setRange] = useState(260);
  const { data: r, error, load } = useLoad<Research>(`/research/${symbol}?days=${range}`);
  const a = useAction();
  const [form, setForm] = useState<null | { title: string; bull: string; bear: string; review_date: string; metric: string; op: string; value: string; text: string }>(null);
  const [ev, setEv] = useState({ text: "", stance: "supports" });
  const [alertOpen, setAlertOpen] = useState(false);
  const [alertMsg, setAlertMsg] = useState("");
  const addAlert = (kind: string, value: number, label: string) => a.run(async () => { await api.post("/alerts", { symbol: symbol.toUpperCase(), kind, value }); setAlertMsg(`Alert set: ${label}.`); });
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
          <button aria-expanded={alertOpen} onClick={() => { setAlertOpen(!alertOpen); setAlertMsg(""); }}>Set an alert</button>
          <Link className="btn" href={`/plan?symbol=${r.symbol}&entry=${r.close ?? ""}`}>Plan a trade</Link>
          {me.settings.data_mode === "live" ? <RefreshPrices symbols={[r.symbol]} onDone={load} label="Refresh this stock" /> : null}
        </div>
      </div>
      {alertOpen ? (
        <section className="card" aria-label="Set an alert">
          <h2 style={{ marginTop: 0 }}>Tell me when {r.symbol}…</h2>
          <p className="small muted">Checked on each daily close; each alert tells you once per close. You can see and turn alerts off in Watchlist &amp; alerts.</p>
          <div className="row">{ALERT_PRESETS(r).map((p) => <button key={p.label} disabled={a.busy} onClick={() => addAlert(p.kind, p.value, p.label)}>{p.label}</button>)}</div>
          <p className="ok-text" role="status">{alertMsg}</p>
        </section>
      ) : null}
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
        {r.range ? (
          <div className="range52">
            <div className="row spread small"><span>52-week low {inr(r.range.low)}</span><span>high {inr(r.range.high)}</span></div>
            <div className="range-track" role="img" aria-label={`Last close ${inr(r.range.price)}, ${num(r.range.pos * 100)}% of the way from the 52-week low to the high`}><span className="range-mark" style={{ left: `${(r.range.pos * 100).toFixed(1)}%` }} /></div>
            <p className="small muted" style={{ margin: ".3rem 0 0" }}>{r.range.text}</p>
          </div>
        ) : null}
        <DataLine data={r.data} />
      </section>
      {r.perf || r.checklist ? (
        <div className="grid two" style={{ margin: "1rem 0" }}>
          {r.perf ? (
            <section className="card">
              <div className="row spread"><h2 style={{ margin: 0 }}>Against the index</h2><DataTag data={r.data} /></div>
              <Insight>{r.perf.text}</Insight>
              <table className="tbl"><thead><tr><th>Period</th><th className="num">{r.symbol}</th><th className="num">Nifty 50</th><th className="num">Difference</th></tr></thead>
                <tbody>{r.perf.rows.map((p) => (
                  <tr key={p.key}><td>{p.label}</td><td className="num"><Change v={p.stock} dp={1} /></td><td className="num"><Change v={p.index} dp={1} /></td>
                    <td className="num">{p.gap == null ? "-" : <span className={tone(p.gap * 100, 1)}>{p.gap > 0 ? "+" : ""}{num(p.gap * 100, 1)} pts</span>}</td></tr>
                ))}</tbody></table>
              <p className="small muted">Price change only; dividends are not included. Past moves say nothing certain about future ones.</p>
            </section>
          ) : null}
          {r.checklist ? (
            <section className="card">
              <div className="row spread"><h2 style={{ margin: 0 }}>Strengths and things to check</h2><span className="tag tag-sample">SAMPLE</span></div>
              <p className="small muted">{r.checklist.text} Each line comes from a fixed rule on the latest data. A place to start reading, not a score or a verdict.</p>
              {[["good", "✓", r.checklist.strengths], ["check", "!", r.checklist.checks]].map(([cls, mark, xs]) => (xs as CheckItem[]).length ? (
                <ul className="checklist" key={cls as string}>{(xs as CheckItem[]).map((x) => <li key={x.key} className={cls as string}><span aria-hidden="true">{mark as string}</span> {x.text} <small className="muted">(rule: {x.rule})</small></li>)}</ul>
              ) : null)}
              {!r.checklist.strengths.length && !r.checklist.checks.length ? <p className="small">No rule fired: every number sits between the usual &quot;strong&quot; and &quot;weak&quot; lines.</p> : null}
              {r.checklist.notes.map((n) => <p key={n} className="small muted">{n}</p>)}
            </section>
          ) : null}
        </div>
      ) : null}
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
      {r.peers ? <PeerCard p={r.peers} watchlist={r.watchlist} onWatch={(s) => a.run(async () => { await api.post("/watchlist", { symbol: s }); load(); })} busy={a.busy} /> : null}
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
