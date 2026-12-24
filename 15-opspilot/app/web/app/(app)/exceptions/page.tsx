"use client";
import { useCallback, useEffect, useState } from "react";
import { api, Exc } from "@/lib/api";
import { ExcCard } from "@/lib/exc";

const SEVS = ["high", "medium", "low"] as const;

export default function ExceptionsPage() {
  const [tab, setTab] = useState<"open" | "resolved">("open");
  const [sev, setSev] = useState("");
  const [rows, setRows] = useState<Exc[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api.get<Exc[]>(`/exceptions?status=${tab}`).then(setRows).catch((e) => setErr(e.message)), [tab]);
  useEffect(() => { setRows(null); load(); }, [load]);
  const count = (s: string) => rows?.filter((e) => e.severity === s).length ?? 0;
  // once the last one of a severity is resolved, fall back to showing everything
  const shown = rows?.filter((e) => !sev || !count(sev) || e.severity === sev);
  return (
    <>
      <div className="row spread">
        <h1>Exceptions</h1>
        <div className="row" role="tablist">
          <button role="tab" aria-selected={tab === "open"} className={tab === "open" ? "primary" : ""} onClick={() => setTab("open")}>Open</button>
          <button role="tab" aria-selected={tab === "resolved"} className={tab === "resolved" ? "primary" : ""} onClick={() => setTab("resolved")}>Resolved</button>
        </div>
      </div>
      {rows && rows.length > 0 && (
        <div className="row" style={{ marginBottom: ".8rem" }} aria-label="Filter by severity">
          <button className={!sev ? "primary" : ""} onClick={() => setSev("")}>All {rows.length}</button>
          {SEVS.map((s) => count(s) > 0 && <button key={s} className={sev === s ? "primary" : ""} onClick={() => setSev(s)}>{s[0].toUpperCase() + s.slice(1)} {count(s)}</button>)}
        </div>
      )}
      {err && <p className="err">{err}</p>}
      {!shown ? <p className="muted">Loading…</p> : shown.length ? shown.map((e) => <ExcCard key={e.id} e={e} onDone={load} />) :
        <p className="muted">{tab === "open" ? "Nothing open. New problems appear here as soon as a check finds them." : "Nothing resolved yet."}</p>}
    </>
  );
}
