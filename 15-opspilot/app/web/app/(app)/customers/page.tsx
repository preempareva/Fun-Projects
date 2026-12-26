"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api, ApiError, Customer } from "@/lib/api";
import { useAction, useMe } from "@/lib/shell";

export default function CustomersPage() {
  const { can } = useMe();
  const [rows, setRows] = useState<Customer[] | null>(null);
  const [f, setF] = useState({ name: "", gstin: "", city: "", phone: "", credit_days: "0", aliases: "" });
  const [csv, setCsv] = useState("");
  const [result, setResult] = useState("");
  const a = useAction();
  const load = useCallback(() => api.get<Customer[]>("/customers").then(setRows).catch((e) => a.setError(e.message)), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  const [editId, setEditId] = useState<number | null>(null);
  const blank = { name: "", gstin: "", city: "", phone: "", credit_days: "0", aliases: "" };
  // one form adds or edits; an exact duplicate name comes back as a warning the person must confirm
  const add = () => a.run(async () => {
    const body = { ...f, credit_days: Number(f.credit_days) || 0, aliases: f.aliases.split(/[;,]/).map((x) => x.trim()).filter(Boolean) };
    const send = (allow: boolean) => editId ? api.patch(`/customers/${editId}`, { ...body, allow_duplicate_name: allow }) : api.post("/customers", { ...body, allow_duplicate_name: allow });
    try { await send(false); }
    catch (e) {
      if (!(e instanceof ApiError) || e.code !== "DUPLICATE_NAME" || !window.confirm(e.message)) throw e;
      await send(true);
    }
    setF(blank); setEditId(null); load();
  });
  const startEdit = (c: Customer) => { setEditId(c.id); setF({ name: c.name, gstin: c.gstin ?? "", city: c.city, phone: c.phone, credit_days: String(c.credit_days), aliases: c.aliases.join(", ") }); };
  const importCsv = () => a.run(async () => {
    const r = await api.post<{ added: number; skipped: string[] }>("/import/customers", { csv });
    setResult(`${r.added} added` + (r.skipped.length ? `; skipped ${r.skipped.join("; ")}` : "")); setCsv(""); load();
  });
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <h1>Customers</h1>
      <div className="card table-wrap">
        <table className="tbl">
          <thead><tr><th>Name</th><th>GSTIN</th><th>City</th><th>Phone</th><th className="num">Credit days</th><th>Also known as</th>{can("masters.edit") && <th><span className="sr-only">Edit</span></th>}</tr></thead>
          <tbody>
            {rows?.map((c) => <tr key={c.id}><td><Link href={`/orders?q=${encodeURIComponent(c.name)}`} title="See this customer's orders">{c.name}</Link></td><td className="mono">{c.gstin ?? ""}</td><td>{c.city}</td><td>{c.phone}</td><td className="num">{c.credit_days}</td><td className="small muted">{c.aliases.join(", ")}</td>{can("masters.edit") && <td><button className="small" onClick={() => startEdit(c)}>Edit</button></td>}</tr>)}
            {rows && !rows.length && <tr><td colSpan={6} className="muted">No customers yet. Add one below or import a spreadsheet.</td></tr>}
            {!rows && <tr><td colSpan={6} className="muted">{a.error || "Loading…"}</td></tr>}
          </tbody>
        </table>
      </div>
      {can("masters.edit") && (
        <div className="grid two" style={{ marginTop: "1rem" }}>
          <section className="card">
            <h2>{editId ? "Edit customer" : "Add a customer"}</h2>
            <div className="row">
              <div className="field"><label htmlFor="cn">Name</label><input id="cn" value={f.name} onChange={set("name")} /></div>
              <div className="field"><label htmlFor="cg">GSTIN</label><input id="cg" value={f.gstin} onChange={set("gstin")} placeholder="27AAACA1111A1Z1" /></div>
            </div>
            <div className="row">
              <div className="field"><label htmlFor="cc">City</label><input id="cc" value={f.city} onChange={set("city")} /></div>
              <div className="field"><label htmlFor="cp">Phone</label><input id="cp" value={f.phone} onChange={set("phone")} /></div>
              <div className="field"><label htmlFor="cd">Credit days</label><input id="cd" inputMode="numeric" value={f.credit_days} onChange={set("credit_days")} /></div>
            </div>
            <div className="field"><label htmlFor="ca">Other names they use (comma separated)</label><input id="ca" value={f.aliases} onChange={set("aliases")} /></div>
            <button className="primary" disabled={a.busy || !f.name.trim()} onClick={add}>{editId ? "Save changes" : "Add customer"}</button>
            {editId && <button onClick={() => { setEditId(null); setF(blank); }} style={{ marginLeft: ".5rem" }}>Cancel</button>}
            <p className="err" role="alert">{a.error}</p>
          </section>
          <section className="card">
            <h2>Import customers</h2>
            <p className="small muted">CSV with a header: name, gstin, city, phone, creditdays, aliases (separated by ;). A bad row is skipped and reported; the rest import.</p>
            <textarea value={csv} onChange={(e) => setCsv(e.target.value)} aria-label="Customers CSV" />
            <button disabled={a.busy || !csv.trim()} onClick={importCsv} style={{ marginTop: ".6rem" }}>Import</button>
            {result && <p className="ok-text small">{result}</p>}
          </section>
        </div>
      )}
    </>
  );
}
