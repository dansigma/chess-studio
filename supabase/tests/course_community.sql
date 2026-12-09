-- SIG-1648: course community — comments, reports, moderation, most-missed
-- moves (k-anonymity threshold) and the opt-in leaderboard.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/course_community.sql
-- Everything is rolled back at the end. A wrong result raises and fails the
-- script loudly.

begin;

insert into auth.users (id)
values
  ('16480000-0000-4000-8000-000000000001'), -- admin
  ('16480000-0000-4000-8000-000000000002'), -- owner (author)
  ('16480000-0000-4000-8000-000000000003'), -- student 1
  ('16480000-0000-4000-8000-000000000004'), -- student 2
  ('16480000-0000-4000-8000-000000000005'), -- student 3
  ('16480000-0000-4000-8000-000000000006'), -- student 4 (hostile progress JSON)
  ('16480000-0000-4000-8000-000000000007'); -- co-author

insert into public.profiles (id, role)
values
  ('16480000-0000-4000-8000-000000000001', 'admin'),
  ('16480000-0000-4000-8000-000000000002', 'student'),
  ('16480000-0000-4000-8000-000000000003', 'student'),
  ('16480000-0000-4000-8000-000000000004', 'student'),
  ('16480000-0000-4000-8000-000000000005', 'student'),
  ('16480000-0000-4000-8000-000000000006', 'student'),
  ('16480000-0000-4000-8000-000000000007', 'student')
on conflict (id) do update set role = excluded.role;

insert into public.courses (id, slug, title, summary, color, theme, chapters, access_tier, status, created_by)
values
  ('16480000-0000-4000-8000-000000000101', 'sig-1648-free', 'Free', '', 'white', 'openings',
   '[{"id":"ch1","title":"One","variations":[{"id":"l1","title":"Line 1","pgn":"1. e4 e5 2. Nf3 Nc6 3. Bb5 a6"},{"id":"l2","title":"Line 2","pgn":"1. d4 d5"}]},
     {"id":"ch2","title":"Two","variations":[{"id":"l3","title":"Line 3","pgn":"1. c4 c5"}]}]',
   'free', 'published', '16480000-0000-4000-8000-000000000002'),
  ('16480000-0000-4000-8000-000000000102', 'sig-1648-premium', 'Premium', '', 'white', 'openings',
   '[{"id":"ch1","title":"One","variations":[{"id":"p1","title":"Line","pgn":"1. e4 e5"}]}]',
   'premium', 'published', '16480000-0000-4000-8000-000000000002');

insert into public.course_members (course_id, user_id, role)
values ('16480000-0000-4000-8000-000000000101', '16480000-0000-4000-8000-000000000007', 'coauthor');

-- Per-move progress, keyed by the real student-move keys of the lines
-- above (SIG-1732: `<fenKey before the move>:<uci>`). The e4 key is missed
-- by students 1-3 (3 students: reported), the Nf3 key by students 1-2 only
-- (below the threshold: never reported). Student 4 writes hostile JSON
-- plus forged keys at review level 10, which must neither break the
-- aggregates nor score on the leaderboard.
insert into public.course_move_progress (user_id, course_key, data)
values
  ('16480000-0000-4000-8000-000000000003', '16480000-0000-4000-8000-000000000101',
   '{"lines":{"l1":["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4","rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -:g1f3"],"l3":["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:c2c4"]},"moves":{"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4":{"reviewLevel":2,"mistakeCount":2,"lastReviewedAt":"2020-01-01T00:00:00Z"},"rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -:g1f3":{"reviewLevel":0,"mistakeCount":5,"lastReviewedAt":null},"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:c2c4":{"reviewLevel":1,"mistakeCount":0,"lastReviewedAt":null}}}'),
  ('16480000-0000-4000-8000-000000000004', '16480000-0000-4000-8000-000000000101',
   '{"lines":{"l1":["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4","rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -:g1f3"]},"moves":{"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4":{"reviewLevel":1,"mistakeCount":3,"lastReviewedAt":null},"rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -:g1f3":{"reviewLevel":0,"mistakeCount":1,"lastReviewedAt":null}}}'),
  ('16480000-0000-4000-8000-000000000005', '16480000-0000-4000-8000-000000000101',
   '{"lines":{"l1":["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4"]},"moves":{"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4":{"reviewLevel":0,"mistakeCount":1,"lastReviewedAt":null}}}'),
  ('16480000-0000-4000-8000-000000000006', '16480000-0000-4000-8000-000000000101',
   '{"lines":{"l1":["injected-1","injected-2","rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e5"],"l2":["x",{"y":1}]},"moves":{"injected-1":{"reviewLevel":10,"mistakeCount":0,"lastReviewedAt":null},"injected-2":{"reviewLevel":10,"mistakeCount":0,"lastReviewedAt":null},"rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e5":{"reviewLevel":10,"mistakeCount":0,"lastReviewedAt":null},"x":{"reviewLevel":"many","mistakeCount":"lots","lastReviewedAt":"not a date"},"[object Object]":5}}');

create or replace function pg_temp.as_role(role_name text, user_id text) returns void
language plpgsql as $$
begin
  execute format('set local role %I', role_name);
  perform set_config('request.jwt.claims', case when user_id is null then '{}' else jsonb_build_object('sub', user_id)::text end, true);
end;
$$;

do $$
declare
  free_id uuid := '16480000-0000-4000-8000-000000000101';
  premium_id uuid := '16480000-0000-4000-8000-000000000102';
  admin_id text := '16480000-0000-4000-8000-000000000001';
  owner_id text := '16480000-0000-4000-8000-000000000002';
  s1 text := '16480000-0000-4000-8000-000000000003';
  s2 text := '16480000-0000-4000-8000-000000000004';
  s3 text := '16480000-0000-4000-8000-000000000005';
  s4 text := '16480000-0000-4000-8000-000000000006';
  coauthor_id text := '16480000-0000-4000-8000-000000000007';
  public_id uuid;
  private_id uuid;
  n integer;
  rec record;
begin
  -- ----------------------------------------------------------- comments
  set local role service_role;
  insert into public.course_comments (course_id, variation_id, user_id, body)
  values (free_id, 'l1', s1::uuid, 'Why not Nf3 here?') returning id into public_id;
  insert into public.course_comments (course_id, variation_id, user_id, body, is_private)
  values (free_id, 'l1', s1::uuid, 'My private note', true) returning id into private_id;
  reset role;

  perform pg_temp.as_role('authenticated', s1);

  -- Cannot impersonate another writer, comment on a line that does not exist,
  -- or comment on a course without access.
  begin
    insert into public.course_comments (course_id, variation_id, body, user_id)
    values (free_id, 'l1', 'forged', s2::uuid);
    raise exception 'inserted a comment as another user';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.course_comments (course_id, variation_id, body)
    values (free_id, 'nope', 'ghost line');
    raise exception 'inserted a comment on a missing line';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.course_comments (course_id, variation_id, body)
    values (premium_id, 'p1', 'no access');
    raise exception 'inserted a comment without course access';
  exception when insufficient_privilege then null;
  end;
  -- hidden and is_private cannot be changed after the fact.
  begin
    update public.course_comments set hidden = true where id = public_id;
    raise exception 'writer changed the hidden flag';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.course_comments set is_private = true where id = public_id;
    raise exception 'writer changed is_private';
  exception when insufficient_privilege then null;
  end;
  -- SIG-1662: comments cannot be edited (an edit would skip moderation).
  begin
    update public.course_comments set body = 'Why not Nf3 here? (edited)' where id = public_id;
    raise exception 'writer edited a comment';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Student 2 sees the public comment, not the private note; the list never
  -- carries a user id.
  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.course_comments where id = private_id;
  if n <> 0 then raise exception 'private note visible to another student'; end if;
  select * into rec from public.course_comments_list(free_id, 'l1');
  if rec.id <> public_id or rec.mine or rec.is_author or rec.is_private then
    raise exception 'unexpected list row for a peer: %', rec;
  end if;
  select count(*) into n from public.course_comments_list(free_id, 'l1');
  if n <> 1 then raise exception 'peer sees % comments, expected 1', n; end if;
  -- Cannot edit or delete someone else's comment.
  begin
    update public.course_comments set body = 'hijack' where id = public_id;
    raise exception 'edited a comment of another user';
  exception when insufficient_privilege then null;
  end;
  delete from public.course_comments where id = public_id;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'deleted a comment of another user'; end if;
  reset role;

  -- Author and co-author comments are flagged for readers.
  set local role service_role;
  insert into public.course_comments (course_id, variation_id, user_id, body) values (free_id, 'l1', owner_id::uuid, 'Author reply');
  insert into public.course_comments (course_id, variation_id, user_id, body) values (free_id, 'l1', coauthor_id::uuid, 'Co-author reply');
  reset role;
  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.course_comments_list(free_id, 'l1') where is_author;
  if n <> 2 then raise exception 'expected 2 author-flagged comments, got %', n; end if;
  reset role;

  -- Reports: peers can report a public comment, not a private note or their own.
  perform pg_temp.as_role('authenticated', s2);
  perform public.report_course_comment(public_id);
  perform public.report_course_comment(public_id); -- idempotent
  begin
    perform public.report_course_comment(private_id);
    raise exception 'reported a private note';
  exception when insufficient_privilege then null;
  end;
  select count(*) into n from public.course_comment_reports;
  if n <> 1 then raise exception 'reporter sees % report rows, expected own 1', n; end if;
  reset role;
  perform pg_temp.as_role('authenticated', s3);
  select count(*) into n from public.course_comment_reports;
  if n <> 0 then raise exception 'non-reporter can read reports'; end if;
  reset role;
  perform pg_temp.as_role('authenticated', s1);
  begin
    perform public.report_course_comment(public_id);
    raise exception 'reported own comment';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- Admins see report counts, hide the comment; nobody else sees it any more.
  perform pg_temp.as_role('authenticated', admin_id);
  select count(*) into n from public.course_comment_reports;
  if n <> 1 then raise exception 'admin sees % reports', n; end if;
  select count(*) into n from public.course_comments where id = private_id;
  if n <> 0 then raise exception 'admin reads a private note'; end if;
  perform public.moderate_course_comment(public_id, true);
  select count(*) into n from public.course_comments_list(free_id, 'l1') where id = public_id and hidden;
  if n <> 1 then raise exception 'admin cannot see the hidden comment'; end if;
  reset role;
  perform pg_temp.as_role('authenticated', s2);
  select count(*) into n from public.course_comments where id = public_id;
  if n <> 0 then raise exception 'hidden comment visible to a peer'; end if;
  reset role;
  perform pg_temp.as_role('authenticated', s1);
  select count(*) into n from public.course_comments where id = public_id;
  if n <> 0 then raise exception 'hidden comment visible to its writer'; end if;
  begin
    perform public.moderate_course_comment(public_id, false);
    raise exception 'a student moderated a comment';
  exception when insufficient_privilege then null;
  end;
  -- The writer still reads their private note and can delete it.
  select count(*) into n from public.course_comments where id = private_id;
  if n <> 1 then raise exception 'writer lost their private note'; end if;
  delete from public.course_comments where id = private_id;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'writer could not delete the private note'; end if;
  reset role;

  -- Premium course without access: no comments, no aggregates.
  perform pg_temp.as_role('authenticated', s1);
  select count(*) into n from public.course_comments_list(premium_id, 'p1');
  if n <> 0 then raise exception 'comments listed without access'; end if;
  reset role;

  -- Anonymous callers cannot reach anything.
  perform pg_temp.as_role('anon', null);
  begin
    perform * from public.course_comments_list(free_id, 'l1');
    raise exception 'anon can list comments';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.course_missed_moves(free_id, 'l1');
    raise exception 'anon can read missed moves';
  exception when insufficient_privilege then null;
  end;
  begin
    perform * from public.course_leaderboard(free_id, null, 'all');
    raise exception 'anon can read the leaderboard';
  exception when insufficient_privilege then null;
  end;
  reset role;

  -- ------------------------------------------------------ missed moves
  perform pg_temp.as_role('authenticated', s3);
  select count(*) into n from public.course_missed_moves(free_id, 'l1');
  if n <> 1 then raise exception 'expected 1 reported move (threshold 3), got %', n; end if;
  select * into rec from public.course_missed_moves(free_id, 'l1');
  if rec.move_key <> 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4' or rec.students <> 3 or rec.mistakes <> 6 then
    raise exception 'unexpected aggregate: %', rec;
  end if;
  -- The result carries no user identifiers.
  if (select count(*) from jsonb_object_keys(to_jsonb(rec))) <> 3 then
    raise exception 'aggregate exposes extra columns';
  end if;
  select count(*) into n from public.course_missed_moves(free_id, 'l2');
  if n <> 0 then raise exception 'hostile JSON produced a row'; end if;
  select count(*) into n from public.course_missed_moves(premium_id, 'p1');
  if n <> 0 then raise exception 'aggregate leaked for a course without access'; end if;
  -- Students cannot read each other's progress rows directly.
  select count(*) into n from public.course_move_progress;
  if n <> 1 then raise exception 'progress rows leak across users'; end if;
  reset role;

  -- ------------------------------------------------------- leaderboard
  -- Opt-in only: nobody is listed until they join (with a public display name).
  insert into public.public_profiles (user_id, display_name) values
    (s1::uuid, 'Rook Fan'),
    (s2::uuid, 'Bishop Pair'),
    (s4::uuid, 'Hostile');
  begin
    insert into public.public_profiles (user_id, display_name) values (s3::uuid, 'x');
    raise exception 'accepted a one-char display_name';
  exception when check_violation then null;
  end;

  perform pg_temp.as_role('authenticated', s1);
  select count(*) into n from public.course_leaderboard(free_id, null, 'all');
  if n <> 0 then raise exception 'leaderboard lists non-members'; end if;
  insert into public.course_leaderboard_members default values;
  reset role;
  perform pg_temp.as_role('authenticated', s2);
  insert into public.course_leaderboard_members default values;
  select count(*) into n from public.course_leaderboard_members;
  if n <> 1 then raise exception 'members table leaks other students'; end if;
  reset role;
  perform pg_temp.as_role('authenticated', s4);
  insert into public.course_leaderboard_members default values;
  reset role;

  perform pg_temp.as_role('authenticated', s3); -- not a member, may still look
  -- All time, whole course: s1 = (1+2)+(1+0)+(1+1) = 6; s2 = (1+1)+(1+0) = 3.
  -- SIG-1732: s4's forged keys (invented strings at review level 10, plus a
  -- real start position with an invented move, all under the real line l1)
  -- add no points, so s4 is not ranked at all.
  select count(*) into n from public.course_leaderboard(free_id, null, 'all');
  if n <> 2 then raise exception 'expected 2 ranked members, got %', n; end if;
  if exists (select 1 from public.course_leaderboard(free_id, null, 'all') where nickname = 'Hostile') then
    raise exception 'forged keys scored points';
  end if;
  select * into rec from public.course_leaderboard(free_id, null, 'all') order by place limit 1;
  if rec.nickname <> 'Rook Fan' or rec.points <> 6 or rec.place <> 1 or rec.mine then
    raise exception 'unexpected leader: %', rec;
  end if;
  -- Chapter 2 holds line l3 only: just s1 has its c4 key.
  select count(*) into n from public.course_leaderboard(free_id, 'ch2', 'all');
  if n <> 1 then raise exception 'chapter board has % rows', n; end if;
  select * into rec from public.course_leaderboard(free_id, 'ch2', 'all');
  if rec.points <> 2 then raise exception 'unexpected chapter points: %', rec; end if;
  -- Weekly board: only s1's e4 key was reviewed (in 2020, so outside the window).
  select count(*) into n from public.course_leaderboard(free_id, null, 'week');
  if n <> 0 then raise exception 'stale reviews counted in the weekly board'; end if;
  begin
    perform * from public.course_leaderboard(free_id, null, 'forever');
    raise exception 'accepted an invalid period';
  exception when invalid_parameter_value then null;
  end;
  select count(*) into n from public.course_leaderboard(premium_id, null, 'all');
  if n <> 0 then raise exception 'leaderboard leaked without access'; end if;
  reset role;

  -- Opting out removes the student immediately.
  perform pg_temp.as_role('authenticated', s2);
  delete from public.course_leaderboard_members;
  reset role;
  perform pg_temp.as_role('authenticated', s3);
  if exists (select 1 from public.course_leaderboard(free_id, null, 'all') where nickname = 'Bishop Pair') then
    raise exception 'opted-out student still ranked';
  end if;
  reset role;

  -- SIG-1732: the replay derives a line's real keys exactly as the client
  -- computes them (castling rights after O-O, the en-passant field when an
  -- en-passant capture is legal).
  if private.course_line_move_keys('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 O-O', 'white')
      <> array[
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4',
        'rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -:g1f3',
        'r1bqkbnr/pppp1ppp/2n5/4p3/4P3/5N2/PPPP1PPP/RNBQKB1R w KQkq -:f1c4',
        'r1bqk1nr/pppp1ppp/2n5/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQK2R w KQkq -:e1g1',
        'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/5N2/PPPP1PPP/RNBQ1RK1 w kq -:d2d3'
      ]::text[] then
    raise exception 'replay keys mismatch for the castling line: %',
      private.course_line_move_keys('1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O Nf6 5. d3 O-O', 'white');
  end if;
  if private.course_line_move_keys('1. e4 a6 2. e5 d5 3. exd6', 'white')
      <> array[
        'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -:e2e4',
        'rnbqkbnr/1ppppppp/p7/8/4P3/8/PPPP1PPP/RNBQKBNR w KQkq -:e4e5',
        'rnbqkbnr/1pp1pppp/p7/3pP3/8/8/PPPP1PPP/RNBQKBNR w KQkq d6:e5d6'
      ]::text[] then
    raise exception 'replay keys mismatch for the en-passant line: %',
      private.course_line_move_keys('1. e4 a6 2. e5 d5 3. exd6', 'white');
  end if;
end;
$$;

-- Definer functions are pinned and not callable by anon.
do $$
begin
  if exists (
    select 1 from pg_proc p
    where p.pronamespace = 'public'::regnamespace
      and p.proname in ('course_missed_moves', 'course_leaderboard', 'moderate_course_comment',
        'course_has_line', 'is_course_author')
      and not exists (
        select 1 from unnest(coalesce(p.proconfig, '{}')) as setting where setting like 'search_path=%'
      )
  ) then
    raise exception 'a community definer function does not pin search_path';
  end if;
end;
$$;

rollback;
