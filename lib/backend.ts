import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import QRCode from "qrcode";
import { z } from "zod";
import { eventContent, maxProofBytes, paymentInput, proofBucket, turnstileAction } from "./workflow";
import { paymentTermsInput, registrationProblemRelease, type RegistrationSchedule } from "./round-workflow";

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export function env(name: string) {
  const value = process.env[name]?.trim();
  if (!value) throw new HttpError(503, "Service configuration is incomplete");
  return value;
}

export function database() {
  return createClient(env("SUPABASE_URL"), env("SUPABASE_SECRET_KEY"), {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

export type Database = ReturnType<typeof database>;

export async function staff(db: Database, request: Request, roles: string[]) {
  const token = request.headers.get("authorization")?.match(/^Bearer (\S+)$/i)?.[1];
  if (!token) throw new HttpError(401, "Staff sign-in required");
  const { data: { user }, error } = await db.auth.getUser(token);
  if (error || !user) throw new HttpError(401, "Invalid staff session");
  const { data, error: lookupError } = await db.from("staff").select("role").eq("user_id", user.id).maybeSingle();
  if (lookupError) throw lookupError;
  if (!data || !roles.includes(data.role)) throw new HttpError(403, "Staff access denied");
  return { id: user.id, role: data.role as "admin" | "finance" | "entry" | "judge" };
}

export const uuid = z.uuid();
export const passInput = z.union([uuid, z.string().regex(/^v1\.[a-f0-9]{64}$/)]);

export async function verifyUploadChallenge(captcha?: string) {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!secret && !process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return;
  if (!secret || !process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) throw new HttpError(503, "Upload verification is not configured");
  if (!captcha) throw new HttpError(400, "Complete upload verification and try again");
  let response: Response;
  try {
    response = await fetch("https://challenges.cloudflare.com/turnstile/v0/siteverify", {
      method: "POST",
      body: new URLSearchParams({ secret, response: captcha }),
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new HttpError(503, "Upload verification is temporarily unavailable");
  }
  if (!response.ok) throw new HttpError(503, "Upload verification is temporarily unavailable");
  const result = await response.json();
  if (!result.success || result.action !== turnstileAction || result.hostname !== new URL(env("APP_URL")).hostname) {
    throw new HttpError(400, "Upload verification expired or failed. Try again.");
  }
}

export function hashPass(token: string) {
  return createHash("sha256").update(token).digest("hex");
}

export function entryPassSecret() {
  const key = env("ENTRY_PASS_SECRET");
  if (key.length < 32) throw new HttpError(503, "Invalid entry pass configuration");
  return key;
}

export function entryPass(statusToken: string) {
  return "v1." + createHmac("sha256", entryPassSecret()).update(statusToken).digest("hex");
}

function legacyTeamAccessCode(status: string, version: number) {
  return createHmac("sha256", entryPassSecret()).update("team-code:" + status + ":" + version).digest("base64url").slice(0, 32);
}

export function teamAccessCode(status: string, version = 1) {
  const bytes = createHmac("sha256", entryPassSecret()).update(`team-code-v2:${status}:${version}`).digest();
  let letters = bytes.readUInt32BE(0) % (26 ** 3);
  let prefix = "";
  for (let i = 0; i < 3; i++) {
    prefix = String.fromCharCode(65 + letters % 26) + prefix;
    letters = Math.floor(letters / 26);
  }
  return prefix + String(bytes.readUInt32BE(4) % 1000).padStart(3, "0");
}

export function teamAccessHash(status: string, code: string) {
  return createHmac("sha256", entryPassSecret()).update(`team-access-v2:${status}:${code.toUpperCase()}`).digest("hex");
}

export function storedTeamAccessCode(status: string, version: number, hash: string | null) {
  const code = teamAccessCode(status, version);
  if (hash === teamAccessHash(status, code)) return code;
  const legacyCode = legacyTeamAccessCode(status, version);
  if (hash === hashPass(legacyCode)) return legacyCode;
}

export function registrationStatusToken(submissionId: string, submissionKey: string) {
  const bytes = createHmac("sha256", entryPassSecret()).update("status:" + submissionId + ":" + submissionKey).digest();
  bytes[6] = (bytes[6] & 0x0f) | 0x40;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  const hex = bytes.toString("hex", 0, 16);
  return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

export async function teamPass(db: Database, team: { id: string; status_token: string; pass_hash: string | null }) {
  const token = entryPass(team.status_token);
  const hash = hashPass(token);
  if (team.pass_hash && team.pass_hash !== hash) throw new HttpError(503, "Entry pass configuration has changed");
  if (!team.pass_hash) {
    const { error } = await db.from("teams").update({ pass_hash: hash }).eq("id", team.id).is("pass_hash", null);
    if (error) throw error;
  }
  return token;
}

export async function eventSettings(db: Database) {
  const { data, error } = await db.from("event_settings").select("content").eq("singleton", true).single();
  if (error) throw error;
  return { content: eventContent.parse(data.content ?? {}) };
}

export async function readJson(request: Request): Promise<unknown> {
  const limit = 256_000;
  if (Number(request.headers.get("content-length")) > limit) throw new HttpError(413, "Request is too large");
  const reader = request.body?.getReader();
  if (!reader) throw new HttpError(400, "Expected a JSON body");
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        throw new HttpError(413, "Request is too large");
      }
      chunks.push(value);
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    throw new HttpError(400, "Expected a JSON body");
  }
}

export async function saveProof(db: Database, uploadId: string, payment: z.infer<typeof paymentInput>) {
  if (Date.parse(payment.paidAt) > Date.now() + 300_000) throw new HttpError(400, "Payment date is in the future");
  const bucket = db.storage.from(proofBucket);
  const { data, error } = await bucket.download("incoming/" + uploadId);
  if (error) {
    if (["404", "400"].includes(String("status" in error ? error.status : ""))) {
      throw new HttpError(400, "Upload the payment screenshot again");
    }
    throw error;
  }
  if (data.size < 12 || data.size > maxProofBytes) throw new HttpError(400, "Upload a PNG, JPEG or WebP screenshot up to 5 MB");
  const bytes = Buffer.from(await data.arrayBuffer());
  const png = bytes.subarray(0, 8).equals(Buffer.from("89504e470d0a1a0a", "hex"));
  const jpeg = bytes.subarray(0, 3).equals(Buffer.from("ffd8ff", "hex"));
  const webp = bytes.toString("ascii", 0, 4) === "RIFF" && bytes.toString("ascii", 8, 12) === "WEBP";
  if (!png && !jpeg && !webp) throw new HttpError(400, "The screenshot must be a PNG, JPEG or WebP image");
  const format = png ? "png" : jpeg ? "jpeg" : "webp";
  const path = randomUUID() + "." + format;
  const uploaded = await bucket.upload(path, bytes, { contentType: "image/" + format });
  if (uploaded.error) throw uploaded.error;
  return {
    p_reference: payment.reference, p_paid_at: payment.paidAt, p_bank: payment.bankName ?? null,
    p_path: path, p_amount: payment.amountPaise,
  };
}

export async function removeUnlinkedProof(db: Database, path: string) {
  const { data, error } = await db.from("payment_proofs").select("id").eq("object_path", path).maybeSingle();
  if (!error && !data) await db.storage.from(proofBucket).remove([path]);
}

export async function cleanIncomingProofs(db: Database, bucketName = proofBucket) {
  const bucket = db.storage.from(bucketName);
  const { data, error } = await bucket.list("incoming", { limit: 100, sortBy: { column: "created_at", order: "asc" } });
  if (error) throw error;
  const expired = data.filter((object) => object.id && object.created_at && Date.parse(object.created_at) < Date.now() - 3 * 60 * 60 * 1000);
  if (expired.length) {
    const result = await bucket.remove(expired.map((object) => "incoming/" + object.name));
    if (result.error) throw result.error;
  }
  return expired.length;
}

export function checkJobSecret(request: Request) {
  const expected = Buffer.from("Bearer " + env("EMAIL_JOB_SECRET"));
  const actual = Buffer.from(request.headers.get("authorization") ?? "");
  if (actual.length !== expected.length || !timingSafeEqual(expected, actual)) throw new HttpError(401, "Unauthorized");
}

export async function deliverEmailJobs(db: Database, teamId?: string) {
  // Postgres also sets next_attempt_at, so use its clock to find jobs due now.
  let query = db.from("email_jobs")
    .select("id,kind,attempts,payment_reviews(note),project_submissions(stage,version,title,created_at),teams!inner(id,name,captain_email,pass_hash,status_token,access_hash,access_version,created_at,payment_deadline,expected_amount_paise,payment_terms)")
    .is("sent_at", null).is("cancelled_at", null).lte("next_attempt_at", "now").order("next_attempt_at").order("created_at").order("id").limit(10);
  if (teamId) query = query.eq("team_id", teamId);
  const { data: jobs, error } = await query;
  if (error) throw error;
  let sent = 0;
  let registrationSchedule: RegistrationSchedule | undefined;
  for (const job of jobs) {
    let failure = "Email configuration or network error";
    try {
      const team = z.object({
        id: uuid, name: z.string(), captain_email: z.email(), pass_hash: z.string().nullable(), status_token: uuid,
        access_hash: z.string().nullable(), access_version: z.number(), payment_deadline: z.string().nullable(),
        created_at: z.string(), expected_amount_paise: z.number().nullable(), payment_terms: paymentTermsInput.nullable(),
      }).parse(job.teams);
      const received = job.kind === "received";
      const correction = job.kind === "correction";
      const statusUrl = new URL(team.access_hash ? "/selected" : "/status", env("APP_URL"));
      if (!team.access_hash) statusUrl.hash = team.status_token;
      const review = z.object({ note: z.string() }).nullish().parse(correction ? job.payment_reviews : null);
      const invitation = job.kind === "round_selected" || job.kind === "backup_invited";
      const terms = team.payment_terms;
      const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
      const invitedFee = terms ? currency.format(terms.feePaise / 100) + " per " + terms.basis +
        " · " + currency.format((team.expected_amount_paise ?? 0) / 100) + " total for the team." : "";
      const eventDate = "Offline at SRM Ramapuram on 21–22 January 2027.";
      const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" });
      const submission = Array.isArray(job.project_submissions) ? job.project_submissions[0] : job.project_submissions;
      const accessCode = job.kind === "round_registered" || job.kind === "team_code_reset"
        ? storedTeamAccessCode(team.status_token, team.access_version, team.access_hash) : undefined;
      if ((job.kind === "round_registered" || job.kind === "team_code_reset") && !accessCode) {
        throw new Error("Team access code does not match its stored hash");
      }
      let problemsOpenAt: string | undefined;
      if (job.kind === "round_registered") {
        if (!registrationSchedule) {
          const { data, error } = await db.from("round_settings").select("registration_opens_at,problems_open_at").eq("singleton", true).single();
          if (error || !data) throw error ?? new Error("Registration schedule unavailable");
          registrationSchedule = data;
        }
        if (registrationSchedule) problemsOpenAt = registrationProblemRelease(registrationSchedule, Date.parse(team.created_at));
      }
      const messages: Record<string, [string, string[]]> = {
        round_registered: ["Round 1 registration confirmed", [
          "Your four-person team is registered for the free first round.",
          ...(problemsOpenAt ? ["Problem statements open on " + date.format(new Date(problemsOpenAt)) + " IST."] : []),
          "Submit your work by 9 January at 11:59 PM IST.",
          "Private team code: " + accessCode,
          "Keep the code private. Sign in using your team name and code to edit work or check selection.",
        ]],
        team_code_reset: ["New private team code", [
          "An organizer reset your private team code. Use this code for your next sign-in.",
          "Private team code: " + accessCode,
        ]],
        round_selected: ["Round 1 result · payment invitation", ["Your team placed in the top 50."]],
        round_waitlisted: ["Round 1 result · waitlist", [
          "Your team is on the waitlist. Keep your private code ready. If a seat opens, we will invite your team in rank order.",
          ...(terms ? [invitedFee, "Refund policy: " + terms.refund] : []),
          "Seats are confirmed after payment verification. Unpaid seats may be offered to waitlisted teams.", eventDate,
        ]],
        backup_invited: ["Waitlist update · payment invitation", ["A seat has opened for your team."]],
        received: [team.access_hash ? "Payment proof received · team QR" : "Registration received", [
          "The attached team QR activates after the organizers verify your payment.",
        ]],
        correction: ["Payment correction requested", [
          "Finance needs a correction. Open your team dashboard to upload updated proof while your payment window is open.",
          ...(review ? ["Finance note: " + review.note] : []),
        ]],
        approved: ["Payment approved · seat confirmed", ["Your payment is approved and your team QR is active."]],
        final_confirmation: ["Final confirmation · reporting instructions", [eventDate]],
        submission_received: ["Project submission received", [
          (submission?.stage === "final" ? "Final event" : "Round 1") + " submission: " + (submission?.title ?? "Project"),
          ...(submission ? ["Revision " + submission.version + " received " + date.format(new Date(submission.created_at)) + " IST."] : []),
        ]],
      };
      const [subject, lines] = messages[job.kind] ?? ["Registration update", ["See your team dashboard for details."]];
      if (job.kind === "final_confirmation") {
        lines.push("Reporting: " + env("EVENT_REPORTING"), "Venue: " + env("EVENT_VENUE"),
          "What to bring: " + env("EVENT_WHAT_TO_BRING"), "ID requirements: " + env("EVENT_ID_REQUIREMENTS"));
      }
      if (invitation && terms && team.payment_deadline) {
        const cutoff = new Date(Date.parse(team.payment_deadline) - 60_000);
        lines.push(invitedFee, "Pay and upload the receipt by " + date.format(cutoff) + " IST.",
          "Refund policy: " + terms.refund,
          "Your seat is confirmed after payment verification. Unpaid seats may be offered to waitlisted teams.", eventDate);
      }
      const response = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env("RESEND_API_KEY"),
          "Content-Type": "application/json",
          "Idempotency-Key": job.id,
        },
        signal: AbortSignal.timeout(8_000),
        body: JSON.stringify({
          from: env("EMAIL_FROM"),
          to: [team.captain_email],
          subject: env("EVENT_NAME") + " — " + subject,
          text: [
            ...lines,
            "Team name: " + team.name,
            "Team reference: " + team.id,
            (invitation ? "Payment page: " : "Team dashboard: ") + statusUrl.href,
          ].join("\n\n"),
          attachments: received ? [{ filename: "team-pass.png", content: (await QRCode.toBuffer(await teamPass(db, team))).toString("base64") }] : [],
        }),
      });
      if (!response.ok) {
        failure = "Email provider returned HTTP " + response.status;
      } else {
        const { error: updateError } = await db.from("email_jobs").update({ sent_at: new Date().toISOString(), last_error: null })
          .eq("id", job.id).is("sent_at", null);
        if (updateError) throw updateError;
        sent++;
        continue;
      }
    } catch {
      console.error("Email job could not be sent", job.id);
    }
    const retryAt = new Date(Date.now() + Math.min(360, 2 ** Math.min(job.attempts + 1, 9)) * 60_000);
    const { error: retryError } = await db.from("email_jobs")
      .update({ attempts: job.attempts + 1, last_error: failure, next_attempt_at: retryAt.toISOString() })
      .eq("id", job.id).eq("attempts", job.attempts).is("sent_at", null);
    if (retryError) throw retryError;
  }
  return { sent, pending: jobs.length - sent };
}
