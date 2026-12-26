// Small client for the TenderBridge API. Every call is same-origin; the session lives in an httpOnly cookie.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { "X-TenderBridge": "1" } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, "OFFLINE", "Cannot reach TenderBridge. Check your connection and try again.");
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) {
    const e = data?.error ?? {};
    if (res.status === 401 && typeof window !== "undefined" && !location.pathname.startsWith("/login") && !location.pathname.startsWith("/signup")) {
      location.href = "/login";
    }
    throw new ApiError(res.status, e.code ?? "ERROR", e.message ?? `Request failed (${res.status})`, e.details);
  }
  return data as T;
}

export const api = {
  get: <T>(p: string) => call<T>("GET", p),
  post: <T>(p: string, b?: unknown) => call<T>("POST", p, b ?? {}),
  patch: <T>(p: string, b: unknown) => call<T>("PATCH", p, b),
};

export type Me = {
  user: { id: number; name: string; role: string; role_label: string };
  company: { id: number; name: string; city: string; owner_approval_above: number; review_confidence: number; expiring_days: number };
  can: string[];
  today: string;
};
export type Next = { text: string; who: string; risk: "low" | "medium" | "high"; why: string; days_left: number | null };
export type TenderSummary = {
  id: number; number: string; title: string; buyer: string; channel: string; stage: string; deadline: string; owner: string; next: Next; flags: number;
  score?: { score: number | null; band: "good" | "warn" | "bad" | "unknown"; summary: string } | null;
};
export type BidScore = {
  // score is null when too little of the tender was read to score it honestly
  score: number | null; band: "good" | "warn" | "bad" | "unknown"; label: string; summary: string; weak: string[];
  factors: { key: string; label: string; max: number; points: number; note: string }[];
};
export type Deposit = {
  kind: "emd" | "pbg"; ref: number; title: string; buyer: string; label: string; amount: number; state: string; action: string; days: number;
  returned: boolean; overdue: boolean; release: string | null;
};
export type Deposits = { rows: Deposit[]; locked: number; refund_due: number; chase: number };
export type Requirement = {
  id: number; key: string; category: string; label: string; value: unknown; display: string; clause: string; page: number | null; section: string;
  confidence: number; method: string; status: string; mandatory: boolean; ambiguous: string; ambiguous_note: string; risk: string; doc_type: string;
  original: { display: string } | null; note: string; reviewed_by: string; version: number;
};
export type Evidence = { document_id: number; title: string; v: number; status: { code: string; label: string }; by: string; at: string };
export type Task = {
  id: number; req_key: string; title: string; owner_id: number | null; owner: string; due: string | null; status: string; needs_evidence: boolean;
  doc_type: string; doc_label: string; history: { at: string; from: string; to: string; by: string; note: string }[]; evidence: Evidence[]; moves: string[];
};
export type EligItem = { requirement_id: number; key: string; label: string; clause: string; page: number | null; section: string; result: string; why: string; hard: boolean; blocking: boolean; document_id?: number | null };
export type Change = { key: string; label: string; type: string; old: string; new: string; old_clause: string; new_clause: string; page?: number | null };
export type Sheet = {
  material: number; freight: number; other_costs: number; emd_cost: number; cost: number; price_ex: number; gst: number; quote: number; margin: number;
  scenarios: { label: string; price_ex: number; quote: number; margin_pct: number }[]; unverified: number[]; assumptions: number[];
};
export type ReadyItem = { key: string; state: "ok" | "warn" | "bad"; label: string; detail: string; next: string; tab: string };
export type ReadyCheck = {
  items: ReadyItem[]; left: number; days_left: number | null; summary: string;
  tasks: { total: number; done: number; approved: number; stuck: number; waiting: number };
};
export type PricingRisks = {
  approval: { state: "none" | "informal" | "formal" | "stale"; quote: number; approved: number | null; stale: boolean; diff: number; text: string; approval_id?: number };
  ld: { cap_pct: number | null; rate_pct: number | null; per: string; base: number; worst: number | null; per_week: number | null; margin: number;
    margin_left: number | null; weeks_to_cap: number | null; weeks_to_wipe: number | null } | null;
  emd: { mode: string; amount: number; cost: number; tender_emd: number | null; exempt_likely: boolean; mismatch: boolean; note: string };
  pbg: { pct: number; amount: number; months: number; fee: number } | null;
  sensitivity: string;
};
export type Decision = { choice: string; rationale: string; by: string; at: string; override: string; effort_hours: number };
export type TenderDetail = Omit<TenderSummary, "flags"> & {
  flags: { code: string; text: string }[];
  ref: string; source_url: string; received_at: string; owner_id: number; decision: Decision | null;
  signoff: { by: string; at: string } | null; outcome: { result: string; reason: string } | null; price_stale: string;
  versions: { id: number; v: number; kind: string; file_name: string; sha256: string; status: string; method: string | null; ai_note: string | null; error: string | null; created_at: string }[];
  requirements: Requirement[];
  amendments: { version: number; changes: Change[]; reopened: number[]; acknowledged_by: string | null; acknowledged_at: string | null }[];
  tasks: Task[];
  eligibility: {
    verdict: string; level: string; items: EligItem[]; hard: number; gaps: number; review: number; risks: { label: string; risk: string }[];
    summary: string; blocks: Record<string, { count: number; text: string }>;
  } | null;
  pricing?: {
    settings: Record<string, number | string>; sheet: Sheet; needs: string; approval_id: number | null;
    lines: { id: number; item: string; qty: number; unit_cost: number; basis: string; basis_label: string; supplier: string; quote_ref: string }[];
    approvals: { id: number; quote: number; channel: string; formal: boolean; by: string; role: string; recorded_by: string; note: string; at: string }[];
    risks: PricingRisks;
  };
  readiness?: { ready: boolean; blocking: number; items: { ok: boolean; label: string; detail: string; blocking: boolean }[] };
  ready_check?: ReadyCheck | null;
  submissions?: { id: number; status: string; portal_ref: string; error: string; by: string; at: string }[];
  shared_with?: { user_id: number; name: string; granted_at: string; revoked_at: string | null }[];
  bid_score?: BidScore | null;
  prebid: Prebid;
};
export type PrebidQuery = {
  id: number; requirement_id: number | null; section: string; page: number | null; clause: string; question: string;
  status: "draft" | "sent" | "answered" | "dropped"; by: string; at: string; sent_on: string | null; sent_via: string;
  answer: string; answered_on: string | null; answered_by: string;
};
export type Prebid = {
  queries: PrebidQuery[];
  suggestions: { requirement_id: number; label: string; section: string; page: number | null; clause: string; why: string; question: string }[];
  meeting: { date: string; days: number; page: number | null; section: string } | null;
  counts: Record<PrebidQuery["status"], number>;
  status_labels: Record<PrebidQuery["status"], string>;
  can_send_letter: boolean;
};
export type User ={ id: number; name: string; email: string; role: string; role_label: string; active: boolean; revoked_at: string | null; revoked_reason: string };
export type NeedsYou = { severity: "high" | "medium" | "low"; title: string; detail: string; kind: string; ref: number; tab: string; why?: string };
export type TimelineItem = { date: string; time: string; kind: "bid" | "meeting" | "expiry" | "milestone" | "invoice" | "msme" | "deposit"; label: string; detail: string;
  ref_kind: string; ref: number; tab: string; days: number };
export type AgingStrip = { total: number; overdue: number; count: number; segs: { label: string; amount: number; pct: number; count: number; late: boolean }[] };
export type Blocker = { contract_id: number; invoice_id: number; invoice: string; balance: number; overdue_days: number; buyer: string; title: string; action: string };
export type Msme = {
  applies: boolean; why: string; past: number; interest?: number; bank_rate_pct?: number;
  rows: { contract_id: number; contract: string; buyer: string; invoice: string; invoice_id: number; balance: number; start: string; basis: string; written: boolean;
    limit: string; past: boolean; days_past: number; days_to: number; interest: number; inferred: boolean }[];
};
export type VaultDoc = {
  id: number; type: string; type_label: string; title: string; verified: boolean; status: { code: string; label: string }; versions: number;
  current: { v: number; file_name: string; issued_on: string | null; expires_on: string | null; sha256: string } | null;
};
export type Invoice = {
  id: number; number: string; invoice_date: string; due: string; amount: number; channel: string; channel_label: string; channel_ref: string; evidence: string;
  closed_reason: string | null; paid: number; deducted: number; balance: number; status: string; overdue_days: number;
  payments: { id: number; amount: number; tds: number; other: number; paid_on: string; mode: string; utr: string; note: string; by: string }[];
  contract?: string; buyer?: string; contract_id?: number; delivery_ids?: number[]; shipments?: number[];
};
export type ContractSummary = { id: number; number: string; title: string; buyer: string; value: number; base_value: number; starts_on: string; ends_on: string | null; tender_id: number | null; needs_review: boolean };
export type ContractDetail = ContractSummary & {
  differences: string[]; diff_ack: { by: string; note: string } | null; pbg_return?: { date: string; ref: string } | null;
  milestones: { id: number; title: string; kind: string; due: string; done_at: string | null; note: string; state: string }[];
  deliveries: { id: number; shipment: number; qty: number; dispatched_on: string; transport_doc: string; received_on: string | null; received_by: string; acceptance: string; acceptance_label: string; accepted_on: string | null; certificate: string; acceptance_note: string; follow_up: string }[];
  changes: { id: number; description: string; via: string; participants: string; value_change: number; days_change: number; status: string; decided_by: string | null }[];
  invoices?: Invoice[];
  summary: {
    value: number; base_value: number; ordered: number | null; delivered: number; accepted: number; delivered_pct: number | null; accepted_pct: number | null;
    pending: number; pending_value: number; pending_days: number; value_if_approved: number; pending_pct: number;
    invoiced?: number; received?: number; deducted?: number; outstanding?: number; shortfall?: number; not_invoiced?: number; collected_pct?: number;
  };
};
/** ₹32.9L, ₹2.1 crore: for sentences. Tables keep the full amount. */
export const shortInr = (n: number) => {
  const v = Math.abs(n || 0), s = n < 0 ? "-" : "", r1 = (x: number) => Math.round(x * 10) / 10;
  return v >= 1e7 ? `${s}₹${r1(v / 1e7)} crore` : v >= 1e5 ? `${s}₹${r1(v / 1e5)}L` : s + inr(v);
};
export type Aging = { buckets: Record<string, number>; rows: { invoice_id: number; invoice: string; contract_id: number; due: string; balance: number; bucket: string; days_late: number }[]; total: number };

export const when = (iso: string | null | undefined) =>
  iso ? new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) : "";
export const dayText = (iso: string | null | undefined) =>
  iso ? new Date(iso.slice(0, 10) + "T00:00:00").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "";
export const inr = (v: number | null | undefined) => (v == null ? "" : "₹" + Math.round(v).toLocaleString("en-IN"));
export const pct = (c: number) => Math.round(c * 100) + "%";
export const confClass = (c: number) => (c >= 0.85 ? "ok" : c >= 0.6 ? "mid" : "low");
export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
