alter table public.round_settings add column registration_test_until timestamptz;

alter table public.teams add column name_key text generated always as
  (lower(btrim(regexp_replace(name, '[[:space:]]+', ' ', 'g')))) stored;
create unique index teams_name_key_unique on public.teams (name_key);

create or replace function public.register_round_one(p_id uuid, p_status uuid, p_access_hash text, p_team jsonb, p_project jsonb)
returns text language plpgsql set search_path = '' as $$
declare settings public.round_settings; timestamp_now timestamptz := statement_timestamp();
begin
  if exists(select 1 from public.teams where id=p_id and status_token=p_status and access_hash=p_access_hash) then return 'received'; end if;
  select * into settings from public.round_settings where singleton;
  if (timestamp_now < settings.registration_opens_at and not coalesce(timestamp_now < settings.registration_test_until, false)) or timestamp_now >= settings.round_one_closes_at then return 'registration_closed'; end if;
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

