-- SIG-1120: column-grant test for courses.chapters.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/courses_column_grants.sql
-- Everything is rolled back at the end, so the test is side-effect free.
-- Each denied case must raise insufficient_privilege; a missing denial
-- (or a missing grant on a public column) fails the script loudly.
--
-- Requires the gate + revocation migrations:
-- 20261021290000_course_content_gate.sql, 20261021300000_courses_hide_chapters.sql,
-- 20261115000000_course_catalog_fields.sql, 20261207130000_course_review_hash.sql.

begin;

-- Fixture: one published course with content (trigger syncs outline and
-- course_content from chapters on insert).
insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status)
values (
  '30000000-0000-0000-0000-000000000001', 'grant-check', 'Grants', '', 'white', 'openings',
  '[{"id":"ch1","title":"Chapter","videoUrl":"https://example.com/lesson.mp4","description":"Secret chapter notes","variations":[{"id":"v1","title":"Line","pgn":"1. e4 e5"}]}]',
  'free', 'published'
);

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  if user_id is not null then
    perform set_config('request.jwt.claims', jsonb_build_object('sub', user_id)::text, true);
  else
    perform set_config('request.jwt.claims', '{}', true);
  end if;
end;
$$;

do $$
declare
  chapters_denied boolean;
  grant_cols text[] := array[
    'id', 'slug', 'title', 'summary', 'color', 'theme', 'cover_url',
    'video_url', 'published_at', 'status', 'review_note', 'access_tier',
    'price_cents', 'currency', 'author_display_name', 'outline',
    'created_by', 'updated_at',
    -- SIG-1349: catalog fit columns.
    'level', 'elo_min', 'elo_max', 'language', 'duration_minutes',
    'elo_best_min', 'elo_best_max', 'author_title', 'author_rating', 'author_photo_url', 'stats'
  ];
  col text;
  current_role_name text;
  row_count integer;
  denied_via_star boolean;
begin
  -- anon: chapters denied, every other column readable, select * denied.
  perform pg_temp.as_role('anon', null);
  begin
    perform c.chapters from public.courses c where c.slug = 'grant-check';
    raise exception 'anon chapters read was allowed';
  exception
    when insufficient_privilege then
      raise notice 'grant check ok: anon chapters denied';
  end;
  foreach col in array grant_cols loop
    execute format('select count(*) from public.courses where slug = %L', 'grant-check') into row_count;
    if row_count < 1 then
      raise exception 'anon cannot read published row (col %)', col;
    end if;
    execute format('select %I from public.courses where slug = %L limit 1', col, 'grant-check');
  end loop;
  raise notice 'grant check ok: anon reads the other columns';
  begin
    perform * from public.courses where slug = 'grant-check';
    raise exception 'anon select * was allowed';
  exception
    when insufficient_privilege then
      denied_via_star := true;
      raise notice 'grant check ok: anon select * denied';
  end;

  -- authenticated: same split.
  perform pg_temp.as_role('authenticated', '40000000-0000-0000-0000-000000000001');
  begin
    perform c.chapters from public.courses c where c.slug = 'grant-check';
    raise exception 'authenticated chapters read was allowed';
  exception
    when insufficient_privilege then
      raise notice 'grant check ok: authenticated chapters denied';
  end;
  foreach col in array grant_cols loop
    execute format('select %I from public.courses where slug = %L limit 1', col, 'grant-check');
  end loop;
  raise notice 'grant check ok: authenticated reads the other columns';

  -- SIG-1691: review_hash is service-role only — neither role may read or
  -- write it (writes would let a client forge the reviewed fingerprint).
  for current_role_name in select unnest(array['anon', 'authenticated']) loop
    perform pg_temp.as_role(
      current_role_name,
      case when current_role_name = 'authenticated' then '40000000-0000-0000-0000-000000000001' else null end
    );
    begin
      perform c.review_hash from public.courses c where c.slug = 'grant-check';
      raise exception '% review_hash read was allowed', current_role_name;
    exception
      when insufficient_privilege then
        raise notice 'grant check ok: % review_hash denied', current_role_name;
    end;
    begin
      execute $q$update public.courses set review_hash = 'forged' where slug = 'grant-check'$q$;
    exception
      when insufficient_privilege then
        raise notice 'grant check ok: % review_hash write denied at grant layer', current_role_name;
    end;
    -- The courses write posture (SIG-1120): session roles hold table-level
    -- write grants but no write policy exists, so the update above must
    -- have changed nothing even if it did not raise.
    perform pg_temp.as_role('postgres', null);
    if exists (select 1 from public.courses where slug = 'grant-check' and review_hash is not null) then
      raise exception '% review_hash write took effect', current_role_name;
    end if;
    raise notice 'grant check ok: % review_hash write did not take effect', current_role_name;
  end loop;

  -- Outline carries no move text: the public static payload is titles only.
  perform pg_temp.as_role('anon', null);
  if exists (
    select 1 from public.courses
    where slug = 'grant-check' and outline::text ~ '[1-9]\.\s*[a-hNBRQKO]'
  ) then
    raise exception 'outline leaks move text';
  end if;
  raise notice 'grant check ok: outline has no move text';

  -- SIG-1350: outline flags video chapters but never carries the link or
  -- the description.
  if not exists (
    select 1 from public.courses
    where slug = 'grant-check' and outline -> 0 -> 'hasVideo' = 'true'::jsonb
  ) then
    raise exception 'outline missing hasVideo';
  end if;
  if exists (
    select 1 from public.courses
    where slug = 'grant-check'
      and (outline::text like '%lesson.mp4%' or outline::text like '%Secret chapter notes%' or outline::text like '%videoUrl%')
  ) then
    raise exception 'outline leaks chapter video link or description';
  end if;
  raise notice 'grant check ok: outline exposes hasVideo only';

  -- course_content still gates full chapters: anon sees the free row
  -- through can_access_course.
  if not exists (select 1 from public.course_content where course_id = '30000000-0000-0000-0000-000000000001') then
    raise exception 'course_content backfill missing';
  end if;
  raise notice 'grant check ok: course_content backfilled';

  -- SIG-1349: the fixture omits the new columns, so defaults must apply.
  perform pg_temp.as_role('anon', null);
  if not exists (
    select 1 from public.courses
    where slug = 'grant-check' and level = 'beginner' and language = 'pt-br'
      and elo_min is null and elo_max is null and duration_minutes is null
  ) then
    raise exception 'catalog field defaults are wrong';
  end if;
  raise notice 'grant check ok: catalog field defaults';
end;
$$;

reset role;

rollback;
