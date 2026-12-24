"use client";
import { useEffect, useState } from "react";
import { api, when } from "@/lib/api";
import { Empty } from "@/lib/shell";

type Entry = { id: number; at: string; user: string; role: string; action: string; entity: string; entity_id: string; detail: string };

export default function Audit() {
  const [rows, setRows] = useState<Entry[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => {
    const h = setTimeout(() => api.get<Entry[]>(`/audit${q ? `?q=${encodeURIComponent(q)}` : ""}`).then(setRows), 250);
    return () => clearTimeout(h);
  }, [q]);
  return (
    <>
      <h1>Audit log</h1>
      <p className="small muted">Every change, who made it and when. Entries can never be edited or deleted.</p>
      <input aria-label="Search" placeholder="Search: a name, a tender number, an action…" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 420, marginBottom: ".8rem" }} />
      {!rows ? <p className="muted">Loading…</p> : rows.length ? (
        <div className="card table-wrap">
          <table className="tbl stack">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Detail</th></tr></thead>
            <tbody>{rows.map((r) => (
              <tr key={r.id}>
                <td data-l="When" style={{ whiteSpace: "nowrap" }}>{when(r.at)}</td>
                <td data-l="Who">{r.user}<div className="small muted">{r.role}</div></td>
                <td data-l="What" className="mono">{r.action}</td>
                <td data-l="Detail">{r.detail}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <Empty>No entries match.</Empty>}
    </>
  );
}
