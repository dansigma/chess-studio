// SIG-1773: the trust-strip counts shown on `/`, as checked-in constants
// tied to the documented production data (landing-stats.test.ts fails if
// the docs below stop supporting them — that is the anti-staleness guard).
//
// - Puzzles: production loads a ~60,000-puzzle subset of the Lichess
//   puzzle database (CC0) — docs/puzzles.md ("a ~60,000 puzzle subset")
//   and scripts/lichess-puzzles/build-subset.mjs (DEFAULT_SIZE = 60000).
// - Explorer games: the v3 Base Xadrez Digital build kept 11,420,052
//   games (docs/xd-database.md measured-builds table), and the active
//   release keeps those games: v4 is the position-index re-release of the
//   v3 games and v5 "keeps v4 game IDs, games" (docs/xd-database.md).
//   Live check 2026-12-11: production /api/xd-database/tree at the start
//   position reports total 11420052 under X-XD-Database-Version 5.
//
// The landing never shows these numbers raw: it rounds down ("mais de …")
// via the helpers below, so a small load shortfall cannot make it false.

export const LANDING_PUZZLE_COUNT = 60_000;
export const LANDING_EXPLORER_GAME_COUNT = 11_420_052;

function floorToStep(value: number, step: number): number {
  return Math.floor(value / step) * step;
}

const LANDING_PUZZLE_FLOOR = floorToStep(LANDING_PUZZLE_COUNT - 1, 10_000);

// The approximate puzzle count is rounded to the previous 10k boundary.
export function landingTrustVars() {
  return {
    thousands: LANDING_PUZZLE_FLOOR / 1_000,
    millions: Math.floor(LANDING_EXPLORER_GAME_COUNT / 1_000_000),
  };
}
