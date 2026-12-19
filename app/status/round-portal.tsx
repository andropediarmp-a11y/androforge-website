"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, attendanceTime, errorMessage, istDate, json, paymentDetails, paymentLabels, rupees, type RosterMember } from "@/lib/frontend";
import { browserSupabase } from "@/lib/browser-supabase";
import { projectDriveLink, textField } from "@/lib/round-frontend";
import type { ProjectReceipt } from "@/lib/round-workflow";
import { maxProofBytes, proofBucket, proofTypes, resetUploadChallenge } from "@/lib/workflow";
import { EventNav } from "../event";
import { PaymentFields } from "../payment-fields";
import { ProjectFields } from "../project-fields";
import { PortalNavigation } from "../portal-navigation";
import { MemberAvatar } from "../voxel-art";
import TeamPortal from "./team-portal";
import { ParticipantNotificationCenter } from "./participant-notification-center";
import type { ParticipantNotificationPage } from "@/lib/participant-notifications";
import { teamNextAction } from "@/lib/team-next-action";
import type { DashboardDestination } from "@/lib/team-dashboard";

type TeamView = "dashboard" | "login" | "team" | "payment" | "submission" | "round-one" | "announcements" | "results";
type TeamMember = RosterMember & { email?: string; phone?: string; college?: string; academic_year?: string };
const headings: Record<TeamView, string> = {
  "round-one":"Round 1 submission", announcements:"Announcements", results:"Results and certificates", dashboard: "Team workspace", login: "Team sign-in", team: "Team details",
  payment: "UPI payment", submission: "Project submissions",
};
const teamNavigation = [
  ["/dashboard", "Overview"], ["/dashboard/team", "Team details"],
  ["/dashboard/round-one", "Round 1"], ["/dashboard/submission", "Final submission"], ["/dashboard/announcements", "Announcements"], ["/dashboard/results", "Results"], ["/dashboard/payment", "Selection and payment"],
  ["/dashboard/pass", "Entry pass and attendance"],
] as const;

type RoundStatus = {
  id:string;reference:string;name:string;track:string;problemStatement:string|null;resultStatus:"selected"|"waitlisted"|"not_selected"|null;
  paymentStatus:keyof typeof paymentLabels;wave:"primary"|"backup"|null;deadline:string|null;canPay:boolean;
  amount:number|null;note:string|null;refund?:string;basis?:string;feePaise?:number;platformFeePaise?:number;upiId?:string;payee?:string;
  paymentReference:string|null;
  upiUri:string|null;upiQr:string|null;passQr:string|null;projects:ProjectReceipt[];participants:TeamMember[];
  roundOneOpen:boolean;finalOpen:boolean;maxPresentationBytes:number;
  schedule: Parameters<typeof teamNextAction>[0]["schedule"];
};

function RevisionHistory({ latest }: { latest: ProjectReceipt }) {
  const [items, setItems] = useState<ProjectReceipt[]>([]);
  const [next, setNext] = useState<number | null>(latest.version);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function load() {
    setBusy(true);
    setError("");
    try {
      const page = await api<{ items: ProjectReceipt[]; next: number | null }>(
        `round/project-history?stage=${latest.stage}&before=${next}`);
      setItems(current => [...current, ...page.items]);
      setNext(page.next);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }
  return <details>
    <summary>Previous revisions</summary>
    <ul>{items.map(item => {
      const presentation = item.stage === "round_one" ? item.demo_url : item.drive_url;
      return <li key={item.id}>{item.title} · Revision {item.version}
        {presentation && <> · <a href={presentation} target="_blank" rel="noreferrer">Google Drive</a></>}
      </li>;
    })}</ul>
    {error && <p role="alert">{error}</p>}
    {next !== null && <button type="button" className="button secondary compact" disabled={busy} onClick={() => void load()}>
      {busy ? "Loading…" : "Load older revisions"}
    </button>}
  </details>;
}

export default function RoundPortal({attendance=false, allowLegacy=false, view="dashboard", loginDestination="/dashboard", initialTeam}:{
  attendance?: boolean; allowLegacy?: boolean; view?: TeamView; loginDestination?: DashboardDestination;
  initialTeam?: RoundStatus;
}) {
  const [legacy,setLegacy]=useState(false);
  const [team,setTeam]=useState(initialTeam);
  const [unread,setUnread]=useState(0);
  const [loading,setLoading]=useState(!initialTeam && view !== "login");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  const [error,setError]=useState("");
  const projectAttempts = useRef<Partial<Record<ProjectReceipt["stage"], { key: string; id: string }>>>({});

  async function load() {
    setError("");
    try {
      const response=await fetch("/api/round/status");
      if (response.status===401) {setTeam(undefined);return;}
      if (!response.ok) throw new Error("Could not load your team workspace");
      setTeam(await response.json() as RoundStatus);
    } catch(failure){setError(errorMessage(failure));}
    finally{setLoading(false);}
  }

  useEffect(()=>{
    if (initialTeam) { setTeam(initialTeam); setLoading(false); return; }
    if (view === "login") return;
    if(allowLegacy && /^[a-f0-9-]{36}$/i.test(location.hash.slice(1))){setLegacy(true);setLoading(false);}
    else void load();
  },[allowLegacy,initialTeam,view]);

  const teamId = team?.id;
  useEffect(() => {
    if (!teamId || view === "announcements" || view === "login") return;
    const controller = new AbortController();
    void api<Pick<ParticipantNotificationPage, "unread">>("round/notifications?summary=1", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setUnread(value.unread); })
      .catch(() => {});
    return () => controller.abort();
  }, [teamId, view]);

  async function signIn(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form=new FormData(event.currentTarget);
    setBusy(true);setError("");
    try {
      await api("round/login",json({name:textField(form,"name"),code:textField(form,"code")}));
      if (view === "login") {
        window.location.replace(loginDestination);
        return;
      }
      await load();
    }
    catch(failure){setError(errorMessage(failure));}
    finally{setBusy(false);}
  }

  async function saveProject(event:FormEvent<HTMLFormElement>,stage:"round_one"|"final") {
    event.preventDefault();
    if(!team||busy)return;
    const element=event.currentTarget;
    const form=new FormData(element);
    setBusy(true);setError("");setNotice("");
    try {
      const title=textField(form,"title"), repoUrl=textField(form,"repo")||undefined;
      const project={title,repoUrl,driveUrl:projectDriveLink(form),
        demoUrl:stage==="final" ? textField(form,"demo")||undefined : undefined};
      const key = JSON.stringify([team.id, project]);
      const previousAttempt = projectAttempts.current[stage];
      const requestId = previousAttempt?.key === key ? previousAttempt.id : crypto.randomUUID();
      projectAttempts.current[stage] = { key, id: requestId };
      const result=await api<{submission:ProjectReceipt}>("round/project",json({stage,project,requestId}));
      delete projectAttempts.current[stage];
      setNotice("Submission saved · revision " + result.submission.version + ".");
      await load();
    } catch(failure){setError(errorMessage(failure));}
    finally{setBusy(false);}
  }

  async function pay(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!team?.canPay||busy)return;
    const element=event.currentTarget;
    const form=new FormData(element);
    setBusy(true);setError("");setNotice("");
    try {
      const file=form.get("screenshot");
      if(!(file instanceof File)||!file.size||file.size>maxProofBytes||!proofTypes.some(type=>type===file.type))
        throw new Error("Choose a PNG, JPEG or WebP screenshot up to 5 MB");
      const payment=paymentDetails(form);
      if(payment.amountPaise!==team.amount)throw new Error("The amount must match the invited team's fee");
      const {uploadId,uploadPath,uploadToken}=await api<{uploadId:string;uploadPath:string;uploadToken:string}>("round/payment-upload",
        json({captcha:form.get("cf-turnstile-response")||undefined}));
      const result=await browserSupabase().storage.from(proofBucket).uploadToSignedUrl(uploadPath,uploadToken,file);
      if(result.error)throw new Error("Unable to upload the receipt. Try again.");
      await api("round/payment",json({uploadId,payment}));
      setNotice("Payment proof received. We’ll email the active team QR after verification.");
      await load();
    }catch(failure){setError(errorMessage(failure));}
    finally{element.dispatchEvent(new Event(resetUploadChallenge));setBusy(false);}
  }

  const dashboard = !attendance && (view === "dashboard" || view === "login");
  const current = attendance ? "/dashboard/pass" : dashboard ? "/dashboard" : "/dashboard/" + view;
  const navigation = teamNavigation.map(([href, label]) => [
    href, href === "/dashboard/announcements" && unread ? label + " (" + unread + " unread)" : label,
  ] as const);
  const showPayment = dashboard || view === "payment";
  const platformFee = team?.platformFeePaise ?? 0;
  const showProjects = !attendance && (dashboard || view === "submission" || view === "round-one");
  const showPass = attendance || dashboard;
  const nextAction = team && dashboard ? teamNextAction(team) : undefined;
  const result = team?.wave === "backup" ? "Waitlist invitation issued"
    : team?.resultStatus === "selected" ? "Selected in the top 50"
    : team?.resultStatus === "waitlisted" ? "On the waitlist"
    : team?.resultStatus === "not_selected" ? "Round 1 result: not selected" : "Round 1 registration confirmed";

  if(legacy)return <TeamPortal attendance={attendance}/>;
  return <><EventNav/><div className="scene"><main className="subpage stack">
    <header className="page-heading"><h1 className="stone-title">{attendance?"Team entry pass":view==="login"&&team?headings.dashboard:headings[view]}</h1></header>
    {notice&&<p className="notice success" role="status">{notice}</p>}
    {error&&<p className="notice error" role="alert">{error}</p>}
    {loading&&<p role="status">Loading team workspace…</p>}
    {!loading&&!team&&<form className="panel stack staff-login" onSubmit={signIn}>
      <h2>Sign in to your team</h2>
      <label className="field">Team name<input name="name" required maxLength={120}/></label>
      <label className="field">Private team code<input name="code" required type="password" placeholder="ABC123" autoComplete="off"/></label>
      <p>Use the team name and private code from the leader’s registration email.</p>
      <button className="button" disabled={busy}>{busy?"Signing in…":"Sign in"}</button>
    </form>}
    {team&&<div className="portal-layout">
      <PortalNavigation items={navigation} current={current} label="Team tools">
        <button className="button secondary compact" onClick={async()=>{
          try{await api("round/logout",json({}));projectAttempts.current={};setTeam(undefined);setUnread(0);setNotice("");setError("");}
          catch(failure){setError(errorMessage(failure));}
        }}>Sign out</button>
      </PortalNavigation>
      <div className="stack">
      <section className="panel stack team-profile">
        <h2>{team.name}</h2><p className="break-text">Team Reference ID {team.reference} · {team.track}</p>
        {!dashboard && <><p className="notice">{result}</p>
        <p>{team.paymentStatus==="approved"?"Seat confirmed":team.resultStatus===null?
          Date.now()<Date.parse(team.schedule.resultsOpenAt)
            ?"Selection results are scheduled for " + istDate(team.schedule.resultsOpenAt) + " IST."
            :"Your team’s selection result is awaiting publication.":
          team.resultStatus==="not_selected"?"Thank you for taking part in Round 1.":
          team.paymentStatus==="not_due"?(team.deadline&&Date.now()>=Date.parse(team.deadline)?"The payment offer expired.":
            team.canPay?"Your payment offer is open.":team.wave?"Check your invitation email for payment access.":"If a seat opens, we’ll email your team.") :
            paymentLabels[team.paymentStatus]}</p>
        {team.deadline&&<p>Payment deadline {istDate(Date.parse(team.deadline)-1)} IST</p>}</>}
        <div className="actions"><button className="button secondary compact" onClick={()=>void load()}>Refresh status</button></div>
      </section>
      {nextAction && <section className="panel stack" aria-labelledby="team-next-action">
        <h2 id="team-next-action">What to do next</h2>
        <p className="notice"><strong>{nextAction.status}</strong></p>
        <p>{nextAction.detail}</p>
        {nextAction.time && <p><strong>{nextAction.time.label} </strong>
          <time dateTime={new Date(nextAction.time.at).toISOString()}>{istDate(nextAction.time.at)} IST</time></p>}
        {nextAction.link && <div className="actions"><Link className="button green compact" href={nextAction.link.href}>{nextAction.link.label}</Link></div>}
      </section>}
      {view==="announcements" && <ParticipantNotificationCenter key={team.id} onUnreadChange={setUnread} />}
      {view==="results" && <p className="panel">Final results and certificates are awaiting publication.</p>}
      {view==="submission" && team.paymentStatus!=="approved" && <p className="panel">Final submission opens for payment-verified teams during the event submission window.</p>}
      {dashboard&&<section className="panel stack">
        <h2>Team progress</h2>
        <ol className="journey-status">
          <li><Link href="/dashboard/team">Registration</Link><span>Confirmed</span></li>
          <li><Link href="/dashboard/round-one">Round 1 submission</Link><span>{team.projects.some(item=>item.stage==="round_one")?"Submitted":team.roundOneOpen?"Open":"Closed or upcoming"}</span></li>
          <li><Link href="/dashboard/payment">Selection and payment</Link><span>{team.canPay?"Payment offer open":team.paymentStatus==="approved"?"Seat confirmed":team.resultStatus?"Result available":"Results pending"}</span></li>
          <li><Link href="/dashboard/pass">Entry pass</Link><span>{team.paymentStatus==="approved"?"Active":team.passQr?"Awaiting verification":"Pending"}</span></li>
        </ol>
      </section>}
      {!attendance&&view==="team"&&<section className="panel stack">
        <h2>Team roster</h2>
        <div className="roster-cards">
          {team.participants.map(member => <article className="notice stack" key={member.id}>
            <MemberAvatar position={member.position} />
            <h3 className="break-text">{member.name}</h3>
            <p>{member.position === 1 ? "Team leader" : "Team member"}</p>
            <dl className="team-details">
              {member.email && <div><dt>Email</dt><dd>{member.email}</dd></div>}
              {member.phone && <div><dt>Contact</dt><dd>{member.phone}</dd></div>}
              {member.college && <div><dt>University</dt><dd>{member.college}</dd></div>}
              {member.academic_year && <div><dt>Year of study</dt><dd>{member.academic_year}</dd></div>}
            </dl>
          </article>)}
        </div>
      </section>}
      {showPayment&&team.canPay&&team.amount!==null&&team.upiQr&&<div className="form-grid">
        <section className="panel stack payment-summary"><h2>Pay by UPI</h2>
          <dl className="team-details">
            <div><dt>Registration fee</dt><dd>{rupees(team.amount-platformFee)}{team.basis==="member" && team.feePaise !== undefined && " (" + rupees(team.feePaise) + " per member)"}</dd></div>
            <div><dt>Platform fee</dt><dd>{rupees(platformFee)}</dd></div>
            <div><dt>Total per team</dt><dd><strong>{rupees(team.amount)}</strong></dd></div>
          </dl>
          {team.upiUri&&<a className="button green compact" href={team.upiUri}>Pay via UPI App</a>}
          <img className="qr" src={team.upiQr} width={256} height={256} alt="Team-specific UPI payment QR"/>
          <p>{team.payee} · {team.upiId}</p>
          <p>Check that your UPI app shows this recipient and total before authorizing. Enter your UPI PIN only in your UPI app.</p>
          {team.paymentReference&&<p className="break-text payment-reference">Team payment reference <code>{team.paymentReference}</code></p>}
          <a className="button secondary compact" href={team.upiQr} download={(team.paymentReference ?? "andropedia") + "-upi.png"}>Download payment QR</a>
          {team.refund&&<p className="policy-text">Refund policy: {team.refund}</p>}
        </section>
        <form className="panel stack" onSubmit={pay}><h2>Submit payment details</h2>
          {team.note&&<p className="notice">{team.note}</p>}<PaymentFields amountPaise={team.amount} invited/>
          <button className="button green" disabled={busy}>{busy?"Uploading…":"Submit payment proof"}</button>
        </form>
      </div>}
      {view==="payment"&&!team.canPay&&<section className="panel stack">
        <h2>Payment status</h2><p>{team.paymentStatus==="approved"?"Your seat is confirmed.":team.paymentStatus==="pending"?"Finance is reviewing your payment proof.":"You don’t have an open payment invitation."}</p>
        {team.note&&<p className="notice">{team.note}</p>}
      </section>}
      {attendance&&!team.passQr&&<section className="panel stack"><h2>Entry pass pending</h2><p>Your active team QR appears here after finance verifies your payment.</p></section>}
      {showPass&&team.passQr&&<div className="form-grid">
        <section className="panel stack team-pass"><h2>Team entry pass</h2>
          <p>{team.paymentStatus==="approved"?"Active for entry":"Inactive until payment is verified"}</p>
          <img className="qr" src={team.passQr} width={185} height={185} alt="Team entry QR"/>
          <a className="button purple compact" href={team.passQr} download="androforge-team-pass.png">Download QR</a>
          {attendance?<p>Bring each participant’s college ID. Staff use this one QR to check in each team member.</p>:<Link href="/dashboard/pass">Open attendance</Link>}
        </section>
        <section className="panel stack"><h2>Participant attendance</h2><ul className="roster">
          {team.participants.map(member=>{const time=attendanceTime(member.attendance);return <li key={member.id}>
            {member.name}<span>{time?"Present · "+istDate(time):"Awaiting check-in"}</span></li>;})}</ul>
        </section>
      </div>}
      {showProjects&&(["round_one","final"] as const).map(stage=>{
        if(view==="round-one" && stage!=="round_one" || view==="submission" && stage!=="final")return null;
        const previous=team.projects.find(item=>item.stage===stage);
        const open=stage==="round_one"?team.roundOneOpen:team.finalOpen;
        if(stage==="final"&&team.paymentStatus!=="approved")return null;
        return <section className="panel stack" key={stage}>
          <h2>{stage==="round_one"?"Round 1 submission":"Event project submission"}</h2>
          {view === "round-one" && (team.problemStatement
            ? <details><summary>{team.track} problem statement</summary><p className="policy-text">{team.problemStatement}</p></details>
            : open && <p>The problem statement for this track is currently unavailable.</p>)}
          {previous&&<p className="notice success">{previous.title} · revision {previous.version} · {istDate(previous.created_at)} IST
            <br/><small className="break-text">Submission {previous.id}</small></p>}
          {(stage==="round_one" ? previous?.demo_url : previous?.drive_url) && <a href={stage==="round_one" ? previous?.demo_url ?? undefined : previous?.drive_url ?? undefined} target="_blank" rel="noreferrer">Open submitted Google Drive file</a>}
          {previous && previous.version > 1 && <RevisionHistory key={previous.id} latest={previous} />}
          {open?<form className="stack" key={previous?.id??stage} onSubmit={event=>void saveProject(event,stage)}>
            <ProjectFields previous={previous} stage={stage}/>
            <button className="button green" disabled={busy}>{busy?"Saving…":"Save submission"}</button>
          </form>:<p>{previous?"The submission window is closed.":"Submissions are not open."}</p>}
        </section>;
      })}
      </div>
    </div>}
  </main></div></>;
}
