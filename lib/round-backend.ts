import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import {
  database, deliverEmailJobs, entryPass, entryPassSecret, hashPass, HttpError, readJson, registrationStatusToken,
  paymentUploadKey, removeUnlinkedProof, resolveTeamId, saveProof, staff, storedTeamAccessCode, teamAccessCode, teamAccessHash, teamPass, teamReferenceInput, uuid, verifyUploadChallenge, type Database,
} from "./backend";
import { newTeamNameInput, normalizeUniversity, paymentTermsInput, problemsInput, finalProjectInput, registrationConsentVersion, registrationProblemRelease, roundOneProjectInput, roundTeamInput, stageInput, teamCredentials, type RegistrationResult } from "./round-workflow";
import { currentTrackName, paymentInput, proofBucket, registrationTurnstileAction } from "./workflow";
import { publicSettingsCache } from "./public-settings-cache";
import { publishedTechnologyBenefits } from "./shortlisted-benefits";

const cookieName = "andropedia_team_session";
const sessionMs = 12 * 60 * 60 * 1000;
const submissionInput = z.object({ submissionId: uuid, submissionKey: uuid });
const receiptFields = "id,stage,version,title,repo_url,demo_url,drive_url,file_name,created_at";
const teamFields = "id,reference_id,name,track,status_token,access_hash,access_version,pass_hash,payment_status,result_status,result_rank,payment_wave,payment_deadline,expected_amount_paise,payment_terms";
const settingsFields = "registration_test_until,registration_opens_at,problems_open_at,round_one_closes_at,results_open_at,primary_closes_at,backup_closes_at,final_email_at,results_published_at,payment,problems,max_presentation_bytes,final_opens_at,final_closes_at";

function signSession(value: string) {
  return createHmac("sha256", entryPassSecret()).update("team-session:" + value).digest("hex");
}

function sessionCookie(request: Request, id: string | null, version = 1) {
  const value = id ? id + "." + version + "." + (Date.now() + sessionMs) : "";
  const secure = new URL(request.url).protocol === "https:" || process.env.APP_URL?.startsWith("https://");
  return cookieName + "=" + (id ? value + "." + signSession(value) : "") + "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
    (id ? sessionMs / 1000 : 0) + (secure ? "; Secure" : "");
}

async function roundSettings(db: Database) {
  const { data, error } = await db.from("round_settings").select(settingsFields).eq("singleton", true).single();
  if (error) throw error;
  return data;
}

function isBetween(opens: string | null, closes: string | null) {
  const at = Date.now();
  return !!opens && !!closes && at >= Date.parse(opens) && at < Date.parse(closes);
}

export const publicRoundSettings = publicSettingsCache(async () => {
  const { data, error } = await database().from("round_settings")
    .select("registration_test_until,registration_opens_at,problems_open_at,round_one_closes_at,results_published_at,problems,max_presentation_bytes,organizer_rubric")
    .eq("singleton", true).retry(false).abortSignal(AbortSignal.timeout(1500)).single();
  if (error) throw error;
  return data;
});

export async function currentTeam(db: Database, request: Request) {
  const cookie = request.headers.get("cookie")?.split(";").map((item) => item.trim())
    .find((item) => item.startsWith(cookieName + "="))?.slice(cookieName.length + 1);
  const parts = cookie?.match(/^([a-f0-9-]{36})\.(\d{1,10})\.(\d{13})\.([a-f0-9]{64})$/);
  if (!parts || !uuid.safeParse(parts[1]).success || Number(parts[3]) <= Date.now() ||
    !timingSafeEqual(Buffer.from(parts[4], "hex"), Buffer.from(signSession(parts.slice(1,4).join(".")), "hex"))) {
    throw new HttpError(401, "Sign in with your team name and private code");
  }
  const { data, error } = await db.from("teams").select(teamFields).eq("id", parts[1])
    .eq("access_version",Number(parts[2])).not("access_hash", "is", null).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(401, "Sign in with your team name and private code");
  return data;
}

async function attemptRoundEmail(db: Database, teamId?: string) {
  try {
    await deliverEmailJobs(db, teamId);
  } catch {
    console.error("Email delivery attempt failed");
  }
}

export function deliverRoundEmail(db: Database, teamId?: string) {
  after(() => attemptRoundEmail(db, teamId));
}

function removeIncoming(db: Database, bucket: string, id?: string) {
  if (id) after(async () => {
    const { error } = await db.storage.from(bucket).remove(["incoming/" + id]);
    if (error) console.error("Temporary upload cleanup failed");
  });
}

function registrationRecord(db: Database, teamId: string) {
  return db.from("teams")
    .select("id,reference_id,status_token,access_version,access_hash,created_at,name,track,participants(position,name),project_submissions(stage,file_name,repo_url,demo_url)")
    .eq("id", teamId).eq("project_submissions.stage", "round_one")
    .order("version", { referencedTable: "project_submissions", ascending: false })
    .limit(1, { referencedTable: "project_submissions" });
}

async function previousRegistration(db: Database, input: z.infer<typeof submissionInput>) {
  const status = registrationStatusToken(input.submissionId, input.submissionKey);
  const lookup = await registrationRecord(db, input.submissionId).maybeSingle();
  if (lookup.error) throw lookup.error;
  if (lookup.data && lookup.data.status_token !== status) throw new HttpError(409, "Registration reference is already in use");
  if (lookup.data && lookup.data.access_version !== 1) throw new HttpError(409, "Team access was reset. Use the new code emailed to your captain.");
  const code = lookup.data ? storedTeamAccessCode(status, 1, lookup.data.access_hash) : teamAccessCode(status);
  if (!code) throw new HttpError(409, "Registration reference is already in use");
  return { status, code, existing: lookup.data };
}

type RoundTeam = Awaited<ReturnType<typeof currentTeam>>;

function paymentRecipientMatches(upiId: string) {
  const expected = process.env.PAYMENT_RECIPIENT_UPI_ID?.trim().toLowerCase();
  return expected ? upiId.toLowerCase() === expected : process.env.NODE_ENV !== "production";
}

async function paymentAvailable(db: Database, team: RoundTeam) {
  const invited = team.payment_wave === "primary" && team.result_status === "selected" ||
    team.payment_wave === "backup" && team.result_status === "waitlisted";
  if (!invited || team.result_rank === null || !team.payment_deadline || Date.parse(team.payment_deadline) <= Date.now() ||
      !["not_due", "needs_correction"].includes(team.payment_status)) return false;
  const terms = paymentTermsInput.safeParse(team.payment_terms);
  if (!terms.success || !team.expected_amount_paise || !paymentRecipientMatches(terms.data.upiId)) return false;
  const kind = team.payment_wave === "primary" ? "round_selected" : "backup_invited";
  const { data, error } = await db.from("email_jobs").select("sent_at").eq("team_id", team.id).eq("kind", kind).maybeSingle();
  if (error) throw error;
  return !!data?.sent_at;
}

async function checkPublicPresentation(link: string) {
  // The submission schema has already validated the Google origin and file ID.
  const source = new URL(link);
  const id = source.pathname.match(/\/d\/([\w-]+)/)?.[1] ?? source.searchParams.get("id");
  const preview = new URL(source.hostname === "docs.google.com"
    ? "https://docs.google.com/presentation/d/" + id + "/view"
    : "https://drive.google.com/file/d/" + id + "/view");
  const resourceKey = source.searchParams.get("resourcekey");
  if (resourceKey) preview.searchParams.set("resourcekey", resourceKey);

  const response = await fetch(preview, {
    cache: "no-store", redirect: "manual", signal: AbortSignal.timeout(3000),
  }).catch(() => null);
  if (!response) return;
  void response.body?.cancel().catch(() => {});
  const location = response.headers.get("location");
  const asksForSignIn = location && URL.parse(location, preview)?.hostname === "accounts.google.com";
  if ([401, 403, 404, 410].includes(response.status) || asksForSignIn) {
    throw new HttpError(400, "Google could not open this file without signing in. Check the file link and set General access to Anyone with the link → Viewer.");
  }
}

export async function getRoundStatus(db: Database, team: RoundTeam) {
  const [settings, latest, canPay, roster, proof] = await Promise.all([
    roundSettings(db),
    Promise.all(["round_one", "final"].map(stage =>
      db.from("project_submissions").select(receiptFields).eq("team_id", team.id).eq("stage", stage)
        .order("version", { ascending: false }).limit(1).maybeSingle())),
    paymentAvailable(db, team),
    db.from("participants").select("id,position,name,email,phone,college,academic_year,attendance(checked_in_at)")
      .eq("team_id", team.id).order("position"),
    team.payment_status === "needs_correction"
      ? db.from("payment_proofs").select("payment_reviews(note)").eq("team_id", team.id)
        .order("revision", { ascending: false }).limit(1).maybeSingle()
      : null,
  ]);
  if (roster.error) throw roster.error;
  if (proof?.error) throw proof.error;
  const track = currentTrackName(team.track);
  const problems = problemsInput.safeParse(settings.problems);
  const problemStatement = Date.now() >= Date.parse(settings.problems_open_at) && problems.success
    ? problems.data[track as keyof typeof problems.data] || null : null;
  const projects = latest.flatMap(({ data, error }) => {
    if (error) throw error;
    return data ? [data] : [];
  });
  const approved = team.payment_status === "approved";
  const terms = team.payment_terms ? paymentTermsInput.parse(team.payment_terms) : null;
  const amount = team.expected_amount_paise;
  const paymentReference = canPay ? "AF27T" + String(team.result_rank).padStart(2, "0") : null;
  const upiUri = paymentReference && terms && amount ? "upi://pay?" + new URLSearchParams({
    pa: terms.upiId, pn: terms.payee, am: (amount / 100).toFixed(2), cu: "INR",
    tr: paymentReference, tn: "ANDROFORGE 27 " + paymentReference,
  }).toString().replaceAll("+", "%20") : null;
  const review = proof?.data?.payment_reviews;
  const note = (Array.isArray(review) ? review[0] : review)?.note ?? null;
  return {
    id: team.id, reference: team.reference_id, name: team.name, track, problemStatement,
    resultStatus: settings.results_published_at ? team.result_status : null,
    technologyBenefits: publishedTechnologyBenefits(settings.results_published_at, team.result_status, team.payment_wave),
    paymentStatus: team.payment_status, wave: team.payment_wave, deadline: team.payment_deadline, canPay, amount, note,
    refund: terms?.refund, basis: terms?.basis, feePaise: terms?.feePaise, platformFeePaise: terms?.platformFeePaise,
    payee: canPay ? terms?.payee : undefined, upiId: canPay ? terms?.upiId : undefined, upiUri, paymentReference,
    upiQr: upiUri ? await QRCode.toDataURL(upiUri, { width: 512, margin: 4, errorCorrectionLevel: "M" }) : null,
    passQr: approved && team.pass_hash ? await QRCode.toDataURL(await teamPass(db, team)) : null,
    projects, participants: roster.data,
    roundOneOpen: isBetween(settings.problems_open_at, settings.round_one_closes_at),
    finalOpen: approved && isBetween(settings.final_opens_at, settings.final_closes_at),
    schedule: {
      roundOneOpensAt: settings.problems_open_at,
      roundOneClosesAt: settings.round_one_closes_at,
      resultsOpenAt: settings.results_open_at,
      finalOpensAt: settings.final_opens_at,
      finalClosesAt: settings.final_closes_at,
    },
    maxPresentationBytes: settings.max_presentation_bytes,
  };
}

export async function handleRoundRequest(db: Database, request: Request, action: string) {
  const method = request.method;
  if (action === "round/config" && method === "GET") {
    const settings = await publicRoundSettings.read().catch(() => {
      throw new HttpError(503, "Registration settings are temporarily unavailable. Please try again shortly.");
    });
    return Response.json({
      registrationOpen: true,
      registrationOpensAt: settings.registration_opens_at, roundOneClosesAt: settings.round_one_closes_at,
      problemsOpenAt: settings.problems_open_at, submissionsOpen: isBetween(settings.problems_open_at, settings.round_one_closes_at),
      problems: Date.now() >= Date.parse(settings.problems_open_at) ? problemsInput.parse(settings.problems) : {},
      resultsPublished: !!settings.results_published_at, maxPresentationBytes: settings.max_presentation_bytes,
    });
  }

  if (action === "round/team-name" && method === "POST") {
    const { name } = z.object({ name: newTeamNameInput }).parse(await readJson(request));
    const { data, error } = await db.from("teams").select("id").eq("name_key", normalizeUniversity(name)).maybeSingle();
    if (error) throw error;
    return Response.json({ available: !data }, { headers: { "Cache-Control": "no-store" } });
  }

  if (action === "round/login" && method === "POST") {
    const input = teamCredentials.parse(await readJson(request));
    const { data, error } = await db.from("teams").select("id,status_token,access_version,access_hash")
      .eq("name_key", normalizeUniversity(input.name)).not("access_hash", "is", null).maybeSingle();
    if (error) throw error;
    if (data) {
      const key = createHmac("sha256", entryPassSecret()).update("login:" + normalizeUniversity(input.name)).digest("hex");
      const limit = await db.rpc("claim_round_login", { p_key: key });
      if (limit.error) throw limit.error;
      if (!limit.data) throw new HttpError(429, "Too many sign-in attempts. Please try again in 15 minutes.");
    }
    const hash = input.code.length === 6 ? teamAccessHash(data?.status_token ?? "", input.code) : hashPass(input.code);
    if (!data || data.access_hash.length !== hash.length || !timingSafeEqual(Buffer.from(data.access_hash, "utf8"), Buffer.from(hash, "utf8"))) {
      throw new HttpError(401, "Team name or private code is incorrect");
    }
    return Response.json({ signedIn: true }, { headers: { "Set-Cookie": sessionCookie(request, data.id,data.access_version) } });
  }

  if (action === "round/logout" && method === "POST") {
    return Response.json({ signedOut: true }, { headers: { "Set-Cookie": sessionCookie(request, null) } });
  }

  if (action === "round/design-rating" && method === "POST") {
    const input = z.strictObject({
      rating: z.number().int().min(1).max(5),
      token: z.string().regex(/^[a-f0-9-]{36}\.[a-f0-9]{64}$/).optional(),
    }).parse(await readJson(request));
    let teamId: string;
    if (input.token) {
      const [id, signature] = input.token.split(".");
      if (!uuid.safeParse(id).success ||
        !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(signSession("design-rating:" + id), "hex"))) {
        throw new HttpError(401, "The rating link is invalid");
      }
      teamId = id;
    } else {
      teamId = (await currentTeam(db, request)).id;
    }
    const { error } = await db.from("website_design_ratings")
      .upsert({ team_id: teamId, rating: input.rating }, { onConflict: "team_id", ignoreDuplicates: true });
    if (error) throw error;
    return Response.json({ received: true });
  }

  if (action === "round/register" && method === "POST") {
    const input = submissionInput.extend({
      team: roundTeamInput.optional(), captcha: z.string().max(2048).optional(),
    }).strict().parse(await readJson(request));
    const [{ status, code, existing }, settings] = await Promise.all([
      previousRegistration(db, input),
      roundSettings(db),
    ]);
    const receipt = (team: NonNullable<typeof existing>): RegistrationResult => ({
      designRatingToken: team.id + "." + signSession("design-rating:" + team.id),
      teamReference: team.reference_id,
      name: team.name,
      track: currentTrackName(team.track),
      memberNames: team.participants.sort((a, b) => a.position - b.position).map(member => member.name),
      submission: team.project_submissions.some(project => project.demo_url || project.file_name) ? "presentation"
        : team.project_submissions.some(project => project.repo_url) ? "repository" : "pending",
      code,
      problemsOpenAt: Date.now() < Date.parse(settings.problems_open_at)
        ? registrationProblemRelease(settings, Date.parse(team.created_at)) : undefined,
    });
    if (existing) {
      deliverRoundEmail(db, input.submissionId);
      return Response.json(receipt(existing), {
        headers: { "Set-Cookie": sessionCookie(request, null) },
      });
    }
    if (!input.team) throw new HttpError(404, "No completed registration was found for this attempt.");
    const localHosts = ["localhost", "127.0.0.1", "[::1]"];
    const localRegistration = [request.url, process.env.APP_URL ?? request.url]
      .every(value => localHosts.includes(new URL(value).hostname));
    await verifyUploadChallenge(input.captcha, process.env.NODE_ENV === "production" && !localRegistration, registrationTurnstileAction);
    const result = await db.rpc("register_round_one", {
      p_id: input.submissionId, p_status: status, p_access_hash: teamAccessHash(status, code),
      p_team: { ...input.team, consentVersion: registrationConsentVersion },
      p_project: null,
    });
    if (result.error?.code === "23505" && result.error.message.includes("teams_name_key_unique")) {
      throw new HttpError(409, "That team name is already taken. Choose another.");
    }
    if (result.error) throw result.error;
    if (result.data !== "received") return Response.json({ result: result.data }, { status: 409 });
    deliverRoundEmail(db, input.submissionId);
    const registered = await registrationRecord(db, input.submissionId).single();
    if (registered.error) throw registered.error;
    return Response.json(receipt(registered.data), {
      status: 201, headers: { "Set-Cookie": sessionCookie(request, null) },
    });
  }

  if (action === "round/project" && method === "POST") {
    const team = await currentTeam(db, request);
    const { stage, requestId, project } = z.discriminatedUnion("stage", [
      z.object({ stage: z.literal("round_one"), requestId: uuid, project: roundOneProjectInput }),
      z.object({ stage: z.literal("final"), requestId: uuid, project: finalProjectInput }),
    ]).parse(await readJson(request));
    const previous = await db.from("project_submissions").select(receiptFields)
      .eq("team_id", team.id).eq("stage", stage).eq("request_id", requestId).maybeSingle();
    if (previous.error) throw previous.error;
    if (previous.data) {
      if (stage === "round_one") await attemptRoundEmail(db, team.id);
      return Response.json({ submission: previous.data });
    }
    const settings = await roundSettings(db);
    if (stage === "round_one" ? !isBetween(settings.problems_open_at,settings.round_one_closes_at) :
      team.payment_status !== "approved" || !isBetween(settings.final_opens_at,settings.final_closes_at)) {
      throw new HttpError(409,"Project submissions are closed");
    }
    if (stage === "round_one") await checkPublicPresentation(project.driveUrl);
    const result = await db.rpc("save_project_submission", {
      p_team: team.id, p_stage: stage, p_request: requestId,
      p_project: { title: project.title, repoUrl: project.repoUrl,
        demoUrl: stage === "round_one" ? project.driveUrl : "demoUrl" in project ? project.demoUrl : undefined,
        driveUrl: stage === "final" ? project.driveUrl : undefined },
    });
    if (result.error) throw result.error;
    if (result.data?.result !== "saved") return Response.json({ result: result.data?.result }, { status: 409 });
    if (stage === "round_one") {
      await attemptRoundEmail(db, team.id);
    } else {
      deliverRoundEmail(db, team.id);
    }
    return Response.json({ submission: result.data.submission });
  }

  if (action === "round/project-history" && method === "GET") {
    const team = await currentTeam(db, request);
    const params = new URL(request.url).searchParams;
    const stage = stageInput.parse(params.get("stage"));
    const cursor = z.coerce.number().int().positive().max(2_147_483_647).parse(params.get("before"));
    const { data, error } = await db.from("project_submissions").select(receiptFields)
      .eq("team_id", team.id).eq("stage", stage).lt("version", cursor)
      .order("version", { ascending: false }).limit(11);
    if (error) throw error;
    return Response.json({ items: data.slice(0, 10), next: data.length > 10 ? data[9].version : null });
  }

  if (action === "round/status" && method === "GET") {
    const team = await currentTeam(db, request);
    return Response.json(await getRoundStatus(db, team));
  }

  if (action === "round/payment-upload" && method === "POST") {
    const team = await currentTeam(db, request);
    if (!await paymentAvailable(db, team)) throw new HttpError(409, "Payment is available only to invited teams during their payment window");
    const { captcha } = z.object({ captcha: z.string().max(2048).optional() }).parse(await readJson(request));
    await verifyUploadChallenge(captcha);
    const uploadLimit = await db.rpc("claim_round_login", { p_key: "payment-upload:" + team.id });
    if (uploadLimit.error) throw uploadLimit.error;
    if (!uploadLimit.data) throw new HttpError(429, "Too many receipt uploads. Try again in 15 minutes.");
    const uploadId = randomUUID();
    const uploadPath = "incoming/" + paymentUploadKey(team.id, uploadId);
    const result = await db.storage.from(proofBucket).createSignedUploadUrl(uploadPath, { upsert: false });
    if (result.error) throw result.error;
    return Response.json({ uploadId, uploadPath, uploadToken: result.data.token });
  }

  if (action === "round/payment" && method === "POST") {
    const team = await currentTeam(db, request);
    if (!await paymentAvailable(db, team)) throw new HttpError(409, "This team cannot submit payment proof right now");
    const { uploadId, payment } = z.object({
      uploadId: uuid,
      payment: paymentInput.required({ bankName: true }),
    }).parse(await readJson(request));
    if (payment.amountPaise !== team.expected_amount_paise) throw new HttpError(400, "The amount must match the invited team's fee");
    const uploadKey = paymentUploadKey(team.id, uploadId);
    const attempt = await db.rpc("claim_round_login", { p_key: "payment-submit:" + team.id });
    if (attempt.error) throw attempt.error;
    if (!attempt.data) throw new HttpError(429, "Too many receipt submissions. Try again in 15 minutes.");
    const proof = await saveProof(db, uploadKey, payment);
    try {
      const result = await db.rpc("submit_invited_payment", { p_team: team.id, p_pass_hash: hashPass(entryPass(team.status_token)), ...proof });
      if (result.error) throw result.error;
      if (result.data === "revision_limit") throw new HttpError(409, "Contact finance to resolve your payment receipt.");
      if (result.data === "duplicate_reference") throw new HttpError(409, "This UTR is already linked to another team. If your bank record shows this UTR, contact the organizers.");
      if (result.data === "released_reference") throw new HttpError(409, "Finance has rejected this UTR for your team. Use the reference from your own bank receipt.");
      if (result.data !== "pending") return Response.json({ result: result.data }, { status: 409 });
      removeIncoming(db, proofBucket, uploadKey);
      deliverRoundEmail(db, team.id);
      return Response.json({ paymentStatus: result.data });
    } finally {
      await removeUnlinkedProof(db, proof.p_path);
    }
  }

  if (action === "round/admin/settings" && ["GET","POST"].includes(method)) {
    await staff(db, request, ["admin"]);
    if (method === "GET") {
      const settings = await roundSettings(db);
      return Response.json({ ...settings, payment: paymentTermsInput.nullable().parse(settings.payment), problems: problemsInput.parse(settings.problems) });
    }
    const updates = z.object({
      payment: paymentTermsInput.nullable(), problems: problemsInput,
      max_presentation_bytes: z.number().int().min(100_000).max(20_000_000),
      final_opens_at: z.iso.datetime({ offset: true }).nullable(),
      final_closes_at: z.iso.datetime({ offset: true }).nullable(),
    }).refine((values) => values.final_opens_at === null ? values.final_closes_at === null :
      values.final_closes_at !== null && Date.parse(values.final_closes_at) > Date.parse(values.final_opens_at),
    "Set both final submission dates with the closing time after opening").parse(await readJson(request));
    if (updates.payment && !paymentRecipientMatches(updates.payment.upiId)) {
      throw new HttpError(400, "The UPI ID must match the recipient configured for this deployment");
    }
    const result = await db.from("round_settings").update(updates).eq("singleton", true);
    if (result.error) throw result.error;
    publicRoundSettings.invalidate();
    return Response.json({ saved: true });
  }

  if (action === "round/admin/publish" && method === "POST") {
    const { id } = await staff(db, request, ["admin"]);
    const { rankings } = z.object({ rankings: z.array(uuid).min(1).max(60) }).parse(await readJson(request));
    const settings = await roundSettings(db);
    const payment = paymentTermsInput.safeParse(settings.payment);
    if (!payment.success || !paymentRecipientMatches(payment.data.upiId)) {
      throw new HttpError(409, "Configure the approved UPI recipient and payment terms before publishing");
    }
    const result = await db.rpc("publish_scored_round_results", { p_ranked: rankings,p_admin:id });
    if (result.error) throw result.error;
    if (result.data === "published") {
      publicRoundSettings.invalidate();
      deliverRoundEmail(db);
    }
    return Response.json({ result: result.data }, { status: result.data === "published" ? 200 : 409 });
  }

  if (action === "round/admin/advance" && method === "POST") {
    await staff(db, request, ["admin"]);
    const result = await db.rpc("advance_round_selection");
    if (result.error) throw result.error;
    deliverRoundEmail(db);
    return Response.json(result.data);
  }

  if (action === "round/admin/reset-code" && method === "POST") {
    const { id }=await staff(db,request,["admin"]);
    const { teamId: reference }=z.object({teamId:teamReferenceInput}).parse(await readJson(request));
    const teamId = await resolveTeamId(db, reference);
    const team=await db.from("teams").select("status_token,access_version,access_hash").eq("id",teamId).not("access_hash","is",null).maybeSingle();
    if(team.error)throw team.error;
    if(!team.data)throw new HttpError(404,"Team not found");
    const code = teamAccessCode(team.data.status_token, team.data.access_version + 1);
    const hash = teamAccessHash(team.data.status_token, code);
    if (hash === team.data.access_hash) throw new HttpError(409, "The replacement code matched the current code.");
    const result=await db.rpc("reset_team_access",{
      p_team:teamId,p_admin:id,p_version:team.data.access_version,
      p_hash:hash,
    });
    if(result.error)throw result.error;
    if(result.data==="reset")deliverRoundEmail(db,teamId);
    return Response.json({result:result.data},{status:result.data==="reset"?200:409});
  }

  return null;
}
