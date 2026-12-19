"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type Ref } from "react";
import { api, istDate } from "@/lib/frontend";
import type { ProjectReceipt, RegistrationResult } from "@/lib/round-workflow";
import { EventNav } from "../../event";
import { useRegistrationReceipt } from "../receipt";
import { ForgeOathCeremony } from "./forge-oath-ceremony";
import styles from "./forge-oath.module.css";

type TeamStatus = {
  id: string;
  reference: string;
  name: string;
  track: string;
  participants: { position: number; name: string }[];
  projects: ProjectReceipt[];
};

function QuestAcceptedPanel({ team, heading }: {
  team?: RegistrationResult;
  heading: Ref<HTMLHeadingElement>;
}) {
  const [message, setMessage] = useState("");
  const submitted = team && team.submission !== "pending";
  const code = team?.code;
  return <section className={styles.quest} aria-labelledby="quest-heading">
    <h1 id="quest-heading" tabIndex={-1} ref={heading}>{team ? "Quest Accepted" : "Registration confirmation"}</h1>
    {team ? <>
      <p>Your guild has been formed. Your adventure awaits.</p>
      {team.problemsOpenAt && <p className="notice">Round 1 submissions open {istDate(team.problemsOpenAt)} IST.</p>}
      <dl className={styles.details}>
        <div><dt>Team name</dt><dd>{team.name}</dd></div>
        <div><dt>Team Reference ID</dt><dd>{team.teamReference}</dd></div>
        <div><dt>Track</dt><dd>{team.track}</dd></div>
        <div><dt>Members</dt><dd>{team.memberNames.length}/4</dd></div>
        <div><dt>Registration</dt><dd>Successfully registered</dd></div>
        <div><dt>Round 1 submission</dt><dd>{team.submission === "presentation" ? "Presentation submitted"
          : team.submission === "repository" ? "GitHub link submitted" : "Pending"}</dd></div>
        <div><dt>Next milestone</dt><dd>{submitted ? "Round 1 screening" : "Round 1 submission"}</dd></div>
        {code && <div><dt>Private team code</dt><dd>{code}</dd></div>}
      </dl>
      <p>{submitted
        ? "Your Round 1 submission is now awaiting evaluation. Shortlisted teams will receive further instructions through their registered email and team dashboard."
        : "Sign in to your team dashboard to submit your Round 1 Google Drive link when submissions are open."}</p>
      {code && <p>Keep the team name and private code to sign in later. The team leader’s confirmation email contains the code.</p>}
    </> : <p>Open your team workspace to check your registration. The team leader’s confirmation email contains the private code.</p>}
    <div className={styles.actions}>
      <Link className={styles.primary} href="/login?next=round-one">Go to Team Login <span aria-hidden="true">&rarr;</span></Link>
      <Link className={styles.secondary} href="/">Return to Realm</Link>
      {code && <button className={styles.secondary} type="button" onClick={async () => {
        try { await navigator.clipboard.writeText(code); setMessage("Private code copied."); }
        catch { setMessage("Select and copy the private code."); }
      }}>Copy private code</button>}
    </div>
    {message && <p role="status">{message}</p>}
  </section>;
}

export default function ConfirmationPage() {
  const { receipt } = useRegistrationReceipt();
  const heading = useRef<HTMLHeadingElement>(null);
  const [restored, setRestored] = useState<RegistrationResult>();

  useEffect(() => {
    if (receipt?.teamReference.startsWith("AF-")) return;
    const controller = new AbortController();
    void api<TeamStatus>("round/status", { signal: controller.signal }).then(team => {
      if (controller.signal.aborted) return;
      const project = team.projects.find(item => item.stage === "round_one");
      setRestored(receipt?.teamReference === team.id ? { ...receipt, teamReference: team.reference } : {
        teamReference: team.reference, name: team.name, track: team.track,
        memberNames: [...team.participants].sort((a, b) => a.position - b.position).map(member => member.name),
        submission: project?.demo_url || project?.file_name ? "presentation" : project?.repo_url ? "repository" : "pending",
      });
    }).catch(() => { /* Signed-out visitors can sign in through the quest log. */ });
    return () => controller.abort();
  }, [receipt]);

  const team = receipt?.teamReference.startsWith("AF-") ? receipt : restored;
  return <><EventNav /><main className={styles.page}>
    {team?.track && team.memberNames.length === 4 &&
      <ForgeOathCeremony key={team.teamReference} team={team} autoPlay={!!receipt} onContinue={() => {
        heading.current?.focus({ preventScroll: true });
        heading.current?.scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
      }} />}
    <QuestAcceptedPanel team={team} heading={heading} />
  </main></>;
}
