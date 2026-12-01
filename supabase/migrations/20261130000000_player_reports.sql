create table public.player_reports (
  user_id uuid not null references auth.users (id) on delete cascade,
  id uuid not null default gen_random_uuid(),
  name text not null check (btrim(name) <> ''),
  accounts jsonb not null check (jsonb_typeof(accounts) = 'array' and accounts <> '[]'::jsonb),
  my_color text not null check (my_color in ('white', 'black')),
  filters jsonb not null check (jsonb_typeof(filters) = 'object'),
  game_limit integer not null check (game_limit > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now() check (updated_at >= created_at),
  primary key (user_id, id)
);

create index player_reports_user_updated_idx
  on public.player_reports (user_id, updated_at desc);

alter table public.player_reports enable row level security;

revoke all on public.player_reports from public, anon, authenticated;
grant select, insert, update, delete on public.player_reports to authenticated;

create policy "player_reports_select_own" on public.player_reports
  for select using (auth.uid() = user_id);
create policy "player_reports_insert_own" on public.player_reports
  for insert with check (auth.uid() = user_id);
create policy "player_reports_update_own" on public.player_reports
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
create policy "player_reports_delete_own" on public.player_reports
  for delete using (auth.uid() = user_id);
