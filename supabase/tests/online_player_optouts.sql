-- SIG-1768: opt-out list behavior, deletion cascade, RPC filtering, and grants
-- for online_player_optouts / optout_online_player.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/online_player_optouts.sql
-- Everything is rolled back at the end, so the test is side-effect free.

begin;

insert into public.online_players (
  source, username, display_username, player_id, name, title, country, status, last_online, fetched_at
) values
  ('chesscom', 'opted_user', 'Opted_User', 2001, 'Opted Person', 'FM', 'BR', 'active', now(), now()),
  ('chesscom', 'opted_renamed', 'opted_renamed', 2001, 'Opted Person', null, 'BR', 'unavailable', now(), now()),
  ('chesscom', 'kept_user', 'kept_user', 2002, 'Kept Person', null, 'BR', 'active', now(), now()),
  ('lichess', 'opted_lichess', 'opted_lichess', null, 'Opted Lichess', null, 'BR', 'active', now(), now());

insert into public.online_player_renames (
  source, old_username, current_username, evidence, old_last_seen
) values
  ('chesscom', 'old_opted_name', 'opted_user', 'event', '2024-01-01'),
  ('chesscom', 'another_old', 'opted_renamed', 'player_id', '2024-06-01');

insert into public.fide_players (
  fide_id, name, federation, title, sex, birth_year, rating_standard, rating_rapid, rating_blitz, list_month
) values
  (3000001, 'Person, Opted', 'BRA', 'FM', 'M', 1990, 2200, null, null, '2026-12-01');

insert into public.online_player_fide_links (source, username, fide_id, method)
values ('chesscom', 'opted_user', 3000001, 'titled-auto');

insert into public.online_player_queue (source, username, reason)
values
  ('chesscom', 'opted_user', 'search'),
  ('chesscom', 'opted_renamed', 'search');

do $$
declare
  v_users text[];
  v_count int;
  v_player_id bigint;
  v_resolved record;
  v_queued int;
  v_raised boolean;
begin
  -- 0. Sanity: before the opt-out, the account is searchable and resolvable.
  select array_agg(username order by username) into v_users
  from public.search_online_players('Opted Person');
  if v_users is distinct from array['opted_user'] then
    raise exception 'pre-optout search mismatch: %', v_users;
  end if;

  select * into v_resolved
  from public.resolve_online_player_rename('chesscom', 'old_opted_name');
  if v_resolved.username is distinct from 'opted_user' then
    raise exception 'pre-optout rename resolution mismatch: %', v_resolved;
  end if;

  -- 1. Opt out (mixed case input is lower-cased; player_id is captured).
  perform public.optout_online_player('chesscom', 'OPTED_USER', 'e-mail request test');

  select count(*), max(player_id) into v_count, v_player_id
  from public.online_player_optouts
  where source = 'chesscom' and username = 'opted_user';
  if v_count <> 1 or v_player_id is distinct from 2001 then
    raise exception 'optout row mismatch after opt-out: count=%, player_id=%', v_count, v_player_id;
  end if;

  -- 2. Stored data is deleted: profile (all rows sharing player_id), renames,
  --    queue rows, and FIDE links (cascade via online_players).
  select count(*) into v_count
  from public.online_players
  where source = 'chesscom' and (username = 'opted_user' or username = 'opted_renamed');
  if v_count <> 0 then
    raise exception 'online_players rows survived opt-out: %', v_count;
  end if;

  select count(*) into v_count
  from public.online_player_renames
  where source = 'chesscom'
    and (old_username in ('old_opted_name', 'another_old')
         or current_username in ('opted_user', 'opted_renamed'));
  if v_count <> 0 then
    raise exception 'rename rows survived opt-out: %', v_count;
  end if;

  select count(*) into v_count
  from public.online_player_queue
  where source = 'chesscom' and username in ('opted_user', 'opted_renamed');
  if v_count <> 0 then
    raise exception 'queue rows survived opt-out: %', v_count;
  end if;

  select count(*) into v_count
  from public.online_player_fide_links
  where source = 'chesscom' and username = 'opted_user';
  if v_count <> 0 then
    raise exception 'FIDE links survived opt-out: %', v_count;
  end if;

  -- 3. Gone from search by real name and by username; kept account unaffected.
  select array_agg(username) into v_users
  from public.search_online_players('Opted Person');
  if v_users is not null then
    raise exception 'opted-out account still searchable by name: %', v_users;
  end if;

  select array_agg(username) into v_users
  from public.search_online_players('opted_user');
  if v_users is not null then
    raise exception 'opted-out account still searchable by username: %', v_users;
  end if;

  select array_agg(username order by username) into v_users
  from public.search_online_players('Kept Person');
  if v_users is distinct from array['kept_user'] then
    raise exception 'kept account search mismatch after opt-out: %', v_users;
  end if;

  -- 4. Gone from rename resolution by old username.
  v_resolved := null;
  select * into v_resolved
  from public.resolve_online_player_rename('chesscom', 'old_opted_name');
  if v_resolved.old_username is not null then
    raise exception 'opted-out account still resolves by old username: %', v_resolved;
  end if;

  v_resolved := null;
  select * into v_resolved
  from public.resolve_online_player_rename('chesscom', 'another_old');
  if v_resolved.old_username is not null then
    raise exception 'renamed opted-out account still resolves: %', v_resolved;
  end if;

  -- 5. A second call is idempotent and keeps the captured player_id.
  perform public.optout_online_player('chesscom', 'opted_user');

  select count(*), max(player_id) into v_count, v_player_id
  from public.online_player_optouts
  where source = 'chesscom' and username = 'opted_user';
  if v_count <> 1 or v_player_id is distinct from 2001 then
    raise exception 'optout row changed after second call: count=%, player_id=%', v_count, v_player_id;
  end if;

  -- 6. queue_online_players ignores the opted-out username (service role).
  set local role service_role;
  select public.queue_online_players(
    'chesscom',
    array['opted_user', 'kept_user'],
    'search'
  ) into v_queued;
  reset role;
  if v_queued <> 1 then
    raise exception 'expected only kept_user queued, got %', v_queued;
  end if;
  if exists (
    select 1 from public.online_player_queue
    where source = 'chesscom' and username = 'opted_user'
  ) then
    raise exception 'opted-out username was queued';
  end if;
  delete from public.online_player_queue where source = 'chesscom' and username = 'kept_user';

  -- 7. player_id filter: a row reappearing under a new username with the
  --    opted-out player_id is excluded from search and queueing.
  insert into public.online_players (
    source, username, display_username, player_id, name, title, country, status, last_online, fetched_at
  ) values
    ('chesscom', 'renamed_new', 'renamed_new', 2001, 'Opted Person', 'FM', 'BR', 'active', now(), now());

  select array_agg(username) into v_users
  from public.search_online_players('Opted Person');
  if v_users is not null then
    raise exception 'player_id-opted-out row still searchable: %', v_users;
  end if;

  set local role service_role;
  select public.queue_online_players('chesscom', array['renamed_new'], 'search') into v_queued;
  reset role;
  if v_queued <> 0 then
    raise exception 'player_id-opted-out username was queued: %', v_queued;
  end if;
  delete from public.online_players where source = 'chesscom' and username = 'renamed_new';

  -- 8. Opting out by old username removes the current row and captures its player_id.
  insert into public.online_players (
    source, username, display_username, player_id, name, title, country, status, last_online, fetched_at
  ) values
    ('chesscom', 'current_name', 'current_name', 3003, 'Current Person', null, 'BR', 'active', now(), now());
  insert into public.online_player_renames (source, old_username, current_username, evidence, old_last_seen)
  values ('chesscom', 'former_name', 'current_name', 'event', '2024-01-01');

  perform public.optout_online_player('chesscom', 'FORMER_NAME', 'old-name request');

  if exists (
    select 1 from public.online_players
    where source = 'chesscom' and username = 'current_name'
  ) then
    raise exception 'current row survived opt-out by old username';
  end if;
  if exists (
    select 1 from public.online_player_renames
    where source = 'chesscom' and old_username = 'former_name'
  ) then
    raise exception 'rename survived opt-out by old username';
  end if;
  select player_id into v_player_id
  from public.online_player_optouts
  where source = 'chesscom' and username = 'former_name';
  if v_player_id is distinct from 3003 then
    raise exception 'old-username opt-out captured wrong player_id: %', v_player_id;
  end if;

  -- 9. Lichess opt-out removes the account from search and storage.
  perform public.optout_online_player('lichess', 'opted_lichess');

  select array_agg(username) into v_users
  from public.search_online_players('Opted Lichess');
  if v_users is not null then
    raise exception 'opted-out lichess account still searchable: %', v_users;
  end if;
  if exists (
    select 1 from public.online_players
    where source = 'lichess' and username = 'opted_lichess'
  ) then
    raise exception 'lichess profile survived opt-out';
  end if;

  -- 10. Invalid source is rejected.
  v_raised := false;
  begin
    perform public.optout_online_player('studio', 'someone');
  exception
    when raise_exception then
      v_raised := true;
  end;
  if not v_raised then
    raise exception 'optout_online_player should reject an invalid source';
  end if;

  -- 11. Grants: anon/authenticated can neither execute optout_online_player
  --     nor select from online_player_optouts; anon search still works and
  --     excludes opted-out accounts (search is SECURITY DEFINER).
  set local role anon;
  begin
    perform public.optout_online_player('chesscom', 'kept_user');
    raise exception 'anon should not be able to execute optout_online_player';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform 1 from public.online_player_optouts;
    raise exception 'anon should not be able to select from online_player_optouts';
  exception
    when insufficient_privilege then
      null;
  end;
  select array_agg(username) into v_users
  from public.search_online_players('Kept Person');
  if v_users is distinct from array['kept_user'] then
    raise exception 'anon search after opt-out mismatch: %', v_users;
  end if;
  reset role;

  set local role authenticated;
  begin
    perform public.optout_online_player('chesscom', 'kept_user');
    raise exception 'authenticated should not be able to execute optout_online_player';
  exception
    when insufficient_privilege then
      null;
  end;
  begin
    perform 1 from public.online_player_optouts;
    raise exception 'authenticated should not be able to select from online_player_optouts';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  -- 12. queue_online_players stays service-role only (SIG-1705 preserved).
  set local role anon;
  begin
    perform public.queue_online_players('chesscom', array['kept_user'], 'search');
    raise exception 'anon should not be able to execute queue_online_players';
  exception
    when insufficient_privilege then
      null;
  end;
  reset role;

  raise notice 'online_player_optouts tests ok';
end;
$$;

rollback;
