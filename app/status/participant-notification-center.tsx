"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { api, errorMessage, istDate, json } from "@/lib/frontend";
import type { ParticipantNotification, ParticipantNotificationPage } from "@/lib/participant-notifications";
import styles from "./participant-notification-center.module.css";

const categories = {
  announcement: "Announcement",
  schedule: "Schedule",
  result: "Result",
  payment: "Payment",
} as const;

const destinations = {
  "/dashboard/payment": "Selection and payment",
  "/dashboard/pass": "Entry pass and attendance",
  "/dashboard/round-one": "Round 1 submission",
  "/dashboard/submission": "Final submission",
} as const;

type Change = { action: "read-all" } | { action: "set-read"; id: string; read: boolean };

export function ParticipantNotificationCenter({ onUnreadChange }: { onUnreadChange: (count: number) => void }) {
  const [data, setData] = useState<ParticipantNotificationPage>();
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [page, setPage] = useState(0);
  const [revision, setRevision] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ page: String(page), unread: unreadOnly ? "1" : "0" });
    void api<ParticipantNotificationPage>("round/notifications?" + query, { signal: controller.signal })
      .then(result => {
        if (controller.signal.aborted) return;
        if (!result.items.length && page > 0) {
          setPage(page - 1);
          return;
        }
        setData(result);
        onUnreadChange(result.unread);
      })
      .catch(failure => {
        if (!controller.signal.aborted) setError(errorMessage(failure));
      });
    return () => controller.abort();
  }, [page, unreadOnly, revision, onUnreadChange]);

  function refresh() {
    setError("");
    setNotice("");
    setData(undefined);
    setRevision(value => value + 1);
  }

  async function change(input: Change) {
    setSaving(true);
    setError("");
    setNotice("");
    try {
      await api("round/notifications", json(input));
      setData(undefined);
      setRevision(value => value + 1);
      setNotice(input.action === "read-all" ? "All notifications marked as read."
        : input.read ? "Notification marked as read." : "Notification marked as unread.");
    } catch (failure) {
      setError(errorMessage(failure));
    } finally {
      setSaving(false);
    }
  }

  function filter(unread: boolean) {
    setPage(0);
    setUnreadOnly(unread);
    refresh();
  }

  return <section className="panel stack" aria-label="Team notifications">
    <div className={styles.heading}>
      <h2>Team notifications</h2>
      <span className={styles.status} aria-live="polite">{data ? data.unread + " unread" : ""}</span>
    </div>
    <div className="actions" role="group" aria-label="Notification controls">
      <button type="button" className={unreadOnly ? "button secondary compact" : "button green compact"}
        aria-pressed={!unreadOnly} disabled={saving} onClick={() => filter(false)}>All</button>
      <button type="button" className={unreadOnly ? "button green compact" : "button secondary compact"}
        aria-pressed={unreadOnly} disabled={saving} onClick={() => filter(true)}>Unread</button>
      <button type="button" className="button secondary compact" disabled={saving || !data?.unread}
        onClick={() => void change({ action: "read-all" })}>Mark all as read</button>
      <button type="button" className="button secondary compact" disabled={saving} onClick={refresh}>Refresh</button>
    </div>
    {error && <p className="notice error" role="alert">{error}</p>}
    {notice && <p className="notice success" role="status">{notice}</p>}
    {!data && !error && <p role="status">Loading notifications…</p>}
    {data?.items.length === 0 && <p className="notice">{unreadOnly ? "You’re all caught up." : "No notifications yet."}</p>}
    {!!data?.items.length && <ul className={`stack ${styles.feed}`}>
      {data.items.map(item => <NotificationItem key={item.id} item={item} busy={saving}
        onToggle={() => void change({ action: "set-read", id: item.id, read: !item.read_at })} />)}
    </ul>}
    {(page > 0 || data?.hasMore) && <div className="actions">
      <button type="button" className="button secondary compact" disabled={!page || saving || !data}
        onClick={() => { setPage(page - 1); refresh(); }}>Previous</button>
      <span>Page {page + 1}</span>
      <button type="button" className="button secondary compact" disabled={!data?.hasMore || saving}
        onClick={() => { setPage(page + 1); refresh(); }}>Next</button>
    </div>}
  </section>;
}

function NotificationItem({ item, busy, onToggle }: { item: ParticipantNotification; busy: boolean; onToggle: () => void }) {
  return <li className={`notice stack ${!item.read_at ? styles.unread : ""}`}>
    <div className={styles.heading}>
      <div className={styles.meta}>
        <span>{categories[item.kind]}</span>
        {item.important && <strong className={styles.important}>Important</strong>}
        {!item.read_at && <strong className={styles.status}>Unread</strong>}
      </div>
      <time dateTime={item.published_at} className={styles.meta}>{istDate(item.published_at)} IST</time>
    </div>
    <h3 className="break-text">{item.title}</h3>
    <p className="policy-text">{item.body}</p>
    {item.deadline && <p><strong>Payment cutoff</strong> <time dateTime={item.deadline}>{istDate(item.deadline)} IST</time></p>}
    <div className="actions">
      {item.link && <Link className="button secondary compact" href={item.link}>{destinations[item.link]}</Link>}
      <button className="button secondary compact" type="button" disabled={busy} onClick={onToggle}
        aria-label={(item.read_at ? "Mark as unread: " : "Mark as read: ") + item.title}>
        {item.read_at ? "Mark as unread" : "Mark as read"}
      </button>
    </div>
  </li>;
}
