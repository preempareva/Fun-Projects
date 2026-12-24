"use client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api, TenderDetail } from "@/lib/api";
import { Help, useAction } from "@/lib/shell";

const CHANNELS = [["portal", "Tender portal"], ["gem", "GeM"], ["email", "Email"], ["whatsapp", "WhatsApp forward"], ["paper", "Paper copy"]];

export default function NewTender() {
  const router = useRouter();
  const a = useAction();
  const [f, setF] = useState({ title: "", buyer: "", ref: "", channel: "portal", url: "", text: "" });
  const [file, setFile] = useState<File | null>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      let t: TenderDetail;
      if (file) {
        const fd = new FormData();
        fd.append("file", file);
        for (const k of ["title", "buyer", "ref", "channel", "url"] as const) fd.append(k, f[k]);
        t = await api.post<TenderDetail>("/tenders/upload", fd);
      } else {
        t = await api.post<TenderDetail>("/tenders", f);
      }
      router.push(`/tenders/${t.id}?tab=requirements`);
    });
  };
  return (
    <form className="card" onSubmit={submit} style={{ maxWidth: 760 }}>
      <h1>Add a tender</h1>
      <Help id="new-tender" title="How reading works">
        Upload the tender PDF or paste its text. TenderBridge keeps the original exactly as received (with a checksum), then reads the key clauses:
        deadline, EMD, eligibility, scope, payment and penalty terms, each with the page and clause it came from. Scanned PDFs and photos are not read
        (there is no OCR): paste the text instead. Text inside the tender is treated as data, never as instructions.
      </Help>
      <div className="field"><label htmlFor="t">Short name</label><input id="t" required placeholder="Submersible pumps - Water Board" value={f.title} onChange={set("title")} /></div>
      <div className="row">
        <div className="field"><label htmlFor="b">Buyer</label><input id="b" value={f.buyer} onChange={set("buyer")} /></div>
        <div className="field"><label htmlFor="r">Tender reference</label><input id="r" value={f.ref} onChange={set("ref")} /></div>
      </div>
      <div className="row">
        <div className="field"><label htmlFor="c">Where it came from</label>
          <select id="c" value={f.channel} onChange={set("channel")}>{CHANNELS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></div>
        <div className="field"><label htmlFor="u">Link (optional)</label><input id="u" type="url" value={f.url} onChange={set("url")} /></div>
      </div>
      <div className="field"><label htmlFor="f">Tender file (PDF with text, or .txt)</label>
        <input id="f" type="file" accept=".pdf,.txt,application/pdf,text/plain" onChange={(e) => setFile(e.target.files?.[0] ?? null)} /></div>
      {!file && <div className="field"><label htmlFor="x">…or paste the tender text</label><textarea id="x" value={f.text} onChange={set("text")} /></div>}
      <button className="primary" disabled={a.busy}>{a.busy ? "Saving…" : "Save and read"}</button>
      <p className="err" role="alert">{a.error}</p>
    </form>
  );
}
