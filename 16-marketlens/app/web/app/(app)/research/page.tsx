"use client";
import Link from "next/link";
import { useState } from "react";
import { inr, num, Quote } from "@/lib/api";
import { useLoad } from "@/lib/shell";
import { Change, commonSource, DataTag, Empty, ErrorBox, Insight, RowTag, Spark, Term, TrendTag } from "@/lib/ui";

type Row = Quote & { kind: "stock" | "index"; watching: boolean };
type Overview = { rows: Row[]; summary: string; note: string };
const SORTS: [string, string][] = [["sector", "Sector"], ["day", "Biggest move on the last close"], ["month", "Last month, best first"], ["az", "A to Z"]];

export default function ResearchIndex() {
  const { data, error, load } = useLoad<Overview>("/research");
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("sector");
  if (error && !data) return <><h1>Research</h1><ErrorBox error={error} retry={load} /></>;
  const all = data?.rows ?? [];
  const index = all.find((r) => r.kind === "index");
  const needle = q.trim().toLowerCase();
  const stocks = all.filter((i) => i.kind === "stock" && (i.symbol + " " + i.name + " " + i.sector).toLowerCase().includes(needle));
  const by: Record<string, (a: Row, b: Row) => number> = {
    sector: (a, b) => a.sector.localeCompare(b.sector) || a.symbol.localeCompare(b.symbol),
    day: (a, b) => Math.abs(b.change_pct ?? 0) - Math.abs(a.change_pct ?? 0),
    month: (a, b) => (b.chg1m ?? -9) - (a.chg1m ?? -9),
    az: (a, b) => a.symbol.localeCompare(b.symbol),
  };
  const rows = [...stocks].sort(by[sort]);
  const src = commonSource(all.map((r) => r.data));
  const row = (i: Row) => (
    <tr key={i.symbol}>
      <td className="sym"><Link href={`/research/${i.symbol}`}><b>{i.symbol}</b></Link> <RowTag data={i.data} common={src} />{i.watching ? <span className="pill" style={{ marginLeft: ".3rem" }}>watching</span> : null}<div className="small muted">{i.name}{sort !== "sector" ? ` · ${i.sector}` : ""}</div></td>
      <td className="num" data-label="Last close">{inr(i.close)}</td>
      <td className="num" data-label="1 day"><Change v={i.change_pct} /></td>
      <td className="nowrap" data-label="Last month"><span className="hide-m"><Spark values={i.spark} label={i.symbol} /> </span><Change v={i.chg1m} dp={1} /></td>
      <td data-label="Trend"><TrendTag t={i.trend} /></td>
      <td className="num hide-m"><Change v={i.above_sma200} dp={1} /></td>
    </tr>
  );
  let lastSector = "";
  return (
    <>
      <h1>Research</h1>
      <p className="lead">Pick a company to see its chart, how bumpy it has been, key numbers, peers and your thesis.</p>
      {index ? (
        <section className="card row spread" aria-label="Nifty 50">
          <div><Link href={`/research/${index.symbol}`}><b>Nifty 50</b></Link> <DataTag data={index.data} /><div className="small muted">The yardstick every stock page compares against (points, not ₹)</div></div>
          <div className="row"><b className="nowrap">{num(index.close, 2)}</b><Change v={index.change_pct} /><Spark values={index.spark} label="Nifty 50" /><span className="small muted nowrap">1 month <Change v={index.chg1m} dp={1} /></span></div>
        </section>
      ) : null}
      <section className="card">
        <div className="row spread" style={{ marginBottom: ".6rem" }}>
          <input type="search" aria-label="Search companies" placeholder="Search by name, symbol or sector" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 320 }} />
          <label className="row small" style={{ margin: 0 }}>Sort by
            <select value={sort} onChange={(e) => setSort(e.target.value)} style={{ width: "auto" }}>{SORTS.map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
          </label>
        </div>
        {!data ? <p className="muted" role="status">Loading prices…</p> : (
          <>
            {data.summary && !needle ? <Insight>{data.summary}</Insight> : null}
            {rows.length ? (
              <div className="table-wrap"><table className="tbl stack">
                <thead><tr><th>Company</th><th className="num">Last close</th><th className="num">1 day</th><th>Last month</th>
                  <th><Term tip="Uptrend: the close is above both its 50-day and 200-day averages. Downtrend: below both. Sideways: between them. It describes the past only.">Trend</Term></th>
                  <th className="num hide-m">vs 200-day avg</th></tr></thead>
                <tbody>{rows.flatMap((i) => {
                  const head = sort === "sector" && i.sector !== lastSector ? [<tr key={"h" + i.sector} className="sectorhead hide-m"><td colSpan={6}>{i.sector}</td></tr>] : [];
                  lastSector = i.sector;
                  return [...head, row(i)];
                })}</tbody>
              </table></div>
            ) : <Empty title={`No company matches "${q}"`}><button className="link small" onClick={() => setQ("")}>Clear the search</button></Empty>}
            <p className="dataline"><DataTag data={src} /> {data.note}</p>
          </>
        )}
      </section>
    </>
  );
}
