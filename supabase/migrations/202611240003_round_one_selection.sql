alter table public.teams
  alter column expected_amount_paise drop not null,
  add column access_hash text unique,
  add column access_version integer not null default 1 check (access_version > 0),
  add column result_rank integer unique check (result_rank between 1 and 60),
  add column result_status text check (result_status in ('selected','waitlisted','not_selected')),
  add column payment_wave text check (payment_wave in ('primary','backup')),
  add column payment_deadline timestamptz,
  add column payment_terms jsonb;
alter table public.teams drop constraint teams_payment_status_check;
alter table public.teams add constraint teams_payment_status_check
  check (payment_status in ('not_due','pending','approved','needs_correction'));

alter table public.email_jobs
  drop constraint email_jobs_kind_check,
  add constraint email_jobs_kind_check check (kind in (
    'received','approved','correction','round_registered','round_selected','round_waitlisted',
    'backup_invited','final_confirmation','submission_received','team_code_reset'
  )),
  add column submission_id uuid,
  add column cancelled_at timestamptz;
drop index public.email_jobs_single_kind_idx;
create unique index email_jobs_single_kind_idx on public.email_jobs (team_id, kind)
  where kind not in ('correction','submission_received','team_code_reset');

create table public.round_settings (
  singleton boolean primary key default true check (singleton),
  registration_opens_at timestamptz not null default '2026-12-20 00:00:00+05:30',
  problems_open_at timestamptz not null default '2026-12-23 00:00:00+05:30',
  round_one_closes_at timestamptz not null default '2027-01-10 00:00:00+05:30',
  results_open_at timestamptz not null default '2027-01-12 00:00:00+05:30',
  primary_closes_at timestamptz not null default '2027-01-15 00:00:00+05:30',
  backup_closes_at timestamptz not null default '2027-01-17 00:00:00+05:30',
  final_email_at timestamptz not null default '2027-01-17 00:00:00+05:30',
  entry_opens_at timestamptz not null default '2027-01-21 00:00:00+05:30',
  entry_closes_at timestamptz not null default '2027-01-23 00:00:00+05:30',
  results_published_at timestamptz,
  results_published_by uuid references public.staff,
  payment jsonb,
  problems jsonb not null default '{}',
  max_presentation_bytes integer not null default 10000000 check (max_presentation_bytes between 1 and 20000000),
  final_opens_at timestamptz,
  final_closes_at timestamptz
);
insert into public.round_settings default values;

create table public.project_submissions (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams,
  stage text not null check (stage in ('round_one','final')),
  version integer not null check (version > 0),
  request_id uuid not null,
  title text not null,
  repo_url text,
  demo_url text,
  object_path text,
  file_name text,
  created_at timestamptz not null default now(),
  unique (team_id, stage, version),
  unique (team_id, stage, request_id),
  check (repo_url is not null or object_path is not null)
);
alter table public.email_jobs add foreign key (submission_id) references public.project_submissions;
create unique index email_jobs_submission_idx on public.email_jobs (submission_id) where submission_id is not null;
create index project_submissions_path_idx on public.project_submissions (object_path) where object_path is not null;

create table public.round_login_limits (
  key text primary key,
  window_start timestamptz not null,
  attempts integer not null
);
create table public.team_access_audit (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams,
  admin_id uuid not null references public.staff,
  reset_at timestamptz not null default now()
);
alter table public.round_settings enable row level security;
alter table public.project_submissions enable row level security;
alter table public.round_login_limits enable row level security;
alter table public.team_access_audit enable row level security;
revoke all on public.round_settings, public.project_submissions, public.round_login_limits, public.team_access_audit from anon, authenticated;
grant select, insert, update, delete on public.round_settings, public.project_submissions, public.round_login_limits, public.team_access_audit to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('project-presentations','project-presentations',false,20000000,
  array['application/vnd.openxmlformats-officedocument.presentationml.presentation','application/pdf']);

create function public.claim_round_login(p_key text) returns boolean
language plpgsql set search_path = '' as $$
declare result integer;
begin
  insert into public.round_login_limits (key, window_start, attempts) values (p_key, now(), 1)
  on conflict (key) do update set
    window_start = case when round_login_limits.window_start < now()-interval '15 minutes' then now() else round_login_limits.window_start end,
    attempts = case when round_login_limits.window_start < now()-interval '15 minutes' then 1 else least(round_login_limits.attempts+1,13) end
  returning attempts into result;
  return result <= 12;
end;
$$;

create function public.register_round_one(p_id uuid, p_status uuid, p_access_hash text, p_team jsonb, p_project jsonb)
returns text language plpgsql set search_path = '' as $$
declare settings public.round_settings; timestamp_now timestamptz := statement_timestamp();
begin
  if exists(select 1 from public.teams where id=p_id and status_token=p_status and access_hash=p_access_hash) then return 'received'; end if;
  select * into settings from public.round_settings where singleton;
  if timestamp_now < settings.registration_opens_at or timestamp_now >= settings.round_one_closes_at then return 'registration_closed'; end if;
  if p_project is not null and timestamp_now < settings.problems_open_at then return 'submissions_not_open'; end if;
  if jsonb_array_length(p_team->'members') is distinct from 4 or
    (select count(distinct lower(regexp_replace(btrim(value->>'college'),'[[:space:]]+',' ','g')))
      from jsonb_array_elements(p_team->'members')) <> 1 then return 'invalid_roster'; end if;

  insert into public.teams (id,status_token,access_hash,name,captain_email,college,track,payment_status,consent_version,consented_at)
  values (p_id,p_status,p_access_hash,p_team->>'name',p_team->'members'->0->>'email',
    p_team->'members'->0->>'college',p_team->>'track','not_due',p_team->>'consentVersion',now())
  on conflict (id) do nothing;
  if not found then
    if exists(select 1 from public.teams where id=p_id and status_token=p_status and access_hash=p_access_hash) then return 'received'; end if;
    return 'submission_conflict';
  end if;
  insert into public.participants (team_id,position,name,email,phone,college,academic_year)
  select p_id, position, value->>'name',value->>'email',value->>'phone',value->>'college',value->>'academicYear'
  from jsonb_array_elements(p_team->'members') with ordinality as member(value, position);
  if p_project is not null then
    insert into public.project_submissions (team_id,stage,version,request_id,title,repo_url,object_path,file_name)
    values (p_id,'round_one',1,p_id,p_project->>'title',p_project->>'repoUrl',p_project->>'objectPath',p_project->>'fileName');
  end if;
  insert into public.email_jobs (team_id,kind) values (p_id,'round_registered');
  return 'received';
end;
$$;

create function public.reset_team_access(p_team uuid,p_admin uuid,p_version integer,p_hash text) returns text
language plpgsql set search_path = '' as $$
begin
  update public.teams set access_hash=p_hash,access_version=p_version+1
    where id=p_team and access_hash is not null and access_version=p_version;
  if not found then return 'team_access_changed'; end if;
  insert into public.team_access_audit(team_id,admin_id) values(p_team,p_admin);
  update public.email_jobs set cancelled_at=now() where team_id=p_team and kind='team_code_reset' and sent_at is null;
  insert into public.email_jobs(team_id,kind) values(p_team,'team_code_reset');
  return 'reset';
end;
$$;

create function public.save_project_submission(p_team uuid,p_stage text,p_request uuid,p_project jsonb)
returns jsonb language plpgsql set search_path = '' as $$
declare settings public.round_settings; target public.teams; previous public.project_submissions; revision public.project_submissions;
begin
  select * into target from public.teams where id=p_team and access_hash is not null for update;
  if not found then return jsonb_build_object('result','missing'); end if;
  select * into revision from public.project_submissions where team_id=p_team and stage=p_stage and request_id=p_request;
  if found then return jsonb_build_object('result','saved','submission',to_jsonb(revision)-'object_path'); end if;
  select * into settings from public.round_settings where singleton;
  if p_stage='round_one' then
    if statement_timestamp() < settings.problems_open_at or statement_timestamp() >= settings.round_one_closes_at then
      return jsonb_build_object('result','submissions_closed');
    end if;
  elsif p_stage='final' then
    if target.payment_status <> 'approved' or settings.final_opens_at is null or settings.final_closes_at is null
      or statement_timestamp() < settings.final_opens_at or statement_timestamp() >= settings.final_closes_at then
      return jsonb_build_object('result','submissions_closed');
    end if;
  else return jsonb_build_object('result','invalid_stage');
  end if;
  select * into previous from public.project_submissions where team_id=p_team and stage=p_stage order by version desc limit 1;
  if p_project->>'repoUrl' is null and p_project->>'objectPath' is null and previous.object_path is null then
    return jsonb_build_object('result','missing_project');
  end if;
  insert into public.project_submissions (team_id,stage,version,request_id,title,repo_url,demo_url,object_path,file_name)
  values (p_team,p_stage,coalesce(previous.version,0)+1,p_request,p_project->>'title',p_project->>'repoUrl',p_project->>'demoUrl',
    coalesce(p_project->>'objectPath',previous.object_path),coalesce(p_project->>'fileName',previous.file_name))
  returning * into revision;
  insert into public.email_jobs (team_id,kind,submission_id) values (p_team,'submission_received',revision.id);
  return jsonb_build_object('result','saved','submission',to_jsonb(revision)-'object_path');
end;
$$;

create function public.publish_round_results(p_ranked uuid[],p_admin uuid) returns text
language plpgsql set search_path = '' as $$
declare settings public.round_settings; qualified integer; expected integer; amount integer;
begin
  select * into settings from public.round_settings where singleton for update;
  if settings.results_published_at is not null then return 'already_published'; end if;
  if statement_timestamp() < greatest(settings.results_open_at,settings.round_one_closes_at)
     or statement_timestamp() >= settings.primary_closes_at then return 'outside_results_window'; end if;
  if settings.payment is null then return 'configure_payment_terms'; end if;
  select count(*) into qualified from public.teams t where t.access_hash is not null and exists (
    select 1 from public.project_submissions s where s.team_id=t.id and s.stage='round_one');
  expected := least(60,qualified);
  if expected=0 or coalesce(cardinality(p_ranked),0)<>expected or expected<>(select count(distinct id) from unnest(p_ranked) ranked(id))
    or exists(select 1 from unnest(p_ranked) ranked(id) where not exists (
      select 1 from public.teams t join public.project_submissions s on s.team_id=t.id and s.stage='round_one'
      where t.id=ranked.id and t.access_hash is not null)) then return 'provide_ranked_submissions';
  end if;
  amount := (settings.payment->>'feePaise')::integer * case when settings.payment->>'basis'='member' then 4 else 1 end;
  update public.teams t set
    result_rank=r.position, result_status=case when r.position<=50 then 'selected' else 'waitlisted' end,
    payment_wave=case when r.position<=50 then 'primary' end,
    payment_deadline=case when r.position<=50 then settings.primary_closes_at end,
    expected_amount_paise=amount, payment_terms=settings.payment
  from unnest(p_ranked) with ordinality r(id,position) where t.id=r.id;
  update public.teams set result_status='not_selected' where access_hash is not null and result_status is null;
  insert into public.email_jobs (team_id,kind)
    select id,case result_status when 'selected' then 'round_selected' else 'round_waitlisted' end
    from public.teams where access_hash is not null and result_status in ('selected','waitlisted');
  update public.round_settings set results_published_at=statement_timestamp(),results_published_by=p_admin where singleton;
  return 'published';
end;
$$;

create function public.advance_round_selection() returns jsonb
language plpgsql set search_path = '' as $$
declare settings public.round_settings; vacancies integer; promoted integer := 0; confirmed integer := 0;
begin
  select * into settings from public.round_settings where singleton for update;
  if settings.results_published_at is null then return jsonb_build_object('promoted',0,'confirmed',0); end if;
  if statement_timestamp() >= settings.primary_closes_at and statement_timestamp() < settings.backup_closes_at then
    select greatest(0,50-count(*)) into vacancies from public.teams where access_hash is not null and (
      (payment_wave='primary' and payment_status in ('pending','approved')) or payment_wave='backup'
    );
    with eligible as (
      select id from public.teams where result_status='waitlisted' and payment_wave is null
      order by result_rank limit vacancies
    ), invited as (
      update public.teams t set payment_wave='backup', payment_deadline=settings.backup_closes_at
      from eligible e where t.id=e.id returning t.id
    )
    insert into public.email_jobs (team_id,kind) select id,'backup_invited' from invited;
    get diagnostics promoted = row_count;
  end if;
  if statement_timestamp()>=settings.final_email_at then
    insert into public.email_jobs (team_id,kind)
      select id,'final_confirmation' from public.teams
      where access_hash is not null and payment_status='approved'
    on conflict do nothing;
    get diagnostics confirmed = row_count;
  end if;
  delete from public.round_login_limits where window_start < now()-interval '1 day';
  return jsonb_build_object('promoted',promoted,'confirmed',confirmed);
end;
$$;

create function public.submit_invited_payment(p_team uuid,p_pass_hash text,p_reference text,
  p_paid_at timestamptz,p_bank text,p_path text,p_amount integer) returns text
language plpgsql set search_path = '' as $$
declare target public.teams; job_kind text; initial_payment boolean;
begin
  -- Invitation release and receipt submission must agree on reserved seats.
  perform 1 from public.round_settings where singleton for update;
  select * into target from public.teams where id=p_team and access_hash is not null for update;
  if not found or target.payment_wave is null or target.payment_deadline <= statement_timestamp() then return 'payment_closed'; end if;
  if target.payment_status not in ('not_due','needs_correction') then return 'not_accepting_payment'; end if;
  job_kind := case target.payment_wave when 'primary' then 'round_selected' else 'backup_invited' end;
  if not exists(select 1 from public.email_jobs where team_id=p_team and kind=job_kind and sent_at is not null) then
    return 'invitation_not_sent';
  end if;
  if target.expected_amount_paise is distinct from p_amount then return 'incorrect_amount'; end if;
  if p_paid_at >= target.payment_deadline then return 'payment_after_deadline'; end if;
  initial_payment := target.payment_status='not_due';
  insert into public.payment_proofs (team_id,reference,paid_at,bank_name,object_path,amount_paise,revision)
    select p_team,p_reference,p_paid_at,p_bank,p_path,p_amount,coalesce(max(revision),0)+1
    from public.payment_proofs where team_id=p_team;
  update public.teams set payment_status='pending',pass_hash=p_pass_hash where id=p_team;
  if initial_payment then insert into public.email_jobs (team_id,kind) values (p_team,'received'); end if;
  return 'pending';
end;
$$;

create function public.check_in_event_participants(p_team uuid,p_staff uuid,p_participants uuid[])
returns text language plpgsql set search_path = '' as $$
begin
  if exists(select 1 from public.teams where id=p_team and access_hash is not null)
    and not exists(select 1 from public.round_settings where singleton and
      statement_timestamp()>=entry_opens_at and statement_timestamp()<entry_closes_at) then
    return 'entry_closed';
  end if;
  return public.check_in_participants(p_team,p_staff,p_participants);
end;
$$;

-- Keep the pre-Round-One RPCs compatible with existing records while the public API uses the gated replacements.
revoke execute on function public.claim_round_login(text),public.register_round_one(uuid,uuid,text,jsonb,jsonb),
  public.save_project_submission(uuid,text,uuid,jsonb), public.publish_round_results(uuid[],uuid),public.advance_round_selection(),
  public.submit_invited_payment(uuid,text,text,timestamptz,text,text,integer),
  public.check_in_event_participants(uuid,uuid,uuid[]),public.reset_team_access(uuid,uuid,integer,text) from public,anon,authenticated;
grant execute on function public.claim_round_login(text),public.register_round_one(uuid,uuid,text,jsonb,jsonb),
  public.save_project_submission(uuid,text,uuid,jsonb), public.publish_round_results(uuid[],uuid),public.advance_round_selection(),
  public.submit_invited_payment(uuid,text,text,timestamptz,text,text,integer),
  public.check_in_event_participants(uuid,uuid,uuid[]),public.reset_team_access(uuid,uuid,integer,text) to service_role;
