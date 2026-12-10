-- SIG-1759: opponent's last move for the main puzzle pool.
--
-- `public.puzzles` stores the solver-to-move FEN (the Lichess import in
-- scripts/lichess-puzzles/build-subset.mjs applies the first UCI move before
-- storing). These nullable columns keep that pre-move position and move so
-- the trainer can start one ply earlier and animate the opponent move with
-- the last-move highlight (the frontend side landed in PR #778:
-- `compilePuzzle` accepts the pair only when playing `last_move` from
-- `initial_fen` lands exactly on `fen`).
--
-- Both columns are nullable and must be set together. Existing rows stay
-- valid with both null (the trainer simply skips the animation) until the
-- backfill in scripts/lichess-puzzles/backfill-last-move.mjs fills them in
-- place — puzzle ids are unchanged, so `puzzle_seen` history and ratings
-- keep referencing the same 60,000 rows.
alter table public.puzzles
  add column if not exists initial_fen text,
  add column if not exists last_move text,
  add constraint puzzles_intro_pair check (
    (initial_fen is null) = (last_move is null)
  ),
  add constraint puzzles_last_move_uci check (
    last_move is null or last_move ~ '^[a-h][1-8][a-h][1-8][qrbn]?$'
  );

-- puzzles_window / puzzles_unseen return `setof public.puzzles`; recreate
-- them (bodies unchanged) so the functions pick up the new columns after
-- the alter instead of serving the pre-alter row shape.
create or replace function public.puzzles_window(
  p_min int,
  p_max int,
  p_theme text,
  p_limit int,
  p_seed bigint,
  p_exclude text[]
)
returns setof public.puzzles
language sql
security invoker
set search_path = ''
as $$
  select * from public.puzzles
  where (p_min is null or rating >= p_min)
    and (p_max is null or rating <= p_max)
    and (p_theme is null or themes @> array[p_theme])
    and (p_exclude is null or not (id = any (p_exclude)))
  order by md5(id || coalesce(p_seed, 0)::text)
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;
grant execute on function public.puzzles_window(int, int, text, int, bigint, text[])
  to anon, authenticated;

create or replace function public.puzzles_unseen(
  p_min int,
  p_max int,
  p_theme text,
  p_limit int,
  p_seed bigint,
  p_exclude text[]
)
returns setof public.puzzles
language sql
security invoker
set search_path = ''
as $$
  select * from public.puzzles
  where (p_min is null or rating >= p_min)
    and (p_max is null or rating <= p_max)
    and (p_theme is null or themes @> array[p_theme])
    and (p_exclude is null or not (id = any (p_exclude)))
    and not exists (
      select 1 from public.puzzle_seen s
      where s.user_id = (select auth.uid())
        and s.puzzle_id = puzzles.id
    )
  order by md5(id || coalesce(p_seed, 0)::text)
  limit least(greatest(coalesce(p_limit, 50), 1), 200);
$$;
grant execute on function public.puzzles_unseen(int, int, text, int, bigint, text[])
  to authenticated;
revoke execute on function public.puzzles_unseen(int, int, text, int, bigint, text[])
  from public, anon;
