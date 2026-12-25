"use client";
import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { api, dayText, TenderDetail } from "@/lib/api";
import { Risk, useMe } from "@/lib/shell";
import { Changes, Eligibility, Overview, PrebidTab, Pricing, Requirements, Sharing, Submit, Tasks } from "@/lib/tabs";

const TABS = [
  ["overview", "Overview"], ["requirements", "Requirements"], ["prebid", "Pre-bid queries"], ["eligibility", "Eligibility"], ["workspace", "Tasks"],
  ["pricing", "Price"], ["submit", "Submit"], ["changes", "Versions & changes"], ["sharing", "Sharing"],
] as const;

export default function TenderPage() {
  const { id } = useParams<{ id: string }>();
  const { can, me, refresh } = useMe();
  const [t, setT] = useState<TenderDetail | null>(null);
  const [err, setErr] = useState("");
  const [tab, setTab] = useState("overview");
  const load = useCallback(() => api.get<TenderDetail>(`/tenders/${id}`).then((x) => { setT(x); refresh(); }).catch((e) => setErr(e.message)), [id, refresh]);
  useEffect(() => {
    const q = new URLSearchParams(location.search).get("tab");
    if (q) setTab(q);
    load();
  }, [load]);
  // reading runs in the background right after upload: check again while a version is still queued
  useEffect(() => {
    if (!t || !t.versions.some((v) => v.status === "queued")) return;
    const h = setTimeout(load, 1500);
    return () => clearTimeout(h);
  }, [t, load]);
  // on a phone the tab strip scrolls sideways: keep the open tab in view
  const loaded = !!t;
  useEffect(() => {
    const el = document.querySelector<HTMLElement>('.tabs [aria-selected="true"]');
    const strip = el?.parentElement;
    if (el && strip && strip.scrollWidth > strip.clientWidth) strip.scrollLeft = el.offsetLeft - strip.offsetLeft - (strip.clientWidth - el.offsetWidth) / 2;
  }, [tab, loaded]);
  if (err) return <p className="err">{err}</p>;
  if (!t) return <p className="muted">Loading…</p>;
  const pick = (k: string) => {
    setTab(k);
    history.replaceState(null, "", `?tab=${k}`);
  };
  const shown = TABS.filter(([k]) => (k !== "pricing" || t.pricing) && (k !== "submit" || t.readiness) && (k !== "eligibility" || t.eligibility) && (k !== "sharing" || can("users.manage")));
  const unread = t.amendments.filter((a) => !a.acknowledged_by && a.changes.length).length;
  // open queries plus unclear clauses not asked yet: what still needs doing before the pre-bid meeting
  const openQ = t.prebid.counts.draft + t.prebid.counts.sent + t.prebid.suggestions.length;
  const props = { t, set: setT, reload: load, can, me, go: pick };
  return (
    <>
      <div className="row spread">
        <div>
          <h1 style={{ marginBottom: ".2rem" }}>{t.title}</h1>
          <p className="muted small">{t.number} · {t.buyer || "buyer not set"} {t.ref ? `· ${t.ref}` : ""}</p>
        </div>
        <Risk level={t.next.risk} why={t.next.why} />
      </div>
      <div className="factstrip">
        <div><span>Deadline</span><b>{t.deadline ? `${dayText(t.deadline)} ${t.deadline.slice(11, 16)}` : "Not found"}</b>{t.next.days_left != null && t.next.days_left >= 0 ? <span>{t.next.days_left} day(s) left</span> : null}</div>
        <div><span>Owner</span><b>{t.owner}</b></div>
        <div><span>Stage</span><b>{t.stage}</b></div>
        <div><span>Next step</span><b>{t.next.text}</b>{t.next.who ? <span>{t.next.who}</span> : null}</div>
      </div>
      {t.versions.some((v) => v.status === "queued") && <div className="note">Reading the tender… this takes a few seconds.</div>}
      {t.flags.length > 0 && (
        <div className="flag-bad">
          <b>Instruction-like text found in the document:</b> &ldquo;{t.flags[0].text}&rdquo;. It was treated as plain text and ignored. Check the document with the buyer.
        </div>
      )}
      <div className="tabs" role="tablist">
        {shown.map(([k, l]) => (
          <button key={k} role="tab" aria-selected={tab === k} onClick={() => pick(k)}>
            {l}{k === "changes" && unread ? ` (${unread} new)` : ""}{k === "prebid" && openQ ? ` (${openQ})` : ""}
          </button>
        ))}
      </div>
      {tab === "overview" && <Overview {...props} />}
      {tab === "requirements" && <Requirements {...props} />}
      {tab === "prebid" && <PrebidTab {...props} />}
      {tab === "eligibility" && <Eligibility {...props} />}
      {tab === "workspace" && <Tasks {...props} />}
      {tab === "pricing" && <Pricing {...props} />}
      {tab === "submit" && <Submit {...props} />}
      {tab === "changes" && <Changes {...props} />}
      {tab === "sharing" && <Sharing {...props} />}
    </>
  );
}
