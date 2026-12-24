"use client";
import { useCallback, useEffect, useState } from "react";
import { api, dayText, inr, VaultDoc } from "@/lib/api";
import { Empty, Help, useAction, useMe } from "@/lib/shell";

type Company = {
  name: string; city: string; gstin: string; udyam: string; products: string[]; sectors: string[]; states: string[];
  owner_approval_above: number; review_confidence: number; expiring_days: number;
  turnover?: { fy: string; amount: number; document_id: number | null }[];
  experience?: { id: number; title: string; buyer: string; value: number; completed_on: string | null; document_id: number | null }[];
};

export default function CompanyPage() {
  const { can } = useMe();
  const [c, setC] = useState<Company | null>(null);
  const [vault, setVault] = useState<{ types: Record<string, string>; documents: VaultDoc[] } | null>(null);
  const load = useCallback(() => {
    api.get<Company>("/company").then(setC);
    api.get<{ types: Record<string, string>; documents: VaultDoc[] }>("/vault").then(setVault).catch(() => {});
  }, []);
  useEffect(load, [load]);
  const a = useAction();
  const [doc, setDoc] = useState({ type: "gst", title: "", issued_on: "", expires_on: "" });
  const [file, setFile] = useState<File | null>(null);
  const [renew, setRenew] = useState<{ id: number; expires_on: string } | null>(null);
  const [tv, setTv] = useState({ fy: "", amount: "" });
  const [ex, setEx] = useState({ title: "", buyer: "", value: "", completed_on: "" });
  if (!c) return <p className="muted">Loading…</p>;
  const edit = can("profile.edit"), vedit = can("vault.edit");
  const addDoc = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      const fd = new FormData();
      Object.entries(doc).forEach(([k, v]) => fd.append(k, v));
      if (file) fd.append("file", file);
      await api.post("/vault", fd);
      setDoc({ ...doc, title: "", issued_on: "", expires_on: "" });
      setFile(null);
      load();
    });
  };
  const bad = vault?.documents.filter((d) => d.status.code === "expired" || d.status.code === "expiring") ?? [];
  return (
    <>
      <h1>Company &amp; documents</h1>
      <Help id="company" title="Why this matters">
        Eligibility is checked against what is here: turnover, past orders and documents. Each document keeps every version with its expiry date.
        An expired document blocks any bid that needs it: it is never used silently. Upload the renewed copy as a new version.
      </Help>
      {bad.length > 0 && <div className="flag-bad">{bad.map((d) => `${d.title}: ${d.status.label.toLowerCase()}`).join(" · ")}</div>}
      <div className="card">
        <h2>Documents</h2>
        {vault?.documents.length ? (
          <div className="table-wrap">
            <table className="tbl stack">
              <thead><tr><th>Document</th><th>Status</th><th>Current file</th><th>Versions</th><th></th></tr></thead>
              <tbody>
                {vault.documents.map((d) => (
                  <tr key={d.id}>
                    <td data-l="Document"><b>{d.title}</b><div className="small muted">{d.type_label}</div></td>
                    <td data-l="Status"><span className={"pill " + (d.status.code === "expired" ? "bad" : d.status.code === "expiring" ? "warn" : "good")}>{d.status.label}</span>
                      {!d.verified && <div className="small warn">Not checked against the original</div>}</td>
                    <td data-l="File">{d.current?.file_name}<div className="small muted">{d.current?.issued_on ? `Issued ${dayText(d.current.issued_on)}` : ""}</div></td>
                    <td data-l="Versions">{d.versions}</td>
                    <td data-l="">
                      {vedit && <div className="row">
                        <button className="small" onClick={() => setRenew({ id: d.id, expires_on: "" })}>Upload renewal</button>
                        {!d.verified && <button className="small" onClick={() => a.run(async () => { await api.post(`/vault/${d.id}/verify`); load(); })}>Mark checked</button>}
                      </div>}
                      {renew?.id === d.id && (
                        <div className="row" style={{ marginTop: ".3rem" }}>
                          <input type="date" aria-label="New expiry date" value={renew.expires_on} onChange={(e) => setRenew({ ...renew, expires_on: e.target.value })} />
                          <button className="small primary" onClick={() => a.run(async () => {
                            const fd = new FormData(); fd.append("expires_on", renew.expires_on); fd.append("file_name", `${d.title} (renewed)`);
                            await api.post(`/vault/${d.id}/renew`, fd); setRenew(null); load();
                          })}>Save</button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : <Empty>No documents yet. Start with GST, PAN and Udyam.</Empty>}
        {vedit && vault && (
          <details className="more">
            <summary>Add a document</summary>
            <form onSubmit={addDoc} style={{ marginTop: ".6rem" }}>
              <div className="row">
                <div className="field"><label htmlFor="dt">Kind</label>
                  <select id="dt" value={doc.type} onChange={(e) => setDoc({ ...doc, type: e.target.value })}>{Object.entries(vault.types).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
                <div className="field"><label htmlFor="dn">Name</label><input id="dn" value={doc.title} onChange={(e) => setDoc({ ...doc, title: e.target.value })} /></div>
              </div>
              <div className="row">
                <div className="field"><label htmlFor="di">Issued on</label><input id="di" type="date" value={doc.issued_on} onChange={(e) => setDoc({ ...doc, issued_on: e.target.value })} /></div>
                <div className="field"><label htmlFor="de">Expires on (leave empty if it does not expire)</label><input id="de" type="date" value={doc.expires_on} onChange={(e) => setDoc({ ...doc, expires_on: e.target.value })} /></div>
              </div>
              <div className="field"><label htmlFor="df">File</label><input id="df" type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
              <button className="primary" disabled={a.busy}>Add document</button>
            </form>
          </details>
        )}
        <p className="err" role="alert">{a.error}</p>
      </div>
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <div className="card">
          <h2>Turnover</h2>
          <table className="tbl"><tbody>{c.turnover?.map((x) => <tr key={x.fy}><td>{x.fy}</td><td className="num">{inr(x.amount)}</td><td className="small muted">{x.document_id ? "CA certificate linked" : "no proof linked"}</td></tr>)}</tbody></table>
          {edit && (
            <form className="row" style={{ marginTop: ".5rem" }} onSubmit={(e) => { e.preventDefault(); a.run(async () => { setC(await api.post<Company>("/company/turnover", { ...tv, document_id: vault?.documents.find((d) => d.type === "turnover_cert")?.id ?? null })); setTv({ fy: "", amount: "" }); }); }}>
              <input aria-label="Financial year" placeholder="2025-26" required style={{ width: 100 }} value={tv.fy} onChange={(e) => setTv({ ...tv, fy: e.target.value })} />
              <input aria-label="Amount" placeholder="Turnover in ₹" required inputMode="decimal" className="grow" value={tv.amount} onChange={(e) => setTv({ ...tv, amount: e.target.value })} />
              <button disabled={a.busy}>Save year</button>
            </form>
          )}
        </div>
        <div className="card">
          <h2>Past orders (experience)</h2>
          <ul className="timeline">{c.experience?.map((x) => <li key={x.id}><b>{x.title}</b> · {inr(x.value)} · {x.buyer}{!x.document_id && <span className="warn small"> · no work order linked</span>}</li>)}</ul>
          {edit && (
            <details className="more">
              <summary>Add a past order</summary>
              <form onSubmit={(e) => { e.preventDefault(); a.run(async () => { setC(await api.post<Company>("/company/experience", { ...ex, completed_on: ex.completed_on || null })); setEx({ title: "", buyer: "", value: "", completed_on: "" }); }); }}>
                <div className="field"><label htmlFor="xt">What was supplied</label><input id="xt" required value={ex.title} onChange={(e) => setEx({ ...ex, title: e.target.value })} /></div>
                <div className="row">
                  <div className="field"><label htmlFor="xb">Buyer</label><input id="xb" value={ex.buyer} onChange={(e) => setEx({ ...ex, buyer: e.target.value })} /></div>
                  <div className="field"><label htmlFor="xv">Order value (₹)</label><input id="xv" required inputMode="decimal" value={ex.value} onChange={(e) => setEx({ ...ex, value: e.target.value })} /></div>
                  <div className="field"><label htmlFor="xc">Completed on</label><input id="xc" type="date" value={ex.completed_on} onChange={(e) => setEx({ ...ex, completed_on: e.target.value })} /></div>
                </div>
                <button disabled={a.busy}>Add</button>
              </form>
            </details>
          )}
        </div>
      </div>
      <div className="card" style={{ marginTop: "1rem" }}>
        <h2>Profile</h2>
        <p><b>{c.name}</b>, {c.city} · GSTIN {c.gstin || "not set"} · {c.udyam || "Udyam not set"}</p>
        <p className="small">Products: {c.products.join(", ") || "not set"} · Sectors: {c.sectors.join(", ") || "not set"} · States: {c.states.join(", ") || "not set"}</p>
        <p className="small muted">Owner approves quotes above {inr(c.owner_approval_above)} · readings below {Math.round(c.review_confidence * 100)}% need a person · document expiry warning {c.expiring_days} days ahead</p>
      </div>
    </>
  );
}
