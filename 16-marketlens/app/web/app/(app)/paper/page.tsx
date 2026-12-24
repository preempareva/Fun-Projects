"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, day, inr, Instrument, newId, num, Paper } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { commonSource, DataTag, Empty, Gain, Help, Kpi, RowTag, Term } from "@/lib/ui";

type Check = { name: string; ok: boolean; detail: string };

export default function PaperPage() {
  const { data: p, error, load, setData } = useLoad<Paper>("/paper");
  const inst = useLoad<Instrument[]>("/instruments");
  const a = useAction();
  const [o, setO] = useState({ symbol: "", side: "buy", qty: "", order_type: "market", limit_price: "" });
  const [ticket, setTicket] = useState(newId("ui"));  // one id per ticket: a double click cannot place two orders
  const [checks, setChecks] = useState<Check[]>([]);
  const [msg, setMsg] = useState("");
  const [risk, setRisk] = useState<Paper["risk"] | null>(null);
  useEffect(() => { if (p) setRisk(p.risk); }, [p]);
  useEffect(() => {
    if (!o.symbol || !o.qty) { setChecks([]); return; }
    const t = setTimeout(() => {
      api.post<{ checks: Check[] }>("/paper/preview", { client_order_id: "preview", symbol: o.symbol, side: o.side, qty: Number(o.qty), order_type: o.order_type, limit_price: o.limit_price ? Number(o.limit_price) : null })
        .then((r) => setChecks(r.checks)).catch(() => setChecks([]));
    }, 250);
    return () => clearTimeout(t);
  }, [o, p]);
  if (error) return <p className="err">{error}</p>;
  if (!p) return <p className="muted">Loading…</p>;
  const place = () => a.run(async () => {
    const r = await api.post<{ order: { status: string; reason: string }; duplicate: boolean }>("/paper/orders", { client_order_id: ticket, symbol: o.symbol, side: o.side, qty: Number(o.qty), order_type: o.order_type, limit_price: o.limit_price ? Number(o.limit_price) : null });
    setMsg(r.duplicate ? "Already placed (same ticket)." : r.order.status === "rejected" ? `Rejected: ${r.order.reason}` : `SIMULATED order ${r.order.status}.`);
    setTicket(newId("ui")); load();
  });
  const kill = () => a.run(async () => {
    if (p.kill_switch) { setData(await api.post<Paper>("/paper/kill-switch", { on: false })); return; }
    const reason = prompt("Why are you stopping? (one line, for future you)");
    if (reason) setData(await api.post<Paper>("/paper/kill-switch", { on: true, reason }));
  });
  const saveRisk = () => a.run(async () => { if (risk) setData(await api.put<Paper>("/paper/risk", risk)); });
  const posSrc = commonSource(p.positions.map((x) => x.data));
  const cancel = (id: number) => a.run(async () => { await api.post(`/paper/orders/${id}/cancel`); load(); });
  return (
    <>
      <div className="row spread">
        <div><h1>Paper trading <span className="tag tag-sim">SIMULATED</span></h1><p className="lead">Practise with pretend money and the same checks a careful trader would use.</p></div>
        <button className={p.kill_switch ? "primary" : "danger"} onClick={kill}>{p.kill_switch ? "Turn kill switch off" : "Kill switch: stop all new orders"}</button>
      </div>
      <p className="sim-banner">{p.simulated} Market orders fill at the last daily close, worse by slippage, with charges. <Link href="/settings#broker">Why no live trading?</Link></p>
      {p.kill_switch ? <p className="flag-bad">Kill switch is ON: {p.kill_reason}. New orders are rejected and open orders are frozen.</p> : null}
      <Help id="paper" title="Checks on every order">
        Before an order is accepted MarketLens checks: <Term tip="One button that blocks every new order.">kill switch</Term>, fresh prices, whole shares, enough cash, the per-stock cap, total money invested, and today&apos;s loss limit. Each order keeps the result of every check.
      </Help>
      <div className="grid kpis">
        <Kpi label="Account value" value={inr(p.equity, 0)} sub={<span><Gain v={p.pnl} /> since start ({inr(p.start_cash, 0)})</span>} />
        <Kpi label="Cash" value={inr(p.cash, 0)} />
        <Kpi label="Invested" value={inr(p.invested, 0)} sub={`${p.positions.length} position(s)`} />
      </div>
      <div className="grid two">
        <section className={"card" + (p.kill_switch ? " kill-on" : "")}>
          <h2>New order</h2>
          <div className="row">
            <div className="field"><label htmlFor="os">Stock</label><select id="os" value={o.symbol} onChange={(e) => setO({ ...o, symbol: e.target.value })}><option value="">Choose…</option>{(inst.data ?? []).filter((i) => i.kind === "stock").map((i) => <option key={i.symbol}>{i.symbol}</option>)}</select></div>
            <div className="field"><label htmlFor="od">Buy or sell</label><select id="od" value={o.side} onChange={(e) => setO({ ...o, side: e.target.value })}><option value="buy">Buy</option><option value="sell">Sell</option></select></div>
            <div className="field"><label htmlFor="oq">Shares</label><input id="oq" type="number" min={1} value={o.qty} onChange={(e) => setO({ ...o, qty: e.target.value })} /></div>
          </div>
          <details><summary className="small">Order type: {o.order_type === "market" ? "at the last close (market)" : "limit"}</summary>
            <div className="row" style={{ marginTop: ".4rem" }}>
              <div className="field"><label htmlFor="ot">Type</label><select id="ot" value={o.order_type} onChange={(e) => setO({ ...o, order_type: e.target.value })}><option value="market">Market: fill at the last close</option><option value="limit">Limit: wait for my price</option></select></div>
              {o.order_type === "limit" ? <div className="field"><label htmlFor="ol">Limit price (₹)</label><input id="ol" type="number" value={o.limit_price} onChange={(e) => setO({ ...o, limit_price: e.target.value })} /></div> : null}
            </div>
          </details>
          {checks.length ? <ul className="checks">{checks.map((c) => <li key={c.name} className={c.ok ? "" : "no"}>{c.name}: <span className="muted">{c.detail}</span></li>)}</ul> : null}
          <button className="primary" disabled={!o.symbol || !o.qty || a.busy} onClick={place}>Place SIMULATED order</button>
          {msg ? <p className="small" role="status">{msg}</p> : null}
          <p className="err" role="alert">{a.error}</p>
        </section>
        <section className="card">
          <div className="row spread"><h2 style={{ margin: 0 }}>Positions</h2><DataTag data={posSrc} /></div>
          {p.positions.length ? (
            <div className="table-wrap"><table className="tbl"><thead><tr><th>Stock</th><th className="num">Shares</th><th className="num">Avg ₹</th><th className="num">Last ₹</th><th className="num">P&amp;L</th></tr></thead>
              <tbody>{p.positions.map((x) => <tr key={x.symbol}><td>{x.symbol} <RowTag data={x.data} common={posSrc} /></td><td className="num">{num(x.qty)}</td><td className="num">{num(x.avg_price, 2)}</td><td className="num">{num(x.price, 2)}</td><td className="num"><Gain v={x.pnl} /></td></tr>)}</tbody></table></div>
          ) : <Empty title="No paper positions">Place an order to start practising.</Empty>}
          <details style={{ marginTop: ".8rem" }}><summary className="small">Risk limits</summary>
            {risk ? (
              <div className="row" style={{ marginTop: ".4rem" }}>
                {([["max_position_pct", "Max per stock (% of account)"], ["max_exposure_pct", "Max invested (% of account)"], ["daily_loss_pct", "Daily loss limit (%)"], ["stale_days", "Oldest price allowed (days)"]] as const).map(([k, l]) => (
                  <div className="field" key={k}><label htmlFor={k}>{l}</label><input id={k} type="number" value={risk[k]} onChange={(e) => setRisk({ ...risk, [k]: Number(e.target.value) })} /></div>
                ))}
                <button onClick={saveRisk}>Save limits</button>
              </div>
            ) : null}
          </details>
        </section>
      </div>
      <section className="card" style={{ marginTop: "1rem" }}>
        <h2>Orders</h2>
        {p.orders.length ? (
          <div className="table-wrap"><table className="tbl"><thead><tr><th>#</th><th>Order</th><th>Status</th><th>Checks</th><th></th></tr></thead>
            <tbody>{p.orders.map((x) => (
              <tr key={x.id}><td className="small muted">{x.id}<br />{x.source}</td><td>{x.side} {x.qty} {x.symbol}{x.order_type === "limit" ? ` at ₹${x.limit_price}` : ""}<div className="small muted">prices of {day(x.data_day)}</div></td>
                <td><span className={"pill " + (x.status === "filled" ? "up" : x.status === "rejected" ? "down" : "")}>{x.status}</span></td>
                <td><details><summary className="small">{x.checks.filter((c) => c.ok).length}/{x.checks.length} passed</summary><ul className="checks">{x.checks.map((c) => <li key={c.name} className={c.ok ? "" : "no"}>{c.name}: {c.detail}</li>)}</ul></details></td>
                <td>{x.status === "open" ? <button className="link small" onClick={() => cancel(x.id)}>Cancel</button> : null}</td></tr>
            ))}</tbody></table></div>
        ) : <Empty title="No orders yet" />}
      </section>
    </>
  );
}
