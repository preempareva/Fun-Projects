"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { api, ContractDetail, ContractSummary, dayText, inr } from "@/lib/api";
import { Empty, Help, useAction, useMe } from "@/lib/shell";

export default function Contracts() {
  const { can } = useMe();
  const router = useRouter();
  const [rows, setRows] = useState<ContractSummary[] | null>(null);
  const [f, setF] = useState({ number: "", value: "", tender_id: "", title: "", buyer: "", starts_on: "", ends_on: "", po_qty: "" });
  const [open, setOpen] = useState(false);
  const a = useAction();
  useEffect(() => {
    api.get<ContractSummary[]>("/contracts").then(setRows).catch(() => setRows([]));
    const t = new URLSearchParams(location.search).get("tender");
    if (t) { setF((x) => ({ ...x, tender_id: t })); setOpen(true); }
  }, []);
  const create = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      const c = await api.post<ContractDetail>("/contracts", { ...f, tender_id: f.tender_id ? Number(f.tender_id) : null, starts_on: f.starts_on || null, ends_on: f.ends_on || null, po_qty: f.po_qty || null });
      router.push(`/contracts/${c.id}`);
    });
  };
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <>
      <div className="row spread">
        <h1>Contracts</h1>
        {can("contract.edit") && <button className="primary" onClick={() => setOpen(!open)}>New contract</button>}
      </div>
      <Help id="contracts" title="After you win">
        Enter the purchase order. If its value or quantity differs from what you quoted, it is flagged for review. Track milestones, each shipment with its
        transport document, and acceptance. Verbal acceptance is logged as unverified until the certificate arrives; changes need the owner&apos;s approval.
      </Help>
      {open && (
        <form className="card" onSubmit={create}>
          <h2>New contract{f.tender_id ? " from the won tender" : ""}</h2>
          <div className="row">
            <div className="field"><label htmlFor="n">PO / contract number</label><input id="n" required value={f.number} onChange={set("number")} /></div>
            <div className="field"><label htmlFor="v">Order value incl. GST (₹)</label><input id="v" required inputMode="decimal" value={f.value} onChange={set("value")} /></div>
            <div className="field"><label htmlFor="q">Order quantity (optional)</label><input id="q" inputMode="decimal" value={f.po_qty} onChange={set("po_qty")} /></div>
          </div>
          {!f.tender_id && <div className="row">
            <div className="field"><label htmlFor="t">Title</label><input id="t" required value={f.title} onChange={set("title")} /></div>
            <div className="field"><label htmlFor="b">Buyer</label><input id="b" value={f.buyer} onChange={set("buyer")} /></div>
          </div>}
          <div className="row">
            <div className="field"><label htmlFor="s">Starts</label><input id="s" type="date" value={f.starts_on} onChange={set("starts_on")} /></div>
            <div className="field"><label htmlFor="e">Ends</label><input id="e" type="date" value={f.ends_on} onChange={set("ends_on")} /></div>
          </div>
          <button className="primary" disabled={a.busy}>Create</button>
          <p className="err" role="alert">{a.error}</p>
        </form>
      )}
      {!rows ? <p className="muted">Loading…</p> : rows.length ? (
        <div className="card table-wrap">
          <table className="tbl stack">
            <thead><tr><th>Contract</th><th>Buyer</th><th className="num">Value</th><th>Ends</th><th></th></tr></thead>
            <tbody>{rows.map((c) => (
              <tr key={c.id}>
                <td data-l="Contract"><Link href={`/contracts/${c.id}`}>{c.number}</Link><div className="small muted">{c.title}</div></td>
                <td data-l="Buyer">{c.buyer}</td>
                <td data-l="Value" className="num">{inr(c.value)}</td>
                <td data-l="Ends">{dayText(c.ends_on)}</td>
                <td data-l="">{c.needs_review && <span className="pill bad">Differs from the tender</span>}</td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      ) : <Empty>No contracts yet. Won tenders become contracts here.</Empty>}
    </>
  );
}
