-- SIG-1654. Run against a local migrated database with psql -v ON_ERROR_STOP=1.
begin;

insert into auth.users (id) values
  ('16540000-0000-4000-8000-000000000001'),
  ('16540000-0000-4000-8000-000000000002'),
  ('16540000-0000-4000-8000-000000000003');

insert into public.courses (id, slug, title, summary, color, theme, status, access_tier)
values
  ('16540000-0000-4000-8000-000000000011', 'archive-sql-enrolled', 'Enrolled', '', 'white', 'openings', 'archived', 'free'),
  ('16540000-0000-4000-8000-000000000012', 'archive-sql-purchased', 'Purchased', '', 'white', 'openings', 'archived', 'free'),
  ('16540000-0000-4000-8000-000000000013', 'archive-sql-unused', 'Unused', '', 'white', 'openings', 'draft', 'free'),
  ('16540000-0000-4000-8000-000000000014', 'archive-sql-refunded', 'Refunded', '', 'white', 'openings', 'draft', 'free');

insert into public.course_enrollments (user_id, course_id)
values ('16540000-0000-4000-8000-000000000001', '16540000-0000-4000-8000-000000000011');

insert into public.course_purchases (user_id, course_id, provider, provider_payment_id, amount_cents, status)
values ('16540000-0000-4000-8000-000000000002', '16540000-0000-4000-8000-000000000012', 'test', 'archive-sql-payment', 100, 'paid'),
  ('16540000-0000-4000-8000-000000000002', '16540000-0000-4000-8000-000000000014', 'test', 'archive-sql-refund', 100, 'refunded');

set local role service_role;
do $$
begin
  if not exists (
    select from public.admin_delete_unused_course('16540000-0000-4000-8000-000000000011', 'Enrolled')
    where outcome = 'retained' and students = 1 and purchases = 0
  ) then raise exception 'Enrollment must prevent deletion'; end if;

  if not exists (
    select from public.admin_delete_unused_course('16540000-0000-4000-8000-000000000012', 'Purchased')
    where outcome = 'retained' and students = 0 and purchases = 1
  ) then raise exception 'Purchase must prevent deletion'; end if;

  if not exists (
    select from public.admin_delete_unused_course('16540000-0000-4000-8000-000000000013', 'Wrong title')
    where outcome = 'title_mismatch'
  ) then raise exception 'Mismatched title must prevent deletion'; end if;

  if not exists (
    select from public.admin_delete_unused_course('16540000-0000-4000-8000-000000000013', 'Unused')
    where outcome = 'deleted'
  ) then raise exception 'Unused course should be deleted'; end if;

  if not exists (
    select from public.admin_course_usage(array['16540000-0000-4000-8000-000000000014']::uuid[])
    where students = 0 and purchases = 0
  ) then raise exception 'Refunded purchases must not count as usage'; end if;

  if not exists (
    select from public.admin_delete_unused_course('16540000-0000-4000-8000-000000000014', 'Refunded')
    where outcome = 'deleted'
  ) then raise exception 'Refunded purchases must not block deletion'; end if;

  if exists (select from public.course_purchases where provider_payment_id = 'archive-sql-refund') then
    raise exception 'Refunded purchase rows should be removed with the course';
  end if;

  if not exists (
    select from public.admin_delete_unused_course('16540000-0000-4000-8000-0000000000ff', 'Gone')
    where outcome = 'missing'
  ) then raise exception 'Unknown course must report missing'; end if;
end;
$$;

set local role authenticated;
do $$
declare
  enrolled_id uuid := '16540000-0000-4000-8000-000000000011';
  purchased_id uuid := '16540000-0000-4000-8000-000000000012';
begin
  if has_function_privilege('public.admin_delete_unused_course(uuid, text)', 'execute')
      or has_function_privilege('public.admin_course_usage(uuid[])', 'execute') then
    raise exception 'Course admin RPCs must be service-only';
  end if;

  perform set_config('request.jwt.claim.sub', '16540000-0000-4000-8000-000000000001', true);
  if not exists (select id from public.courses where id = enrolled_id)
      or not exists (select from public.course_content where course_id = enrolled_id) then
    raise exception 'Enrolled student must retain access to archived metadata and content';
  end if;

  update public.course_enrollments set completed_at = now() where course_id = enrolled_id;
  if not found then raise exception 'Enrolled student must be able to complete an archived course'; end if;

  perform set_config('request.jwt.claim.sub', '16540000-0000-4000-8000-000000000002', true);
  if not exists (select id from public.courses where id = purchased_id)
      or not exists (select from public.course_content where course_id = purchased_id) then
    raise exception 'Paid purchaser must retain access to archived metadata and content';
  end if;

  perform set_config('request.jwt.claim.sub', '16540000-0000-4000-8000-000000000003', true);
  if exists (select id from public.courses where id in (enrolled_id, purchased_id))
      or exists (select from public.course_content where course_id in (enrolled_id, purchased_id)) then
    raise exception 'Unenrolled students must not see archived metadata or content';
  end if;

  begin
    insert into public.course_enrollments (user_id, course_id)
    values ('16540000-0000-4000-8000-000000000003', enrolled_id);
    raise exception 'Unenrolled students must not claim access to archived courses';
  exception when insufficient_privilege then
    null;
  end;
end;
$$;

rollback;
