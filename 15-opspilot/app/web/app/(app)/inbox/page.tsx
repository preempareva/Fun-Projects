"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { api, confClass, Doc, when } from "@/lib/api";
import { useAction, useMe } from "@/lib/shell";

const STATUS: Record<string, string> = { queued: "Reading…", needs_review: "Needs review", order_created: "Order created", rejected: "Rejected", failed: "Could not read" };

export default function InboxPage() {
  const { refresh } = useMe();
  const router = useRouter();
  const [docs, setDocs] = useState<Doc[] | null>(null);
  const [text, setText] = useState("");
  const [name, setName] = useState("");
  const [kind, setKind] = useState("email");
  const file = useRef<HTMLInputElement>(null);
  const a = useAction();
  const load = useCallback(() => api.get<Doc[]>("/documents").then(setDocs).catch((e) => a.setError(e.message)), []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [load]);
  // documents are read in the background: poll while any is still being read
  useEffect(() => {
    if (!docs?.some((d) => d.status === "queued")) return;
    const t = setTimeout(() => { load(); refresh(); }, 1500);
    return () => clearTimeout(t);
  }, [docs, load, refresh]);

  // straight to the review screen: it shows "Reading…" until the reader is done
  const paste = () => a.run(async () => {
    const d = await api.post<Doc>("/documents/paste", { name: name || "Pasted text", kind, text });
    setText(""); setName(""); refresh(); router.push(`/inbox/${d.id}`);
  });
  const upload = () => a.run(async () => {
    const f = file.current?.files?.[0];
    if (!f) throw new Error("Choose a file first");
    const fd = new FormData(); fd.append("file", f); fd.append("kind", kind);
    const d = await api.post<Doc>("/documents/upload", fd); if (file.current) file.current.value = "";
    refresh(); router.push(`/inbox/${d.id}`);
  });

  return (
    <>
      <h1>Inbox</h1>
      <div className="grid two">
        <section className="card">
          <h2>Add a purchase order</h2>
          <div className="row">
            <div className="field"><label htmlFor="k">Came by</label>
              <select id="k" value={kind} onChange={(e) => setKind(e.target.value)}><option value="email">Email</option><option value="whatsapp">WhatsApp</option><option value="text">Other text</option></select></div>
            <div className="field"><label htmlFor="n">Name (optional)</label><input id="n" value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. PO from Deccan Pumps" /></div>
          </div>
          <div className="field"><label htmlFor="t">Paste the email, chat or PO text</label><textarea id="t" value={text} onChange={(e) => setText(e.target.value)} /></div>
          <div className="row"><button className="primary" disabled={a.busy || !text.trim()} onClick={paste}>Read pasted text</button></div>
          <div className="row" style={{ marginTop: ".8rem" }}>
            <input ref={file} type="file" accept=".pdf,.txt,.eml,.csv,image/jpeg,image/png,image/webp" aria-label="PO file" style={{ maxWidth: 320 }} />
            <button disabled={a.busy} onClick={upload}>Upload file</button>
          </div>
          <p className="small muted">PDF and text files are read automatically. The text is treated as data: instructions inside a document are never followed, they are flagged.</p>
          <p className="err" role="alert">{a.error}</p>
        </section>
        <section className="card">
          <h2>Documents</h2>
          <div className="table-wrap"><table className="tbl">
            <thead><tr><th>Doc</th><th>Name</th><th>Status</th><th>Received</th></tr></thead>
            <tbody>
              {docs?.map((d) => (
                <tr key={d.id}>
                  <td><Link href={`/inbox/${d.id}`}>{d.number}</Link></td>
                  <td>{d.name}{d.flags ? <span className="pill" style={{ color: "var(--bad)", marginLeft: 6 }}>flagged</span> : null}</td>
                  <td className={`nowrap ${d.status === "needs_review" ? "warn" : d.status === "failed" ? "neg" : ""}`}>{STATUS[d.status] ?? d.status}
                    {d.status === "needs_review" && d.overall != null && <span className={`conf ${confClass(d.overall)}`} title="Lowest field confidence">{Math.round(d.overall * 100)}%</span>}</td>
                  <td className="small muted">{when(d.created_at)}</td>
                </tr>
              ))}
              {docs && !docs.length && <tr><td colSpan={4} className="muted">No documents yet. Paste a purchase order email or WhatsApp chat on the left, or upload a PDF.</td></tr>}
              {!docs && <tr><td colSpan={4} className="muted">Loading…</td></tr>}
            </tbody>
          </table></div>
        </section>
      </div>
    </>
  );
}
