-- SIG-1611: behavior, RLS, and RPC tests for online_players, online_player_queue,
-- and online_player_renames.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/online_players.sql
-- Everything is rolled back at the end, so the test is side-effect free.

begin;

insert into public.online_players (
  source, username, display_username, player_id, name, title, country, status, last_online, fetched_at
) values
  ('chesscom', 'e_marra', 'E_Marra', 1001, 'Eduardo Marra', 'FM', 'BR', 'active', now(), now()),
  ('chesscom', 'marreta84', 'marreta84', 1002, 'Eduardo Marra', 'FM', 'BR', 'active', now(), now()),
  ('chesscom', 'edumarra', 'edumarra', 1003, 'Luis Eduardo Marra', null, 'BR', 'active', now(), now()),
  ('lichess', 'plogrinder', 'plogrinder', null, 'EDUARDO MARRA', null, 'BR', 'active', now(), now()),
  ('chesscom', 'closed_marra', 'closed_marra', 1004, 'Eduardo Marra', null, 'BR', 'unavailable', now(), now());

insert into public.online_player_renames (
  source, old_username, current_username, evidence, old_last_seen
) values
  ('chesscom', 'slowdgehammer', 'e_marra', 'event', '2024-01-01');

do $$
declare
  v_users text[];
  v_queued int;
  v_resolved record;
  v_raised boolean;
begin
  -- 1. All three query forms return the four active Eduardo Marra accounts and never unavailable.
  select array_agg(username order by username) into v_users
  from public.search_online_players('marra, eduardo');
  if v_users is distinct from array['e_marra', 'edumarra', 'marreta84', 'plogrinder'] then
    raise exception 'search "marra, eduardo" mismatch: %', v_users;
  end if;

  select array_agg(username order by username) into v_users
  from public.search_online_players('Eduardo Marra');
  if v_users is distinct from array['e_marra', 'edumarra', 'marreta84', 'plogrinder'] then
    raise exception 'search "Eduardo Marra" mismatch: %', v_users;
  end if;

  select array_agg(username order by username) into v_users
  from public.search_online_players('eduardo marrá');
  if v_users is distinct from array['e_marra', 'edumarra', 'marreta84', 'plogrinder'] then
    raise exception 'search "eduardo marrá" mismatch: %', v_users;
  end if;

  -- 2. Partial username search finds marreta84.
  select array_agg(username order by username) into v_users
  from public.search_online_players('marreta');
  if v_users is distinct from array['marreta84'] then
    raise exception 'search "marreta" mismatch: %', v_users;
  end if;

  -- 3. Unavailable accounts never appear in search results.
  select array_agg(username) into v_users
  from public.search_online_players('closed_marra');
  if v_users is not null then
    raise exception 'unavailable account appeared in search: %', v_users;
  end if;

  -- Blank queries return nothing.
  select array_agg(username) into v_users
  from public.search_online_players('   ');
  if v_users is not null then
    raise exception 'blank query returned rows: %', v_users;
  end if;

  -- Invalid reason is rejected.
  v_raised := false;
  begin
    perform public.queue_online_players('chesscom', array['someone'], 'bogus');
  exception
    when raise_exception then
      v_raised := true;
  end;
  if not v_raised then
    raise exception 'queue_online_players should reject an invalid reason';
  end if;

  -- 4. Old usernames never appear in name/partial search.
  select array_agg(username) into v_users
  from public.search_online_players('slowdgehammer');
  if v_users is not null then
    raise exception 'old username appeared in search: %', v_users;
  end if;

  -- 5. anon cannot insert into online_players.
  set local role anon;
  begin
    insert into public.online_players (source, username, display_username, fetched_at)
    values ('chesscom', 'evil_user', 'evil_user', now());
    raise exception 'anon should not be able to insert into online_players';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  -- 6. anon cannot select from online_player_renames.
  set local role anon;
  begin
    perform 1 from public.online_player_renames;
    raise exception 'anon should not be able to select from online_player_renames';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  -- 7. queue_online_players is server-only (SIG-1705): anon and authenticated cannot execute it.
  set local role anon;
  begin
    perform public.queue_online_players('chesscom', array['someone'], 'search');
    raise exception 'anon should not be able to execute queue_online_players';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;
  set local role authenticated;
  begin
    perform public.queue_online_players('chesscom', array['someone'], 'search');
    raise exception 'authenticated should not be able to execute queue_online_players';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  -- 7b. queue_online_players drops invalid names, dedupes/lowercases valid ones, and raises on 51.
  set local role service_role;
  select public.queue_online_players(
    'chesscom',
    array['Valid_User', 'valid_user', 'a', 'has space', 'bad!char', 'second-user'],
    'search'
  ) into v_queued;
  reset role;
  if v_queued <> 2 then
    raise exception 'expected 2 queued rows, got %', v_queued;
  end if;

  v_raised := false;
  begin
    perform public.queue_online_players(
      'chesscom',
      (select array_agg('user_' || i) from generate_series(1, 51) as i),
      'search'
    );
  exception
    when raise_exception then
      v_raised := true;
  end;
  if not v_raised then
    raise exception 'queue_online_players should raise on 51 usernames';
  end if;

  -- anon can call the search and resolve RPCs.
  set local role anon;
  perform 1 from public.search_online_players('eduardo marra');
  perform 1 from public.resolve_online_player_rename('chesscom', 'slowdgehammer');
  reset role;

  -- 8. resolve_online_player_rename matches exact old_username case-insensitively, not partial.
  select * into v_resolved
  from public.resolve_online_player_rename('chesscom', 'SlowDgeHammer');
  if v_resolved.username is distinct from 'e_marra'
     or v_resolved.old_username is distinct from 'slowdgehammer' then
    raise exception 'resolve_online_player_rename mismatch: %', v_resolved;
  end if;

  v_resolved := null;
  select * into v_resolved
  from public.resolve_online_player_rename('chesscom', 'slowdge');
  if v_resolved.old_username is not null then
    raise exception 'resolve_online_player_rename should not match partial username';
  end if;

  raise notice 'online_players tests ok';
end;
$$;

rollback;
