import Link from "next/link";
import { dayText, NeedsYou, TenderSummary } from "./api";
import { Risk } from "./shell";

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
