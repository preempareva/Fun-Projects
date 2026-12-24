"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, Instrument, pct, StrategyView } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { Empty, Help } from "@/lib/ui";

type Templates = { templates: Record<string, { name: string; params: Record<string, number>; plain: string }> };
const PARAM_LABEL: Record<string, string> = { fast: "Short average (days)", slow: "Long average (days)", entry_days: "Breakout over (days)", exit_days: "Exit below low of (days)", buy_below: "Buy when RSI below", sell_above: "Sell when RSI above" };

export default function StrategiesPage() {
  const list = useLoad<StrategyView[]>("/strategies");
  const tpl = useLoad<Templates>("/strategies/templates");
  const inst = useLoad<Instrument[]>("/instruments");
  const router = useRouter();
  const a = useAction();
  const [f, setF] = useState({ name: "", symbol: "", template: "ma_cross", params: {} as Record<string, number> });
  const t = tpl.data?.templates[f.template];
  const create = () => a.run(async () => {
    const st = await api.post<StrategyView>("/strategies", { name: f.name || t?.name, symbol: f.symbol, template: f.template, params: { ...t?.params, ...f.params } });
    router.push(`/strategies/${st.id}`);
  });
  return (
    <>
      <h1>Strategy lab</h1>
      <p className="lead">Turn an idea into clear rules, test it honestly on past prices, then practise it on paper.</p>
      <Help id="lab" title="How the lab keeps you honest">
        <ul>
          <li>Rules are checked on a day&apos;s close and trades fill at the next day&apos;s open, with charges and slippage. No peeking at the future.</li>
          <li>The out-of-sample check tests the last 30% of days separately. If a strategy only works on the first part, it is probably tuned to the past.</li>
          <li>Every edit is a new version. A strategy moves Draft → Tested → Paper (and can be Paused). There is no live trading.</li>
        </ul>
      </Help>
      <section className="card">
        <h2>Start a new strategy</h2>
        <div className="row">
          <div className="field"><label htmlFor="sn">Name</label><input id="sn" placeholder={t?.name} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="ss">Stock</label><select id="ss" value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value })}><option value="">Choose…</option>{(inst.data ?? []).filter((i) => i.kind === "stock").map((i) => <option key={i.symbol}>{i.symbol}</option>)}</select></div>
          <div className="field"><label htmlFor="st">Idea</label><select id="st" value={f.template} onChange={(e) => setF({ ...f, template: e.target.value, params: {} })}>{Object.entries(tpl.data?.templates ?? {}).map(([k, v]) => <option key={k} value={k}>{v.name}</option>)}</select></div>
        </div>
        {t ? <p className="small muted">{t.plain}</p> : null}
        <div className="row">{Object.entries(t?.params ?? {}).map(([k, v]) => (
          <div className="field" key={k} style={{ maxWidth: 180 }}><label htmlFor={"p" + k}>{PARAM_LABEL[k] ?? k}</label><input id={"p" + k} type="number" value={f.params[k] ?? v} onChange={(e) => setF({ ...f, params: { ...f.params, [k]: Number(e.target.value) } })} /></div>
        ))}</div>
        <p className="small muted">Default exit also includes an 8% stop loss. You can write your own rules after creating it.</p>
        <button className="primary" disabled={!f.symbol || a.busy} onClick={create}>Create (as Draft)</button>
        <p className="err" role="alert">{a.error}</p>
      </section>
      <section className="card">
        <h2>Your strategies</h2>
        {list.data?.length ? (
          <table className="tbl"><thead><tr><th>Name</th><th>Stock</th><th>Stage</th><th className="num">Version</th><th className="num">Last test: return</th><th className="num">worst fall</th></tr></thead>
            <tbody>{list.data.map((s) => (
              <tr key={s.id}><td><Link href={`/strategies/${s.id}`}>{s.name}</Link></td><td>{s.symbol}</td><td><span className="pill">{s.status}</span></td><td className="num">v{s.version}</td>
                <td className="num">{s.headline ? pct(s.headline.total_return) : "not tested"}</td><td className="num">{s.headline ? pct(s.headline.max_drawdown) : ""}</td></tr>
            ))}</tbody></table>
        ) : <Empty title="No strategies yet">Pick an idea above to start.</Empty>}
      </section>
    </>
  );
}
