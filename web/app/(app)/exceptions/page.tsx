"use client";
import { useCallback, useEffect, useState } from "react";
import { api, Exc } from "@/lib/api";
import { ExcCard } from "@/lib/exc";

export default function ExceptionsPage() {
  const [tab, setTab] = useState<"open" | "resolved">("open");
  const [rows, setRows] = useState<Exc[] | null>(null);
  const [err, setErr] = useState("");
  const load = useCallback(() => api.get<Exc[]>(`/exceptions?status=${tab}`).then(setRows).catch((e) => setErr(e.message)), [tab]);
  useEffect(() => { setRows(null); load(); }, [load]);
  return (
    <>
      <div className="row spread">
        <h1>Exceptions</h1>
        <div className="row" role="tablist">
          <button role="tab" aria-selected={tab === "open"} className={tab === "open" ? "primary" : ""} onClick={() => setTab("open")}>Open</button>
          <button role="tab" aria-selected={tab === "resolved"} className={tab === "resolved" ? "primary" : ""} onClick={() => setTab("resolved")}>Resolved</button>
        </div>
      </div>
      {err && <p className="err">{err}</p>}
      {!rows ? <p className="muted">Loading…</p> : rows.length ? rows.map((e) => <ExcCard key={e.id} e={e} onDone={load} />) :
        <p className="muted">{tab === "open" ? "Nothing open." : "Nothing resolved yet."}</p>}
    </>
  );
}
