-- SIG-1733: per-user row caps and per-row size caps on the user-owned tables.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/user_quotas.sql
-- Everything is rolled back at the end, so the test is side-effect free.
-- Each negative case must raise the typed token/constraint; a missing raise
-- fails the script loudly.

begin;

-- One user per section so a filled cap cannot leak into the next table.
insert into auth.users (id)
values
  ('17330000-0000-4000-8000-000000000001'), -- course_move_progress
  ('17330000-0000-4000-8000-000000000002'), -- ask_master_conversations
  ('17330000-0000-4000-8000-000000000003'), -- boards
  ('17330000-0000-4000-8000-000000000004'), -- course_progress
  ('17330000-0000-4000-8000-000000000005'), -- player_reports
  ('17330000-0000-4000-8000-000000000006'), -- user_folders
  ('17330000-0000-4000-8000-000000000007'); -- singletons (user_settings etc.)

create or replace function pg_temp.as_role(user_id text) returns void
language plpgsql as $$
begin
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', user_id)::text, true);
end;
$$;

-- ---------------------------------------------------------------------------
-- course_move_progress: course_key must name an existing course, and the
-- per-user row cap rejects the 1,001st row. A pre-existing row whose course
-- was removed (simulated by disabling the trigger for its insert) stays
-- readable and accepts data-only updates, but cannot take a new fake key.
insert into public.courses (id, slug, title, status, color, access_tier, theme, chapters)
values
  ('17330000-0000-4000-8000-000000000101', 'sig-1733-a', 'A', 'published', 'white', 'free', 'openings', '[]'),
  ('17330000-0000-4000-8000-000000000102', 'sig-1733-b', 'B', 'published', 'white', 'free', 'openings', '[]');

insert into public.courses (id, slug, title, status, color, access_tier, theme, chapters)
select
  ('17330000-0000-4000-8000-' || lpad(to_hex(2000 + g), 12, '0'))::uuid,
  'sig-1733-cap-' || g, 'Cap ' || g, 'published', 'white', 'free', 'openings', '[]'
from generate_series(1, 1000) g;

alter table public.course_move_progress disable trigger course_move_progress_course_key_exists;
insert into public.course_move_progress (user_id, course_key, data)
values ('17330000-0000-4000-8000-000000000001', 'removed-course', '{"legacy":true}');
alter table public.course_move_progress enable trigger course_move_progress_course_key_exists;

update public.course_move_progress
  set data = '{"legacy":"data-only update ok"}'
  where user_id = '17330000-0000-4000-8000-000000000001' and course_key = 'removed-course';

do $$
begin
  update public.course_move_progress
    set course_key = 'another-fake-key'
    where user_id = '17330000-0000-4000-8000-000000000001' and course_key = 'removed-course';
  raise exception 'legacy case failed: fake course_key update was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'course_key_unknown' then raise; end if;
    raise notice 'course_move_progress legacy ok: fake course_key change raised course_key_unknown';
end;
$$;

select pg_temp.as_role('17330000-0000-4000-8000-000000000001');

insert into public.course_move_progress (user_id, course_key, data)
values
  ((select auth.uid()), '17330000-0000-4000-8000-000000000101', '{}'),
  ((select auth.uid()), '17330000-0000-4000-8000-000000000102', '{}');

do $$
begin
  insert into public.course_move_progress (user_id, course_key, data)
  values ((select auth.uid()), '17330000-0000-4000-8000-00000000ffff', '{}');
  raise exception 'case failed: unknown course uuid was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'course_key_unknown' then raise; end if;
    raise notice 'course_move_progress ok: unknown course uuid raised course_key_unknown';
end;
$$;

do $$
begin
  insert into public.course_move_progress (user_id, course_key, data)
  values ((select auth.uid()), 'not-a-course', '{}');
  raise exception 'case failed: non-uuid course_key was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'course_key_unknown' then raise; end if;
    raise notice 'course_move_progress ok: non-uuid course_key raised course_key_unknown';
end;
$$;

-- Fill to the 1,000-row cap (3 rows exist: 2 valid + 1 legacy), then reject.
insert into public.course_move_progress (user_id, course_key, data)
select (select auth.uid()), id::text, '{}'::jsonb
from public.courses
where slug like 'sig-1733-cap-%'
order by slug
limit 997;

do $$
begin
  insert into public.course_move_progress (user_id, course_key, data)
  select (select auth.uid()), id::text, '{}'::jsonb
  from public.courses
  where slug like 'sig-1733-cap-%' and not exists (
    select 1 from public.course_move_progress p
    where p.user_id = (select auth.uid()) and p.course_key = courses.id::text
  )
  limit 1;
  raise exception 'case failed: 1,001st course_move_progress row was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'quota_course_move_progress' then raise; end if;
    raise notice 'course_move_progress ok: 1,001st row raised quota_course_move_progress';
end;
$$;

reset role;

-- ---------------------------------------------------------------------------
-- ask_master_conversations: messages size cap on direct writes and on the
-- SIG-1725 RPC append paths; row cap rejects new conversations but appends
-- to existing ones (including the insert-on-conflict RPCs) still work.
select pg_temp.as_role('17330000-0000-4000-8000-000000000002');

insert into public.ask_master_conversations (id, user_id, position_key, fen, messages, model)
values (
  '17330000-0000-4000-8000-000000000201', (select auth.uid()), '123', 'fen',
  '[{"role":"user","text":"hi"}]'::jsonb, 'model'
);

do $$
begin
  insert into public.ask_master_conversations (id, user_id, position_key, fen, messages, model)
  values (
    '17330000-0000-4000-8000-000000000202', (select auth.uid()), '123', 'fen',
    jsonb_build_array(jsonb_build_object('role', 'user', 'text',
      (select string_agg(md5(g::text), '') from generate_series(1, 12000) g))),
    'model'
  );
  raise exception 'case failed: oversize messages insert was accepted';
exception
  when check_violation then
    if sqlerrm not like '%ask_master_conversations_row_size%' then raise; end if;
    raise notice 'ask_master_conversations ok: oversize messages raised the size check';
end;
$$;

do $$
begin
  perform public.save_ask_master_answer(
    '17330000-0000-4000-8000-000000000201', 'hi',
    (select string_agg(md5(g::text), '') from generate_series(1, 12000) g), 'model');
  raise exception 'case failed: oversize answer append was accepted';
exception
  when check_violation then
    if sqlerrm not like '%ask_master_conversations_row_size%' then raise; end if;
    raise notice 'ask_master_conversations ok: oversize RPC answer append raised the size check';
end;
$$;

do $$
begin
  perform public.save_ask_master_question(
    '17330000-0000-4000-8000-000000000203', '123', 'fen', null,
    (select string_agg(md5(g::text), '') from generate_series(1, 12000) g), 'model');
  raise exception 'case failed: oversize question RPC insert was accepted';
exception
  when check_violation then
    if sqlerrm not like '%ask_master_conversations_row_size%' then raise; end if;
    raise notice 'ask_master_conversations ok: oversize RPC question raised the size check';
end;
$$;

-- The split-turn RPCs still work within the caps (SIG-1725 paths).
select public.save_ask_master_conversation_turn(
  '17330000-0000-4000-8000-000000000204', '123', 'fen', null, 'q', 'a', 'model');
select public.save_ask_master_question(
  '17330000-0000-4000-8000-000000000204', '123', 'fen', null, 'q2', 'model');

-- Fill to the 1,000-conversation cap, then reject new rows but not appends.
insert into public.ask_master_conversations (id, user_id, position_key, fen, messages, model)
select gen_random_uuid(), (select auth.uid()), '123', 'fen', '[]'::jsonb, 'model'
from generate_series(1, 1000 - (select count(*) from public.ask_master_conversations where user_id = (select auth.uid())));

do $$
begin
  insert into public.ask_master_conversations (id, user_id, position_key, fen, messages, model)
  values (gen_random_uuid(), (select auth.uid()), '123', 'fen', '[]'::jsonb, 'model');
  raise exception 'case failed: 1,001st conversation was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'quota_ask_master_conversations' then raise; end if;
    raise notice 'ask_master_conversations ok: 1,001st row raised quota_ask_master_conversations';
end;
$$;

do $$
declare
  appended boolean;
begin
  appended := public.save_ask_master_answer(
    '17330000-0000-4000-8000-000000000201', 'hi', 'the answer', 'model');
  if not appended then
    raise exception 'case failed: answer append at the row cap did not append';
  end if;
  raise notice 'ask_master_conversations ok: answer append at the row cap still works';
end;
$$;

reset role;

-- ---------------------------------------------------------------------------
-- boards: title/path size caps, then the 1,000-row cap.
select pg_temp.as_role('17330000-0000-4000-8000-000000000003');

do $$
begin
  insert into public.boards (user_id, title, pgn)
  values ((select auth.uid()), repeat('x', 1001), '');
  raise exception 'case failed: oversize board title was accepted';
exception
  when check_violation then
    if sqlerrm not like '%boards_row_size%' then raise; end if;
    raise notice 'boards ok: oversize title raised boards_row_size';
end;
$$;

do $$
begin
  insert into public.boards (user_id, title, pgn, current_node_path)
  values ((select auth.uid()), 'B', '',
    (select array_agg(g) from generate_series(1, 100000) g));
  raise exception 'case failed: oversize board path was accepted';
exception
  when check_violation then
    if sqlerrm not like '%boards_row_size%' then raise; end if;
    raise notice 'boards ok: oversize current_node_path raised boards_row_size';
end;
$$;

insert into public.boards (user_id, title, pgn)
select (select auth.uid()), 'B', '' from generate_series(1, 1000);

do $$
begin
  insert into public.boards (user_id, title, pgn)
  values ((select auth.uid()), 'B', '');
  raise exception 'case failed: 1,001st board was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'quota_boards' then raise; end if;
    raise notice 'boards ok: 1,001st row raised quota_boards';
end;
$$;

reset role;

-- ---------------------------------------------------------------------------
-- course_progress: the 10,000-row cap, and upserts of existing lines still
-- work at the cap (the client writes progress with upserts).
select pg_temp.as_role('17330000-0000-4000-8000-000000000004');

insert into public.course_progress (user_id, variation_id)
select (select auth.uid()), 'v' || g from generate_series(1, 10000) g;

do $$
begin
  insert into public.course_progress (user_id, variation_id)
  values ((select auth.uid()), 'one-too-many');
  raise exception 'case failed: 10,001st course_progress row was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'quota_course_progress' then raise; end if;
    raise notice 'course_progress ok: 10,001st row raised quota_course_progress';
end;
$$;

insert into public.course_progress (user_id, variation_id, step)
values ((select auth.uid()), 'v1', 9)
on conflict (user_id, variation_id) do update set step = excluded.step;

do $$
declare
  current_step integer;
begin
  select step into current_step from public.course_progress
  where user_id = (select auth.uid()) and variation_id = 'v1';
  if current_step <> 9 then
    raise exception 'case failed: upsert at the cap did not persist (step %)', current_step;
  end if;
  raise notice 'course_progress ok: upsert of an existing line works at the cap';
end;
$$;

reset role;

-- ---------------------------------------------------------------------------
-- player_reports: name/accounts size caps, the 100-row cap, and upserts of
-- existing reports still work at the cap.
select pg_temp.as_role('17330000-0000-4000-8000-000000000005');

insert into public.player_reports (id, user_id, name, accounts, my_color, filters, game_limit)
values (
  '17330000-0000-4000-8000-000000000301', (select auth.uid()), 'R',
  '[{"source":"lichess","id":"1","username":"a","displayName":"A","subtitle":""}]'::jsonb,
  'white', '{}'::jsonb, 10
);

do $$
begin
  insert into public.player_reports (id, user_id, name, accounts, my_color, filters, game_limit)
  values (
    '17330000-0000-4000-8000-000000000302', (select auth.uid()), repeat('x', 501),
    '[{"source":"lichess"}]'::jsonb, 'white', '{}'::jsonb, 10);
  raise exception 'case failed: oversize report name was accepted';
exception
  when check_violation then
    if sqlerrm not like '%player_reports_row_size%' then raise; end if;
    raise notice 'player_reports ok: oversize name raised player_reports_row_size';
end;
$$;

do $$
begin
  insert into public.player_reports (id, user_id, name, accounts, my_color, filters, game_limit)
  values (
    '17330000-0000-4000-8000-000000000303', (select auth.uid()), 'R',
    (select jsonb_agg(jsonb_build_object(
      'source', 'lichess', 'id', md5(g::text), 'username', md5(g::text || 'u'),
      'displayName', 'A', 'subtitle', 's'))
     from generate_series(1, 500) g),
    'white', '{}'::jsonb, 10);
  raise exception 'case failed: oversize report accounts were accepted';
exception
  when check_violation then
    if sqlerrm not like '%player_reports_row_size%' then raise; end if;
    raise notice 'player_reports ok: oversize accounts raised player_reports_row_size';
end;
$$;

insert into public.player_reports (id, user_id, name, accounts, my_color, filters, game_limit)
select
  gen_random_uuid(), (select auth.uid()), 'R',
  '[{"source":"lichess","id":"1","username":"a","displayName":"A","subtitle":""}]'::jsonb,
  'white', '{}'::jsonb, 10
from generate_series(1, 99);

do $$
begin
  insert into public.player_reports (id, user_id, name, accounts, my_color, filters, game_limit)
  values (
    '17330000-0000-4000-8000-000000000399', (select auth.uid()), 'R',
    '[{"source":"lichess"}]'::jsonb, 'white', '{}'::jsonb, 10);
  raise exception 'case failed: 101st player report was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'quota_player_reports' then raise; end if;
    raise notice 'player_reports ok: 101st row raised quota_player_reports';
end;
$$;

insert into public.player_reports (id, user_id, name, accounts, my_color, filters, game_limit)
values (
  '17330000-0000-4000-8000-000000000301', (select auth.uid()), 'R2',
  '[{"source":"lichess","id":"1","username":"a","displayName":"A","subtitle":""}]'::jsonb,
  'white', '{}'::jsonb, 10)
on conflict (user_id, id) do update set name = excluded.name;

reset role;

-- ---------------------------------------------------------------------------
-- user_folders: name size cap, the 1,000-row cap, and upserts of existing
-- folders still work at the cap.
select pg_temp.as_role('17330000-0000-4000-8000-000000000006');

do $$
begin
  insert into public.user_folders (user_id, name)
  values ((select auth.uid()), repeat('x', 501));
  raise exception 'case failed: oversize folder name was accepted';
exception
  when check_violation then
    if sqlerrm not like '%user_folders_name_size%' then raise; end if;
    raise notice 'user_folders ok: oversize name raised user_folders_name_size';
end;
$$;

insert into public.user_folders (id, user_id, name)
select gen_random_uuid(), (select auth.uid()), 'F' from generate_series(1, 1000);

do $$
begin
  insert into public.user_folders (user_id, name)
  values ((select auth.uid()), 'one too many');
  raise exception 'case failed: 1,001st folder was accepted';
exception
  when raise_exception then
    if sqlerrm <> 'quota_user_folders' then raise; end if;
    raise notice 'user_folders ok: 1,001st row raised quota_user_folders';
end;
$$;

do $$
declare
  existing_id uuid;
begin
  select id into existing_id from public.user_folders
  where user_id = (select auth.uid()) limit 1;
  insert into public.user_folders (id, user_id, name)
  values (existing_id, (select auth.uid()), 'F2')
  on conflict (id) do update set name = excluded.name;
  raise notice 'user_folders ok: upsert of an existing folder works at the cap';
end;
$$;

reset role;

-- ---------------------------------------------------------------------------
-- Singletons: user_settings keeps one row per user via its PK (theme text
-- is now capped), and the pre-existing 256 KB data caps on
-- repertoire_progress / mistake_exercises still reject oversize writes.
select pg_temp.as_role('17330000-0000-4000-8000-000000000007');

do $$
begin
  insert into public.user_settings (user_id, piece_theme)
  values ((select auth.uid()), repeat('x', 101));
  raise exception 'case failed: oversize piece_theme was accepted';
exception
  when check_violation then
    if sqlerrm not like '%user_settings_text_size%' then raise; end if;
    raise notice 'user_settings ok: oversize piece_theme raised user_settings_text_size';
end;
$$;

insert into public.user_settings (user_id, piece_theme)
values ((select auth.uid()), 'default')
on conflict (user_id) do update set piece_theme = excluded.piece_theme;

insert into public.user_settings (user_id, piece_theme)
values ((select auth.uid()), 'cburnett')
on conflict (user_id) do update set piece_theme = excluded.piece_theme;

do $$
declare
  owned integer;
begin
  select count(*) into owned from public.user_settings where user_id = (select auth.uid());
  if owned <> 1 then
    raise exception 'case failed: user_settings holds % rows for one user', owned;
  end if;
  raise notice 'user_settings ok: still one row per user after repeated upserts';
end;
$$;

do $$
begin
  insert into public.repertoire_progress (user_id, data)
  values ((select auth.uid()), jsonb_build_object('text',
    (select string_agg(md5(g::text), '') from generate_series(1, 12000) g)));
  raise exception 'case failed: oversize repertoire_progress data was accepted';
exception
  when check_violation then
    if sqlerrm not like '%repertoire_progress_data_size%' then raise; end if;
    raise notice 'repertoire_progress ok: oversize data raised its size check';
end;
$$;

do $$
begin
  insert into public.mistake_exercises (user_id, data)
  values ((select auth.uid()), jsonb_build_object('text',
    (select string_agg(md5(g::text), '') from generate_series(1, 12000) g)));
  raise exception 'case failed: oversize mistake_exercises data was accepted';
exception
  when check_violation then
    if sqlerrm not like '%mistake_exercises_data_size%' then raise; end if;
    raise notice 'mistake_exercises ok: oversize data raised its size check';
end;
$$;

reset role;

rollback;
