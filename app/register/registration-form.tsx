"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage, istDate, json } from "@/lib/frontend";
import { textField, uploadPresentation } from "@/lib/round-frontend";
import { normalizeUniversity, roundMemberInput, roundTeamInput, type RegistrationResult, type RoundPublic } from "@/lib/round-workflow";
import { currentTrackName, resetUploadChallenge, tracks } from "@/lib/workflow";

import { ProjectFields } from "../project-fields";

import { UploadChallenge } from "../upload-challenge";
import { useRegistrationReceipt } from "./receipt";

const fields = [
  ["name","Full name","text"],["email","Email","email"],["phone","Contact number","tel"],
  ["academicYear","Year of study","text"],["college","University","text"],
] as const;
const quests = ["Team leader", "Team members", "Track and registration"] as const;
const years = ["1st year", "2nd year", "3rd year", "4th year", "5th year", "6th year or above"];
const draftKey = "andropedia.round-one.draft.v1";
const requestKey = "andropedia.round-one.request.v1";

export default function RegistrationForm() {
  const [step, setStep] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const [teamName, setTeamName] = useState("");
  const [nameStatus, setNameStatus] = useState<"checking" | "available" | "taken" | "error">("checking");
  const [selectedTrack,setSelectedTrack] = useState("");
  const [config,setConfig] = useState<RoundPublic>();
  const [project,setProject] = useState(false);
  const { setReceipt } = useRegistrationReceipt();
  const router = useRouter();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [draft,setDraft] = useState<Record<string,string>>({});
  const identity = useRef<{submissionId:string;submissionKey:string}>(null);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string,string>;
        setDraft(parsed);
        setTeamName(parsed.team ?? "");
        const savedTrack = currentTrackName(parsed.track ?? "");
        if (tracks.some(track=>track===savedTrack)) setSelectedTrack(savedTrack);
      }
      const request = sessionStorage.getItem(requestKey);
      if (request) identity.current=JSON.parse(request) as typeof identity.current;
    } catch { /* Registration is available without browser storage. */ }
    const realm = currentTrackName(new URLSearchParams(window.location.search).get("track") ?? "");
    if (realm && tracks.some(track => track === realm)) setSelectedTrack(realm);
    let active = true;
    void api<RoundPublic>("round/config").then(value=>{ if(active)setConfig(value); })
      .catch(failure=>{if(active)setError(errorMessage(failure));});
    return ()=>{active=false;};
  },[setSelectedTrack]);

  useEffect(() => {
    if (step !== 2 || !teamName.trim()) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      try {
        const { available } = await api<{available: boolean}>("round/team-name", {
          ...json({name: teamName.trim()}), signal: controller.signal,
        });
        if (!controller.signal.aborted) setNameStatus(available ? "available" : "taken");
      } catch {
        if (!controller.signal.aborted) setNameStatus("error");
      }
    }, 350);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [step, teamName]);

  function goTo(next: number) {
    setStep(next);
    setError("");
    setMessage("");
    requestAnimationFrame(() => heading.current?.focus());
  }

  function saveDraft(form: HTMLFormElement | null) {
    if (!form) return;
    try {
      const values = new FormData(form);
      const names = ["team",...Array.from({length:4},(_,index)=>fields.map(([key])=>key+index)).flat()];
      const details = {track:selectedTrack,...Object.fromEntries(names.map(key=>[key,textField(values,key)]))};
      sessionStorage.setItem(draftKey,JSON.stringify(details));
      setMessage("Draft saved in this browser tab. Use a private device.");
    } catch { setMessage("This browser could not save the draft."); }
  }

  async function register(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const element=event.currentTarget;
    const form=new FormData(element);
    const controls = element.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select");
    for (const control of controls) {
      if (!control.closest("[hidden]") && !control.reportValidity()) return;
    }
    const members = Array.from({length:4}, (_, index) =>
      Object.fromEntries(fields.map(([key]) => [key, textField(form, key + index)])));
    if (step < 2) {
      for (const index of step === 0 ? [0] : [1, 2, 3]) {
        const result = roundMemberInput.safeParse(members[index]);
        if (!result.success) {
          const key = result.error.issues[0].path[0];
          element.querySelector<HTMLInputElement>(`[name="${String(key)}${index}"]`)?.focus();
          setError(`Check the ${fields.find(([name]) => name === key)?.[1].toLowerCase() ?? "details"} for ${index === 0 ? "the team leader" : "member " + (index + 1)}.`);
          return;
        }
      }
      if (step === 1 && new Set(members.map(member => normalizeUniversity(member.college))).size !== 1) {
        setError("All four participants must attend the same university.");
        return;
      }
      if (step === 1 && new Set(members.map(member => member.email.toLowerCase())).size !== 4) {
        setError("Use a different email address for each participant.");
        return;
      }
      goTo(step + 1);
      return;
    }
    if (!config?.registrationOpen || nameStatus === "taken") return;
    const input=roundTeamInput.safeParse({
      name:textField(form,"team"),track:selectedTrack,consent:form.has("consent"),
      members,
    });
    if (!input.success) { setError(input.error.issues[0].message); return; }
    setBusy(true); setError("");
    try {
      const submission=identity.current ?? {submissionId:crypto.randomUUID(),submissionKey:crypto.randomUUID()};
      identity.current=submission;
      try { sessionStorage.setItem(requestKey,JSON.stringify(submission)); } catch { /* Storage is optional. */ }
      let work;
      if (project && config.submissionsOpen) {
        const repoUrl=textField(form,"repo") || undefined;
        const file=form.get("presentation");
        if (!repoUrl && (!(file instanceof File) || !file.name)) throw new Error("Add a presentation or GitHub repository");
        work={title:textField(form,"title"),repoUrl,uploadId:await uploadPresentation(form,"round_one",config.maxPresentationBytes,true)};
      }
      const result=await api<RegistrationResult>("round/register",json({
        ...submission,team:input.data,project:work,captcha:form.get("cf-turnstile-response")||undefined,
      }));
      try { sessionStorage.removeItem(draftKey); sessionStorage.removeItem(requestKey); } catch { /* Storage is optional. */ }
      setMessage("");
      setReceipt(result);
      router.replace("/register/confirmation");
    } catch (failure) { setError(errorMessage(failure)); }
    finally { element.dispatchEvent(new Event(resetUploadChallenge)); setBusy(false); }
  }

  return <section id="registration" tabIndex={-1} className="shell section stack">
    <h2>Round 1 registration</h2>
    {error && <p className="notice error" role="alert">{error}</p>}
    {!config && !error && <p className="notice" role="status">Loading registration…</p>}
    {config && !config.registrationOpen && <div className="panel stack">
      <p>{Date.now()<Date.parse(config.registrationOpensAt)
        ?"Registration opens " + istDate(config.registrationOpensAt) + " IST. You can fill in your details and save a draft now."
        :"Round 1 registration is closed."}</p>
      <Link href="/login">Already registered? Sign in to your team</Link>
    </div>}
    {config && (config.registrationOpen || Date.now()<Date.parse(config.registrationOpensAt)) && <>
      <ol className="registration-steps" aria-label="Registration quests">
        {quests.map((quest, index) => <li key={quest} aria-current={index === step ? "step" : undefined}
          className={index < step ? "complete" : undefined}>{index + 1}. {quest}</li>)}
      </ol>
      <form className="panel stack enrollment-form" onSubmit={register} noValidate>
      <h2 tabIndex={-1} ref={heading}>Quest {step + 1} of 3 &middot; {quests[step]}</h2>
      {Array.from({length:4},(_,index)=><fieldset className="participant-fields stack" key={index} hidden={step !== (index === 0 ? 0 : 1)} disabled={busy}>
        <legend>{index===0?"Team leader":"Team member " + (index+1)}</legend>
        <div className="field-grid">{fields.map(([key,label,type])=><label className="field" key={key}>{label}
          {key === "academicYear" ? <select name={key+index} defaultValue={draft[key+index] ?? ""} required>
            <option value="">Select year of study</option>
            {draft[key+index] && !years.includes(draft[key+index]) && <option>{draft[key+index]}</option>}
            {years.map(year => <option key={year}>{year}</option>)}
          </select> : <input name={key+index} defaultValue={draft[key+index]} required type={type} maxLength={key==="email"?254:key==="phone"?22:120} />}
        </label>)}</div>
      </fieldset>)}
      <div className="stack" hidden={step !== 2}>
      <label className="field">Team name<input name="team" maxLength={120} value={teamName} onChange={event => {
        setNameStatus("checking"); setTeamName(event.target.value);
      }} aria-describedby="team-name-feedback" aria-invalid={nameStatus === "taken"} required /></label>
      <p id="team-name-feedback" role="status">{teamName.trim() && ({
        checking: "Checking team name...", available: "Team name is available.",
        taken: "That team name is already taken. Choose another.",
        error: "Availability check unavailable. Your name will be checked on registration.",
      })[nameStatus]}</p>
      <label className="field">Select your track<select value={selectedTrack} onChange={event=>setSelectedTrack(event.target.value)} required>
        <option value="">Choose a realm</option>{tracks.map(track=><option key={track}>{track}</option>)}
      </select></label>
      {selectedTrack && config.problems[selectedTrack as keyof RoundPublic["problems"]] && <details>
        <summary>{selectedTrack} problem statement</summary><p className="policy-text">{config.problems[selectedTrack as keyof RoundPublic["problems"]]}</p>
      </details>}
      {config.submissionsOpen ? <>
        <label className="check-field"><input type="checkbox" checked={project} onChange={event=>setProject(event.target.checked)} /> Submit Round 1 work now</label>
        {project && <fieldset className="stack" disabled={busy}><legend>Round 1 submission</legend>
          <p>Add a presentation, a GitHub repository, or both. You can revise your work until 9 January at 11:59 PM IST.</p>
          <ProjectFields stage="round_one" maxBytes={config.maxPresentationBytes} />
        </fieldset>}
      </> : null}
      <h2 className="jump-target" id="registration-consent">Consent and submit</h2>
      {config.registrationOpen && !project && <UploadChallenge />}
      <label className="check-field"><input type="checkbox" name="consent" required /> I have permission from all four teammates to submit their details for the hackathon.</label>
      </div>
      {message&&<p role="status">{message}</p>}
      <div className="actions">
        {step > 0 && <button className="button secondary" type="button" disabled={busy} onClick={() => goTo(step - 1)}>Back</button>}
        <button className="button secondary" type="button" disabled={busy} onClick={event=>saveDraft(event.currentTarget.form)}>Save draft</button>
        <button className="button green" disabled={busy || (step === 2 && (!config.registrationOpen || nameStatus === "taken"))}>
          {step === 0 ? "Next: team members" : step === 1 ? "Next: track and registration" : busy?"Registering…":config.registrationOpen?"Register team for free":"Registration opens soon"}
        </button>
      </div>
    </form></>}
  </section>;
}
