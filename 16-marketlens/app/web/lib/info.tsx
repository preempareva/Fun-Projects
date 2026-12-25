"use client";
import Link from "next/link";
import { useState } from "react";
import { api, day, inr, num } from "./api";
import { Empty } from "./ui";

export type MarketStatus = { state: string; label: string; next_open: string | null; next_open_label: string; holiday: string | null;
  upcoming_holidays: { d: string; name: string }[]; last_complete_day: string; note: string; source: string };
export type InfoItem = { kind: string; symbol: string; title: string; tag: string; url: string; source: string; published_at: string | null; fetched_at: string; data: Record<string, any> };
export type FeedStatus = { enabled: boolean; label: string; note: string; fetched_at: string | null; ok: boolean | null };
export type Info = { symbol: string; news: InfoItem[]; announcements: InfoItem[]; insiders: InfoItem[]; deals: InfoItem[]; results: InfoItem[];
  band: { band_pct: number | null; series: string; note?: string | null; fetched_at: string; source: string } | null;
  status: { news: FeedStatus; nse: FeedStatus } };

/** Filings with only a date are stored at midnight IST: show those as a date, without a made-up time. */
const when = (iso: string | null) => {
  if (!iso) return "-";
  const dateOnly = /T00:00:00(\.0+)?\+05:30$/.test(iso);
  return new Date(iso).toLocaleString("en-IN", dateOnly ? { day: "numeric", month: "short" } : { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
};

/** Open / closed with the reason and the next open, from the NSE 2026 holiday list. */
export function MarketPill({ m }: { m: MarketStatus | undefined }) {
  if (!m) return null;
  const open = m.state === "open";
  return (
    <p className="small" role="status" title={m.source}>
      <span className={`tag ${open ? "up" : ""}`}>{open ? "NSE open" : "NSE closed"}</span> {m.label}
      {!open && m.next_open_label ? <> · next open {m.next_open_label}</> : null}
      {m.note ? <span className="muted"> · {m.note}</span> : null}
    </p>
  );
}

type JobState = { status: string; last_error: string; result: { results: { kind: string; symbol: string; ok: boolean; items: number; message: string }[] } | null };

/** Queues a news and filings refresh and follows it until done. */
export function RefreshInfo({ symbols, onDone, label = "Get news and filings" }: { symbols?: string[]; onDone: () => void; label?: string }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setMsg("Fetching headlines and filings, one request at a time…");
    try {
      const j = await api.post<{ job_id: number }>("/info/refresh", { symbols: symbols ?? null, force: true });
      for (let i = 0; i < 120; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const s = await api.get<JobState>(`/jobs/${j.job_id}`);
        if (s.status === "done" && s.result) {
          const bad = s.result.results.filter((r) => !r.ok);
          const n = s.result.results.reduce((t, r) => t + (r.items || 0), 0);
          setMsg(`${n} new or updated items.` + (bad.length ? ` Not available: ${bad.map((b) => b.kind).join(", ")} (${bad[0].message}).` : ""));
          onDone();
          return;
        }
        if (s.status === "failed") { setMsg("Refresh failed: " + s.last_error); return; }
      }
      setMsg("Still working in the background. Reload the page in a minute.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="row">
      <button onClick={go} disabled={busy}>{busy ? "Fetching…" : label}</button>
      {msg ? <span className="small muted" role="status">{msg}</span> : null}
    </span>
  );
}

function Feed({ s }: { s: FeedStatus }) {
  return <p className="small muted">{s.label}{s.fetched_at ? ` · fetched ${when(s.fetched_at)}` : ""}{s.note ? ` · ${s.note}` : ""}</p>;
}

export function ItemList({ items, empty, symbols = false }: { items: InfoItem[]; empty: string; symbols?: boolean }) {
  if (!items.length) return <p className="small muted">{empty}</p>;
  return (
    <ul className="plain">
      {items.map((i) => (
        <li key={i.kind + i.title + i.published_at} style={{ marginBottom: ".45rem" }}>
          {i.tag && i.tag !== "other" ? <><span className="tag">{i.tag}</span>{" "}</> : null}
          {symbols ? <><Link href={`/research/${i.symbol}`}><b>{i.symbol}</b></Link>{" "}</> : null}
          {i.url ? <a href={i.url} target="_blank" rel="noopener noreferrer">{i.title}</a> : i.title}
          <div className="small muted">{when(i.published_at)} · {i.source}</div>
        </li>
      ))}
    </ul>
  );
}

const cr = (v: number | null | undefined) => (v == null ? "-" : `₹${num(v, 0)} cr`);

/** News, NSE announcements, reported results, and insider and big-investor trades for one stock. */
export function InfoCards({ info, reload }: { info: Info; reload: () => void }) {
  const nseOn = info.status.nse.enabled;
  return (
    <>
      <div className="row" style={{ justifyContent: "space-between", marginTop: "1rem" }}>
        <h2 style={{ margin: 0 }}>News and filings</h2>
        <RefreshInfo symbols={[info.symbol]} onDone={reload} />
      </div>
      <div className="grid two">
        <section className="card">
          <h3>Headlines</h3>
          <Feed s={info.status.news} />
          <ItemList items={info.news.slice(0, 8)} empty="No headlines saved yet." />
        </section>
        <section className="card">
          <h3>NSE announcements</h3>
          <Feed s={info.status.nse} />
          {nseOn ? <ItemList items={info.announcements.slice(0, 8)} empty="No announcements saved yet." /> : null}
        </section>
        <section className="card">
          <h3>Reported results</h3>
          {!nseOn ? <p className="small muted">Read from NSE's XBRL filings when NSE data is on.</p>
            : info.results.length ? (
              <table className="tbl"><thead><tr><th>Quarter to</th><th className="num">Revenue</th><th className="num">Net profit</th><th className="num">Diluted EPS ₹</th></tr></thead>
                <tbody>{info.results.map((r) => (
                  <tr key={r.title + r.tag}>
                    <td>{day(r.data.period_end)} <span className="small muted">{r.data.consolidated ? "consolidated" : "standalone"}</span></td>
                    <td className="num">{cr(r.data.revenue_cr)}</td><td className="num">{cr(r.data.net_profit_cr)}</td><td className="num">{num(r.data.eps_diluted, 2)}</td>
                  </tr>))}</tbody></table>
            ) : <Empty title="No results saved yet" />}
          {nseOn && info.results.length ? <p className="small muted">{info.results[0].source}. Three-month figures as filed, in rupee crore.</p> : null}
        </section>
        <section className="card">
          <h3>Insiders and big investors</h3>
          {!nseOn ? <p className="small muted">SEBI insider-trading disclosures and NSE bulk and block deals appear here when NSE data is on.</p> : (
            <>
              {info.insiders.length ? (
                <table className="tbl"><thead><tr><th>Who</th><th>Did</th><th className="num">Value</th><th>Disclosed</th></tr></thead>
                  <tbody>{info.insiders.slice(0, 8).map((i) => (
                    <tr key={i.title + i.published_at}><td>{i.data.person} <span className="small muted">{i.data.category}</span></td>
                      <td className={i.tag === "sell" || i.tag === "pledge" ? "down" : i.tag === "buy" ? "up" : ""}>{i.tag}</td>
                      <td className="num">{i.data.value_inr ? inr(i.data.value_inr, 0) : "-"}</td><td>{day(i.data.disclosed_at)}</td></tr>))}</tbody></table>
              ) : <p className="small muted">No insider trades disclosed in the last 90 days.</p>}
              <h3 style={{ marginTop: ".8rem" }}>Bulk and block deals</h3>
              <ItemList items={info.deals.slice(0, 6)} empty="No bulk or block deals saved for this stock." />
            </>
          )}
        </section>
      </div>
      <p className="small muted">Headlines and filings are shown as published, with where they came from. MarketLens does not judge whether news is good or bad.</p>
    </>
  );
}
