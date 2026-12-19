"use client";

import { isAuthApiError, isAuthRetryableFetchError, type Session, type SupabaseClient } from "@supabase/supabase-js";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { browserSupabase } from "@/lib/browser-supabase";
import { api, errorMessage } from "@/lib/frontend";
import { EventNav } from "../event";
import type { StaffApi } from "./operations";
import { PortalNavigation } from "../portal-navigation";
import styles from "./staff-portal.module.css";

const loadingTool = () => <p role="status">Loading staff tools…</p>;
const EntryDesk = dynamic(() => import("./operations").then(module => module.EntryDesk), { loading: loadingTool });
const FinanceQueue = dynamic(() => import("./operations").then(module => module.FinanceQueue), { loading: loadingTool });
const Organizer = dynamic(() => import("./organizer").then(module => module.Organizer), { loading: loadingTool });
const RoundControls = dynamic(() => import("./round-controls").then(module => module.RoundControls), { loading: loadingTool });
const JudgeDesk = dynamic(() => import("./judge-desk").then(module => module.JudgeDesk), { loading: loadingTool });
const RoundReviewDesk = dynamic(() => import("./round-review-desk").then(module => module.RoundReviewDesk), { loading: loadingTool });
const AnnouncementPreview = dynamic(() => import("./announcement-preview").then(module => module.AnnouncementPreview), { loading: loadingTool });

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
const authUnavailable = "Staff sign-in cannot reach Supabase right now. Try again when the project is online.";
const staffRequestTimeout = 8000;

export default function StaffPortal({ entry = false, view = "dashboard" }: { entry?: boolean; view?: StaffView }) {
  const [client, setClient] = useState<SupabaseClient>();
  const [session, setSession] = useState<Session | null>();
  const [role, setRole] = useState<Role>();
  const [reviewRevision, setReviewRevision] = useState(0);
  const [accessCheck, setAccessCheck] = useState(0);
  const [busy, setBusy] = useState(false);
  const [passwordVisible, setPasswordVisible] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    try {
      const browser = browserSupabase();
      setClient(browser);
      const timer = window.setTimeout(() => {
        setSession(null);
        setError(authUnavailable);
      }, staffRequestTimeout);
      const { data } = browser.auth.onAuthStateChange((_event, next) => {
        window.clearTimeout(timer);
        setSession(next);
      });
      return () => {
        window.clearTimeout(timer);
        data.subscription.unsubscribe();
      };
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
    const controller = new AbortController();
    const timeout = AbortSignal.timeout(staffRequestTimeout);
    setRole(undefined);
    setError("");
    void request<{ role: Role }>("session", { signal: AbortSignal.any([controller.signal, timeout]) })
      .then(({ role }) => { if (!controller.signal.aborted) setRole(role); })
      .catch((failure) => {
        if (controller.signal.aborted) return;
        setRole(undefined);
        setError(timeout.aborted ? authUnavailable : errorMessage(failure));
      });
    return () => controller.abort();
  }, [request, token, accessCheck]);

  async function signIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!client || busy) return;
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const staffId = String(form.get("username") ?? "").trim().toLowerCase();
      if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(staffId) || staffId.length > 40) {
        throw new Error("Enter your staff login ID.");
      }
      const { error } = await client.auth.signInWithPassword({
        email: `${staffId}@staff.androforge.invalid`, password: String(form.get("password")),
      });
      if (error) throw error;
      setPasswordVisible(false);
    } catch (failure) {
      if (isAuthRetryableFetchError(failure)) setError(authUnavailable);
      else if (isAuthApiError(failure) && failure.code === "invalid_credentials") {
        setError("Check the login ID and password for your AndroForge staff account.");
      } else setError(errorMessage(failure));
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
      {error && session && <p className="notice error" role="alert">{error}</p>}
      {!session && <form className="panel stack staff-login" onSubmit={signIn} aria-busy={busy}>
        <h2>{isJudgePage ? "Judge sign-in" : "Staff sign-in"}</h2>
        {error && <p className="notice error" role="alert">{error}</p>}
        <label className="field">Login ID<input name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={40} required /></label>
        <div className="field">
          <label htmlFor="staff-password">Password</label>
          <div className={styles.passwordRow}>
            <input id="staff-password" name="password" type={passwordVisible ? "text" : "password"}
              autoComplete="current-password" required />
            <button type="button" className="button secondary" aria-controls="staff-password"
              aria-label={passwordVisible ? "Hide password" : "Show password"}
              onClick={() => setPasswordVisible(current => !current)}>
              <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M2 12s3.5-6 10-6 10 6 10 6-3.5 6-10 6S2 12 2 12Z" />
                <circle cx="12" cy="12" r="2.5" />
                {passwordVisible && <path d="m3 3 18 18" />}
              </svg>
            </button>
          </div>
        </div>
        <button className="button" disabled={busy || !client}>{busy ? "Signing in…" : "Sign in"}</button>
      </form>}
      {session && !role && !error && <p className="notice" role="status">Checking staff access…</p>}
      {session && !role && error && <div className="actions">
        <button className="button secondary compact" type="button" onClick={() => setAccessCheck(current => current + 1)}>Retry access check</button>
      </div>}
      {session && <div className="portal-layout">
        <PortalNavigation items={role ? items : []} current={current} label="Staff tools">
          <button className="button secondary compact" type="button" onClick={() => void signOut()}>Sign out</button>
        </PortalNavigation>
        <div className="stack">
          {role && <p className="notice">Signed in as {role}</p>}
          {role && !allowed && <div className="notice">
            <p>{isJudgePage ? "This page requires an account assigned the judge role." : "Your account does not have access to this staff page."}</p>
            <Link href={role === "judge" ? "/judge" : "/staff"}>Open your {role === "judge" ? "judge workspace" : "staff dashboard"}</Link>
          </div>}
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
