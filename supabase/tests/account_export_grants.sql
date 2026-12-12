-- SIG-1741: the account export reads most tables through the caller's own
-- session with select("*"), which needs SELECT privilege on EVERY column
-- for the authenticated role. Tables without that (course_comments —
-- column-scoped grants; course_study_events — insert-only) must NOT be in
-- the user-client list; the export route reads them via the service role,
-- filtered by user id. This test fails if a listed table loses full
-- SELECT coverage, so the export cannot silently start 500ing again.
--
-- Keep the table list in sync with OWN_TABLES (+ games) in
-- app/api/account/export/route.ts.
--
-- Run with: psql "postgresql://postgres:postgres@127.0.0.1:54322/postgres"
--   -v ON_ERROR_STOP=1 -f supabase/tests/account_export_grants.sql

begin;

do $$
declare
  t text;
  col text;
  tables constant text[] := array[
    'profiles',
    'public_profiles',
    'user_settings',
    'boards',
    'user_folders',
    'game_databases',
    'my_games',
    'linked_accounts',
    'player_bookmarks',
    'player_reports',
    'puzzle_progress',
    'puzzle_seen',
    'repertoire_progress',
    'mistake_exercises',
    'course_progress',
    'course_move_progress',
    'course_enrollments',
    'course_wishlist',
    'course_ratings',
    'course_comment_reports',
    'course_leaderboard_members',
    'course_beta_feedback',
    'course_members',
    'subscriptions',
    'course_purchases',
    'ask_master_usage',
    'ask_master_conversations',
    'shared_boards',
    'games'
  ];
begin
  foreach t in array tables loop
    if to_regclass('public.' || t) is null then
      raise exception 'export table public.% does not exist — sync this test with OWN_TABLES in app/api/account/export/route.ts', t;
    end if;
    for col in
      select column_name
      from information_schema.columns
      where table_schema = 'public' and table_name = t
    loop
      if not has_column_privilege('authenticated', 'public.' || t, col, 'SELECT') then
        raise exception 'authenticated cannot SELECT public.%.% — select("*") in the account export would fail; grant SELECT on all columns or move the table to the service-role reads in app/api/account/export/route.ts', t, col;
      end if;
    end loop;
  end loop;

  raise notice 'account_export_grants ok: % user-client export tables fully SELECT-able by authenticated', cardinality(tables);
end;
$$;

rollback;
