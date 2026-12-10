"use client";

import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { browserSupabase } from "@/lib/browser-supabase";
import { api, errorMessage } from "@/lib/frontend";
import { EventNav } from "../event";
import { EntryDesk, FinanceQueue, type StaffApi } from "./operations";
import { Organizer } from "./organizer";
import { RoundControls } from "./round-controls";
import { JudgeDesk } from "./judge-desk";
import { RoundReviewDesk } from "./round-review-desk";
import { AnnouncementPreview } from "./announcement-preview";
import { PortalNavigation } from "../portal-navigation";

type Role = "admin" | "finance" | "entry" | "judge";

type StaffView = "dashboard" | "registrations" | "payments" | "reviews" | "announcements" | "results" | "judge" | "evaluation";
const pageTitles: Record<StaffView, string> = {
  dashboard: "Hackathon control centre", registrations: "Registration records", payments: "Payment verification",
  reviews: "Round 1 evaluations", announcements: "Announcements", results: "Judging scoreboard",
  judge: "Judge workspace", evaluation: "Team evaluation",
};
const staffNavigation = [
  ["/staff", "Control centre"], ["/staff/registrations", "Registrations"],
  ["/staff/reviews", "Round 1 evaluations"], ["/staff/payments", "Payment verification"],
  ["/staff/check-in", "Check-in"], ["/staff/announcements", "Announcements"],
  ["/staff/results", "Judging scoreboard"],
] as const;
const judgeNavigation = [["/judge", "Judge workspace"], ["/judge/evaluation", "Team evaluation"]] as const;

export default function StaffPortal({ entry = false, view = "dashboard" }: { entry?: boolean; view?: StaffView }) {
  const [client, setClient] = useState<SupabaseClient>();
  const [session, setSession] = useState<Session | null>();
  const [role, setRole] = useState<Role>();
  const [reviewRevision, setReviewRevision] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const browser = browserSupabase();
      setClient(browser);
      const { data } = browser.auth.onAuthStateChange((_event, next) => setSession(next));
      return () => data.subscription.unsubscribe();
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }, []);

  const token = session?.access_token;
  const request: StaffApi = useCallback(<T,>(path: string, init?: RequestInit) => {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", "Bearer " + token);
    return api<T>(path.startsWith("round/") ? path : "staff/" + path, { ...init, headers });
  }, [token]);

  useEffect(() => {
    if (!token) { setRole(undefined); return; }
    let active = true;
    setError("");
    void request<{ role: Role }>("session").then(({ role }) => { if (active) setRole(role); })
      .catch((failure) => { if (active) { setRole(undefined); setError(errorMessage(failure)); } });
    return () => { active = false; };
  }, [request, token]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || busy) return;
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const { error } = await client.auth.signInWithPassword({
        email: String(form.get("email")).trim(), password: String(form.get("password")),
      });
      if (error) throw error;
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function signOut() {
    setError("");
    try {
      const result = await client?.auth.signOut({ scope: "local" });
      if (result?.error) throw result.error;
    } catch (failure) {
      setError(errorMessage(failure));
    }
  }

  const isJudgePage = view === "judge" || view === "evaluation";
  const isDashboard = !entry && view === "dashboard";
  const requireRole = entry ? "entry" : isJudgePage ? "judge" : view === "payments" ? "finance" : "admin";
  const allowed = role === requireRole || (role === "admin" && !isJudgePage) || (Boolean(role) && isDashboard);
  const current = entry ? "/staff/check-in" : isJudgePage ? view === "judge" ? "/judge" : "/judge/evaluation"
    : isDashboard ? "/staff" : "/staff/" + view;
  const items = role === "admin" ? staffNavigation
    : role === "judge" ? judgeNavigation
    : staffNavigation.filter(([href]) => href === "/staff" || href === (role === "finance" ? "/staff/payments" : "/staff/check-in"));

  return <><EventNav /><div className={"scene " + (entry ? "check-in-scene" : "staff-scene")}>
    <main className="subpage staff-live stack">
      <header className="page-heading"><h1 className="stone-title">{entry ? "Hackathon check-in" : pageTitles[view]}</h1></header>
      {error && <p className="notice error" role="alert">{error}</p>}
      {session === undefined && !error && <p className="notice" role="status">Loading staff sign-in…</p>}
      {session === null && <form className="panel stack staff-login" onSubmit={signIn}>
        <h2>{isJudgePage ? "Judge sign-in" : "Staff sign-in"}</h2>
        <label className="field">Email<input name="email" type="email" autoComplete="username" required /></label>
        <label className="field">Password<input name="password" type="password" autoComplete="current-password" required /></label>
        <button className="button" disabled={busy}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>}
      {session && !role && !error && <p className="notice" role="status">Checking staff access?</p>}
      {session && <div className="portal-layout">
        <PortalNavigation items={role ? items : []} current={current} label="Staff tools">
          <button className="button secondary compact" type="button" onClick={() => void signOut()}>Sign out</button>
        </PortalNavigation>
        <div className="stack">
          {role && <p className="notice">Signed in as {role}</p>}
          {role && !allowed && <p className="notice error">Your role does not have access to this page.</p>}
          {allowed && (entry || (isDashboard && role === "entry")) && <EntryDesk request={request} />}
          {allowed && role === "admin" && (isDashboard || view === "registrations") &&
            <Organizer request={request} token={token ?? ""} reviewRevision={reviewRevision} recordsOnly={view === "registrations"} />}
          {allowed && role === "admin" && isDashboard && <RoundControls request={request} />}
          {allowed && role === "admin" && view === "reviews" && <RoundReviewDesk request={request} />}
          {allowed && role === "admin" && view === "results" && <RoundControls request={request} scoresOnly />}
          {allowed && role === "admin" && view === "announcements" && <AnnouncementPreview />}
          {allowed && role === "judge" && <JudgeDesk request={request} />}
          {allowed && !entry && (isDashboard || view === "payments") && (role === "admin" || role === "finance") &&
            <FinanceQueue request={request} onReview={() => setReviewRevision(current => current + 1)} />}
        </div>
      </div>}
    </main>
  </div></>;
}
