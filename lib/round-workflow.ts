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
  { id: "notice-board", title: "Registration opens", date: "20 Dec 2026", at: "2026-12-20T00:00:00+05:30", detail: "Four students from the same university can register together for free." },
  { id: "library", title: "Problem statements launch", date: "23 Dec 2026", at: "2026-12-23T00:00:00+05:30" },
  { id: "checkpoint", title: "Registration and Round 1 submissions close", date: "9 Jan 2027, 11:59 PM IST", at: "2027-01-09T23:59:00+05:30" },
  { id: "watchtower", title: "Round 1 results and waitlist notifications", date: "12 Jan 2027", at: "2027-01-12T00:00:00+05:30" },
  { id: "treasury", title: "Payment window for selected teams", date: "12–14 Jan 2027", at: "2027-01-12T00:00:00+05:30", until: "2027-01-15T00:00:00+05:30", note: "Pay by 11:59 PM IST on 14 Jan.", detail: "Your seat is confirmed after the organizers verify your UPI payment proof." },
  { id: "outpost", title: "Payment window for invited waitlist teams", date: "15–16 Jan 2027", at: "2027-01-15T00:00:00+05:30", until: "2027-01-17T00:00:00+05:30", note: "If seats open, pay by 11:59 PM IST on 16 Jan.", detail: "Waitlisted teams receive payment invitations in rank order as seats become available." },
  { id: "confirmation", title: "Final confirmation for paid teams", date: "17 Jan 2027", at: "2027-01-17T00:00:00+05:30" },
  { id: "portal", title: "Hackathon at SRM Ramapuram", date: "21–22 Jan 2027", at: "2027-01-21T00:00:00+05:30", until: "2027-01-23T00:00:00+05:30" },
] as const;

export type RegistrationSchedule = { registration_opens_at: string; problems_open_at: string };
export type RegistrationResult = {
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
const label = z.string().trim().min(1).max(120);
const code = z.string().trim().regex(/^(?:[A-Za-z]{3}[0-9]{3}|[A-Za-z0-9_-]{28,48})$/, "Enter the private code from your registration email");
export const teamCredentials = z.object({ name: label, code });

export const roundMemberInput = z.object({
  name: label,
  email: z.email().max(254).transform((value) => value.toLowerCase()),
  phone: z.string().trim().regex(/^\+?[0-9 ()-]{7,22}$/)
    .refine((value) => value.replace(/\D/g, "").length >= 7, "Enter a valid contact number"),
  academicYear: label,
  college: label,
});

export const roundTeamInput = z.object({
  name: label,
  track: z.preprocess(value => typeof value === "string" ? currentTrackName(value) : value, z.enum(tracks)),
  members: z.tuple([roundMemberInput, roundMemberInput, roundMemberInput, roundMemberInput]),
  consent: z.literal(true),
}).superRefine((team, context) => {
  if (new Set(team.members.map((member) => normalizeUniversity(member.college))).size !== 1) {
    context.addIssue({ code: "custom", path: ["members"], message: "All four participants must attend the same university" });
  }
  if (new Set(team.members.map((member) => member.email)).size !== 4) {
    context.addIssue({ code: "custom", path: ["members"], message: "Use a different email address for each participant" });
  }
});

const repoUrl = z.url({ protocol: /^https$/ }).max(500).refine((value) => {
  const url = new URL(value);
  return url.hostname === "github.com" && !url.port && !url.username && !url.password &&
    /^\/[\w.-]+\/[\w.-]+\/?$/.test(url.pathname);
}, "Enter an HTTPS link to a GitHub repository");

export const stageInput = z.enum(["round_one", "final"]);
export const projectInput = z.object({
  title: label,
  repoUrl: repoUrl.optional(),
  demoUrl: z.url({ protocol: /^https$/ }).max(500).optional(),
  uploadId: z.uuid().optional(),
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
  repo_url: string | null; demo_url: string | null; file_name: string | null; created_at: string;
};
export type RoundPublic = {
  registrationOpen: boolean; registrationOpensAt: string; roundOneClosesAt: string;
  problemsOpenAt: string; submissionsOpen: boolean; problems: Partial<Record<(typeof tracks)[number], string>>;
  resultsPublished: boolean; maxPresentationBytes: number;
};
