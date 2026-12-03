-- SIG-1656: admin_courses_overview matches admin_course_students /
-- admin_course_purchases (the SIG-1655 dashboard) and is service-role only.
begin;

insert into auth.users (id, email) values
  ('16560000-0000-4000-8000-000000000001', 'one@example.com'),
  ('16560000-0000-4000-8000-000000000002', 'two@example.com'),
  ('16560000-0000-4000-8000-000000000003', 'three@example.com');

insert into public.courses (id, slug, title, status, color, chapters) values
  ('16560000-0000-4000-8000-000000000101', 'sig-1656-a', 'Overview A', 'published', 'white',
   '[{"id":"ch","title":"Ch","variations":[{"id":"sig1656-a","title":"A","pgn":"1. e4 *"},{"id":"sig1656-b","title":"B","pgn":"1. d4 *"}]}]'::jsonb),
  ('16560000-0000-4000-8000-000000000102', 'sig-1656-b', 'Overview B', 'draft', 'white', '[]'::jsonb);

-- user one: opened long ago, learned 1 of 2 lines recently. user two: opened
-- and completed long ago. user three: progress only (never opened).
insert into public.course_enrollments (user_id, course_id, first_opened_at, completed_at) values
  ('16560000-0000-4000-8000-000000000001', '16560000-0000-4000-8000-000000000101', now() - interval '200 days', null),
  ('16560000-0000-4000-8000-000000000002', '16560000-0000-4000-8000-000000000101', now() - interval '200 days', now() - interval '190 days');
insert into public.course_progress (user_id, variation_id, learned, updated_at) values
  ('16560000-0000-4000-8000-000000000001', 'sig1656-a', true, now() - interval '3 days'),
  ('16560000-0000-4000-8000-000000000003', 'sig1656-b', true, now() - interval '1 day');
insert into public.course_purchases (user_id, course_id, provider, provider_payment_id, amount_cents, status, purchased_at) values
  ('16560000-0000-4000-8000-000000000001', '16560000-0000-4000-8000-000000000101', 'test', 'sig1656-paid', 1000, 'paid', now() - interval '2 days'),
  ('16560000-0000-4000-8000-000000000002', '16560000-0000-4000-8000-000000000101', 'test', 'sig1656-old', 2000, 'refunded', now() - interval '100 days');

set local role service_role;
do $$
declare
  a record;
  b record;
  all_time record;
begin
  select * into a from public.admin_courses_overview(30) where course_id = '16560000-0000-4000-8000-000000000101';
  -- students = rows of admin_course_students with first_opened_at.
  if a.students is distinct from (select count(*) from public.admin_course_students(a.course_id) where first_opened_at is not null) then
    raise exception 'students must match the dashboard: %', a.students;
  end if;
  if a.students is distinct from 2::bigint then raise exception 'expected 2 students, got %', a.students; end if;
  if a.completed is distinct from 1::bigint then raise exception 'expected 1 completed, got %', a.completed; end if;
  -- user one 50% + user two (completed) 100% = 150.
  if a.progress_sum is distinct from 150::bigint then raise exception 'progress sum should be 150, got %', a.progress_sum; end if;
  -- only user one was active in the last 30 days.
  if a.active is distinct from 1::bigint then raise exception 'expected 1 active in 30 days, got %', a.active; end if;
  -- 30 days: only the recent paid purchase.
  if a.paid_purchases is distinct from 1::bigint or a.refunded_purchases is distinct from 0::bigint then
    raise exception 'purchases in 30 days wrong: % / %', a.paid_purchases, a.refunded_purchases;
  end if;
  if a.purchases_total is distinct from 2::bigint then raise exception 'purchases_total should ignore the period'; end if;

  select * into all_time from public.admin_courses_overview(null) where course_id = a.course_id;
  if all_time.active is distinct from all_time.students then raise exception 'all time: every student counts as active'; end if;
  if all_time.paid_purchases is distinct from (select count(*) from public.admin_course_purchases(a.course_id) where status = 'paid')
     or all_time.refunded_purchases is distinct from (select count(*) from public.admin_course_purchases(a.course_id) where status in ('refunded','chargeback')) then
    raise exception 'all-time purchases must match the dashboard';
  end if;
  if (all_time.money -> 0 ->> 'gross_cents')::integer is distinct from 3000
     or (all_time.money -> 0 ->> 'refunded_cents')::integer is distinct from 2000 then
    raise exception 'all-time money wrong: %', all_time.money;
  end if;

  -- a course with no activity still gets a row of zeros and an empty money list.
  select * into b from public.admin_courses_overview(30) where course_id = '16560000-0000-4000-8000-000000000102';
  if b.students <> 0 or b.active <> 0 or b.paid_purchases <> 0 or b.money <> '[]'::jsonb or b.rating_average is not null then
    raise exception 'empty course should be all zeros';
  end if;
end $$;
reset role;

-- Clients cannot call it.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"16560000-0000-4000-8000-000000000002","role":"authenticated"}', true);
do $$
begin
  begin
    perform * from public.admin_courses_overview(30);
    raise exception 'authenticated must not execute admin_courses_overview';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

set local role anon;
do $$
begin
  begin
    perform * from public.admin_courses_overview(null);
    raise exception 'anon must not execute admin_courses_overview';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

rollback;
