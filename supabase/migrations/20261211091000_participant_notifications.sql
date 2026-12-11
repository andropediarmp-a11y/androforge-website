begin;

create table public.participant_notification_reads (
  team_id uuid not null references public.teams(id) on delete cascade,
  notification_id text not null,
  read_at timestamptz not null default statement_timestamp(),
  primary key (team_id, notification_id)
);

create table public.participant_schedule_notices (
  id uuid primary key default gen_random_uuid(),
  body text not null,
  verified_only boolean not null,
  created_at timestamptz not null default statement_timestamp()
);

alter table public.participant_notification_reads enable row level security;
alter table public.participant_schedule_notices enable row level security;
revoke all on public.participant_notification_reads, public.participant_schedule_notices from public, anon, authenticated;
grant select, insert, delete on public.participant_notification_reads to service_role;
grant select, insert on public.participant_schedule_notices to service_role;

create function public.record_participant_schedule_change() returns trigger
language plpgsql set search_path = '' as $$
declare
  round_one_body text;
  final_body text;
begin
  round_one_body := concat_ws(E'\n',
    case when new.problems_open_at is distinct from old.problems_open_at then
      'Problem statements release: ' || to_char(new.problems_open_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST' end,
    case when new.round_one_closes_at is distinct from old.round_one_closes_at then
      'Round 1 submission cutoff: ' || to_char(new.round_one_closes_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST' end,
    case when new.results_open_at is distinct from old.results_open_at and new.results_published_at is null then
      'Round 1 results scheduled for: ' || to_char(new.results_open_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST' end
  );
  if round_one_body <> '' then
    insert into public.participant_schedule_notices (body, verified_only) values (round_one_body, false);
  end if;

  if (new.final_opens_at, new.final_closes_at) is distinct from (old.final_opens_at, old.final_closes_at) then
    final_body := case when new.final_opens_at is null or new.final_closes_at is null
      then 'The final submission window will be announced separately.'
      else 'Opens: ' || to_char(new.final_opens_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST' || E'\n' ||
           'Closes: ' || to_char(new.final_closes_at at time zone 'Asia/Kolkata', 'DD Mon YYYY, HH24:MI') || ' IST'
    end;
    insert into public.participant_schedule_notices (body, verified_only) values (final_body, true);
  end if;
  return new;
end;
$$;

create trigger participant_schedule_changed
after update of problems_open_at, round_one_closes_at, results_open_at, final_opens_at, final_closes_at
on public.round_settings for each row execute function public.record_participant_schedule_change();

create function public.visible_participant_notifications(p_team uuid)
returns table (
  id text, kind text, title text, body text, important boolean,
  published_at timestamptz, link text, deadline timestamptz
)
language sql stable set search_path = '' as $$
  with viewer as (
    select id, payment_status, payment_wave, payment_deadline
    from public.teams where id = p_team and access_hash is not null
  )
  select 'announcement:' || a.id, 'announcement', a.title, a.body, a.important,
    a.published_at, null::text, null::timestamptz
  from public.announcements a cross join viewer v
  where a.published_at <= statement_timestamp()
    and (a.audience = 'registered' or (a.audience = 'verified' and v.payment_status = 'approved'))

  union all

  select 'schedule:' || s.id, 'schedule',
    case when s.verified_only then 'Final submission schedule updated' else 'Round 1 schedule updated' end,
    s.body, true, s.created_at,
    case when s.verified_only then '/dashboard/submission' else '/dashboard/round-one' end,
    null::timestamptz
  from public.participant_schedule_notices s cross join viewer v
  where not s.verified_only or v.payment_status = 'approved'

  union all

  select 'event:' || j.id, 'result',
    case j.kind
      when 'round_selected' then 'Your team advanced to the on-campus hackathon'
      when 'round_waitlisted' then 'Your team is on the waitlist'
      when 'round_not_selected' then 'Your Round 1 result is available'
      when 'backup_invited' then 'Your team received a waitlist invitation'
      when 'final_confirmation' then 'Your team’s seat is confirmed'
    end,
    case j.kind
      when 'round_selected' then 'See Selection and payment for your invitation and payment details.'
      when 'round_waitlisted' then 'If a seat becomes available, your team will receive a payment invitation.'
      when 'round_not_selected' then 'Your team did not advance from Round 1. Thank you for taking part.'
      when 'backup_invited' then 'A seat opened for your team. Check Selection and payment for the deadline and payment details.'
      when 'final_confirmation' then 'Open Entry pass and attendance for your team’s QR pass.'
    end,
    j.kind in ('round_selected', 'backup_invited', 'final_confirmation'), j.created_at,
    case when j.kind = 'final_confirmation' then '/dashboard/pass' else '/dashboard/payment' end,
    null::timestamptz
  from public.email_jobs j join viewer v on v.id = j.team_id
  cross join public.round_settings s
  where s.singleton and s.results_published_at <= statement_timestamp()
    and j.created_at <= statement_timestamp() and j.cancelled_at is null
    and j.kind in ('round_selected', 'round_waitlisted', 'round_not_selected', 'backup_invited', 'final_confirmation')

  union all

  select 'payment-deadline:' || extract(epoch from v.payment_deadline)::bigint, 'payment',
    'Payment deadline is approaching',
    'Check Selection and payment for the status of your team’s payment offer.',
    true, v.payment_deadline - interval '48 hours', '/dashboard/payment', v.payment_deadline
  from viewer v cross join public.round_settings s
  where s.singleton and s.results_published_at <= statement_timestamp()
    and v.payment_wave is not null and v.payment_status in ('not_due', 'needs_correction')
    and v.payment_deadline > statement_timestamp()
    and v.payment_deadline <= statement_timestamp() + interval '48 hours';
$$;

create function public.list_participant_notifications(p_team uuid, p_offset integer, p_unread_only boolean, p_limit integer)
returns jsonb language sql stable set search_path = '' as $$
  with visible as (
    select n.*, r.read_at
    from public.visible_participant_notifications(p_team) n
    left join public.participant_notification_reads r on r.team_id = p_team and r.notification_id = n.id
  ), page as (
    select * from visible where not p_unread_only or read_at is null
    order by published_at desc, id desc limit p_limit offset p_offset
  )
  select jsonb_build_object(
    'unread', (select count(*) from visible where read_at is null),
    'items', coalesce((select jsonb_agg(to_jsonb(p) order by p.published_at desc, p.id desc) from page p), '[]'::jsonb)
  );
$$;

create function public.set_participant_notification_read(p_team uuid, p_id text, p_read boolean)
returns boolean language plpgsql set search_path = '' as $$
begin
  if not exists (select 1 from public.visible_participant_notifications(p_team) where id = p_id) then
    return false;
  end if;
  if p_read then
    insert into public.participant_notification_reads (team_id, notification_id)
    values (p_team, p_id) on conflict do nothing;
  else
    delete from public.participant_notification_reads where team_id = p_team and notification_id = p_id;
  end if;
  return true;
end;
$$;

create function public.mark_participant_notifications_read(p_team uuid)
returns void language sql set search_path = '' as $$
  insert into public.participant_notification_reads (team_id, notification_id)
  select p_team, id from public.visible_participant_notifications(p_team)
  on conflict do nothing;
$$;

revoke all on function public.record_participant_schedule_change(), public.visible_participant_notifications(uuid),
  public.list_participant_notifications(uuid, integer, boolean, integer), public.set_participant_notification_read(uuid, text, boolean),
  public.mark_participant_notifications_read(uuid) from public, anon, authenticated;
grant execute on function public.visible_participant_notifications(uuid),
  public.list_participant_notifications(uuid, integer, boolean, integer), public.set_participant_notification_read(uuid, text, boolean),
  public.mark_participant_notifications_read(uuid) to service_role;

commit;
