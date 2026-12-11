export const announcementAudiences = {
  registered: "All registered teams",
  verified: "Teams with verified payment",
  judges: "Judges",
  organizers: "Organizers",
} as const;

export type AnnouncementAudience = keyof typeof announcementAudiences;

export type Announcement = {
  id: string;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  important: boolean;
  revision: number;
  scheduled_at: string | null;
  published_at: string | null;
  updated_at: string;
  accepted: number;
  pending: number;
  failed: number;
};

export type AnnouncementChange = {
  action: "save";
  id: string;
  revision: number | null;
  title: string;
  body: string;
  audience: AnnouncementAudience;
  important: boolean;
  mode: "draft" | "schedule" | "publish";
  schedule: string | null;
} | {
  action: "delete";
  id: string;
  revision: number;
};

export type AnnouncementHistory = { items: Announcement[]; hasMore: boolean };

export type AnnouncementStore = {
  list(page: number): Promise<AnnouncementHistory>;
  change(change: AnnouncementChange): Promise<void>;
};
