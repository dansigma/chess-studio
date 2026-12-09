import "server-only";

import { createServerSupabase } from "@/src/lib/supabase/server";
import { PUZZLES } from "./puzzle-data";
import { queryPuzzleTable, type PuzzleTableQuery } from "./puzzle-store";
import { queryPuzzles, type PuzzleQueryOptions, type PuzzleQueryResult } from "./query";

/**
 * SIG-1102: table-first sampling. The `puzzles_window` function clamps to
 * 200 rows, so offset requests and large limits stay on the in-memory
 * catalog rather than silently truncating.
 *
 * SIG-1179: signed-in callers additionally exclude their account seen ledger
 * server-side (`puzzles_unseen` RPC) so large histories never download to the
 * client. Anonymous callers pass their local seen ids via `exclude` as before.
 * The response is user-specific in that case → `no-store`.
 *
 * Contract note: windowed table hits serve a single capped page, so
 * `total` is page-relative (`items.length`) on this path, while the catalog
 * fallback below keeps the pre-pagination total from `queryPuzzles`. No
 * client consumer reads `X-Total-Count`/envelope `total` today
 * (`loadPuzzleCatalog` only reads the array body), so the page-relative
 * total is safe; `route.test.ts` pins it.
 *
 * SIG-1734: extracted verbatim from app/api/puzzles/route.ts so the attempt
 * route resolves the daily puzzle over the exact pool GET serves, instead
 * of a second hardcoded catalog that can drift from it.
 */
export async function queryTableFirst(
  queryOpts: PuzzleQueryOptions,
): Promise<PuzzleQueryResult & { unseen?: boolean }> {
  const windowed = queryOpts.sample || queryOpts.minRating !== undefined || queryOpts.maxRating !== undefined;
  const limit = queryOpts.limit ?? 50;
  if (windowed && queryOpts.offset === undefined && limit <= 200) {
    const tableOpts: PuzzleTableQuery = {
      minRating: queryOpts.minRating,
      maxRating: queryOpts.maxRating,
      theme: queryOpts.theme,
      limit,
      exclude: queryOpts.exclude ? [...queryOpts.exclude] : undefined,
      seed: queryOpts.seed ?? (queryOpts.sample ? (Math.random() * 0xffffffff) >>> 0 : undefined),
    };
    let unseen = false;
    try {
      const authed = await createServerSupabase();
      const {
        data: { user },
      } = authed ? await authed.auth.getUser() : { data: { user: null } };
      if (user) {
        unseen = true;
      }
    } catch {
      // Anonymous: fall through with the public path below.
    }
    const table = await queryPuzzleTable({ ...tableOpts, unseen });
    if (table) {
      const excluded = queryOpts.exclude ? new Set(queryOpts.exclude) : null;
      const items = excluded ? table.filter((puzzle) => !excluded.has(puzzle.id)) : table;
      return { items, total: items.length, unseen };
    }
  }
  return queryPuzzles(PUZZLES, queryOpts);
}
