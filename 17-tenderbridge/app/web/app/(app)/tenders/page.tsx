"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, TenderSummary } from "@/lib/api";
import { OppCard } from "@/lib/opp";
import { Empty, useMe } from "@/lib/shell";

const FILTERS = [["live", "Live"], ["", "All"], ["Won", "Won"], ["Lost", "Lost"], ["No bid", "No bid"]] as const;

export default function Tenders() {
  const { can } = useMe();
  const [stage, setStage] = useState("live");
  const [rows, setRows] = useState<TenderSummary[] | null>(null);
  useEffect(() => {
    setRows(null);
    api.get<TenderSummary[]>(`/tenders${stage ? `?stage=${encodeURIComponent(stage)}` : ""}`).then(setRows).catch(() => setRows([]));
  }, [stage]);
  return (
    <>
      <div className="row spread">
        <h1>Tenders</h1>
        {can("tender.create") && <Link className="btn primary" href="/tenders/new">Add a tender</Link>}
      </div>
      <div className="row" role="group" aria-label="Filter" style={{ marginBottom: ".8rem" }}>
        {FILTERS.map(([v, l]) => <button key={l} className="small" aria-pressed={stage === v} onClick={() => setStage(v)} style={stage === v ? { borderColor: "var(--accent)", fontWeight: 600 } : undefined}>{l}</button>)}
      </div>
      {!rows ? <p className="muted">Loading…</p> : rows.length ? <div className="opps">{rows.map((t) => <OppCard key={t.id} t={t} />)}</div>
        : <Empty>No tenders here yet.</Empty>}
    </>
  );
}
