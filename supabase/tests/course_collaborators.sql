-- SIG-1653: co-authors, beta testers and the activity log.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/course_collaborators.sql
-- Everything is rolled back at the end. A wrong result raises and fails the
-- script loudly.

begin;

insert into auth.users (id)
values
  ('50000000-0000-0000-0000-000000000001'), -- admin
  ('50000000-0000-0000-0000-000000000002'), -- owner (coach)
  ('50000000-0000-0000-0000-000000000003'), -- co-author (coach)
  ('50000000-0000-0000-0000-000000000004'), -- beta tester
  ('50000000-0000-0000-0000-000000000005'), -- plain student
  ('50000000-0000-0000-0000-000000000006'); -- other coach

insert into public.profiles (id, role)
values
  ('50000000-0000-0000-0000-000000000001', 'admin'),
  ('50000000-0000-0000-0000-000000000002', 'coach'),
  ('50000000-0000-0000-0000-000000000003', 'coach'),
  ('50000000-0000-0000-0000-000000000004', 'student'),
  ('50000000-0000-0000-0000-000000000005', 'student'),
  ('50000000-0000-0000-0000-000000000006', 'coach')
on conflict (id) do update set role = excluded.role;

-- A draft course and a second draft the testers know nothing about.
insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
values
  ('60000000-0000-0000-0000-000000000001', 'collab-draft', 'Draft', '', 'white', 'openings',
   '[{"id":"ch1","title":"Chapter","variations":[{"id":"v1","title":"Line","pgn":"1. e4 e5"}]}]',
   'free', 'draft', '50000000-0000-0000-0000-000000000002'),
  ('60000000-0000-0000-0000-000000000002', 'collab-other', 'Other', '', 'white', 'openings',
   '[{"id":"ch1","title":"Chapter","variations":[{"id":"v1","title":"Line","pgn":"1. d4 d5"}]}]',
   'free', 'draft', '50000000-0000-0000-0000-000000000002');

insert into public.course_members (course_id, user_id, role, invited_by)
values
  ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000003', 'coauthor', '50000000-0000-0000-0000-000000000002'),
  ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000004', 'beta', '50000000-0000-0000-0000-000000000002');

insert into public.course_activity (course_id, actor_id, action)
values ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000002', 'save_draft');

insert into public.course_beta_feedback (course_id, user_id, body)
values ('60000000-0000-0000-0000-000000000001', '50000000-0000-0000-0000-000000000004', 'Line 1 is great');

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', user_id)::text, true);
end;
$$;

create or replace function pg_temp.can_see(course_id uuid) returns boolean
language sql stable as $$
  select exists (select 1 from public.course_content where course_content.course_id = can_see.course_id);
$$;

create or replace function pg_temp.sees_course(course_id uuid) returns boolean
language sql stable as $$
  select exists (select 1 from public.courses where courses.id = sees_course.course_id);
$$;

do $$
declare
  draft_id uuid := '60000000-0000-0000-0000-000000000001';
  other_id uuid := '60000000-0000-0000-0000-000000000002';
  admin_id text := '50000000-0000-0000-0000-000000000001';
  owner_id text := '50000000-0000-0000-0000-000000000002';
  coauthor_id text := '50000000-0000-0000-0000-000000000003';
  beta_id text := '50000000-0000-0000-0000-000000000004';
  student_id text := '50000000-0000-0000-0000-000000000005';
  n integer;
begin
  -- Beta tester: gated content and the course row for the course they were
  -- added to, nothing for another draft.
  perform pg_temp.as_role('authenticated', beta_id);
  if not pg_temp.can_see(draft_id) then raise exception 'beta tester cannot read the draft content'; end if;
  if not pg_temp.sees_course(draft_id) then raise exception 'beta tester cannot read the draft course row'; end if;
  if pg_temp.can_see(other_id) or pg_temp.sees_course(other_id) then raise exception 'beta tester sees a course they were not added to'; end if;
  if public.can_rate_course(draft_id) then raise exception 'beta tester can rate an unpublished course'; end if;
  select count(*) into n from public.course_members;
  if n <> 1 then raise exception 'beta tester sees % membership rows, expected only their own', n; end if;
  select count(*) into n from public.course_activity;
  if n <> 0 then raise exception 'beta tester reads the activity log'; end if;
  select count(*) into n from public.course_beta_feedback;
  if n <> 1 then raise exception 'beta tester should read only their own feedback (got %)', n; end if;
  begin
    insert into public.course_members (course_id, user_id, role) values (other_id, '50000000-0000-0000-0000-000000000004', 'beta');
    raise exception 'beta tester could add themselves to a course';
  exception when insufficient_privilege then null;
  end;
  raise notice 'collab ok: beta tester';

  -- Co-author: content and row, whole log + feedback, own membership row only.
  perform pg_temp.as_role('authenticated', coauthor_id);
  if not pg_temp.can_see(draft_id) or not pg_temp.sees_course(draft_id) then raise exception 'co-author cannot read the draft'; end if;
  if pg_temp.can_see(other_id) or pg_temp.sees_course(other_id) then raise exception 'co-author sees another draft'; end if;
  select count(*) into n from public.course_activity;
  if n <> 1 then raise exception 'co-author should read the activity log (got %)', n; end if;
  select count(*) into n from public.course_beta_feedback;
  if n <> 1 then raise exception 'co-author should read beta feedback (got %)', n; end if;
  select count(*) into n from public.course_members;
  if n <> 1 then raise exception 'co-author sees % membership rows, expected only their own', n; end if;
  begin
    delete from public.course_members where user_id = '50000000-0000-0000-0000-000000000004';
    raise exception 'co-author could manage members';
  exception when insufficient_privilege then null;
  end;
  raise notice 'collab ok: co-author';

  -- Owner sees the whole team.
  perform pg_temp.as_role('authenticated', owner_id);
  select count(*) into n from public.course_members;
  if n <> 2 then raise exception 'owner sees % members, expected 2', n; end if;
  select count(*) into n from public.course_activity;
  if n <> 1 then raise exception 'owner cannot read the activity log'; end if;
  raise notice 'collab ok: owner';

  -- Admin reads everything.
  perform pg_temp.as_role('authenticated', admin_id);
  select count(*) into n from public.course_members;
  if n <> 2 then raise exception 'admin sees % members, expected 2', n; end if;
  select count(*) into n from public.course_activity;
  if n <> 1 then raise exception 'admin cannot read the activity log'; end if;
  raise notice 'collab ok: admin';

  -- A plain student sees nothing of it.
  perform pg_temp.as_role('authenticated', student_id);
  if pg_temp.can_see(draft_id) or pg_temp.sees_course(draft_id) then raise exception 'student reads the draft'; end if;
  select count(*) into n from public.course_members;
  if n <> 0 then raise exception 'student sees memberships'; end if;
  select count(*) into n from public.course_activity;
  if n <> 0 then raise exception 'student reads the activity log'; end if;
  select count(*) into n from public.course_beta_feedback;
  if n <> 0 then raise exception 'student reads beta feedback'; end if;
  raise notice 'collab ok: student';

  -- Anonymous: only the probe column is granted, and RLS shows no rows.
  set local role anon;
  begin
    perform 1 from public.course_members where user_id is not null;
    raise exception 'anon reads course_members columns';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.course_members;
  if n <> 0 then raise exception 'anon sees membership rows'; end if;
  raise notice 'collab ok: anon';
  reset role;
end;
$$;

-- Publishing ends beta access by default; the keep flag preserves it. The
-- course is free, so the beta tester then reads it as any student would: use
-- a premium tier to prove the membership is what grants (or stops) access.
update public.courses set status = 'published', access_tier = 'premium'
where id = '60000000-0000-0000-0000-000000000001';

do $$
declare
  draft_id uuid := '60000000-0000-0000-0000-000000000001';
  beta_id text := '50000000-0000-0000-0000-000000000004';
  coauthor_id text := '50000000-0000-0000-0000-000000000003';
begin
  perform pg_temp.as_role('authenticated', beta_id);
  if pg_temp.can_see(draft_id) then raise exception 'beta access survived publication without the keep flag'; end if;
  perform pg_temp.as_role('authenticated', coauthor_id);
  if not pg_temp.can_see(draft_id) then raise exception 'co-author lost access after publication'; end if;
  reset role;
  raise notice 'collab ok: publication ends beta access';
end;
$$;

update public.courses set beta_keep_access = true where id = '60000000-0000-0000-0000-000000000001';

do $$
begin
  perform pg_temp.as_role('authenticated', '50000000-0000-0000-0000-000000000004');
  if not pg_temp.can_see('60000000-0000-0000-0000-000000000001') then
    raise exception 'beta access should be kept after publication';
  end if;
  reset role;
  raise notice 'collab ok: beta access kept after publication';
end;
$$;

-- Service-only lookup functions.
do $$
begin
  perform pg_temp.as_role('authenticated', '50000000-0000-0000-0000-000000000005');
  begin
    perform * from public.course_find_user_by_email('someone@example.com');
    raise exception 'authenticated can call course_find_user_by_email';
  exception when insufficient_privilege then null;
  end;
  reset role;
end;
$$;

rollback;
