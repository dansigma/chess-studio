-- SIG-1687: record every study attempt per move.
--
-- course_move_progress keeps only the current spaced-repetition state per
-- move (level, next due date, last review) plus a growing mistake total, so
-- per-attempt history (success rate, first-review outcome, confusing lines,
-- returning students) cannot be recovered later. This append-only table
-- stores one row per answered move when a signed-in student finishes a
-- Learn, Train or Review session on a (non-builtin) course.
--
-- Students may only insert their own rows and cannot read anyone's rows
-- (not even their own, for now): there is no select/update/delete policy and
-- no such grant for authenticated/anon. Admins read later through server
-- functions (security definer / service role, SIG-1688).

create table public.course_study_events (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users (id) on delete cascade,
  course_id uuid not null references public.courses (id) on delete cascade,
  variation_id text not null,
  move_key text not null,
  mode text not null check (mode in ('learn', 'train', 'review')),
  mistakes smallint not null check (mistakes >= 0),
  created_at timestamptz not null default now()
);

create index course_study_events_course_created_idx
  on public.course_study_events (course_id, created_at);

create index course_study_events_user_created_idx
  on public.course_study_events (user_id, created_at);

alter table public.course_study_events enable row level security;

create policy "course_study_events_insert_own" on public.course_study_events
  for insert to authenticated with check (
    user_id = (select auth.uid())
    -- Only for a course the student can actually study (same gate as the
    -- course content and comments), so nobody can pad another course's stats.
    and public.can_access_course(course_id)
  );

revoke all on public.course_study_events from public, anon, authenticated;
grant insert on public.course_study_events to authenticated;
grant usage on sequence public.course_study_events_id_seq to authenticated;

notify pgrst, 'reload schema';
