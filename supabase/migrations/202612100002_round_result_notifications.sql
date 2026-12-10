alter table public.email_jobs
  drop constraint email_jobs_kind_check,
  add constraint email_jobs_kind_check check (kind in (
    'received','approved','correction','round_registered','round_selected','round_waitlisted',
    'round_not_selected','backup_invited','final_confirmation','submission_received','team_code_reset'
  ));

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
  amount := (settings.payment->>'feePaise')::integer * case when settings.payment->>'basis'='member' then 4 else 1 end;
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
