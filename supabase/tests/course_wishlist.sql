-- SIG-1796: course_wishlist own-row RLS, published-only inserts, grants,
-- and FK cascades (course delete, account delete).
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/course_wishlist.sql
-- Everything is rolled back at the end, so the test is side-effect free.

begin;

insert into auth.users (id) values
  ('17960000-0000-4000-8000-000000000001'),
  ('17960000-0000-4000-8000-000000000002');

insert into public.courses (id, slug, title, status, color) values
  ('17960000-0000-4000-8000-000000000101', 'sig-1796-published', 'Published', 'published', 'white'),
  ('17960000-0000-4000-8000-000000000102', 'sig-1796-draft', 'Draft', 'draft', 'white'),
  ('17960000-0000-4000-8000-000000000103', 'sig-1796-removed', 'Removed', 'published', 'white');

-- A saves two published courses; only own rows are readable/writable.
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"17960000-0000-4000-8000-000000000001"}', true);

insert into public.course_wishlist (user_id, course_id) values
  ('17960000-0000-4000-8000-000000000001', '17960000-0000-4000-8000-000000000101'),
  ('17960000-0000-4000-8000-000000000001', '17960000-0000-4000-8000-000000000103');

do $$
begin
  if (select count(*) from public.course_wishlist) <> 2 then
    raise exception 'A should read exactly their own two saved courses';
  end if;
  begin
    insert into public.course_wishlist (user_id, course_id)
    values ('17960000-0000-4000-8000-000000000002', '17960000-0000-4000-8000-000000000101');
    raise exception 'A saved a course under B''s user id';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.course_wishlist (user_id, course_id)
    values ('17960000-0000-4000-8000-000000000001', '17960000-0000-4000-8000-000000000102');
    raise exception 'A saved a draft course';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.course_wishlist (user_id, course_id)
    values ('17960000-0000-4000-8000-000000000001', '17960000-0000-4000-8000-000000000101');
    raise exception 'duplicate save was accepted';
  exception when unique_violation then null;
  end;
end;
$$;

-- B sees none of A's rows and cannot delete them; B's own save works.
select set_config('request.jwt.claims', '{"sub":"17960000-0000-4000-8000-000000000002"}', true);

do $$
begin
  if exists (select 1 from public.course_wishlist) then
    raise exception 'B can read A''s wishlist rows';
  end if;
  delete from public.course_wishlist
  where user_id = '17960000-0000-4000-8000-000000000001';
  if found then
    raise exception 'B deleted A''s wishlist rows';
  end if;
end;
$$;

insert into public.course_wishlist (user_id, course_id)
values ('17960000-0000-4000-8000-000000000002', '17960000-0000-4000-8000-000000000101');

-- A unsaves the removed-to-be course (own-row delete path).
select set_config('request.jwt.claims', '{"sub":"17960000-0000-4000-8000-000000000001"}', true);
delete from public.course_wishlist
where user_id = '17960000-0000-4000-8000-000000000001'
  and course_id = '17960000-0000-4000-8000-000000000103';

do $$
begin
  if (select count(*) from public.course_wishlist) <> 1 then
    raise exception 'A''s own-row delete did not remove exactly the unsaved course';
  end if;
end;
$$;

-- Re-save it, so the course-deletion cascade below has a row to take away.
insert into public.course_wishlist (user_id, course_id)
values ('17960000-0000-4000-8000-000000000001', '17960000-0000-4000-8000-000000000103');

-- Anon has no grant at all: guest saves stay in localStorage, never in SQL.
set local role anon;
select set_config('request.jwt.claims', '{}', true);

do $$
begin
  begin
    perform 1 from public.course_wishlist;
    raise exception 'Anonymous direct read of the wishlist was allowed';
  exception when insufficient_privilege then null;
  end;
end;
$$;

reset role;

-- Course deletion cascades its wishlist rows away (as service/superuser).
delete from public.courses where id = '17960000-0000-4000-8000-000000000103';

do $$
begin
  if exists (
    select 1 from public.course_wishlist
    where course_id = '17960000-0000-4000-8000-000000000103'
  ) then
    raise exception 'Wishlist rows survived deletion of their course';
  end if;
end;
$$;

-- Account deletion cascades the user's wishlist rows away.
delete from auth.users where id = '17960000-0000-4000-8000-000000000001';

do $$
begin
  if exists (
    select 1 from public.course_wishlist
    where user_id = '17960000-0000-4000-8000-000000000001'
  ) then
    raise exception 'Wishlist rows survived deletion of their account';
  end if;
  if not exists (
    select 1 from public.course_wishlist
    where user_id = '17960000-0000-4000-8000-000000000002'
  ) then
    raise exception 'B''s wishlist rows were lost when A''s account was deleted';
  end if;
end;
$$;

rollback;
