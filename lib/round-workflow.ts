import { z } from "zod";
import { currentTrackName, tracks } from "./workflow";

export const projectBucket = "project-presentations";
export const presentationTypes = {
  pptx: "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  pdf: "application/pdf",
} as const;

export const screeningRubric = [
  ["Problem identification & relevance", 15],
  ["Innovation & originality", 20],
  ["Technical feasibility", 20],
  ["Technical depth", 15],
  ["Real-world impact", 15],
  ["Presentation & clarity", 10],
  ["Domain relevance", 5],
] as const;

export const roundTimeline = [
  { id: "notice-board", title: "Registration", date: "Open now", detail: "Teams of 2 to 4 students from the same university can register for free, including the team leader." },
  { id: "library", title: "Round 1 submissions open", date: "23 Dec 2026", at: "2026-12-23T00:00:00+05:30" },
  { id: "checkpoint", title: "Round 1 submissions close", date: "9 Jan 2027, 11:59 PM IST", at: "2027-01-10T00:00:00+05:30" },
  { id: "watchtower", title: "Round 1 results and waitlist notifications", date: "12 Jan 2027", at: "2027-01-12T00:00:00+05:30" },
  { id: "treasury", title: "Payment window for selected teams", date: "12–14 Jan 2027", at: "2027-01-12T00:00:00+05:30", until: "2027-01-15T00:00:00+05:30", note: "Pay by 11:59 PM IST on 14 Jan.", detail: "Your seat is confirmed after the organizers verify your UPI payment proof." },
  { id: "outpost", title: "Payment window for invited waitlist teams", date: "15–16 Jan 2027", at: "2027-01-15T00:00:00+05:30", until: "2027-01-17T00:00:00+05:30", note: "If seats open, pay by 11:59 PM IST on 16 Jan.", detail: "Waitlisted teams receive payment invitations in rank order as seats become available." },
  { id: "confirmation", title: "Final confirmation for paid teams", date: "17 Jan 2027", at: "2027-01-17T00:00:00+05:30" },
  { id: "portal", title: "Hackathon at SRM Ramapuram", date: "21–22 Jan 2027", at: "2027-01-21T00:00:00+05:30", until: "2027-01-23T00:00:00+05:30" },
] as const;

export type RegistrationSchedule = { registration_opens_at: string; problems_open_at: string };
export type RegistrationResult = {
  designRatingToken?: string;
  teamReference: string;
  name: string;
  track: string;
  memberNames: string[];
  submission: "presentation" | "repository" | "pending";
  code?: string;
  problemsOpenAt?: string;
};

export function registrationProblemRelease(schedule: RegistrationSchedule, registeredAt: number) {
  if (registeredAt >= Date.parse(schedule.registration_opens_at) && registeredAt < Date.parse(schedule.problems_open_at)) {
    return schedule.problems_open_at;
  }
}

export const normalizeUniversity = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
export const registrationConsentVersion = "androforge-round-one-2027-privacy-v1";
export const andropediaSupportEmail = "andropedia.rmp@gmail.com";
export const andropediaWhatsAppCommunity = "https://chat.whatsapp.com/K4XpFaSNfq7J0EJX3w7HPI";
const label = z.string().trim().min(1).max(120);
export const teamNameRule = "Use letters, numbers, and spaces only.";
export const newTeamNameInput = z.string().max(120).refine(
  value => !/[^ \p{L}\p{M}\p{Nd}]/u.test(value) && /[\p{L}\p{Nd}]/u.test(value),
  teamNameRule,
).transform(value => value.trim());
const code = z.string().trim().regex(/^(?:[A-Za-z]{3}[0-9]{3}|[A-Za-z0-9_-]{28,48})$/, "Enter the private code from your registration email");
export const teamCredentials = z.object({ name: label, code });

export const roundMemberInput = z.object({
  name: label,
  email: z.email().max(254).transform((value) => value.toLowerCase()),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,22}$/)
    .refine((value) => value.replace(/\D/g, "").length >= 7, "Enter a valid contact number"),
  academicYear: label,
  department: label,
  college: label,
  rollNumber: label,
});

export const registrationTeamSizes = [2, 3, 4] as const;

export const roundTeamInput = z.object({
  name: newTeamNameInput,
  track: z.preprocess(value => typeof value === "string" ? currentTrackName(value) : value, z.enum(tracks)),
  members: z.array(roundMemberInput).min(registrationTeamSizes[0]).max(registrationTeamSizes[2]),
  consent: z.literal(true),
}).superRefine((team, context) => {
  if (new Set(team.members.map((member) => normalizeUniversity(member.college))).size !== 1) {
    context.addIssue({ code: "custom", path: ["members"], message: "All participants must attend the same university" });
  }
  if (new Set(team.members.map((member) => member.email)).size !== team.members.length) {
    context.addIssue({ code: "custom", path: ["members"], message: "Use a different email address for each participant" });
  }
});

const repoUrl = z.url({ protocol: /^https$/ }).max(500).refine((value) => {
  const url = new URL(value);
  return url.hostname === "github.com" && !url.port && !url.username && !url.password &&
    /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname);
}, "Enter an HTTPS link to a GitHub repository");

export const stageInput = z.enum(["round_one", "final"]);
export const drivePresentationUrl = z.string().trim().max(1000).refine(value => {
  let url: URL;
  try { url = new URL(value); }
  catch { return false; }
  if (url.protocol !== "https:" || url.username || url.password || url.port) return false;
  if (url.hostname === "docs.google.com") {
    return /^\/presentation\/(?:u\/\d+\/)?d\/[\w-]+\/(?:edit|view|preview|present)\/?$/.test(url.pathname);
  }
  return url.hostname === "drive.google.com" &&
    (/^\/file\/(?:u\/\d+\/)?d\/[\w-]+\/(?:view|preview|edit)\/?$/.test(url.pathname) ||
      (url.pathname === "/open" && /^[\w-]+$/.test(url.searchParams.get("id") ?? "")));
}, "Open your presentation or PDF, choose Share → Copy link, and paste the Google Drive or Google Slides link to the file.");

export const roundOneProjectInput = z.strictObject({
  title: label,
  repoUrl: repoUrl.optional(),
  driveUrl: drivePresentationUrl,
});

export const finalProjectInput = roundOneProjectInput.extend({
  demoUrl: z.url({ protocol: /^https$/ }).max(500).optional(),
});

export const paymentTermsInput = z.object({
  feePaise: z.number().int().positive().max(500_000_000),
  platformFeePaise: z.number().int().min(0).max(2_147_483_647).default(0),
  basis: z.enum(["team", "member"]),
  upiId: z.string().trim().max(120).regex(/^[\w.-]+@[\w.-]+$/),
  payee: label,
  refund: z.string().trim().min(1).max(4000),
}).refine(terms => terms.feePaise * (terms.basis === "member" ? 4 : 1) + terms.platformFeePaise <= 2_147_483_647,
  "The total team fee exceeds the supported amount");

export const problemsInput = z.preprocess(value => {
  if (!value || typeof value !== "object" || Array.isArray(value)) return value;
  const entries = Object.entries(value);
  return Object.fromEntries([
    ...entries.map(([name, problem]) => [currentTrackName(name), problem]),
    ...entries.filter(([name]) => currentTrackName(name) === name),
  ]);
}, z.partialRecord(z.enum(tracks), z.string().trim().max(8000)));
export const criteriaInput = z.array(z.object({
  name: label,
  weight: z.number().int().min(1).max(100),
})).min(1).max(12).refine((criteria) => criteria.reduce((sum, criterion) => sum + criterion.weight, 0) === 100 &&
  new Set(criteria.map((criterion) => criterion.name.toLowerCase())).size === criteria.length,
  "Use distinct criteria with weights totaling 100");

export type RoundMember = z.input<typeof roundMemberInput>;
export type RoundPaymentTerms = z.infer<typeof paymentTermsInput>;
export type ProjectReceipt = {
  id: string; stage: "round_one" | "final"; version: number; title: string;
  repo_url: string | null; demo_url: string | null; drive_url?: string | null; file_name: string | null; created_at: string;
};
export type RoundPublic = {
  registrationOpen: boolean; registrationOpensAt: string; roundOneClosesAt: string;
  problemsOpenAt: string; submissionsOpen: boolean; problems: Partial<Record<(typeof tracks)[number], string>>;
  resultsPublished: boolean; maxPresentationBytes: number;
};
