-- Position keys are computed with the same PGN parser as the trainer and
-- saved atomically with chapters. Like chapters, this column is service-only.
-- Existing courses receive keys when saved again through the authoring app.
alter table public.courses
  add column position_keys text[] not null default '{}';

revoke select (position_keys), insert (position_keys), update (position_keys)
  on public.courses from public, anon, authenticated;

create index courses_published_position_keys_idx on public.courses
  using gin (position_keys) where status = 'published';

create function public.courses_with_position(fen_key text)
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(c.id order by c.id), array[]::uuid[])
  from public.courses c
  where c.status = 'published'
    and length(fen_key) between 1 and 128
    and c.position_keys @> array[fen_key];
$$;

create function public.course_enrollment_counts(p_course_ids uuid[])
returns table (course_id uuid, count bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select c.id, (select count(*) from public.course_enrollments e where e.course_id = c.id)
  from public.courses c
  where c.status = 'published' and c.id = any(p_course_ids);
$$;

revoke all on function public.courses_with_position(text),
  public.course_enrollment_counts(uuid[]) from public, anon, authenticated;
grant execute on function public.courses_with_position(text),
  public.course_enrollment_counts(uuid[]) to anon, authenticated;

notify pgrst, 'reload schema';
