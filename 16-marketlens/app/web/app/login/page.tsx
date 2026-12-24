"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/shell";

export default function Login() {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const a = useAction();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      await api.post("/auth/login", { email, password });
      location.href = "/";
    });
  };
  return (
    <form className="auth card" onSubmit={submit}>
      <h1><span style={{ color: "var(--accent)" }}>◎</span> Sign in to MarketLens</h1>
      <p className="lead small">Research Indian shares and practise on paper. Not investment advice.</p>
      <div className="field"><label htmlFor="email">Email</label><input id="email" type="email" autoComplete="username" required value={email} onChange={(e) => setEmail(e.target.value)} /></div>
      <div className="field"><label htmlFor="pw">Password</label><input id="pw" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} /></div>
      <button className="primary" disabled={a.busy}>{a.busy ? "Signing in…" : "Sign in"}</button>
      <p className="err" role="alert">{a.error}</p>
      <p className="small muted">New here? <Link href="/signup">Create an account</Link></p>
    </form>
  );
}
