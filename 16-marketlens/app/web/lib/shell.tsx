"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, Me } from "./api";

type Shared = { me: Me; reload: () => void };
const Ctx = createContext<Shared | null>(null);
export const useMe = () => useContext(Ctx)!;

const NAV: [string, [string, string][]][] = [
  ["Invest", [["/", "Today"], ["/watchlist", "Watchlist & alerts"], ["/research", "Research"], ["/portfolio", "Portfolio"], ["/screener", "Screener"]]],
  ["Practise", [["/plan", "Plan a trade"], ["/strategies", "Strategy lab"], ["/paper", "Paper trading"], ["/journal", "Journal"]]],
  ["More", [["/ask", "Ask"], ["/settings", "Settings & data"]]],
];

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [err, setErr] = useState("");
  const reload = useCallback(() => { api.get<Me>("/me").then(setMe).catch((e) => setErr(e.message)); }, []);
  useEffect(reload, [reload]);
  if (!me) return <div className="auth card">{err || "Loading…"}</div>;
  const logout = async () => {
    await api.post("/auth/logout");
    location.href = "/login";
  };
  return (
    <Ctx.Provider value={{ me, reload }}>
      <header className="top">
        <Link href="/" className="brand"><span aria-hidden>◎</span> MarketLens</Link>
        <div className="row">
          {me.settings.data_mode === "sample" ? <span className="tag tag-sample" title="Prices are generated, not real. Switch to live prices in Settings & data.">SAMPLE DATA</span>
            : <span className="tag tag-live" title="Daily closes from Yahoo Finance: free, unofficial and delayed. Falls back to SAMPLE per stock when unavailable.">Delayed prices</span>}
          <span className="who small muted">{me.user.name}</span>
          <button onClick={logout}>Sign out</button>
        </div>
      </header>
      <div className="shell">
        <nav className="side" aria-label="Main">
          {NAV.map(([group, items]) => (
            <div key={group} className="navgroup">
              <span className="navhead">{group}</span>
              {items.map(([href, label]) => {
                const active = href === "/" ? path === "/" : path.startsWith(href);
                return <Link key={href} href={href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>{label}</Link>;
              })}
            </div>
          ))}
        </nav>
        <main className="main">
          {children}
          <p className="disclaimer">{me.disclaimer}</p>
        </main>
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

/** Loads one API path and gives back data, error and a reload function. */
export function useLoad<T>(path: string | null) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(() => {
    if (!path) return;
    api.get<T>(path).then((d) => { setData(d); setError(""); }).catch((e) => setError(e.message));
  }, [path]);
  useEffect(load, [load]);
  return { data, error, load, setData };
}
