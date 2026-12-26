"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { Aging, AgingStrip, api, Blocker, dayText, Deposit, Deposits, inr, Invoice, Msme } from "@/lib/api";
import { InvoiceTable } from "@/lib/invoices";
import { Empty, Help, LoadState, useAction, useMe } from "@/lib/shell";

type MoneyData = { aging: Aging; strip?: AgingStrip; blocker?: Blocker | null; msme?: Msme; deposits?: Deposits; invoices: Invoice[] };
const SEG: Record<string, string> = { "Not yet due": "a0", "1-30 days": "a1", "31-60 days": "a2", "61-90 days": "a3", "Over 90 days": "a4" };

function Owed({ s }: { s: AgingStrip }) {
  return (
    <div className="card">
      <div className="row spread">
        <h2>Who owes you</h2>
        <span className="small muted">{s.count} open invoice{s.count === 1 ? "" : "s"}</span>
      </div>
      <p className="owed"><b>{inr(s.total)}</b> outstanding{s.overdue ? <> · <span className="late">{inr(s.overdue)} past the due date</span></> : null}</p>
      {s.segs.length ? (
        <>
          <div className="aging" role="img" aria-label={s.segs.map((g) => `${g.label}: ${inr(g.amount)}`).join(", ")}>
            {s.segs.map((g) => <span key={g.label} className={"aging-seg " + (SEG[g.label] || "a0")} style={{ flexGrow: Math.max(g.pct, 4) }} title={`${g.label}: ${inr(g.amount)}`} />)}
          </div>
          <ul className="aging-legend">
            {s.segs.map((g) => (
              <li key={g.label}><i className={SEG[g.label] || "a0"} />{g.label === "Not yet due" ? "Not yet due" : `${g.label} late`}: <b>{inr(g.amount)}</b> <span className="muted">({g.pct}%, {g.count} invoice{g.count === 1 ? "" : "s"})</span></li>
            ))}
          </ul>
        </>
      ) : <p className="muted small">Nothing outstanding.</p>}
    </div>
  );
}

function DepositsCard({ dp, canEdit, onDone }: { dp: Deposits; canEdit: boolean; onDone: (d: Deposits) => void }) {
  const a = useAction();
  const back = (r: Deposit) => {
    const ref = prompt(`When and how was it returned? Enter the bank reference or letter number for ${r.label}.`, "");
    if (ref === null) return;
    a.run(async () => onDone(await api.post<Deposits>("/deposits/return", { kind: r.kind, ref: r.ref, returned_on: new Date().toISOString().slice(0, 10), note: ref })));
  };
  return (
    <div className="card">
      <div className="row spread">
        <h2>Deposits with buyers</h2>
        <span className="small muted">{inr(dp.locked)} locked{dp.refund_due ? <> · <span className="late">{inr(dp.refund_due)} refund due</span></> : null}</span>
      </div>
      <p className="small muted">
        EMD from each bid you submitted and the performance guarantee on each contract. Ask for EMD back once a bid is lost or cancelled, and for the
        guarantee once the warranty ends. A bank guarantee keeps costing commission and blocks your limit until it comes back.
      </p>
      <div className="table-wrap">
        <table className="tbl stack">
          <thead><tr><th>What</th><th>Bid or contract</th><th className="num">Amount</th><th>Where it stands</th><th></th></tr></thead>
          <tbody>
            {dp.rows.map((r) => (
              <tr key={`${r.kind}-${r.ref}`}>
                <td data-l="What">{r.label}</td>
                <td data-l="Bid or contract">{r.kind === "emd" ? <Link href={`/tenders/${r.ref}`}>{r.title}</Link> : <Link href={`/contracts/${r.ref}`}>{r.title}</Link>}<div className="small muted">{r.buyer}</div></td>
                <td data-l="Amount" className="num">{inr(r.amount)}</td>
                <td data-l="Where it stands"><span className={r.returned ? "" : r.overdue ? "late" : ""}>{r.state}</span>{r.action ? <div className="small muted">{r.action}</div> : null}</td>
                <td>{canEdit && !r.returned && (r.overdue || r.action) ? <button className="small" disabled={a.busy} onClick={() => back(r)}>Mark returned</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="err" role="alert">{a.error}</p>
    </div>
  );
}

function MsmeCard({ m, canSet, onRate }: { m: Msme; canSet: boolean; onRate: () => void }) {
  const a = useAction();
  const rate = m.bank_rate_pct ?? 5.5;
  const change = () => {
    const v = prompt("RBI bank rate (%) to use for the interest estimate", String(rate));
    if (v) a.run(async () => { await api.patch("/company", { bank_rate_pct: v }); onRate(); });
  };
  return (
    <div className="card">
      <h2>MSME 45-day rule</h2>
      <p className="small">
        Under the MSMED Act 2006 (sections 15 and 16), a buyer must pay a registered micro or small supplier within the agreed period, and never later
        than 45 days from the day the goods were accepted (or deemed accepted, if no written objection within 15 days of delivery). If it pays later, it
        owes compound interest with monthly rests at three times the bank rate notified by the RBI. Unpaid dues are filed on the government&apos;s MSME
        online dispute resolution (ODR) portal.
      </p>
      {m.interest ? (
        <p className="owed"><b>{inr(m.interest)}</b> interest owed to you (estimate) <span className="small muted">at 3 × {rate}% bank rate, counted from the 45-day limit
          {canSet ? <> · <button className="small" onClick={change} disabled={a.busy}>Change rate</button></> : null}</span></p>
      ) : null}
      <p className="err" role="alert">{a.error}</p>
      {m.rows.length ? (
        <div className="table-wrap">
          <table className="tbl stack">
            <thead><tr><th>Invoice</th><th>Buyer</th><th className="num">Outstanding</th><th>Clock started</th><th>45 days end</th><th>Status</th><th className="num">Interest owed (est.)</th></tr></thead>
            <tbody>
              {m.rows.map((r) => (
                <tr key={r.invoice_id}>
                  <td data-l="Invoice"><Link href={`/contracts/${r.contract_id}`}>{r.invoice}</Link></td>
                  <td data-l="Buyer">{r.buyer}</td>
                  <td data-l="Outstanding" className="num">{inr(r.balance)}</td>
                  <td data-l="Clock started">{dayText(r.start)}<br /><small className="muted">{r.basis}</small></td>
                  <td data-l="45 days end">{dayText(r.limit)}</td>
                  <td data-l="Status">{r.past ? <span className="pill bad">{r.days_past} days past</span> : <span className="pill warn">{r.days_to} days left</span>}</td>
                  <td data-l="Interest owed (est.)" className="num">{r.interest ? inr(r.interest) : "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="muted small">No open invoice has a started 45-day clock.</p>}
      <p className="small muted">This is general information, not legal advice. Check the dates against your documents before you write to a buyer.</p>
    </div>
  );
}

export default function Money() {
  const { can } = useMe();
  const [d, setD] = useState<MoneyData | null>(null);
  const [all, setAll] = useState(false);
  const [err, setErr] = useState("");
  const load = useCallback(() => api.get<MoneyData>("/money").then(setD).catch((e) => setErr(e.message)), []);
  useEffect(() => { load(); }, [load]);
  if (!d) return <LoadState err={err} />;
  const open = d.invoices.filter((i) => i.balance > 0 && !i.closed_reason);
  return (
    <>
      <h1>Money to collect</h1>
      <Help id="money" title="How payments are matched">
        Record each payment against its invoice with the UTR or cheque number from the bank statement. Part payments, UPI and TDS are fine; a payment
        larger than the balance is refused so it is not booked to the wrong invoice. A short payment you will not chase can be closed with a reason.
      </Help>
      {d.strip ? <Owed s={d.strip} /> : (
        <div className="grid kpis">
          {Object.entries(d.aging.buckets).map(([k, v]) => <div key={k} className="card kpi"><b>{inr(v)}</b><small>{k}</small></div>)}
        </div>
      )}
      {d.blocker ? (
        <div className="card insight">
          <h2>Biggest blocker</h2>
          <p><b>{d.blocker.title}.</b></p>
          <p className="small">{d.blocker.action} <Link href={`/contracts/${d.blocker.contract_id}`}>Open the contract</Link></p>
        </div>
      ) : null}
      {d.deposits?.rows.length ? <DepositsCard dp={d.deposits} canEdit={can("money.edit")} onDone={(dp) => setD({ ...d, deposits: dp })} /> : null}
      {d.msme?.applies ? <MsmeCard m={d.msme} canSet={can("settings")} onRate={load} /> : null}
      <div className="card">
        <div className="row spread">
          <h2>{all ? "All invoices" : `Open invoices (${open.length})`}</h2>
          <button className="small" onClick={() => setAll(!all)}>{all ? "Show open only" : "Show all"}</button>
        </div>
        {(all ? d.invoices : open).length ? <InvoiceTable rows={all ? d.invoices : open} onDone={load} /> : <Empty>Nothing to collect.</Empty>}
      </div>
    </>
  );
}
