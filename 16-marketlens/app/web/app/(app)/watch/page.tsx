"use client";
import Link from "next/link";
import { day, inr, num, pct } from "@/lib/api";
import { MarketPill, MarketStatus } from "@/lib/info";
import { useLoad } from "@/lib/shell";
import { Change, Empty, ErrorBox, Help, Kpi } from "@/lib/ui";

type Bucket = { from: number; to: number; n: number; said: number; right: number };
type Score = { n: number; hit_rate?: number; baseline_hit_rate?: number; baseline_name?: string; event_rate?: number; top10_rate?: number; lift?: number | null;
  brier?: number; brier_baseline?: number; skill?: number; calibration?: Bucket[]; from?: string; to?: string };
type Call = { symbol: string; name: string; prob: number; close: number; due_on: string };
type Mover = { symbol: string; name: string; industry: string; close: number; change_pct: number; volume_x: number | null; new_high: boolean;
  called_up1: number | null; headlines?: { title: string; url: string; source: string }[]; headline_error?: string };
type Watch = {
  note: string; questions: Record<string, string>; open: number; graded: number; since: string | null; market: MarketStatus;
  live: Record<string, Score>; live_lines: string[];
  calls: Record<string, { top: Call[]; bottom: Call[]; n: number; avg: number | null }>;
  runs: { run_on: string; ok: boolean; graded: number | null; made: number | null; hit_up1: number | null; hit_up5: number | null }[];
  last: null | { run_on: string; finished_at: string | null; universe: number; fetched: number; failed: { symbol: string; message: string }[]; made: number; graded: number;
    trained_rows: Record<string, number>; backtest: Record<string, Score>; backtest_lines: string[];
    drivers: Record<string, { label: string; weight: number; says: string }[]>;
    movers: { gainers: Mover[]; losers: Mover[]; volume_spikes: Mover[]; new_highs: Mover[]; breadth: { up: number; down: number; n: number } };
    nifty: { close: number; change_pct: number } | null; seconds: number };
};

const P = (v: number | null | undefined) => pct(v, 0, false);

function Calls({ title, rows, q }: { title: string; rows: Call[]; q: string }) {
  return (
    <div>
      <h3>{title}</h3>
      <table className="tbl"><thead><tr><th>Stock</th><th className="num">Close ₹</th><th className="num">{q}</th><th>Graded on</th></tr></thead>
        <tbody>{rows.map((c) => <tr key={c.symbol}><td><b>{c.symbol}</b> <span className="small muted">{c.name}</span></td><td className="num">{num(c.close, 2)}</td>
          <td className="num">{P(c.prob)}</td><td>{day(c.due_on)}</td></tr>)}</tbody></table>
    </div>
  );
}

function MoverTable({ rows, show }: { rows: Mover[]; show: "change" | "volume" }) {
  if (!rows.length) return <p className="small muted">None today.</p>;
  return (
    <table className="tbl"><tbody>{rows.map((m) => (
      <tr key={m.symbol}>
        <td><b>{m.symbol}</b> <span className="small muted">{m.industry}</span>
          {m.headlines?.length ? <ul className="small" style={{ margin: ".25rem 0 0", paddingLeft: "1rem" }}>{m.headlines.map((h) => <li key={h.url + h.title}><a href={h.url} target="_blank" rel="noopener noreferrer">{h.title}</a> <span className="muted">{h.source}</span></li>)}</ul> : null}
        </td>
        <td className="num nowrap">{show === "change" ? <Change v={m.change_pct / 100} /> : <>{num(m.volume_x, 1)}× volume</>}<br /><small className="muted">{inr(m.close)}</small></td>
        <td className="num small nowrap" title="What the model said the evening before about this stock closing higher">{m.called_up1 != null ? <>said {P(m.called_up1)} up</> : <span className="muted">no call</span>}</td>
      </tr>))}</tbody></table>
  );
}

function ScoreCard({ t, q, s, b }: { t: string; q: string; s: Score; b?: Score }) {
  const up = t !== "big5";
  return (
    <section className="card">
      <h3>{q}</h3>
      <table className="tbl"><thead><tr><th></th><th className="num">Live (real calls)</th><th className="num">Backtest (last 60 days)</th></tr></thead><tbody>
        <tr><td>Calls graded</td><td className="num">{num(s.n)}</td><td className="num">{num(b?.n)}</td></tr>
        {up ? <>
          <tr><td>Model right</td><td className="num">{s.n ? P(s.hit_rate) : "-"}</td><td className="num">{b?.n ? P(b.hit_rate) : "-"}</td></tr>
          <tr><td title="The better of always-up and always-down, picked with hindsight">Best of &ldquo;always up&rdquo; / &ldquo;always down&rdquo;</td><td className="num">{s.n ? P(s.baseline_hit_rate) : "-"}</td><td className="num">{b?.n ? P(b.baseline_hit_rate) : "-"}</td></tr>
        </> : <>
          <tr><td>How often it happened</td><td className="num">{s.n ? P(s.event_rate) : "-"}</td><td className="num">{b?.n ? P(b.event_rate) : "-"}</td></tr>
          <tr><td>For the model&rsquo;s top 10%</td><td className="num">{s.n ? P(s.top10_rate) : "-"}</td><td className="num">{b?.n ? P(b.top10_rate) : "-"}</td></tr>
        </>}
        <tr><td title="Above 0 means its probabilities beat a constant guess">Skill score</td><td className="num">{s.n ? num(s.skill, 3) : "-"}</td><td className="num">{b?.n ? num(b.skill, 3) : "-"}</td></tr>
      </tbody></table>
      {s.calibration?.length ? <>
        <p className="small" style={{ marginTop: ".6rem" }}><b>Is its confidence honest?</b> (live)</p>
        <table className="tbl"><thead><tr><th>{up ? "Confidence" : "Probability"}</th><th className="num">Calls</th><th className="num">It said</th><th className="num">{up ? "It was right" : "It happened"}</th></tr></thead>
          <tbody>{s.calibration.map((c) => <tr key={c.from}><td>{P(c.from)} to {P(c.to)}</td><td className="num">{num(c.n)}</td><td className="num">{P(c.said)}</td><td className="num">{P(c.right)}</td></tr>)}</tbody></table>
      </> : null}
    </section>
  );
}

export default function WatchPage() {
  const { data: w, error, load } = useLoad<Watch>("/watch");
  if (error && !w) return <><h1>Market watch</h1><ErrorBox error={error} retry={load} /></>;
  if (!w) return <p className="muted" role="status">Loading the watch…</p>;
  const L = w.last;
  return (
    <>
      <h1>Market watch</h1>
      <p className="lead">A model that watches the Nifty 200 after every close, makes calls, and gets graded on what really happened. No money, real or paper.</p>
      <MarketPill m={w.market} />
      <Help id="watch" title="How the watch works">
        <ul>
          <li>After each close it fetches two years of delayed daily prices for the Nifty 200 from Yahoo Finance, retrains from scratch on all of it, and asks three questions of every stock: higher tomorrow, higher in 5 trading days, and a close 5%+ higher within 5 trading days.</li>
          <li>The percentage next to each call is the model&rsquo;s confidence. Calls are saved before the answer is known and can never be changed or deleted, so the live record is honest.</li>
          <li>The live record is what counts. The backtest only shows how the same method did on the last 60 days it had not trained on.</li>
          <li>The bar to beat is the better of &ldquo;always say up&rdquo; and &ldquo;always say down&rdquo;, chosen with hindsight: in a falling week, always-down looks clever. Most simple models do not beat it for long. {w.note}</li>
        </ul>
      </Help>
      <div className="grid kpis">
        <Kpi label="Watching since" value={w.since ? day(w.since) : "-"} sub={L ? `last close watched ${day(L.run_on)}` : "not run yet"} />
        <Kpi label="Calls graded" value={num(w.graded)} sub={`${num(w.open)} waiting for their day`} />
        <Kpi label="Next-day calls right (live)" value={w.live.up1?.n ? P(w.live.up1.hit_rate) : "-"} sub={w.live.up1?.n ? `${w.live.up1.baseline_name}: ${P(w.live.up1.baseline_hit_rate)}` : "graded after the next close"} />
        <Kpi label="Breadth on the last close" value={L ? `${L.movers.breadth.up} up / ${L.movers.breadth.down} down` : "-"} sub={L?.nifty ? <>Nifty 50 <Change v={L.nifty.change_pct / 100} /></> : undefined} />
      </div>
      {!L ? <Empty title="The watcher has not run yet">Run <code>uv run python -m marketlens.watcher</code> in the api folder after 16:00 on a trading day, or wait for the scheduled run.</Empty> : (
        <>
          <section className="card">
            <h2>What it thinks of itself</h2>
            <ul>{w.live_lines.map((l) => <li key={l}>{l}</li>)}</ul>
            <p className="small muted">Backtest: {L.backtest_lines.join(" ")}</p>
          </section>
          <div className="grid two" style={{ marginTop: "1rem" }}>
            <section className="card"><h2>Biggest gainers, {day(L.run_on)}</h2><MoverTable rows={L.movers.gainers} show="change" /></section>
            <section className="card"><h2>Biggest losers</h2><MoverTable rows={L.movers.losers} show="change" /></section>
            <section className="card"><h2>Volume spikes (3× normal or more)</h2><MoverTable rows={L.movers.volume_spikes} show="volume" /></section>
            <section className="card"><h2>New 52-week highs</h2>{L.movers.new_highs.length ? <p>{L.movers.new_highs.map((m) => m.symbol).join(", ")}</p> : <p className="small muted">None today.</p>}</section>
          </div>
          <h2 style={{ marginTop: "1.2rem" }}>Its calls on the close of {day(L.run_on)}</h2>
          <div className="grid two">
            <section className="card"><Calls title="Most confident: higher in 5 days" rows={w.calls.up5?.top ?? []} q="Chance up" /></section>
            <section className="card"><Calls title="Most confident: lower in 5 days" rows={w.calls.up5?.bottom ?? []} q="Chance up" /></section>
            <section className="card"><Calls title="Most likely to jump 5%+ within 5 days" rows={w.calls.big5?.top ?? []} q="Chance" /></section>
            <section className="card">
              <h3>What it leans on right now</h3>
              {Object.entries(L.drivers).map(([t, ds]) => <div key={t}><p className="small"><b>{w.questions[t]}</b></p>
                <ul className="small">{ds.map((d) => <li key={d.label}>{d.label}: {d.says} (weight {num(d.weight, 2)})</li>)}</ul></div>)}
              <p className="small muted">Retrained on {Object.values(L.trained_rows).map((n) => num(n)).join(" / ")} past examples. {L.fetched} of {L.universe + 1} price series fetched{L.failed.length ? ` (missing: ${L.failed.map((f) => f.symbol).join(", ")})` : ""}; the run took {num(L.seconds)} s.</p>
            </section>
          </div>
          <h2 style={{ marginTop: "1.2rem" }}>Scorecard</h2>
          <div className="grid two">
            {Object.keys(w.questions).map((t) => <ScoreCard key={t} t={t} q={w.questions[t]} s={w.live[t]} b={L.backtest[t]} />)}
          </div>
          <section className="card" style={{ marginTop: "1rem" }}>
            <h2>Every run</h2>
            <table className="tbl"><thead><tr><th>Close watched</th><th className="num">New calls</th><th className="num">Graded</th><th className="num">Next-day right so far</th><th className="num">5-day right so far</th></tr></thead>
              <tbody>{w.runs.map((r) => <tr key={r.run_on}><td>{day(r.run_on)}{r.ok ? "" : " (did not finish)"}</td><td className="num">{num(r.made)}</td><td className="num">{num(r.graded)}</td><td className="num">{P(r.hit_up1)}</td><td className="num">{P(r.hit_up5)}</td></tr>)}</tbody></table>
          </section>
        </>
      )}
      <p className="small muted" style={{ marginTop: "1rem" }}>Prices are delayed daily closes from Yahoo Finance (unofficial). Headlines from Google News. This is a study of a model, not a recommendation; see <Link href="/plan">Plan a trade</Link> to size any idea yourself.</p>
    </>
  );
}
