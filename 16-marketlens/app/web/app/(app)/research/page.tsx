"use client";
import Link from "next/link";
import { useState } from "react";
import { Instrument } from "@/lib/api";
import { useLoad } from "@/lib/shell";

export default function ResearchIndex() {
  const { data } = useLoad<Instrument[]>("/instruments");
  const [q, setQ] = useState("");
  const rows = (data ?? []).filter((i) => (i.symbol + " " + i.name + " " + i.sector).toLowerCase().includes(q.toLowerCase()));
  return (
    <>
      <h1>Research</h1>
      <p className="lead">Pick a company to see its chart, key numbers, signals and your thesis.</p>
      <div className="card">
        <input aria-label="Search companies" placeholder="Search by name, symbol or sector" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360, marginBottom: ".6rem" }} />
        <table className="tbl"><tbody>{rows.map((i) => (
          <tr key={i.symbol}><td><Link href={`/research/${i.symbol}`}>{i.symbol}</Link></td><td>{i.name}</td><td className="muted small">{i.sector}</td></tr>
        ))}</tbody></table>
        <p className="dataline">15 large NSE companies and the Nifty 50 index. Company names are real; results figures are SAMPLE.</p>
      </div>
    </>
  );
}
