"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, inr, NeedsYou, TenderSummary } from "@/lib/api";
import { NeedCard, OppCard } from "@/lib/opp";
import { Empty, Help, useMe } from "@/lib/shell";

type Today = { kpis: Record<string, number>; needs_you: NeedsYou[]; tenders: TenderSummary[] };

export default function TodayPage() {
  const { me, can } = useMe();
  const [d, setD] = useState<Today | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => {
    api.get<Today>("/today").then(setD).catch((e) => setErr(e.message));
  }, []);
  if (err) return <p className="err">{err}</p>;
  if (!d) return <p className="muted">Loading…</p>;
  const k = d.kpis;
  return (
    <>
      <div className="row spread">
        <h1>Good day, {me.user.name.split(" ")[0]}</h1>
        {can("tender.create") && <Link className="btn primary" href="/tenders/new">Add a tender</Link>}
      </div>
      <Help id="today" title="What this page is for">
        Start here every day. <b>Needs you</b> lists what a person must do, most urgent first. Below are your live tenders, each with its deadline, owner, next step and risk.
      </Help>
      <div className="grid kpis">
        <div className="card kpi"><b>{k.live}</b><small>Live tenders</small></div>
        <div className={"card kpi" + (k.closing_7_days ? " hot" : "")}><b>{k.closing_7_days}</b><small>Close within 7 days</small></div>
        <div className={"card kpi" + (k.high_risk ? " hot" : "")}><b>{k.high_risk}</b><small>High risk</small></div>
        {k.expired_documents !== undefined && <div className={"card kpi" + (k.expired_documents ? " hot" : "")}><b>{k.expired_documents}</b><small>Expired documents</small></div>}
        {k.receivable !== undefined && <div className="card kpi"><b>{inr(k.receivable)}</b><small>To collect ({inr(k.overdue)} overdue)</small></div>}
      </div>
      <div className="grid two">
        <section>
          <h2>Needs you ({d.needs_you.length})</h2>
          {d.needs_you.length ? d.needs_you.map((n, i) => <NeedCard key={i} n={n} />) : <Empty>Nothing needs you right now.</Empty>}
        </section>
        <section>
          <h2>Live tenders</h2>
          <div className="opps">
            {d.tenders.length ? d.tenders.map((t) => <OppCard key={t.id} t={t} />)
              : <Empty>No live tenders. {can("tender.create") ? <Link href="/tenders/new">Add one</Link> : "When one is shared with you it appears here."}</Empty>}
          </div>
        </section>
      </div>
    </>
  );
}
