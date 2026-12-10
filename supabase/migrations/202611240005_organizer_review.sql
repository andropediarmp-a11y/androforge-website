alter table public.round_settings add column organizer_rubric jsonb;

create table public.round_one_reviews (
  submission_id uuid not null references public.project_submissions,
  pass integer not null check (pass between 1 and 3),
  reviewer uuid not null references public.staff,
  scores jsonb not null,
  total numeric(5,2) not null check (total between 0 and 100),
  remarks text not null,
  reviewed_at timestamptz not null default now(),
  primary key (submission_id,pass)
);
alter table public.round_one_reviews enable row level security;
revoke all on public.round_one_reviews from public,anon,authenticated;
grant select,insert on public.round_one_reviews to service_role;

create view public.round_one_review_queue with (security_invoker = true) as
  select t.id as team_id,t.name,t.college,t.track,t.result_rank,t.result_status,
    s.id as submission_id,s.title,s.version,s.created_at,
    coalesce(r.pass,0) as completed_passes,
    case when r.pass=3 then r.total end as final_score
  from public.teams t
  cross join lateral (
    select id,title,version,created_at from public.project_submissions
    where team_id=t.id and stage='round_one' order by version desc limit 1
  ) s
  left join lateral (
    select pass,total from public.round_one_reviews where submission_id=s.id order by pass desc limit 1
  ) r on true
  where t.access_hash is not null;

revoke all on public.round_one_review_queue from public,anon,authenticated;
grant select on public.round_one_review_queue to service_role;

create function public.configure_organizer_rubric(p_admin uuid,p_rubric jsonb)
returns text language plpgsql set search_path = '' as $$
declare settings public.round_settings;
begin
  if not exists(select 1 from public.staff where user_id=p_admin and role='admin') then return 'access_denied'; end if;
  select * into settings from public.round_settings where singleton for update;
  if settings.results_published_at is not null or exists(select 1 from public.round_one_reviews) then return 'rubric_frozen'; end if;
  if jsonb_typeof(p_rubric) is distinct from 'array' then return 'invalid_rubric'; end if;
  if jsonb_array_length(p_rubric) not between 1 and 12 or
    exists(select 1 from jsonb_array_elements(p_rubric) criterion
      where jsonb_typeof(criterion->'name') is distinct from 'string' or length(btrim(criterion->>'name')) not between 1 and 120
        or case when jsonb_typeof(criterion->'weight')='number' then
          (criterion->>'weight')::numeric not between 1 and 100 or mod((criterion->>'weight')::numeric,1)<>0
        else true end) then return 'invalid_rubric'; end if;
  if (select sum((criterion->>'weight')::numeric) from jsonb_array_elements(p_rubric) criterion)<>100
    or (select count(distinct lower(btrim(criterion->>'name'))) from jsonb_array_elements(p_rubric) criterion)<>jsonb_array_length(p_rubric)
    then return 'invalid_rubric'; end if;
  update public.round_settings set organizer_rubric=p_rubric where singleton;
  return 'saved';
end;
$$;

create function public.record_organizer_review(
  p_admin uuid,p_team uuid,p_submission uuid,p_pass integer,p_scores jsonb,p_remarks text
) returns text language plpgsql set search_path = '' as $$
declare settings public.round_settings; latest uuid; last_pass integer; weighted numeric;
begin
  if not exists(select 1 from public.staff where user_id=p_admin and role='admin') then return 'access_denied'; end if;
  -- Score and publication share this lock so no review can change a published ranking.
  select * into settings from public.round_settings where singleton for update;
  if settings.results_published_at is not null then return 'results_published'; end if;
  if statement_timestamp()<settings.round_one_closes_at then return 'submissions_still_open'; end if;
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

create function public.organizer_review_counts() returns jsonb
language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'total',count(*),
    'initial',count(*) filter(where completed_passes=0),
    'first',count(*) filter(where completed_passes=1),
    'second',count(*) filter(where completed_passes=2),
    'verified',count(*) filter(where completed_passes=3)
  ) from public.round_one_review_queue;
$$;

create function public.publish_scored_round_results(p_ranked uuid[],p_admin uuid) returns text
language plpgsql set search_path = '' as $$
declare settings public.round_settings; lowest_score numeric;
begin
  if not exists(select 1 from public.staff where user_id=p_admin and role='admin') then return 'access_denied'; end if;
  select * into settings from public.round_settings where singleton for update;
  if settings.results_published_at is not null then return 'already_published'; end if;
  if statement_timestamp()<greatest(settings.results_open_at,settings.round_one_closes_at)
     or statement_timestamp()>=settings.primary_closes_at then return 'outside_results_window'; end if;
  if exists(select 1 from public.round_one_review_queue where completed_passes<3) then return 'reviews_incomplete'; end if;
  if exists(select 1 from unnest(p_ranked) r(team_id) left join public.round_one_review_queue q using(team_id) where q.final_score is null) then
    return 'invalid_ranking';
  end if;
  if exists(
    select 1 from (
      select q.final_score,lag(q.final_score) over(order by r.position) as previous
      from unnest(p_ranked) with ordinality r(team_id,position) join public.round_one_review_queue q using(team_id)
    ) ordered where ordered.final_score>ordered.previous
  ) then return 'ranking_must_follow_scores'; end if;
  select min(final_score) into lowest_score from public.round_one_review_queue where team_id=any(p_ranked);
  if exists(select 1 from public.round_one_review_queue where final_score>lowest_score and not(team_id=any(p_ranked))) then
    return 'higher_scoring_team_missing';
  end if;
  return public.publish_round_results(p_ranked,p_admin);
end;
$$;

revoke execute on function public.configure_organizer_rubric(uuid,jsonb),
  public.record_organizer_review(uuid,uuid,uuid,integer,jsonb,text), public.organizer_review_counts(),
  public.publish_scored_round_results(uuid[],uuid) from public,anon,authenticated;
grant execute on function public.configure_organizer_rubric(uuid,jsonb),
  public.record_organizer_review(uuid,uuid,uuid,integer,jsonb,text), public.organizer_review_counts(),
  public.publish_scored_round_results(uuid[],uuid) to service_role;
