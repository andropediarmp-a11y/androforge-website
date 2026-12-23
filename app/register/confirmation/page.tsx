"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type Ref } from "react";
import { api, istDate } from "@/lib/frontend";
import { andropediaWhatsAppCommunity, type ProjectReceipt, type RegistrationResult } from "@/lib/round-workflow";
import { EventNav } from "../../event";
import button from "../../minecraft-button.module.css";
import { codexResources } from "../../quest-codex.data";
import { useRegistrationReceipt } from "../receipt";
import { ForgeOathCeremony } from "./forge-oath-ceremony";
import { DesignRating } from "./design-rating";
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
      <a className={`${button.button} ${button.grass} ${styles.whatsapp}`}
        href={andropediaWhatsAppCommunity} target="_blank" rel="noreferrer">
        <svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor" aria-hidden="true">
          <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.4-1.48-.88-.79-1.48-1.77-1.66-2.07-.17-.3-.02-.46.13-.61.13-.13.3-.35.45-.52.15-.17.2-.3.3-.5.1-.2.05-.37-.02-.52-.08-.15-.67-1.61-.92-2.2-.24-.58-.49-.5-.67-.51l-.57-.01c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.49s1.07 2.88 1.22 3.08c.15.2 2.11 3.22 5.11 4.52.71.31 1.27.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.41.25-.69.25-1.29.17-1.41-.07-.12-.27-.2-.57-.35Z" />
          <path d="M12.05 0A11.85 11.85 0 0 0 1.78 17.77L.1 23.92l6.3-1.65a11.84 11.84 0 0 0 5.65 1.44h.01a11.85 11.85 0 1 0 0-23.7Zm.01 21.71a9.84 9.84 0 0 1-5.02-1.37l-.36-.21-3.74.98.99-3.64-.23-.37A9.85 9.85 0 1 1 12.06 21.71Z" />
        </svg>
        Join the WhatsApp community
      </a>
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
      <div className={styles.actions} role="group" aria-label="Round 1 presentation template">
        <a className={styles.secondary} href={codexResources.presentationTemplate.preview} target="_blank" rel="noopener">
          Preview template (PDF)<span aria-hidden="true">↗</span>
        </a>
        <a className={styles.secondary} href={codexResources.presentationTemplate.download} download>
          Download template (PPTX)
        </a>
      </div>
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
    {team && <DesignRating key={team.teamReference} token={team.designRatingToken} />}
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
