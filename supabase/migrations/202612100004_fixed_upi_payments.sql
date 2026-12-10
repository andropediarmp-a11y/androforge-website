-- One team can own a normalized UTR, including across concurrent submissions.
-- A finance-requested correction may reuse the same team's UTR with a new receipt.
create table public.payment_utr_claims (
  reference text primary key,
  team_id uuid not null references public.teams(id)
);

alter table public.payment_utr_claims enable row level security;
revoke all on public.payment_utr_claims from public, anon, authenticated;
grant select, insert, update on public.payment_utr_claims to service_role;

-- Existing verified payments take precedence over pending historic receipts.
insert into public.payment_utr_claims (reference, team_id)
select distinct on (upper(btrim(reference))) upper(btrim(reference)), team_id
from public.verified_payments
order by upper(btrim(reference)), reference, team_id;
insert into public.payment_utr_claims (reference, team_id)
select distinct on (upper(btrim(reference))) upper(btrim(reference)), team_id
from public.payment_proofs
order by upper(btrim(reference)), created_at, id
on conflict (reference) do nothing;

alter table public.payment_reviews add column bank_amount_paise integer check (bank_amount_paise > 0);

create or replace function public.publish_round_results(p_ranked uuid[],p_admin uuid) returns text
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
  amount := (settings.payment->>'feePaise')::integer * case when settings.payment->>'basis'='member' then 4 else 1 end
    + coalesce((settings.payment->>'platformFeePaise')::integer,0);
  update public.teams t set
    result_rank=r.position, result_status=case when r.position<=50 then 'selected' else 'waitlisted' end,
    payment_wave=case when r.position<=50 then 'primary' end,
    payment_deadline=case when r.position<=50 then settings.primary_closes_at end,
    expected_amount_paise=amount, payment_terms=settings.payment
  from unnest(p_ranked) with ordinality r(id,position) where t.id=r.id;
  update public.teams set result_status='not_selected' where access_hash is not null and result_status is null;
  insert into public.email_jobs (team_id,kind)
    select id, case result_status
      when 'selected' then 'round_selected'
      when 'waitlisted' then 'round_waitlisted'
      when 'not_selected' then 'round_not_selected'
    end
    from public.teams where access_hash is not null and result_status in ('selected','waitlisted','not_selected');
  update public.round_settings set results_published_at=statement_timestamp(),results_published_by=p_admin where singleton;
  return 'published';
end;
$$;

create or replace function public.submit_invited_payment(p_team uuid,p_pass_hash text,p_reference text,
  p_paid_at timestamptz,p_bank text,p_path text,p_amount integer) returns text
language plpgsql set search_path = '' as $$
declare target public.teams; job_kind text; initial_payment boolean; reference_key text;
begin
  -- Invitation release and receipt submission must agree on reserved seats.
  perform 1 from public.round_settings where singleton for update;
  select * into target from public.teams where id=p_team and access_hash is not null for update;
  if not found or target.payment_deadline is null or target.payment_deadline <= statement_timestamp()
    or not coalesce(
      (target.payment_wave='primary' and target.result_status='selected') or
      (target.payment_wave='backup' and target.result_status='waitlisted'), false
    ) then return 'payment_closed'; end if;
  if target.payment_status not in ('not_due','needs_correction') then return 'not_accepting_payment'; end if;
  job_kind := case target.payment_wave when 'primary' then 'round_selected' else 'backup_invited' end;
  if not exists(select 1 from public.email_jobs where team_id=p_team and kind=job_kind and sent_at is not null) then
    return 'invitation_not_sent';
  end if;
  if target.expected_amount_paise is distinct from p_amount then return 'incorrect_amount'; end if;
  if p_paid_at >= target.payment_deadline then return 'payment_after_deadline'; end if;
  if nullif(btrim(p_bank),'') is null then return 'sender_bank_required'; end if;
  reference_key := upper(btrim(p_reference));
  if reference_key is null or reference_key !~ '^[A-Z0-9-]{6,40}$' then return 'invalid_reference'; end if;
  insert into public.payment_utr_claims as claim (reference, team_id)
    values (reference_key, p_team)
  on conflict (reference) do update set team_id=excluded.team_id
    where claim.team_id=excluded.team_id;
  if not found then return 'duplicate_reference'; end if;
  initial_payment := target.payment_status='not_due';
  insert into public.payment_proofs (team_id,reference,paid_at,bank_name,object_path,amount_paise,revision)
    select p_team,reference_key,p_paid_at,btrim(p_bank),p_path,p_amount,coalesce(max(revision),0)+1
    from public.payment_proofs where team_id=p_team;
  update public.teams set payment_status='pending',pass_hash=p_pass_hash where id=p_team;
  if initial_payment then insert into public.email_jobs (team_id,kind) values (p_team,'received'); end if;
  return 'pending';
end;
$$;

create function public.review_bank_payment(
  p_team uuid, p_proof uuid, p_staff uuid, p_decision text, p_note text, p_bank_amount integer
) returns text language plpgsql set search_path = '' as $$
declare target public.teams; proof public.payment_proofs; result text;
begin
  if not exists(select 1 from public.staff where user_id=p_staff and role in ('admin','finance')) then
    return 'access_denied';
  end if;
  select * into target from public.teams where id=p_team for update;
  if not found then return 'missing'; end if;
  if target.payment_status <> 'pending' then return 'not_pending'; end if;
  select * into proof from public.payment_proofs where team_id=p_team order by revision desc limit 1;
  if proof.id is distinct from p_proof then return 'stale_proof'; end if;

  if p_decision='approved' then
    if p_bank_amount is null or p_bank_amount is distinct from target.expected_amount_paise
      or (proof.amount_paise is not null and proof.amount_paise is distinct from p_bank_amount) then
      return 'incorrect_bank_amount';
    end if;
    if exists(select 1 from public.payment_utr_claims
      where reference=upper(btrim(proof.reference)) and team_id<>p_team) then
      return 'duplicate_reference';
    end if;
  end if;

  result := public.review_payment(p_team,p_proof,p_staff,p_decision,p_note);
  if result='approved' then
    update public.payment_reviews set bank_amount_paise=p_bank_amount where proof_id=p_proof;
  end if;
  return result;
end;
$$;

revoke execute on function public.review_bank_payment(uuid,uuid,uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.review_bank_payment(uuid,uuid,uuid,text,text,integer) to service_role;
