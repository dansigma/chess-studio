import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import type { PlayerGame } from "@/src/lib/player-types";
import { sanMovesForGame } from "./game-sans";
import { MAIA_BANDS, type EvaluatedMove, type MaiaBand, type OpeningPrepTable, type Wdl } from "./opening-prep-table";

const PRIOR_STRENGTH = 1;
const BOOK_WEIGHT = 0.5;
export const RECENCY_HALF_LIFE_MONTHS = 18;
const MS_PER_DAY = 86_400_000;
const MS_PER_MONTH = (365.2425 / 12) * MS_PER_DAY;
const OUT_OF_PREPARATION_THRESHOLD = 0.5;
export const ERROR_REGRET_THRESHOLD = 0.10;
export const REGRET_CALIBRATION_FACTOR = 0.5;
/** MultiPV of the shipped table: a full set of lines means other legal moves exist. */
const TABLE_LINES = 5;

export const DRAW_WEIGHTS = { win: 0.25, balanced: 0.5, solid: 0.7 } as const;
export type GameGoal = keyof typeof DRAW_WEIGHTS;

type HistoryEntry = {
  own: Map<string, number>;
  games: number;
  otherSide: boolean;
};
export type OpponentHistory = ReadonlyMap<bigint, {
  own: ReadonlyMap<string, number>;
  games?: number;
  otherSide: boolean;
}>;
export type Opponent = { rating: number; history: OpponentHistory };
export type MovePolicy = ReadonlyMap<string, number>;
type TableResult = OpeningPrepTable | "unavailable";

/** The search and the preparation board stop at ply 40, so later positions are never read. */
export const OPPONENT_HISTORY_MAX_PLY = 40;
/** Games replayed between yields in the async builder. */
const HISTORY_CHUNK = 10;

type HistoryBuild = { history: Map<bigint, HistoryEntry>; seenGames: Set<string>; now: number; maxPly: number };

export function gamePlayedAt(game: Pick<PlayerGame, "playedAt" | "year" | "month">): number {
  return game.playedAt ?? (game.year ? Date.UTC(game.year, (game.month ?? 1) - 1) : NaN);
}

export function recencyWeight(playedAt: number, now: number, halfLifeMonths = RECENCY_HALF_LIFE_MONTHS): number {
  if (!Number.isFinite(playedAt) || playedAt > now) return 0;
  // The backtest measures age in UTC calendar days.
  const ageMonths = (Math.floor(now / MS_PER_DAY) - Math.floor(playedAt / MS_PER_DAY)) * MS_PER_DAY / MS_PER_MONTH;
  return Number.isFinite(ageMonths) ? 0.5 ** (ageMonths / halfLifeMonths) : 0;
}

function addGame(build: HistoryBuild, game: PlayerGame): void {
  const { history, seenGames, now, maxPly } = build;
  const id = `${game.source ?? ""}:${game.id}`;
  if (seenGames.has(id)) return;
  const board = new Chess();
  let sans: string[];
  try {
    const startFen = game.pgn?.match(/^\s*\[FEN "([^"]+)"\]/m)?.[1];
    if (startFen) board.load(startFen);
    sans = sanMovesForGame(game);
  } catch {
    return;
  }
  if (!sans.length && !game.pgn?.trim()) return;
  seenGames.add(id);

  const playedAt = gamePlayedAt(game);
  if (playedAt > now) return;
  const weight = recencyWeight(playedAt, now);
  const playerColor = game.color === "white" ? "w" : "b";
  const seen = new Set<bigint>();
  const lastPly = Math.min(sans.length, maxPly);
  for (let ply = 0; ply <= lastPly; ply += 1) {
    const fen = board.fen();
    const key = bookKey(fen);
    const otherSide = board.turn() !== playerColor;
    const entry = history.get(key) ?? { own: new Map(), otherSide: false, games: 0 };
    history.set(key, entry);
    const firstOwnVisit = !otherSide && !seen.has(key);
    if (otherSide) entry.otherSide = true;
    if (firstOwnVisit) {
      seen.add(key);
      entry.games += 1;
    }
    if (ply === lastPly) break;
    try {
      const played = board.move(sans[ply]);
      if (firstOwnVisit && weight) {
        const uci = played.lan;
        entry.own.set(uci, (entry.own.get(uci) ?? 0) + weight);
      }
    } catch {
      break;
    }
  }
}

/** Build once per opponent and reference time (UTC milliseconds). Undated games
 * contribute familiarity. Partial dates use the first day of the known period.
 * Only the first `maxPly` plies of each game count (default {@link OPPONENT_HISTORY_MAX_PLY}). */
export function buildOpponentHistory(
  games: readonly PlayerGame[],
  now: number,
  maxPly = OPPONENT_HISTORY_MAX_PLY,
): OpponentHistory {
  const build: HistoryBuild = { history: new Map(), seenGames: new Set(), now, maxPly };
  for (const game of games) addGame(build, game);
  return build.history;
}

/** Same result as {@link buildOpponentHistory} (including `maxPly`), yielding to the event loop between
 * small batches so a few hundred games never block the page. */
export async function buildOpponentHistoryAsync(
  games: readonly PlayerGame[],
  now: number,
  signal?: AbortSignal,
  maxPly = OPPONENT_HISTORY_MAX_PLY,
): Promise<OpponentHistory> {
  const build: HistoryBuild = { history: new Map(), seenGames: new Set(), now, maxPly };
  for (let start = 0; start < games.length; start += HISTORY_CHUNK) {
    signal?.throwIfAborted();
    const end = Math.min(start + HISTORY_CHUNK, games.length);
    for (let index = start; index < end; index += 1) addGame(build, games[index]);
    await new Promise<void>((resolve) => setTimeout(resolve, 0));
  }
  signal?.throwIfAborted();
  return build.history;
}

export function opponentMaiaBand(rating: number): MaiaBand {
  if (rating > 2500) return 2600;
  if (rating > 2300) return 2400;
  if (rating > 2100) return 2200;
  return MAIA_BANDS[0];
}

/** Position is a FEN. The counts book is optional, with Maia supplying the full prior when absent. */
export function opponentPolicy(
  position: string,
  opponent: Opponent,
  table: TableResult,
  countsBook: CountsBook | null = null,
): MovePolicy | "unknown" | "unavailable" {
  if (table === "unavailable") return table;
  const key = bookKey(position);
  const row = table.positionFor(key, opponentMaiaBand(opponent.rating));
  if (row === "unknown") return row;

  let legal: string[];
  try {
    legal = new Chess(position).moves({ verbose: true }).map(move => move.lan);
  } catch {
    return "unknown";
  }
  const saved = new Map(row.maia);
  const maia = legal.map(uci => saved.get(uci) ?? 0);
  const savedMass = maia.reduce((sum, p) => sum + p, 0);
  const omitted = legal.filter(uci => !saved.has(uci)).length;
  const tail = omitted ? Math.max(0, 1 - savedMass) / omitted : 0;
  const maiaTotal = savedMass + omitted * tail;

  const book = new Map(countsBook?.positionFor(key)?.moves.map(move => [move.uci, move.games]));
  const bookTotal = legal.reduce((sum, uci) => sum + (book.get(uci) ?? 0), 0);
  const own = opponent.history.get(key)?.own;
  const ownTotal = legal.reduce((sum, uci) => sum + (own?.get(uci) ?? 0), 0);

  return new Map(legal.map(uci => {
    const maiaP = maiaTotal ? (saved.get(uci) ?? tail) / maiaTotal : 1 / legal.length;
    const prior = bookTotal ? BOOK_WEIGHT * (book.get(uci) ?? 0) / bookTotal + (1 - BOOK_WEIGHT) * maiaP : maiaP;
    return [uci, ((own?.get(uci) ?? 0) + PRIOR_STRENGTH * prior) / (ownTotal + PRIOR_STRENGTH)];
  }));
}

export function expectedScore([win, draw]: Wdl, goal: GameGoal | number = "balanced"): number {
  return (win + (typeof goal === "number" ? goal : DRAW_WEIGHTS[goal]) * draw) / 1000;
}

/** Accepts the position's Stockfish lines. The shipped table supplies up to five.
 * With a full set of lines, policy mass on unevaluated moves is charged the worst
 * evaluated regret, a lower bound on its true regret (those moves rank below every
 * listed line). Fewer lines mean every legal move was evaluated. `coverage` is the
 * evaluated mass; a caller can supply more lines for the full backtest sum. */
export function difficulty(
  position: readonly EvaluatedMove[],
  policy: MovePolicy | "unknown" | "unavailable",
  goal: GameGoal | number = "balanced",
) {
  if (typeof policy === "string") return policy;
  if (!position.length) return "unknown";
  const ranked = position.map(move => ({
    ...move,
    // Native WDL and all three draw weights resolve to 1/20,000 E.
    score: Math.round(20_000 * expectedScore(move.wdl, goal)),
  })).sort((a, b) => b.score - a.score);
  const best = ranked[0].score;
  let lambda = 0;
  let rightMoveProbability = 0;
  let errorProbability = 0;
  let coverage = 0;
  for (const move of ranked) {
    const probability = policy.get(move.uci) ?? 0;
    const regret = (best - move.score) / 20_000;
    coverage += probability;
    lambda += probability * regret;
    if (regret === 0) rightMoveProbability += probability;
    if (regret >= ERROR_REGRET_THRESHOLD) errorProbability += probability;
  }
  const unevaluated = Math.max(0, 1 - coverage);
  const floor = ranked.length >= TABLE_LINES ? (best - ranked[ranked.length - 1].score) / 20_000 : 0;
  if (unevaluated > 1e-9 && floor > 0) {
    lambda += unevaluated * floor;
    if (floor >= ERROR_REGRET_THRESHOLD) errorProbability += unevaluated;
  }
  return {
    lambda,
    errorChance: lambda * REGRET_CALIBRATION_FACTOR,
    onlyMoveGap: (best - (ranked[1]?.score ?? best)) / 20_000,
    rightMoveProbability,
    errorProbability,
    coverage,
  };
}

export function outOfPreparation(position: string, opponent: Opponent): boolean {
  const own = opponent.history.get(bookKey(position))?.own;
  let total = 0;
  for (const count of own?.values() ?? []) total += count;
  return total < OUT_OF_PREPARATION_THRESHOLD;
}

export function familiarFromOtherSide(position: string, opponent: Opponent): boolean {
  return opponent.history.get(bookKey(position))?.otherSide ?? false;
}
