"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/shell";

export default function Signup() {
  const [f, setF] = useState({ company: "", city: "", name: "", email: "", password: "" });
  const a = useAction();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      await api.post("/auth/signup", f);
      location.href = "/company";
    });
  };
  return (
    <form className="auth card" onSubmit={submit}>
      <h1>Create your TenderBridge account</h1>
      <p className="small muted">You become the owner. Add your team after signing in.</p>
      <div className="field"><label htmlFor="c">Company name</label><input id="c" required value={f.company} onChange={set("company")} /></div>
      <div className="field"><label htmlFor="city">City</label><input id="city" value={f.city} onChange={set("city")} /></div>
      <div className="field"><label htmlFor="n">Your name</label><input id="n" required value={f.name} onChange={set("name")} /></div>
      <div className="field"><label htmlFor="e">Email</label><input id="e" type="email" autoComplete="username" required value={f.email} onChange={set("email")} /></div>
      <div className="field"><label htmlFor="p">Password (10 characters or more)</label><input id="p" type="password" autoComplete="new-password" required minLength={10} value={f.password} onChange={set("password")} /></div>
      <button className="primary" disabled={a.busy}>{a.busy ? "Creating…" : "Create account"}</button>
      <p className="err" role="alert">{a.error}</p>
      <p className="small muted">Already have an account? <Link href="/login">Sign in</Link></p>
    </form>
  );
}
