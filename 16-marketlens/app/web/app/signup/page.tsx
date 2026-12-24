"use client";
import Link from "next/link";
import { useState } from "react";
import { api } from "@/lib/api";
import { useAction } from "@/lib/shell";

export default function Signup() {
  const [f, setF] = useState({ name: "", email: "", password: "", data_mode: "live" });
  const a = useAction();
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement>) => setF({ ...f, [k]: e.target.value });
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    a.run(async () => {
      await api.post("/auth/signup", f);
      location.href = "/";
    });
  };
  return (
    <form className="auth card" onSubmit={submit}>
      <h1>Create your MarketLens account</h1>
      <p className="lead small">Your data is private to your account. Nothing here can place a real trade.</p>
      <div className="field"><label htmlFor="n">Your name</label><input id="n" required value={f.name} onChange={set("name")} /></div>
      <div className="field"><label htmlFor="e">Email</label><input id="e" type="email" autoComplete="username" required value={f.email} onChange={set("email")} /></div>
      <div className="field"><label htmlFor="p">Password (at least 10 characters)</label><input id="p" type="password" autoComplete="new-password" required minLength={10} value={f.password} onChange={set("password")} /></div>
      <fieldset>
        <legend>Prices</legend>
        <label className="row"><input type="radio" name="dm" style={{ width: "auto" }} checked={f.data_mode === "live"} onChange={() => setF({ ...f, data_mode: "live" })} /> Delayed real prices (free, from Yahoo Finance; SAMPLE when unavailable)</label>
        <label className="row"><input type="radio" name="dm" style={{ width: "auto" }} checked={f.data_mode === "sample"} onChange={() => setF({ ...f, data_mode: "sample" })} /> SAMPLE prices only (generated, for trying things out)</label>
      </fieldset>
      <button className="primary" disabled={a.busy}>{a.busy ? "Creating…" : "Create account"}</button>
      <p className="err" role="alert">{a.error}</p>
      <p className="small muted">Have an account? <Link href="/login">Sign in</Link></p>
    </form>
  );
}
