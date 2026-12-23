"use client";
import Link from "next/link";
import { useState } from "react";
import { api, Exc, when } from "./api";
import { useAction, useMe } from "./shell";

// must match BLOCKS_CONFIRM in api/opspilot/modules/exceptions.py
const BLOCKING = new Set(["DUPLICATE_PO", "INJECTION_SUSPECT", "UNKNOWN_SKU", "PRICE_MISMATCH"]);

function refLink(e: Exc) {
  if (!e.ref_id) return null;
  if (e.ref_type === "order") return <Link href={`/orders/${e.ref_id}`}>Open order</Link>;
  if (e.ref_type === "document") return <Link href={`/inbox/${e.ref_id}`}>Open document</Link>;
  if (e.ref_type === "product") return <Link href={`/stock?p=${e.ref_id}`}>Open product</Link>;
  return null;
}

/** One exception with the actions that make sense for its code. */
export function ExcCard({ e, onDone }: { e: Exc; onDone: () => void }) {
  const { can, refresh } = useMe();
  const [note, setNote] = useState("");
  const a = useAction();
  const done = () => { onDone(); refresh(); };
  const resolve = (body: { note: string; accept?: boolean }) => a.run(async () => { await api.post(`/exceptions/${e.id}/resolve`, body); done(); });
  const open = e.status === "open";
  return (
    <div className={`exc sev-${e.severity}`}>
      <div className="row spread">
        <div className="row"><span className="sev">{e.severity}</span><b>{e.title}</b></div>
        <span className="small muted">{when(e.created_at)}</span>
      </div>
      <p>{e.detail}</p>
      {!open && <p className="small muted">Resolved by {e.resolved_by}: {e.resolution_note}</p>}
      {open && (
        <div className="row">
          {refLink(e)}
          {e.code === "IMPORT_CONFLICT" && can("stock.adjust") ? (
            <>
              <button disabled={a.busy} onClick={() => resolve({ note: "", accept: true })}>Use the counted figure</button>
              <button disabled={a.busy} onClick={() => resolve({ note: "", accept: false })}>Keep the ledger</button>
            </>
          ) : e.code === "APPROVAL_NEEDED" ? (
            <span className="small muted">Approve or cancel it on the order.</span>
          ) : BLOCKING.has(e.code) && !can("exception.override") ? (
            <span className="small muted">This stops the order being confirmed. A manager or the owner must clear it.</span>
          ) : can("exception.resolve") ? (
            <>
              <input className="grow" style={{ maxWidth: 360 }} placeholder="What did you do?" value={note} onChange={(x) => setNote(x.target.value)} aria-label="Resolution note" />
              <button disabled={a.busy || !note.trim()} onClick={() => resolve({ note })}>Resolve</button>
            </>
          ) : null}
        </div>
      )}
      {a.error && <p className="err">{a.error}</p>}
    </div>
  );
}
