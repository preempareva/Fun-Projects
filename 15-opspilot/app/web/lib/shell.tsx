"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, Me } from "./api";
import { QuickFind } from "./find";

type Shared = { me: Me; can: (a: string) => boolean; refresh: () => void; reloadMe: () => Promise<void>; counts: Record<string, number> };
const Ctx = createContext<Shared | null>(null);
export const useMe = () => useContext(Ctx)!;

const NAV = [
  ["/", "Today", ""],
  ["/inbox", "Inbox", "documents_waiting"],
  ["/orders", "Orders", "needs_review"],
  ["/exceptions", "Exceptions", "high"],
  ["/stock", "Stock", "to_buy"],
  ["/customers", "Customers", ""],
  ["/audit", "Audit log", ""],
  ["/settings", "Settings", ""],
] as const;
const BADGE: Record<string, string> = {
  documents_waiting: "documents to check", needs_review: "orders need review", high: "high-priority exceptions", to_buy: "products to buy",
};

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [err, setErr] = useState("");
  const refresh = useCallback(() => {
    api.get<{ kpis: Record<string, number> }>("/today").then((t) => setCounts(t.kpis)).catch(() => {});
  }, []);
  const reloadMe = useCallback(() => api.get<Me>("/me").then(setMe).catch((e) => setErr(e.message)), []);
  useEffect(() => { reloadMe(); }, [reloadMe]);
  // badge counts: once on load and again on every page change
  useEffect(refresh, [path, refresh]);
  if (!me) return (
    <div className="auth card" role={err ? "alert" : "status"}>
      {err ? <><p>{err}</p><button onClick={() => location.reload()}>Try again</button></> : "Loading…"}
    </div>
  );
  const logout = async () => {
    await api.post("/auth/logout");
    location.href = "/login";
  };
  return (
    <Ctx.Provider value={{ me, can: (a) => me.can.includes(a), refresh, reloadMe, counts }}>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <div className="brand" title={me.company.name}><span aria-hidden="true">◆</span> OpsPilot <span className="muted small">· {me.company.name}</span></div>
        <div className="row">
          <QuickFind />
          <span className="who small muted">{me.user.name} ({me.user.role})</span>
          <button onClick={logout}>Sign out</button>
        </div>
      </header>
      <div className="shell">
        <nav className="side" aria-label="Main">
          {NAV.filter(([href]) => href !== "/audit" || me.can.includes("audit.view")).map(([href, label, key]) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            const n = key ? counts[key] : 0;
            return (
              <Link key={href} href={href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
                {label} {n ? <b title={`${n} ${BADGE[key]}`}><span aria-hidden="true">{n}</span><span className="sr-only">, {n} {BADGE[key]}</span></b> : null}
              </Link>
            );
          })}
        </nav>
        <main className="main" id="main" tabIndex={-1}>{children}</main>
      </div>
    </Ctx.Provider>
  );
}

/** Runs an action, shows its error, and stops double clicks. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const run = async <T,>(fn: () => Promise<T>): Promise<T | undefined> => {
    setBusy(true);
    setError("");
    try {
      return await fn();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}
