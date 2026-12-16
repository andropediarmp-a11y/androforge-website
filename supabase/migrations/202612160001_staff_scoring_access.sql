-- Staff may score at any time. Published Round 1 results stay locked.
create or replace function public.record_organizer_review(
  p_admin uuid,p_team uuid,p_submission uuid,p_pass integer,p_scores jsonb,p_remarks text
) returns text language plpgsql set search_path = '' as $$
declare settings public.round_settings; latest uuid; last_pass integer; weighted numeric;
begin
  if not exists(select 1 from public.staff where user_id=p_admin and role='admin') then return 'access_denied'; end if;
  -- Score and publication share this lock so no review can change a published ranking.
  select * into settings from public.round_settings where singleton for update;
  if settings.results_published_at is not null then return 'results_published'; end if;
  if settings.organizer_rubric is null then return 'configure_rubric_first'; end if;
  perform 1 from public.teams where id=p_team and access_hash is not null for update;
  if not found then return 'team_not_found'; end if;
  select id into latest from public.project_submissions
    where team_id=p_team and stage='round_one' order by version desc limit 1;
  if latest is null or latest is distinct from p_submission then return 'submission_updated'; end if;
  select coalesce(max(pass),0) into last_pass from public.round_one_reviews where submission_id=latest;
  if p_pass is null or p_pass<>last_pass+1 or p_pass>3 then return 'review_order_changed'; end if;
  if jsonb_typeof(p_scores) is distinct from 'object' then return 'invalid_scores'; end if;
  if (select count(*) from jsonb_each(p_scores))<>jsonb_array_length(settings.organizer_rubric) or
     exists(select 1 from jsonb_each(p_scores) score where
        not exists(select 1 from jsonb_array_elements(settings.organizer_rubric) criterion where criterion->>'name'=score.key)
        or case when jsonb_typeof(score.value)='number' then
          (score.value::text)::numeric not between 0 and 10 or mod((score.value::text)::numeric,1)<>0
        else true end) then return 'invalid_scores'; end if;
  select sum((p_scores->>(criterion->>'name'))::numeric * (criterion->>'weight')::numeric / 10)
    into weighted from jsonb_array_elements(settings.organizer_rubric) criterion;
  insert into public.round_one_reviews(submission_id,pass,reviewer,scores,total,remarks)
    values(latest,p_pass,p_admin,p_scores,weighted,btrim(coalesce(p_remarks,'')));
  return 'saved';
end;
$$;

create or replace function public.record_evaluation(p_judge uuid,p_team uuid,p_stage text,p_submission uuid,p_scores jsonb,p_remarks text,p_finalize boolean)
returns text language plpgsql set search_path = '' as $$
declare settings public.judging_rounds; score numeric; entered integer; expected integer; submission uuid;
begin
  if not exists(select 1 from public.judge_assignments where judge_id=p_judge and team_id=p_team and stage=p_stage) then return 'not_assigned'; end if;
  select * into settings from public.judging_rounds where stage=p_stage;
  if not found then return 'configure_rubric_first'; end if;
  if p_stage='round_one' then
    perform 1 from public.round_settings where singleton for update;
    if exists(select 1 from public.round_settings where singleton and results_published_at is not null) then return 'results_published'; end if;
  end if;
  perform 1 from public.teams where id=p_team for update;
  select id into submission from public.project_submissions where team_id=p_team and stage=p_stage order by version desc limit 1;
  if not found then return 'missing_project'; end if;
  if submission is distinct from p_submission then return 'submission_updated'; end if;
  if jsonb_typeof(p_scores)<>'object' or exists(select 1 from jsonb_each(p_scores) item where
    case when jsonb_typeof(item.value)='number' then (item.value::text)::numeric not between 0 and 10 else true end or
    not exists(select 1 from jsonb_array_elements(settings.rubric) c where c->>'name'=item.key)) then return 'invalid_scores'; end if;
  select count(*),sum((p_scores->>(c->>'name'))::numeric * (c->>'weight')::numeric / 10)
    into entered,score from jsonb_array_elements(settings.rubric) c where p_scores ? (c->>'name');
  expected := jsonb_array_length(settings.rubric);
  if p_finalize and entered<>expected then return 'complete_all_scores'; end if;
  insert into public.judge_evaluations(judge_id,team_id,stage,submission_id,scores,remarks,weighted_score,finalized_at)
  values(p_judge,p_team,p_stage,submission,p_scores,p_remarks,case when p_finalize then score end,case when p_finalize then now() end)
  on conflict(judge_id,team_id,stage) do update set scores=excluded.scores,remarks=excluded.remarks,
    submission_id=excluded.submission_id,weighted_score=excluded.weighted_score,finalized_at=excluded.finalized_at,updated_at=now()
    where judge_evaluations.finalized_at is null or judge_evaluations.submission_id <> excluded.submission_id;
  if not found then return 'already_finalized'; end if;
  if p_finalize then
    insert into public.judging_audit(actor,team_id,stage,action) values(p_judge,p_team,p_stage,'score_finalized');
    return 'finalized';
  end if;
  return 'saved';
end;
$$;

create or replace function public.reopen_evaluation(p_admin uuid,p_judge uuid,p_team uuid,p_stage text,p_note text) returns text
language plpgsql set search_path = '' as $$
begin
  if p_stage='round_one' then
    perform 1 from public.round_settings where singleton for update;
    if exists(select 1 from public.round_settings where singleton and results_published_at is not null) then return 'results_published'; end if;
  end if;
  if nullif(btrim(p_note),'') is null then return 'reason_required'; end if;
  update public.judge_evaluations set finalized_at=null,weighted_score=null,updated_at=now()
    where judge_id=p_judge and team_id=p_team and stage=p_stage and finalized_at is not null;
  if not found then return 'no_final_score'; end if;
  insert into public.judging_audit(actor,team_id,stage,action,note) values(p_admin,p_team,p_stage,'score_reopened',p_note);
  return 'reopened';
end;
$$;

create or replace function public.judging_overview(p_stage text)
returns table(team_id uuid,name text,assigned bigint,finalized bigint,average numeric)
language sql stable set search_path = '' as $$
  select t.id,t.name,count(*),count(e.finalized_at),round(avg(e.weighted_score) filter (where e.finalized_at is not null),2)
  from public.judge_assignments a join public.teams t on t.id=a.team_id
  left join lateral (
    select id from public.project_submissions
    where team_id=a.team_id and stage=a.stage order by version desc limit 1
  ) latest on true
  left join public.judge_evaluations e on (e.judge_id,e.team_id,e.stage,e.submission_id)=(a.judge_id,a.team_id,a.stage,latest.id)
  where a.stage=p_stage group by t.id,t.name
  order by t.id;
$$;

create or replace function public.publish_judged_round_results(p_ranked uuid[],p_admin uuid) returns text
language plpgsql set search_path = '' as $$
begin
  perform 1 from public.round_settings where singleton for update;
  if exists(select 1 from public.judging_rounds where stage='round_one')
    and exists (
      select 1 from public.teams t where t.access_hash is not null
        and exists(select 1 from public.project_submissions s where s.team_id=t.id and s.stage='round_one')
        and (not exists(select 1 from public.judge_assignments a where a.team_id=t.id and a.stage='round_one')
          or exists (select 1 from public.judge_assignments a left join public.judge_evaluations e
             on (e.judge_id,e.team_id,e.stage)=(a.judge_id,a.team_id,a.stage)
             where a.team_id=t.id and a.stage='round_one' and (
               e.finalized_at is null or e.submission_id is distinct from (
                 select id from public.project_submissions
                 where team_id=t.id and stage='round_one' order by version desc limit 1
               )
             )))
    ) then return 'judging_incomplete';
  end if;
  return public.publish_round_results(p_ranked,p_admin);
end;
$$;
