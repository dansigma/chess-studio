-- SIG-1674 (epic SIG-1666): admin-only bank of curated course comment excerpts
-- used as few-shot voice examples when generating AI opening chapter comments.
-- Never readable or writable by non-admin users (course text stays private).

create table public.course_comment_examples (
  id uuid primary key default gen_random_uuid(),
  language text not null check (language in ('pt-br', 'en')),
  kind text not null check (
    kind in (
      'our_move',
      'opponent_move',
      'deviation',
      'trap',
      'refutation',
      'end_of_line',
      'study_welcome'
    )
  ),
  side text not null check (side in ('white', 'black')),
  text text not null check (char_length(trim(text)) > 0),
  source_course text not null check (char_length(trim(source_course)) > 0),
  source_ref text not null check (char_length(trim(source_ref)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint course_comment_examples_source_unique unique (source_course, source_ref)
);

create index course_comment_examples_language_kind_idx
  on public.course_comment_examples (language, kind);

alter table public.course_comment_examples enable row level security;

revoke all on public.course_comment_examples from public, anon;
grant select, insert, update, delete on public.course_comment_examples to authenticated;

create policy course_comment_examples_admin_select on public.course_comment_examples
  for select to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create policy course_comment_examples_admin_insert on public.course_comment_examples
  for insert to authenticated
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create policy course_comment_examples_admin_update on public.course_comment_examples
  for update to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  )
  with check (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

create policy course_comment_examples_admin_delete on public.course_comment_examples
  for delete to authenticated
  using (
    exists (
      select 1 from public.profiles p
      where p.id = (select auth.uid()) and p.role = 'admin'
    )
  );

notify pgrst, 'reload schema';
