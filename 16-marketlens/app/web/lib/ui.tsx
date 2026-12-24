"use client";
import { useEffect, useRef, useState } from "react";
import { DataMeta, day, inr, pct, Signal, tone } from "./api";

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

export function Change({ v, dp = 2 }: { v: number | null | undefined; dp?: number }) {
  return <span className={tone(v)}>{pct(v, dp)}</span>;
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
