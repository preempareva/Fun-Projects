"use client";
import { useEffect, useState } from "react";
import { api, when } from "@/lib/api";

type Entry = { id: number; at: string; user: string; role: string; action: string; entity: string; entity_id: string; detail: string };

export default function AuditPage() {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => { api.get<Entry[]>("/audit").then(setRows).catch((e) => setErr(e.message)); }, []);
  return (
    <>
      <h1>Audit log</h1>
      <p className="small muted">Every change, who made it and when. Entries cannot be edited or deleted, by anyone.</p>
      {err && <p className="err">{err}</p>}
      <div className="card table-wrap">
        <table className="tbl">
          <thead><tr><th>When</th><th>Who</th><th>Action</th><th>On</th><th>Detail</th></tr></thead>
          <tbody>
            {rows?.map((r) => (
              <tr key={r.id}><td className="small" style={{ whiteSpace: "nowrap" }}>{when(r.at)}</td><td>{r.user} <span className="muted small">{r.role}</span></td>
                <td className="mono">{r.action}</td><td className="small">{r.entity} {r.entity_id}</td><td className="small">{r.detail}</td></tr>
            ))}
            {!rows && !err && <tr><td colSpan={5} className="muted">Loading…</td></tr>}
          </tbody>
        </table>
      </div>
    </>
  );
}
