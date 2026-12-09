-- SIG-1665: public display name for course comments and leaderboard.
begin;

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql
as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', case when user_id is null then '{}' else jsonb_build_object('sub', user_id)::text end, true);
  perform set_config('request.jwt.claim.sub', coalesce(user_id, ''), true);
end;
$$;

do $$
declare
  author_id text := '16650000-0000-4000-8000-000000000001';
  s1 text := '16650000-0000-4000-8000-000000000002';
  s2 text := '16650000-0000-4000-8000-000000000003';
  s3 text := '16650000-0000-4000-8000-000000000004';
  course_id uuid := '16650000-0000-4000-8000-000000000101';
  c1_id uuid;
  c2_id uuid;
  priv_id uuid;
  rec record;
  n int;
  fn_sig text;
begin
  insert into auth.users (id, email) values
    (author_id::uuid, 'author-1665@example.com'),
    (s1::uuid, 's1-1665@example.com'),
    (s2::uuid, 's2-1665@example.com'),
    (s3::uuid, 's3-1665@example.com');

  insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
  values (
    course_id,
    'sig-1665-course',
    'SIG 1665 Course',
    '',
    'white',
    'openings',
    '[{"id":"ch1","title":"Ch 1","variations":[{"id":"l1","title":"Line 1","pgn":"1. e4 e5"}]}]'::jsonb,
    'free',
    'published',
    author_id::uuid
  );

  -- 1. public_profiles bounds & service_role writes
  insert into public.public_profiles (user_id, display_name) values
    (s1::uuid, 'GM Carlsen'),
    (author_id::uuid, 'Prof Ana');

  begin
    insert into public.public_profiles (user_id, display_name) values (s2::uuid, 'A');
    raise exception 'accepted 1-char display_name';
  exception when check_violation then null;
  end;

  begin
    insert into public.public_profiles (user_id, display_name) values (s2::uuid, repeat('x', 25));
    raise exception 'accepted 25-char display_name';
  exception when check_violation then null;
  end;

  -- 2. authenticated cannot read another user's public_profiles row, nor insert/update/delete
  perform pg_temp.as_role('authenticated', s1);
  select count(*) into n from public.public_profiles;
  if n <> 1 then
    raise exception 'public_profiles leaked another user row (got %)', n;
  end if;
  begin
    insert into public.public_profiles (user_id, display_name) values (s1::uuid, 'Hacked');
    raise exception 'authenticated inserted into public_profiles';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.public_profiles set display_name = 'Hacked' where user_id = s1::uuid;
    raise exception 'authenticated updated public_profiles';
  exception when insufficient_privilege then null;
  end;
  begin
    delete from public.public_profiles where user_id = s1::uuid;
    raise exception 'authenticated deleted public_profiles';
  exception when insufficient_privilege then null;
  end;
  reset role;

  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.public_profiles;
  if n <> 0 then
    raise exception 's2 saw another user public_profiles row';
  end if;

  -- Joining leaderboard without a public_profiles row is rejected by RLS.
  begin
    insert into public.course_leaderboard_members default values;
    raise exception 'joined leaderboard without a public_profiles row';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- 3. course_comments_list returns author_name, no user_id column, and RLS works
  insert into public.course_comments (course_id, variation_id, user_id, body)
  values (course_id, 'l1', s1::uuid, 'Public from s1')
  returning id into c1_id;

  insert into public.course_comments (course_id, variation_id, user_id, body)
  values (course_id, 'l1', author_id::uuid, 'Reply from author')
  returning id into c2_id;

  insert into public.course_comments (course_id, variation_id, user_id, body, is_private)
  values (course_id, 'l1', s1::uuid, 'Private note', true)
  returning id into priv_id;

  fn_sig := pg_get_function_result('public.course_comments_list(uuid, text)'::regprocedure);
  if fn_sig ~* '\muser_id\M' then
    raise exception 'course_comments_list exposes user_id in signature: %', fn_sig;
  end if;
  if fn_sig !~* '\mauthor_name\M' then
    raise exception 'course_comments_list missing author_name in signature: %', fn_sig;
  end if;

  perform pg_temp.as_role('authenticated', s2);
  select * into rec from public.course_comments_list(course_id, 'l1') where id = c1_id;
  if rec.author_name <> 'GM Carlsen' or rec.mine or rec.is_author then
    raise exception 'unexpected s1 comment row for s2: %', rec;
  end if;

  select * into rec from public.course_comments_list(course_id, 'l1') where id = c2_id;
  if rec.author_name <> 'Prof Ana' or not rec.is_author then
    raise exception 'unexpected author comment row for s2: %', rec;
  end if;

  select count(*) into n from public.course_comments_list(course_id, 'l1') where id = priv_id;
  if n <> 0 then
    raise exception 'private note leaked to s2';
  end if;

  -- 4. select user_id from course_comments fails for authenticated; report_course_comment still works
  begin
    execute 'select user_id from public.course_comments limit 1';
    raise exception 'authenticated could select user_id from course_comments';
  exception when insufficient_privilege then null;
  end;

  select count(*) into n from public.course_comments where id = c1_id;
  if n <> 1 then
    raise exception 'course_comments_select RLS broke after revoking user_id';
  end if;

  perform public.report_course_comment(c1_id);
  select count(*) into n from public.course_comments_list(course_id, 'l1') where id = c1_id and reported;
  if n <> 1 then
    raise exception 'report_course_comment did not mark comment as reported';
  end if;
  reset role;

  -- 5. Updating public_profiles updates both comments and leaderboard at read time
  insert into public.course_move_progress (user_id, course_key, data)
  values (
    s1::uuid,
    course_id::text,
    '{"lines":{"l1":["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4"]},"moves":{"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4":{"reviewLevel":2,"lastReviewedAt":"2026-12-01T00:00:00Z"}}}'::jsonb
  );

  perform pg_temp.as_role('authenticated', s1);
  insert into public.course_leaderboard_members default values;
  reset role;

  update public.public_profiles set display_name = 'Magnus C' where user_id = s1::uuid;

  perform pg_temp.as_role('authenticated', s2);
  select * into rec from public.course_comments_list(course_id, 'l1') where id = c1_id;
  if rec.author_name <> 'Magnus C' then
    raise exception 'updated display_name not reflected in comments: %', rec.author_name;
  end if;

  select * into rec from public.course_leaderboard(course_id, null, 'all') limit 1;
  if rec.nickname <> 'Magnus C' or rec.points <> 3 then
    raise exception 'updated display_name not reflected in leaderboard: %', rec;
  end if;
  reset role;

  -- 6. course_leaderboard_members no longer has nickname column
  if exists (
    select 1 from information_schema.columns
    where table_schema = 'public'
      and table_name = 'course_leaderboard_members'
      and column_name = 'nickname'
  ) then
    raise exception 'course_leaderboard_members.nickname column was not dropped';
  end if;
end;
$$;

rollback;
