"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  announcementAudiences, type Announcement, type AnnouncementAudience, type AnnouncementChange,
  type AnnouncementHistory, type AnnouncementStore,
} from "../../lib/announcements";
import styles from "./announcement-panel.module.css";

const audienceKeys = Object.keys(announcementAudiences) as AnnouncementAudience[];
const blank = { title: "", body: "", audience: "registered" as AnnouncementAudience, schedule: "", important: false };
const eventDate = new Intl.DateTimeFormat("en-IN", {
  timeZone: "Asia/Kolkata", day: "numeric", month: "short", year: "numeric",
  hour: "numeric", minute: "2-digit",
});

function dateLabel(value: string) {
  return eventDate.format(new Date(value)) + " IST";
}

function scheduleField(value: string | null) {
  return value ? new Date(Date.parse(value) + 330 * 60_000).toISOString().slice(0, 16) : "";
}

function failureText(failure: unknown) {
  return failure instanceof Error ? failure.message : "The request failed. Try again.";
}

export function AnnouncementPanel({
  store, initial,
}: {
  store: AnnouncementStore;
  initial?: { title: string; body: string; audience: AnnouncementAudience };
}) {
  const [form, setForm] = useState({ ...blank, ...initial });
  const [editing, setEditing] = useState<Announcement>();
  const [previewing, setPreviewing] = useState<Announcement>();
  const [history, setHistory] = useState<AnnouncementHistory>();
  const [page, setPage] = useState(0);
  const [refresh, setRefresh] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirmation, setConfirmation] = useState<AnnouncementChange>();
  const newId = useRef<string | null>(null);
  const titleInput = useRef<HTMLInputElement>(null);
  const confirmationHeading = useRef<HTMLHeadingElement>(null);
  const working = useRef(false);

  useEffect(() => {
    let active = true;
    void store.list(page).then(result => { if (active) setHistory(result); })
      .catch(failure => { if (active) setError(failureText(failure)); });
    return () => { active = false; };
  }, [page, refresh, store]);

  useEffect(() => {
    if (confirmation) confirmationHeading.current?.focus();
  }, [confirmation]);

  function clearForm() {
    newId.current = null;
    setEditing(undefined);
    setPreviewing(undefined);
    setForm(blank);
  }

  function edit(item: Announcement) {
    setError("");
    setNotice("");
    setEditing(item);
    setPreviewing(undefined);
    setForm({
      title: item.title, body: item.body, audience: item.audience,
      schedule: scheduleField(item.scheduled_at), important: item.important,
    });
    titleInput.current?.focus();
  }

  async function submit(change: AnnouncementChange) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await store.change(change);
      if (change.action === "save" || editing?.id === change.id) clearForm();
      if (previewing?.id === change.id) setPreviewing(undefined);
      setNotice(change.action === "delete" ? "Announcement deleted." : {
        draft: "Draft saved.",
        schedule: "Announcement scheduled.",
        publish: "Announcement queued for publication.",
      }[change.mode]);
      setPage(0);
      setRefresh(current => current + 1);
    } catch (failure) {
      setError(failureText(failure));
    } finally {
      setConfirmation(undefined);
      setBusy(false);
      working.current = false;
    }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null;
    const mode = submitter?.value === "publish" ? "publish" : submitter?.value === "schedule" ? "schedule" : "draft";
    const title = form.title.trim();
    const body = form.body.trim();
    if (!title || !body) {
      setError("Enter a title and message.");
      return;
    }
    const schedule = mode === "schedule" && form.schedule ? new Date(form.schedule + ":00+05:30") : null;
    if (mode === "schedule" && (!schedule || !(schedule.getTime() > Date.now()))) {
      setError("Choose a future date and time in IST.");
      return;
    }
    if (!editing) newId.current ??= crypto.randomUUID();
    const change: AnnouncementChange = {
      action: "save", id: editing?.id ?? newId.current!, revision: editing?.revision ?? null,
      title, body, audience: form.audience, important: form.important, mode, schedule: schedule?.toISOString() ?? null,
    };
    setError("");
    if (mode === "draft") void submit(change);
    else setConfirmation(change);
  }

  const preview = previewing ?? form;
  const disabled = busy || !!confirmation;

  return <div className={`stack ${styles.workspace}`}>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    <div className={`form-grid ${styles.composer}`}>
      <form className="panel stack" onSubmit={save}>
        <div className={styles.heading}>
          <h2>{editing ? "Edit announcement" : "Draft an announcement"}</h2>
          {editing && <button type="button" className="button secondary compact" disabled={disabled} onClick={clearForm}>New draft</button>}
        </div>
        <label className="field">Title
          <input ref={titleInput} required maxLength={150} value={form.title} disabled={disabled}
            onChange={event => { setPreviewing(undefined); setForm({ ...form, title: event.target.value }); }} />
        </label>
        <label className="field">Audience
          <select value={form.audience} disabled={disabled} onChange={event => {
            setPreviewing(undefined);
            setForm({ ...form, audience: event.target.value as AnnouncementAudience });
          }}>
            {audienceKeys.map(key => <option key={key} value={key}>{announcementAudiences[key]}</option>)}
          </select>
        </label>
        <label className="field">Message
          <textarea required rows={5} maxLength={6000} value={form.body} disabled={disabled}
            onChange={event => { setPreviewing(undefined); setForm({ ...form, body: event.target.value }); }} />
        </label>
        <label className="field">Schedule for later (IST)
          <input type="datetime-local" value={form.schedule} disabled={disabled}
            onChange={event => setForm({ ...form, schedule: event.target.value })} />
        </label>
        {(form.audience === "registered" || form.audience === "verified") &&
          <label className="check-field"><input type="checkbox" checked={form.important} disabled={disabled}
            onChange={event => setForm({ ...form, important: event.target.checked })} />
            Mark as important in the team dashboard
          </label>}
        <div className={`actions ${styles.actions}`}>
          <button className="button secondary compact" value="draft" disabled={disabled}>Save draft</button>
          <button className="button secondary compact" value="schedule" disabled={disabled || !form.schedule}>Schedule</button>
          <button className="button green compact" value="publish" disabled={disabled}>Publish now</button>
        </div>
      </form>
      <section className={`panel stack ${styles.preview}`} aria-label="Announcement preview">
        <div className={styles.heading}>
          <h2>Email preview</h2>
          {previewing && <button type="button" className="button secondary compact" onClick={() => setPreviewing(undefined)}>Back to draft</button>}
        </div>
        <p className={styles.meta}>To · {announcementAudiences[preview.audience]}</p>
        <div className={`notice stack ${styles.message}`}>
          <h3 className="break-text">{preview.title.trim() || "Announcement title"}</h3>
          <p className="policy-text">{preview.body.trim() || "Your message will appear here as you type."}</p>
        </div>
        <p className={styles.meta}>Team announcements go to team leaders.</p>
        <div className="actions">
          <button type="button" className="button secondary compact" disabled={!preview.title.trim() || !preview.body.trim()}
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(preview.title.trim() + "\n\n" + preview.body.trim());
                setNotice("Announcement copied.");
              } catch {
                setError("Select and copy the preview text.");
              }
            }}>Copy announcement</button>
        </div>
      </section>
    </div>
    {confirmation && <section className="panel stack" aria-label="Confirm announcement action">
      <h2 ref={confirmationHeading} tabIndex={-1}>{confirmation.action === "delete" ? "Delete this announcement?" :
        confirmation.mode === "publish" ? "Publish this announcement?" : "Schedule this announcement?"}</h2>
      {confirmation.action === "save" && <p>
        The message will be emailed to {announcementAudiences[confirmation.audience].toLowerCase()}
        {confirmation.schedule ? ` on ${dateLabel(confirmation.schedule)}` : " as soon as the email worker runs"}.
      </p>}
      <div className={`actions ${styles.actions}`}>
        <button className="button green compact" type="button" disabled={busy} onClick={() => void submit(confirmation)}>Confirm</button>
        <button className="button secondary compact" type="button" disabled={busy} onClick={() => setConfirmation(undefined)}>Cancel</button>
      </div>
    </section>}
    <section className="panel stack" aria-label="Announcement history">
      <div className={styles.heading}>
        <h2>Announcement history</h2>
        <button className="button secondary compact" type="button" disabled={disabled} onClick={() => setRefresh(value => value + 1)}>Refresh</button>
      </div>
      {!history && !error && <p role="status">Loading announcements…</p>}
      {history && !history.items.length && <p>No announcements on this page.</p>}
      {!!history?.items.length && <div className="table-scroll">
        <table className={styles.history}>
          <thead><tr><th scope="col">Announcement</th><th scope="col">Status</th><th scope="col">Email</th><th scope="col">Actions</th></tr></thead>
          <tbody>
            {history.items.map(item => <tr key={item.id}>
              <th scope="row"><span>{item.title}</span><small>{announcementAudiences[item.audience]}</small></th>
              <td><span className={item.published_at ? styles.published : item.scheduled_at ? styles.scheduled : styles.meta}>
                {item.published_at ? "Published" : item.scheduled_at ? "Scheduled" : "Draft"}
              </span><small>{dateLabel(item.published_at ?? item.scheduled_at ?? item.updated_at)}</small></td>
              <td>{item.published_at ? item.accepted + " accepted" : "—"}
                {item.published_at && (item.pending > 0 || item.failed > 0) &&
                  <small>{item.pending} pending · {item.failed} failed</small>}
              </td>
              <td><div className={styles.actions}>
                <button className="button secondary compact" type="button" disabled={disabled} onClick={() => setPreviewing(item)}>Preview</button>
                {!item.published_at && <>
                  <button className="button secondary compact" type="button" disabled={disabled} onClick={() => edit(item)}>Edit</button>
                  <button className="button secondary compact" type="button" disabled={disabled}
                    onClick={() => setConfirmation({ action: "delete", id: item.id, revision: item.revision })}>Delete</button>
                </>}
              </div></td>
            </tr>)}
          </tbody>
        </table>
      </div>}
      {(page > 0 || history?.hasMore) && <div className={`actions ${styles.actions}`}>
        <button className="button secondary compact" type="button" disabled={!page || disabled} onClick={() => { setHistory(undefined); setPage(page - 1); }}>Previous</button>
        <button className="button secondary compact" type="button" disabled={!history?.hasMore || disabled} onClick={() => { setHistory(undefined); setPage(page + 1); }}>Next</button>
      </div>}
    </section>
  </div>;
}
