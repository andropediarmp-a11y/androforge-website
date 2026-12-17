import { z } from "zod";
import { hashPass, HttpError, passInput, readJson, resolveTeamId, staff, teamReferenceColumn, teamReferenceInput, uuid, type Database } from "./backend";
import { signedPresentation } from "./project-storage";
import { criteriaInput, stageInput } from "./round-workflow";

async function checkAssignment(db: Database, judge: string, team: string, stage: string) {
  const { data, error } = await db.from("judge_assignments").select("team_id")
    .eq("judge_id",judge).eq("team_id",team).eq("stage",stage).maybeSingle();
  if (error) throw error;
  if (!data) throw new HttpError(403,"That team is not assigned to you for this round");
}

const selection = z.object({ teamId: uuid, stage: stageInput });

export async function handleJudgingRequest(db: Database, request: Request, action: string) {
  const method = request.method;
  if (action === "round/judge/lookup" && method === "POST") {
    const { id } = await staff(db,request,["judge"]);
    const input = z.union([
      z.strictObject({ stage:stageInput, teamId:teamReferenceInput }),
      z.strictObject({ stage:stageInput, passToken:passInput }),
    ]).parse(await readJson(request));
    const query = db.from("teams").select("id,reference_id,name,track,payment_status").not("access_hash","is",null);
    const { data:team,error } = await ("passToken" in input
      ? query.eq("pass_hash",hashPass(input.passToken))
      : query.eq(teamReferenceColumn(input.teamId),input.teamId)).maybeSingle();
    if (error) throw error;
    if (!team) throw new HttpError(404,"Team not found");
    await checkAssignment(db,id,team.id,input.stage);
    if (input.stage==="final" && team.payment_status!=="approved") throw new HttpError(403,"Team payment is unverified");
    const [round, project, evaluation, publication] = await Promise.all([
      db.from("judging_rounds").select("rubric").eq("stage",input.stage).single(),
      db.from("project_submissions").select("id,title,repo_url,demo_url,drive_url,file_name,created_at").eq("team_id",team.id)
        .eq("stage",input.stage).order("version",{ascending:false}).limit(1).maybeSingle(),
      db.from("judge_evaluations").select("submission_id,scores,remarks,finalized_at,weighted_score")
        .eq("judge_id",id).eq("team_id",team.id).eq("stage",input.stage).maybeSingle(),
      input.stage === "round_one"
        ? db.from("round_settings").select("results_published_at").eq("singleton",true).single()
        : null,
    ]);
    if (round.error) throw round.error;
    if (project.error) throw project.error;
    if (evaluation.error) throw evaluation.error;
    if (publication?.error) throw publication.error;
    return Response.json({
      team, round: round.data, project: project.data,
      evaluation: evaluation.data?.submission_id === project.data?.id ? evaluation.data : null,
      scoringLocked: Boolean(publication?.data?.results_published_at),
    });
  }

  if (action === "round/judge/presentation" && method === "POST") {
    const { id } = await staff(db,request,["judge"]);
    const input = selection.extend({ submissionId:uuid }).parse(await readJson(request));
    await checkAssignment(db,id,input.teamId,input.stage);
    const { data,error } = await db.from("project_submissions").select("object_path,file_name,teams!inner(payment_status)")
      .eq("id",input.submissionId).eq("team_id",input.teamId).eq("stage",input.stage).maybeSingle();
    if (error) throw error;
    const team = Array.isArray(data?.teams) ? data.teams[0] : data?.teams;
    if (!data?.object_path || (input.stage==="final" && team?.payment_status!=="approved")) throw new HttpError(404,"Presentation not found");
    return Response.json({ url:await signedPresentation(db,data.object_path,data.file_name??"presentation") });
  }

  if (action === "round/judge/evaluation" && method === "POST") {
    const { id } = await staff(db,request,["judge"]);
    const input = selection.extend({
      scores:z.record(z.string().min(1).max(120),z.number().int().min(0).max(10)),
      remarks:z.string().trim().max(2500), finalize:z.boolean(), submissionId:uuid,
    }).parse(await readJson(request));
    const result = await db.rpc("record_evaluation",{
      p_judge:id,p_team:input.teamId,p_stage:input.stage,p_submission:input.submissionId,
      p_scores:input.scores,p_remarks:input.remarks,p_finalize:input.finalize,
    });
    if (result.error) throw result.error;
    return Response.json({ result:result.data },{ status:["saved","finalized"].includes(result.data)?200:409 });
  }

  if (action === "round/admin/judging" && method === "GET") {
    await staff(db,request,["admin"]);
    const stage = stageInput.parse(new URL(request.url).searchParams.get("stage"));
    const [config, totals, judges] = await Promise.all([
      db.from("judging_rounds").select("rubric").eq("stage",stage).maybeSingle(),
      db.rpc("judging_overview",{p_stage:stage}),
      db.from("staff").select("user_id").eq("role","judge").order("user_id"),
    ]);
    if (config.error) throw config.error;
    if (totals.error) throw totals.error;
    if (judges.error) throw judges.error;
    return Response.json({ config:config.data, totals:totals.data, judges:judges.data });
  }

  if (action === "round/admin/rubric" && method === "POST") {
    const { id } = await staff(db,request,["admin"]);
    const input = z.object({
      stage:stageInput,rubric:criteriaInput,
    }).parse(await readJson(request));
    const result=await db.rpc("configure_judging",{p_admin:id,p_stage:input.stage,p_rubric:input.rubric,p_opens:"-infinity",p_closes:"infinity"});
    if (result.error) throw result.error;
    return Response.json({ result:result.data },{status:result.data==="saved"?200:409});
  }

  if (action === "round/admin/assign-judge" && method === "POST") {
    const { id } = await staff(db,request,["admin"]);
    const { stage,teamId:reference,judgeId } = selection.extend({teamId:teamReferenceInput,judgeId:uuid}).parse(await readJson(request));
    const teamId = await resolveTeamId(db, reference);
    const result=await db.rpc("assign_judge",{p_admin:id,p_stage:stage,p_team:teamId,p_judge:judgeId});
    if (result.error) throw result.error;
    return Response.json({result:result.data},{status:result.data==="assigned"?200:409});
  }
  if (action === "round/admin/reopen-evaluation" && method === "POST") {
    const { id }=await staff(db,request,["admin"]);
    const input=selection.extend({teamId:teamReferenceInput,judgeId:uuid,reason:z.string().trim().min(1).max(500)}).parse(await readJson(request));
    const teamId = await resolveTeamId(db, input.teamId);
    const result=await db.rpc("reopen_evaluation",{
      p_admin:id,p_judge:input.judgeId,p_team:teamId,p_stage:input.stage,p_note:input.reason,
    });
    if(result.error)throw result.error;
    return Response.json({result:result.data},{status:result.data==="reopened"?200:409});
  }
  return null;
}
