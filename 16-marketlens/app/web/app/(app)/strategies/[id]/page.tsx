"use client";
import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { api, day, inr, Metrics, num, pct, StrategyView, tone } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { DataLine, Empty, Gain, LineChart, Term } from "@/lib/ui";

const STAGES = ["Draft", "Tested", "Paper", "Paused"];

function MetricGrid({ m }: { m: Metrics }) {
  return (
    <div className="metrics">
      <div className="metric"><small>Total return</small><b className={tone(m.total_return * 100, 1)}>{pct(m.total_return)}</b></div>
      <div className="metric"><small><Term tip="Yearly growth rate that turns the start value into the end value.">CAGR</Term> (per year)</small><b>{pct(m.cagr)}</b></div>
      <div className="metric"><small><Term tip="Largest fall from a previous high, in %.">Worst fall</Term></small><b className="down">{pct(m.max_drawdown)}</b></div>
      <div className="metric"><small><Term tip="Return per unit of day-to-day swings, yearly. Above 1 is good; daily, no risk-free rate.">Sharpe</Term></small><b>{num(m.sharpe, 2)}</b></div>
      <div className="metric"><small>Trades · win rate</small><b>{m.trades} · {pct(m.win_rate, 0, false)}</b></div>
      <div className="metric"><small><Term tip="Money won on winners divided by money lost on losers. Above 1 means winners outweigh losers.">Profit factor</Term></small><b>{m.no_losing_trades ? "no losses" : num(m.profit_factor, 2)}</b></div>
      <div className="metric"><small><Term tip="Share of days with money in the stock.">Time in the market</Term></small><b>{pct(m.exposure, 0, false)}</b></div>
      {m.costs_paid != null ? <div className="metric"><small>Charges paid</small><b>{inr(m.costs_paid, 0)}</b></div> : null}
    </div>
  );
}

export default function StrategyPage() {
  const { id } = useParams<{ id: string }>();
  const { data: s, error, setData } = useLoad<StrategyView>(`/strategies/${id}`);
  const a = useAction();
  const [edit, setEdit] = useState<null | { entry: string; exit: string; stop: string; target: string; size: string }>(null);
  const [check, setCheck] = useState("");
  useEffect(() => { setCheck(""); }, [id]);
  if (error) return <p className="err">{error}</p>;
  if (!s) return <p className="muted">Loading…</p>;
  const r = s.results;
  const run = () => a.run(async () => setData(await api.post<StrategyView>(`/strategies/${s.id}/backtest`, { capital: 100000 })));
  const move = (to: string) => a.run(async () => setData(await api.post<StrategyView>(`/strategies/${s.id}/move`, { to })));
  const saveVersion = () => a.run(async () => {
    if (!edit) return;
    const lines = (t: string) => t.split("\n").map((x) => x.trim()).filter(Boolean);
    setData(await api.post<StrategyView>(`/strategies/${s.id}/versions`, { entry: lines(edit.entry), exit: lines(edit.exit), stop_loss_pct: edit.stop ? Number(edit.stop) : null, take_profit_pct: edit.target ? Number(edit.target) : null, position_pct: Number(edit.size) || 100 }));
    setEdit(null);
  });
  const paperCheck = () => a.run(async () => { const x = await api.post<{ text: string }>(`/strategies/${s.id}/paper-check`); setCheck(x.text); });
  const sens = r?.sensitivity;
  return (
    <>
      <p className="small"><Link href="/strategies">← Strategy lab</Link></p>
      <h1>{s.name} <span className="muted">· {s.symbol} · v{s.version}</span></h1>
      <div className="steps" aria-label="Stage">{STAGES.map((x) => <span key={x} className={x === s.status ? "on" : ""}>{x}</span>)}</div>
      <section className="card">
        <div className="row spread"><h2>Rules (version {s.version})</h2>{!edit ? <button onClick={() => setEdit({ entry: s.rules.entry.join("\n"), exit: s.rules.exit.join("\n"), stop: String(s.rules.stop_loss_pct ?? ""), target: String(s.rules.take_profit_pct ?? ""), size: String(s.rules.position_pct ?? 100) })}>Edit rules (new version)</button> : null}</div>
        <p>{s.plain}</p>
        {edit ? (
          <div>
            <p className="small muted">One rule per line, like <span className="mono">close &gt; sma(50)</span>, <span className="mono">rsi(14) &lt; 30</span>, <span className="mono">sma(20) crosses above sma(50)</span>, <span className="mono">close &gt; highest(20)</span>. Indicators: sma, ema, rsi, highest, lowest, change, avgvolume. All entry rules must hold; any exit rule is enough.</p>
            <div className="row">
              <div className="field"><label htmlFor="re">Buy when (all of)</label><textarea id="re" className="mono" value={edit.entry} onChange={(e) => setEdit({ ...edit, entry: e.target.value })} /></div>
              <div className="field"><label htmlFor="rx">Sell when (any of)</label><textarea id="rx" className="mono" value={edit.exit} onChange={(e) => setEdit({ ...edit, exit: e.target.value })} /></div>
            </div>
            <div className="row">
              <div className="field"><label htmlFor="rs">Stop loss (% below buy)</label><input id="rs" type="number" value={edit.stop} onChange={(e) => setEdit({ ...edit, stop: e.target.value })} /></div>
              <div className="field"><label htmlFor="rt">Target (% above buy)</label><input id="rt" type="number" value={edit.target} onChange={(e) => setEdit({ ...edit, target: e.target.value })} /></div>
              <div className="field"><label htmlFor="rz">Money per trade (%)</label><input id="rz" type="number" value={edit.size} onChange={(e) => setEdit({ ...edit, size: e.target.value })} /></div>
            </div>
            <div className="row"><button className="primary" onClick={saveVersion} disabled={a.busy}>Save as version {s.version + 1}</button><button onClick={() => setEdit(null)}>Cancel</button></div>
          </div>
        ) : null}
        <div className="row" style={{ marginTop: ".8rem" }}>
          <button className="primary" onClick={run} disabled={a.busy}>{a.busy ? "Working…" : r ? "Run the backtest again" : "Run backtest"}</button>
          {s.next.map((to) => <button key={to} onClick={() => move(to)} disabled={a.busy}>Move to {to}</button>)}
          {s.status === "Paper" ? <button onClick={paperCheck} disabled={a.busy}>Run today&apos;s check (SIMULATED)</button> : null}
        </div>
        {check ? <p className="note small" style={{ marginTop: ".6rem" }}>{check}</p> : null}
        <p className="err" role="alert">{a.error}</p>
      </section>
      {r ? (
        <>
          <section className="card">
            <h2>Backtest {day(r.from)} to {day(r.to)} · {inr(r.capital, 0)} start</h2>
            {s.verdict ? <p className="verdict">{s.verdict}</p> : null}
            <MetricGrid m={r.metrics} />
            <LineChart dates={r.equity.map((p) => p.d)} format={(v) => inr(v, 0)} series={[
              { name: "Strategy", color: "var(--s1)", values: r.equity.map((p) => p.v) },
              { name: "Buy and hold", color: "var(--s2)", values: r.hold.equity.map((p) => p.v) },
            ]} />
            <p className="small">Buy and hold over the same days: <b className={tone(r.hold.metrics.total_return * 100, 1)}>{pct(r.hold.metrics.total_return)}</b>, worst fall {pct(r.hold.metrics.max_drawdown)}.</p>
            {r.pending_at_end ? <p className="small warn">A {r.pending_at_end.side} signal fired on the last day ({day(r.pending_at_end.date)}); it could only fill tomorrow, so it is not counted.</p> : null}
            <p className="small muted">{r.timing}</p>
            <DataLine data={r.data} />
          </section>
          <div className="grid two" style={{ marginTop: "1rem" }}>
            <section className="card">
              <h2><Term tip="Data the rules were not tuned on.">Out-of-sample check</Term></h2>
              <table className="tbl"><thead><tr><th></th><th className="num">Strategy</th><th className="num">Buy and hold</th><th className="num">Worst fall</th></tr></thead><tbody>
                <tr><td>First 70% <span className="small muted">({day(r.split.in_from)} to {day(r.split.in_to)})</span></td><td className="num">{pct(r.split.in_sample.total_return)}</td><td className="num">{pct(r.split.hold_in.total_return)}</td><td className="num">{pct(r.split.in_sample.max_drawdown)}</td></tr>
                <tr><td>Last 30% <span className="small muted">({day(r.split.out_from)} to {day(r.split.out_to)})</span></td><td className="num">{pct(r.split.out_of_sample.total_return)}</td><td className="num">{pct(r.split.hold_out.total_return)}</td><td className="num">{pct(r.split.out_of_sample.max_drawdown)}</td></tr>
              </tbody></table>
              <p className="small">{r.split.out_of_sample.total_return < 0 ? "It lost money on the unseen part. Treat the full-period result with suspicion." : r.split.out_of_sample.total_return < r.split.hold_out.total_return ? "It made money on the unseen part, but less than simply holding." : "It held up on the unseen part. That is encouraging, not proof."}</p>
            </section>
            <section className="card">
              <h2>Sensitivity (total return %)</h2>
              {sens ? (
                <>
                  <div className="table-wrap"><table className="tbl sens"><thead><tr><th>{sens.row_param} \ {sens.col_param}</th>{sens.cols.map((c) => <th key={c} className="num">{c}</th>)}</tr></thead>
                    <tbody>{sens.rows.map((row, i) => (
                      <tr key={i}><th>{String(row[sens.row_param])}</th>{row.cells.map((c, j) => {
                        const cur = s.rules.params?.[sens.row_param] === row[sens.row_param] && s.rules.params?.[sens.col_param] === c[sens.col_param];
                        return <td key={j} className={(c.skip ? "muted" : (c.total_return ?? 0) >= 0 ? "pos" : "neg") + (cur ? " cur" : "")}>{c.skip ? "·" : num((c.total_return ?? 0) * 100, 0)}</td>;
                      })}</tr>
                    ))}</tbody></table></div>
                  <p className="small">{sens.positive} of {sens.total} nearby settings made money. If only your exact setting works, the result is probably luck.</p>
                </>
              ) : <Empty title="Only for strategies made from an idea template" />}
            </section>
          </div>
          <section className="card" style={{ marginTop: "1rem" }}>
            <details open><summary>Trades ({r.trade_count}{r.trade_count > r.trades.length ? `, last ${r.trades.length} shown` : ""})</summary>
              <div className="table-wrap"><table className="tbl"><thead><tr><th>Signal</th><th>Bought (next open)</th><th className="num">Price ₹</th><th>Sold</th><th className="num">Price ₹</th><th className="num">Shares</th><th className="num">Result</th><th>Why sold</th></tr></thead>
                <tbody>{r.trades.map((t, i) => <tr key={i}><td>{day(t.signal_date)}</td><td>{day(t.entry_date)}</td><td className="num">{num(t.entry_price, 2)}</td><td>{day(t.exit_date)}</td><td className="num">{num(t.exit_price, 2)}</td><td className="num">{num(t.qty)}</td><td className="num"><Gain v={t.pnl} /></td><td className="small">{t.reason}</td></tr>)}</tbody></table></div>
            </details>
          </section>
        </>
      ) : <section className="card"><Empty title="Not tested yet">Run the backtest to see how these rules did on past prices.</Empty></section>}
      <section className="card" style={{ marginTop: "1rem" }}>
        <details><summary>Versions ({s.versions?.length ?? 0})</summary>
          <table className="tbl"><tbody>{s.versions?.map((v) => <tr key={v.version}><td>v{v.version}</td><td className="small">{v.plain}</td><td className="num small">{v.headline ? `${pct(v.headline.total_return)} · ${v.headline.trades} trades` : "not tested"}</td><td className="small muted">{day(v.created_at)}</td></tr>)}</tbody></table>
        </details>
        <p className="small muted" style={{ marginTop: ".6rem" }}>Live trading is not available. <Link href="/settings#broker">Why?</Link></p>
      </section>
    </>
  );
}
