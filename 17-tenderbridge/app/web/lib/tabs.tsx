"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api, confClass, dayText, inr, Me, pct, Prebid, PrebidQuery, PricingRisks, ReadyCheck, Requirement, Task, TenderDetail, User, VaultDoc, when } from "./api";
import { ScoreCard } from "./opp";
import { Empty, Help, useAction } from "./shell";

type P = { t: TenderDetail; set: (t: TenderDetail) => void; reload: () => void; can: (a: string) => boolean; me: Me; go: (tab: string) => void };

const RESULT: Record<string, [string, string]> = {
  meets: ["Meets", "good"], fails: ["Does not meet", "bad"], expired: ["Evidence expired", "bad"], missing: ["Evidence missing", "warn"],
  review: ["Needs human review", "warn"], info: ["For information", ""],
};
const CAT: Record<string, string> = {
  deadline: "Dates", eligibility: "Who can bid", emd: "EMD and guarantees", scope: "What to supply", payment: "Payment",
  penalty: "Penalties", form: "Forms to sign", submission: "Submission rules",
};

function Cite({ r }: { r: { page: number | null; section: string } }) {
  return <span className="cite">{r.page ? `Page ${r.page}` : "Page not marked"}{r.section ? ` · section ${r.section}` : ""}</span>;
}

/* ---------- overview ---------- */

export function Overview({ t, set, can, go }: P) {
  const a = useAction();
  const [d, setD] = useState({ choice: "bid", rationale: "", effort_hours: "", override: "" });
  const [o, setO] = useState({ result: "won", reason: "", our_rank: "", l1_price: "" });
  const el = t.eligibility;
  const decide = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => set(await api.post<TenderDetail>(`/tenders/${t.id}/decide`, { ...d, effort_hours: Number(d.effort_hours || 0) })));
  };
  const outcome = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => set(await api.post<TenderDetail>(`/tenders/${t.id}/outcome`, { ...o, l1_price: o.l1_price || null })));
  };
  const toCheck = t.requirements.filter((r) => r.status === "extracted" && r.mandatory).length;
  const ld = t.pricing?.risks.ld;
  return (
    <>
    {t.ready_check ? <ReadyCard r={t.ready_check} go={go} /> : null}
    <div className="grid two">
      <div className="card">
        {t.stage === "Reviewing" && can("decision.make") ? (
          <form onSubmit={decide}>
            <h2>Bid or no bid?</h2>
            {toCheck > 0 && <p className="flag-warn">{toCheck} requirement(s) not checked yet. <button type="button" className="small" onClick={() => go("requirements")}>Check them</button></p>}
            {el && <p>Eligibility: <b>{el.verdict}</b> <button type="button" className="small" onClick={() => go("eligibility")}>See why</button></p>}
            {t.bid_score ? <ScoreCard s={t.bid_score} /> : null}
            <div className="row">
              <label className="row"><input type="radio" name="c" style={{ width: "auto" }} checked={d.choice === "bid"} onChange={() => setD({ ...d, choice: "bid" })} /> Bid</label>
              <label className="row"><input type="radio" name="c" style={{ width: "auto" }} checked={d.choice === "no_bid"} onChange={() => setD({ ...d, choice: "no_bid" })} /> No bid</label>
            </div>
            <div className="field"><label htmlFor="why">Why, in a line</label><input id="why" required value={d.rationale} onChange={(e) => setD({ ...d, rationale: e.target.value })} /></div>
            <div className="field"><label htmlFor="eh">Effort estimate (hours, optional)</label><input id="eh" type="number" min="0" value={d.effort_hours} onChange={(e) => setD({ ...d, effort_hours: e.target.value })} /></div>
            {el && el.hard > 0 && d.choice === "bid" && (
              <div className="field"><label htmlFor="ov">A hard rule is not met. Owner only: why bid anyway?</label><input id="ov" value={d.override} onChange={(e) => setD({ ...d, override: e.target.value })} /></div>
            )}
            <button className="primary" disabled={a.busy}>Record decision</button>
            <p className="err" role="alert">{a.error}</p>
          </form>
        ) : t.decision ? (
          <>
            <h2>Decision</h2>
            <p><b>{t.decision.choice === "bid" ? "Bid" : "No bid"}</b>: {t.decision.rationale}</p>
            <p className="small muted">By {t.decision.by}, {when(t.decision.at)}{t.decision.override ? ` · Override: ${t.decision.override}` : ""}</p>
          </>
        ) : <Empty>No decision yet.</Empty>}
        {t.stage === "Submitted" && can("decision.make") && (
          <form onSubmit={outcome} style={{ marginTop: "1rem" }}>
            <h2>Result announced?</h2>
            <div className="row">
              <div className="field"><label htmlFor="res">Result</label>
                <select id="res" value={o.result} onChange={(e) => setO({ ...o, result: e.target.value })}>
                  <option value="won">Won</option><option value="lost">Lost</option><option value="disqualified">Disqualified</option><option value="cancelled">Cancelled by buyer</option>
                </select></div>
              <div className="field"><label htmlFor="rk">Our rank (L1, L2…)</label><input id="rk" value={o.our_rank} onChange={(e) => setO({ ...o, our_rank: e.target.value })} /></div>
            </div>
            <div className="field"><label htmlFor="rs">Reason (if known)</label><input id="rs" value={o.reason} onChange={(e) => setO({ ...o, reason: e.target.value })} /></div>
            <div className="field"><label htmlFor="l1">Winning (L1) price, if published</label><input id="l1" inputMode="decimal" value={o.l1_price} onChange={(e) => setO({ ...o, l1_price: e.target.value })} /></div>
            <button className="primary" disabled={a.busy}>Save result</button>
            <p className="err" role="alert">{a.error}</p>
          </form>
        )}
        {t.outcome && <p style={{ marginTop: ".8rem" }}>Result: <b>{t.outcome.result}</b> ({t.outcome.reason})</p>}
        {t.stage === "Won" && can("contract.edit") && <p><Link className="btn primary" href={`/contracts?tender=${t.id}`}>Set up the contract</Link></p>}
      </div>
      <div className="card">
        <h2>At a glance</h2>
        <dl className="kv">
          {t.requirements.filter((r) => ["emd", "turnover_min", "experience_min", "delivery_period", "payment_terms", "penalty_ld"].includes(r.key)).map((r) => (
            <div key={r.id}>
              <dt>{r.label}</dt>
              <dd>{r.display} <Cite r={r} />{r.risk ? <div className="warn small">{r.risk}</div> : null}
                {/* only once there is a price: an unpriced bid would read "worst case ₹0" */}
                {r.key === "penalty_ld" && ld && ld.worst ? (
                  <div className={"small" + (ld.margin_left != null && ld.margin_left < 0 ? " late" : "")}>
                    Worst case {inr(ld.worst)}; that leaves {ld.margin_left != null && ld.margin_left < 0 ? `a loss of ${inr(-ld.margin_left)}` : `${inr(ld.margin_left)} of margin`}.
                  </div>
                ) : null}
              </dd>
            </div>
          ))}
        </dl>
        <p style={{ marginTop: ".8rem" }}><a className="btn" href={`/api/tenders/${t.id}/checklist.csv`}>Download checklist (CSV)</a> <button onClick={() => window.print()}>Print</button></p>
      </div>
    </div>
    </>
  );
}

/** "Ready to submit?": each item green / amber / red with its next action, the count left and the days left. */
function ReadyCard({ r, go }: { r: ReadyCheck; go: (tab: string) => void }) {
  const k = r.tasks;
  const mark = { ok: "✓", warn: "!", bad: "✕" } as const;
  return (
    <div className="card ready">
      <div className="row spread">
        <h2>Ready to submit?</h2>
        <span className={"ready-sum rs-" + (r.left === 0 ? "ok" : r.items.some((i) => i.state === "bad") ? "bad" : "warn")}>{r.summary}</span>
      </div>
      <ul className="rc-list">
        {r.items.map((i) => (
          <li key={i.key} className={"rc rc-" + i.state}>
            <i aria-hidden>{mark[i.state]}</i>
            <div>
              <b>{i.label}</b> <span className="muted small">{i.detail}</span>
              {i.next ? <div className="small">Next: <button type="button" className="linkish" onClick={() => go(i.tab)}>{i.next}</button></div> : null}
            </div>
          </li>
        ))}
      </ul>
      {k.total > 0 && (
        <div className="small" style={{ marginTop: ".6rem" }}>
          <div className="progress two" aria-hidden>
            <span className="dn" style={{ width: `${(k.done / k.total) * 100}%` }} />
            <span className="ap" style={{ width: `${(k.approved / k.total) * 100}%` }} />
          </div>
          <span className="muted">Tasks: <b>{k.done}</b> of {k.total} done (work finished) · <b>{k.approved}</b> approved by a second person{k.stuck ? ` · ${k.stuck} waiting for a document` : ""}</span>
        </div>
      )}
    </div>
  );
}

/* ---------- requirements ---------- */

function ReqRow({ r, onDone, canEdit }: { r: Requirement; onDone: () => void; canEdit: boolean }) {
  const a = useAction();
  const [mode, setMode] = useState<"" | "correct" | "remove" | "clarify">("");
  const [val, setVal] = useState(r.display);
  const [note, setNote] = useState("");
  const send = (body: Record<string, unknown>) => a.run(async () => { await api.post(`/requirements/${r.id}/review`, body); setMode(""); onDone(); });
  const checked = ["confirmed", "corrected", "added"].includes(r.status);
  return (
    <div className="req">
      <div className="row spread">
        <div>
          <b>{r.label}</b>{!r.mandatory && <span className="pill" style={{ marginLeft: ".4rem" }}>info</span>}
          <span className={"conf " + confClass(r.confidence)} title="How sure the reading is">{pct(r.confidence)}</span>
          {checked && <span className="pill good" style={{ marginLeft: ".4rem" }}>{r.status} by {r.reviewed_by}</span>}
          {r.status === "removed" && <span className="pill" style={{ marginLeft: ".4rem" }}>not a requirement</span>}
        </div>
        <Cite r={r} />
      </div>
      <div>{r.display}{r.original ? <span className="muted small"> (read as {r.original.display})</span> : null}</div>
      <div className="clause">&ldquo;{r.clause}&rdquo;</div>
      {r.ambiguous && <div className={r.ambiguous_note ? "note" : "flag-warn"}>{r.ambiguous}{r.ambiguous_note ? <><br /><b>Resolved:</b> {r.ambiguous_note}</> : null}</div>}
      {r.risk && <div className="warn small">Risk: {r.risk}</div>}
      <div className="small muted">Read by: {r.method}{r.note ? ` · Note: ${r.note}` : ""}</div>
      {canEdit && r.status !== "removed" && (
        <div className="row" style={{ marginTop: ".4rem" }}>
          {!checked && <button className="small" disabled={a.busy} onClick={() => send({ action: "confirm" })}>Looks right</button>}
          <button className="small" onClick={() => setMode(mode === "correct" ? "" : "correct")}>Correct it</button>
          {r.ambiguous && !r.ambiguous_note && <button className="small" onClick={() => setMode("clarify")}>Resolve unclear clause</button>}
          <button className="small" onClick={() => setMode(mode === "remove" ? "" : "remove")}>Not a requirement</button>
        </div>
      )}
      {mode === "correct" && (
        <div className="row" style={{ marginTop: ".4rem" }}>
          <input aria-label="Correct value" value={val} onChange={(e) => setVal(e.target.value)} className="grow" />
          <input aria-label="Note" placeholder="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} className="grow" />
          <button className="small primary" onClick={() => send({ action: "correct", display: val, note })}>Save</button>
        </div>
      )}
      {(mode === "remove" || mode === "clarify") && (
        <div className="row" style={{ marginTop: ".4rem" }}>
          <input className="grow" aria-label="Reason" placeholder={mode === "remove" ? "Why is this not a requirement?" : "How should it be read, and who confirmed it?"} value={note} onChange={(e) => setNote(e.target.value)} />
          <button className="small primary" onClick={() => send(mode === "remove" ? { action: "remove", note } : { action: "confirm", ambiguous_note: note })}>Save</button>
        </div>
      )}
      <p className="err" role="alert">{a.error}</p>
    </div>
  );
}

export function Requirements({ t, reload, can }: P) {
  const groups = Object.keys(CAT).map((c) => [c, t.requirements.filter((r) => r.category === c)] as const).filter(([, rs]) => rs.length);
  const a = useAction();
  const [f, setF] = useState({ label: "", category: "eligibility", display: "", clause: "", page: "" });
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => { await api.post(`/tenders/${t.id}/requirements`, { ...f, page: f.page ? Number(f.page) : null }); setF({ ...f, label: "", display: "", clause: "", page: "" }); reload(); });
  };
  const v = t.versions[t.versions.length - 1];
  return (
    <>
      <Help id="reqs" title="Check what was read">
        Each line shows the value, how sure the reading is, and the exact clause with its page. Confirm what is right and correct what is not:
        the original reading is kept. Anything under {pct(0.7)} or marked unclear needs a person before you rely on it.
      </Help>
      {v && v.status === "failed" && <div className="flag-bad">{v.error || "This version could not be read."} Add the key clauses below by hand.</div>}
      {v && v.ai_note && <p className="small muted">{v.ai_note}</p>}
      {groups.length === 0 && v?.status !== "queued" && <Empty>No requirements found. Add them by hand below.</Empty>}
      {groups.map(([c, rs]) => (
        <div className="card" key={c}>
          <h2>{CAT[c]}</h2>
          {rs.map((r) => <ReqRow key={r.id} r={r} onDone={reload} canEdit={can("req.edit")} />)}
        </div>
      ))}
      {can("req.edit") && (
        <details className="card more">
          <summary>Add a requirement the reading missed</summary>
          <form onSubmit={add} style={{ marginTop: ".6rem" }}>
            <div className="row">
              <div className="field"><label htmlFor="rl">Name</label><input id="rl" required value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} /></div>
              <div className="field"><label htmlFor="rc">Kind</label>
                <select id="rc" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{Object.entries(CAT).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></div>
              <div className="field" style={{ maxWidth: 110 }}><label htmlFor="rp">Page</label><input id="rp" type="number" min="1" value={f.page} onChange={(e) => setF({ ...f, page: e.target.value })} /></div>
            </div>
            <div className="field"><label htmlFor="rd">Value in plain words</label><input id="rd" value={f.display} onChange={(e) => setF({ ...f, display: e.target.value })} /></div>
            <div className="field"><label htmlFor="rq">Clause text (copy from the tender)</label><input id="rq" required value={f.clause} onChange={(e) => setF({ ...f, clause: e.target.value })} /></div>
            <button className="primary" disabled={a.busy}>Add</button>
            <p className="err" role="alert">{a.error}</p>
          </form>
        </details>
      )}
    </>
  );
}

/* ---------- eligibility ---------- */

export function Eligibility({ t }: P) {
  const el = t.eligibility!;
  return (
    <>
      <div className={el.level === "bad" ? "flag-bad" : el.level === "warn" ? "flag-warn" : "note"}>
        <b>{el.verdict}</b>.{el.summary ? <> <span className="elig-sum">{el.summary}.</span></> : <> {el.hard} hard rule(s) failed, {el.gaps} evidence gap(s), {el.review} to review.</>}
        {" "}This is a check against your profile and documents, not legal advice.
      </div>
      {t.bid_score ? <div className="card"><h2>Bid score</h2><ScoreCard s={t.bid_score} /></div> : null}
      <div className="card table-wrap">
        <table className="tbl stack">
          <thead><tr><th>Rule</th><th>Result</th><th>Why</th><th>Source</th></tr></thead>
          <tbody>
            {el.items.map((i) => (
              <tr key={i.requirement_id}>
                <td data-l="Rule">{i.label}</td>
                <td data-l="Result"><span className={"pill " + RESULT[i.result][1]}>{RESULT[i.result][0]}</span>{i.hard ? <span className="late small"> hard rule</span> : null}</td>
                <td data-l="Why">{i.why}
                  {i.result === "expired" && i.document_id != null && el.blocks?.[String(i.document_id)]?.text ? <div className="small late">{el.blocks[String(i.document_id)].text}</div> : null}</td>
                <td data-l="Source"><Cite r={i} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        {el.items.some((i) => i.result === "missing" || i.result === "expired") && <p className="small"><Link href="/company">Fix documents in Company &amp; documents</Link></p>}
      </div>
      {el.risks.length > 0 && (
        <div className="card"><h2>Commercial risks</h2><ul>{el.risks.map((r, i) => <li key={i}><b>{r.label}:</b> {r.risk}</li>)}</ul></div>
      )}
    </>
  );
}

/* ---------- tasks ---------- */

const ORDER = ["Review required", "Needs evidence", "In progress", "Not started", "Approved", "Submitted", "Complete"];

function TaskRow({ k, users, docs, onDone, can }: { k: Task; users: User[]; docs: VaultDoc[]; onDone: () => void; can: (a: string) => boolean }) {
  const a = useAction();
  const [doc, setDoc] = useState("");
  const fit = docs.filter((d) => !k.doc_type || d.type === k.doc_type || d.type === "other");
  const move = (to: string) => a.run(async () => { await api.post(`/tasks/${k.id}/move`, { to }); onDone(); });
  const label: Record<string, string> = { "In progress": "Start / reopen", "Needs evidence": "Mark: needs a document", "Review required": "Send for review", Approved: "Approve", Complete: "Mark complete" };
  return (
    <tr>
      <td data-l="Task"><b>{k.title}</b>{k.doc_label ? <div className="small muted">Needs: {k.doc_label}</div> : null}
        {k.evidence.map((e, i) => <div key={i} className="small">Attached: {e.title} v{e.v} <span className={"pill " + (e.status.code === "expired" ? "bad" : "good")}>{e.status.code === "expired" ? "now expired: renew it" : e.status.label}</span></div>)}
      </td>
      <td data-l="Status"><span className={"pill " + (k.status === "Approved" || k.status === "Submitted" ? "good" : k.status === "Review required" || k.status === "Needs evidence" ? "warn" : "")}>{k.status}</span></td>
      <td data-l="Owner">
        <select aria-label="Owner" value={k.owner_id ?? ""} disabled={!can("task.edit")} onChange={(e) => a.run(async () => { await api.post(`/tasks/${k.id}/assign`, { owner_id: Number(e.target.value) }); onDone(); })}>
          {users.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
        </select>
      </td>
      <td data-l="Due">{dayText(k.due)}</td>
      <td data-l="Do">
        <div className="row">
          {k.moves.filter((m) => m !== "Approved" || can("task.approve")).map((m) => <button key={m} className="small" disabled={a.busy} onClick={() => move(m)}>{label[m] ?? m}</button>)}
        </div>
        {k.needs_evidence && can("vault.view") && !["Approved", "Submitted", "Complete"].includes(k.status) && (
          <div className="row" style={{ marginTop: ".3rem" }}>
            <select aria-label="Document" value={doc} onChange={(e) => setDoc(e.target.value)}>
              <option value="">Attach from documents…</option>
              {fit.map((d) => <option key={d.id} value={d.id} disabled={d.status.code === "expired"}>{d.title} ({d.status.label})</option>)}
            </select>
            <button className="small" disabled={!doc || a.busy} onClick={() => a.run(async () => { await api.post(`/tasks/${k.id}/evidence`, { document_id: Number(doc) }); setDoc(""); onDone(); })}>Attach</button>
          </div>
        )}
        <p className="err" role="alert">{a.error}</p>
      </td>
    </tr>
  );
}

export function Tasks({ t, reload, can }: P) {
  const [users, setUsers] = useState<User[]>([]);
  const [docs, setDocs] = useState<VaultDoc[]>([]);
  useEffect(() => {
    api.get<User[]>("/users").then((u) => setUsers(u.filter((x) => x.active))).catch(() => {});
    if (can("vault.view")) api.get<{ documents: VaultDoc[] }>("/vault").then((v) => setDocs(v.documents)).catch(() => {});
  }, [can]);
  if (!t.tasks.length) return <Empty>Tasks appear once you decide to bid.</Empty>;
  const ks = [...t.tasks].sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status) || (a.due ?? "").localeCompare(b.due ?? ""));
  const done = t.tasks.filter((k) => ["Approved", "Submitted", "Complete"].includes(k.status)).length;
  const finished = t.tasks.filter((k) => ["Review required", "Approved", "Submitted", "Complete"].includes(k.status)).length;
  return (
    <>
      <Help id="tasks" title="How tasks work">
        Each requirement that needs a document or a signature becomes a task. Attach the document from your vault (expired copies are refused),
        send it for review, and a second person approves it. A corrigendum reopens the tasks it affects.
      </Help>
      <p>{finished} of {t.tasks.length} done · {done} approved by a second person</p>
      <div className="progress two" aria-hidden>
        <span className="dn" style={{ width: `${(finished / t.tasks.length) * 100}%` }} />
        <span className="ap" style={{ width: `${(done / t.tasks.length) * 100}%` }} />
      </div>
      <div className="card table-wrap" style={{ marginTop: ".8rem" }}>
        <table className="tbl stack">
          <thead><tr><th>Task</th><th>Status</th><th>Owner</th><th>Due</th><th>Do</th></tr></thead>
          <tbody>{ks.map((k) => <TaskRow key={k.id} k={k} users={users} docs={docs} onDone={reload} can={can} />)}</tbody>
        </table>
      </div>
    </>
  );
}

/* ---------- pricing ---------- */

export function Pricing({ t, set, can, me }: P) {
  const p = t.pricing!;
  const s = p.sheet;
  const a = useAction();
  const [line, setLine] = useState({ item: "", qty: "", unit_cost: "", basis: "written", supplier: "" });
  const [cfg, setCfg] = useState<Record<string, string>>(Object.fromEntries(Object.entries(p.settings).map(([k, v]) => [k, String(v)])));
  const [phone, setPhone] = useState("");
  const post = (path: string, body: unknown) => a.run(async () => set(await api.post<TenderDetail>(path, body)));
  const verbal = p.lines.filter((l) => l.basis === "verbal");
  const formal = p.approvals.find((x) => x.id === p.approval_id);
  const edit = can("pricing.edit");
  const needsOwner = p.needs === "owner";
  const mayApprove = can(needsOwner ? "pricing.approve_high" : "pricing.approve");
  const rk = p.risks;
  return (
    <>
      <Help id="pricing" title="How the price is built">
        Cost = items + freight + other costs + the cost of the EMD (bank guarantee commission, or interest on money paid online). Price = cost plus margin; GST is added on top.
        Every cost line says where its number comes from. A verbal supplier price must be confirmed in writing before approval. Above {inr(me.company.owner_approval_above)} only the owner can approve.
      </Help>
      {rk.approval.stale ? (
        <div className="flag-bad"><b>The approval covers an older amount.</b> {rk.approval.text} Get {inr(rk.approval.quote)} approved again before you submit.</div>
      ) : t.price_stale ? <div className="flag-warn">{t.price_stale}</div> : null}
      <div className="grid kpis">
        <div className="card kpi"><b>{inr(s.cost)}</b><small>Total cost</small></div>
        <div className="card kpi"><b>{inr(s.price_ex)}</b><small>Price before GST</small></div>
        <div className="card kpi"><b>{inr(s.quote)}</b><small>Quote incl. GST ({inr(s.gst)})</small></div>
        <div className="card kpi"><b>{inr(s.margin)}</b><small>Margin</small></div>
      </div>
      <div className="card table-wrap">
        <h2>Cost lines</h2>
        <table className="tbl stack">
          <thead><tr><th>Item</th><th className="num">Qty</th><th className="num">Unit cost</th><th className="num">Amount</th><th>Source</th><th></th></tr></thead>
          <tbody>
            {p.lines.map((l) => (
              <tr key={l.id}>
                <td data-l="Item">{l.item}<div className="small muted">{l.supplier}</div></td>
                <td data-l="Qty" className="num">{l.qty}</td>
                <td data-l="Unit cost" className="num">{inr(l.unit_cost)}</td>
                <td data-l="Amount" className="num">{inr(l.qty * l.unit_cost)}</td>
                <td data-l="Source"><span className={"pill " + (l.basis === "verbal" ? "bad" : l.basis === "estimate" ? "warn" : "good")}>{l.basis_label}</span>{l.quote_ref ? <div className="small muted">{l.quote_ref}</div> : null}</td>
                <td data-l="">{l.basis === "verbal" && edit && <button className="small" onClick={() => { const ref = prompt("Quote reference or email date"); if (ref) post(`/lines/${l.id}/confirm`, { ref }); }}>Got it in writing</button>}</td>
              </tr>
            ))}
            {p.lines.length === 0 && <tr><td colSpan={6} className="muted">No cost lines yet.</td></tr>}
          </tbody>
        </table>
        {edit && (
          <form className="row" style={{ marginTop: ".6rem" }} onSubmit={(e) => { e.preventDefault(); post(`/tenders/${t.id}/lines`, line); setLine({ ...line, item: "", qty: "", unit_cost: "" }); }}>
            <input aria-label="Item" placeholder="Item" required className="grow" value={line.item} onChange={(e) => setLine({ ...line, item: e.target.value })} />
            <input aria-label="Quantity" placeholder="Qty" required inputMode="decimal" style={{ width: 80 }} value={line.qty} onChange={(e) => setLine({ ...line, qty: e.target.value })} />
            <input aria-label="Unit cost" placeholder="Unit cost" required inputMode="decimal" style={{ width: 110 }} value={line.unit_cost} onChange={(e) => setLine({ ...line, unit_cost: e.target.value })} />
            <select aria-label="Source" style={{ width: 190 }} value={line.basis} onChange={(e) => setLine({ ...line, basis: e.target.value })}>
              <option value="written">Written quote</option><option value="past">Past purchase</option><option value="estimate">Our estimate</option><option value="verbal">Verbal quote (unverified)</option>
            </select>
            <input aria-label="Supplier" placeholder="Supplier" style={{ width: 160 }} value={line.supplier} onChange={(e) => setLine({ ...line, supplier: e.target.value })} />
            <button disabled={a.busy}>Add line</button>
          </form>
        )}
      </div>
      <details className="card more">
        <summary>Freight, GST, margin and EMD settings</summary>
        <form onSubmit={(e) => { e.preventDefault(); a.run(async () => set(await api.patch<TenderDetail>(`/tenders/${t.id}/pricing`, cfg))); }} style={{ marginTop: ".6rem" }}>
          <div className="row">
            {[["freight", "Freight (₹)"], ["other_costs", "Other costs (₹)"], ["margin_pct", "Margin %"], ["gst_pct", "GST %"], ["emd_amount", "EMD (₹)"], ["emd_months", "EMD held for (months)"], ["bg_commission_pct", "Bank guarantee commission %/year"], ["interest_pct", "Interest %/year (online EMD)"]].map(([k, l]) => (
              <div className="field" key={k}><label htmlFor={k}>{l}</label><input id={k} inputMode="decimal" disabled={!edit} value={cfg[k] ?? ""} onChange={(e) => setCfg({ ...cfg, [k]: e.target.value })} /></div>
            ))}
            <div className="field"><label htmlFor="em">EMD paid by</label>
              <select id="em" disabled={!edit} value={cfg.emd_mode} onChange={(e) => setCfg({ ...cfg, emd_mode: e.target.value })}>
                <option value="bg">Bank guarantee</option><option value="online">Online payment</option><option value="exempt">Exempt (MSE)</option>
              </select></div>
          </div>
          {edit && <button disabled={a.busy}>Save settings</button>}
        </form>
      </details>
      {p.lines.length > 0 && <RiskCard rk={rk} />}
      <div className="grid two" style={{ marginTop: "1rem" }}>
        <div className="card">
          <h2>What if?</h2>
          {rk.sensitivity ? <p className="small">{rk.sensitivity}</p> : null}
          <table className="tbl"><tbody>
            {s.scenarios.map((x) => <tr key={x.label}><td>{x.label}</td><td className="num">{inr(x.quote)}</td><td className={"num" + (x.margin_pct <= 0 ? " late" : "")}>{x.margin_pct}%</td></tr>)}
          </tbody></table>
          <p className="small muted">EMD cost included: {inr(s.emd_cost)}</p>
        </div>
        <div className="card">
          <h2>Approval</h2>
          {formal ? <p className="ok-text">Approved at {inr(formal.quote)} by {formal.by} ({when(formal.at)}).</p>
            : <p>Needs approval by the <b>{needsOwner ? "owner" : "owner or bid manager"}</b>.</p>}
          {verbal.length > 0 && <p className="flag-bad">{verbal.length} price(s) are only verbal. Get them in writing first.</p>}
          {!formal && verbal.length === 0 && p.lines.length > 0 && (
            <>
              {mayApprove && <button className="primary" disabled={a.busy} onClick={() => post(`/tenders/${t.id}/approve`, { channel: "in_app" })}>Approve {inr(s.quote)}</button>}
              {edit && (
                <div className="row" style={{ marginTop: ".6rem" }}>
                  <input aria-label="Who approved on the phone" placeholder="Approved on a call by…" value={phone} onChange={(e) => setPhone(e.target.value)} className="grow" />
                  <button disabled={!phone || a.busy} onClick={() => post(`/tenders/${t.id}/approve`, { channel: "phone", approver_name: phone })}>Record phone approval</button>
                </div>
              )}
              <p className="small muted">A phone approval is recorded but stays informal: the approver still confirms in the app.</p>
            </>
          )}
          <ul className="timeline">
            {p.approvals.map((x) => <li key={x.id}>{inr(x.quote)} · {x.formal ? "approved in the app" : `informal ${x.channel.replace("_", " ")} approval (unverified)`} by {x.by}{x.recorded_by ? `, recorded by ${x.recorded_by}` : ""} · {when(x.at)}
              {Math.abs(x.quote - s.quote) > 1 ? <span className="pill bad" style={{ marginLeft: ".4rem" }}>older amount</span> : null}</li>)}
          </ul>
        </div>
      </div>
      <p className="err" role="alert">{a.error}</p>
    </>
  );
}

/** What could cost money beyond the cost sheet: the late-delivery penalty cap, the EMD and the performance guarantee. */
function RiskCard({ rk }: { rk: PricingRisks }) {
  const { ld, emd, pbg } = rk;
  if (!ld && !pbg && !emd.amount && !emd.note) return null;
  return (
    <div className="card" style={{ marginTop: "1rem" }}>
      <h2>Money at risk</h2>
      <ul className="risks">
        {ld && ld.worst ? (
          <li className={ld.margin_left != null && ld.margin_left < 0 ? "bad-row" : ""}>
            <b>Late delivery, worst case: {inr(ld.worst)}</b> (penalty capped at {ld.cap_pct}% of the order).{" "}
            {ld.margin_left != null && ld.margin_left < 0
              ? <>That is more than your margin of {inr(ld.margin)}: you would lose {inr(-ld.margin_left)}.</>
              : <>Your margin of {inr(ld.margin)} would fall to {inr(ld.margin_left)}.</>}
            {ld.per_week ? <> Each week late costs about {inr(ld.per_week)}{ld.weeks_to_wipe != null ? `; ${ld.weeks_to_wipe} weeks late wipes out the margin` : ""}.</> : null}
          </li>
        ) : null}
        {(emd.amount > 0 || emd.note) && (
          <li>
            <b>EMD: {emd.mode === "exempt" ? "exempt" : `${inr(emd.amount)} by ${emd.mode === "bg" ? "bank guarantee" : "online payment"}, costing ${inr(emd.cost)}`}</b>
            {emd.note ? <div className={"small" + (emd.mismatch ? " late" : "")}>{emd.note}</div> : null}
          </li>
        )}
        {pbg && (
          <li>
            <b>Performance guarantee if you win: {inr(pbg.amount)}</b> ({pbg.pct}% of the order, held about {pbg.months} months through delivery and warranty).
            {pbg.fee ? <> Bank commission about {inr(pbg.fee)}, not in the cost sheet.</> : null}
          </li>
        )}
      </ul>
    </div>
  );
}

/* ---------- submit ---------- */

export function Submit({ t, set, can }: P) {
  const r = t.readiness!;
  const a = useAction();
  const [statement, setStatement] = useState("");
  const [ref, setRef] = useState("");
  const [error, setError] = useState("");
  const post = (path: string, body: unknown) => a.run(async () => set(await api.post<TenderDetail>(path, body)));
  return (
    <div className="grid two">
      <div className="card">
        <h2>Readiness review</h2>
        <ul className="check">
          {r.items.map((i) => (
            <li key={i.label} className={i.ok ? "ok" : "no"}><span className="mark" aria-hidden>{i.ok ? "✓" : "✗"}</span><div><b>{i.label}</b><div className="small muted">{i.detail}</div></div></li>
          ))}
        </ul>
        {can("signoff") && t.stage === "Bidding" && (
          <div style={{ marginTop: ".8rem" }}>
            <label htmlFor="st">Sign-off: type that the declarations are true</label>
            <div className="row">
              <input id="st" className="grow" placeholder="I confirm the declarations are true" value={statement} onChange={(e) => setStatement(e.target.value)} />
              <button className="primary" disabled={a.busy} onClick={() => post(`/tenders/${t.id}/signoff`, { statement })}>Sign off</button>
            </div>
          </div>
        )}
      </div>
      <div className="card">
        <h2>Submit on the portal</h2>
        <p className="small">TenderBridge never submits for you. Upload the bid on the buyer&apos;s portal, then record what happened here.</p>
        {can("submission.record") && ["Ready", "Bidding"].includes(t.stage) && (
          <>
            <div className="field"><label htmlFor="ref">Portal acknowledgement or bid number</label><input id="ref" value={ref} onChange={(e) => setRef(e.target.value)} /></div>
            <button className="primary" disabled={a.busy || !ref} onClick={() => post(`/tenders/${t.id}/submissions`, { status: "success", portal_ref: ref })}>Record as submitted</button>
            <details className="more">
              <summary>The upload failed</summary>
              <div className="field" style={{ marginTop: ".4rem" }}><label htmlFor="fe">What went wrong?</label><input id="fe" value={error} onChange={(e) => setError(e.target.value)} /></div>
              <button disabled={a.busy || !error} onClick={() => post(`/tenders/${t.id}/submissions`, { status: "failed", error })}>Record failed attempt</button>
            </details>
          </>
        )}
        <h3>Log</h3>
        {t.submissions?.length ? (
          <ul className="timeline">{t.submissions.map((s) => <li key={s.id}><span className={"pill " + (s.status === "success" ? "good" : "bad")}>{s.status === "success" ? "Submitted" : "Failed"}</span> {s.portal_ref || s.error} · {s.by} · {when(s.at)}</li>)}</ul>
        ) : <p className="muted small">Nothing recorded yet.</p>}
        <p className="err" role="alert">{a.error}</p>
      </div>
    </div>
  );
}

/* ---------- versions and corrigenda ---------- */

export function Changes({ t, set, reload, can }: P) {
  const a = useAction();
  const [text, setText] = useState("");
  const [view, setView] = useState<{ v: number; text: string; checksum_ok: boolean } | null>(null);
  const live = ["Reviewing", "Bidding", "Ready"].includes(t.stage);
  return (
    <>
      {t.amendments.length === 0 && <Empty>No corrigendum yet.</Empty>}
      {[...t.amendments].reverse().map((am) => (
        <div className="card" key={am.version}>
          <div className="row spread">
            <h2>Corrigendum (version {am.version}): {am.changes.length} change(s)</h2>
            {am.acknowledged_by ? <span className="pill good">Read by {am.acknowledged_by}</span>
              : can("req.edit") && <button className="primary" disabled={a.busy} onClick={() => a.run(async () => set(await api.post<TenderDetail>(`/tenders/${t.id}/acknowledge`, { version: am.version })))}>I have read these changes</button>}
          </div>
          {am.reopened.length > 0 && <p className="flag-warn">{am.reopened.length} task(s) were reopened because of these changes.</p>}
          <ul className="timeline diff">
            {am.changes.map((c, i) => (
              <li key={i}><b>{c.label}</b> <span className="pill">{c.type}</span>{c.page ? <span className="cite"> · page {c.page}</span> : null}<br />
                {c.old && <del>{c.old}</del>} {c.old && c.new ? " → " : ""} {c.new && <ins>{c.new}</ins>}</li>
            ))}
          </ul>
        </div>
      ))}
      <div className="card">
        <h2>Versions</h2>
        <table className="tbl stack">
          <thead><tr><th>Version</th><th>File</th><th>Read</th><th>Checksum (SHA-256)</th><th></th></tr></thead>
          <tbody>
            {t.versions.map((v) => (
              <tr key={v.id}>
                <td data-l="Version">v{v.v} {v.kind}</td>
                <td data-l="File">{v.file_name}<div className="small muted">{when(v.created_at)}</div></td>
                <td data-l="Read">{v.status}{v.method ? ` (${v.method})` : ""}</td>
                <td data-l="Checksum" className="mono">{v.sha256.slice(0, 16)}…</td>
                <td data-l=""><button className="small" onClick={() => a.run(async () => setView(await api.get(`/tenders/${t.id}/versions/${v.v}`)))}>View original</button></td>
              </tr>
            ))}
          </tbody>
        </table>
        {view && (
          <div style={{ marginTop: ".6rem" }}>
            <p className="small">{view.checksum_ok ? "Checksum matches: this is the text exactly as received." : "Checksum does not match: report this."} <button className="small" onClick={() => setView(null)}>Close</button></p>
            <pre className="doctext">{view.text}</pre>
          </div>
        )}
      </div>
      {live && can("tender.create") && (
        <details className="card more">
          <summary>Add a corrigendum (a new version of the tender)</summary>
          <p className="small muted">Paste the full revised text. TenderBridge compares it clause by clause, shows what changed and reopens affected tasks.</p>
          <textarea aria-label="Corrigendum text" value={text} onChange={(e) => setText(e.target.value)} />
          <button className="primary" disabled={a.busy || !text.trim()} onClick={() => a.run(async () => { await api.post(`/tenders/${t.id}/versions`, { file_name: "corrigendum.txt", text }); setText(""); reload(); })}>Save corrigendum</button>
        </details>
      )}
      <p className="err" role="alert">{a.error}</p>
    </>
  );
}

/* ---------- pre-bid queries ---------- */

const PQ_PILL: Record<PrebidQuery["status"], string> = { draft: "warn", sent: "", answered: "good", dropped: "" };

function QueryRow({ n, q, t, set, edit }: { n: number; q: PrebidQuery; t: TenderDetail; set: (t: TenderDetail) => void; edit: boolean }) {
  const a = useAction();
  const [mode, setMode] = useState<"" | "edit" | "sent" | "answered">("");
  const [text, setText] = useState(q.question);
  const [via, setVia] = useState("Email to the tender cell");
  const [answer, setAnswer] = useState("");
  const act = (action: string, body: Record<string, string> = {}) =>
    a.run(async () => { set(await api.post<TenderDetail>(`/tenders/${t.id}/prebid/${q.id}`, { action, ...body })); setMode(""); });
  const live = ["Reviewing", "Bidding", "Ready"].includes(t.stage);
  return (
    <li className={"pq pq-" + q.status}>
      <div className="row spread">
        <b>Query {n}{q.section ? ` · clause ${q.section}` : ""}</b>
        <span className="row">
          {q.page ? <span className="cite">Page {q.page}</span> : null}
          <span className={"pill " + PQ_PILL[q.status]}>{t.prebid.status_labels[q.status]}</span>
        </span>
      </div>
      {q.clause ? <div className="clause">&ldquo;{q.clause}&rdquo;</div> : null}
      {mode === "edit" ? (
        <div className="field"><label htmlFor={`pq-e-${q.id}`}>Question</label><textarea id={`pq-e-${q.id}`} rows={3} value={text} onChange={(e) => setText(e.target.value)} /></div>
      ) : <p className={q.status === "dropped" ? "muted" : ""}>{q.question}</p>}
      <div className="small muted">
        Drafted by {q.by}{q.sent_on ? ` · sent ${dayText(q.sent_on)} (${q.sent_via})` : ""}{q.answered_on ? ` · reply recorded ${dayText(q.answered_on)} by ${q.answered_by}` : ""}
      </div>
      {q.answer ? <div className="note"><b>Buyer&apos;s reply:</b> {q.answer}</div> : null}
      {edit && live && (
        <>
          <div className="row" style={{ marginTop: ".4rem" }}>
            {q.status === "draft" && mode !== "edit" && <button className="small" onClick={() => setMode("edit")}>Edit</button>}
            {mode === "edit" && <button className="small primary" disabled={a.busy} onClick={() => act("edit", { question: text })}>Save</button>}
            {q.status === "draft" && <button className="small" onClick={() => setMode(mode === "sent" ? "" : "sent")}>Mark as sent</button>}
            {(q.status === "draft" || q.status === "sent") && <button className="small" onClick={() => setMode(mode === "answered" ? "" : "answered")}>Record the reply</button>}
            {(q.status === "draft" || q.status === "sent") && <button className="small" disabled={a.busy} onClick={() => act("dropped")}>Drop</button>}
            {q.status === "dropped" && <button className="small" disabled={a.busy} onClick={() => act("reopen")}>Reopen</button>}
          </div>
          {mode === "sent" && (
            <div className="row" style={{ marginTop: ".4rem" }}>
              <input className="grow" aria-label="How it was sent" value={via} onChange={(e) => setVia(e.target.value)} placeholder="Email to the tender cell, portal clarification form, letter…" />
              <button className="small primary" disabled={a.busy} onClick={() => act("sent", { via })}>Save</button>
            </div>
          )}
          {mode === "answered" && (
            <div className="field" style={{ marginTop: ".4rem" }}>
              <label htmlFor={`pq-a-${q.id}`}>The buyer&apos;s reply, and where it came from (minutes, corrigendum, email)</label>
              <textarea id={`pq-a-${q.id}`} rows={3} value={answer} onChange={(e) => setAnswer(e.target.value)} />
              {q.requirement_id ? <p className="small muted">The reply is also recorded as how the unclear clause is to be read, so the eligibility check stops asking.</p> : null}
              <button className="small primary" disabled={a.busy || !answer.trim()} onClick={() => act("answered", { answer })}>Save reply</button>
            </div>
          )}
        </>
      )}
      <p className="err" role="alert">{a.error}</p>
    </li>
  );
}

function Suggestion({ s, t, set }: { s: Prebid["suggestions"][number]; t: TenderDetail; set: (t: TenderDetail) => void }) {
  const a = useAction();
  const [text, setText] = useState(s.question);
  return (
    <li className="pq">
      <div className="row spread"><b>{s.label}</b><Cite r={s} /></div>
      <div className="clause">&ldquo;{s.clause}&rdquo;</div>
      <div className="flag-warn small">{s.why}</div>
      <div className="field"><label htmlFor={`sg-${s.requirement_id}`}>Draft question (edit before adding)</label>
        <textarea id={`sg-${s.requirement_id}`} rows={3} value={text} onChange={(e) => setText(e.target.value)} /></div>
      <button className="small primary" disabled={a.busy || text.trim().length < 10}
        onClick={() => a.run(async () => set(await api.post<TenderDetail>(`/tenders/${t.id}/prebid`, { question: text, requirement_id: s.requirement_id })))}>Add as a query</button>
      <p className="err" role="alert">{a.error}</p>
    </li>
  );
}

export function PrebidTab({ t, set, can }: P) {
  const pb = t.prebid;
  const a = useAction();
  const [f, setF] = useState({ section: "", page: "", clause: "", question: "" });
  const live = ["Reviewing", "Bidding", "Ready"].includes(t.stage);
  const edit = can("req.edit") && live;
  const shown = pb.queries.filter((q) => q.status !== "dropped");
  const dropped = pb.queries.filter((q) => q.status === "dropped");
  const m = pb.meeting;
  const add = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      set(await api.post<TenderDetail>(`/tenders/${t.id}/prebid`, { ...f, page: f.page ? Number(f.page) : null }));
      setF({ section: "", page: "", clause: "", question: "" });
    });
  };
  return (
    <>
      <Help id="prebid" title="Questions to the buyer before you bid">
        Most tenders take written questions before the pre-bid meeting, in a table: serial number, clause, page, the clause as written and the
        clarification you want. Every clause the reading marked unclear is drafted below as a question. Send them, then record the buyer&apos;s reply
        (from the minutes or a corrigendum). A reply on an unclear eligibility clause becomes the agreed reading. After the meeting buyers rarely answer new questions.
      </Help>
      <div className={m && m.days >= 0 && m.days <= 7 && (pb.counts.draft || pb.suggestions.length) ? "flag-warn" : "note"}>
        {m ? (
          m.days >= 0
            ? <><b>Pre-bid meeting {m.days === 0 ? "today" : m.days === 1 ? "tomorrow" : `in ${m.days} days`}</b> ({dayText(m.date)}{m.date.length > 10 ? ` ${m.date.slice(11, 16)}` : ""}). </>
            : <><b>The pre-bid meeting was on {dayText(m.date)}.</b> Record the replies from its minutes. </>
        ) : <><b>No pre-bid meeting date found in the tender.</b> Check its key dates; many buyers still take written questions until a set date. </>}
        {pb.counts.draft} draft, {pb.counts.sent} sent and waiting, {pb.counts.answered} answered.
      </div>
      {pb.suggestions.length > 0 && edit && (
        <div className="card">
          <h2>Unclear clauses not asked yet ({pb.suggestions.length})</h2>
          <ul className="pq-list">{pb.suggestions.map((s) => <Suggestion key={s.requirement_id} s={s} t={t} set={set} />)}</ul>
        </div>
      )}
      <div className="card">
        <div className="row spread">
          <h2>Queries ({shown.length})</h2>
          {shown.length > 0 && <a className="btn small" href={`/api/tenders/${t.id}/prebid.csv`} download>Download the query table (CSV)</a>}
        </div>
        {shown.length ? <ul className="pq-list">{shown.map((q) => <QueryRow key={q.id} n={pb.queries.indexOf(q) + 1} q={q} t={t} set={set} edit={edit} />)}</ul>
          : <Empty>No queries yet.{edit && pb.suggestions.length ? " Start from the unclear clauses above." : ""}</Empty>}
        {dropped.length > 0 && (
          <details className="more"><summary>Dropped ({dropped.length})</summary>
            <ul className="pq-list">{dropped.map((q) => <QueryRow key={q.id} n={pb.queries.indexOf(q) + 1} q={q} t={t} set={set} edit={edit} />)}</ul>
          </details>
        )}
      </div>
      {edit && (
        <details className="card more">
          <summary>Ask about another clause</summary>
          <form onSubmit={add} style={{ marginTop: ".6rem" }}>
            <div className="row">
              <div className="field" style={{ maxWidth: 140 }}><label htmlFor="pq-s">Clause no.</label><input id="pq-s" value={f.section} onChange={(e) => setF({ ...f, section: e.target.value })} placeholder="6.4" /></div>
              <div className="field" style={{ maxWidth: 110 }}><label htmlFor="pq-p">Page</label><input id="pq-p" type="number" min="1" value={f.page} onChange={(e) => setF({ ...f, page: e.target.value })} /></div>
            </div>
            <div className="field"><label htmlFor="pq-c">Clause as written (copy from the tender)</label><textarea id="pq-c" rows={2} required value={f.clause} onChange={(e) => setF({ ...f, clause: e.target.value })} /></div>
            <div className="field"><label htmlFor="pq-q">Your question</label><textarea id="pq-q" rows={3} required minLength={10} value={f.question} onChange={(e) => setF({ ...f, question: e.target.value })} /></div>
            <button className="primary" disabled={a.busy}>Add query</button>
            <p className="err" role="alert">{a.error}</p>
          </form>
        </details>
      )}
    </>
  );
}

/* ---------- sharing ---------- */

export function Sharing({ t, set }: P) {
  const [users, setUsers] = useState<User[]>([]);
  const a = useAction();
  useEffect(() => { api.get<User[]>("/users").then(setUsers).catch(() => {}); }, []);
  const consultants = users.filter((u) => u.role === "consultant" && u.active);
  const active = (t.shared_with ?? []).filter((s) => !s.revoked_at);
  return (
    <div className="card">
      <h2>External consultants on this tender</h2>
      <p className="small muted">A consultant sees only the tenders shared with them: requirements, tasks and changes. Never prices, documents, contracts or money.</p>
      {active.length ? <ul className="timeline">{active.map((s) => (
        <li key={s.user_id} className="row spread">{s.name} <span className="small muted">since {when(s.granted_at)}</span>
          <button className="small danger" onClick={() => a.run(async () => set(await api.post<TenderDetail>(`/tenders/${t.id}/unshare`, { user_id: s.user_id })))}>Stop sharing</button></li>
      ))}</ul> : <p className="muted">Not shared with anyone.</p>}
      {consultants.filter((u) => !active.some((s) => s.user_id === u.id)).map((u) => (
        <button key={u.id} disabled={a.busy} onClick={() => a.run(async () => set(await api.post<TenderDetail>(`/tenders/${t.id}/share`, { user_id: u.id })))}>Share with {u.name}</button>
      ))}
      {consultants.length === 0 && <p className="small">Add a consultant in <Link href="/team">Team</Link> first.</p>}
      <p className="err" role="alert">{a.error}</p>
    </div>
  );
}
