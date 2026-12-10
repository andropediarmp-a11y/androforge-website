create table public.teams (
  id uuid primary key,
  pass_token uuid not null unique,
  status_token uuid not null unique,
  name text not null,
  captain_email text not null,
  college text not null,
  track text,
  members jsonb not null,
  expected_amount_paise integer not null check (expected_amount_paise > 0),
  payment_status text not null default 'pending'
    check (payment_status in ('pending', 'approved', 'needs_correction')),
  created_at timestamptz not null default now()
);

create table public.payment_proofs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams,
  reference text not null,
  paid_at timestamptz not null,
  bank_name text,
  object_path text not null unique,
  created_at timestamptz not null default now()
);

create table public.staff (
  user_id uuid references auth.users primary key,
  role text not null check (role in ('admin', 'finance', 'entry'))
);

create table public.payment_reviews (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams,
  proof_id uuid not null references public.payment_proofs,
  reviewer uuid not null references public.staff,
  decision text not null check (decision in ('approved', 'needs_correction')),
  note text,
  created_at timestamptz not null default now()
);

create table public.verified_payments (
  reference text primary key,
  team_id uuid not null unique references public.teams
);

create table public.check_ins (
  team_id uuid primary key references public.teams,
  staff_id uuid not null references public.staff,
  checked_in_at timestamptz not null default now()
);

create table public.email_jobs (
  id uuid primary key default gen_random_uuid(),
  team_id uuid not null references public.teams,
  kind text not null check (kind in ('received', 'approved')),
  created_at timestamptz not null default now(),
  sent_at timestamptz,
  unique (team_id, kind)
);

create index payment_proofs_team_created_idx on public.payment_proofs (team_id, created_at desc);
create index email_jobs_pending_idx on public.email_jobs (created_at) where sent_at is null;

alter table public.teams enable row level security;
alter table public.payment_proofs enable row level security;
alter table public.staff enable row level security;
alter table public.payment_reviews enable row level security;
alter table public.verified_payments enable row level security;
alter table public.check_ins enable row level security;
alter table public.email_jobs enable row level security;

grant select, insert, update, delete on
  public.teams, public.payment_proofs, public.staff, public.payment_reviews,
  public.verified_payments, public.check_ins, public.email_jobs to service_role;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('payment-proofs', 'payment-proofs', false, 4194304, array['image/jpeg', 'image/png']);

create function public.submit_team(
  p_id uuid, p_pass uuid, p_status uuid, p_name text, p_email text, p_college text,
  p_track text, p_members jsonb, p_fee integer, p_reference text, p_paid_at timestamptz,
  p_bank text, p_path text
) returns void language plpgsql set search_path = '' as $$
begin
  insert into public.teams (id, pass_token, status_token, name, captain_email, college, track, members, expected_amount_paise)
    values (p_id, p_pass, p_status, p_name, p_email, p_college, p_track, p_members, p_fee);
  insert into public.payment_proofs (team_id, reference, paid_at, bank_name, object_path)
    values (p_id, p_reference, p_paid_at, p_bank, p_path);
  insert into public.email_jobs (team_id, kind) values (p_id, 'received');
end;
$$;

create function public.review_payment(
  p_team uuid, p_proof uuid, p_staff uuid, p_decision text, p_note text
) returns text language plpgsql set search_path = '' as $$
declare
  current_status text;
  latest_proof public.payment_proofs;
begin
  select payment_status into current_status from public.teams where id = p_team for update;
  if not found then return 'missing'; end if;
  if current_status <> 'pending' then return 'not_pending'; end if;
  select * into latest_proof from public.payment_proofs
    where team_id = p_team order by created_at desc, id desc limit 1;
  if latest_proof.id is distinct from p_proof then return 'stale_proof'; end if;
  if p_decision = 'approved' then
    insert into public.verified_payments values (latest_proof.reference, p_team)
      on conflict do nothing;
    if not found then return 'duplicate_reference'; end if;
    insert into public.email_jobs (team_id, kind) values (p_team, 'approved');
  end if;
  insert into public.payment_reviews (team_id, proof_id, reviewer, decision, note)
    values (p_team, p_proof, p_staff, p_decision, p_note);
  update public.teams set payment_status = p_decision where id = p_team;
  return p_decision;
end;
$$;

create function public.replace_payment_proof(
  p_status uuid, p_reference text, p_paid_at timestamptz, p_bank text, p_path text
) returns boolean language plpgsql set search_path = '' as $$
declare
  target_team uuid;
begin
  select id into target_team from public.teams
    where status_token = p_status and payment_status = 'needs_correction' for update;
  if not found then return false; end if;
  insert into public.payment_proofs (team_id, reference, paid_at, bank_name, object_path)
    values (target_team, p_reference, p_paid_at, p_bank, p_path);
  update public.teams set payment_status = 'pending' where id = target_team;
  return true;
end;
$$;

create function public.check_in_team(p_team uuid, p_staff uuid)
returns text language plpgsql set search_path = '' as $$
begin
  perform 1 from public.teams where id = p_team and payment_status = 'approved';
  if not found then return 'not_eligible'; end if;
  insert into public.check_ins (team_id, staff_id) values (p_team, p_staff)
    on conflict do nothing;
  if not found then return 'already_checked_in'; end if;
  return 'checked_in';
end;
$$;

revoke execute on function public.submit_team(uuid, uuid, uuid, text, text, text, text, jsonb, integer, text, timestamptz, text, text) from public, anon, authenticated;
revoke execute on function public.review_payment(uuid, uuid, uuid, text, text) from public, anon, authenticated;
revoke execute on function public.replace_payment_proof(uuid, text, timestamptz, text, text) from public, anon, authenticated;
revoke execute on function public.check_in_team(uuid, uuid) from public, anon, authenticated;
grant execute on function public.submit_team(uuid, uuid, uuid, text, text, text, text, jsonb, integer, text, timestamptz, text, text) to service_role;
grant execute on function public.review_payment(uuid, uuid, uuid, text, text) to service_role;
grant execute on function public.replace_payment_proof(uuid, text, timestamptz, text, text) to service_role;
grant execute on function public.check_in_team(uuid, uuid) to service_role;
