alter table public.payment_reviews
  add column bank_credited_at timestamptz,
  add column released_utr boolean not null default false;

drop function public.review_bank_payment(uuid,uuid,uuid,text,text,integer);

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
  if exists(
    select 1 from public.payment_reviews review
    join public.payment_proofs proof on proof.id=review.proof_id
    where review.team_id=p_team and review.released_utr and upper(btrim(proof.reference))=reference_key
  ) then return 'released_reference'; end if;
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
  p_team uuid, p_proof uuid, p_staff uuid, p_decision text, p_note text, p_bank_amount integer,
  p_bank_reference text, p_bank_credited_at timestamptz, p_release_utr boolean
) returns text language plpgsql set search_path = '' as $$
declare
  target public.teams;
  proof public.payment_proofs;
  result text;
  invited_at timestamptz;
  normalized_utr text;
begin
  if not exists(select 1 from public.staff where user_id=p_staff and role in ('admin','finance')) then
    return 'access_denied';
  end if;
  select * into target from public.teams where id=p_team for update;
  if not found then return 'missing'; end if;
  if target.payment_status <> 'pending' then return 'not_pending'; end if;
  select * into proof from public.payment_proofs where team_id=p_team order by revision desc limit 1;
  if proof.id is distinct from p_proof then return 'stale_proof'; end if;
  normalized_utr := upper(btrim(proof.reference));

  if p_decision='approved' then
    if p_bank_amount is null or p_bank_amount is distinct from target.expected_amount_paise
      or (proof.amount_paise is not null and proof.amount_paise is distinct from p_bank_amount) then
      return 'incorrect_bank_amount';
    end if;
    if upper(btrim(p_bank_reference)) is distinct from normalized_utr then
      return 'incorrect_bank_reference';
    end if;
    if p_bank_credited_at is null or p_bank_credited_at > statement_timestamp() then
      return 'bank_credit_outside_window';
    end if;
    if target.access_hash is not null then
      select created_at into invited_at from public.email_jobs
      where team_id=p_team and sent_at is not null
        and kind=case when target.payment_wave='primary' then 'round_selected' else 'backup_invited' end;
      -- Bank and finance UI timestamps may be precise only to the minute.
      if invited_at is null or target.payment_deadline is null
        or p_bank_credited_at < date_trunc('minute', invited_at)
        or p_bank_credited_at >= target.payment_deadline then
        return 'bank_credit_outside_window';
      end if;
    end if;
    if exists(select 1 from public.payment_utr_claims
      where reference=normalized_utr and team_id<>p_team) then return 'duplicate_reference'; end if;
  end if;

  result := public.review_payment(p_team,p_proof,p_staff,p_decision,p_note);
  if result='approved' then
    update public.payment_reviews set bank_amount_paise=p_bank_amount, bank_credited_at=p_bank_credited_at
    where proof_id=p_proof;
  elsif result='needs_correction' and p_release_utr then
    delete from public.payment_utr_claims
    where reference=normalized_utr and team_id=p_team
      and not exists(select 1 from public.verified_payments where upper(btrim(reference))=normalized_utr);
    if found then
      update public.payment_reviews set released_utr=true where proof_id=p_proof;
    end if;
  end if;
  return result;
end;
$$;

revoke execute on function public.review_bank_payment(uuid,uuid,uuid,text,text,integer,text,timestamptz,boolean)
  from public, anon, authenticated;
grant execute on function public.review_bank_payment(uuid,uuid,uuid,text,text,integer,text,timestamptz,boolean)
  to service_role;
