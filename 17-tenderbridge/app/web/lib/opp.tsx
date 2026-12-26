import Link from "next/link";
import { BidScore, dayText, NeedsYou, TenderSummary } from "./api";
import { Risk } from "./shell";

/** The six weighted checks behind "bid or no bid", each with its reason. */
export function ScoreCard({ s }: { s: BidScore }) {
  if (s.score == null) {
    return <div className="score unknown"><strong>{s.label}</strong><div className="muted small">{s.summary}</div></div>;
  }
  return (
    <div className={"score " + s.band}>
      <div className="score-head">
        <span className="score-num">{s.score}<small>/100</small></span>
        <div><strong>{s.label}</strong>{s.weak.length ? <div className="muted small">Weak on {s.weak.join(", ")}</div> : null}</div>
      </div>
      <ul className="score-rows">
        {s.factors.map((f) => (
          <li key={f.key}>
            <span>{f.label}</span>
            <span className="score-bar"><i style={{ width: `${Math.round((f.points / f.max) * 100)}%` }} /></span>
            <b>{f.points}/{f.max}</b>
            <span className="muted small">{f.note}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Every opportunity shows the same four things: deadline, owner, next action and risk. */
export function OppCard({ t }: { t: TenderSummary }) {
  const left = t.next.days_left;
  return (
    <Link href={`/tenders/${t.id}`} className="card opp">
      <div>
        <strong>{t.title}</strong> <span className="muted small">{t.number} · {t.buyer}</span>
      </div>
      <Risk level={t.next.risk} />
      <div className="facts">
        <span>Deadline <b>{t.deadline ? `${dayText(t.deadline)} ${t.deadline.slice(11, 16)}` : "not found"}</b>{left != null && left >= 0 && t.stage !== "Submitted" ? ` (${left} day${left === 1 ? "" : "s"})` : ""}</span>
        <span>Owner <b>{t.owner || "nobody"}</b></span>
        <span>Stage <b>{t.stage}</b></span>
        {t.score ? (t.score.score == null
          ? <span className="score-chip unknown" title={t.score.summary}>Not enough read to score</span>
          : <span className={"score-chip " + t.score.band} title={t.score.summary}>Bid score <b>{t.score.score}</b>/100</span>) : null}
        {t.flags ? <span className="late">Suspicious text found</span> : null}
      </div>
      <div className="next">Next: <b>{t.next.text}</b>{t.next.who ? <span className="muted"> ({t.next.who})</span> : null}{t.next.why ? <span className="muted"> · {t.next.why}</span> : null}</div>
    </Link>
  );
}

export function needHref(n: NeedsYou) {
  if (n.kind === "tender") return `/tenders/${n.ref}${n.tab ? `?tab=${n.tab}` : ""}`;
  if (n.kind === "contract") return n.tab === "money" ? "/money" : `/contracts/${n.ref}`;
  if (n.kind === "vault") return "/company";
  return "/";
}

export function NeedCard({ n }: { n: NeedsYou }) {
  return (
    <Link href={needHref(n)} className={"need sev-" + n.severity}>
      <strong>{n.title}</strong>
      <p>{n.detail}</p>
      {n.why ? <p className="why"><span>Why it matters:</span> {n.why}</p> : null}
    </Link>
  );
}
