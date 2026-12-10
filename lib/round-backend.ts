import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { after } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import {
  deliverEmailJobs, entryPass, entryPassSecret, hashPass, HttpError, readJson, registrationStatusToken,
  paymentUploadKey, removeUnlinkedProof, resolveTeamId, saveProof, staff, storedTeamAccessCode, teamAccessCode, teamAccessHash, teamPass, teamReferenceInput, uuid, verifyUploadChallenge, type Database,
} from "./backend";
import { issueProjectUpload, storePresentation, unlinkUnusedPresentation } from "./project-storage";
import { normalizeUniversity, paymentTermsInput, problemsInput, projectBucket, projectInput, registrationProblemRelease, roundTeamInput, stageInput, teamCredentials, type RegistrationResult } from "./round-workflow";
import { currentTrackName, paymentInput, proofBucket } from "./workflow";

const cookieName = "andropedia_team_session";
const sessionMs = 12 * 60 * 60 * 1000;
const submissionInput = z.object({ submissionId: uuid, submissionKey: uuid });
const receiptFields = "id,stage,version,title,repo_url,demo_url,file_name,created_at";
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

function registrationOpen(settings: Awaited<ReturnType<typeof roundSettings>>) {
  return isBetween(settings.registration_opens_at, settings.round_one_closes_at) ||
    (Date.now() < Date.parse(settings.registration_test_until ?? "") && Date.now() < Date.parse(settings.round_one_closes_at));
}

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

export function deliverRoundEmail(db: Database, teamId?: string) {
  after(() => deliverEmailJobs(db, teamId).catch(() => console.error("Email delivery attempt failed")));
}

function removeIncoming(db: Database, bucket: string, id?: string) {
  if (id) after(async () => {
    const { error } = await db.storage.from(bucket).remove(["incoming/" + id]);
    if (error) console.error("Temporary upload cleanup failed");
  });
}

function registrationRecord(db: Database, teamId: string) {
  return db.from("teams")
    .select("id,reference_id,status_token,access_version,access_hash,created_at,name,track,participants(position,name),project_submissions(stage,file_name,repo_url)")
    .eq("id", teamId).eq("project_submissions.stage", "round_one");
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

export async function handleRoundRequest(db: Database, request: Request, action: string) {
  const method = request.method;
  if (action === "round/config" && method === "GET") {
    const settings = await roundSettings(db);
    return Response.json({
      registrationOpen: registrationOpen(settings),
      registrationOpensAt: settings.registration_opens_at, roundOneClosesAt: settings.round_one_closes_at,
      problemsOpenAt: settings.problems_open_at, submissionsOpen: isBetween(settings.problems_open_at, settings.round_one_closes_at),
      problems: Date.now() >= Date.parse(settings.problems_open_at) ? problemsInput.parse(settings.problems) : {},
      resultsPublished: !!settings.results_published_at, maxPresentationBytes: settings.max_presentation_bytes,
    });
  }

  if (action === "round/team-name" && method === "POST") {
    const { name } = z.object({ name: z.string().trim().min(1).max(120) }).parse(await readJson(request));
    const { data, error } = await db.from("teams").select("id").eq("name_key", normalizeUniversity(name)).maybeSingle();
    if (error) throw error;
    return Response.json({ available: !data }, { headers: { "Cache-Control": "no-store" } });
  }

  if (action === "round/login" && method === "POST") {
    const input = teamCredentials.parse(await readJson(request));
    const key = createHmac("sha256", entryPassSecret()).update("login:" + normalizeUniversity(input.name)).digest("hex");
    const limit = await db.rpc("claim_round_login", { p_key: key });
    if (limit.error) throw limit.error;
    if (!limit.data) throw new HttpError(429, "Too many sign-in attempts. Please try again in 15 minutes.");
    const { data, error } = await db.from("teams").select("id,status_token,access_version,access_hash")
      .eq("name_key", normalizeUniversity(input.name)).not("access_hash", "is", null).maybeSingle();
    if (error) throw error;
    const hash = input.code.length === 6 ? teamAccessHash(data?.status_token ?? "", input.code) : hashPass(input.code);
    if (!data || data.access_hash.length !== hash.length || !timingSafeEqual(Buffer.from(data.access_hash, "utf8"), Buffer.from(hash, "utf8"))) {
      throw new HttpError(401, "Team name or private code is incorrect");
    }
    return Response.json({ signedIn: true }, { headers: { "Set-Cookie": sessionCookie(request, data.id,data.access_version) } });
  }

  if (action === "round/logout" && method === "POST") {
    return Response.json({ signedOut: true }, { headers: { "Set-Cookie": sessionCookie(request, null) } });
  }

  if (action === "round/register" && method === "POST") {
    const input = submissionInput.extend({
      team: roundTeamInput, project: projectInput.optional(), captcha: z.string().max(2048).optional(),
    }).parse(await readJson(request));
    const { status, code, existing } = await previousRegistration(db, input);
    const settings = await roundSettings(db);
    const receipt = (team: NonNullable<typeof existing>): RegistrationResult => ({
      teamReference: team.reference_id,
      name: team.name,
      track: currentTrackName(team.track),
      memberNames: team.participants.sort((a, b) => a.position - b.position).map(member => member.name),
      submission: team.project_submissions.some(project => project.file_name) ? "presentation"
        : team.project_submissions.some(project => project.repo_url) ? "repository" : "pending",
      code,
      problemsOpenAt: Date.now() < Date.parse(settings.problems_open_at)
        ? registrationProblemRelease(settings, Date.parse(team.created_at)) : undefined,
    });
    if (existing) {
      return Response.json(receipt(existing), {
        headers: { "Set-Cookie": sessionCookie(request, existing.id,existing.access_version) },
      });
    }
    if (!registrationOpen(settings)) throw new HttpError(409, "Registration is closed");
    if (input.project && !isBetween(settings.problems_open_at, settings.round_one_closes_at)) throw new HttpError(409, "Round 1 submissions are closed");
    if (input.project && !input.project.uploadId && !input.project.repoUrl) throw new HttpError(400, "Add a presentation or a GitHub repository");
    if (!input.project?.uploadId) await verifyUploadChallenge(input.captcha);
    const file = input.project?.uploadId ? await storePresentation(db, input.project.uploadId, settings.max_presentation_bytes) : undefined;
    try {
      const result = await db.rpc("register_round_one", {
        p_id: input.submissionId, p_status: status, p_access_hash: teamAccessHash(status, code),
        p_team: { ...input.team, consentVersion: "androforge-round-one-2027" },
        p_project: input.project ? { title: input.project.title, repoUrl: input.project.repoUrl, ...file } : null,
      });
      if (result.error?.code === "23505" && result.error.message.includes("teams_name_key_unique")) {
        throw new HttpError(409, "That team name is already taken. Choose another.");
      }
      if (result.error) throw result.error;
      if (result.data !== "received") return Response.json({ result: result.data }, { status: 409 });
      removeIncoming(db, projectBucket, input.project?.uploadId);
      deliverRoundEmail(db, input.submissionId);
      const registered = await registrationRecord(db, input.submissionId).single();
      if (registered.error) throw registered.error;
      return Response.json(receipt(registered.data), {
        status: 201, headers: { "Set-Cookie": sessionCookie(request, input.submissionId) },
      });
    } finally {
      if (file) await unlinkUnusedPresentation(db, file.objectPath);
    }
  }

  if (action === "round/presentation-upload" && method === "POST") {
    const { stage, registration, captcha } = z.object({
      stage: stageInput, registration: z.boolean().optional(), captcha: z.string().max(2048).optional(),
    }).parse(await readJson(request));
    const settings = await roundSettings(db);
    if (registration) {
      if (stage !== "round_one" || !isBetween(settings.problems_open_at, settings.round_one_closes_at)) throw new HttpError(409, "Round 1 submissions are closed");
    } else {
      const team = await currentTeam(db, request);
      if (stage === "round_one" ? !isBetween(settings.problems_open_at, settings.round_one_closes_at) :
        team.payment_status !== "approved" || !isBetween(settings.final_opens_at, settings.final_closes_at)) {
        throw new HttpError(409, "Project submissions are closed");
      }
    }
    await verifyUploadChallenge(captcha);
    return Response.json(await issueProjectUpload(db));
  }

  if (action === "round/project" && method === "POST") {
    const team = await currentTeam(db, request);
    const { stage, requestId, project } = z.object({ stage: stageInput, requestId: uuid, project: projectInput }).parse(await readJson(request));
    const previous = await db.from("project_submissions").select(receiptFields)
      .eq("team_id", team.id).eq("stage", stage).eq("request_id", requestId).maybeSingle();
    if (previous.error) throw previous.error;
    if (previous.data) return Response.json({ submission: previous.data });
    const settings = await roundSettings(db);
    if (stage === "round_one" ? !isBetween(settings.problems_open_at,settings.round_one_closes_at) :
      team.payment_status !== "approved" || !isBetween(settings.final_opens_at,settings.final_closes_at)) {
      throw new HttpError(409,"Project submissions are closed");
    }
    const file = project.uploadId ? await storePresentation(db, project.uploadId, settings.max_presentation_bytes) : undefined;
    try {
      const result = await db.rpc("save_project_submission", {
        p_team: team.id, p_stage: stage, p_request: requestId,
        p_project: { title: project.title, repoUrl: project.repoUrl, demoUrl: stage === "final" ? project.demoUrl : undefined, ...file },
      });
      if (result.error) throw result.error;
      if (result.data?.result !== "saved") return Response.json({ result: result.data?.result }, { status: 409 });
      removeIncoming(db, projectBucket, project.uploadId);
      deliverRoundEmail(db, team.id);
      return Response.json({ submission: result.data.submission });
    } finally {
      if (file) await unlinkUnusedPresentation(db, file.objectPath);
    }
  }

  if (action === "round/status" && method === "GET") {
    const team = await currentTeam(db, request);
    const settings = await roundSettings(db);
    const { data: projects, error } = await db.from("project_submissions").select(receiptFields)
      .eq("team_id", team.id).order("version", { ascending: false });
    if (error) throw error;
    const approved = team.payment_status === "approved";
    const canPay = await paymentAvailable(db, team);
    const terms = team.payment_terms ? paymentTermsInput.parse(team.payment_terms) : null;
    const amount = team.expected_amount_paise;
    const paymentReference = canPay ? "AF27T" + String(team.result_rank).padStart(2, "0") : null;
    const upiUri = paymentReference && terms && amount ? "upi://pay?" + new URLSearchParams({
      pa: terms.upiId, pn: terms.payee, am: (amount / 100).toFixed(2), cu: "INR",
      tr: paymentReference, tn: "ANDROFORGE 27 " + paymentReference,
    }).toString().replaceAll("+", "%20") : null;
    const roster = await db.from("participants").select("id,position,name,email,phone,college,academic_year,attendance(checked_in_at)").eq("team_id", team.id).order("position");
    if (roster.error) throw roster.error;
    let note: string | null = null;
    if (team.payment_status === "needs_correction") {
      const proof = await db.from("payment_proofs").select("payment_reviews(note)").eq("team_id",team.id)
        .order("revision",{ascending:false}).limit(1).maybeSingle();
      if (proof.error) throw proof.error;
      const review = proof.data?.payment_reviews;
      note = (Array.isArray(review) ? review[0] : review)?.note ?? null;
    }
    return Response.json({
      id: team.id, reference: team.reference_id, name: team.name, track: currentTrackName(team.track), resultStatus: settings.results_published_at ? team.result_status : null,
      paymentStatus: team.payment_status, wave: team.payment_wave, deadline: team.payment_deadline, canPay, amount, note,
      refund: terms?.refund, basis: terms?.basis, feePaise: terms?.feePaise, platformFeePaise: terms?.platformFeePaise,
      payee: canPay ? terms?.payee : undefined, upiId: canPay ? terms?.upiId : undefined, upiUri, paymentReference,
      upiQr: upiUri ? await QRCode.toDataURL(upiUri, { width: 512, margin: 4, errorCorrectionLevel: "M" }) : null,
      passQr: approved && team.pass_hash ? await QRCode.toDataURL(await teamPass(db, team)) : null,
      projects, participants: roster.data,
      roundOneOpen: isBetween(settings.problems_open_at, settings.round_one_closes_at),
      finalOpen: approved && isBetween(settings.final_opens_at, settings.final_closes_at),
      maxPresentationBytes: settings.max_presentation_bytes,
    });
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
    const proof = await saveProof(db, uploadKey, payment);
    try {
      const result = await db.rpc("submit_invited_payment", { p_team: team.id, p_pass_hash: hashPass(entryPass(team.status_token)), ...proof });
      if (result.error) throw result.error;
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
    if (result.data === "published") deliverRoundEmail(db);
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
