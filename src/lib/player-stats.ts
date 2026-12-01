import { Chess } from "chess.js";
import { START_FEN } from "@/src/chess/tree";
import { sanMovesFromPgn } from "@/src/chess/pgn-clean";
import type { ExplorerMoveRow } from "@/src/lib/explorer-types";
import type { PlayerColorFilter, PlayerGame, PlayerResultFilter } from "@/src/lib/player-types";

type IndexedHit = {
  san: string;
  uci: string;
  game: PlayerGame;
  playerMoved: boolean;
};

type IndexedMove = { san: string; uci: string; after: string; color: "w" | "b" };
type IndexedLine = { start: string; moves: IndexedMove[] };

const MAX_CACHED_TRANSITIONS = 8_192;
/** The tree follows each game through move 30; deeper positions are not indexed. */
export const MAX_INDEXED_PLIES = 60;
/** Replayed lines by game key, shared by every panel and batch (bounded, oldest first out). */
const MAX_CACHED_LINES = 20_000;
const indexedLines = new Map<string, IndexedLine | null>();

/** 32-bit FNV-1a: a short fingerprint of the move text, so keys stay small. */
function fingerprint(text: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

function lineKey(game: PlayerGame): string {
  // The move text's length and fingerprint keep the key safe even when two
  // sources reuse an id, without holding whole PGNs in memory.
  const text = game.moves ?? game.pgn ?? "";
  return `${game.source ?? ""}:${game.id}:${text.length}:${fingerprint(text)}`;
}

function rememberLine(key: string, line: IndexedLine | null): IndexedLine | null {
  if (indexedLines.size >= MAX_CACHED_LINES) {
    const oldest = indexedLines.keys().next().value;
    if (oldest !== undefined) indexedLines.delete(oldest);
  }
  indexedLines.set(key, line);
  return line;
}

export type PlayerPositionIndex = {
  moves: Map<string, IndexedHit[]>;
  games: Map<string, Map<string, PlayerGame>>;
};

export function filterPlayerGames(games: PlayerGame[], color: PlayerColorFilter, result: PlayerResultFilter) {
  return games.filter((game) =>
    (color === "all" || game.color === color) && (result === "all" || game.playerResult === result),
  );
}

export function normalizeFen(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

function sansForGame(game: PlayerGame): string[] {
  if (game.moves?.trim()) {
    return game.moves.trim().split(/\s+/).filter(Boolean);
  }
  if (game.pgn) {
    return sanMovesFromPgn(game.pgn);
  }
  return [];
}

function indexLine(chess: Chess, game: PlayerGame, transitions: Map<string, IndexedMove>): IndexedLine | null {
  const key = lineKey(game);
  const cached = indexedLines.get(key);
  if (cached !== undefined) return cached;
  const startFen = game.pgn?.match(/^\s*\[FEN "([^"]+)"\]/m)?.[1];
  if (startFen) {
    try {
      chess.load(startFen);
    } catch {
      return rememberLine(key, null);
    }
  }

  const sans = sansForGame(game);
  if (!game.pgn?.trim() && sans.length === 0) {
    return rememberLine(key, null);
  }

  const start = normalizeFen(startFen ? chess.fen() : START_FEN);
  const line: IndexedLine = { start, moves: [] };
  let position = start;
  let boardPosition = startFen ? start : null;
  for (const san of sans.slice(0, MAX_INDEXED_PLIES)) {
    const transition = `${position}:${san}`;
    let move = transitions.get(transition);
    if (!move) {
      // Common opening moves share a transition. Restore the board only when
      // the line diverges and chess.js is needed to resolve SAN again.
      if (boardPosition !== position) chess.load(position);
      try {
        const played = chess.move(san);
        move = {
          san: played.san,
          uci: `${played.from}${played.to}${played.promotion ?? ""}`,
          after: normalizeFen(played.after),
          color: played.color,
        };
      } catch {
        break;
      }
      boardPosition = move.after;
      if (transitions.size < MAX_CACHED_TRANSITIONS) transitions.set(transition, move);
    }
    line.moves.push(move);
    position = move.after;
  }
  return rememberLine(key, line);
}

/**
 * Replays the games the cache has not seen yet, yielding to the page every
 * few milliseconds so thousands of games never freeze it. After it resolves,
 * `buildPlayerIndex` on the same games only assembles cached lines.
 */
export async function indexPlayerLines(games: readonly PlayerGame[], signal?: AbortSignal, sliceMs = 12): Promise<void> {
  const chess = new Chess();
  const transitions = new Map<string, IndexedMove>();
  let sliceStart = performance.now();
  for (const game of games) {
    signal?.throwIfAborted();
    if (indexedLines.has(lineKey(game))) continue;
    chess.reset();
    indexLine(chess, game, transitions);
    if (performance.now() - sliceStart > sliceMs) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
      sliceStart = performance.now();
    }
  }
  signal?.throwIfAborted();
}

export function buildPlayerIndex(games: PlayerGame[]): PlayerPositionIndex {
  const index: PlayerPositionIndex = { moves: new Map(), games: new Map() };
  const chess = new Chess();
  const transitions = new Map<string, IndexedMove>();

  function recordPosition(fen: string, game: PlayerGame) {
    let reached = index.games.get(fen);
    if (!reached) {
      reached = new Map();
      index.games.set(fen, reached);
    }
    reached.set(game.id, game);
  }

  for (const game of games) {
    const line = indexLine(chess, game, transitions);
    if (!line) continue;
    let fen = line.start;
    const seen = new Set<string>();
    recordPosition(fen, game);
    for (const move of line.moves) {
      const key = `${fen}:${move.uci}`;
      if (!seen.has(key)) {
        const hit = { san: move.san, uci: move.uci, game, playerMoved: move.color === (game.color === "white" ? "w" : "b") };
        const hits = index.moves.get(fen);
        if (hits) hits.push(hit);
        else index.moves.set(fen, [hit]);
        seen.add(key);
      }
      fen = move.after;
      recordPosition(fen, game);
    }
  }
  return index;
}

export function playerMoveStatsFromIndex(
  index: PlayerPositionIndex,
  fen: string,
  playerMovesOnly = false,
  included?: ReadonlySet<PlayerGame>,
): ExplorerMoveRow[] {
  const hits = index.moves.get(normalizeFen(fen)) ?? [];
  const moves = new Map<
    string,
    { san: string; uci: string; white: number; draws: number; black: number; games: number }
  >();
  for (const hit of hits) {
    if ((playerMovesOnly && !hit.playerMoved) || (included && !included.has(hit.game))) continue;
    const current = moves.get(hit.uci) ?? {
      san: hit.san,
      uci: hit.uci,
      white: 0,
      draws: 0,
      black: 0,
      games: 0,
    };
    current.games += 1;
    if (hit.game.playerResult === "win") {
      current.white += 1;
    } else if (hit.game.playerResult === "draw") {
      current.draws += 1;
    } else if (hit.game.playerResult === "loss") {
      current.black += 1;
    }
    moves.set(hit.uci, current);
  }
  return [...moves.values()]
    .map((move) => ({ ...move, averageRating: null }))
    .sort((a, b) => b.games - a.games);
}

export function playerMoveStats(games: PlayerGame[], fen: string): ExplorerMoveRow[] {
  return playerMoveStatsFromIndex(buildPlayerIndex(games), fen);
}

export function playerGamesFromIndex(index: PlayerPositionIndex, fen: string, included?: ReadonlySet<PlayerGame>): PlayerGame[] {
  function date(game: PlayerGame): number {
    return game.playedAt ?? (game.year ? Date.UTC(game.year, (game.month ?? 1) - 1) : -Infinity);
  }
  return [...(index.games.get(normalizeFen(fen))?.values() ?? [])]
    .filter((game) => !included || included.has(game))
    .sort((a, b) => (date(b) - date(a)) || 0);
}
