"use client";
import Link from "next/link";
import { day, inr, num, Quote, Signal } from "@/lib/api";
import { InfoItem, ItemList, MarketPill, MarketStatus, RefreshInfo } from "@/lib/info";
import { RefreshPrices } from "@/lib/refresh";
import { useLoad, useMe } from "@/lib/shell";
import { Change, commonSource, Gain, DataTag, Empty, ErrorBox, Help, Insight, Kpi, RowTag, SignalCard, Spark } from "@/lib/ui";

type Today = {
  index: Quote; watchlist: Quote[]; movers: Quote[]; signals: Signal[]; watch_summary: string;
  needs: { kind: string; text: string; link: string; why?: string }[];
  portfolio: { total: number; unrealized: number; cash: number; holdings: number };
  paper: { equity: number; pnl: number; kill_switch: boolean };
  events: { symbol: string; d: string; what: string }[];
  data: { mode: string; counts: Record<string, number>; stale: string[]; any_sample: boolean };
  market: MarketStatus; news: InfoItem[];
};

export default function TodayPage() {
  const { me } = useMe();
  const { data: t, error, load } = useLoad<Today>("/today");
  if (error && !t) return <><h1>Today</h1><ErrorBox error={error} retry={load} /></>;
  if (!t) return <p className="muted" role="status">Loading your briefing…</p>;
  const c = t.data.counts;
  const moversSrc = commonSource(t.movers.map((m) => m.data));
  return (
    <>
      <div className="row spread">
        <div><h1>Today</h1><p className="lead">What changed on the last close, and what needs you.</p><MarketPill m={t.market} /></div>
        {me.settings.data_mode === "live" ? <RefreshPrices onDone={load} /> : null}
      </div>
      <Help id="today" title="How Today works">
        <ul>
          <li>Prices are daily closes. Each number shows its source: <span className="tag tag-live">Delayed</span> Yahoo Finance, <span className="tag tag-csv">CSV</span> your import, or <span className="tag tag-sample">SAMPLE</span> generated (not real).</li>
          <li>&ldquo;Needs you&rdquo; lists alerts that fired, theses that new data challenges, portfolio limits you crossed, paper trades waiting, and insiders selling or pledging shares of stocks you hold (when NSE data is on).</li>
          <li>Signals are setups to study, never instructions to buy or sell.</li>
        </ul>
      </Help>
      <div className="grid kpis">
        <Kpi label="Nifty 50, last close (points)" value={<Link href="/research/NIFTY50" className="kpi-link">{num(t.index.close, 0)}</Link>} sub={<><Change v={t.index.change_pct} /> · <DataTag data={t.index.data} /></>} />
        <Kpi label="Your account value" value={inr(t.portfolio.total, 0)} sub={<>unrealised <Gain v={t.portfolio.unrealized} /></>} />
        <Kpi label="Needs you" value={t.needs.length} hot={t.needs.length > 0} sub="items below" />
        <Kpi label="Paper account (SIMULATED)" value={inr(t.paper.equity, 0)} sub={<><Gain v={t.paper.pnl} /> since start</>} hot={t.paper.kill_switch} />
      </div>
      <div className="grid two">
        <section className="card">
          <h2>Needs you now</h2>
          {t.needs.length ? (
            <ul className="needs">{t.needs.map((n, i) => (
              <li key={i}><span className="pill">{n.kind}</span>
                <span className="grow">{n.text}{n.why ? <span className="why"><b>Why it matters:</b> {n.why}</span> : null}</span>
                <Link href={n.link} className="small">Open</Link></li>
            ))}</ul>
          ) : <Empty title="Nothing needs you">Alerts, challenged theses and limit breaches will show up here.</Empty>}
        </section>
        <section className="card">
          <div className="row spread"><h2 style={{ margin: 0 }}>Watchlist movers</h2><span className="row"><DataTag data={moversSrc} /><Link href="/watchlist" className="small">All {t.watchlist.length}</Link></span></div>
          {t.movers.length ? (
            <>
              <Insight>{t.watch_summary}</Insight>
              <table className="tbl"><tbody>{t.movers.map((m) => (
                <tr key={m.symbol}><td><Link href={`/research/${m.symbol}`}>{m.symbol}</Link> <RowTag data={m.data} common={moversSrc} /></td>
                  <td className="num"><Change v={m.change_pct} /><br /><small className="muted">{inr(m.close)}</small></td><td className="hide-m"><Spark values={m.spark} label={m.symbol} /></td></tr>
              ))}</tbody></table>
            </>
          ) : <Empty title="Your watchlist is empty"><Link href="/watchlist">Add stocks to watch</Link></Empty>}
        </section>
      </div>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <section className="card">
          <h2>Signals on the last close</h2>
          {t.signals.length ? t.signals.map((s) => <SignalCard key={s.id} s={s} />) : <Empty title="No rule fired">Signals check your watchlist and holdings each day.</Empty>}
        </section>
        <section className="card">
          <h2>Coming up</h2>
          {t.events.length ? <>
            <table className="tbl"><tbody>{t.events.map((e) => <tr key={e.symbol + e.d}><td className="nowrap">{day(e.d)}</td><td><Link href={`/research/${e.symbol}`}>{e.symbol}</Link></td><td className="small">{e.what}</td></tr>)}</tbody></table>
            <p className="dataline"><span className="tag tag-sample">SAMPLE</span> No free licensed corporate-calendar feed is connected; dates are illustrative.</p>
          </> : <Empty title="Nothing coming up">Results dates appear here for stocks on your watchlist.</Empty>}
          <h2 style={{ marginTop: "1rem" }}>Data today</h2>
          <p className="small">{Object.entries(c).map(([k, v]) => `${v} ${v === 1 ? "price" : "prices"} ${k === "yahoo" ? "delayed from Yahoo Finance" : k === "csv" ? "from your CSV" : "SAMPLE (generated, not real)"}`).join(" · ")}
            {t.data.mode === "sample" ? <> · <Link href="/settings">Switch to live prices</Link></> : null}</p>
          {t.data.stale.length ? <p className="small warn">Old prices: {t.data.stale.join(", ")}</p> : null}
        </section>
      </div>
      <section className="card" style={{ marginTop: "1rem" }}>
        <div className="row spread"><h2 style={{ margin: 0 }}>News and filings on your stocks, last 3 days</h2><RefreshInfo onDone={load} /></div>
        <ItemList symbols items={t.news} empty="Nothing saved from the last three days. Press Get news and filings to fetch headlines for your watchlist and holdings." />
      </section>
    </>
  );
}
