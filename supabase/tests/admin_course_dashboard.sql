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
end $$;

rollback;
