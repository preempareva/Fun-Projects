"use client";
import { useEffect, useState } from "react";
import { api, inr, shortInr } from "@/lib/api";
import { Empty, LoadState } from "@/lib/shell";

type Ins = {
  funnel: { label: string; n: number; pct?: number | null }[]; win_rate: number | null; loss_reasons: Record<string, number>; disqualifications: Record<string, number>;
  no_bid_reasons: Record<string, number>; avg_days_to_decision: number | null; avg_days_to_submit: number | null; effort_hours: number;
  receivables: { total: number } | null;
  values?: { bid: number; won: number; lost: number; pending: number; live: number; won_pct: number | null } | null;
  sample?: { submitted: number; enough: boolean; note: string };
  scale?: number;
};

/** Bars on one shared scale (a single item is not a full bar), each with its count and share. */
function Counts({ title, data, empty, scale }: { title: string; data: Record<string, number>; empty: string; scale: number }) {
  const rows = Object.entries(data).sort((a, b) => b[1] - a[1]);
  const total = rows.reduce((a, [, n]) => a + n, 0);
  const max = Math.max(1, scale, ...rows.map(([, n]) => n));
  return (
    <div className="card">
      <h2>{title}</h2>
      {rows.length ? rows.map(([k, n]) => (
        <div key={k} className="cbar">
          <div className="row spread small"><span>{k}</span><b>{n} <small className="muted">({total ? Math.round((n / total) * 100) : 0}%)</small></b></div>
          <div className="bar"><i style={{ width: `${Math.round((n / max) * 100)}%` }} /></div>
        </div>
      )) : <p className="muted small">{empty}</p>}
    </div>
  );
}

export default function Insights() {
  const [d, setD] = useState<Ins | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.get<Ins>("/insights").then(setD).catch((e) => setErr(e.message)); }, []);
  if (!d) return <LoadState err={err} />;
  if (!d.funnel[0].n) return <><h1>Insights</h1><Empty>Insights appear once you have a few tenders.</Empty></>;
  const top = d.funnel[0].n;
  const scale = d.scale ?? top;
  const v = d.values;
  return (
    <>
      <h1>Insights</h1>
      {d.sample && !d.sample.enough ? <div className="flag-warn">{d.sample.note}</div> : null}
      <div className="grid kpis">
        <div className="card kpi"><b>{d.win_rate == null ? "–" : d.win_rate + "%"}</b><small>Win rate (of {d.sample ? d.sample.submitted : ""} submitted)</small></div>
        <div className="card kpi"><b>{d.avg_days_to_decision ?? "–"}</b><small>Days to decide (average)</small></div>
        <div className="card kpi"><b>{d.avg_days_to_submit ?? "–"}</b><small>Days to submit (average)</small></div>
        <div className="card kpi"><b>{d.effort_hours}</b><small>Hours estimated on bids</small></div>
        {d.receivables && <div className="card kpi"><b>{inr(d.receivables.total)}</b><small>To collect</small></div>}
      </div>
      <div className="grid two">
        <div className="card">
          <h2>From tender to win</h2>
          {d.funnel.map((f, i) => (
            <div key={f.label} className="cbar">
              <div className="row spread small">
                <span>{f.label}</span>
                <b>{f.n}{i > 0 && f.pct != null ? <small className="muted"> ({f.pct}% of the step above)</small> : null}</b>
              </div>
              <div className="bar"><i style={{ width: `${(f.n / top) * 100}%` }} /></div>
            </div>
          ))}
        </div>
        {v ? (
          <div className="card">
            <h2>Value bid and won</h2>
            <div className="cbar">
              <div className="row spread small"><span>Submitted bids</span><b>{inr(v.bid)}</b></div>
              <div className="bar"><i style={{ width: v.bid ? "100%" : "0%" }} /></div>
            </div>
            <div className="cbar">
              <div className="row spread small"><span>Won</span><b>{inr(v.won)}{v.won_pct != null ? <small className="muted"> ({v.won_pct}% of the value bid)</small> : null}</b></div>
              <div className="bar"><i style={{ width: `${v.bid ? (v.won / v.bid) * 100 : 0}%` }} /></div>
            </div>
            <p className="small muted">
              Lost or disqualified {inr(v.lost)} · awaiting result {inr(v.pending)} · live bids being prepared {shortInr(v.live)}.
            </p>
          </div>
        ) : null}
      </div>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <Counts title="Why we lost" data={d.loss_reasons} empty="No losses recorded." scale={scale} />
        <Counts title="Why we did not bid" data={d.no_bid_reasons} empty="No no-bid decisions yet." scale={scale} />
        <Counts title="Disqualifications" data={d.disqualifications} empty="None." scale={scale} />
      </div>
    </>
  );
}
