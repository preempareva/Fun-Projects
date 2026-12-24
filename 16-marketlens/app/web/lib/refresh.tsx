"use client";
import { useState } from "react";
import { api } from "./api";

type JobState = { status: string; last_error: string; result: { results: { symbol: string; ok: boolean; status: string; message?: string }[] } | null };

/** Queues a price refresh and follows it until done. Symbols are fetched one at a time, politely. */
export function RefreshPrices({ symbols, onDone, label = "Get latest prices" }: { symbols?: string[]; onDone: () => void; label?: string }) {
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true);
    setMsg("Fetching delayed prices, one stock at a time…");
    try {
      const j = await api.post<{ job_id: number }>("/data/refresh", { symbols: symbols ?? null });
      for (let i = 0; i < 90; i++) {
        await new Promise((r) => setTimeout(r, 1500));
        const s = await api.get<JobState>(`/jobs/${j.job_id}`);
        if (s.status === "done" && s.result) {
          const ok = s.result.results.filter((r) => r.ok).length;
          const bad = s.result.results.filter((r) => !r.ok);
          setMsg(`${ok} of ${s.result.results.length} updated.` + (bad.length ? ` Not available: ${bad.map((b) => b.symbol).join(", ")} (${bad[0].message}); those show SAMPLE.` : ""));
          onDone();
          return;
        }
        if (s.status === "failed") { setMsg("Refresh failed: " + s.last_error); return; }
      }
      setMsg("Still working in the background. Reload the page in a minute.");
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <span className="row">
      <button onClick={go} disabled={busy}>{busy ? "Fetching…" : label}</button>
      {msg ? <span className="small muted" role="status">{msg}</span> : null}
    </span>
  );
}
