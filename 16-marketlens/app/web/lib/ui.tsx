"use client";
import { useEffect, useRef, useState } from "react";
import { DataMeta, day, inr, pct, Read, Signal, signOf, tone, Trend } from "./api";

/** The source of a price, always visible: SAMPLE, delayed Yahoo, or your CSV. */
export function DataTag({ data }: { data: DataMeta | null | undefined }) {
  if (!data) return null;
  const cls = data.sample ? "tag-sample" : data.source === "csv" ? "tag-csv" : "tag-live";
  const text = data.sample ? "SAMPLE" : data.source === "csv" ? "CSV" : "Delayed";
  return (
    <span className={`tag ${cls}${data.stale ? " tag-stale" : ""}`} title={data.label + (data.note ? " — " + data.note : "")}>
      {text}{data.stale ? " · old" : ""}
    </span>
  );
}

/** The full source line under a section. */
export function DataLine({ data }: { data: DataMeta | null | undefined }) {
  if (!data) return null;
  return <p className="dataline"><DataTag data={data} /> {data.label}{data.note ? <span className="warn"> {data.note}</span> : null}</p>;
}

/** A word with a one-line explanation on hover or focus. */
export function Term({ children, tip }: { children: React.ReactNode; tip: string }) {
  return <abbr className="term" title={tip} tabIndex={0}>{children}</abbr>;
}

/** "How this page works": shown until dismissed, then folded into a small link. */
export function Help({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const key = "ml.help." + id;
  const [open, setOpen] = useState(true);
  useEffect(() => { setOpen(localStorage.getItem(key) !== "hidden"); }, [key]);
  if (!open) return <button className="link small helplink" onClick={() => { localStorage.removeItem(key); setOpen(true); }}>How this page works</button>;
  return (
    <aside className="help" aria-label="How this page works">
      <div className="row spread"><b>{title}</b><button className="link small" onClick={() => { localStorage.setItem(key, "hidden"); setOpen(false); }}>Got it, hide</button></div>
      <div className="small">{children}</div>
    </aside>
  );
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return <div className="empty"><b>{title}</b>{children ? <div className="small muted">{children}</div> : null}</div>;
}

/** A failed load: what went wrong and a way to try again. */
export function ErrorBox({ error, retry, children }: { error: string; retry?: () => void; children?: React.ReactNode }) {
  return (
    <div className="card errbox" role="alert">
      <b>Could not load this page.</b>
      <p className="small">{error}</p>
      <div className="row">{retry ? <button className="primary" onClick={retry}>Try again</button> : null}{children}</div>
    </div>
  );
}

/** Grouped bars per period (for example revenue and profit per quarter), with values on hover/focus and a text summary for screen readers. */
export function BarChart({ labels, series, format, height = 170, summary }: { labels: string[]; series: { name: string; color: string; values: number[] }[]; format: (v: number) => string; height?: number; summary: string }) {
  const [hover, setHover] = useState<number | null>(null);
  // draw at the real width so the quarter labels stay readable on phones
  const wrap = useRef<HTMLDivElement>(null);
  const [W, setW] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(260, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const all = series.flatMap((s) => s.values).filter((v) => isFinite(v));
  if (!labels.length || !all.length) return null;
  const H = height, L = 8, R = 8, T = 10, B = 22;
  const hi = Math.max(0, ...all), lo = Math.min(0, ...all), span = hi - lo || 1;
  const y = (v: number) => T + ((hi - v) / span) * (H - T - B);
  const slot = (W - L - R) / labels.length, gap = slot * 0.22, bw = (slot - gap) / series.length;
  return (
    <div className="chart" ref={wrap}>
      <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={summary} onPointerLeave={() => setHover(null)}>
        <line x1={L} x2={W - R} y1={y(0)} y2={y(0)} className="grid" />
        {labels.map((lab, i) => (
          <g key={lab} onPointerEnter={() => setHover(i)} onFocus={() => setHover(i)} onBlur={() => setHover(null)} tabIndex={0} aria-label={`${lab}: ${series.map((s) => `${s.name} ${format(s.values[i])}`).join(", ")}`}>
            <rect x={L + i * slot} y={T} width={slot} height={H - T - B} fill={hover === i ? "var(--hover, rgba(127,127,127,.12))" : "transparent"} />
            {series.map((s, k) => {
              const v = s.values[i];
              return isFinite(v) ? <rect key={s.name} x={L + i * slot + gap / 2 + k * bw} y={Math.min(y(v), y(0))} width={Math.max(1, bw - 2)} height={Math.max(1, Math.abs(y(v) - y(0)))} rx={2} fill={s.color} /> : null;
            })}
            <text x={L + i * slot + slot / 2} y={H - 6} textAnchor="middle" className="axis">{lab}</text>
          </g>
        ))}
      </svg>
      {hover != null ? (
        <div className="tooltip small"><b>{labels[hover]}</b>{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}: {format(s.values[hover])}</span>)}</div>
      ) : <div className="tooltip small muted">Move over or tab to a bar to see its numbers</div>}
    </div>
  );
}

export function Change({ v, dp = 2 }: { v: number | null | undefined; dp?: number }) {
  return <span className={tone(v == null ? v : v * 100, dp)}>{pct(v, dp)}</span>;
}

/** Rupee gain or loss with a sign and colour; a value that rounds to zero shows plain "₹0". */
export function Gain({ v, dp = 0 }: { v: number | null | undefined; dp?: number }) {
  return <span className={tone(v, dp)}>{inr(v, dp, true)}</span>;
}

const sourceKey = (d: DataMeta | null | undefined) => (d ? `${d.sample ? "sample" : d.source}${d.stale ? ":stale" : ""}` : "");
/** The source most rows in a card share: shown once in the card header instead of on every row. */
export function commonSource(items: (DataMeta | null | undefined)[]): DataMeta | null {
  const counts = new Map<string, { n: number; d: DataMeta }>();
  for (const d of items) if (d) { const k = sourceKey(d); const c = counts.get(k); counts.set(k, { n: (c?.n ?? 0) + 1, d: c?.d ?? d }); }
  let best: { n: number; d: DataMeta } | null = null;
  for (const c of counts.values()) if (!best || c.n > best.n) best = c;
  return best ? best.d : null;
}
/** A row's source tag, shown only when it differs from the card's common source (so mixed data stays honest without noise). */
export function RowTag({ data, common }: { data: DataMeta | null | undefined; common: DataMeta | null }) {
  if (!data || (common && sourceKey(data) === sourceKey(common))) return null;
  return <DataTag data={data} />;
}

/** One sentence computed from the data, above the table it describes. */
export function Insight({ children }: { children: React.ReactNode }) {
  return children ? <p className="insight">{children}</p> : null;
}

/** A tiny line of the last month of closes; colour follows the month's direction. */
export function Spark({ values, label }: { values: number[] | undefined; label: string }) {
  if (!values || values.length < 2) return null;
  const W = 84, H = 24, lo = Math.min(...values), hi = Math.max(...values);
  const pts = values.map((v, i) => `${((i * W) / (values.length - 1)).toFixed(1)},${(hi === lo ? H / 2 : 2 + ((hi - v) * (H - 4)) / (hi - lo)).toFixed(1)}`).join(" ");
  const ch = values[values.length - 1] / values[0] - 1, dir = signOf(ch * 100, 1);
  return (
    <svg className="spark" viewBox={`0 0 ${W} ${H}`} width={W} height={H} role="img" aria-label={`${label} last month: ${pct(ch)}`}>
      <polyline points={pts} fill="none" stroke={dir > 0 ? "var(--good)" : dir < 0 ? "var(--bad)" : "var(--muted)"} strokeWidth={1.6} strokeLinejoin="round" strokeLinecap="round" />
    </svg>
  );
}

export function TrendTag({ t }: { t: Trend | undefined }) {
  if (!t) return null;
  return <span className={"trend " + t.key} title={t.text}>{t.word}</span>;
}

/** Trend, momentum, valuation against sector peers, quality: what each number says and why it matters. Never advice. */
export function PlainRead({ lines, asOf, data }: { lines: Read[]; asOf: string | null; data: DataMeta | null | undefined }) {
  if (!lines.length) return null;
  return (
    <section className="card">
      <div className="row spread"><h2 style={{ margin: 0 }}>Plain-English read</h2><DataTag data={data} /></div>
      <p className="small muted">What the numbers say on the close of {day(asOf)}. A description, not a recommendation to buy or sell.</p>
      <div className="reads">
        {lines.map((l) => (
          <div className="read" key={l.key}>
            <span className="read-k">{l.title}</span>
            <div><b className={l.tone}>{l.headline}</b><p>{l.text}</p><p className="why"><span>Why it matters:</span> {l.why}</p></div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Kpi({ label, value, sub, hot }: { label: string; value: React.ReactNode; sub?: React.ReactNode; hot?: boolean }) {
  return <div className={"card kpi" + (hot ? " hot" : "")}><small>{label}</small><b>{value}</b>{sub ? <small>{sub}</small> : null}</div>;
}

type Series = { name: string; color: string; values: (number | null)[]; dashed?: boolean };

/** A simple SVG line chart with a crosshair tooltip. One y-axis only. */
export function LineChart({ dates, series, format = (v) => inr(v), axis, height = 220 }: { dates: string[]; series: Series[]; format?: (v: number) => string; axis?: (v: number) => string; height?: number }) {
  const axisFmt = axis ?? ((v: number) => (Math.abs(v) >= 100 ? format(Math.round(v)).replace(/\.00$/, "") : format(v)));
  const ref = useRef<SVGSVGElement>(null);
  const wrap = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<number | null>(null);
  // draw at the real width, so text stays readable in half-width cards and on phones
  const [W, setW] = useState(720);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setW(Math.max(280, Math.round(el.clientWidth))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [dates.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps
  const H = height, L = 64, R = 12, T = 12, B = 26;
  const all = series.flatMap((s) => s.values.filter((v): v is number => v != null && isFinite(v)));
  if (!dates.length || !all.length) return <div ref={wrap}><Empty title="No data to chart yet" /></div>;
  let lo = Math.min(...all), hi = Math.max(...all);
  if (lo === hi) { lo -= 1; hi += 1; }
  const pad = (hi - lo) * 0.06; lo -= pad; hi += pad;
  const x = (i: number) => L + (i / Math.max(1, dates.length - 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - lo) / (hi - lo)) * (H - T - B);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => lo + f * (hi - lo));
  const path = (vals: (number | null)[]) => vals.map((v, i) => (v == null ? "" : `${i && vals[i - 1] != null ? "L" : "M"}${x(i).toFixed(1)},${y(v).toFixed(1)}`)).join("");
  const onMove = (e: React.PointerEvent) => {
    const r = ref.current!.getBoundingClientRect();
    const px = ((e.clientX - r.left) / r.width) * W;
    setHover(Math.max(0, Math.min(dates.length - 1, Math.round(((px - L) / (W - L - R)) * (dates.length - 1)))));
  };
  const xi = W < 420 ? [0, dates.length - 1] : [0, Math.floor((dates.length - 1) / 2), dates.length - 1];
  return (
    <div className="chart" ref={wrap}>
      {series.length > 1 ? (
        <div className="legend">{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}</span>)}</div>
      ) : null}
      <svg ref={ref} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={series.map((s) => s.name).join(" and ") + " chart"} onPointerMove={onMove} onPointerLeave={() => setHover(null)}>
        {ticks.map((t, i) => (
          <g key={i}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} className="grid" /><text x={L - 6} y={y(t) + 4} textAnchor="end" className="axis">{axisFmt(t)}</text></g>
        ))}
        {xi.map((i) => <text key={i} x={x(i)} y={H - 6} textAnchor={i === 0 ? "start" : i === dates.length - 1 ? "end" : "middle"} className="axis">{day(dates[i])}</text>)}
        {series.map((s) => <path key={s.name} d={path(s.values)} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "5 4" : undefined} />)}
        {hover != null ? (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={T} y2={H - B} className="cross" />
            {series.map((s) => (s.values[hover] != null ? <circle key={s.name} cx={x(hover)} cy={y(s.values[hover] as number)} r={4} fill={s.color} stroke="var(--panel)" strokeWidth={2} /> : null))}
          </g>
        ) : null}
      </svg>
      {hover != null ? (
        <div className="tooltip small">
          <b>{day(dates[hover])}</b>{series.map((s) => <span key={s.name}><i style={{ background: s.color }} />{s.name}: {s.values[hover] == null ? "-" : format(s.values[hover] as number)}</span>)}
        </div>
      ) : <div className="tooltip small muted">Move over the chart to see each day</div>}
    </div>
  );
}

/** A signal as an inspectable object: what fired, what argues against it, risk and limits. Never a bare buy or sell. */
export function SignalCard({ s }: { s: Signal }) {
  return (
    <div className={"signal " + s.kind}>
      <div className="row spread">
        <b>{s.symbol}: {s.name}</b>
        <span className="pill">{s.kind === "setup" ? "Setup to study" : "Warning"}</span>
      </div>
      <p className="small muted">Rule {s.rule_id} v{s.rule_version} · on the close of {day(s.data_time)} ({inr(s.close)})</p>
      <details>
        <summary className="small">What it saw, what argues against it ({s.evidence.supporting} for, {s.evidence.contrary} against)</summary>
        <ul className="small">
          {s.conditions.map((c) => <li key={c.text}>✓ {c.text}</li>)}
          {s.contrary.map((c) => <li key={c.rule} className="warn">✗ {c.text} <span className="muted">({c.detail})</span></li>)}
        </ul>
        <p className="small"><b>Undone if:</b> {s.invalidation}</p>
        <p className="small"><b>Risk:</b> {s.risk.stop ? `example stop ${inr(s.risk.stop)} (${pct(s.risk.stop_pct ?? null, 1, false)} below). ` : ""}{s.risk.note}</p>
        <p className="small muted"><b>Limits:</b> {s.limitations.join(" ")}</p>
      </details>
    </div>
  );
}
