alter table public.teams
  add column pass_hash text unique check (pass_hash ~ '^[0-9a-f]{64}$'),
  add column legacy_pass_hash text unique,
  add column abstract text,
  add column food_notes text,
  add column accommodation_requested boolean,
  add column consent_version text,
  add column consented_at timestamptz;

update public.teams
set legacy_pass_hash = encode(sha256(convert_to(pass_token::text, 'UTF8')), 'hex');

drop function public.submit_team(uuid, uuid, uuid, text, text, text, text, jsonb, integer, text, timestamptz, text, text);
alter table public.teams drop column pass_token;

create table public.participants (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams,
  position integer not null check (position > 0),
  name text not null,
  email text,
  phone text,
  college text,
  department text,
  academic_year text,
  roll_number text,
  unique (team_id, position)
);

insert into public.participants (team_id, position, name, email, college)
select t.id, m.position, m.value->>'name', case when m.position = 1 then t.captain_email end, t.college
from public.teams t
cross join lateral jsonb_array_elements(t.members) with ordinality as m(value, position);

alter table public.teams drop column members;

create table public.attendance (
  participant_id uuid primary key references public.participants,
  staff_id uuid not null references public.staff,
  checked_in_at timestamptz not null default now()
);

create table public.event_settings (
  singleton boolean primary key default true check (singleton),
  registration jsonb,
  content jsonb
);
insert into public.event_settings default values;

alter table public.participants enable row level security;
alter table public.attendance enable row level security;
alter table public.event_settings enable row level security;
revoke all on public.participants, public.attendance, public.event_settings from anon, authenticated;
grant select, insert, update, delete on public.participants, public.attendance, public.event_settings to service_role;

alter table public.payment_proofs
  add column amount_paise integer check (amount_paise > 0),
  add column revision integer;
with proof_order as (
  select id, row_number() over (partition by team_id order by created_at, id) as revision
  from public.payment_proofs
)
update public.payment_proofs p set revision = proof_order.revision from proof_order where proof_order.id = p.id;
alter table public.payment_proofs
  alter column revision set not null,
  add constraint payment_proofs_team_revision_key unique (team_id, revision);
drop index public.payment_proofs_team_created_idx;
alter table public.payment_reviews add constraint payment_reviews_proof_key unique (proof_id);
alter table public.email_jobs
  drop constraint email_jobs_kind_check,
  drop constraint email_jobs_team_id_kind_key,
  add constraint email_jobs_kind_check check (kind in ('received', 'approved', 'correction')),
  add column review_id uuid unique references public.payment_reviews,
  add column attempts integer not null default 0,
  add column next_attempt_at timestamptz not null default now(),
  add column last_error text;

drop index public.email_jobs_pending_idx;
create index email_jobs_pending_idx on public.email_jobs (next_attempt_at, created_at) where sent_at is null;
create unique index email_jobs_single_kind_idx on public.email_jobs (team_id, kind) where kind <> 'correction';

update storage.buckets
set file_size_limit = 5000000, allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp']
where id = 'payment-proofs';

drop function public.replace_payment_proof(uuid, text, timestamptz, text, text);
drop function public.check_in_team(uuid, uuid);

create function public.submit_registration(
  p_id uuid, p_hash text, p_status uuid, p_team jsonb, p_rules jsonb, p_reference text,
  p_paid_at timestamptz, p_bank text, p_path text, p_amount integer
) returns text language plpgsql set search_path = '' as $$
declare
  rules jsonb;
  member_count integer := jsonb_array_length(p_team->'members');
  fee integer;
  team_limit integer;
begin
  -- Serialize admissions and settings changes, including the capacity check.
  select coalesce(registration, p_rules) into rules from public.event_settings where singleton for update;
  if exists (select 1 from public.teams where id = p_id and status_token = p_status) then return 'received'; end if;
  if exists (select 1 from public.teams where id = p_id) then return 'submission_conflict'; end if;
  if rules is distinct from p_rules then return 'settings_changed'; end if;
  if statement_timestamp() < to_timestamp((rules->>'opensAt')::double precision / 1000)
     or statement_timestamp() >= to_timestamp((rules->>'closesAt')::double precision / 1000) then return 'registration_closed'; end if;
  if member_count not between (rules->>'minTeamSize')::integer and (rules->>'maxTeamSize')::integer then
    return 'invalid_team_size';
  end if;
  team_limit := (rules->>'teamCapacity')::integer;
  if team_limit is not null and (select count(*) from public.teams) >= team_limit then return 'capacity_reached'; end if;
  fee := (rules->>'amountPaise')::integer;
  if p_amount is distinct from fee then return 'incorrect_amount'; end if;

  insert into public.teams (id, pass_hash, status_token, name, captain_email, college, track, expected_amount_paise,
    abstract, food_notes, accommodation_requested, consent_version, consented_at)
  values (p_id, p_hash, p_status, p_team->>'name', p_team->'members'->0->>'email', p_team->'members'->0->>'college',
    p_team->>'track', fee, p_team->>'abstract', p_team->>'foodNotes', (p_team->>'accommodationRequested')::boolean,
    p_team->>'consentVersion', now());
  insert into public.participants (team_id, position, name, email, phone, college, department, academic_year, roll_number)
    select p_id, m.position, m.value->>'name', m.value->>'email', m.value->>'phone', m.value->>'college',
      m.value->>'department', m.value->>'academicYear', m.value->>'rollNumber'
    from jsonb_array_elements(p_team->'members') with ordinality as m(value, position);
  insert into public.payment_proofs (team_id, reference, paid_at, bank_name, object_path, amount_paise, revision)
    values (p_id, p_reference, p_paid_at, p_bank, p_path, p_amount, 1);
  insert into public.email_jobs (team_id, kind) values (p_id, 'received');
  return 'received';
end;
$$;

create function public.replace_registration_proof(
  p_status uuid, p_reference text, p_paid_at timestamptz, p_bank text, p_path text, p_amount integer
) returns text language plpgsql set search_path = '' as $$
declare
  target public.teams;
begin
  select * into target from public.teams where status_token = p_status for update;
  if not found or target.payment_status <> 'needs_correction' then return 'not_accepting_corrections'; end if;
  if p_amount is distinct from target.expected_amount_paise then return 'incorrect_amount'; end if;
  insert into public.payment_proofs (team_id, reference, paid_at, bank_name, object_path, amount_paise, revision)
    select target.id, p_reference, p_paid_at, p_bank, p_path, p_amount, coalesce(max(revision), 0) + 1
    from public.payment_proofs where team_id = target.id;
  update public.teams set payment_status = 'pending' where id = target.id;
  return 'pending';
end;
$$;

create or replace function public.review_payment(
  p_team uuid, p_proof uuid, p_staff uuid, p_decision text, p_note text
) returns text language plpgsql set search_path = '' as $$
declare
  current_status text;
  latest_proof public.payment_proofs;
  review uuid;
begin
  select payment_status into current_status from public.teams where id = p_team for update;
  if not found then return 'missing'; end if;
  if current_status <> 'pending' then return 'not_pending'; end if;
  select * into latest_proof from public.payment_proofs
    where team_id = p_team order by revision desc limit 1;
  if latest_proof.id is distinct from p_proof then return 'stale_proof'; end if;
  if p_decision = 'approved' then
    insert into public.verified_payments values (latest_proof.reference, p_team) on conflict do nothing;
    if not found then return 'duplicate_reference'; end if;
  elsif p_decision <> 'needs_correction' or nullif(btrim(p_note), '') is null then
    return 'invalid_review';
  end if;
  insert into public.payment_reviews (team_id, proof_id, reviewer, decision, note)
    values (p_team, p_proof, p_staff, p_decision, p_note) returning id into review;
  update public.teams set payment_status = p_decision where id = p_team;
  insert into public.email_jobs (team_id, kind, review_id)
    values (p_team, case when p_decision = 'approved' then 'approved' else 'correction' end, review);
  return p_decision;
end;
$$;

create function public.check_in_participants(p_team uuid, p_staff uuid, p_participants uuid[])
returns text language plpgsql set search_path = '' as $$
begin
  perform 1 from public.teams where id = p_team and payment_status = 'approved' for update;
  if not found then return 'not_eligible'; end if;
  if coalesce(cardinality(p_participants), 0) = 0 or exists (
    select 1 from unnest(p_participants) as requested(id) where not exists (
      select 1 from public.participants p where p.team_id = p_team and p.id = requested.id
    )
  ) then return 'invalid_participants'; end if;
  insert into public.attendance (participant_id, staff_id)
    select distinct id, p_staff from unnest(p_participants) as requested(id)
    on conflict do nothing;
  if not found then return 'already_checked_in'; end if;
  return 'checked_in';
end;
$$;

create function public.event_overview() returns jsonb language sql stable set search_path = '' as $$
  select jsonb_build_object(
    'teams', (select count(*) from public.teams),
    'participants', (select count(*) from public.participants),
    'approved', (select count(*) from public.teams where payment_status = 'approved'),
    'pending', (select count(*) from public.teams where payment_status = 'pending'),
    'corrections', (select count(*) from public.teams where payment_status = 'needs_correction'),
    'present', (select count(*) from public.attendance),
    'tracks', coalesce((select jsonb_object_agg(track, total) from (
      select coalesce(track, 'Unassigned') as track, count(*) as total from public.teams group by 1
    ) t), '{}'::jsonb)
  );
$$;

revoke execute on function public.submit_registration(uuid, text, uuid, jsonb, jsonb, text, timestamptz, text, text, integer),
  public.replace_registration_proof(uuid, text, timestamptz, text, text, integer),
  public.check_in_participants(uuid, uuid, uuid[]), public.event_overview() from public, anon, authenticated;
grant execute on function public.submit_registration(uuid, text, uuid, jsonb, jsonb, text, timestamptz, text, text, integer),
  public.replace_registration_proof(uuid, text, timestamptz, text, text, integer),
  public.check_in_participants(uuid, uuid, uuid[]), public.event_overview() to service_role;
