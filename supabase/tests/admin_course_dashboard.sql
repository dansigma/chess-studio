begin;

insert into auth.users (id, email) values
  ('16550000-0000-4000-8000-000000000001', 'one@example.com'),
  ('16550000-0000-4000-8000-000000000002', 'two@example.com');

insert into public.courses (id, slug, title, status, color, chapters) values
  ('16550000-0000-4000-8000-000000000101', 'sig-1655-free', 'Dash', 'published', 'white',
   '[{"id":"ch","title":"Ch","variations":[{"id":"sig1655-a","title":"A","pgn":"1. e4 *"},{"id":"sig1655-b","title":"B","pgn":"1. d4 *"}]}]'::jsonb);

insert into public.course_enrollments (user_id, course_id) values
  ('16550000-0000-4000-8000-000000000001', '16550000-0000-4000-8000-000000000101');
insert into public.course_progress (user_id, variation_id, learned) values
  ('16550000-0000-4000-8000-000000000001', 'sig1655-a', true),
  ('16550000-0000-4000-8000-000000000002', 'sig1655-b', false),
  ('16550000-0000-4000-8000-000000000002', 'other-course-line', true);
insert into public.course_purchases (user_id, course_id, provider, provider_payment_id, amount_cents, status, purchased_at) values
  ('16550000-0000-4000-8000-000000000001', '16550000-0000-4000-8000-000000000101', 'test', 'sig1655', 1000, 'paid', now());

-- SIG-1688: study milestones on a second course, so the dashboard test above
-- is untouched. User 001 learns, trains, then reviews the next day; user
-- 002 only learns in this course (their train/review are in the other one).
insert into public.courses (id, slug, title, status, color, chapters) values
  ('16880000-0000-4000-8000-000000000101', 'sig-1688-milestones', 'Milestones', 'published', 'white',
   '[{"id":"ch","title":"Ch","variations":[{"id":"sig1688-a","title":"A","pgn":"1. e4 *"}]}]'::jsonb),
  ('16880000-0000-4000-8000-000000000102', 'sig-1688-other', 'Other', 'published', 'white',
   '[{"id":"ch","title":"Ch","variations":[{"id":"sig1688-a","title":"A","pgn":"1. e4 *"}]}]'::jsonb);
insert into public.course_study_events (user_id, course_id, variation_id, move_key, mode, mistakes, created_at) values
  ('16550000-0000-4000-8000-000000000001', '16880000-0000-4000-8000-000000000101', 'sig1688-a', 'm1', 'learn', 0, '2026-12-01T09:00:00Z'),
  ('16550000-0000-4000-8000-000000000001', '16880000-0000-4000-8000-000000000101', 'sig1688-a', 'm1', 'train', 1, '2026-12-01T10:00:00Z'),
  ('16550000-0000-4000-8000-000000000001', '16880000-0000-4000-8000-000000000101', 'sig1688-a', 'm2', 'train', 0, '2026-12-01T11:00:00Z'),
  ('16550000-0000-4000-8000-000000000001', '16880000-0000-4000-8000-000000000101', 'sig1688-a', 'm1', 'review', 0, '2026-12-02T10:00:00Z'),
  ('16550000-0000-4000-8000-000000000001', '16880000-0000-4000-8000-000000000101', 'sig1688-a', 'm2', 'review', 0, '2026-12-03T10:00:00Z'),
  ('16550000-0000-4000-8000-000000000002', '16880000-0000-4000-8000-000000000101', 'sig1688-a', 'm1', 'learn', 2, '2026-12-01T09:30:00Z'),
  ('16550000-0000-4000-8000-000000000002', '16880000-0000-4000-8000-000000000102', 'sig1688-a', 'm1', 'train', 0, '2026-12-05T10:00:00Z'),
  ('16550000-0000-4000-8000-000000000002', '16880000-0000-4000-8000-000000000102', 'sig1688-a', 'm1', 'review', 0, '2026-12-06T10:00:00Z');

-- service_role reads the aggregates.
set local role service_role;
do $$
declare
  cid uuid := '16550000-0000-4000-8000-000000000101';
begin
  if (select count(*) from public.admin_course_students(cid)) is distinct from 2::bigint then
    raise exception 'dashboard should list both users';
  end if;
  if (select access_type from public.admin_course_students(cid) where email = 'one@example.com') is distinct from 'purchase' then
    raise exception 'paid purchase should be access_type purchase';
  end if;
  if (select learned_ids from public.admin_course_students(cid) where email = 'one@example.com') is distinct from array['sig1655-a'] then
    raise exception 'learned ids should come from the course outline';
  end if;
  if (select started_ids from public.admin_course_students(cid) where email = 'two@example.com') is distinct from array['sig1655-b'] then
    raise exception 'progress on other courses must not leak in';
  end if;
  if (select count(*) from public.admin_course_purchases(cid)) is distinct from 1::bigint then
    raise exception 'purchase list should have one row';
  end if;
end $$;

-- SIG-1688: service_role reads the per-student study milestones.
set local role service_role;
do $$
declare
  cid uuid := '16880000-0000-4000-8000-000000000101';
  other uuid := '16880000-0000-4000-8000-000000000102';
  u1 uuid := '16550000-0000-4000-8000-000000000001';
  u2 uuid := '16550000-0000-4000-8000-000000000002';
  rec record;
begin
  if not has_function_privilege('service_role', 'public.admin_course_study_milestones(uuid)', 'EXECUTE') then
    raise exception 'service_role must execute admin_course_study_milestones';
  end if;
  if (select count(*) from public.admin_course_study_milestones(cid)) is distinct from 2::bigint then
    raise exception 'milestones should list both students with events in the course';
  end if;
  select * into rec from public.admin_course_study_milestones(cid) where user_id = u1;
  if rec.first_train_at is distinct from '2026-12-01T10:00:00Z'::timestamptz
     or rec.first_review_at is distinct from '2026-12-02T10:00:00Z'::timestamptz then
    raise exception 'first train/review should be the earliest per mode, got % / %', rec.first_train_at, rec.first_review_at;
  end if;
  select * into rec from public.admin_course_study_milestones(cid) where user_id = u2;
  if rec.first_train_at is not null or rec.first_review_at is not null then
    raise exception 'a learn-only student should have null milestones, got % / %', rec.first_train_at, rec.first_review_at;
  end if;
  -- Events from other courses are ignored for this course (and vice versa).
  if (select count(*) from public.admin_course_study_milestones(cid) where first_train_at is not null) is distinct from 1::bigint then
    raise exception 'only the trained student should count in this course';
  end if;
  select * into rec from public.admin_course_study_milestones(other) where user_id = u2;
  if rec.first_train_at is distinct from '2026-12-05T10:00:00Z'::timestamptz
     or rec.first_review_at is distinct from '2026-12-06T10:00:00Z'::timestamptz then
    raise exception 'other-course milestones should carry that course''s own events';
  end if;
  if exists (select 1 from public.admin_course_study_milestones(other) where user_id = u1) then
    raise exception 'milestones from one course must not leak into another';
  end if;
end $$;
reset role;
reset role;

-- Clients cannot call either function.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"16550000-0000-4000-8000-000000000002","role":"authenticated"}', true);
do $$
begin
  begin
    perform * from public.admin_course_students('16550000-0000-4000-8000-000000000101');
    raise exception 'authenticated must not execute admin_course_students';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.admin_course_purchases('16550000-0000-4000-8000-000000000101');
    raise exception 'authenticated must not execute admin_course_purchases';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.admin_course_study_milestones('16880000-0000-4000-8000-000000000101');
    raise exception 'authenticated must not execute admin_course_study_milestones';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local role anon;
select set_config('request.jwt.claims', '{}', true);
do $$
begin
  begin
    perform * from public.admin_course_students('16550000-0000-4000-8000-000000000101');
    raise exception 'anon must not execute admin_course_students';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.admin_course_study_milestones('16880000-0000-4000-8000-000000000101');
    raise exception 'anon must not execute admin_course_study_milestones';
  exception when insufficient_privilege then null;
  end;
end $$;

rollback;
