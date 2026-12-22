import { createHash, createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { createClient, isAuthRetryableFetchError } from "@supabase/supabase-js";
import QRCode from "qrcode";
import sharp from "sharp";
import { z } from "zod";
import { currentTrackName, eventContent, maxProofBytes, paymentInput, proofBucket, turnstileAction } from "./workflow";
import { paymentTermsInput, registrationProblemRelease, type RegistrationSchedule } from "./round-workflow";
import { participantEmail } from "./email-templates";
import { outboundEmail } from "./outbound-email";
import { publicSettingsCache } from "./public-settings-cache";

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
  if (isAuthRetryableFetchError(error)) throw new HttpError(503, "Staff authentication is temporarily unavailable. Try again shortly.");
  if (error || !user) throw new HttpError(401, "Invalid staff session");
  const { data, error: lookupError } = await db.from("staff").select("role").eq("user_id", user.id)
    .retry(false).abortSignal(AbortSignal.timeout(5000)).maybeSingle();
  if (lookupError) throw new HttpError(503, "Staff access could not be checked. Try again shortly.");
  if (!data || !roles.includes(data.role)) throw new HttpError(403, "Staff access denied");
  return { id: user.id, role: data.role as "admin" | "finance" | "entry" | "judge" };
}

export const uuid = z.uuid();
const shortTeamReference = z.string().trim().toUpperCase().regex(/^AF-[0-9]{6,19}$/);
export const teamReferenceInput = z.union([z.string().trim().pipe(uuid), shortTeamReference]);

export function teamReferenceColumn(reference: string) {
  return reference.startsWith("AF-") ? "reference_id" : "id";
}

export async function resolveTeamId(db: Database, reference: string) {
  if (teamReferenceColumn(reference) === "id") return reference;
  const { data, error } = await db.from("teams").select("id").eq("reference_id", reference).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Team not found");
  return data.id;
}
export const passInput = z.union([uuid, z.string().regex(/^v1\.[a-f0-9]{64}$/)]);

export async function verifyUploadChallenge(captcha?: string, required = false, action = turnstileAction) {
  const secret = process.env.TURNSTILE_SECRET_KEY?.trim();
  if (!required && !secret && !process.env.NEXT_PUBLIC_TURNSTILE_SITE_KEY) return;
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
  const result: unknown = await response.json().catch(() => null);
  if (!result || typeof result !== "object" || !("success" in result) || typeof result.success !== "boolean") {
    throw new HttpError(503, "Upload verification is temporarily unavailable");
  }
  if (!result.success || !("action" in result) || result.action !== action ||
      !("hostname" in result) || result.hostname !== new URL(env("APP_URL")).hostname) {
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

export async function eventSettings(db: Database, signal?: AbortSignal) {
  const query = db.from("event_settings").select("content").eq("singleton", true);
  if (signal) query.retry(false).abortSignal(signal);
  const { data, error } = await query.single();
  if (error) throw error;
  return { content: eventContent.parse(data.content ?? {}) };
}

export const publicEventSettings = publicSettingsCache(() => eventSettings(database(), AbortSignal.timeout(1500)));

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

export function paymentUploadKey(owner: string, uploadId: string) {
  return createHmac("sha256", entryPassSecret()).update("payment-upload:" + owner + ":" + uploadId).digest("hex");
}

export async function saveProof(db: Database, incomingKey: string, payment: z.infer<typeof paymentInput>) {
  if (Date.parse(payment.paidAt) > Date.now() + 300_000) throw new HttpError(400, "Payment date is in the future");
  const bucket = db.storage.from(proofBucket);
  const { data, error } = await bucket.download("incoming/" + incomingKey);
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
  let screenshot: Buffer;
  try {
    // Decode the entire receipt and strip metadata and any untrusted trailing bytes.
    screenshot = await sharp(bytes, { limitInputPixels: 20_000_000, failOn: "warning" })
      .autoOrient().resize({ width: 2000, height: 2400, fit: "inside", withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
  } catch {
    throw new HttpError(400, "Choose a readable PNG, JPEG or WebP screenshot");
  }
  if (screenshot.length > 2_000_000) throw new HttpError(400, "Crop the screenshot to the transaction details and upload it again");
  const path = randomUUID() + ".webp";
  const uploaded = await bucket.upload(path, screenshot, { contentType: "image/webp" });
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
  if (process.env.STAGING_DISABLE_EMAIL === "true") return { sent: 0, pending: 0 };
  const dashboardOrigin = new URL(env("APP_URL"));
  const send = await outboundEmail(env);
  const lease = randomUUID();
  const claimed = await db.rpc("claim_regular_emails", { p_lease: lease, p_team: teamId ?? null });
  if (claimed.error) throw claimed.error;
  if (!claimed.data.length) return { sent: 0, pending: 0 };
  const { data: jobs, error } = await db.from("email_jobs")
    .select("id,kind,attempts,payment_reviews(note),project_submissions(stage,version,title,created_at),teams!inner(id,reference_id,name,track,captain_email,pass_hash,status_token,access_hash,access_version,created_at,payment_deadline,expected_amount_paise,payment_terms,participants(position,name))")
    .in("id", claimed.data).eq("lease", lease).is("cancelled_at", null)
    .order("next_attempt_at").order("created_at").order("id");
  if (error) throw error;
  let sent = 0;
  let registrationSchedule: RegistrationSchedule | undefined;
  for (const job of jobs) {
    let failure = "Email configuration or network error";
    let permanent = false;
    let providerUnavailable = false;
    try {
      const team = z.object({
        id: uuid, reference_id: shortTeamReference, name: z.string(), track: z.string().nullish(), captain_email: z.email(), pass_hash: z.string().nullable(), status_token: uuid,
        access_hash: z.string().nullable(), access_version: z.number(), payment_deadline: z.string().nullable(),
        created_at: z.string(), expected_amount_paise: z.number().nullable(), payment_terms: paymentTermsInput.nullable(),
        participants: z.array(z.object({ position: z.number(), name: z.string() })),
      }).parse(job.teams);
      const roster = team.participants.sort((first, second) => first.position - second.position);
      const dashboard = new URL(team.access_hash ? "/dashboard" : "/status", dashboardOrigin);
      if (!team.access_hash) dashboard.hash = team.status_token;
      const paymentPage = team.access_hash ? new URL("/selected/payment", dashboard) : dashboard;
      const entryPassPage = team.access_hash ? new URL("/dashboard/pass", dashboard) : dashboard;
      const includePass = job.kind === "approved";
      const review = z.object({ note: z.string() }).nullish().parse(job.kind === "correction" ? job.payment_reviews : null);
      const terms = team.payment_terms;
      const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" });
      const platformFee = terms?.platformFeePaise ?? 0;
      const date = new Intl.DateTimeFormat("en-IN", { dateStyle: "long", timeStyle: "short", timeZone: "Asia/Kolkata" });
      const formatDate = (value: string | number) => date.format(new Date(value)) + " IST";
      let submission = Array.isArray(job.project_submissions) ? job.project_submissions[0] : job.project_submissions;
      if (job.kind === "round_not_selected") {
        const latest = await db.from("project_submissions").select("stage,version,title,created_at")
          .eq("team_id", team.id).eq("stage", "round_one").order("version", { ascending: false }).limit(1).maybeSingle();
        if (latest.error) throw latest.error;
        submission = latest.data ?? submission;
      }
      const teamCode = job.kind === "round_registered" || job.kind === "team_code_reset"
        ? storedTeamAccessCode(team.status_token, team.access_version, team.access_hash) : undefined;
      let problemsOpenAt: string | undefined;
      if (job.kind === "round_registered") {
        if (!registrationSchedule) {
          const { data, error } = await db.from("round_settings").select("registration_opens_at,problems_open_at").eq("singleton", true).single();
          if (error || !data) throw error ?? new Error("Registration schedule unavailable");
          registrationSchedule = data;
        }
        problemsOpenAt = registrationProblemRelease(registrationSchedule, Date.parse(team.created_at));
      }
      const email = participantEmail(job.kind, {
        name: team.name,
        track: team.track ? currentTrackName(team.track) : undefined,
        reference: team.reference_id,
        leader: roster.find(member => member.position === 1)?.name,
        members: roster.map(member => member.name + (member.position === 1 ? " — Team Leader" : "")),
        dashboard: dashboard.href,
        paymentPage: paymentPage.href,
        entryPassPage: entryPassPage.href,
        teamCode,
        problemsOpenAt: problemsOpenAt ? formatDate(problemsOpenAt) : undefined,
        submission: submission ? { ...submission, receivedAt: formatDate(submission.created_at) } : undefined,
        invitation: terms && team.payment_deadline && team.expected_amount_paise !== null ? {
          fee: currency.format(team.expected_amount_paise / 100) + " per team" + (platformFee > 0
            ? " (" + currency.format((team.expected_amount_paise - platformFee) / 100) + " registration + " +
              currency.format(platformFee / 100) + " platform fee)"
            : terms.basis === "member" ? " (" + currency.format(terms.feePaise / 100) + " per member)" : ""),
          deadline: formatDate(Date.parse(team.payment_deadline) - 60_000),
          refund: terms.refund,
        } : undefined,
        logistics: includePass || job.kind === "final_confirmation" ? {
          reporting: env("EVENT_REPORTING"), venue: env("EVENT_VENUE"),
          items: env("EVENT_WHAT_TO_BRING"), id: env("EVENT_ID_REQUIREMENTS"),
        } : undefined,
        correctionNote: review?.note,
      });
      const response = await send({
        id: job.id,
        recipient: team.captain_email,
        ...email,
        attachment: includePass ? {
          name: "team-pass.png",
          content: (await QRCode.toBuffer(await teamPass(db, team))).toString("base64"),
        } : undefined,
      });
      if (!response.accepted) {
        failure = "Email provider returned HTTP " + response.status;
        providerUnavailable = [401, 403, 429].includes(response.status);
        permanent = response.status >= 400 && response.status < 500 && !providerUnavailable && response.status !== 408;
      } else {
        const { error: updateError } = await db.from("email_jobs")
          .update({ sent_at: new Date().toISOString(), last_error: null, lease: null, lease_until: null })
          .eq("id", job.id).eq("lease", lease).is("sent_at", null);
        if (updateError) throw updateError;
        sent++;
        continue;
      }
    } catch {
      console.error("Email job could not be sent", job.id);
    }
    const attempts = providerUnavailable ? job.attempts : job.attempts + 1;
    const retryMinutes = providerUnavailable ? 60 : Math.min(360, 2 ** Math.min(attempts, 9));
    const retryAt = new Date(Date.now() + retryMinutes * 60_000);
    const { error: retryError } = await db.from("email_jobs")
      .update({ attempts, last_error: failure, next_attempt_at: retryAt.toISOString(),
        failed_at: permanent || attempts >= 5 ? new Date().toISOString() : null, lease: null, lease_until: null })
      .eq("id", job.id).eq("lease", lease).is("sent_at", null);
    if (retryError) throw retryError;
  }
  return { sent, pending: jobs.length - sent };
}
