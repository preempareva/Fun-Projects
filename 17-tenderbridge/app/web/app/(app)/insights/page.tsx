"use client";
import { useEffect, useState } from "react";
import { api, inr } from "@/lib/api";
import { Empty } from "@/lib/shell";

type Ins = {
  funnel: { label: string; n: number }[]; win_rate: number | null; loss_reasons: Record<string, number>; disqualifications: Record<string, number>;
  no_bid_reasons: Record<string, number>; avg_days_to_decision: number | null; avg_days_to_submit: number | null; effort_hours: number;
  receivables: { total: number } | null;
};

function Counts({ title, data, empty }: { title: string; data: Record<string, number>; empty: string }) {
  const rows = Object.entries(data).sort((a, b) => b[1] - a[1]);
  return (
    <div className="card">
      <h2>{title}</h2>
      {rows.length ? <ul className="timeline">{rows.map(([k, n]) => <li key={k} className="row spread"><span>{k}</span><b>{n}</b></li>)}</ul> : <p className="muted small">{empty}</p>}
    </div>
  );
}

export default function Insights() {
  const [d, setD] = useState<Ins | null>(null);
  useEffect(() => { api.get<Ins>("/insights").then(setD); }, []);
  if (!d) return <p className="muted">Loading…</p>;
  if (!d.funnel[0].n) return <><h1>Insights</h1><Empty>Insights appear once you have a few tenders.</Empty></>;
  const top = d.funnel[0].n;
  return (
    <>
      <h1>Insights</h1>
      <div className="grid kpis">
        <div className="card kpi"><b>{d.win_rate == null ? "–" : d.win_rate + "%"}</b><small>Win rate (of submitted)</small></div>
        <div className="card kpi"><b>{d.avg_days_to_decision ?? "–"}</b><small>Days to decide (average)</small></div>
        <div className="card kpi"><b>{d.avg_days_to_submit ?? "–"}</b><small>Days to submit (average)</small></div>
        <div className="card kpi"><b>{d.effort_hours}</b><small>Hours estimated on bids</small></div>
        {d.receivables && <div className="card kpi"><b>{inr(d.receivables.total)}</b><small>To collect</small></div>}
      </div>
      <div className="card">
        <h2>From tender to win</h2>
        {d.funnel.map((f) => (
          <div key={f.label} style={{ marginBottom: ".5rem" }}>
            <div className="row spread small"><span>{f.label}</span><b>{f.n}</b></div>
            <div className="bar"><i style={{ width: `${(f.n / top) * 100}%` }} /></div>
          </div>
        ))}
      </div>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <Counts title="Why we lost" data={d.loss_reasons} empty="No losses recorded." />
        <Counts title="Why we did not bid" data={d.no_bid_reasons} empty="No no-bid decisions yet." />
        <Counts title="Disqualifications" data={d.disqualifications} empty="None." />
      </div>
    </>
  );
}
