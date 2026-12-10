import "server-only";

import { createPublicServerSupabase, createServerSupabase } from "@/src/lib/supabase/server";
import { compilePuzzle, type CompiledPuzzle } from "./engine";
import { isPuzzleTheme } from "./query";
import type { Puzzle } from "./types";

export interface PuzzleTableQuery {
  minRating?: number;
  maxRating?: number;
  theme?: string;
  limit?: number;
  seed?: number;
  exclude?: string[];
  /**
   * SIG-1179: when true, read via the `puzzles_unseen` RPC (signed-in caller)
   * so the account's seen ledger is excluded server-side without downloading
   * the id set. The caller's `exclude` (session ids) still applies on top.
   * Falls back to `puzzles_window` when the RPC is unavailable.
   */
  unseen?: boolean;
}

let warnedCompileFailure = false;
let warnedEmptyTable = false;
let warnedBadIntro = false;

function warnBadIntroOnce(id: string): void {
  if (warnedBadIntro) {
    return;
  }
  warnedBadIntro = true;
  console.warn(
    `[puzzles] row ${id} carries a bad initialFen/lastMove pair; serving it without the intro animation ` +
      "(further bad pairs are not logged)",
  );
}

function withoutIntro(puzzle: Puzzle): Puzzle {
  return { id: puzzle.id, fen: puzzle.fen, moves: puzzle.moves, rating: puzzle.rating, themes: puzzle.themes };
}

/**
 * SIG-1759: `compilePuzzle` is strict about the optional intro (both fields,
 * legal UCI, landing exactly on `fen`) because the built-in catalog is
 * developer data. Table rows are served data instead: a bad pair drops the
 * intro animation but must never break the puzzle. So when a row with an
 * intro fails to compile, retry without it; if that compiles, the intro was
 * the problem and the puzzle is served without the animation. A row that
 * still fails is genuinely broken and the error propagates. No error-message
 * matching, and rows compile once on the happy path.
 */
function compileServedPuzzle(puzzle: Puzzle): CompiledPuzzle {
  try {
    return compilePuzzle(puzzle);
  } catch (error) {
    if (puzzle.initialFen === undefined && puzzle.lastMove === undefined) {
      throw error;
    }
    const compiled = compilePuzzle(withoutIntro(puzzle));
    warnBadIntroOnce(puzzle.id);
    return compiled;
  }
}

/** The raw-`Puzzle` form of {@link compileServedPuzzle}: a bad pair is stripped. */
function withValidIntro(puzzle: Puzzle): Puzzle {
  if (puzzle.initialFen === undefined && puzzle.lastMove === undefined) {
    return puzzle;
  }
  try {
    return compileServedPuzzle(puzzle).initialFen === null ? withoutIntro(puzzle) : puzzle;
  } catch {
    return puzzle;
  }
}

function warnEmptyTableOnce(): void {
  if (warnedEmptyTable) {
    return;
  }
  warnedEmptyTable = true;
  console.warn(
    "[puzzles] puzzles_unseen returned no rows and puzzles_window has none for the same window: " +
      "public.puzzles looks empty/unloaded (see docs/puzzles.md). Falling back to the built-in catalog.",
  );
}

function warnCompileOnce(message: string): void {
  if (warnedCompileFailure) {
    return;
  }
  warnedCompileFailure = true;
  console.warn(`[puzzles] ${message}`);
}

/**
 * SIG-1102: read puzzles from `public.puzzles` via the `puzzles_window`
 * seed-stable sampler.
 *
 * SIG-1179: with `options.unseen`, the signed-in caller's seen ledger is
 * excluded server-side via `puzzles_unseen` (same filters, same seed-stable
 * order, plus the anti-join).
 *
 * Return contract:
 * - `null` — the table is unavailable (no client, RPC error, or RPC
 *   unavailable). Callers fall back to the compiled catalog.
 * - `CompiledPuzzle[]` (possibly empty) — the signed-in `puzzles_unseen`
 *   path resolved authoritatively. An empty array means the window HAS
 *   puzzles but the caller has seen them all: callers widen the window /
 *   surface the exhausted state and must NOT fall back to unfiltered
 *   sources, which would re-serve seen puzzles.
 *
 * SIG-1243: an empty `puzzles_unseen` result is only trusted as "all seen"
 * after a probe of `puzzles_window` (same window, no exclude) finds rows. If
 * the window has no rows at all the table is empty/unloaded, so this returns
 * `null` and the route serves the built-in catalog, as for anonymous users.
 */
export async function queryPuzzleTable(options: PuzzleTableQuery = {}): Promise<CompiledPuzzle[] | null> {
  const publicClient = createPublicServerSupabase();
  if (!publicClient) {
    return null;
  }
  const args = {
    p_min: options.minRating ?? null,
    p_max: options.maxRating ?? null,
    p_theme: options.theme ?? null,
    p_limit: options.limit ?? 50,
    p_seed: options.seed ?? null,
    p_exclude: options.exclude && options.exclude.length > 0 ? options.exclude : null,
  };
  if (options.unseen) {
    try {
      // Authenticated (cookie-session) client so the RPC's
      // `(select auth.uid())` anti-join sees the caller.
      const authed = await createServerSupabase();
      if (authed) {
        const unseen = await authed.rpc("puzzles_unseen", args);
        if (!unseen.error && unseen.data) {
          // A non-empty result is authoritative. An empty one means "all seen"
          // only if the window has rows (probe below). Never fall through to `puzzles_window` here: it has no
          // seen anti-join and would re-serve the ledger ids just excluded.
          if (unseen.data.length > 0) {
            return compileRows(unseen.data);
          }
          // SIG-1243: zero unseen rows is ambiguous — "all seen" or "table
          // empty". Probe the same window without the seen/exclude filters.
          const probe = await publicClient.rpc("puzzles_window", {
            ...args,
            p_limit: 1,
            p_seed: null,
            p_exclude: null,
          });
          if (probe.error) {
            // Cannot tell the cases apart; a repeat-prone catalog beats a
            // false "you solved everything".
            return null;
          }
          if (probe.data && probe.data.length > 0) {
            return [];
          }
          warnEmptyTableOnce();
          return null;
        }
        // RPC error: fall through to puzzles_window below (best-effort).
      }
      // No authed client: fall through to puzzles_window below.
    } catch {
      // Fall through to puzzles_window below.
    }
  }
  const { data: windowed, error } = await publicClient.rpc("puzzles_window", args);
  if (error || !windowed || windowed.length === 0) {
    return null;
  }
  const compiled = compileRows(windowed);
  return compiled.length > 0 ? compiled : null;
}

function compileRows(
  rows: Array<{
    id: string;
    fen: string;
    moves: string[];
    rating: number;
    themes: string[];
    // SIG-1759: null on rows the backfill has not covered yet (and on
    // sources predating the columns); mapped to `undefined` so the puzzle
    // compiles exactly as before, animation skipped.
    initial_fen?: string | null;
    last_move?: string | null;
  }>,
): CompiledPuzzle[] {
  const compiled: CompiledPuzzle[] = [];
  for (const row of rows) {
    const themes = Array.isArray(row.themes) ? row.themes.filter(isPuzzleTheme) : [];
    if (themes.length === 0) {
      warnCompileOnce(`skipping row ${row.id} with no known themes`);
      continue;
    }
    try {
      compiled.push(
        compileServedPuzzle({
          id: row.id,
          fen: row.fen,
          moves: row.moves,
          rating: row.rating,
          themes,
          initialFen: row.initial_fen ?? undefined,
          lastMove: row.last_move ?? undefined,
        }),
      );
    } catch {
      warnCompileOnce(`skipping row ${row.id} that failed to compile`);
    }
  }
  return compiled;
}

/**
 * Single-row lookup for `?id=`.
 * Returns `null` when the table is unconfigured or the row does not exist;
 * rethrows Supabase read errors so the route can answer 503 instead of a false 404.
 */
export async function fetchPuzzleRowById(id: string): Promise<Puzzle | null> {
  const supabase = createPublicServerSupabase();
  if (!supabase) {
    return null;
  }
  const { data, error } = await supabase
    .from("puzzles")
    .select("id,fen,moves,rating,themes,popularity,nb_plays,initial_fen,last_move")
    .eq("id", id)
    .maybeSingle();
  if (error) {
    throw error;
  }
  if (!data) {
    return null;
  }
  const themes = Array.isArray(data.themes) ? data.themes.filter(isPuzzleTheme) : [];
  if (themes.length === 0) {
    return null;
  }
  // SIG-1759: null (pre-backfill rows) maps to `undefined` — no animation,
  // exactly the pre-column behaviour. A bad pair is stripped the same way.
  const puzzle: Puzzle = {
    id: data.id,
    fen: data.fen,
    moves: data.moves,
    rating: data.rating,
    themes,
  };
  if (data.initial_fen != null) {
    puzzle.initialFen = data.initial_fen;
  }
  if (data.last_move != null) {
    puzzle.lastMove = data.last_move;
  }
  return withValidIntro(puzzle);
}
