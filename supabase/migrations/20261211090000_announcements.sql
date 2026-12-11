begin;

create table public.announcements (
  id uuid primary key,
  title text not null check (length(btrim(title)) between 1 and 150),
  body text not null check (length(btrim(body)) between 1 and 6000),
  audience text not null check (audience in ('registered', 'verified', 'judges', 'organizers')),
  important boolean not null default false,
  revision integer not null default 1,
  scheduled_at timestamptz,
  published_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

create table public.announcement_emails (
  id uuid primary key default gen_random_uuid(),
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  recipient text not null,
  state text not null default 'pending' check (state in ('pending', 'accepted', 'failed')),
  attempts integer not null default 0,
  first_attempt_at timestamptz,
  next_attempt_at timestamptz not null default now(),
  lease uuid,
  lease_until timestamptz,
  last_error text,
  unique (announcement_id, recipient)
);

create index announcements_due on public.announcements (scheduled_at) where published_at is null;
create index announcements_history on public.announcements (updated_at desc, id desc);
create index announcement_email_queue on public.announcement_emails (next_attempt_at) where state = 'pending';

alter table public.announcements enable row level security;
alter table public.announcement_emails enable row level security;
revoke all on public.announcements, public.announcement_emails from public, anon, authenticated;
grant select, insert, update, delete on public.announcements, public.announcement_emails to service_role;

create function public.list_staff_announcements(page_offset integer)
returns table (
  id uuid, title text, body text, audience text, important boolean, revision integer, scheduled_at timestamptz,
  published_at timestamptz, updated_at timestamptz, accepted bigint, pending bigint, failed bigint
)
language sql stable set search_path = ''
as $$
  select a.id, a.title, a.body, a.audience, a.important, a.revision, a.scheduled_at, a.published_at, a.updated_at,
    counts.accepted, counts.pending, counts.failed
  from (
    select * from public.announcements order by updated_at desc, id desc limit 26 offset page_offset
  ) a
  cross join lateral (
    select count(*) filter (where state = 'accepted') as accepted,
      count(*) filter (where state = 'pending') as pending,
      count(*) filter (where state = 'failed') as failed
    from public.announcement_emails where announcement_id = a.id
  ) counts
  order by a.updated_at desc, a.id desc;
$$;

create function public.publish_due_announcements()
returns bigint
language sql security definer set search_path = ''
as $$
  with due as (
    select id from public.announcements
    where published_at is null and scheduled_at <= now()
    order by scheduled_at, id limit 10 for update skip locked
  ), published as (
    update public.announcements a set published_at = now(), updated_at = now(), revision = a.revision + 1
    from due where a.id = due.id returning a.id, a.audience
  ), recipients as (
    select a.id, lower(btrim(t.captain_email)) as email
    from published a cross join public.teams t
    where (a.audience = 'registered' and (t.access_hash is not null or t.payment_status = 'approved'))
      or (a.audience = 'verified' and t.payment_status = 'approved')
    union
    select a.id, lower(btrim(u.email))
    from published a cross join public.staff s join auth.users u on u.id = s.user_id
    where (a.audience = 'judges' and s.role = 'judge')
      or (a.audience = 'organizers' and s.role = 'admin')
  ), queued as (
    insert into public.announcement_emails (announcement_id, recipient)
    select id, email from recipients where email is not null and email <> ''
    on conflict (announcement_id, recipient) do nothing
  )
  select count(*) from published;
$$;

create function public.claim_announcement_emails()
returns table (id uuid, lease uuid, recipient text, title text, body text)
language sql set search_path = ''
as $$
  with expired as (
    update public.announcement_emails
    set state = 'failed', last_error = 'Delivery could not be confirmed within the retry window',
      lease = null, lease_until = null
    where state = 'pending' and first_attempt_at <= now() - interval '25 minutes'
      and (lease_until is null or lease_until <= now())
  ), next_batch as (
    select e.id from public.announcement_emails e
    where e.state = 'pending' and e.next_attempt_at <= now()
      and (e.lease_until is null or e.lease_until <= now())
      and (e.first_attempt_at is null or e.first_attempt_at > now() - interval '25 minutes')
    order by e.next_attempt_at, e.id limit 20 for update skip locked
  ), claimed as (
    update public.announcement_emails e
    set lease = gen_random_uuid(), lease_until = now() + interval '1 minute',
      attempts = e.attempts + 1, first_attempt_at = coalesce(e.first_attempt_at, now())
    from next_batch where e.id = next_batch.id
    returning e.id, e.lease, e.recipient, e.announcement_id
  )
  select c.id, c.lease, c.recipient, a.title, a.body
  from claimed c join public.announcements a on a.id = c.announcement_id;
$$;

create function public.finish_announcement_email(delivery_id uuid, delivery_lease uuid, outcome text, detail text)
returns boolean
language sql set search_path = ''
as $$
  with finished as (
    update public.announcement_emails
    set state = case
        when outcome = 'accepted' then 'accepted'
        when outcome = 'failed' or attempts >= 5 then 'failed'
        else 'pending'
      end,
      next_attempt_at = now() + make_interval(mins => least(8, (1 << least(attempts - 1, 3)))),
      last_error = detail, lease = null, lease_until = null
    where id = delivery_id and lease = delivery_lease and state = 'pending'
      and outcome in ('accepted', 'failed', 'retry')
    returning id
  )
  select exists (select 1 from finished);
$$;

revoke all on function public.list_staff_announcements(integer), public.publish_due_announcements(),
  public.claim_announcement_emails(), public.finish_announcement_email(uuid, uuid, text, text)
  from public, anon, authenticated;
grant execute on function public.list_staff_announcements(integer), public.publish_due_announcements(),
  public.claim_announcement_emails(), public.finish_announcement_email(uuid, uuid, text, text)
  to service_role;

commit;
