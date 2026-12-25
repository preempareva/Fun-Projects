// Small client for the OpsPilot API. Every call is same-origin; the session lives in an httpOnly cookie.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { "X-OpsPilot": "1" } };
  if (body instanceof FormData) init.body = body;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, "OFFLINE", "Cannot reach OpsPilot. Check your connection and try again.");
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
  put: <T>(p: string, b: unknown) => call<T>("PUT", p, b),
  patch: <T>(p: string, b: unknown) => call<T>("PATCH", p, b),
};

export type Me = {
  user: { id: number; name: string; role: string };
  company: { id: number; name: string; city: string; approval_limit: string; price_tolerance_pct: string };
  can: string[];
};
export type Exc = {
  id: number; code: string; severity: "high" | "medium" | "low"; title: string; detail: string;
  ref_type: string; ref_id: number | null; data: Record<string, unknown> | null; status: string;
  resolved_by: string | null; resolution_note: string; created_at: string;
};
export type OrderSummary = {
  id: number; number: string; customer_id: number; customer: string; po_number: string; status: string;
  due_date: string | null; total: string; total_text: string; certainty: string; created_at: string;
  late?: boolean; due_soon?: boolean;
};
export type BriefLine = { sev: "high" | "medium" | "low" | "ok"; text: string; href: string };
export type SetupStep = { key: string; label: string; done: boolean; href: string };
export type SearchHit = { type: "order" | "customer" | "product" | "document"; id: number; label: string; sub: string; href: string };
export type ReorderRow = {
  product_id: number; code: string; name: string; unit: string; supplier: string; available: string; waiting: string;
  reorder_level: string; projected: string; suggest: string; status: "buy" | "covered"; orders: string[];
};
export type OrderLine = { position: number; product_id: number | null; code: string | null; name: string; text: string; qty: string; price: string; amount: string };
export type OrderDetail = OrderSummary & {
  po_date: string | null; channel: string; source: string; document_id: number | null; notes: string; version: number;
  approved: boolean; over_limit: boolean; hold_from: string | null; lines: OrderLine[];
  events: { from: string | null; to: string; by: string; note: string; at: string }[]; exceptions: Exc[]; next: string[];
};
export type Product = {
  id: number; code: string; name: string; unit: string; price: string; cost: string | null; reorder_level: string; blocked: string;
  supplier: string; on_hand?: string; reserved?: string; available?: string; low?: boolean;
};
export type Customer = { id: number; name: string; gstin: string | null; city: string; phone: string; credit_days: number; aliases: string[] };
export type Field<T> = { value: T; conf: number; source: string };
export type Extraction = {
  method: string; overall: number; needs_review: boolean; ai_note?: string;
  customer: Field<number | null>; po_number: Field<string>; po_date: Field<string>; due: Field<string>;
  lines: { raw: string; text: string; product: Field<number | null>; qty: Field<number>; price: Field<number | null> }[];
  flags: { code: string; text: string }[];
};
export type Doc = {
  id: number; number: string; name: string; kind: string; status: string; order_id: number | null; size_bytes: number;
  created_at: string; overall: number | null; method: string | null; flags: number;
  text?: string; extraction?: Extraction | null; has_file?: boolean; content_type?: string; exceptions?: Exc[];
};

export const statusClass = (s: string) => "st-" + s.toLowerCase().replace(/\s+/g, "-");
export const confClass = (c: number) => (c >= 0.85 ? "ok" : c >= 0.6 ? "mid" : "low");
export const when = (iso: string) => new Date(iso).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
/** "2026-12-24" as "24 Dec 2026", read as a calendar day (no time-zone shift). */
export const day = (iso: string | null | undefined) => {
  if (!iso) return "";
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" });
};
export const inr =(v: string | number | null | undefined) =>
  v == null || v === "" ? "" : "₹" + Number(v).toLocaleString("en-IN", { maximumFractionDigits: 2 });
export const qty = (v: string | number | null | undefined) => (v == null || v === "" ? "" : Number(v).toLocaleString("en-IN"));
