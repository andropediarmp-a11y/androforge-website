"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { errorMessage, istDate, json } from "@/lib/frontend";
import { textField } from "@/lib/round-frontend";
import { screeningRubric } from "@/lib/round-workflow";
import type { StaffApi } from "./operations";

type Filter = "all" | "initial" | "first" | "second" | "verified";
type Criterion = { name: string; weight: number };
type Candidate = {
  team_id: string;
  name: string;
  college: string;
  track: string;
  submission_id: string;
  title: string;
  version: number;
  created_at: string;
  completed_passes: number;
  final_score: number | null;
  result_rank: number | null;
  result_status: string | null;
};
type Review = {
  pass: number; reviewer: string; scores: Record<string, number>; total: number; remarks: string; reviewed_at: string;
};
type Workspace = {
  team: Candidate;
  repo: string | null;
  presentation: { name: string; download: string; preview: string | null } | null;
  driveUrl: string | null;
  history: Review[];
};
type Queue = {
  teams: Candidate[];
  hasMore: boolean;
  counts: Record<Exclude<Filter, "all"> | "total", number>;
  settings: {
    rubric: Criterion[] | null; closesAt: string; resultsOpenAt: string; resultsPublishedAt: string | null;
    canScore: boolean; canPublish: boolean;
  };
};
type Ranked = Pick<Candidate, "team_id" | "name" | "track" | "final_score" | "result_rank">;
type Slides = { submissionId: string; total: number; slides: { number: number; text: string[] }[] };

const filters: [Filter, string][] = [
  ["all", "All submissions"], ["initial", "Initial scoring"], ["first", "First re-verification"],
  ["second", "Second re-verification"], ["verified", "Verified"],
];
const passes = ["Initial scoring", "First re-verification", "Second re-verification"];
const suggestedRubric = screeningRubric.map(([name, weight]) => name + " | " + weight).join("\n");
const endpoint = "round/admin/evaluations";

function scoreText(score: number) {
  return score.toFixed(2);
}

function Scorecard({ workspace, rubric, open, onSave }: {
  workspace: Workspace; rubric: Criterion[]; open: boolean;
  onSave: (pass: number, scores: Record<string, number>, remarks: string) => Promise<void>;
}) {
  const previous = workspace.history.at(-1);
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(Object.entries(previous?.scores ?? {}).map(([name, score]) => [name, String(score)])),
  );
  const [busy, setBusy] = useState(false);
  const pass = workspace.team.completed_passes + 1;
  if (pass > 3) return <p className="notice success">Verified score {scoreText(workspace.team.final_score ?? 0)} / 100</p>;
  if (!open) return <p className="notice">Round 1 scores are locked after results are published.</p>;
  if (!rubric.length) return <p className="notice">Save the scoring rubric before recording the first review.</p>;

  const total = rubric.reduce((sum, criterion) => sum + Number(values[criterion.name] || 0) * criterion.weight / 10, 0);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const form = new FormData(event.currentTarget);
    const scores = Object.fromEntries(rubric.map(criterion => [criterion.name, Number(values[criterion.name])]));
    setBusy(true);
    try {
      await onSave(pass, scores, textField(form, "remarks"));
    } finally {
      setBusy(false);
    }
  }

  return <form className="stack" onSubmit={submit}>
    <h3>{passes[pass - 1]}</h3>
    {previous && <p>Review the evidence and confirm or adjust the previous scores.</p>}
    <div className="field-grid">{rubric.map(criterion => <label className="field" key={criterion.name}>
      {criterion.name} / 10 ({criterion.weight}%)
      <input type="number" min="0" max="10" step="1" required value={values[criterion.name] ?? ""}
        onChange={event => setValues(current => ({ ...current, [criterion.name]: event.target.value }))} />
    </label>)}</div>
    <label className="field">Review notes<textarea name="remarks" maxLength={2500} /></label>
    <p>Weighted score <strong>{scoreText(total)} / 100</strong></p>
    <button className="button green" disabled={busy}>{busy ? "Saving…" : "Save " + passes[pass - 1].toLowerCase()}</button>
  </form>;
}

export function RoundReviewDesk({ request }: { request: StaffApi }) {
  const [queue, setQueue] = useState<Queue>();
  const [workspace, setWorkspace] = useState<Workspace>();
  const [slides, setSlides] = useState<Slides>();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [ranking, setRanking] = useState<Ranked[]>();
  const [hasBoundaryTie, setHasBoundaryTie] = useState(false);
  const [approvedTies, setApprovedTies] = useState(false);
  const [working, setWorking] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");
  const workspaceHeading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    let active = true;
    const params = new URLSearchParams({ page: String(page), filter, q: search });
    void request<Queue>(endpoint + "?" + params).then(value => {
      if (!active) return;
      if (page > 0 && value.teams.length === 0) setPage(page - 1);
      else setQueue(value);
    }).catch(failure => { if (active) setError(errorMessage(failure)); });
    return () => { active = false; };
  }, [request, page, filter, search, revision]);

  async function getWorkspace(teamId: string) {
    return request<Workspace>(endpoint + "/workspace", json({ teamId }));
  }

  async function openWorkspace(teamId: string) {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const value = await getWorkspace(teamId);
      setWorkspace(value);
      requestAnimationFrame(() => workspaceHeading.current?.focus());
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  async function saveRubric(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const rubric = textField(form, "rubric").split("\n").filter(line => line.trim()).map(line => {
      const [name, weight] = line.split("|");
      return { name: name.trim(), weight: Number(weight) };
    });
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await request(endpoint + "/rubric", json({ rubric }));
      setRevision(current => current + 1);
      setNotice("Rubric saved. You can score submitted projects now.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  async function saveReview(pass: number, scores: Record<string, number>, remarks: string) {
    if (!workspace) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const { team_id: teamId, submission_id: submissionId } = workspace.team;
      await request(endpoint + "/score", json({ teamId, submissionId, pass, scores, remarks }));
      setWorkspace(await getWorkspace(teamId));
      setNotice(pass === 3 ? "Second re-verification saved. The score is ready for ranking." : passes[pass - 1] + " saved.");
      setRevision(current => current + 1);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  async function previewPowerPoint(submissionId: string) {
    setWorking(true);
    setError("");
    try {
      const result = await request<Omit<Slides,"submissionId">>(endpoint + "/slides", json({ submissionId }));
      setSlides({ submissionId, ...result });
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  async function buildShortlist() {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      const result = await request<{
        teams: Ranked[]; tiesAtSelectionBoundary: boolean; tiesAtWaitlistBoundary: boolean;
      }>(endpoint + "/ranking");
      const tiedRanks = result.teams.some((team, index) => index > 0 && team.final_score === result.teams[index - 1].final_score);
      setRanking(result.teams);
      setHasBoundaryTie(result.tiesAtSelectionBoundary || result.tiesAtWaitlistBoundary || tiedRanks);
      setApprovedTies(false);
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  function move(index: number, target: number) {
    if (!ranking?.[target] || ranking[index].final_score !== ranking[target].final_score) return;
    const next = [...ranking];
    [next[index], next[target]] = [next[target], next[index]];
    setRanking(next);
    setApprovedTies(false);
  }

  async function publish() {
    if (!ranking?.length || !window.confirm("Publish the approved Round 1 ranking and queue result emails for all teams?")) return;
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await request("round/admin/publish", json({ rankings: ranking.map(team => team.team_id) }));
      setRanking(undefined);
      setRevision(current => current + 1);
      setNotice("Results published. Team result emails are queued.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  async function processInvitations() {
    setWorking(true);
    setError("");
    setNotice("");
    try {
      await request("round/admin/advance", json({}));
      setNotice("Selection schedule checked and due emails queued.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setWorking(false);
    }
  }

  const settings = queue?.settings;
  const recent = workspace?.team;
  const allVerified = !!queue?.counts.total && queue.counts.total === queue.counts.verified;
  return <section className="panel stack" id="round-one-reviews">
    <header className="stack">
      <h2>Round 1 evaluations</h2>
      <p>Score each submission, confirm or adjust it in two re-verifications, then publish the shortlist from the verified scores.</p>
    </header>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    {queue && <div className="actions" aria-label="Review queues">{filters.map(([value, label]) => <button
      key={value} className={"button compact" + (value === filter ? "" : " secondary")} aria-pressed={value === filter}
      onClick={() => { setFilter(value); setPage(0); }}>
      {label} ({queue.counts[value === "all" ? "total" : value]})
    </button>)}</div>}
    {settings && <details>
      <summary>Round 1 scoring rubric</summary>
      <form className="stack settings-form" key={JSON.stringify(settings.rubric)} onSubmit={saveRubric}>
        <label className="field">Criteria and weights (name | weight, one per line)
          <textarea name="rubric" required defaultValue={settings.rubric?.map(item => item.name + " | " + item.weight).join("\n") ?? suggestedRubric}
            readOnly={queue.counts.initial !== queue.counts.total || !!settings.resultsPublishedAt} />
        </label>
        <p>Weights total 100. Saving the first review freezes the rubric.</p>
        <button className="button secondary compact"
          disabled={working || queue.counts.initial !== queue.counts.total || !!settings.resultsPublishedAt}>Save rubric</button>
      </form>
    </details>}
    <label className="field">Find a team<input type="search" value={search} maxLength={120} placeholder="Search by team name"
      onChange={event => { setSearch(event.target.value); setPage(0); }} /></label>
    {queue?.teams.length ? <div className="table-scroll"><table>
      <thead><tr><th scope="col">Team</th><th scope="col">Submission</th><th scope="col">Review status</th><th scope="col">Verified score</th><th scope="col">Action</th></tr></thead>
      <tbody>{queue.teams.map(team => <tr key={team.team_id}>
        <th scope="row">{team.name}<small>{team.track} · {team.college}</small></th>
        <td>{team.title}<small>Revision {team.version}</small></td>
        <td>{team.result_rank ? "Published rank " + team.result_rank
          : team.completed_passes === 3 ? "Verified" : passes[team.completed_passes]}</td>
        <td>{team.final_score === null ? "—" : scoreText(team.final_score)}</td>
        <td><div className="actions">
          <button className="button secondary compact" disabled={working}
            onClick={() => void openWorkspace(team.team_id)}>Review submission</button>
          {ranking?.length === 60 && team.final_score === ranking.at(-1)?.final_score &&
            !ranking.some(item => item.team_id === team.team_id) && <button type="button" className="button secondary compact"
              onClick={() => { setRanking([...ranking.slice(0, -1), team]); setApprovedTies(false); }}>
              Replace last tied team
            </button>}
        </div></td>
      </tr>)}</tbody>
    </table></div> : <p>{queue ? "No submissions match this queue." : "Loading Round 1 submissions…"}</p>}
    <div className="actions">
      <button className="button secondary compact" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous</button>
      <button className="button secondary compact" disabled={!queue?.hasMore} onClick={() => setPage(page + 1)}>Next</button>
    </div>

    {workspace && recent && <section className="panel stack">
      <h3 ref={workspaceHeading} tabIndex={-1}>{recent.name} · {recent.title}</h3>
      <p>Revision {recent.version} submitted {istDate(recent.created_at)} IST</p>
      <div className="review-workspace">
        <div className="stack">
          <h3>Submission evidence</h3>
          {workspace.driveUrl && <a className="button secondary compact" href={workspace.driveUrl}
            target="_blank" rel="noreferrer">Open presentation in Google Drive</a>}
          {workspace.repo && <a className="button secondary compact" href={workspace.repo}
            target="_blank" rel="noreferrer">Open GitHub repository</a>}
          {workspace.presentation && <>
            <div className="actions">
              <a className="button secondary compact" href={workspace.presentation.download}
                rel="noreferrer" target="_blank">Download {workspace.presentation.name}</a>
              <button className="button secondary compact" disabled={working}
                onClick={() => void openWorkspace(recent.team_id)}>Refresh file links</button>
              {workspace.presentation.name.toLowerCase().endsWith(".pptx") && <button className="button secondary compact"
                disabled={working} onClick={() => void previewPowerPoint(recent.submission_id)}>Preview slide text</button>}
            </div>
            {workspace.presentation.preview && <iframe className="review-preview" src={workspace.presentation.preview}
              referrerPolicy="no-referrer" title={"Presentation for " + recent.name} />}
          </>}
          {slides?.submissionId === recent.submission_id && <section className="stack review-slides" aria-label="PowerPoint slide text">
            <p>{slides.slides.length ? "Text preview · " + slides.slides.length + " of " + slides.total + " slides" : "No readable slide text. Open the original presentation."}</p>
            {slides.slides.map(slide => <details key={slide.number} open={slide.number === 1}>
              <summary>Slide {slide.number}</summary>
              {slide.text.length ? <p className="policy-text">{slide.text.join("\n")}</p> : <p>Open the original presentation to view this slide.</p>}
            </details>)}
          </section>}
          {!!workspace.history.length && <details open>
            <summary>Review history</summary>
            <ol className="roster">{workspace.history.map(review => <li key={review.pass}>
              <strong>{passes[review.pass - 1]} · {scoreText(review.total)} / 100</strong>
              <span>{istDate(review.reviewed_at)} IST</span>
              <span className="break-text">Organizer {review.reviewer}</span>
              {review.remarks && <p className="policy-text">{review.remarks}</p>}
              <small>{Object.entries(review.scores).map(([name, score]) => name + " " + score + "/10").join(" · ")}</small>
            </li>)}</ol>
          </details>}
        </div>
        <Scorecard key={recent.submission_id + ":" + recent.completed_passes} workspace={workspace}
          rubric={settings?.rubric ?? []} open={settings?.canScore ?? false} onSave={saveReview} />
      </div>
    </section>}

    <section className="stack">
      <h3>Top 50 and waitlist</h3>
      {settings?.resultsPublishedAt ? <>
        <p role="status">Results published {istDate(settings.resultsPublishedAt)} IST</p>
        <button className="button secondary compact" disabled={working} onClick={() => void processInvitations()}>
          Process due invitations and confirmations
        </button>
      </> : <>
        <p>{allVerified ? "All submissions are verified. Review the top 50 and the next 10 waitlisted teams."
          : "The shortlist is available after every submission has completed both re-verifications."}</p>
        <button className="button secondary compact" disabled={!allVerified || working} onClick={() => void buildShortlist()}>
          Review ranked shortlist
        </button>
        {ranking && <>
          <div className="table-scroll"><table>
            <thead><tr><th scope="col">Rank</th><th scope="col">Team</th><th scope="col">Score / 100</th><th scope="col">Result</th><th scope="col">Tie order</th></tr></thead>
            <tbody>{ranking.map((team, index) => <tr key={team.team_id}>
              <td>{index + 1}</td><th scope="row">{team.name}<small>{team.track}</small></th>
              <td>{team.final_score === null ? "—" : scoreText(team.final_score)}</td>
              <td>{index < 50 ? "Selected" : "Waitlist"}</td>
              <td><div className="actions">
                {ranking[index - 1]?.final_score === team.final_score && <button className="button secondary compact"
                  aria-label={"Move " + team.name + " up"} onClick={() => move(index, index - 1)}>↑</button>}
                {ranking[index + 1]?.final_score === team.final_score && <button className="button secondary compact"
                  aria-label={"Move " + team.name + " down"} onClick={() => move(index, index + 1)}>↓</button>}
              </div></td>
            </tr>)}</tbody>
          </table></div>
          {hasBoundaryTie && <label className="check-field">
            <input type="checkbox" checked={approvedTies} onChange={event => setApprovedTies(event.target.checked)} />
            I verified the ordering of tied scores using the organizer-approved tie-break rules.
          </label>}
          {!settings?.canPublish && settings && <p>Publication opens {istDate(settings.resultsOpenAt)} IST.</p>}
          <button className="button green" disabled={working || !allVerified || !settings?.canPublish || (hasBoundaryTie && !approvedTies)}
            onClick={() => void publish()}>Publish top 50 and waitlist</button>
        </>}
      </>}
    </section>
  </section>;
}
