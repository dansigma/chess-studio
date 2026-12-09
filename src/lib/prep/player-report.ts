import type { PlayerGame } from "@/src/lib/player-types";
import { gamePoints, performancePct, ratedGameDelta } from "./elo-performance";
import { sanMovesForGame } from "./game-sans";

export type PlayerReport = {
  summary: {
    games: number;
    scorePct: number;
    performanceRating: number | null;
    drawPct: number;
    averageOpponentElo: number | null;
    firstYear: number | null;
    lastYear: number | null;
  };
  firstMoves: PlayerReportFirstMove[];
  bestLines: PlayerReportLine[];
  worstLines: PlayerReportLine[];
};

export type PlayerReportFirstMove = {
  san: string;
  games: number;
  wins: number;
  draws: number;
  losses: number;
  /** Actual minus expected score in percentage points, over games with both ratings. */
  performancePct: number | null;
  /** Black's replies, as a percentage of the games in this row with a recorded reply. */
  replies: { san: string; sharePct: number }[];
  firstYear: number | null;
  lastYear: number | null;
  /** Dated game counts in ascending year order. */
  trend: { year: number; games: number }[];
};

export type PlayerReportLine = {
  line: string[];
  opening: string | null;
  games: number;
  scorePct: number;
  performancePct: number;
  lastYear: number | null;
};

const MIN_RATED_GAMES = 3;
const MAX_PLIES = 20;
const MAX_LINES = 5;

type Results = { games: number; points: number; ratedGames: number; delta: number };
type FirstMove = Results & {
  wins: number;
  draws: number;
  losses: number;
  replies: Map<string, number>;
  years: Map<number, number>;
};
type Line = Results & {
  path: string[];
  names: Map<string, number>;
  lastYear: number | null;
};

function emptyResults(): Results {
  return { games: 0, points: 0, ratedGames: 0, delta: 0 };
}

function addResult(results: Results, points: number, delta: number | null): void {
  results.games += 1;
  results.points += points;
  if (delta !== null) {
    results.ratedGames += 1;
    results.delta += delta;
  }
}

function increment<T>(counts: Map<T, number>, key: T): void {
  counts.set(key, (counts.get(key) ?? 0) + 1);
}

function byFrequency(counts: Map<string, number>): [string, number][] {
  return [...counts].sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b));
}

function pct(points: number, games: number): number {
  return games === 0 ? 0 : (100 * points) / games;
}

function reportYear(game: PlayerGame, now: number): number | null {
  const date = game.playedAt !== null && Number.isFinite(game.playedAt) ? game.playedAt :
    game.year === null ? NaN : Date.UTC(game.year, (game.month ?? 1) - 1);
  if (!Number.isFinite(date) || date > now) return null;
  return game.year ?? new Date(date).getUTCFullYear();
}

function firstMoveRow(san: string, row: FirstMove): PlayerReportFirstMove {
  const replyCount = [...row.replies.values()].reduce((total, count) => total + count, 0);
  const trend = [...row.years].sort(([a], [b]) => a - b).map(([year, games]) => ({ year, games }));
  return {
    san,
    games: row.games,
    wins: row.wins,
    draws: row.draws,
    losses: row.losses,
    performancePct: performancePct(row.delta, row.ratedGames, MIN_RATED_GAMES),
    replies: byFrequency(row.replies).map(([reply, count]) => ({ san: reply, sharePct: pct(count, replyCount) })),
    firstYear: trend[0]?.year ?? null,
    lastYear: trend.at(-1)?.year ?? null,
    trend,
  };
}

function distinctLines(lines: Map<string, Line>): PlayerReportLine[] {
  const candidates: { key: string; stats: Line; delta: number }[] = [];
  for (const [key, stats] of lines) {
    const delta = performancePct(stats.delta, stats.ratedGames, MIN_RATED_GAMES);
    if (delta !== null) candidates.push({ key, stats, delta });
  }
  // Resolve overlapping paths by support before ranking by signed delta.
  candidates.sort((a, b) => b.stats.games - a.stats.games ||
    Math.abs(b.delta) - Math.abs(a.delta) ||
    b.stats.path.length - a.stats.path.length || a.key.localeCompare(b.key));

  const selected: PlayerReportLine[] = [];
  const selectedKeys = new Set<string>();
  const selectedPrefixes = new Set<string>();
  for (const { key, stats, delta } of candidates) {
    if (selectedPrefixes.has(key)) continue;
    const prefixes = stats.path.slice(1).map((_, index) => stats.path.slice(0, index + 1).join(" "));
    if (prefixes.some((prefix) => selectedKeys.has(prefix))) continue;
    selectedKeys.add(key);
    for (const prefix of prefixes) selectedPrefixes.add(prefix);
    selected.push({
      line: stats.path,
      opening: byFrequency(stats.names)[0]?.[0] ?? null,
      games: stats.games,
      scorePct: pct(stats.points, stats.games),
      performancePct: delta,
      lastYear: stats.lastYear,
    });
  }
  return selected;
}

/**
 * Builds a report from one colour's games. Dates after `now` (epoch ms) are
 * omitted from the year ranges and trends. Undated games still count in results.
 * Lines start with a complete opening move and extend through at most 20 plies.
 */
export function buildPlayerReport(
  games: readonly PlayerGame[],
  playerColor: PlayerGame["color"],
  now: number,
): PlayerReport {
  const firstMoves = new Map<string, FirstMove>();
  const lines = new Map<string, Line>();
  let total = 0;
  let points = 0;
  let draws = 0;
  let opponentRatingSum = 0;
  let opponentRatedGames = 0;
  let opponentRatedPoints = 0;
  let firstYear: number | null = null;
  let lastYear: number | null = null;

  for (const game of games) {
    if (game.color !== playerColor) continue;
    const score = gamePoints(game.playerResult);
    const [playerRating, opponentRating] = playerColor === "white"
      ? [game.whiteRating, game.blackRating]
      : [game.blackRating, game.whiteRating];
    const delta = ratedGameDelta(score, playerRating, opponentRating);
    const year = reportYear(game, now);
    total += 1;
    points += score;
    if (game.playerResult === "draw") draws += 1;
    if (opponentRating !== null && Number.isFinite(opponentRating)) {
      opponentRatingSum += opponentRating;
      opponentRatedGames += 1;
      opponentRatedPoints += score;
    }
    if (year !== null) {
      firstYear = Math.min(firstYear ?? year, year);
      lastYear = Math.max(lastYear ?? year, year);
    }

    const moves = sanMovesForGame(game).slice(0, MAX_PLIES);
    const [firstMove, reply] = moves;
    if (firstMove === undefined) continue;
    let row = firstMoves.get(firstMove);
    if (!row) {
      row = { ...emptyResults(), wins: 0, draws: 0, losses: 0, replies: new Map(), years: new Map() };
      firstMoves.set(firstMove, row);
    }
    addResult(row, score, delta);
    if (game.playerResult === "win") row.wins += 1;
    if (game.playerResult === "draw") row.draws += 1;
    if (game.playerResult === "loss") row.losses += 1;
    if (reply !== undefined) increment(row.replies, reply);
    if (year !== null) increment(row.years, year);

    const opening = game.opening?.trim();
    let key = firstMove;
    for (let ply = 1; ply < moves.length; ply += 1) {
      key += ` ${moves[ply]}`;
      let line = lines.get(key);
      if (!line) {
        line = { ...emptyResults(), path: moves.slice(0, ply + 1), names: new Map(), lastYear: null };
        lines.set(key, line);
      }
      addResult(line, score, delta);
      if (opening) increment(line.names, opening);
      if (year !== null) line.lastYear = Math.max(line.lastYear ?? year, year);
    }
  }

  const averageOpponent = opponentRatedGames === 0 ? null : opponentRatingSum / opponentRatedGames;
  // Invert the Elo curve, bounding the adjustment for perfect or zero scores.
  const odds = opponentRatedPoints / (opponentRatedGames - opponentRatedPoints);
  const adjustment = Math.max(-800, Math.min(800, 400 * Math.log10(odds)));
  const candidates = distinctLines(lines);
  return {
    summary: {
      games: total,
      scorePct: pct(points, total),
      performanceRating: averageOpponent === null ? null : Math.round(averageOpponent + adjustment),
      drawPct: pct(draws, total),
      averageOpponentElo: averageOpponent === null ? null : Math.round(averageOpponent),
      firstYear,
      lastYear,
    },
    firstMoves: [...firstMoves.entries()].map(([san, row]) => firstMoveRow(san, row))
      .sort((a, b) => b.games - a.games || a.san.localeCompare(b.san)),
    // SIG-1755: the ranked lists are disjoint by sign — a line with a
    // negative delta never appears under "best" (and vice versa), and a
    // zero-delta line appears in neither.
    bestLines: candidates.filter((line) => line.performancePct > 0)
      .sort((a, b) => b.performancePct - a.performancePct).slice(0, MAX_LINES),
    worstLines: candidates.filter((line) => line.performancePct < 0)
      .sort((a, b) => a.performancePct - b.performancePct).slice(0, MAX_LINES),
  };
}
