"use client";

import { api, json } from "@/lib/frontend";
import { browserSupabase } from "@/lib/browser-supabase";
import type { AnnouncementHistory, AnnouncementStore } from "@/lib/announcements";
import { AnnouncementPanel } from "./announcement-panel";

async function authorization() {
  const { data, error } = await browserSupabase().auth.getSession();
  if (error || !data.session) throw new Error("Sign in as an administrator to manage announcements.");
  return { Authorization: "Bearer " + data.session.access_token };
}

const store: AnnouncementStore = {
  async list(page) {
    return api<AnnouncementHistory>("staff/announcements?page=" + page, { headers: await authorization() });
  },
  async change(change) {
    const init = json(change);
    const headers = new Headers(init.headers);
    headers.set("Authorization", (await authorization()).Authorization);
    await api("staff/announcements", { ...init, headers });
  },
};

export function AnnouncementPreview() {
  return <AnnouncementPanel store={store} />;
}
