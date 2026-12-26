"use client";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAction, useMe } from "@/lib/shell";
import { Help } from "@/lib/ui";

type Answer = { q: string; answer: string; source: string; note?: string };
const EXAMPLES = ["How is my portfolio doing?", "Am I too concentrated in one sector?", "Which signals fired?", "Why did TCS move?", "What is drawdown?", "How are my theses?"];

export default function AskPage() {
  const { me } = useMe();
  const [q, setQ] = useState("");
  const [log, setLog] = useState<Answer[]>([]);
  const a = useAction();
  const send = (text: string) => a.run(async () => {
    const r = await api.post<Omit<Answer, "q">>("/ask", { question: text });
    setLog([{ q: text, ...r }, ...log]);
    setQ("");
  });
  return (
    <>
      <h1>Ask</h1>
      <p className="lead">Questions answered only from your own data in MarketLens. It never tells you to buy or sell.</p>
      <Help id="ask" title="What Ask can do">
        Built-in answers cover your portfolio, sectors, signals, theses, why a stock moved (price facts only: for news, announcements and results open the stock's page) and terms like RSI or CAGR.
        {me.ai ? " Other questions go to the optional AI analyst, which sees only a summary of your data." : " The optional AI analyst is switched off on this server, so free-form questions get a short note instead."}
      </Help>
      <section className="card">
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (q.trim()) send(q.trim()); }}>
          <input aria-label="Your question" className="grow" placeholder="Ask about your portfolio, a stock or a term" value={q} onChange={(e) => setQ(e.target.value)} maxLength={500} style={{ flex: 1, minWidth: 200 }} />
          <button className="primary" disabled={!q.trim() || a.busy}>Ask</button>
        </form>
        <div className="row" style={{ marginTop: ".6rem" }}>{EXAMPLES.map((x) => <button key={x} className="small" onClick={() => send(x)} disabled={a.busy}>{x}</button>)}</div>
        <p className="err" role="alert">{a.error}</p>
      </section>
      {log.map((x, i) => (
        <section key={i} className="card">
          <p className="small muted">You asked: {x.q}</p>
          <p className="answer">{x.answer}</p>
          <p className="dataline">{x.source === "rules" ? "Built-in answer from your data" : `AI analyst (${x.source})`}{x.note ? ` · ${x.note}` : ""}</p>
        </section>
      ))}
    </>
  );
}
