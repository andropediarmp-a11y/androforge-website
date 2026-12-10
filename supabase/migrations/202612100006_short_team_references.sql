create sequence public.team_reference_seq start with 100001;

alter table public.teams add column reference_id text not null unique
  default ('AF-' || nextval('public.team_reference_seq'::regclass)::text)
  check (reference_id ~ '^AF-[0-9]{6,19}$');

alter sequence public.team_reference_seq owned by public.teams.reference_id;
revoke all on sequence public.team_reference_seq from public, anon, authenticated;
grant usage on sequence public.team_reference_seq to service_role;
