"use client";

import { useState, type FormEvent } from "react";
import { api, json } from "@/lib/frontend";
import styles from "./forge-oath.module.css";

export function DesignRating({ token }: { token?: string }) {
  const [rating, setRating] = useState(0);
  const [status, setStatus] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!rating || status === "sending" || status === "sent") return;
    setStatus("sending");
    try {
      await api("round/design-rating", json({ rating, token }));
      setStatus("sent");
    } catch {
      setStatus("failed");
    }
  }

  return <form aria-label="Website design feedback" className={styles.rating} onSubmit={submit}>
    <fieldset disabled={status === "sending" || status === "sent"}>
      <legend>How would you rate the website design? <span>(optional)</span></legend>
      <div className={styles.stars}>
        {[1, 2, 3, 4, 5].map(value => <label key={value}>
          <input type="radio" name="design-rating" value={value} checked={rating === value}
            aria-label={value === 1 ? "1 star" : `${value} stars`} onChange={() => setRating(value)} />
          <span aria-hidden="true" data-filled={value <= rating}>{value <= rating ? "★" : "☆"}</span>
        </label>)}
      </div>
    </fieldset>
    {status !== "sent" && <button type="submit" className={styles.secondary} disabled={!rating || status === "sending"}>
      {status === "sending" ? "Sending…" : "Send rating"}
    </button>}
    {status === "sent" && <p role="status">Thanks for rating the website design.</p>}
    {status === "failed" && <p role="alert">The rating couldn’t be sent. Please try again.</p>}
  </form>;
}
