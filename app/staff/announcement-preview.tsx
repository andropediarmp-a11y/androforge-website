"use client";

import { useState } from "react";
import { textField } from "@/lib/round-frontend";

const audiences = ["All registered teams", "Teams with verified payment", "Judges", "Organizers"] as const;
type Draft = { title: string; audience: string; body: string };

export function AnnouncementPreview() {
  const [preview, setPreview] = useState<Draft>();
  const [copied, setCopied] = useState("");

  return <div className="form-grid">
    <form className="panel stack" onSubmit={event => {
      event.preventDefault();
      const form = new FormData(event.currentTarget);
      const draft = { title: textField(form, "title"), audience: textField(form, "audience"), body: textField(form, "body") };
      setCopied("");
      if (draft.title && draft.body) setPreview(draft);
    }}>
      <h2>Draft an announcement</h2>
      <label className="field">Title<input name="title" maxLength={150} required /></label>
      <label className="field">Audience<select name="audience">{audiences.map(audience => <option key={audience}>{audience}</option>)}</select></label>
      <label className="field">Message<textarea name="body" rows={7} maxLength={6000} required /></label>
      <button className="button">Preview announcement</button>
    </form>
    <section className="panel stack" aria-live="polite">
      <h2>Preview</h2>
      {preview ? <>
        <p>Audience · {preview.audience}</p><h3 className="break-text">{preview.title}</h3><p className="policy-text">{preview.body}</p>
        <button className="button secondary compact" onClick={async () => {
          try {
            await navigator.clipboard.writeText(preview.title + "\n\n" + preview.body);
            setCopied("Announcement copied.");
          } catch { setCopied("Select and copy the preview text."); }
        }}>Copy announcement</button>
        <p role="status">{copied}</p>
      </> : <p>Your draft will appear here when you select Preview announcement.</p>}
    </section>
  </div>;
}
