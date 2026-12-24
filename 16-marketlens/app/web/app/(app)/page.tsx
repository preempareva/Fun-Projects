"use client";
import Link from "next/link";
import { day, inr, Quote, Signal } from "@/lib/api";
import { RefreshPrices } from "@/lib/refresh";
import { useLoad, useMe } from "@/lib/shell";
import { Change, DataLine, DataTag, Empty, Help, Kpi, SignalCard } from "@/lib/ui";

type Today = {
  index: Quote; watchlist: Quote[]; movers: Quote[]; signals: Signal[];
  needs: { kind: string; text: string; link: string }[];
  portfolio: { total: number; unrealized: number; cash: number; holdings: number };
  paper: { equity: number; pnl: number; kill_switch: boolean };
  events: { symbol: string; d: string; what: string }[];
  data: { mode: string; counts: Record<string, number>; stale: string[]; any_sample: boolean };
};

export default function TodayPage() {
  const { me } = useMe();
  const { data: t, error, load } = useLoad<Today>("/today");
  if (error) return <p className="err">{error}</p>;
  if (!t) return <p className="muted">Loading your briefing…</p>;
  const c = t.data.counts;
  return (
    <>
      <div className="row spread">
        <div><h1>Today</h1><p className="lead">What changed on the last close, and what needs you.</p></div>
        {me.settings.data_mode === "live" ? <RefreshPrices onDone={load} /> : null}
      </div>
      <Help id="today" title="How Today works">
        <ul>
          <li>Prices are daily closes. Each number shows its source: <span className="tag tag-live">Delayed</span> Yahoo Finance, <span className="tag tag-csv">CSV</span> your import, or <span className="tag tag-sample">SAMPLE</span> generated (not real).</li>
          <li>&ldquo;Needs you&rdquo; lists alerts that fired, theses that new data challenges, portfolio limits you crossed and paper trades waiting.</li>
          <li>Signals are setups to study, never instructions to buy or sell.</li>
        </ul>
      </Help>
      <div className="grid kpis">
        <Kpi label="Nifty 50, last close" value={inr(t.index.close, 0)} sub={<><Change v={t.index.change_pct} /> · <DataTag data={t.index.data} /></>} />
        <Kpi label="Your account value" value={inr(t.portfolio.total, 0)} sub={<>unrealised <span className={t.portfolio.unrealized >= 0 ? "up" : "down"}>{inr(t.portfolio.unrealized, 0)}</span></>} />
        <Kpi label="Needs you" value={t.needs.length} hot={t.needs.length > 0} sub="items below" />
        <Kpi label="Paper account (SIMULATED)" value={inr(t.paper.equity, 0)} sub={<span className={t.paper.pnl >= 0 ? "up" : "down"}>{inr(t.paper.pnl, 0)} since start</span>} hot={t.paper.kill_switch} />
      </div>
      <div className="grid two">
        <section className="card">
          <h2>Needs you now</h2>
          {t.needs.length ? (
            <ul className="needs">{t.needs.map((n, i) => <li key={i}><span className="pill">{n.kind}</span><span className="grow">{n.text}</span><Link href={n.link} className="small">Open</Link></li>)}</ul>
          ) : <Empty title="Nothing needs you">Alerts, challenged theses and limit breaches will show up here.</Empty>}
        </section>
        <section className="card">
          <h2>Biggest moves on your watchlist (1 day)</h2>
          {t.movers.length ? (
            <table className="tbl"><tbody>{t.movers.map((m) => (
              <tr key={m.symbol}><td><Link href={`/research/${m.symbol}`}>{m.symbol}</Link> <DataTag data={m.data} /></td><td className="num">{inr(m.close)}</td><td className="num"><Change v={m.change_pct} /></td></tr>
            ))}</tbody></table>
          ) : <Empty title="Your watchlist is empty"><Link href="/watchlist">Add stocks to watch</Link></Empty>}
          <DataLine data={t.index.data} />
        </section>
      </div>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <section className="card">
          <h2>Signals on the last close</h2>
          {t.signals.length ? t.signals.map((s) => <SignalCard key={s.id} s={s} />) : <Empty title="No rule fired">Signals check your watchlist and holdings each day.</Empty>}
        </section>
        <section className="card">
          <h2>Coming up</h2>
          <table className="tbl"><tbody>{t.events.map((e) => <tr key={e.symbol + e.d}><td>{day(e.d)}</td><td>{e.symbol}</td><td className="small">{e.what}</td></tr>)}</tbody></table>
          <p className="dataline"><span className="tag tag-sample">SAMPLE</span> No free licensed corporate-calendar feed is connected; dates are illustrative.</p>
          <h2 style={{ marginTop: "1rem" }}>Data today</h2>
          <p className="small">{Object.entries(c).map(([k, v]) => `${v} ${k === "yahoo" ? "delayed (Yahoo)" : k === "csv" ? "from your CSV" : "SAMPLE"}`).join(" · ")}</p>
          {t.data.stale.length ? <p className="small warn">Old prices: {t.data.stale.join(", ")}</p> : null}
        </section>
      </div>
    </>
  );
}
