-- Text course keys also cover built-in courses without a public.courses row.
create table public.course_move_progress (
  user_id uuid not null references auth.users (id) on delete cascade,
  course_key text not null check (char_length(course_key) between 1 and 128),
  data jsonb not null,
  revision integer not null default 0,
  primary key (user_id, course_key),
  constraint course_move_progress_data_size check (
    jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1048576
  )
);

alter table public.course_move_progress enable row level security;

create policy "course_move_progress_select_own" on public.course_move_progress
  for select to authenticated using (user_id = (select auth.uid()));
create policy "course_move_progress_insert_own" on public.course_move_progress
  for insert to authenticated with check (user_id = (select auth.uid()));
create policy "course_move_progress_update_own" on public.course_move_progress
  for update to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "course_move_progress_delete_own" on public.course_move_progress
  for delete to authenticated using (user_id = (select auth.uid()));

revoke all on public.course_move_progress from public, anon, authenticated;
grant select, insert, update, delete on public.course_move_progress to authenticated;
