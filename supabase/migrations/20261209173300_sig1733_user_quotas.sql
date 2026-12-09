-- SIG-1733: per-user row and size limits on the user-owned tables, so one
-- signed-in account writing directly to Supabase (outside the site's rate
-- limits) cannot fill production storage. Caps are enforced at the trust
-- boundary by one reusable quota trigger (following the
-- check_personal_database_quota / check_database_game_quota pattern:
-- advisory lock per owner, then count) plus pg_column_size check
-- constraints. Requested caps, derived from the app's own constants:
--
-- * course_move_progress: 1,000 rows/user. One row per course
--   (PK user_id + course_key); the catalog is far smaller, so 1,000 is
--   generous headroom. Row size keeps the existing <= 1 MB data cap.
-- * ask_master_conversations: 1,000 conversations/user, messages
--   pg_column_size < 256 KB. Real use is bounded by the default daily
--   question limit (5/day, ASK_MASTER_USER_DAILY_LIMIT fallback in
--   src/lib/ask-master/quota.ts) and questions of at most 1,000 chars
--   (MAX_QUESTION_LENGTH), answers of a few KB; 256 KB per conversation
--   covers 100+ turns. The RPC append paths
--   (save_ask_master_conversation_turn, save_ask_master_question,
--   save_ask_master_answer) insert/update this table, so the same
--   triggers and checks cover them with no RPC changes.
-- * boards: 1,000 rows/user. Closed boards keep their row forever
--   (SIG-1199) and the Studio boot load has no pagination, matching the
--   PostgREST default 1,000-row response cap (supabase/config.toml
--   max_rows). Row size keeps the existing <= 2 MB pgn cap; title and
--   current_node_path gain generous caps.
-- * user_settings: the PK on user_id already caps the table at one row
--   per user, so no row-count trigger (it would also break the client's
--   upserts). layout (< 256 KB) and layouts (< 1 MB; MAX_SAVED_LAYOUTS
--   is 20) keep their existing caps; the theme/locale text columns gain
--   a generous length cap.
-- * course_progress: 10,000 rows/user. One tiny row per variation/line
--   across every course the user trains; variation_id <= 80 is the
--   existing per-row size bound.
-- * repertoire_progress, mistake_exercises: PK on user_id (one row per
--   user) with the existing data < 256 KB caps unchanged.
-- * player_reports: 100 rows/user (one saved report per followed
--   player/color is generous headroom over real use); name <= 500
--   chars, accounts < 64 KB, filters < 4 KB (the client validates a
--   handful of enum fields — see readFilters in src/lib/player-reports.ts).
-- * user_folders: 1,000 rows/user. Folders only organize the at most 10
--   personal databases (MAX_DATABASES) plus empty/subfolders; name
--   <= 500 chars (the dialog caps input at 120).
--
-- Quota rejections raise errcode P0001 with message quota_<table>;
-- size rejections surface as check-violation 23514 naming the
-- constraint. src/lib/user-files.ts maps quota_user_folders to a
-- localized message; other writers either throw the typed token or
-- fall back to the existing browser-only copy (course progress).
--
-- New size constraints are NOT VALID on purpose: they bind every
-- insert/update from now on without re-validating rows that already
-- exist, so applying the migration can never fail on a legacy row.
-- A grandfathered oversize row becomes unwritable (and undeletable
-- rows stay deletable) until it is fixed or removed.
--
-- course_key: the text key holds the course UUID as text for DB
-- courses (leaderboard queries compare p.course_key = p_course_id::text).
-- It was text because built-in courses had no public.courses row; no
-- built-in courses exist anymore (SIG-1680), guests never write here
-- (RLS requires user_id = auth.uid()), and preview/local-draft progress
-- uploads simply fall back to browser-only storage until the course is
-- published (the local cache is retained and re-synced). The trigger
-- below therefore requires course_key to parse as a UUID of an
-- existing public.courses row on insert and on course_key changes;
-- data-only updates of pre-existing rows are untouched, so legacy
-- rows for since-removed courses stay readable and deletable instead
-- of blocking the migration.

create function public.check_user_row_quota()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_cap integer := tg_argv[0]::integer;
  v_token text := tg_argv[1];
  v_pk_columns text[] := pg_catalog.string_to_array(tg_argv[2], ',');
  v_new jsonb := pg_catalog.to_jsonb(new);
  v_pk_values text[] := '{}';
  v_condition text := '';
  v_exists boolean;
  v_owned integer;
  v_lock bigint;
  v_previous_lock bigint;
  v_column text;
  v_index integer := 0;
begin
  if tg_op = 'UPDATE' and old.user_id is not distinct from new.user_id then
    return new;
  end if;

  -- An upsert whose insert half conflicts on the primary key updates the
  -- existing row instead of adding one (course_progress, player_reports
  -- and user_folders upsert from the client, and the Ask the Master
  -- append RPCs insert-on-conflict), so only count a genuinely new row.
  if tg_op = 'INSERT' then
    foreach v_column in array v_pk_columns loop
      v_index := v_index + 1;
      v_pk_values := v_pk_values || (v_new ->> v_column);
      if v_index > 1 then
        v_condition := v_condition || ' and ';
      end if;
      v_condition := v_condition
        || pg_catalog.format('%I::text = $1[%s]', v_column, v_index);
    end loop;
    execute pg_catalog.format(
      'select exists (select 1 from %I.%I where %s)',
      tg_table_schema, tg_table_name, v_condition)
      into v_exists using v_pk_values;
    if v_exists then
      return new;
    end if;
  end if;

  -- Serialize concurrent inserts for the same owner before counting, so
  -- two requests cannot both take the last slot (SIG-1416 pattern).
  if tg_op = 'UPDATE' and old.user_id is distinct from new.user_id then
    v_previous_lock := pg_catalog.hashtextextended(
      tg_table_schema || '.' || tg_table_name || ':' || old.user_id::text, 0);
  end if;
  v_lock := pg_catalog.hashtextextended(
    tg_table_schema || '.' || tg_table_name || ':' || new.user_id::text, 0);
  if v_previous_lock is not null then
    perform pg_catalog.pg_advisory_xact_lock(least(v_previous_lock, v_lock));
    perform pg_catalog.pg_advisory_xact_lock(greatest(v_previous_lock, v_lock));
  else
    perform pg_catalog.pg_advisory_xact_lock(v_lock);
  end if;

  execute pg_catalog.format(
    'select count(*) from %I.%I where user_id = $1',
    tg_table_schema, tg_table_name)
    into v_owned using new.user_id;
  if v_owned >= v_cap then
    raise exception using errcode = 'P0001', message = v_token;
  end if;
  return new;
end;
$$;

revoke all on function public.check_user_row_quota() from public, anon, authenticated;

drop trigger if exists course_move_progress_row_quota on public.course_move_progress;
create trigger course_move_progress_row_quota
  before insert or update of user_id on public.course_move_progress
  for each row execute function public.check_user_row_quota('1000', 'quota_course_move_progress', 'user_id,course_key');

drop trigger if exists ask_master_conversations_row_quota on public.ask_master_conversations;
create trigger ask_master_conversations_row_quota
  before insert or update of user_id on public.ask_master_conversations
  for each row execute function public.check_user_row_quota('1000', 'quota_ask_master_conversations', 'id');

drop trigger if exists boards_row_quota on public.boards;
create trigger boards_row_quota
  before insert or update of user_id on public.boards
  for each row execute function public.check_user_row_quota('1000', 'quota_boards', 'id');

drop trigger if exists course_progress_row_quota on public.course_progress;
create trigger course_progress_row_quota
  before insert or update of user_id on public.course_progress
  for each row execute function public.check_user_row_quota('10000', 'quota_course_progress', 'user_id,variation_id');

drop trigger if exists player_reports_row_quota on public.player_reports;
create trigger player_reports_row_quota
  before insert or update of user_id on public.player_reports
  for each row execute function public.check_user_row_quota('100', 'quota_player_reports', 'user_id,id');

drop trigger if exists user_folders_row_quota on public.user_folders;
create trigger user_folders_row_quota
  before insert or update of user_id on public.user_folders
  for each row execute function public.check_user_row_quota('1000', 'quota_user_folders', 'id');

create function public.check_course_move_progress_course_key()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_course_id uuid;
begin
  begin
    v_course_id := new.course_key::uuid;
  exception
    when invalid_text_representation then
      raise exception using errcode = 'P0001', message = 'course_key_unknown';
  end;
  if not exists (select 1 from public.courses where id = v_course_id) then
    raise exception using errcode = 'P0001', message = 'course_key_unknown';
  end if;
  return new;
end;
$$;

revoke all on function public.check_course_move_progress_course_key() from public, anon, authenticated;

drop trigger if exists course_move_progress_course_key_exists on public.course_move_progress;
create trigger course_move_progress_course_key_exists
  before insert or update of course_key on public.course_move_progress
  for each row execute function public.check_course_move_progress_course_key();

alter table public.ask_master_conversations
  add constraint ask_master_conversations_row_size check (
    pg_column_size(messages) < 262144
    and char_length(fen) <= 500
    and char_length(position_key) <= 32
    and char_length(model) <= 200
    and (game_title is null or char_length(game_title) <= 1000)
  ) not valid;

alter table public.boards
  add constraint boards_row_size check (
    char_length(title) <= 1000
    and pg_column_size(current_node_path) < 262144
  ) not valid;

alter table public.user_settings
  add constraint user_settings_text_size check (
    char_length(piece_theme) <= 100
    and char_length(board_theme) <= 100
    and char_length(locale) <= 100
  ) not valid;

alter table public.player_reports
  add constraint player_reports_row_size check (
    char_length(name) <= 500
    and pg_column_size(accounts) < 65536
    and pg_column_size(filters) < 4096
  ) not valid;

alter table public.user_folders
  add constraint user_folders_name_size check (
    char_length(name) <= 500
  ) not valid;
