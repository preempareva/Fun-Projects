// Small client for the MarketLens API. Every call is same-origin; the session lives in an httpOnly cookie.

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) {
    super(message);
  }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const init: RequestInit = { method, credentials: "same-origin", headers: { "X-MarketLens": "1" } };
  if (body !== undefined) {
    init.body = JSON.stringify(body);
    (init.headers as Record<string, string>)["Content-Type"] = "application/json";
  }
  let res: Response;
  try {
    res = await fetch(`/api${path}`, init);
  } catch {
    throw new ApiError(0, "OFFLINE", "Cannot reach MarketLens. Check your connection and try again.");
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
  del: <T>(p: string) => call<T>("DELETE", p),
};

/** Where a price came from. Shown next to every number that depends on it. */
export type DataMeta = { source: "csv" | "yahoo" | "sample"; label: string; sample: boolean; stale: boolean; note: string; last_day: string | null; fetched_at: string | null };
export type Settings = { capital: number; risk_pct: number; start_cash: number; stock_limit_pct: number; sector_limit_pct: number; data_mode: "live" | "sample"; costs: Record<string, number> };
export type Me = { user: { id: number; name: string; email: string }; settings: Settings; provider: string; ai: boolean; disclaimer: string };
export type Instrument = { symbol: string; name: string; sector: string; kind: "stock" | "index" };
export type Quote = { symbol: string; name: string; sector: string; close: number | null; change_pct: number | null; day: string | null; data: DataMeta; note?: string;
  spark?: number[]; chg1m?: number | null; rsi14?: number | null; above_sma200?: number | null; trend?: Trend };
export type Signal = {
  id: string; symbol: string; rule_id: string; rule_version: number; name: string; kind: "setup" | "warning"; data_time: string; close: number;
  conditions: { text: string; met: boolean }[]; contrary: { rule: string; text: string; detail: string }[]; invalidation: string;
  risk: { stop?: number; stop_pct?: number; atr?: number; note: string }; limitations: string[]; evidence: { supporting: number; contrary: number };
};
export type ThesisCheck = { results: { text: string; status: string; detail: string; value?: number }[]; challenged: number; overdue: boolean; status: string };
export type Thesis = {
  id: number; symbol: string; title: string; bull: string; bear: string; review_date: string | null; state: string;
  assumptions: { text: string; metric?: string; op?: string; value?: number }[]; evidence: { d: string; text: string; stance: string }[]; check: ThesisCheck; data: DataMeta;
};
export type Order = {
  id: number; client_order_id: string; symbol: string; side: "buy" | "sell"; qty: number; order_type: string; limit_price: number | null; status: string;
  checks: { name: string; ok: boolean; detail: string }[]; reason: string; data_day: string | null; source: string; created_at: string | null; filled_at: string | null;
};
export type Paper = {
  cash: number; start_cash: number; equity: number; pnl: number; invested: number; kill_switch: boolean; kill_reason: string; simulated: string;
  positions: { symbol: string; qty: number; avg_price: number; price: number | null; value: number; pnl: number; data: DataMeta }[];
  orders: Order[]; fills: { id: number; symbol: string; side: string; qty: number; price: number; costs: number; d: string; basis: string }[];
  risk: { max_position_pct: number; max_exposure_pct: number; daily_loss_pct: number; stale_days: number };
};
export type Metrics = {
  total_return: number; cagr: number | null; years: number; max_drawdown: number; sharpe: number; volatility: number; trades: number; win_rate: number | null;
  profit_factor: number | null; no_losing_trades: boolean; avg_win: number | null; avg_loss: number | null; expectancy: number | null; exposure: number; end_value: number; costs_paid?: number;
};
export type Rules = { entry: string[]; exit: string[]; stop_loss_pct: number | null; take_profit_pct: number | null; position_pct: number; template?: string | null; params?: Record<string, number> };
export type StrategyView = {
  id: number; name: string; symbol: string; status: string; version: number; rules: Rules; plain: string; has_results: boolean; has_split: boolean; next: string[];
  headline?: { total_return: number; cagr: number | null; max_drawdown: number; trades: number }; verdict?: string;
  results?: {
    ran_at: string; capital: number; metrics: Metrics; trades: { signal_date: string; entry_date: string; entry_price: number; exit_date: string; exit_price: number; qty: number; pnl: number; return_pct: number; reason: string }[];
    trade_count: number; equity: { d: string; v: number }[]; hold: { metrics: Metrics; equity: { d: string; v: number }[] };
    split: { split_date: string; in_sample: Metrics; out_of_sample: Metrics; hold_in: Metrics; hold_out: Metrics; in_from: string; in_to: string; out_from: string; out_to: string };
    sensitivity: { row_param: string; col_param: string; cols: number[]; rows: ({ cells: ({ skip?: boolean; total_return?: number; max_drawdown?: number; trades?: number } & Record<string, number | boolean | undefined>)[] } & Record<string, unknown>)[]; positive: number; total: number } | null;
    pending_at_end: { side: string; date: string } | null; from: string; to: string; data: DataMeta; timing: string;
  } | null;
  versions?: { version: number; plain: string; created_at: string; headline: { total_return: number; max_drawdown: number; trades: number } | null }[];
  timing?: string;
};

const inrFmt = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 2, minimumFractionDigits: 2 });
const inr0 = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 });
/** Sign after rounding to dp decimals: -0.004 at 2 dp is 0, so nothing ever prints as "-0.00". */
export const signOf = (v: number | null | undefined, dp = 2) => (v == null || !isFinite(v) || Math.abs(v) < 0.5 * 10 ** -dp ? 0 : v > 0 ? 1 : -1);
/** Rupees. plus=true adds "+" to gains. Never prints "-₹0". */
export const inr = (v: number | null | undefined, dp = 2, plus = false) => {
  if (v == null || !isFinite(v)) return "-";
  const sg = signOf(v, dp);
  return (sg < 0 ? "-₹" : sg > 0 && plus ? "+₹" : "₹") + (dp ? inrFmt : inr0).format(sg === 0 ? 0 : Math.abs(v));
};
export const pct = (v: number | null | undefined, dp = 1, sign = true) => {
  if (v == null || !isFinite(v)) return "-";
  const sg = signOf(v * 100, dp);
  return (sign && sg > 0 ? "+" : "") + (sg === 0 ? 0 : v * 100).toFixed(dp) + "%";
};
export const num = (v: number | null | undefined, dp = 0) => (v == null || !isFinite(v) ? "-" : (signOf(v, dp) === 0 ? 0 : v).toLocaleString("en-IN", { maximumFractionDigits: dp, minimumFractionDigits: dp }));
export const day = (iso: string | null | undefined) => (iso ? new Date(iso.length === 10 ? iso + "T00:00:00" : iso).toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric" }) : "-");
/** Colour class for a value; dp is the precision it is shown at, so a value that prints as 0 gets no colour. */
export const tone = (v: number | null | undefined, dp = 2) => { const s = signOf(v, dp); return s > 0 ? "up" : s < 0 ? "down" : ""; };
export type Trend = { word: string; key: "up" | "down" | "side" | "none"; text: string };
export type Read = { key: string; title: string; tone: string; headline: string; text: string; why: string };
export const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
