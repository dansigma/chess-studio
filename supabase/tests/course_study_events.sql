-- SIG-1687: course study events are insert-only for students.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/course_study_events.sql
-- Everything is rolled back at the end. A wrong result raises and fails the
-- script loudly.
--
-- A signed-in student inserts their own per-move events but cannot insert
-- as someone else, cannot select any rows (own included: no select grant or
-- policy at all), and anonymous callers cannot insert or select. Admin
-- reads come later through server functions (SIG-1688).

begin;

insert into auth.users (id)
values
  ('16870000-0000-4000-8000-000000000001'), -- student 1
  ('16870000-0000-4000-8000-000000000002'); -- student 2

insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
values
  ('16870000-0000-4000-8000-000000000101', 'sig-1687-study-events', 'Study Events', '', 'white', 'openings',
   '[{"id":"ch1","title":"One","variations":[{"id":"l1","title":"Line 1","pgn":"1. e4 e5"}]}]',
   'free', 'published', '16870000-0000-4000-8000-000000000001'),
  ('16870000-0000-4000-8000-000000000102', 'sig-1687-study-events-premium', 'Premium Events', '', 'white', 'openings',
   '[{"id":"ch1","title":"One","variations":[{"id":"l1","title":"Line 1","pgn":"1. e4 e5"}]}]',
   'premium', 'published', '16870000-0000-4000-8000-000000000001');

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', case when user_id is null then '{}' else jsonb_build_object('sub', user_id)::text end, true);
end;
$$;

do $$
declare
  course_id uuid := '16870000-0000-4000-8000-000000000101';
  s1 text := '16870000-0000-4000-8000-000000000001';
  s2 text := '16870000-0000-4000-8000-000000000002';
  n integer;
  rec record;
begin
  -- ------------------------------------------------------------- grants
  if not has_table_privilege('authenticated', 'public.course_study_events', 'INSERT') then
    raise exception 'authenticated lost INSERT on course_study_events';
  end if;
  if has_table_privilege('authenticated', 'public.course_study_events', 'SELECT')
     or has_table_privilege('authenticated', 'public.course_study_events', 'UPDATE')
     or has_table_privilege('authenticated', 'public.course_study_events', 'DELETE') then
    raise exception 'authenticated must not read, update or delete study events';
  end if;
  if has_table_privilege('anon', 'public.course_study_events', 'INSERT')
     or has_table_privilege('anon', 'public.course_study_events', 'SELECT') then
    raise exception 'anon must not access study events';
  end if;
  if not has_sequence_privilege('authenticated', 'public.course_study_events_id_seq', 'USAGE') then
    raise exception 'authenticated lost USAGE on the study events identity sequence';
  end if;

  -- -------------------------------------------------- own insert works
  perform pg_temp.as_role('authenticated', s1);
  insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes)
  values (s1::uuid, course_id, 'l1', 'move-a', 'train', 2);

  -- Cannot insert an event as someone else.
  begin
    insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes)
    values (s2::uuid, course_id, 'l1', 'move-b', 'train', 0);
    raise exception 'inserted a study event as another user';
  exception when insufficient_privilege then null;
  end;

  reset role;

  -- Cannot record events for a course the student cannot access (premium,
  -- no subscription, not the owner).
  perform pg_temp.as_role('authenticated', s2);
  begin
    insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes)
    values (s2::uuid, '16870000-0000-4000-8000-000000000102', 'l1', 'move-a', 'train', 0);
    raise exception 'inserted a study event for an inaccessible course';
  exception when insufficient_privilege then null;
  end;
  reset role;
  perform pg_temp.as_role('authenticated', s1);

  -- Mode and mistakes are checked by the database.
  begin
    insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes)
    values (s1::uuid, course_id, 'l1', 'move-a', 'practice', 0);
    raise exception 'inserted a study event with an invalid mode';
  exception when check_violation then null;
  end;
  begin
    insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes)
    values (s1::uuid, course_id, 'l1', 'move-a', 'learn', -1);
    raise exception 'inserted a study event with negative mistakes';
  exception when check_violation then null;
  end;

  -- Students cannot read anyone's events, not even their own.
  begin
    select count(*) into n from public.course_study_events;
    raise exception 'student read study events';
  exception when insufficient_privilege then null;
  end;

  -- Nor update or delete them.
  begin
    update public.course_study_events set mistakes = 0 where move_key = 'move-a';
    raise exception 'student updated a study event';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.course_study_events where move_key = 'move-a';
    raise exception 'student deleted a study event';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- The one own insert really landed (verified privileged, as SIG-1688 will).
  set local role service_role;
  select count(*) into n from public.course_study_events;
  if n <> 1 then raise exception 'expected 1 recorded study event, got %', n; end if;
  select * into rec from public.course_study_events;
  if rec.user_id <> s1::uuid or rec.course_id <> course_id or rec.variation_id <> 'l1'
     or rec.move_key <> 'move-a' or rec.mode <> 'train' or rec.mistakes <> 2
     or rec.id is null or rec.created_at is null then
    raise exception 'unexpected study event row: %', rec;
  end if;
  reset role;

  -- ---------------------------------------------------------- anonymous
  perform pg_temp.as_role('anon', null);
  begin
    insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes)
    values (s1::uuid, course_id, 'l1', 'move-a', 'learn', 0);
    raise exception 'anon inserted a study event';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.course_study_events;
    raise exception 'anon read study events';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;

rollback;
