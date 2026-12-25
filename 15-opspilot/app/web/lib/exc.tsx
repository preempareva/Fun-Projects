"use client";
import Link from "next/link";
import { useState } from "react";
import { api, Exc, qty, when } from "./api";
import { useAction, useMe } from "./shell";

// must match BLOCKS_CONFIRM in api/opspilot/modules/exceptions.py
const BLOCKING = new Set(["DUPLICATE_PO", "INJECTION_SUSPECT", "UNKNOWN_SKU", "PRICE_MISMATCH"]);

/** What to do, in plain words, and a ready-made note for the usual outcome. */
const HELP: Record<string, { todo: string; note?: string }> = {
  DUPLICATE_PO: { todo: "Compare the two orders. If the customer sent the same PO twice, cancel this one; if it is really a second order, say so.", note: "Checked with the customer: a separate order" },
  STOCK_SHORT: { todo: "Receive the goods (Stock), then try reserving again. The buy list says how much to order.", note: "Customer agreed to wait for stock" },
  INJECTION_SUSPECT: { todo: "The document asked OpsPilot to do something. Nothing was done. Call the customer to confirm the order is real before you clear this.", note: "Called the customer; the order is genuine, the line was ignored" },
  DISPATCH_LATE: { todo: "Dispatch it, or call the customer with a new date and note what you agreed.", note: "Called the customer with a new date" },
  APPROVAL_NEEDED: { todo: "The order is above the approval limit. A manager or the owner approves it, or cancels it." },
  PRICE_MISMATCH: { todo: "Check the rate with the customer. Fix the line if it was a typo, or accept the agreed price.", note: "Price agreed with the customer" },
  UNKNOWN_SKU: { todo: "Open the order, choose the matching product for each unmatched line (or add the product in Stock first)." },
  IMPORT_CONFLICT: { todo: "The counted sheet and the ledger disagree. Recount if unsure, then keep one figure. The ledger changes only if you choose the count." },
  LOW_STOCK: { todo: "Order more from the supplier. The buy list suggests a quantity.", note: "Purchase order placed with the supplier" },
  LOW_CONFIDENCE: { todo: "Open the document and check every field with a low score before creating the order.", note: "Checked every field against the document" },
  EXTRACTION_FAILED: { todo: "Open the document and try again, or enter the order by hand.", note: "Entered the order by hand" },
};

/** How long a problem has been waiting: "open 3 days" says more than a timestamp. */
function openFor(iso: string) {
  const h = (Date.now() - new Date(iso).getTime()) / 3.6e6;
  return h < 1 ? "just now" : h < 24 ? `open ${Math.floor(h)} h` : `open ${Math.floor(h / 24)} day${h < 48 ? "" : "s"}`;
}

function refLink(e: Exc, here?: string) {
  if (!e.ref_id || e.ref_type === here) return null;
  if (e.ref_type === "order") return <Link href={`/orders/${e.ref_id}`}>Open order</Link>;
  if (e.ref_type === "document") return <Link href={`/inbox/${e.ref_id}`}>Open document</Link>;
  if (e.ref_type === "product") return <Link href={`/stock?p=${e.ref_id}`}>Open product</Link>;
  return null;
}

/** One exception with what to do about it and the actions that make sense for its code.
 * `here` is the kind of page it is shown on ("order" or "document"), so it does not link to itself. */
export function ExcCard({ e, onDone, here }: { e: Exc; onDone: () => void; here?: string }) {
  const { can, refresh } = useMe();
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState("");
  const a = useAction();
  const done = () => { onDone(); refresh(); };
  const resolve = (body: { note: string; accept?: boolean }) => a.run(async () => { await api.post(`/exceptions/${e.id}/resolve`, body); done(); });
  const reserve = () => a.run(async () => {
    const r = await api.post<{ result: string; short?: { code: string; need: string; available: string }[] }>(`/orders/${e.ref_id}/move`, { to: "Allocated" });
    if (r.result === "allocated") done();
    else setMsg("Still short: " + (r.short ?? []).map((s) => `${s.code} need ${s.need}, available ${s.available}`).join("; "));
  });
  const approve = () => a.run(async () => { await api.post(`/orders/${e.ref_id}/approve`); done(); });
  const open = e.status === "open";
  const help = HELP[e.code];
  const other = e.code === "DUPLICATE_PO" && e.data && typeof e.data.other_id === "number" ? e.data : null;
  const canResolve = can("exception.resolve") && !(BLOCKING.has(e.code) && !can("exception.override"));
  return (
    <div className={`exc sev-${e.severity}`}>
      <div className="row spread">
        <div className="row"><span className="sev">{e.severity}</span><b>{e.title}</b></div>
        <span className="small muted" title={when(e.created_at)}>{open ? openFor(e.created_at) : when(e.created_at)}</span>
      </div>
      <p>{e.detail}</p>
      {open && help && <p className="small todo"><b>What to do:</b> {help.todo}</p>}
      {!open && <p className="small muted">Resolved by {e.resolved_by}: {e.resolution_note}</p>}
      {open && (
        <div className="row">
          {refLink(e, here)}
          {other && <Link href={`/orders/${other.other_id}`}>Open {String(other.other)}</Link>}
          {e.code === "STOCK_SHORT" && e.ref_type === "order" && can("order.move") && (
            <><button className="primary" disabled={a.busy} onClick={reserve}>Try reserving again</button><Link href="/stock?buy=1">Buy list</Link></>
          )}
          {(e.code === "LOW_STOCK") && <Link href="/stock?buy=1">Buy list</Link>}
          {e.code === "IMPORT_CONFLICT" && can("stock.adjust") ? (
            <>
              <button disabled={a.busy} onClick={() => resolve({ note: "", accept: true })}>Use the counted {e.data?.sheet != null ? qty(String(e.data.sheet)) : "figure"}</button>
              <button disabled={a.busy} onClick={() => resolve({ note: "", accept: false })}>Keep the ledger {e.data?.ledger != null ? qty(String(e.data.ledger)) : ""}</button>
            </>
          ) : e.code === "IMPORT_CONFLICT" ? (
            <span className="small muted">A manager or the owner decides which figure to keep.</span>
          ) : e.code === "APPROVAL_NEEDED" ? (
            can("order.approve_large") ? <button className="primary" disabled={a.busy} onClick={approve}>Approve and confirm</button>
              : <span className="small muted">Waiting for a manager or the owner.</span>
          ) : BLOCKING.has(e.code) && !can("exception.override") ? (
            <span className="small muted">This stops the order being confirmed. A manager or the owner must clear it.</span>
          ) : null}
        </div>
      )}
      {open && canResolve && !["IMPORT_CONFLICT", "APPROVAL_NEEDED"].includes(e.code) && (
        <div className="row" style={{ marginTop: ".4rem" }}>
          <input className="grow" style={{ maxWidth: 360 }} placeholder="What did you do?" value={note} onChange={(x) => setNote(x.target.value)}
            aria-label={`What was done about: ${e.title}`} onKeyDown={(x) => { if (x.key === "Enter" && note.trim()) resolve({ note }); }} />
          <button disabled={a.busy || !note.trim()} onClick={() => resolve({ note })}>Resolve</button>
          {help?.note && !note && <button className="link small" onClick={() => setNote(help.note!)} title="Fill in the usual note">Use: “{help.note}”</button>}
        </div>
      )}
      {msg && <p className="small warn" role="status">{msg}</p>}
      {a.error && <p className="err" role="alert">{a.error}</p>}
    </div>
  );
}
