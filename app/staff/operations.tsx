"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { attendanceTime, errorMessage, istDate, json, paymentLabels, rupees, type AttendanceRow, type TeamRoster } from "@/lib/frontend";
import Scanner from "./scanner";

export type StaffApi = <T>(path: string, init?: RequestInit) => Promise<T>;
type Proof = { id: string; reference: string; paid_at: string; bank_name: string | null; amount_paise: number | null };
type PendingTeam = { id: string; name: string; captain_email: string; expected_amount_paise: number; payment_proofs: Proof[] };

export function FinanceQueue({ request, onReview }: { request: StaffApi; onReview: () => void }) {
  const [teams, setTeams] = useState<PendingTeam[]>([]);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [selected, setSelected] = useState<PendingTeam>();
  const [receipt, setReceipt] = useState("");
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    void request<{ teams: PendingTeam[] }>("payments?page=" + page).then(({ teams }) => {
      if (!active) return;
      if (teams.length === 0 && page > 0) setPage(page - 1);
      else setTeams(teams);
    }).catch((failure) => { if (active) setError(errorMessage(failure)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [page, request, revision]);

  function refresh() {
    setSelected(undefined);
    setReceipt("");
    setError("");
    setRevision((current) => current + 1);
  }

  async function openReceipt(team: PendingTeam) {
    const proof = team.payment_proofs[0];
    if (!proof || busy) return;
    setBusy(true);
    setSelected(team);
    setReceipt("");
    setError("");
    setNotice("");
    try {
      const { url } = await request<{ url: string }>("proof", json({ proofId: proof.id }));
      setReceipt(url);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  async function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const proof = selected?.payment_proofs[0];
    if (!selected || !proof || busy) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const decision = submitter?.value;
    if (!decision) return;
    const form = new FormData(event.currentTarget);
    const note = String(form.get("note") ?? "").trim();
    const bankAmount = String(form.get("bankAmount") ?? "").trim();
    const bankReference = String(form.get("bankReference") ?? "").trim();
    const bankCreditedAt = String(form.get("bankCreditedAt") ?? "");
    setError("");
    setBusy(true);
    try {
      await request("review", json({
        teamId: selected.id, proofId: proof.id, decision, note: note || undefined, bankMatched: form.has("bankMatched"),
        bankAmountPaise: decision === "approved" && bankAmount ? Math.round(Number(bankAmount) * 100) : undefined,
        bankReference: decision === "approved" && bankReference ? bankReference : undefined,
        bankCreditedAt: decision === "approved" && bankCreditedAt ? bankCreditedAt + ":00+05:30" : undefined,
        releaseUtr: decision === "needs_correction" && form.has("releaseUtr"),
      }));
      setNotice(decision === "approved" ? "Payment approved." : "Correction requested. Email queued.");
      refresh();
      onReview();
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <section className="panel stack" id="payments">
    <h2>Payment review queue</h2>
    <p>Match the UTR, amount and date against the receiving bank record before approval.</p>
    {notice && <p className="notice success" role="status">{notice}</p>}
    {error && <p className="notice error" role="alert">{error}</p>}
    {loading && <p role="status">Loading payment queue…</p>}
    {!loading && teams.length === 0 && <p>No payments are awaiting review.</p>}
    {teams.length > 0 && <div className="table-scroll"><table>
      <thead><tr><th scope="col">Team</th><th scope="col">UTR</th><th scope="col">Expected</th><th scope="col">Declared</th><th scope="col">Action</th></tr></thead>
      <tbody>{teams.map((team) => <tr key={team.id}>
        <th scope="row">{team.name}<small>{team.captain_email}</small></th>
        <td>{team.payment_proofs[0]?.reference ?? "—"}</td><td>{rupees(team.expected_amount_paise)}</td>
        <td>{team.payment_proofs[0]?.amount_paise == null ? "—" : rupees(team.payment_proofs[0].amount_paise)}</td>
        <td><button className="button secondary compact" disabled={busy || loading || !team.payment_proofs.length}
          onClick={() => void openReceipt(team)}>Review receipt</button></td>
      </tr>)}</tbody>
    </table></div>}
    <div className="actions">
      <button className="button secondary compact" disabled={busy || loading || page === 0} onClick={() => { refresh(); setPage(page - 1); }}>Previous</button>
      <button className="button secondary compact" disabled={busy || loading || teams.length < 50} onClick={() => { refresh(); setPage(page + 1); }}>Next</button>
      <button className="button secondary compact" disabled={busy || loading} onClick={refresh}>Refresh</button>
    </div>
    {selected && <form className="notice stack" onSubmit={review} key={selected.id}>
      <h3>{selected.name}</h3>
      <p>{selected.payment_proofs[0].reference} · {istDate(selected.payment_proofs[0].paid_at)}
        {selected.payment_proofs[0].bank_name && " · " + selected.payment_proofs[0].bank_name}</p>
      <div className="actions">
        {receipt && <a className="button secondary compact" href={receipt} target="_blank" rel="noreferrer">Open receipt (60-second link)</a>}
        <button className="button secondary compact" type="button" disabled={busy} onClick={() => void openReceipt(selected)}>Refresh receipt link</button>
      </div>
      <label className="check-field"><input type="checkbox" name="bankMatched" /> I matched the UTR, amount and date to the receiving bank record.</label>
      <div className="field-grid">
        <label className="field">UTR from the receiving bank<input name="bankReference" maxLength={40} autoComplete="off" /></label>
        <label className="field">Amount credited (INR)<input type="number" name="bankAmount" min=".01" max="21474836.47" step=".01" /></label>
        <label className="field">Bank credit date and time (IST)<input type="datetime-local" name="bankCreditedAt" /></label>
      </div>
      <label className="field">Note to the captain (required for a correction)<textarea name="note" maxLength={500} /></label>
      <label className="check-field"><input type="checkbox" name="releaseUtr" /> Release the UTR during correction if the bank record shows it belongs to another team.</label>
      <div className="actions">
        <button className="button green compact" value="approved" disabled={busy}>Approve payment</button>
        <button className="button secondary compact" value="needs_correction" disabled={busy}>Request correction</button>
        <button className="button secondary compact" type="button" disabled={busy} onClick={() => setSelected(undefined)}>Close</button>
      </div>
    </form>}
  </section>;
}

type RecentCheckIn = {
  participant_id: string;
  checked_in_at: string;
  participants: { name: string; teams: { name: string } };
};
type EntryTeam = TeamRoster & { check_ins: AttendanceRow | AttendanceRow[] | null };

export function EntryDesk({ request }: { request: StaffApi }) {
  const [team, setTeam] = useState<EntryTeam>();
  const [selected, setSelected] = useState<string[]>([]);
  const [camera, setCamera] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [recent, setRecent] = useState<RecentCheckIn[]>();
  const [recentError, setRecentError] = useState("");
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    let active = true;
    setRecentError("");
    void request<{ attendance: RecentCheckIn[] }>("recent-check-ins")
      .then(({ attendance }) => { if (active) setRecent(attendance); })
      .catch(failure => { if (active) setRecentError(errorMessage(failure)); });
    return () => { active = false; };
  }, [request, revision]);

  const lookup = useCallback(async (key: "passToken" | "teamReference", value: string) => {
    setCamera(false);
    setBusy(true);
    setTeam(undefined);
    setSelected([]);
    setError("");
    setNotice("");
    try {
      const result = await request<{ team: EntryTeam }>("lookup", json({ [key]: value.trim() }));
      setTeam(result.team);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }, [request]);

  const onScan = useCallback((code: string) => { void lookup("passToken", code); }, [lookup]);
  const present = team?.participants.filter((member) => attendanceTime(member.attendance)).length ?? 0;
  const legacyCheckIn = attendanceTime(team?.check_ins);

  async function checkIn(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!team || !selected.length || busy) return;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{ team: EntryTeam; result: string }>("check-in", json({
        teamReference: team.reference_id, participantIds: selected,
      }));
      setTeam(result.team);
      setSelected([]);
      setRevision(current => current + 1);
      setNotice(result.result === "already_checked_in" ? "The selected participants were already checked in." : "Participant attendance saved.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <section className="panel entry-controls">
      <div className="stack scan-area">
        {camera && <Scanner onScan={onScan} />}
        <button className="button secondary" disabled={busy} onClick={() => setCamera(!camera)}>{camera ? "Stop camera" : "Scan team QR"}</button>
      </div>
      <form className="stack" onSubmit={(event) => {
        event.preventDefault();
        void lookup("teamReference", String(new FormData(event.currentTarget).get("team")));
      }}>
        <label className="field">Team Reference ID<input name="team" required autoComplete="off" placeholder="AF-100001" /></label>
        <button className="button green" disabled={busy}>Find team</button>
        <p>For a manual lookup, verify the participants’ college IDs at the desk.</p>
      </form>
    </section>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    {busy && <p className="notice" role="status">Working…</p>}
    {team && <form className="panel stack" onSubmit={checkIn}>
      <h2>{team.name}</h2>
      <p className="break-text">{team.reference_id}{team.track && " · " + team.track}</p>
      <p className="notice">{paymentLabels[team.payment_status]} · {present} of {team.participants.length} present</p>
      {legacyCheckIn && <p className="notice">Team-level check-in recorded {istDate(legacyCheckIn)}. Confirm each participant’s attendance below.</p>}
      <fieldset className="stack" disabled={busy || team.payment_status !== "approved"}>
        <legend>Confirm participants present</legend>
        {[...team.participants].sort((a, b) => a.position - b.position).map((member) => {
          const time = attendanceTime(member.attendance);
          return <label className="check-field" key={member.id}>
            <input type="checkbox" disabled={Boolean(time)} checked={Boolean(time) || selected.includes(member.id)} onChange={(event) =>
              setSelected((current) => event.target.checked ? [...current, member.id] : current.filter((id) => id !== member.id))} />
            {member.name}{member.position === 1 && " (captain)"}{time && " · Present " + istDate(time)}
          </label>;
        })}
      </fieldset>
      <button className="button green" disabled={busy || team.payment_status !== "approved" || !selected.length}>Confirm check-in</button>
    </form>}
    <section className="panel stack">
      <div className="actions"><h2>Recent check-ins</h2>
        <button className="button secondary compact" onClick={() => setRevision(current => current + 1)}>Refresh attendance</button>
      </div>
      {recentError ? <p className="notice error" role="alert">{recentError}</p> : !recent ? <p role="status">Loading attendance?</p>
        : recent.length === 0 ? <p>No participants have checked in.</p>
        : <div className="table-scroll"><table><thead><tr><th>Participant</th><th>Team</th><th>Time (IST)</th></tr></thead>
          <tbody>{recent.map(row => <tr key={row.participant_id}><th scope="row">{row.participants.name}</th>
            <td>{row.participants.teams.name}</td><td>{istDate(row.checked_in_at)}</td></tr>)}</tbody>
        </table></div>}
    </section>
  </>;
}
