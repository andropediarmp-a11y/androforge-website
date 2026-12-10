import { z } from "zod";

export const tracks = [
  "AI/ML & Intelligent Systems",
  "Healthcare & MedTech",
  "Cybersecurity & Digital Forensics",
  "Smart Cities, IoT & Automation",
  "FinTech, Fraud Intelligence & Quantitative Systems",
] as const;
const previousTrackNames = [
  "Artificial Intelligence and Productivity",
  "Healthcare and Well-Being",
  "Cybersecurity and Digital Safety",
  "Smart Cities and Sustainability",
  "Web3 and Blockchain"
] as const;
const trackAliases = new Map(previousTrackNames.map((name, index) => [name as string, tracks[index]]));

export function currentTrackName(name: string) {
  return trackAliases.get(name) ?? name;
}

export function trackFilterNames(name: (typeof tracks)[number]) {
  return [name, previousTrackNames[tracks.indexOf(name)]];
}

export const maxProofBytes = 5_000_000;
export const proofTypes = ["image/png", "image/jpeg", "image/webp"] as const;
export const proofBucket = "payment-proofs";
export const turnstileAction = "receipt_upload";
export const resetUploadChallenge = "andropedia:reset-upload-challenge";

const shortText = z.string().trim().min(1).max(120);
const money = z.number().int().positive().max(2_147_483_647);

export const eventContent = z.object({
  startsAt: z.iso.datetime({ offset: true }).optional(),
  prizes: z.string().trim().max(3000).optional(),
  judging: z.string().trim().max(3000).optional(),
  sponsors: z.string().trim().max(3000).optional(),
  judges: z.string().trim().max(3000).optional(),
  mentors: z.string().trim().max(3000).optional(),
  contact: z.string().trim().max(500).optional(),
  logistics: z.string().trim().max(3000).optional(),
});

export const paymentInput = z.object({
  reference: z.string().trim().regex(/^[a-z0-9-]{6,40}$/i).transform((value) => value.toUpperCase()),
  paidAt: z.iso.datetime({ offset: true }),
  bankName: shortText.optional(),
  amountPaise: money,
});

export type EventContent = z.infer<typeof eventContent>;
