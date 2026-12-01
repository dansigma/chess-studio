-- SIG-1615: behavior, RLS, and RPC tests for fide_players, online_player_fide_links,
-- and FIDE-name search in search_online_players / resolve_online_player_rename.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/fide_links.sql
-- Everything is rolled back at the end, so the test is side-effect free.

begin;

insert into public.online_players (
  source, username, display_username, player_id, name, title, country, status, last_online, fetched_at
) values
  ('chesscom', 'e_marra', 'E_Marra', 1001, 'Eduardo Marra', 'FM', 'BR', 'active', now(), now()),
  ('chesscom', 'edumarra', 'edumarra', 1003, 'Luis Eduardo Marra', null, 'BR', 'active', now(), now()),
  ('chesscom', 'ricardosantana', 'RicardoSantana', 1005, 'Ricardo Santana', 'FM', 'BR', 'active', now(), now()),
  ('chesscom', 'closed_fide', 'closed_fide', 1006, 'Someone Closed', 'FM', 'BR', 'unavailable', now(), now()),
  ('lichess', 'dey2580', 'dey2580', null, null, 'IM', 'PE', 'active', now(), now());

insert into public.online_player_renames (
  source, old_username, current_username, evidence, old_last_seen
) values
  ('chesscom', 'slowdgehammer', 'e_marra', 'event', '2024-01-01');

insert into public.fide_players (
  fide_id, name, federation, title, sex, birth_year, rating_standard, rating_rapid, rating_blitz, list_month
) values
  (2106990, 'Marra, Eduardo da Costa', 'BRA', 'FM', 'M', 1984, 2166, 2120, 2105, '2026-12-01'),
  (2100001, 'Sant''ana, Ricardo', 'BRA', 'FM', 'M', 1990, 2240, null, null, '2026-12-01'),
  (2100002, 'Closed, Someone', 'BRA', 'FM', 'M', 1980, 2300, null, null, '2026-12-01'),
  (3801934, 'Cori T., Deysi', 'PER', 'IM', 'F', 1993, 2380, null, null, '2026-12-01');

insert into public.online_player_fide_links (
  source, username, fide_id, method
) values
  ('chesscom', 'e_marra', 2106990, 'titled-auto'),
  ('chesscom', 'ricardosantana', 2100001, 'titled-auto'),
  ('chesscom', 'closed_fide', 2100002, 'titled-auto'),
  ('lichess', 'dey2580', 3801934, 'broadcast');

do $$
declare
  v_row record;
  v_users text[];
  v_fide_count int;
  v_resolved record;
begin
  -- 1. Searching by full FIDE name finds e_marra and returns fide_id + rating_standard.
  select * into v_row
  from public.search_online_players('Eduardo da Costa Marra')
  where username = 'e_marra';

  if v_row.username is distinct from 'e_marra'
     or v_row.fide_id is distinct from 2106990
     or v_row.rating_standard is distinct from 2166 then
    raise exception 'FIDE name search for e_marra failed: %', v_row;
  end if;

  -- Also works with comma-separated FIDE order.
  select array_agg(username) into v_users
  from public.search_online_players('Marra, Eduardo da Costa');
  if v_users is distinct from array['e_marra'] then
    raise exception 'FIDE comma-order search mismatch: %', v_users;
  end if;

  -- 2. Apostrophes in FIDE name match queries without apostrophes and vice versa.
  select * into v_row
  from public.search_online_players('Santana Ricardo');
  if v_row.username is distinct from 'ricardosantana'
     or v_row.fide_id is distinct from 2100001
     or v_row.rating_standard is distinct from 2240 then
    raise exception 'FIDE apostrophe search failed: %', v_row;
  end if;

  select * into v_row
  from public.search_online_players('Sant''ana, Ricardo');
  if v_row.username is distinct from 'ricardosantana' then
    raise exception 'FIDE apostrophe query search failed: %', v_row;
  end if;

  -- 3. Unlinked rows return null fide_id and null rating_standard.
  select * into v_row
  from public.search_online_players('Luis Eduardo Marra')
  where username = 'edumarra';
  if v_row.username is distinct from 'edumarra'
     or v_row.fide_id is not null
     or v_row.rating_standard is not null then
    raise exception 'unlinked row should have null fide_id/rating_standard: %', v_row;
  end if;

  -- 3b. Broadcast-linked Lichess account (dey2580 -> 3801934) is found by FIDE name.
  select * into v_row
  from public.search_online_players('Deysi Cori')
  where source = 'lichess' and username = 'dey2580';
  if v_row.username is distinct from 'dey2580'
     or v_row.fide_id is distinct from 3801934
     or v_row.rating_standard is distinct from 2380 then
    raise exception 'broadcast-linked FIDE name search for dey2580 failed: %', v_row;
  end if;

  -- 3c. chesscom-event method is accepted and invalid link method is rejected.
  insert into public.online_player_fide_links (source, username, fide_id, method)
  values ('chesscom', 'edumarra', 2106990, 'chesscom-event');
  delete from public.online_player_fide_links where source = 'chesscom' and username = 'edumarra';

  begin
    insert into public.online_player_fide_links (source, username, fide_id, method)
    values ('chesscom', 'edumarra', 2106990, 'invalid-method');
    raise exception 'invalid method should have been rejected';
  exception
    when check_violation then
      null;
  end;

  -- 3d. queue_online_players accepts reason 'broadcast' and rejects invalid reasons.
  if public.queue_online_players('lichess', array['dey2580'], 'broadcast') <> 1 then
    raise exception 'queue_online_players should enqueue dey2580 with reason broadcast';
  end if;
  if not exists (
    select 1 from public.online_player_queue
    where source = 'lichess' and username = 'dey2580' and reason = 'broadcast'
  ) then
    raise exception 'online_player_queue missing broadcast row for dey2580';
  end if;

  begin
    perform public.queue_online_players('lichess', array['dey2580'], 'invalid-reason');
    raise exception 'invalid queue reason should have been rejected';
  exception
    when raise_exception then
      null;
  end;

  -- 4. Unavailable linked accounts never appear in search results.
  select array_agg(username) into v_users
  from public.search_online_players('Closed Someone');
  if v_users is not null then
    raise exception 'unavailable linked account appeared in search: %', v_users;
  end if;

  -- 5. resolve_online_player_rename returns linked fide_id and rating_standard.
  select * into v_resolved
  from public.resolve_online_player_rename('chesscom', 'slowdgehammer');
  if v_resolved.username is distinct from 'e_marra'
     or v_resolved.fide_id is distinct from 2106990
     or v_resolved.rating_standard is distinct from 2166 then
    raise exception 'resolve_online_player_rename FIDE fields mismatch: %', v_resolved;
  end if;

  -- 6. anon can read fide_players and online_player_fide_links, and call search_online_players.
  set local role anon;
  select count(*) into v_fide_count from public.fide_players;
  if v_fide_count < 3 then
    raise exception 'anon should be able to read fide_players';
  end if;
  perform 1 from public.online_player_fide_links;
  perform 1 from public.search_online_players('Eduardo da Costa Marra');

  -- 7. anon cannot insert into fide_players.
  begin
    insert into public.fide_players (fide_id, name) values (9999999, 'Evil, Player');
    raise exception 'anon should not be able to insert into fide_players';
  exception
    when insufficient_privilege then
      null;
  end;

  -- 8. anon cannot insert into online_player_fide_links.
  begin
    insert into public.online_player_fide_links (source, username, fide_id, method)
    values ('chesscom', 'edumarra', 2106990, 'confirmed');
    raise exception 'anon should not be able to insert into online_player_fide_links';
  exception
    when insufficient_privilege then
      null;
  end;

  reset role;

  -- 9. chesscom-event (and broadcast) method values are allowed; invalid method is rejected.
  insert into public.online_player_fide_links (source, username, fide_id, method)
  values ('chesscom', 'edumarra', 2106990, 'chesscom-event')
  on conflict (source, username) do update set fide_id = excluded.fide_id, method = excluded.method;

  update public.online_player_fide_links
  set method = 'broadcast'
  where source = 'chesscom' and username = 'edumarra';

  begin
    update public.online_player_fide_links
    set method = 'invalid-method'
    where source = 'chesscom' and username = 'edumarra';
    raise exception 'invalid method should be rejected by check constraint';
  exception
    when check_violation then
      null;
  end;

  raise notice 'fide_links tests ok';
end;
$$;

rollback;
