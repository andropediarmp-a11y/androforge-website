import { z } from "zod";
import { HttpError, readJson, staff, uuid, type Database } from "./backend";
import { criteriaInput, projectBucket } from "./round-workflow";
import { signedPresentation } from "./project-storage";
import { powerpointText } from "./pptx";
import { publicRoundSettings } from "./round-backend";

const candidateFields = "team_id,name,college,track,result_rank,result_status,submission_id,title,version,created_at,completed_passes,final_score";
const reviewPrefix = "round/admin/evaluations";
const pageInput = z.coerce.number().int().min(0).max(100_000);
const filters = ["all", "initial", "first", "second", "verified"] as const;

export async function handleOrganizerReview(db: Database, request: Request, action: string) {
  if (action !== reviewPrefix && !action.startsWith(reviewPrefix + "/")) return null;
  const { id: organizer } = await staff(db, request, ["admin"]);
  const method = request.method;

  if (action === reviewPrefix && method === "GET") {
    const params = new URL(request.url).searchParams;
    const page = pageInput.parse(params.get("page") ?? "0");
    const filter = z.enum(filters).parse(params.get("filter") ?? "all");
    const search = z.string().trim().max(120).parse(params.get("q") ?? "");
    let candidates = db.from("round_one_review_queue").select(candidateFields);
    if (filter !== "all") candidates = candidates.eq("completed_passes", filters.indexOf(filter) - 1);
    if (search) candidates = candidates.ilike("name", "%" + search.replace(/[\\%_]/g, "\\$&") + "%");
    const [rows, counts, configuration] = await Promise.all([
      candidates.order("completed_passes").order("created_at").order("team_id").range(page * 30, page * 30 + 30),
      db.rpc("organizer_review_counts"),
      db.from("round_settings").select("organizer_rubric,round_one_closes_at,results_open_at,primary_closes_at,results_published_at")
        .eq("singleton", true).single(),
    ]);
    if (rows.error) throw rows.error;
    if (counts.error) throw counts.error;
    if (configuration.error) throw configuration.error;
    const settings = configuration.data;
    return Response.json({
      teams: rows.data.slice(0, 30),
      hasMore: rows.data.length > 30,
      counts: counts.data,
      settings: {
        rubric: settings.organizer_rubric ? criteriaInput.parse(settings.organizer_rubric) : null,
        closesAt: settings.round_one_closes_at,
        resultsOpenAt: settings.results_open_at,
        resultsPublishedAt: settings.results_published_at,
        canScore: !settings.results_published_at,
        canPublish: Date.now() >= Date.parse(settings.results_open_at) && Date.now() < Date.parse(settings.primary_closes_at)
          && !settings.results_published_at,
      },
    });
  }

  if (action === reviewPrefix + "/rubric" && method === "POST") {
    const { rubric } = z.object({ rubric: criteriaInput }).parse(await readJson(request));
    const result = await db.rpc("configure_organizer_rubric", { p_admin: organizer, p_rubric: rubric });
    if (result.error) throw result.error;
    if (result.data === "saved") publicRoundSettings.invalidate();
    return Response.json({ result: result.data }, { status: result.data === "saved" ? 200 : 409 });
  }

  if (action === reviewPrefix + "/workspace" && method === "POST") {
    const { teamId } = z.object({ teamId: uuid }).parse(await readJson(request));
    const candidate = await db.from("round_one_review_queue").select(candidateFields).eq("team_id", teamId).maybeSingle();
    if (candidate.error) throw candidate.error;
    if (!candidate.data) throw new HttpError(404, "Round 1 submission not found");
    const [project, history] = await Promise.all([
      db.from("project_submissions").select("repo_url,demo_url,file_name,object_path").eq("id", candidate.data.submission_id).single(),
      db.from("round_one_reviews").select("pass,reviewer,scores,total,remarks,reviewed_at")
        .eq("submission_id", candidate.data.submission_id).order("pass"),
    ]);
    if (project.error) throw project.error;
    if (history.error) throw history.error;
    let presentation: { name: string; download: string; preview: string | null } | null = null;
    if (project.data.object_path) {
      const name = project.data.file_name ?? "presentation";
      const download = await signedPresentation(db, project.data.object_path, name);
      let preview: string | null = null;
      if (name.toLowerCase().endsWith(".pdf")) {
        const link = await db.storage.from(projectBucket).createSignedUrl(project.data.object_path, 300);
        if (link.error) throw link.error;
        preview = link.data.signedUrl;
      }
      presentation = { name, download, preview };
    }
    return Response.json({ team: candidate.data, repo: project.data.repo_url, driveUrl: project.data.demo_url, presentation, history: history.data });
  }

  if (action === reviewPrefix + "/score" && method === "POST") {
    const input = z.object({
      teamId: uuid,
      submissionId: uuid,
      pass: z.number().int().min(1).max(3),
      scores: z.record(z.string().min(1).max(120), z.number().int().min(0).max(10)),
      remarks: z.string().trim().max(2500),
    }).parse(await readJson(request));
    const result = await db.rpc("record_organizer_review", {
      p_admin: organizer, p_team: input.teamId, p_submission: input.submissionId, p_pass: input.pass,
      p_scores: input.scores, p_remarks: input.remarks,
    });
    if (result.error) throw result.error;
    return Response.json({ result: result.data }, { status: result.data === "saved" ? 200 : 409 });
  }

  if (action === reviewPrefix + "/slides" && method === "POST") {
    const { submissionId } = z.object({ submissionId: uuid }).parse(await readJson(request));
    const result = await db.from("project_submissions").select("object_path")
      .eq("id", submissionId).eq("stage", "round_one").maybeSingle();
    if (result.error) throw result.error;
    if (!result.data?.object_path?.endsWith(".pptx")) throw new HttpError(404, "PowerPoint presentation not found");
    const file = await db.storage.from(projectBucket).download(result.data.object_path);
    if (file.error) throw file.error;
    if (file.data.size > 20_000_000) throw new HttpError(413, "Presentation is too large to preview");
    return Response.json(powerpointText(Buffer.from(await file.data.arrayBuffer())));
  }

  if (action === reviewPrefix + "/ranking" && method === "GET") {
    const { data, error } = await db.from("round_one_review_queue").select("team_id,name,track,final_score,result_rank")
      .eq("completed_passes", 3).order("final_score", { ascending: false }).order("name").order("team_id").limit(61);
    if (error) throw error;
    const shortlist = data.slice(0, 60);
    return Response.json({
      teams: shortlist,
      tiesAtSelectionBoundary: data.length > 50 && data[49].final_score === data[50].final_score,
      tiesAtWaitlistBoundary: data.length > 60 && data[59].final_score === data[60].final_score,
    });
  }

  return null;
}
