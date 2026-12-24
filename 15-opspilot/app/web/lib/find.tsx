"use client";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { api, SearchHit } from "./api";

const KIND: Record<SearchHit["type"], string> = { order: "Order", customer: "Customer", product: "Product", document: "Document" };

/** Quick find: Ctrl+K or / anywhere opens it; N opens a new order. Enter goes to the highlighted match. */
export function QuickFind() {
  const router = useRouter();
  const dlg = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [sel, setSel] = useState(0);
  const [busy, setBusy] = useState(false);

  const open = () => {
    setQ(""); setHits([]); setSel(0);
    if (!dlg.current?.open) dlg.current?.showModal();
    setTimeout(() => input.current?.focus(), 0);
  };
  const go = (h?: SearchHit) => {
    if (!h) return;
    dlg.current?.close();
    router.push(h.href);
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = !!t && (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) || t.isContentEditable);
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); open(); return; }
      if (typing || e.ctrlKey || e.metaKey || e.altKey || document.querySelector("dialog[open]")) return;
      if (e.key === "/") { e.preventDefault(); open(); }
      else if (e.key === "n" || e.key === "N") { e.preventDefault(); router.push("/orders/new"); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [router]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!q.trim()) { setHits([]); return; }
    let live = true;
    setBusy(true);
    const t = setTimeout(() => {
      api.get<SearchHit[]>(`/search?q=${encodeURIComponent(q.trim())}`)
        .then((r) => { if (live) { setHits(r); setSel(0); } })
        .catch(() => { if (live) setHits([]); })
        .finally(() => { if (live) setBusy(false); });
    }, 150);
    return () => { live = false; clearTimeout(t); };
  }, [q]);

  const onKey = (e: React.KeyboardEvent) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      setSel((s) => Math.max(0, Math.min(hits.length - 1, s + (e.key === "ArrowDown" ? 1 : -1))));
    } else if (e.key === "Enter") { e.preventDefault(); go(hits[sel]); }
  };

  return (
    <>
      <button className="find-btn" onClick={open} title="Find an order, customer, product or document">Find… <kbd>Ctrl K</kbd></button>
      <dialog ref={dlg} className="find" aria-label="Find" onClick={(e) => { if (e.target === dlg.current) dlg.current?.close(); }}>
        <input ref={input} type="search" value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={onKey}
          placeholder="Order number, PO, customer, product code, document…" aria-label="Search" autoComplete="off" />
        <ul className="find-results" role="listbox">
          {!q.trim() && <li className="muted">Type to search. Try a customer name, &quot;SO-00&quot;, a PO number or a product code.</li>}
          {q.trim() && !busy && !hits.length && <li className="muted">Nothing matches &quot;{q}&quot;.</li>}
          {hits.map((h, i) => (
            <li key={h.type + h.id} role="option" aria-selected={i === sel} className={i === sel ? "sel" : ""} onClick={() => go(h)} onMouseEnter={() => setSel(i)}>
              <span className="tk">{KIND[h.type]}</span><span><b>{h.label}</b><br /><small className="muted">{h.sub}</small></span>
            </li>
          ))}
        </ul>
        <p className="muted small">Enter opens the highlighted match, ↑ ↓ move, Esc closes. Anywhere: <kbd>/</kbd> or <kbd>Ctrl K</kbd> find, <kbd>N</kbd> new order.</p>
      </dialog>
    </>
  );
}
