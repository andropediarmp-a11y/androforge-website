"use client";

import { useEffect, useState, type FormEvent } from "react";
import { attendanceTime, errorMessage, json, paymentLabels, type TeamRoster } from "@/lib/frontend";
import { tracks, type EventContent } from "@/lib/workflow";
import type { StaffApi } from "./operations";

type OrganizerParticipant = TeamRoster["participants"][number] & {
  college: string | null;
  academic_year: string | null;
  department: string | null;
  email: string | null;
  phone: string | null;
  roll_number: string | null;
};
type OrganizerTeam = Omit<TeamRoster, "participants"> & {
  captain_email: string;
  participants: OrganizerParticipant[];
};
type Overview = { teams: number; participants: number; approved: number; pending: number; corrections: number; present: number; tracks: Record<string, number> };
type Settings = { content: EventContent };

const contentFields = [
  ["prizes", "Prizes"], ["judging", "Judging criteria"], ["sponsors", "Sponsors"],
  ["judges", "Judges"], ["mentors", "Mentors"], ["contact", "Support contact"], ["logistics", "Food and accommodation"],
] as const;
function istInput(value?: string | number) {
  if (value === undefined) return "";
  return new Date(new Date(value).getTime() + 330 * 60_000).toISOString().slice(0, 16);
}

export function Organizer({ request, token, reviewRevision, recordsOnly = false }: { request: StaffApi; token: string; reviewRevision: number; recordsOnly?: boolean }) {
  const [overview, setOverview] = useState<Overview>();
  const [teams, setTeams] = useState<OrganizerTeam[]>([]);
  const [page, setPage] = useState(0);
  const [filters, setFilters] = useState("");
  const [loadingTeams, setLoadingTeams] = useState(true);
  const [settings, setSettings] = useState<Settings>();
  const [revision, setRevision] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [exporting, setExporting] = useState<"participants" | "registrations" | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (recordsOnly) return;
    let active = true;
    void request<Overview>("overview").then((value) => { if (active) setOverview(value); })
      .catch((failure) => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [request, revision, reviewRevision, recordsOnly]);

  useEffect(() => {
    let active = true;
    setLoadingTeams(true);
    void request<{ teams: OrganizerTeam[] }>("teams?page=" + page + (filters ? "&" + filters : "")).then(({ teams }) => {
      if (!active) return;
      if (teams.length === 0 && page > 0) setPage(page - 1);
      else setTeams(teams);
    }).catch((failure) => { if (active) { setTeams([]); setError(errorMessage(failure)); } })
      .finally(() => { if (active) setLoadingTeams(false); });
    return () => { active = false; };
  }, [page, filters, request, revision, reviewRevision]);

  useEffect(() => {
    if (!settingsOpen) return;
    let active = true;
    void request<Settings>("settings").then((data) => { if (active) setSettings(data); })
      .catch((failure) => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [request, settingsOpen]);

  async function exportCsv(kind: "participants" | "registrations") {
    setError("");
    setExporting(kind);
    try {
      const registrations = kind === "registrations";
      const response = await fetch(registrations ? "/api/staff/export-registrations" : "/api/staff/export", {
        headers: { Authorization: "Bearer " + token },
      });
      if (!response.ok) throw new Error(registrations ? "Could not export the registrations" : "Could not export the participant roster");
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = registrations ? "androforge-registrations.csv" : "andropedia-participants.csv";
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setExporting(null);
    }
  }

  async function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const form = new FormData(event.currentTarget);
    const field = (name: string) => String(form.get(name) ?? "").trim();
    const timestamp = (name: string) => field(name) + ":00+05:30";
    try {
      await request("settings", json({
        content: {
          startsAt: field("starts") ? timestamp("starts") : undefined,
          ...Object.fromEntries(contentFields.map(([name]) => [name, field(name)])),
        },
      }));
      setNotice("Homepage settings saved.");
      setRevision((current) => current + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setBusy(false);
    }
  }

  return <>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    {!recordsOnly && <section className="panel stack">
      <div className="actions">
        <h2>Event overview</h2>
        <button className="button secondary compact" onClick={() => { setError(""); setRevision((current) => current + 1); }}>Refresh overview</button>
        <button className="button secondary compact" disabled={exporting !== null} onClick={() => void exportCsv("participants")}>{exporting === "participants" ? "Exporting…" : "Export participants (CSV)"}</button>
      </div>
      {!overview && !error && <p role="status">Loading event totals…</p>}
      {overview && <>
        <dl className="staff-metrics">{([
          ["Teams", overview.teams], ["Participants", overview.participants], ["Verified payments", overview.approved],
          ["Pending payments", overview.pending], ["Corrections requested", overview.corrections], ["Participants present", overview.present],
        ] as const).map(([label, value]) => <div className="panel" key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        <h3>Registrations by track</h3>
        {Object.keys(overview.tracks).length ? <dl className="team-details">{Object.entries(overview.tracks).sort(([a], [b]) => a.localeCompare(b))
          .map(([track, count]) => <div key={track}><dt>{track}</dt><dd>{count}</dd></div>)}</dl> : <p>No registrations yet.</p>}
      </>}
    </section>}
    <section className="panel stack">
      <h2>Registered teams</h2>
      {recordsOnly && <form className="stack" onSubmit={event => {
        event.preventDefault();
        const values = new FormData(event.currentTarget);
        const params = new URLSearchParams();
        for (const name of ["search", "track", "payment"]) {
          const value = String(values.get(name) ?? "").trim();
          if (value) params.set(name, value);
        }
        setError(""); setPage(0); setFilters(params.toString()); setRevision(current => current + 1);
      }}>
        <div className="record-filters field-grid">
          <label className="field">Search teams<input name="search" maxLength={120} placeholder="Team name or reference" /></label>
          <label className="field">Track<select name="track"><option value="">All tracks</option>
            {tracks.map(track => <option key={track}>{track}</option>)}</select></label>
          <label className="field">Payment status<select name="payment"><option value="">All payment statuses</option>
            {Object.entries(paymentLabels).map(([status, label]) => <option value={status} key={status}>{label}</option>)}</select></label>
        </div>
        <div className="actions">
          <button className="button compact" disabled={loadingTeams}>Search</button>
          <button className="button secondary compact" type="button" disabled={exporting !== null} onClick={() => void exportCsv("registrations")}>{exporting === "registrations" ? "Exporting…" : "Download all registrations (CSV)"}</button>
          <button className="button secondary compact" type="button" disabled={exporting !== null} onClick={() => void exportCsv("participants")}>Export full roster (CSV)</button>
        </div>
      </form>}
      {loadingTeams && <p role="status">Loading registrations…</p>}
      {!loadingTeams && teams.length > 0 && <div className="table-scroll"><table>
        <thead><tr><th scope="col">Team</th><th scope="col">Captain email</th><th scope="col">Track</th><th scope="col">Payment</th><th scope="col">Attendance</th><th scope="col">Roster</th></tr></thead>
        <tbody>{teams.map((team) => <tr key={team.id}>
          <th scope="row">{team.name}<small>{team.reference_id}</small></th><td>{team.captain_email}</td><td>{team.track ?? "—"}</td>
          <td>{paymentLabels[team.payment_status]}</td>
          <td>{team.participants.filter((member) => attendanceTime(member.attendance)).length} / {team.participants.length}</td>
          <td>
            <details>
              <summary>View participants ({team.participants.length})</summary>
              <div className="stack">
                {team.participants.map((participant) => <article key={participant.id} className="stack">
                  <h4 className="break-text">{participant.name} · {participant.position === 1 ? "Team leader" : `Member ${participant.position}`}</h4>
                  <dl className="team-details">
                    {([
                      ["University", participant.college],
                      ["Year of study", participant.academic_year],
                      ["Department", participant.department],
                      ["Email", participant.email],
                      ["Phone", participant.phone],
                      ["Student ID", participant.roll_number],
                    ] as const).map(([label, value]) => <div key={label}>
                      <dt>{label}</dt><dd>{value || "Not provided"}</dd>
                    </div>)}
                  </dl>
                </article>)}
              </div>
            </details>
          </td>
        </tr>)}</tbody>
      </table></div>}
      {!loadingTeams && !error && teams.length === 0 && <p>{filters ? "No teams match these filters." : "No registrations yet."}</p>}
      <div className="actions">
        <button className="button secondary compact" disabled={loadingTeams || page === 0} onClick={() => setPage(page - 1)}>Previous</button>
        <button className="button secondary compact" disabled={loadingTeams || teams.length < 50} onClick={() => setPage(page + 1)}>Next</button>
      </div>
    </section>
    {!recordsOnly && <details className="panel" onToggle={(event) => setSettingsOpen(event.currentTarget.open)}>
      <summary>Homepage settings</summary>
      {settingsOpen && !settings && !error && <p role="status">Loading event settings…</p>}
      {settings && <form className="stack settings-form" onSubmit={saveSettings}>
        <div className="field-grid">
          <label className="field">Event start for countdown (IST)<input name="starts" type="datetime-local" defaultValue={istInput(settings.content.startsAt)} /></label>
        </div>
        <h3>Homepage content</h3>
        {contentFields.map(([name, label]) =>
          <label className="field" key={name}>{label}<textarea name={name} maxLength={name === "contact" ? 500 : 3000} defaultValue={settings.content[name]} /></label>)}
        <button className="button green" disabled={busy}>{busy ? "Saving…" : "Save settings"}</button>
      </form>}
    </details>}
  </>;
}
