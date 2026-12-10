alter table public.staff drop constraint staff_role_check;
alter table public.staff add constraint staff_role_check check (role in ('admin','finance','entry','judge'));

create table public.judging_rounds (
  stage text primary key check (stage in ('round_one','final')),
  rubric jsonb not null,
  opens_at timestamptz not null,
  closes_at timestamptz not null check (closes_at>opens_at)
);
create table public.judge_assignments (
  judge_id uuid not null references public.staff,
  team_id uuid not null references public.teams,
  stage text not null references public.judging_rounds,
  primary key (judge_id,team_id,stage)
);
create table public.judge_evaluations (
  judge_id uuid not null,
  team_id uuid not null,
  stage text not null,
  submission_id uuid not null references public.project_submissions,
  scores jsonb not null,
  remarks text,
  weighted_score numeric,
  updated_at timestamptz not null default now(),
  finalized_at timestamptz,
  primary key (judge_id,team_id,stage),
  foreign key (judge_id,team_id,stage) references public.judge_assignments
);
create table public.judging_audit (
  id uuid primary key default gen_random_uuid(),
  actor uuid not null references public.staff,
  team_id uuid references public.teams,
  stage text not null,
  action text not null check (action in ('rubric_configured','judge_assigned','score_finalized','score_reopened')),
  note text,
  created_at timestamptz not null default now()
);
alter table public.judging_rounds enable row level security;
alter table public.judge_assignments enable row level security;
alter table public.judge_evaluations enable row level security;
alter table public.judging_audit enable row level security;
revoke all on public.judging_rounds,public.judge_assignments,public.judge_evaluations,public.judging_audit from anon,authenticated;
grant select,insert,update,delete on public.judging_rounds,public.judge_assignments,public.judge_evaluations,public.judging_audit to service_role;

create function public.configure_judging(p_admin uuid,p_stage text,p_rubric jsonb,p_opens timestamptz,p_closes timestamptz)
returns text language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('andropedia-judging:' || p_stage));
  if exists(select 1 from public.judge_assignments where stage=p_stage) then return 'rubric_frozen'; end if;
  insert into public.judging_rounds(stage,rubric,opens_at,closes_at) values(p_stage,p_rubric,p_opens,p_closes)
  on conflict(stage) do update set rubric=excluded.rubric,opens_at=excluded.opens_at,closes_at=excluded.closes_at;
  insert into public.judging_audit(actor,stage,action) values(p_admin,p_stage,'rubric_configured');
  return 'saved';
end;
$$;

create function public.assign_judge(p_admin uuid,p_judge uuid,p_team uuid,p_stage text)
returns text language plpgsql set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtext('andropedia-judging:' || p_stage));
  if not exists(select 1 from public.judging_rounds where stage=p_stage) then return 'configure_rubric_first'; end if;
  if not exists(select 1 from public.staff where user_id=p_judge and role='judge') then return 'invalid_judge'; end if;
  if not exists(select 1 from public.teams where id=p_team and access_hash is not null
    and (p_stage='round_one' or payment_status='approved')) then return 'ineligible_team'; end if;
  insert into public.judge_assignments values(p_judge,p_team,p_stage) on conflict do nothing;
  if found then insert into public.judging_audit(actor,team_id,stage,action) values(p_admin,p_team,p_stage,'judge_assigned'); end if;
  return 'assigned';
end;
$$;

create function public.record_evaluation(p_judge uuid,p_team uuid,p_stage text,p_submission uuid,p_scores jsonb,p_remarks text,p_finalize boolean)
returns text language plpgsql set search_path = '' as $$
declare settings public.judging_rounds; score numeric; entered integer; expected integer; submission uuid;
begin
  if not exists(select 1 from public.judge_assignments where judge_id=p_judge and team_id=p_team and stage=p_stage) then return 'not_assigned'; end if;
  select * into settings from public.judging_rounds where stage=p_stage;
  if statement_timestamp()<settings.opens_at or statement_timestamp()>=settings.closes_at then return 'judging_closed'; end if;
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
    where judge_evaluations.finalized_at is null;
  if not found then return 'already_finalized'; end if;
  if p_finalize then
    insert into public.judging_audit(actor,team_id,stage,action) values(p_judge,p_team,p_stage,'score_finalized');
    return 'finalized';
  end if;
  return 'saved';
end;
$$;

create function public.judging_overview(p_stage text)
returns table(team_id uuid,name text,assigned bigint,finalized bigint,average numeric)
language sql stable set search_path = '' as $$
  select t.id,t.name,count(*),count(e.finalized_at),round(avg(e.weighted_score) filter (where e.finalized_at is not null),2)
  from public.judge_assignments a join public.teams t on t.id=a.team_id
  left join public.judge_evaluations e on (e.judge_id,e.team_id,e.stage)=(a.judge_id,a.team_id,a.stage)
  where a.stage=p_stage group by t.id,t.name
  order by t.id;
$$;
create function public.reopen_evaluation(p_admin uuid,p_judge uuid,p_team uuid,p_stage text,p_note text) returns text
language plpgsql set search_path = '' as $$
begin
  if p_stage='round_one' then
    perform 1 from public.round_settings where singleton for update;
    if exists(select 1 from public.round_settings where singleton and results_published_at is not null) then return 'results_published'; end if;
  end if;
  if nullif(btrim(p_note),'') is null then return 'reason_required'; end if;
  if not exists(select 1 from public.judging_rounds where stage=p_stage and statement_timestamp()<closes_at) then return 'judging_closed'; end if;
  update public.judge_evaluations set finalized_at=null,weighted_score=null,updated_at=now()
    where judge_id=p_judge and team_id=p_team and stage=p_stage and finalized_at is not null;
  if not found then return 'no_final_score'; end if;
  insert into public.judging_audit(actor,team_id,stage,action,note) values(p_admin,p_team,p_stage,'score_reopened',p_note);
  return 'reopened';
end;
$$;
create function public.publish_judged_round_results(p_ranked uuid[],p_admin uuid) returns text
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
             where a.team_id=t.id and a.stage='round_one' and e.finalized_at is null))
    ) then return 'judging_incomplete';
  end if;
  return public.publish_round_results(p_ranked,p_admin);
end;
$$;
revoke execute on function public.configure_judging(uuid,text,jsonb,timestamptz,timestamptz),
  public.assign_judge(uuid,uuid,uuid,text),public.record_evaluation(uuid,uuid,text,uuid,jsonb,text,boolean),
  public.judging_overview(text),public.publish_judged_round_results(uuid[],uuid),
  public.reopen_evaluation(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.configure_judging(uuid,text,jsonb,timestamptz,timestamptz),
  public.assign_judge(uuid,uuid,uuid,text),public.record_evaluation(uuid,uuid,text,uuid,jsonb,text,boolean),
  public.judging_overview(text),public.publish_judged_round_results(uuid[],uuid),
  public.reopen_evaluation(uuid,uuid,uuid,text,text) to service_role;
