"use client";
import { useCallback, useEffect, useState } from "react";
import { api, User, when } from "@/lib/api";
import { Help, useAction, useMe } from "@/lib/shell";

const ROLES = [["owner", "Owner"], ["bid_manager", "Bid manager"], ["finance", "Finance"], ["operations", "Operations"], ["consultant", "External consultant"]];

export default function Team() {
  const { me } = useMe();
  const [users, setUsers] = useState<User[]>([]);
  const [f, setF] = useState({ name: "", email: "", role: "bid_manager" });
  const [temp, setTemp] = useState("");
  const a = useAction();
  const load = useCallback(() => api.get<User[]>("/users").then(setUsers), []);
  useEffect(() => { load(); }, [load]);
  return (
    <>
      <h1>Team</h1>
      <Help id="team" title="Who can do what">
        <b>Owner</b>: everything, approves large quotes and contract changes. <b>Bid manager</b>: runs bids, approves tasks and normal quotes.
        <b> Finance</b>: prices, invoices and payments. <b>Operations</b>: contracts, shipments and acceptance. <b>External consultant</b>: only the tenders
        you share, never prices, documents or money. Removing someone signs them out at once; what they did stays in the audit log.
      </Help>
      <div className="card table-wrap">
        <table className="tbl stack">
          <thead><tr><th>Name</th><th>Role</th><th>Status</th><th></th></tr></thead>
          <tbody>{users.map((u) => (
            <tr key={u.id}>
              <td data-l="Name">{u.name}<div className="small muted">{u.email}</div></td>
              <td data-l="Role">
                <select aria-label={`Role of ${u.name}`} value={u.role} disabled={!u.active || u.id === me.user.id}
                  onChange={(e) => a.run(async () => { await api.patch(`/users/${u.id}`, { role: e.target.value }); load(); })}>
                  {ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </td>
              <td data-l="Status">{u.active ? <span className="pill good">Active</span> : <span className="pill bad">Removed {when(u.revoked_at)}{u.revoked_reason ? `: ${u.revoked_reason}` : ""}</span>}</td>
              <td data-l="">{u.id !== me.user.id && (u.active
                ? <button className="small danger" onClick={() => { const r = prompt(`Remove ${u.name}'s access now? Reason:`); if (r !== null) a.run(async () => { await api.patch(`/users/${u.id}`, { active: false, reason: r }); load(); }); }}>Remove access</button>
                : <button className="small" onClick={() => a.run(async () => { await api.patch(`/users/${u.id}`, { active: true }); load(); })}>Restore</button>)}</td>
            </tr>
          ))}</tbody>
        </table>
        <p className="err" role="alert">{a.error}</p>
      </div>
      <form className="card" onSubmit={(e) => { e.preventDefault(); a.run(async () => { const r = await api.post<{ temporary_password: string }>("/users", f); setTemp(`${f.email}: ${r.temporary_password}`); setF({ ...f, name: "", email: "" }); load(); }); }}>
        <h2>Add someone</h2>
        <div className="row">
          <div className="field"><label htmlFor="un">Name</label><input id="un" required value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></div>
          <div className="field"><label htmlFor="ue">Email</label><input id="ue" type="email" required value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></div>
          <div className="field"><label htmlFor="ur">Role</label><select id="ur" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{ROLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        </div>
        <button className="primary" disabled={a.busy}>Add</button>
        {temp && <p className="note" style={{ marginTop: ".6rem" }}>One-time password for {temp}. Hand it over privately; they should change it.</p>}
      </form>
    </>
  );
}
