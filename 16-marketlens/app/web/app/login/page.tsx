"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/shell";

type Demo = { available: boolean; email?: string; password?: string };

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [demo, setDemo] = useState<Demo | null>(null);
  const a = useAction();
  useEffect(() => { api.get<Demo>("/auth/demo").then(setDemo).catch(() => setDemo(null)); }, []);
  const signIn = (e: string, p: string) => a.run(async () => {
    await api.post("/auth/login", { email: e, password: p });
    location.href = "/";
  });
  const submit = (e: React.FormEvent) => { e.preventDefault(); signIn(email, password); };
  return (
    <form className="auth card" onSubmit={submit}>
      <h1><span style={{ color: "var(--accent)" }} aria-hidden="true">◎</span> Sign in to MarketLens</h1>
      <p className="lead small">Research Indian shares and practise on paper. Not investment advice.</p>
      <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div className="field"><label htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      <button className="primary" disabled={a.busy}>{a.busy ? "Signing in…" : "Sign in"}</button>
      <p className="err" role="alert">{a.error}</p>
      <p className="small muted">New here? <Link href="/signup">Create an account</Link></p>
      {demo?.available && demo.email && demo.password ? (
        <div className="note small" style={{ marginTop: ".8rem", marginBottom: 0 }}>
          <b>Just looking?</b> A demo account with a made-up portfolio is set up on this server. Its prices and results are SAMPLE (not real).
          <div style={{ marginTop: ".5rem" }}><button type="button" disabled={a.busy} onClick={() => signIn(demo.email!, demo.password!)}>Open the demo account</button></div>
        </div>
      ) : null}
    </form>
  );
}
