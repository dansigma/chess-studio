-- SIG-1660: cheap anti-spam rules for course line comments — rate limit,
-- link allowlist (without false-positives on chess notation), and auto-hide
-- after 3 distinct student reports.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/course_comment_rules.sql
-- Everything is rolled back at the end.

begin;

insert into auth.users (id)
values
  ('16600000-0000-4000-8000-000000000001'), -- admin
  ('16600000-0000-4000-8000-000000000002'), -- author
  ('16600000-0000-4000-8000-000000000003'), -- student 1 (rate limit + links)
  ('16600000-0000-4000-8000-000000000004'), -- student 2 (reports + notation)
  ('16600000-0000-4000-8000-000000000005'), -- student 3 (reporter)
  ('16600000-0000-4000-8000-000000000006'); -- student 4 (reporter)

insert into public.profiles (id, role)
values
  ('16600000-0000-4000-8000-000000000001', 'admin'),
  ('16600000-0000-4000-8000-000000000002', 'student'),
  ('16600000-0000-4000-8000-000000000003', 'student'),
  ('16600000-0000-4000-8000-000000000004', 'student'),
  ('16600000-0000-4000-8000-000000000005', 'student'),
  ('16600000-0000-4000-8000-000000000006', 'student')
on conflict (id) do update set role = excluded.role;

insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
values (
  '16600000-0000-4000-8000-000000000101', 'sig-1660-course', 'Rules', '', 'white', 'openings',
  '[{"id":"ch1","title":"One","variations":[{"id":"l1","title":"Line 1","pgn":"1. e4 e5"}]}]',
  'free', 'published', '16600000-0000-4000-8000-000000000002'
);

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', case when user_id is null then '{}' else jsonb_build_object('sub', user_id)::text end, true);
end;
$$;

do $$
declare
  course_id uuid := '16600000-0000-4000-8000-000000000101';
  admin_id text := '16600000-0000-4000-8000-000000000001';
  s1 text := '16600000-0000-4000-8000-000000000003';
  s2 text := '16600000-0000-4000-8000-000000000004';
  s3 text := '16600000-0000-4000-8000-000000000005';
  s4 text := '16600000-0000-4000-8000-000000000006';
  target_id uuid;
  v_hidden boolean;
  v_reason text;
  v_hidden_at timestamptz;
  n integer;
  i integer;
  good_body text;
  bad_body text;
begin
  -- -------------------------------------------------------- 1. rate limit
  -- 10 comments (mix of public and private notes) succeed; the 11th fails.
  set local role service_role;
  for i in 1..10 loop
    insert into public.course_comments (course_id, variation_id, user_id, body, is_private)
    values (course_id, 'l1', s1::uuid, format('Comment %s', i), (i % 2 = 0));
  end loop;

  begin
    insert into public.course_comments (course_id, variation_id, user_id, body)
    values (course_id, 'l1', s1::uuid, 'Eleventh comment');
    raise exception '11th comment in an hour was allowed';
  exception when raise_exception then
    if sqlerrm <> 'rate_limited' then
      raise exception 'expected rate_limited, got: % (%)', sqlerrm, sqlstate;
    end if;
  end;
  reset role;

  -- -------------------------------------------------- 2. chess notation
  set local role service_role;
  foreach good_body in array array[
    'e4',
    'Nf3',
    '1.e4 e5',
    'O-O',
    'Bxf7+',
    'a1.h8',
    '1...c5 2.Nf3+ O-O-O!',
    'Why not 1.e4 e5 2.Nf3 Nc6 (Bxf7+ beats O-O)?',
    'https://xadrez.digital/cursos/aberturas',
    'https://www.lichess.org/training/123',
    'HTTP://PT.CHESS.COM/play',
    'See fide.com/ratings and youtu.be/dQw4w9WgXcQ',
    'https://www.youtube.com/watch?v=abc',
    'Gostei muito.Obrigado pelo curso',
    'Ótima linha.Valeu professor'
  ] loop
    insert into public.course_comments (course_id, variation_id, user_id, body)
    values (course_id, 'l1', s2::uuid, good_body);
    -- Delete right away so these cases don't trip the 10-per-hour limit.
    delete from public.course_comments where body = good_body;
  end loop;
  reset role;

  -- --------------------------------------------------- 3. link allowlist
  set local role service_role;
  foreach bad_body in array array[
    'https://evil.com/spam',
    'http://127.0.0.1/admin',
    'Check foo.com/bar',
    'Visit www.foo.net today',
    'Fake evil-lichess.org',
    'Subdomain trick lichess.org.evil.com',
    'Good https://lichess.org and bad evil.org',
    'Entra no grupo t.me/xadrezvip',
    'Link curto bit.ly/abc'
  ] loop
    begin
      insert into public.course_comments (course_id, variation_id, user_id, body)
      values (course_id, 'l1', s3::uuid, bad_body);
      raise exception 'disallowed link was accepted: %', bad_body;
    exception when raise_exception then
      if sqlerrm <> 'links_not_allowed' then
        raise exception 'expected links_not_allowed for %, got: % (%)', bad_body, sqlerrm, sqlstate;
      end if;
    end;
  end loop;

  -- Target comment for report threshold tests.
  insert into public.course_comments (course_id, variation_id, user_id, body)
  values (course_id, 'l1', s3::uuid, 'Reportable comment')
  returning id into target_id;
  reset role;

  -- ----------------------------------------- 4. 3 distinct reports hide
  -- 2 reports do NOT hide.
  perform pg_temp.as_role('authenticated', s1);
  perform public.report_course_comment(target_id);
  reset role;

  perform pg_temp.as_role('authenticated', s2);
  perform public.report_course_comment(target_id);
  reset role;

  select hidden, hidden_reason into v_hidden, v_reason
  from public.course_comments where id = target_id;
  if v_hidden or v_reason is not null then
    raise exception '2 reports hid comment (hidden=%, reason=%)', v_hidden, v_reason;
  end if;

  -- 3rd distinct report hides immediately with hidden_reason = 'reports'.
  perform pg_temp.as_role('authenticated', s4);
  perform public.report_course_comment(target_id);
  reset role;

  select hidden, hidden_reason, hidden_at into v_hidden, v_reason, v_hidden_at
  from public.course_comments where id = target_id;
  if not v_hidden or v_reason <> 'reports' or v_hidden_at is null then
    raise exception '3 reports did not auto-hide properly (hidden=%, reason=%, hidden_at=%)',
      v_hidden, v_reason, v_hidden_at;
  end if;

  -- Hidden comment disappears for students (peers and writer).
  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.course_comments where id = target_id;
  if n <> 0 then raise exception 'auto-hidden comment still visible to peer'; end if;
  reset role;

  perform pg_temp.as_role('authenticated', s3);
  select count(*) into n from public.course_comments where id = target_id;
  if n <> 0 then raise exception 'auto-hidden comment still visible to writer'; end if;
  reset role;

  -- Admin still sees it, can restore it (clears hidden & hidden_reason), and
  -- can hide it again (sets hidden_reason = 'admin').
  perform pg_temp.as_role('authenticated', admin_id);
  select count(*) into n from public.course_comments where id = target_id;
  if n <> 1 then raise exception 'admin cannot see auto-hidden comment'; end if;

  perform public.moderate_course_comment(target_id, false);
  reset role;

  select hidden, hidden_reason, hidden_at into v_hidden, v_reason, v_hidden_at
  from public.course_comments where id = target_id;
  if v_hidden or v_reason is not null or v_hidden_at is not null then
    raise exception 'restore did not clear hidden state (hidden=%, reason=%, hidden_at=%)',
      v_hidden, v_reason, v_hidden_at;
  end if;

  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.course_comments where id = target_id;
  if n <> 1 then raise exception 'restored comment not visible to peer'; end if;
  reset role;

  perform pg_temp.as_role('authenticated', admin_id);
  perform public.moderate_course_comment(target_id, true);
  reset role;

  select hidden, hidden_reason into v_hidden, v_reason
  from public.course_comments where id = target_id;
  if not v_hidden or v_reason <> 'admin' then
    raise exception 'admin hide did not set hidden_reason=admin (hidden=%, reason=%)',
      v_hidden, v_reason;
  end if;
end;
$$;

rollback;
