"use client";

import { useState, type FormEvent } from "react";
import { api, errorMessage, json } from "@/lib/frontend";
import { textField } from "@/lib/round-frontend";
import type { DashboardDestination } from "@/lib/team-dashboard";
import { EventNav } from "../event-nav";

export function TeamSignInForm({ busy, onSubmit }: {
  busy: boolean;
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
}) {
  return <form className="panel stack staff-login" onSubmit={onSubmit} aria-busy={busy}>
    <h2>Sign in to your team</h2>
    <label className="field">Team name<input name="name" required maxLength={120} /></label>
    <label className="field">Private team code<input name="code" required type="password" placeholder="ABC123" autoComplete="off" /></label>
    <p>Use the team name and private code from the leader’s registration email.</p>
    <button className="button" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
  </form>;
}

export async function signInTeam(form: FormData) {
  await api("round/login", json({ name: textField(form, "name"), code: textField(form, "code") }));
}

export default function TeamSignIn({ destination }: { destination: DashboardDestination }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await signInTeam(new FormData(event.currentTarget));
      window.location.replace(destination);
    } catch (failure) {
      setError(errorMessage(failure));
      setBusy(false);
    }
  }

  return <><EventNav /><div className="scene"><main className="subpage stack">
    <header className="page-heading"><h1 className="stone-title">Team sign-in</h1></header>
    {error && <p className="notice error" role="alert">{error}</p>}
    <TeamSignInForm busy={busy} onSubmit={submit} />
  </main></div></>;
}
