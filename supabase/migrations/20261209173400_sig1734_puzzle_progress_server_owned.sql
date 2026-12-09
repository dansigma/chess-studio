-- SIG-1734: puzzle progress is server-owned.
--
-- Rating, XP and the rest of the totals live in the single jsonb `data`
-- column, which signed-in clients could write directly (own-row insert /
-- update policies from 20261005120000_puzzle_progress.sql) — anyone could
-- set any rating or XP from the browser console. From now on only the
-- server attempt route writes rows (service role, via
-- POST /api/puzzles/attempt, which validates the played moves and computes
-- rating/XP itself). Clients keep read access to their own row.
--
-- Existing rows are untouched and stay valid; guests never had a row.
-- `revoke all` (not just insert/update) because Supabase default
-- privileges grant every table privilege to anon/authenticated when the
-- table is created; the select grant below restores reads only.
revoke all on public.puzzle_progress from anon, authenticated;
grant select on public.puzzle_progress to authenticated;
drop policy if exists "puzzle_progress_insert_own" on public.puzzle_progress;
drop policy if exists "puzzle_progress_update_own" on public.puzzle_progress;
