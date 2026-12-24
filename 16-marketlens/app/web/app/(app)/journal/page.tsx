"use client";
import { useState } from "react";
import { api, day } from "@/lib/api";
import { useAction, useLoad } from "@/lib/shell";
import { Empty, Help } from "@/lib/ui";

type Entry = { id: number; d: string; symbol: string; title: string; body: string; lesson: string };

export default function JournalPage() {
  const { data, load } = useLoad<Entry[]>("/journal");
  const a = useAction();
  const blank = { d: new Date().toISOString().slice(0, 10), symbol: "", title: "", body: "", lesson: "" };
  const [f, setF] = useState(blank);
  const save = () => a.run(async () => { await api.post("/journal", f); setF(blank); load(); });
  const del = (id: number) => a.run(async () => { await api.del(`/journal/${id}`); load(); });
  return (
    <>
      <h1>Journal</h1>
      <p className="lead">Write down what you did and why. Reading it back is how habits improve.</p>
      <Help id="journal" title="A good entry">What you did, why, how you felt, and one lesson. Keep it short. Mistakes are the most useful entries.</Help>
      <div className="grid two">
        <section className="card">
          <h2>New entry</h2>
          <div className="row">
            <div className="field"><label htmlFor="jd">Date</label><input id="jd" type="date" value={f.d} onChange={(e) => setF({ ...f, d: e.target.value })} /></div>
            <div className="field"><label htmlFor="js">Stock (optional)</label><input id="js" value={f.symbol} onChange={(e) => setF({ ...f, symbol: e.target.value.toUpperCase() })} placeholder="e.g. TCS" /></div>
          </div>
          <div className="field"><label htmlFor="jt">What happened (one line)</label><input id="jt" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></div>
          <div className="field"><label htmlFor="jb">Details</label><textarea id="jb" value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} /></div>
          <div className="field"><label htmlFor="jl">Lesson</label><input id="jl" value={f.lesson} onChange={(e) => setF({ ...f, lesson: e.target.value })} /></div>
          <button className="primary" disabled={!f.title || a.busy} onClick={save}>Save entry</button>
          <p className="err" role="alert">{a.error}</p>
        </section>
        <section className="card">
          <h2>Entries</h2>
          {data?.length ? data.map((j) => (
            <div key={j.id} className="note">
              <div className="row spread"><b>{j.title}</b><button className="link small" onClick={() => del(j.id)}>Delete</button></div>
              <p className="small muted">{day(j.d)}{j.symbol ? ` · ${j.symbol}` : ""}</p>
              {j.body ? <p className="small">{j.body}</p> : null}
              {j.lesson ? <p className="small"><b>Lesson:</b> {j.lesson}</p> : null}
            </div>
          )) : <Empty title="No entries yet">Start with your last trade: why you took it and how it went.</Empty>}
        </section>
      </div>
    </>
  );
}
