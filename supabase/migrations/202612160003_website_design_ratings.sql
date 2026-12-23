create table public.website_design_ratings (
  team_id uuid primary key references public.teams(id) on delete cascade,
  rating smallint not null check (rating between 1 and 5),
  created_at timestamptz not null default now()
);

alter table public.website_design_ratings enable row level security;
revoke all on public.website_design_ratings from anon, authenticated;
grant select, insert on public.website_design_ratings to service_role;
