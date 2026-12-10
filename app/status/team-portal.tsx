"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { api, attendanceTime, errorMessage, istDate, json, paymentDetails, paymentLabels, uploadProof, type TeamRoster } from "@/lib/frontend";
import { resetUploadChallenge } from "@/lib/workflow";
import { EventNav } from "../event";
import { PaymentFields } from "../payment-fields";
import { ReferenceArt } from "../reference-art";

type Status = TeamRoster & { note: string | null; passQr: string | null; expected_amount_paise: number };

export default function TeamPortal({ attendance = false }: { attendance?: boolean }) {
  const [token, setToken] = useState("");
  const [team, setTeam] = useState<Status>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    const readHash = () => setToken(location.hash.slice(1));
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  useEffect(() => {
    let active = true;
    setTeam(undefined);
    setLoading(Boolean(token));
    setError("");
    if (token) void api<Status>("registration/status", json({ token })).then((data) => {
      if (active) setTeam(data);
    }).catch((failure) => {
      if (active) setError(errorMessage(failure));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => { active = false; };
  }, [token, revision]);

  function openLink(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const value = String(new FormData(event.currentTarget).get("link")).trim();
    const candidate = (value.includes("#") ? value.split("#").at(-1) : value) ?? "";
    if (!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(candidate)) {
      setError("Enter the private link from your email or its access code.");
      return;
    }
    history.replaceState(null, "", "#" + candidate);
    setToken(candidate);
    setRevision((current) => current + 1);
  }

  async function replaceProof(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (saving) return;
    const element = event.currentTarget;
    const form = new FormData(element);
    setSaving(true);
    setNotice("");
    setError("");
    try {
      const payment = paymentDetails(form);
      if (payment.amountPaise !== team?.expected_amount_paise) throw new Error("The amount paid must match the original registration fee");
      const uploadId = await uploadProof(form.get("screenshot"), form.get("cf-turnstile-response"), token);
      await api("registration/proof", json({ token, uploadId, payment }));
      setNotice("Updated proof submitted for finance review.");
      setRevision((current) => current + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      element.dispatchEvent(new Event(resetUploadChallenge));
      setSaving(false);
    }
  }

  return <><EventNav /><div className={"scene " + (attendance ? "attendance-scene" : "dashboard-scene")}>
    <main className="subpage team-page">
      <header className="page-heading"><h1 className="stone-title">{attendance ? "QR attendance" : "Team dashboard"}</h1></header>
      {loading && <p className="notice" role="status">Loading team…</p>}
      {error && <p className="notice error" role="alert">{error}</p>}
      {notice && <p className="notice success" role="status">{notice}</p>}
      {!loading && !team && <form className="panel stack" onSubmit={openLink}>
        <h2>Open your team registration</h2>
        <label className="field">Private link or access code<input name="link" required autoComplete="off" /></label>
        <button className="button">View team</button>
      </form>}
      {team && <div className="team-grid">
        <section className="panel stack team-profile">
          <h2>{team.name}</h2>
          <dl className="team-details">
            <div><dt>Team Reference ID</dt><dd>{team.reference_id}</dd></div>
            <div><dt>Track</dt><dd>{team.track ?? "Unassigned"}</dd></div>
            <div><dt>Payment</dt><dd>{paymentLabels[team.payment_status]}</dd></div>
          </dl>
          {team.note && <p className="notice policy-text">Finance note: {team.note}</p>}
          {team.payment_status === "needs_correction" && <form className="stack" onSubmit={replaceProof}>
            <h3>Submit corrected payment proof</h3>
            <PaymentFields amountPaise={team.expected_amount_paise} />
            <button className="button green" disabled={saving}>{saving ? "Uploading…" : "Submit corrected proof"}</button>
          </form>}
        </section>
        <section className="panel stack team-pass">
          <h2>Team QR pass</h2>
          <p>{team.payment_status === "approved" ? "Active for entry" : "Inactive until finance approves payment"}</p>
          {team.passQr && <>
            <img className="qr" src={team.passQr} width={185} height={185} alt="Private team entry QR" />
            <a className="button purple compact" href={team.passQr} download="andropedia-team-pass.png">Download QR</a>
          </>}
          <Link href={(attendance ? "/status#" : "/attendance#") + token}>{attendance ? "Team dashboard" : "Open attendance view"}</Link>
        </section>
        <section className="panel stack">
          <h2>Participant attendance</h2>
          <ul className="roster">{[...team.participants].sort((a, b) => a.position - b.position).map((member) => {
            const time = attendanceTime(member.attendance);
            return <li key={member.id}><strong>{member.name}</strong><span>{time ? "Present · " + istDate(time) : "Awaiting check-in"}</span></li>;
          })}</ul>
          <p>Bring your college IDs and show the team QR at the entry desk.</p>
          <button type="button" className="button secondary compact" onClick={() => setRevision((current) => current + 1)}>Refresh status</button>
        </section>
      </div>}
    </main>
    <ReferenceArt className="scene-character" source={attendance ? "attendance" : "dashboard"} canvas={[1600, 900]} crop={attendance ? [0, 643, 318, 257] : [0, 612, 241, 288]} />
  </div></>;
}
