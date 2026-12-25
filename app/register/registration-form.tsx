"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { api, errorMessage, json } from "@/lib/frontend";
import { textField } from "@/lib/round-frontend";
import { andropediaSupportEmail, newTeamNameInput, registrationTeamSizes, roundMemberInput, roundTeamInput, teamNameRule, type RegistrationResult, type RoundPublic } from "@/lib/round-workflow";
import { currentTrackName, registrationTurnstileAction, resetUploadChallenge, tracks } from "@/lib/workflow";

import { UploadChallenge } from "../upload-challenge";
import { oathArtwork } from "./confirmation/oath-artwork";
import { useRegistrationReceipt } from "./receipt";

const fields = [
  ["name","Full name","text"],["email","Email","email"],["phone","Contact number","tel"],
  ["academicYear","Year of study","text"],["rollNumber","Registration number / student ID","text"],
  ["department","Department","text"],
  ["college","University","text"],
] as const;
const fieldsForMember = (index: number) => fields.filter(([key]) => index === 0 || key !== "college");
const quests = ["Team leader", "Team members", "Track and registration"] as const;
const years = ["1st year", "2nd year", "3rd year", "4th year"];
const draftKey = "andropedia.round-one.draft.v1";
const requestKey = "andropedia.round-one.request.v1";
const maxTeamSize = registrationTeamSizes[2];

export default function RegistrationForm() {
  const [step, setStep] = useState(0);
  const [teamSize, setTeamSize] = useState<number>(maxTeamSize);
  const heading = useRef<HTMLHeadingElement>(null);
  const [teamName, setTeamName] = useState("");
  const validTeamName = newTeamNameInput.safeParse(teamName).success;
  const invalidTeamName = teamName.length > 0 && !validTeamName;
  const [nameStatus, setNameStatus] = useState<"checking" | "available" | "taken" | "error">("checking");
  const [selectedTrack,setSelectedTrack] = useState("");
  const [problems,setProblems] = useState<RoundPublic["problems"]>();
  const { setReceipt } = useRegistrationReceipt();
  const router = useRouter();
  const [busy,setBusy] = useState(false);
  const [message,setMessage] = useState("");
  const [error,setError] = useState("");
  const [draft,setDraft] = useState<Record<string,string>>();
  const [reviewMembers, setReviewMembers] = useState<Record<string, string>[]>([]);
  const identity = useRef<{submissionId:string;submissionKey:string}>(null);
  const [canRecover, setCanRecover] = useState(false);

  useEffect(() => {
    try {
      const saved = sessionStorage.getItem(draftKey);
      if (saved) {
        const parsed = JSON.parse(saved) as Record<string,string>;
        setDraft(parsed);
        setTeamSize(registrationTeamSizes.find(size => String(size) === parsed.teamSize) ?? maxTeamSize);
        setTeamName(parsed.team ?? "");
        setMessage("Draft restored from this browser tab. Submit the form to register your team.");
        const savedTrack = currentTrackName(parsed.track ?? "");
        if (tracks.some(track=>track===savedTrack)) setSelectedTrack(savedTrack);
      }
      const request = sessionStorage.getItem(requestKey);
      if (request) {
        identity.current=JSON.parse(request) as typeof identity.current;
        setCanRecover(Boolean(identity.current));
      }
    } catch { /* Registration is available without browser storage. */ }
    setDraft(current => current ?? {});
    const realm = currentTrackName(new URLSearchParams(window.location.search).get("track") ?? "");
    if (realm && tracks.some(track => track === realm)) setSelectedTrack(realm);
  },[]);

  useEffect(() => {
    if (step !== 2 || problems) return;
    const controller = new AbortController();
    void api<RoundPublic>("round/config", { signal: controller.signal })
      .then(value => { if (!controller.signal.aborted) setProblems(value.problems); })
      .catch(() => { if (!controller.signal.aborted) setProblems({}); });
    return () => controller.abort();
  },[step,problems]);

  useEffect(() => {
    if (step !== 2) return;
    router.prefetch("/register/confirmation");
    if (teamSize !== maxTeamSize) return;
    for (const source of Object.values(oathArtwork)) {
      const image = new Image();
      image.fetchPriority = "low";
      image.src = source;
    }
  }, [router, step, teamSize]);

  useEffect(() => {
    if (step !== 2 || !validTeamName) return;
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
  }, [step, teamName, validTeamName]);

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
      const names = ["team", ...Array.from({length:teamSize}, (_, index) => fieldsForMember(index).map(([key]) => key + index)).flat()];
      const details = {track:selectedTrack,teamSize:String(teamSize),...Object.fromEntries(names.map(key=>[key,textField(values,key)]))};
      sessionStorage.setItem(draftKey,JSON.stringify(details));
      setMessage("Draft saved in this browser tab. Use a private device.");
    } catch { setMessage("This browser could not save the draft."); }
  }

  function showReceipt(result: RegistrationResult) {
    try { sessionStorage.removeItem(draftKey); sessionStorage.removeItem(requestKey); } catch { /* Storage is optional. */ }
    identity.current = null;
    setCanRecover(false);
    setReceipt(result);
    router.replace("/register/confirmation");
  }

  async function recoverReceipt() {
    if (!identity.current || busy) return;
    setBusy(true);
    setError("");
    try {
      const result = await api<RegistrationResult>("round/register", json(identity.current));
      showReceipt(result);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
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
    const college = textField(form, "college0");
    const members = Array.from({length:teamSize}, (_, index): Record<string, string> => ({
      ...Object.fromEntries(fieldsForMember(index).map(([key]) => [key, textField(form, key + index)])),
      college,
    }));
    const participantsToCheck = members.map((_, index) => index)
      .filter(index => step === 2 || (step === 0 ? index === 0 : index > 0));
    for (const index of participantsToCheck) {
      const result = roundMemberInput.safeParse(members[index]);
      if (!result.success) {
        const key = result.error.issues[0].path[0];
        if (step === 2) goTo(index === 0 || key === "college" ? 0 : 1);
        const fieldIndex = key === "college" ? 0 : index;
        requestAnimationFrame(() => element.querySelector<HTMLElement>(`[name="${String(key)}${fieldIndex}"]`)?.focus());
        setError(`Check the ${fields.find(([name]) => name === key)?.[1].toLowerCase() ?? "details"} for ${fieldIndex === 0 ? "the team leader" : "member " + (fieldIndex + 1)}.`);
        return;
      }
    }
    if (step < 2) {
      if (step === 1 && new Set(members.map(member => member.email.toLowerCase())).size !== members.length) {
        setError("Use a different email address for each participant.");
        return;
      }
      if (step === 1) setReviewMembers(members);
      goTo(step + 1);
      return;
    }
    if (nameStatus === "taken") return;
    const input=roundTeamInput.safeParse({
      name:teamName,track:selectedTrack,consent:form.has("consent"),
      members,
    });
    if (!input.success) { setError(input.error.issues[0].message); return; }
    setBusy(true); setError("");
    try {
      const submission=identity.current ?? {submissionId:crypto.randomUUID(),submissionKey:crypto.randomUUID()};
      identity.current=submission;
      setCanRecover(true);
      try { sessionStorage.setItem(requestKey,JSON.stringify(submission)); } catch { /* Storage is optional. */ }
      const result=await api<RegistrationResult>("round/register",json({
        ...submission,team:input.data,captcha:form.get("cf-turnstile-response")||undefined,
      }));
      showReceipt(result);
    } catch (failure) { setError(errorMessage(failure)); }
    finally { element.dispatchEvent(new Event(resetUploadChallenge)); setBusy(false); }
  }

  return <section id="registration" tabIndex={-1} className="shell section stack">
    <h2>Round 1 registration</h2>
    {error && <p className="notice error" role="alert">{error}</p>}
    {canRecover && <div className="actions">
      <button type="button" className="button secondary" disabled={busy} onClick={() => void recoverReceipt()}>
        Recover registration receipt
      </button>
    </div>}
    {!draft && <p role="status">Loading registration…</p>}
    {draft && <>
      <ol className="registration-steps" aria-label="Registration quests">
        {quests.map((quest, index) => <li key={quest} aria-current={index === step ? "step" : undefined}
          className={index < step ? "complete" : undefined}>{index + 1}. {quest}</li>)}
      </ol>
      <form className="panel stack enrollment-form" onSubmit={register} noValidate>
      <h2 tabIndex={-1} ref={heading}>Quest {step + 1} of 3 &middot; {quests[step]}</h2>
      <p>All fields on this step are required.</p>
      {step === 0 && <p>Andropedia uses your team’s details to run the hackathon and contact your team leader.
        Read the <Link href="/privacy" target="_blank" rel="noopener">privacy notice (opens in a new tab)</Link>
        {" "}and share it with your teammates before entering their details.</p>}
      {step === 0 && <p>Have each participant’s name, email, phone number, department, year of study, and student ID ready. The leader enters the shared university for the team.</p>}
      {step === 1 && <>
        <label className="field">Team size (including the team leader)
          <select value={teamSize} onChange={event => setTeamSize(Number(event.target.value))} disabled={busy}>
            {registrationTeamSizes.map(size => <option key={size} value={size}>{size} participants</option>)}
          </select>
        </label>
        <p>All participants must attend the same university as the team leader.</p>
      </>}
      {Array.from({length:maxTeamSize},(_,index)=><fieldset className="participant-fields stack" key={index} hidden={index >= teamSize || step !== (index === 0 ? 0 : 1)} disabled={busy || index >= teamSize}>
        <legend>{index===0?"Team leader":"Team member " + (index+1)}</legend>
        <div className="field-grid">{fieldsForMember(index).map(([key,label,type])=><label className="field" key={key}>{label}
          {key === "academicYear" ? <select name={key+index} defaultValue={years.find(year => year === draft[key+index]) ?? ""} required>
            <option value="">Select year of study</option>
            {years.map(year => <option key={year}>{year}</option>)}
          </select> : <input name={key+index} defaultValue={draft[key+index]} required type={type} maxLength={key==="email"?254:key==="phone"?22:120} />}
        </label>)}</div>
      </fieldset>)}
      <div className="stack" hidden={step !== 2}>
      <section className="stack" aria-labelledby="registration-roster-review">
        <h3 id="registration-roster-review">Review your team</h3>
        <div className="roster-cards">
          {reviewMembers.map((member, index) => <article className="notice stack" key={index}>
            <h4 className="break-text">{member.name}</h4>
            <p>{index === 0 ? "Team leader" : "Team member " + (index + 1)}</p>
            <dl className="team-details">
              {fieldsForMember(index).filter(([key]) => key !== "name").map(([key, label]) =>
                <div key={key}><dt>{label}</dt><dd>{member[key]}</dd></div>)}
            </dl>
          </article>)}
        </div>
        <div className="actions">
          <button className="button secondary compact" type="button" disabled={busy} onClick={() => goTo(0)}>Edit team leader</button>
          <button className="button secondary compact" type="button" disabled={busy} onClick={() => goTo(1)}>Edit team members</button>
        </div>
      </section>
      <label className="field">Team name<input name="team" maxLength={120} value={teamName} onChange={event => {
        setNameStatus("checking"); setTeamName(event.target.value);
      }} aria-describedby="team-name-rule team-name-feedback" aria-invalid={invalidTeamName || nameStatus === "taken"} required /></label>
      <p id="team-name-rule">{teamNameRule}</p>
      <p id="team-name-feedback" role="status">{validTeamName && ({
        checking: "Checking team name...", available: "Team name is available.",
        taken: "That team name is already taken. Choose another.",
        error: "Availability check unavailable. Your name will be checked on registration.",
      })[nameStatus]}</p>
      <p>Open innovation lets your team choose its own problem. Select one listed domain and make sure your idea fits it.</p>
      <label className="field">Select your domain<select value={selectedTrack} onChange={event=>setSelectedTrack(event.target.value)} required>
        <option value="">Choose a domain</option>{tracks.map(track=><option key={track}>{track}</option>)}
      </select></label>
      {selectedTrack && problems?.[selectedTrack as keyof typeof problems] && <details>
        <summary>{selectedTrack} guidance</summary><p className="policy-text">{problems[selectedTrack as keyof typeof problems]}</p>
      </details>}
      <p>After registering, sign in with your team name and private code to submit your Round 1 Google Drive link.</p>
      <h2 className="jump-target" id="registration-consent">Consent and submit</h2>
      {step === 2 && <UploadChallenge action={registrationTurnstileAction} />}
      <p>Read the <Link href="/privacy" target="_blank" rel="noopener">privacy notice (opens in a new tab)</Link>.
        For registration or privacy questions, email <a href={`mailto:${andropediaSupportEmail}`}>{andropediaSupportEmail}</a>.</p>
      <label className="check-field"><input type="checkbox" name="consent" required /> I agree to the use of my details for the purposes in the privacy notice. I’ve shared the notice with my teammates and have their permission to submit their details.</label>
      </div>
      {message&&<p role="status">{message}</p>}
      <div className="actions">
        {step > 0 && <button className="button secondary" type="button" disabled={busy} onClick={() => goTo(step - 1)}>Back</button>}
        <button className="button secondary" type="button" disabled={busy} onClick={event=>saveDraft(event.currentTarget.form)}>Save draft</button>
        <button className="button green" disabled={busy || (step === 2 && (!validTeamName || nameStatus === "taken"))}>
          {step === 0 ? "Next: team members" : step === 1 ? "Next: track and registration" : busy?"Registering…":"Register team for free"}
        </button>
      </div>
    </form></>}
  </section>;
}
