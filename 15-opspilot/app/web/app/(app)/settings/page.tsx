"use client";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAction, useMe } from "@/lib/shell";

type U = { id: number; name: string; email: string; role: string; active: boolean };

export default function SettingsPage() {
  const { me, can, reloadMe } = useMe();
  const [limits, setLimits] = useState({ approval_limit: me.company.approval_limit, price_tolerance_pct: me.company.price_tolerance_pct });
  const [users, setUsers] = useState<U[]>([]);
  const [nu, setNu] = useState({ name: "", email: "", role: "operator" });
  const [temp, setTemp] = useState("");
  const [pw, setPw] = useState({ old: "", new: "" });
  const [saved, setSaved] = useState("");
  const a = useAction();
  const loadUsers = useCallback(() => { if (can("users.manage")) api.get<U[]>("/users").then(setUsers).catch(() => {}); }, [can]);
  useEffect(() => { loadUsers(); }, [loadUsers]);

  const saveLimits = () => a.run(async () => { await api.patch("/company", limits); await reloadMe(); setSaved("Rules saved. They apply to orders checked from now on."); });
  const addUser = () => a.run(async () => {
    const r = await api.post<{ temporary_password: string; user: U }>("/users", nu);
    setTemp(`${r.user.email} can sign in with ${r.temporary_password}. Share it privately; it is shown only once.`);
    setNu({ name: "", email: "", role: "operator" }); loadUsers();
  });
  const patch = (id: number, body: Partial<U>) => a.run(async () => {
    const u = users.find((x) => x.id === id);
    if (body.active === false && !window.confirm(`Deactivate ${u?.name ?? "this person"}? They are signed out at once and cannot sign in until reactivated.`)) return;
    await api.patch(`/users/${id}`, body); loadUsers();
  });
  const changePw = () => a.run(async () => { await api.post("/me/password", pw); setPw({ old: "", new: "" }); setSaved("Password changed. Other sessions were signed out."); });

  return (
    <>
      <h1>Settings</h1>
      <p className="err" role="alert">{a.error}</p>
      {saved && <p className="ok-text">{saved}</p>}
      <div className="grid two">
        {can("settings") && (
          <section className="card">
            <h2>Rules</h2>
            <div className="field"><label htmlFor="al">Orders above this value (before GST) need a manager or the owner, other than the person who entered them (₹)</label><input id="al" inputMode="decimal" value={limits.approval_limit} onChange={(e) => setLimits({ ...limits, approval_limit: e.target.value })} /></div>
            <div className="field"><label htmlFor="pt">Flag prices that differ from the list by more than (%)</label><input id="pt" inputMode="decimal" value={limits.price_tolerance_pct} onChange={(e) => setLimits({ ...limits, price_tolerance_pct: e.target.value })} /></div>
            <button className="primary" disabled={a.busy} onClick={saveLimits}>Save rules</button>
          </section>
        )}
        <section className="card">
          <h2>Your password</h2>
          <div className="field"><label htmlFor="op">Current password</label><input id="op" type="password" autoComplete="current-password" value={pw.old} onChange={(e) => setPw({ ...pw, old: e.target.value })} /></div>
          <div className="field"><label htmlFor="np">New password (10+ characters)</label><input id="np" type="password" autoComplete="new-password" value={pw.new} onChange={(e) => setPw({ ...pw, new: e.target.value })} /></div>
          <button disabled={a.busy || !pw.old || pw.new.length < 10} onClick={changePw}>Change password</button>
        </section>
      </div>
      {can("users.manage") && (
        <section className="card">
          <h2>People</h2>
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id}>
                  <td>{u.name}</td><td>{u.email}</td>
                  <td><select aria-label={`Role of ${u.name}`} value={u.role} onChange={(e) => patch(u.id, { role: e.target.value })} disabled={a.busy}>
                    <option value="owner">Owner</option><option value="manager">Manager</option><option value="operator">Operator</option></select></td>
                  <td>{u.active ? "Active" : "Deactivated"}</td>
                  <td>{u.id !== me.user.id && <button onClick={() => patch(u.id, { active: !u.active })} disabled={a.busy}>{u.active ? "Deactivate" : "Reactivate"}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
          <h2 style={{ marginTop: "1rem" }}>Add a person</h2>
          <div className="row">
            <div className="field"><label htmlFor="un">Name</label><input id="un" value={nu.name} onChange={(e) => setNu({ ...nu, name: e.target.value })} /></div>
            <div className="field"><label htmlFor="ue">Email</label><input id="ue" type="email" value={nu.email} onChange={(e) => setNu({ ...nu, email: e.target.value })} /></div>
            <div className="field"><label htmlFor="ur">Role</label><select id="ur" value={nu.role} onChange={(e) => setNu({ ...nu, role: e.target.value })}>
              <option value="operator">Operator: enters and moves orders</option><option value="manager">Manager: also approves, cancels, adjusts stock</option><option value="owner">Owner: everything</option></select></div>
          </div>
          <button className="primary" disabled={a.busy || !nu.name || !nu.email} onClick={addUser}>Add</button>
          {temp && <div className="note" style={{ marginTop: ".8rem" }}>{temp}</div>}
        </section>
      )}
    </>
  );
}
