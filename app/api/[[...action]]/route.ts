import { randomUUID } from "node:crypto";
import { after } from "next/server";
import QRCode from "qrcode";
import { z } from "zod";
import {
  checkJobSecret, cleanIncomingProofs, database, deliverEmailJobs, eventSettings, hashPass, HttpError,
  passInput, paymentUploadKey, readJson, removeUnlinkedProof, saveProof, staff,
  resolveTeamId, teamPass, teamReferenceColumn, teamReferenceInput, uuid, verifyUploadChallenge,
  type Database,
} from "@/lib/backend";
import { eventContent, paymentInput, proofBucket, tracks, currentTrackName, trackFilterNames } from "@/lib/workflow";
import { handleRoundRequest } from "@/lib/round-backend";
import { drivePresentationUrl, projectBucket } from "@/lib/round-workflow";
import { handleJudgingRequest } from "@/lib/judging-backend";
import { handleOrganizerReview } from "@/lib/organizer-review";
import { publicRequestLimit } from "@/lib/public-request-limit";
import { publicEventSettings } from "@/lib/backend";
import { handleParticipantNotifications } from "@/lib/participant-notification-backend";

export const runtime = "nodejs";
type Context = { params: Promise<{ action?: string[] }> };
const financeRoles = ["finance", "admin"];
const entryRoles = ["entry", "admin"];
const proofInput = z.object({ uploadId: uuid, payment: paymentInput });
const lookupInput = z.union([z.strictObject({ passToken: passInput }), z.strictObject({ teamReference: teamReferenceInput })]);
const roster = "participants(id,position,name,attendance(checked_in_at))";
const pageInput = z.coerce.number().int().min(0).max(100_000);

async function findEntryTeam(db: Database, input: z.infer<typeof lookupInput>) {
  const query = db.from("teams").select(`id,reference_id,name,track,payment_status,check_ins(checked_in_at),${roster}`);
  const { data, error } = await ("passToken" in input
    ? query.eq(input.passToken.startsWith("v1.") ? "pass_hash" : "legacy_pass_hash", hashPass(input.passToken))
    : query.eq(teamReferenceColumn(input.teamReference), input.teamReference)).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(404, "Team not found");
  return data;
}

function queueEmail(db: Database, teamId: string) {
  after(() => deliverEmailJobs(db, teamId).catch(() => console.error("Email delivery attempt failed")));
}

function cleanUpload(db: Database, uploadId: string) {
  after(async () => {
    const { error } = await db.storage.from(proofBucket).remove(["incoming/" + uploadId]);
    if (error) console.error("Receipt cleanup failed");
  });
}

async function handle(request: Request, context: Context): Promise<Response> {
  try {
    const action = (await context.params).action?.join("/");
    const method = request.method;
    if (action === "health" && method === "GET") return Response.json({ ok: true });
    const retryAfter = publicRequestLimit(request, action ?? "");
    if (retryAfter) return Response.json({ error: "Too many requests. Please try again shortly." }, {
      status: 429, headers: { "Retry-After": String(retryAfter) },
    });
    const db = database();

    if (action?.startsWith("round/")) {
      const round = await handleParticipantNotifications(db, request, action) ??
        await handleOrganizerReview(db, request, action) ??
        await handleRoundRequest(db, request, action) ?? await handleJudgingRequest(db, request, action);
      if (round) return round;
    }

    if (action === "registration/upload" && method === "POST") {
      const { token, captcha } = z.object({ token: uuid, captcha: z.string().max(2048).optional() }).parse(await readJson(request));
      const { data, error } = await db.from("teams").select("payment_status").eq("status_token", token).is("access_hash", null).maybeSingle();
      if (error) throw error;
      if (data?.payment_status !== "needs_correction") throw new HttpError(409, "Registration is not accepting corrections");
      await verifyUploadChallenge(captcha);
      const uploadId = randomUUID();
      const uploadPath = "incoming/" + paymentUploadKey(token, uploadId);
      const result = await db.storage.from(proofBucket).createSignedUploadUrl(uploadPath, { upsert: false });
      if (result.error) throw result.error;
      return Response.json({ uploadId, uploadPath, uploadToken: result.data.token });
    }

    if (action === "registration/status" && method === "POST") {
      const { token } = z.object({ token: uuid }).parse(await readJson(request));
      const { data, error } = await db.from("teams")
        .select(`id,reference_id,name,track,payment_status,expected_amount_paise,pass_hash,status_token,${roster},payment_proofs(payment_reviews(note))`)
        .order("revision", { referencedTable: "payment_proofs", ascending: false })
        .limit(1, { referencedTable: "payment_proofs" })
        .eq("status_token", token).is("access_hash", null).maybeSingle();
      if (error) throw error;
      if (!data) throw new HttpError(404, "Registration not found");
      const { pass_hash, status_token, payment_proofs, ...team } = data;
      const review = payment_proofs[0]?.payment_reviews;
      const note = team.payment_status === "needs_correction" ? (Array.isArray(review) ? review[0] : review)?.note ?? null : null;
      return Response.json({
        ...team, note, passQr: team.payment_status === "approved"
          ? await QRCode.toDataURL(await teamPass(db, { id: data.id, pass_hash, status_token })) : null,
      });
    }

    if (action === "registration/proof" && method === "POST") {
      const { token, uploadId, payment } = proofInput.extend({ token: uuid }).parse(await readJson(request));
      const { data: team, error: lookupError } = await db.from("teams").select("payment_status,expected_amount_paise")
        .eq("status_token", token).is("access_hash", null).maybeSingle();
      if (lookupError) throw lookupError;
      if (team?.payment_status !== "needs_correction") throw new HttpError(409, "Registration is not accepting corrections");
      if (payment.amountPaise !== team.expected_amount_paise) throw new HttpError(400, "The amount paid must match the original registration fee");
      const uploadKey = paymentUploadKey(token, uploadId);
      const proof = await saveProof(db, uploadKey, payment);
      const { data, error } = await db.rpc("replace_registration_proof", { p_status: token, ...proof });
      await removeUnlinkedProof(db, proof.p_path);
      if (error) throw error;
      if (data !== "pending") return Response.json({ result: data }, { status: 409 });
      cleanUpload(db, uploadKey);
      return Response.json({ paymentStatus: data });
    }

    if (action === "staff/session" && method === "GET") {
      const { role } = await staff(db, request, ["finance", "entry", "admin", "judge"]);
      return Response.json({ role });
    }

    if (action === "staff/payments" && method === "GET") {
      await staff(db, request, financeRoles);
      const page = pageInput.parse(new URL(request.url).searchParams.get("page") ?? "0");
      const { data, error } = await db.from("teams")
        .select("id,name,captain_email,expected_amount_paise,created_at,payment_proofs(id,reference,paid_at,bank_name,amount_paise)")
        .eq("payment_status", "pending").order("created_at").order("id").range(page * 50, page * 50 + 49)
        .order("revision", { referencedTable: "payment_proofs", ascending: false })
        .limit(1, { referencedTable: "payment_proofs" });
      if (error) throw error;
      return Response.json({ teams: data });
    }

    if (action === "staff/proof" && method === "POST") {
      await staff(db, request, financeRoles);
      const { proofId } = z.object({ proofId: uuid }).parse(await readJson(request));
      const { data, error } = await db.from("payment_proofs").select("object_path").eq("id", proofId).maybeSingle();
      if (error) throw error;
      if (!data) throw new HttpError(404, "Proof not found");
      const signed = await db.storage.from(proofBucket).createSignedUrl(data.object_path, 60);
      if (signed.error) throw signed.error;
      return Response.json({ url: signed.data.signedUrl });
    }

    if (action === "staff/review" && method === "POST") {
      const { id: reviewer } = await staff(db, request, financeRoles);
      const input = z.object({
        teamId: uuid, proofId: uuid, decision: z.enum(["approved", "needs_correction"]),
        bankMatched: z.boolean().optional(), note: z.string().trim().min(1).max(500).optional(),
        bankAmountPaise: z.number().int().positive().max(2_147_483_647).optional(),
        bankReference: paymentInput.shape.reference.optional(),
        bankCreditedAt: paymentInput.shape.paidAt.optional(),
        releaseUtr: z.boolean().optional(),
      }).parse(await readJson(request));
      if (input.decision === "approved" && (!input.bankMatched || input.bankAmountPaise === undefined ||
        !input.bankReference || !input.bankCreditedAt)) {
        throw new HttpError(400, "Enter the bank’s UTR, credit amount and credit time before approving");
      }
      if (input.decision === "needs_correction" && !input.note) throw new HttpError(400, "A correction note is required");
      const { data, error } = await db.rpc("review_bank_payment", {
        p_team: input.teamId, p_proof: input.proofId, p_staff: reviewer, p_decision: input.decision, p_note: input.note ?? null,
        p_bank_amount: input.bankAmountPaise ?? null,
        p_bank_reference: input.bankReference ?? null, p_bank_credited_at: input.bankCreditedAt ?? null,
        p_release_utr: input.decision === "needs_correction" && input.releaseUtr === true,
      });
      if (error) throw error;
      if (data === "incorrect_bank_amount") throw new HttpError(409, "The amount credited must match the team’s expected payment");
      if (data === "incorrect_bank_reference") throw new HttpError(409, "The UTR in the receiving bank must match the submitted UTR");
      if (data === "bank_credit_outside_window") throw new HttpError(409, "The credit time on the bank record is outside the payment window");
      if (data === input.decision) queueEmail(db, input.teamId);
      return Response.json({ result: data }, { status: data === input.decision ? 200 : data === "missing" ? 404 : 409 });
    }

    if (action === "staff/lookup" && method === "POST") {
      await staff(db, request, entryRoles);
      const team = await findEntryTeam(db, lookupInput.parse(await readJson(request)));
      return Response.json({ team });
    }

    if (action === "staff/recent-check-ins" && method === "GET") {
      await staff(db, request, entryRoles);
      const { data, error } = await db.from("attendance")
        .select("participant_id,checked_in_at,participants!inner(name,teams!inner(name))")
        .order("checked_in_at", { ascending: false }).order("participant_id").limit(10);
      if (error) throw error;
      return Response.json({ attendance: data });
    }

    if (action === "staff/check-in" && method === "POST") {
      const { id: staffId } = await staff(db, request, entryRoles);
      const input = z.object({ teamReference: teamReferenceInput, participantIds: z.array(uuid).min(1).max(30) }).parse(await readJson(request));
      const teamId = await resolveTeamId(db, input.teamReference);
      const result = await db.rpc("check_in_event_participants", {
        p_team: teamId, p_staff: staffId, p_participants: input.participantIds,
      });
      if (result.error) throw result.error;
      if (!["checked_in", "already_checked_in"].includes(result.data)) return Response.json({ result: result.data }, { status: 409 });
      const team = await findEntryTeam(db, { teamReference: input.teamReference });
      return Response.json({ result: result.data, team });
    }

    if (action === "staff/overview" && method === "GET") {
      await staff(db, request, ["admin"]);
      const { data, error } = await db.rpc("event_overview");
      if (error) throw error;
      return Response.json(data);
    }

    if (action === "staff/teams" && method === "GET") {
      await staff(db, request, ["admin"]);
      const params = new URL(request.url).searchParams;
      const page = pageInput.parse(params.get("page") ?? "0");
      const search = z.string().trim().max(120).parse(params.get("search") ?? "");
      const requestedTrack = params.get("track");
      const track = requestedTrack === null ? undefined : z.enum(tracks).parse(currentTrackName(requestedTrack));
      const payment = z.enum(["not_due", "pending", "approved", "needs_correction"]).optional().parse(params.get("payment") ?? undefined);
      const query = db.from("teams")
        .select("id,reference_id,name,captain_email,track,payment_status,participants(id,position,name,email,phone,college,department,academic_year,roll_number,attendance(checked_in_at))")
        .order("position", { referencedTable: "participants" })
        .order("created_at", { ascending: false }).order("id").range(page * 50, page * 50 + 49);
      if (search) {
        const reference = teamReferenceInput.safeParse(search);
        if (reference.success) query.eq(teamReferenceColumn(reference.data), reference.data);
        else query.ilike("name", "%" + search.replaceAll("*", "%").replace(/[\\%_]/g, "\\$&") + "%");
      }
      if (track) query.in("track", trackFilterNames(track));
      if (payment) query.eq("payment_status", payment);
      const { data, error } = await query;
      if (error) throw error;
      return Response.json({ teams: data.map(team => ({ ...team, track: team.track ? currentTrackName(team.track) : null })) });
    }

    if (action === "staff/settings" && ["GET", "POST"].includes(method)) {
      await staff(db, request, ["admin"]);
      if (method === "GET") return Response.json(await eventSettings(db));
      const input = z.object({ content: eventContent }).parse(await readJson(request));
      const { error } = await db.from("event_settings").update(input).eq("singleton", true);
      if (error) throw error;
      publicEventSettings.invalidate();
      return Response.json({ saved: true });
    }

    if (action === "staff/export" && method === "GET") {
      await staff(db, request, ["admin"]);
      return exportParticipants(db);
    }

    if (action === "staff/export-registrations" && method === "GET") {
      await staff(db, request, ["admin"]);
      return exportRegistrations(db);
    }

    if (action === "jobs/email" && method === "POST") {
      checkJobSecret(request);
      const emails = await deliverEmailJobs(db);
      const selection = await db.rpc("advance_round_selection");
      if (selection.error) throw selection.error;
      const [receipts, presentations] = await Promise.all([cleanIncomingProofs(db), cleanIncomingProofs(db, projectBucket)]);
      return Response.json({ ...emails, selection: selection.data, removedUploads: receipts + presentations });
    }
    throw new HttpError(404, "Endpoint not found");
  } catch (error) {
    if (error instanceof HttpError) return Response.json({ error: error.message }, { status: error.status });
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid input", fields: error.issues.map(({ path, message }) => ({ path, message })) }, { status: 400 });
    }
    const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
    console.error("Backend request failed", typeof code === "string" ? code : "Provider error");
    return Response.json({ error: "Request failed" }, { status: 500 });
  }
}

function csvRow(values: unknown[]) {
  return values.map((value) => {
    const cell = String(value ?? "");
    const safe = /^[\u0000-\u0020]*[=+\-@]|^[\t\r\n]/.test(cell) ? "'" + cell : cell;
    return '"' + safe.replaceAll('"', '""') + '"';
  }).join(",") + "\r\n";
}

function streamCsv(filename: string, columns: string[], loadPage: (offset: number, size: number) => Promise<unknown[][]>) {
  const encoder = new TextEncoder();
  const pageSize = 250;
  let offset = 0;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(encoder.encode("\uFEFF" + csvRow(columns)));
    },
    async pull(controller) {
      try {
        const rows = await loadPage(offset, pageSize);
        if (rows.length) controller.enqueue(encoder.encode(rows.map(csvRow).join("")));
        offset += rows.length;
        if (rows.length < pageSize) controller.close();
      } catch {
        controller.error(new Error("Export failed"));
      }
    },
  });
  return new Response(body, { headers: {
    "Content-Type": "text/csv; charset=utf-8",
    "Content-Disposition": `attachment; filename="${filename}"`,
  } });
}

function exportParticipants(db: Database) {
  return streamCsv("andropedia-participants.csv", [
    "Team reference", "Team", "Track", "Payment", "Member", "Email", "Phone",
    "College", "Department", "Year", "Roll number", "Checked in at (UTC)",
  ], async (offset, size) => {
    const { data, error } = await db.from("participants").select(
      "name,email,phone,college,department,academic_year,roll_number,teams!inner(reference_id,name,track,payment_status),attendance(checked_in_at)",
    ).order("team_id").order("position").range(offset, offset + size - 1);
    if (error) throw error;
    return data.map((row) => {
      const team = Array.isArray(row.teams) ? row.teams[0] : row.teams;
      const attendance = Array.isArray(row.attendance) ? row.attendance[0] : row.attendance;
      return [team?.reference_id, team?.name, team?.track, team?.payment_status, row.name,
        row.email, row.phone, row.college, row.department, row.academic_year, row.roll_number, attendance?.checked_in_at];
    });
  });
}

function exportRegistrations(db: Database) {
  return streamCsv("androforge-registrations.csv", [
    "Team reference", "Team name", "Team leader", "College", "Leader email", "Leader phone", "Track", "Round 1 Google Drive link",
  ], async (offset, size) => {
    const { data, error } = await db.from("teams")
      .select("reference_id,name,college,captain_email,track,participants(name,email,phone),project_submissions(demo_url,drive_url)")
      .eq("participants.position", 1)
      .eq("project_submissions.stage", "round_one")
      .order("version", { referencedTable: "project_submissions", ascending: false })
      .limit(1, { referencedTable: "project_submissions" })
      .order("created_at").order("id").range(offset, offset + size - 1);
    if (error) throw error;
    return data.map((team) => {
      const leader = team.participants[0];
      const project = team.project_submissions[0];
      // Round 1 stores its Drive link in demo_url for existing submissions.
      const driveLink = drivePresentationUrl.safeParse(project?.drive_url ?? project?.demo_url);
      return [team.reference_id, team.name, leader?.name, team.college, leader?.email ?? team.captain_email,
        leader?.phone, team.track ? currentTrackName(team.track) : "", driveLink.data];
    });
  });
}

async function dispatch(request: Request, context: Context) {
  const response = await handle(request, context);
  response.headers.set("Cache-Control", "no-store");
  return response;
}

export { dispatch as GET, dispatch as POST };
