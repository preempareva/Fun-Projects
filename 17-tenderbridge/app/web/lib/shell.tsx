"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { api, Me } from "./api";

type Shared = { me: Me; can: (a: string) => boolean; refresh: () => void; counts: Record<string, number> };
const Ctx = createContext<Shared | null>(null);
export const useMe = () => useContext(Ctx)!;

// [href, label, permission needed, badge key]
const NAV = [
  ["/", "Today", "", "high_risk"],
  ["/tenders", "Tenders", "", ""],
  ["/company", "Company & documents", "vault.view", "expired_documents"],
  ["/contracts", "Contracts", "contract.view", ""],
  ["/money", "Money", "money.view", ""],
  ["/insights", "Insights", "insights.view", ""],
  ["/team", "Team", "users.manage", ""],
  ["/audit", "Audit log", "audit.view", ""],
] as const;

export function Shell({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  const [me, setMe] = useState<Me | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [err, setErr] = useState("");
  const refresh = useCallback(() => {
    api.get<{ kpis: Record<string, number> }>("/today").then((t) => setCounts(t.kpis)).catch(() => {});
  }, []);
  useEffect(() => {
    api.get<Me>("/me").then(setMe).catch((e) => setErr(e.message));
  }, []);
  useEffect(refresh, [path, refresh]);
  if (!me) return <div className="auth card">{err || "Loading…"}</div>;
  // a page whose permission this role lacks gets a plain message, not a spinner waiting on a 403
  const locked = NAV.find(([href, , perm]) => href !== "/" && perm && path.startsWith(href) && !me.can.includes(perm));
  const logout = async () => {
    await api.post("/auth/logout");
    location.href = "/login";
  };
  return (
    <Ctx.Provider value={{ me, can: (a) => me.can.includes(a), refresh, counts }}>
      <header className="top">
        <div className="brand"><span aria-hidden>▲</span> TenderBridge <span className="muted small">· {me.company.name}</span></div>
        <div className="row">
          <span className="who small muted">{me.user.name} ({me.user.role_label})</span>
          <button onClick={logout}>Sign out</button>
        </div>
      </header>
      <div className="shell">
        <nav className="side" aria-label="Main">
          {NAV.filter(([, , perm]) => !perm || me.can.includes(perm)).map(([href, label, , key]) => {
            const active = href === "/" ? path === "/" : path.startsWith(href);
            const n = key ? counts[key] : 0;
            return (
              <Link key={href} href={href} className={active ? "active" : ""} aria-current={active ? "page" : undefined}>
                {label} {n ? <b>{n}</b> : null}
              </Link>
            );
          })}
        </nav>
        <main className="main">
          {locked ? <NoAccess what={locked[1]} /> : children}
          <p className="disclaimer small muted">
            TenderBridge helps you prepare and track bids. It does not guarantee a win, is not legal advice, and never submits or signs anything for you:
            you submit on the buyer&apos;s portal and record the result here.
          </p>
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

/** A short "what is this page for" card, folded once read. */
export function Help({ id, title, children }: { id: string; title: string; children: React.ReactNode }) {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    setOpen(localStorage.getItem("tb.help." + id) !== "closed");
  }, [id]);
  return (
    <details className="help" open={open} onToggle={(e) => {
      const now = e.currentTarget.open;
      localStorage.setItem("tb.help." + id, now ? "open" : "closed");
      setOpen(now);
    }}>
      <summary>{title}</summary>
      <div className="small">{children}</div>
    </details>
  );
}

export function Risk({ level, why }: { level: string; why?: string }) {
  return <span className={"risk risk-" + level} title={why}>{level === "high" ? "High risk" : level === "medium" ? "Watch" : "On track"}{why ? `: ${why}` : ""}</span>;
}

export function NoAccess({ what }: { what: string }) {
  return <div className="card"><h2>You don&apos;t have access to {what}</h2><p className="muted">Your role cannot open this page. Ask the owner if you need it.</p></div>;
}

/** What a page shows while loading, or the error (403 included) instead of an endless "Loading…". */
export function LoadState({ err }: { err: string }) {
  return err ? <div className="card"><p className="err">{err}</p></div> : <p className="muted">Loading…</p>;
}

export function Empty({ children }: { children: React.ReactNode }) {
  return <div className="empty">{children}</div>;
}
