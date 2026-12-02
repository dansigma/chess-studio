import { Chess, DEFAULT_POSITION } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import { importPgn } from "@/src/chess/pgn";
import { pgnGameChunks, sanMovesFromPgn } from "@/src/chess/pgn-clean";
import { buildRepertoireIndex, type RepertoireOption } from "@/src/chess/repertoire-deviation";
import { fenKey } from "@/src/chess/tree";
import type { PlayerGame, PlayerSource } from "@/src/lib/player-types";
import { timeClassFromHeaders } from "@/src/lib/players/local-files";
import { sanMovesForGame } from "@/src/lib/prep/game-sans";
import {
  OPPONENT_HISTORY_MAX_PLY,
  gamePlayedAt,
  recencyWeight,
} from "@/src/lib/prep/opponent-model";

export type OpponentColor = "white" | "black";

export type OpponentResultCounts = {
  wins: number;
  draws: number;
  losses: number;
  unknown: number;
};

export type OpponentTreeMove = {
  san: string;
  uci: string;
  toKey: string;
  count: number;
  sources: Record<string, number>;
  timeControls: Record<string, number>;
  /** Present on moves at the opponent's turn. */
  recencyWeight?: number;
  /** Kish effective sample size: (sum w)^2 / sum(w^2). Present on opponent's turn. */
  effectiveN?: number;
  /** Results from the opponent's point of view. Present on opponent's turn. */
  results?: OpponentResultCounts;
  /** UTC ms timestamp of the most recent game playing this move, or null if undated. */
  lastPlayedAt?: number | null;
};

export type OpponentTreeNode = {
  key: string;
  fen: string;
  turn: "w" | "b";
  isOpponentTurn: boolean;
  games: number;
  moves: OpponentTreeMove[];
};

export type OpponentTree = {
  color: OpponentColor;
  startFen: string;
  rootKey: string;
  now: number;
  maxPly: number;
  totalGames: number;
  matchedGames: number;
  nodes: Record<string, OpponentTreeNode>;
};

export type BuildOpponentTreeOptions = {
  color: OpponentColor;
  start: string;
  now?: number;
  /** Maximum plies AFTER the start position (default 40). */
  maxPly?: number;
};

export type CommonPositionSuggestion = {
  fenKey: string;
  key: string;
  fen: string;
  count: number;
  recencyWeight: number;
  minPly: number;
  lastPlayedAt: number | null;
  repertoireMoves: RepertoireOption[];
  sources: Record<string, number>;
  timeControls: Record<string, number>;
};

export type SuggestCommonPositionsOptions = {
  color: OpponentColor;
  now?: number;
  /** Maximum plies from the start of each game (default 40). */
  maxPly?: number;
  /** Include the initial root position if present in the repertoire (default true). */
  includeRoot?: boolean;
};

export type ParsePgnGamesOptions = {
  /** Default color if `playerName` is not given. */
  color?: OpponentColor;
  /** If set, only keep games where White or Black matches this name, setting `color` accordingly. */
  playerName?: string;
  /** Override source label when not inferred from PGN headers. */
  source?: PlayerSource | "pgn";
};

type MoveAccumulator = {
  san: string;
  uci: string;
  toKey: string;
  count: number;
  sources: Record<string, number>;
  timeControls: Record<string, number>;
  sumWeight: number;
  sumWeightSq: number;
  results: OpponentResultCounts;
  lastPlayedAt: number | null;
};

type NodeAccumulator = {
  key: string;
  fen: string;
  turn: "w" | "b";
  isOpponentTurn: boolean;
  games: number;
  moves: Map<string, MoveAccumulator>;
};

function keyHex(key: bigint): string {
  return key.toString(16).padStart(16, "0");
}

function incrementRecord(record: Record<string, number>, key: string): void {
  record[key] = (record[key] ?? 0) + 1;
}

function normalizeSource(source: string | undefined): string {
  if (!source) return "pgn";
  if (source === "xadrez-digital") return "xd";
  return source;
}

function normalizeTimeControl(timeClass: string | null | undefined): string {
  const trimmed = timeClass?.trim().toLowerCase();
  return trimmed || "unknown";
}

function resolveOutcome(
  game: Pick<PlayerGame, "color" | "playerResult" | "winner">,
  opponentColor: OpponentColor,
): keyof OpponentResultCounts {
  if (game.playerResult && game.color === opponentColor) {
    if (game.playerResult === "win") return "wins";
    if (game.playerResult === "draw") return "draws";
    if (game.playerResult === "loss") return "losses";
  }
  if (game.winner === "draw") return "draws";
  if (game.winner === opponentColor) return "wins";
  if (game.winner === "white" || game.winner === "black") return "losses";
  return "unknown";
}

/**
 * Resolves a start position given either a FEN string or a move sequence
 * (e.g. `"1. e4 c5 2. Nf3 d6"` or `"e4 c5 Nf3 d6"`). Empty string resolves to
 * the standard starting position.
 */
export function resolveStartPosition(start: string): { fen: string; key: bigint; keyHex: string; turn: "w" | "b" } {
  const trimmed = start.trim();
  if (!trimmed) {
    const board = new Chess();
    const key = bookKey(board.fen());
    return { fen: board.fen(), key, keyHex: keyHex(key), turn: board.turn() };
  }
  try {
    const board = new Chess(trimmed);
    const fen = board.fen();
    const key = bookKey(fen);
    return { fen, key, keyHex: keyHex(key), turn: board.turn() };
  } catch {
    // Fall through to move-sequence parsing.
  }

  const sans = sanMovesFromPgn(trimmed);
  if (sans.length === 0) {
    throw new Error(`Invalid start position or moves: "${start}"`);
  }
  const board = new Chess();
  for (const san of sans) {
    try {
      board.move(san);
    } catch {
      throw new Error(`Invalid move "${san}" in start sequence "${start}"`);
    }
  }
  const fen = board.fen();
  const key = bookKey(fen);
  return { fen, key, keyHex: keyHex(key), turn: board.turn() };
}

function replaySetup(game: PlayerGame): { board: Chess; sans: string[] } | null {
  const board = new Chess();
  let sans: string[];
  try {
    const startFen = game.pgn?.match(/^\s*\[FEN "([^"]+)"\]/m)?.[1];
    if (startFen) board.load(startFen);
    sans = sanMovesForGame(game);
  } catch {
    return null;
  }
  if (sans.length === 0) return null;
  return { board, sans };
}

function getOrCreateNode(
  nodes: Map<string, NodeAccumulator>,
  hex: string,
  fen: string,
  turn: "w" | "b",
  opponentSide: "w" | "b",
): NodeAccumulator {
  let node = nodes.get(hex);
  if (!node) {
    node = {
      key: hex,
      fen,
      turn,
      isOpponentTurn: turn === opponentSide,
      games: 0,
      moves: new Map(),
    };
    nodes.set(hex, node);
  }
  return node;
}

/**
 * Builds the opponent's opening tree starting from `options.start` up to
 * `options.maxPly` (default 40) plies AFTER the start position. Transpositions
 * reaching the same position key are merged into a single node.
 */
export function buildOpponentTree(
  games: readonly PlayerGame[],
  options: BuildOpponentTreeOptions,
): OpponentTree {
  const now = options.now ?? Date.now();
  const maxPly = options.maxPly ?? OPPONENT_HISTORY_MAX_PLY;
  const start = resolveStartPosition(options.start);
  const opponentSide: "w" | "b" = options.color === "white" ? "w" : "b";

  const nodes = new Map<string, NodeAccumulator>();
  getOrCreateNode(nodes, start.keyHex, start.fen, start.turn, opponentSide);

  const seenGames = new Set<string>();
  let totalGames = 0;
  let matchedGames = 0;

  for (const game of games) {
    if (game.color !== options.color) continue;
    const id = `${game.source ?? ""}:${game.id}`;
    if (seenGames.has(id)) continue;

    const playedAt = gamePlayedAt(game);
    if (playedAt > now) continue;

    const replayed = replaySetup(game);
    if (!replayed) continue;
    seenGames.add(id);
    totalGames += 1;

    const { board, sans } = replayed;
    let startPly = -1;
    if (bookKey(board.fen()) === start.key) {
      startPly = 0;
    } else {
      for (let ply = 0; ply < sans.length; ply += 1) {
        try {
          board.move(sans[ply]);
        } catch {
          break;
        }
        if (bookKey(board.fen()) === start.key) {
          startPly = ply + 1;
          break;
        }
      }
    }
    if (startPly === -1) continue;
    matchedGames += 1;

    const weight = recencyWeight(playedAt, now);
    const validPlayedAt = Number.isFinite(playedAt) ? playedAt : null;
    const outcome = resolveOutcome(game, options.color);
    const sourceLabel = normalizeSource(game.source);
    const tcLabel = normalizeTimeControl(game.timeClass);

    const endPly = Math.min(sans.length, startPly + maxPly);
    const seenPositions = new Set<string>();

    for (let ply = startPly; ply <= endPly; ply += 1) {
      const fen = board.fen();
      const hex = keyHex(bookKey(fen));
      const firstVisit = !seenPositions.has(hex);
      const node = getOrCreateNode(nodes, hex, fen, board.turn(), opponentSide);
      if (firstVisit) {
        seenPositions.add(hex);
        node.games += 1;
      }
      if (ply === endPly) break;

      let played;
      try {
        played = board.move(sans[ply]);
      } catch {
        break;
      }

      if (!firstVisit) continue;
      const toHex = keyHex(bookKey(board.fen()));
      const uci = played.lan;
      let move = node.moves.get(uci);
      if (!move) {
        move = {
          san: played.san,
          uci,
          toKey: toHex,
          count: 0,
          sources: {},
          timeControls: {},
          sumWeight: 0,
          sumWeightSq: 0,
          results: { wins: 0, draws: 0, losses: 0, unknown: 0 },
          lastPlayedAt: null,
        };
        node.moves.set(uci, move);
      }

      move.count += 1;
      incrementRecord(move.sources, sourceLabel);
      incrementRecord(move.timeControls, tcLabel);

      if (node.isOpponentTurn) {
        move.sumWeight += weight;
        move.sumWeightSq += weight * weight;
        move.results[outcome] += 1;
        if (validPlayedAt !== null && (move.lastPlayedAt === null || validPlayedAt > move.lastPlayedAt)) {
          move.lastPlayedAt = validPlayedAt;
        }
      }
    }
  }

  const finalized: Record<string, OpponentTreeNode> = {};
  for (const [hex, node] of nodes) {
    const moves: OpponentTreeMove[] = [...node.moves.values()].map((m) => {
      const base: OpponentTreeMove = {
        san: m.san,
        uci: m.uci,
        toKey: m.toKey,
        count: m.count,
        sources: m.sources,
        timeControls: m.timeControls,
      };
      if (node.isOpponentTurn) {
        base.recencyWeight = m.sumWeight;
        base.effectiveN = m.sumWeightSq > 0 ? (m.sumWeight * m.sumWeight) / m.sumWeightSq : 0;
        base.results = m.results;
        base.lastPlayedAt = m.lastPlayedAt;
      }
      return base;
    });

    moves.sort((a, b) => {
      if (b.count !== a.count) return b.count - a.count;
      const weightDiff = (b.recencyWeight ?? 0) - (a.recencyWeight ?? 0);
      if (Math.abs(weightDiff) > 1e-12) return weightDiff;
      return a.san.localeCompare(b.san);
    });

    finalized[hex] = {
      key: node.key,
      fen: node.fen,
      turn: node.turn,
      isOpponentTurn: node.isOpponentTurn,
      games: node.games,
      moves,
    };
  }

  return {
    color: options.color,
    startFen: start.fen,
    rootKey: start.keyHex,
    now,
    maxPly,
    totalGames,
    matchedGames,
    nodes: finalized,
  };
}

/**
 * Indexes one or more PGN games/chapters from a user's repertoire PGN using
 * {@link buildRepertoireIndex}.
 */
export function indexRepertoirePgn(repertoirePgn: string): Map<string, RepertoireOption[]> {
  const chunks = pgnGameChunks(repertoirePgn);
  if (chunks.length === 0) return new Map();

  const merged = new Map<string, RepertoireOption[]>();
  const seenPerKey = new Map<string, Set<string>>();

  for (const chunk of chunks) {
    let index: ReturnType<typeof buildRepertoireIndex>;
    try {
      index = buildRepertoireIndex(importPgn(chunk).tree);
    } catch {
      // One malformed chapter must not discard the rest of the repertoire.
      continue;
    }
    for (const [fk, options] of index) {
      let entry = merged.get(fk);
      if (!entry) {
        entry = [];
        merged.set(fk, entry);
        seenPerKey.set(fk, new Set());
      }
      const seen = seenPerKey.get(fk)!;
      for (const option of options) {
        if (seen.has(option.uci)) continue;
        seen.add(option.uci);
        entry.push(option);
      }
    }
  }
  return merged;
}

/**
 * Finds repertoire positions that the opponent passes through in his games,
 * ordered by how often he reaches them (most-reached first).
 */
export function suggestCommonPositions(
  games: readonly PlayerGame[],
  repertoirePgn: string,
  options: SuggestCommonPositionsOptions,
): CommonPositionSuggestion[] {
  const repertoireIndex = indexRepertoirePgn(repertoirePgn);
  if (repertoireIndex.size === 0) return [];

  const now = options.now ?? Date.now();
  const maxPly = options.maxPly ?? OPPONENT_HISTORY_MAX_PLY;
  const includeRoot = options.includeRoot ?? true;
  const rootFenKey = fenKey(DEFAULT_POSITION);

  type SuggestionAcc = {
    fenKey: string;
    key: string;
    fen: string;
    count: number;
    recencyWeight: number;
    minPly: number;
    lastPlayedAt: number | null;
    repertoireMoves: RepertoireOption[];
    sources: Record<string, number>;
    timeControls: Record<string, number>;
  };

  const hits = new Map<string, SuggestionAcc>();
  const seenGames = new Set<string>();

  for (const game of games) {
    if (game.color !== options.color) continue;
    const id = `${game.source ?? ""}:${game.id}`;
    if (seenGames.has(id)) continue;

    const playedAt = gamePlayedAt(game);
    if (playedAt > now) continue;

    const replayed = replaySetup(game);
    if (!replayed) continue;
    seenGames.add(id);

    const { board, sans } = replayed;
    const weight = recencyWeight(playedAt, now);
    const validPlayedAt = Number.isFinite(playedAt) ? playedAt : null;
    const sourceLabel = normalizeSource(game.source);
    const tcLabel = normalizeTimeControl(game.timeClass);
    const lastPly = Math.min(sans.length, maxPly);
    const seenPositions = new Set<string>();

    for (let ply = 0; ply <= lastPly; ply += 1) {
      const fen = board.fen();
      const fk = fenKey(fen);
      if ((includeRoot || fk !== rootFenKey) && repertoireIndex.has(fk) && !seenPositions.has(fk)) {
        seenPositions.add(fk);
        let acc = hits.get(fk);
        if (!acc) {
          acc = {
            fenKey: fk,
            key: keyHex(bookKey(fen)),
            fen,
            count: 0,
            recencyWeight: 0,
            minPly: ply,
            lastPlayedAt: null,
            repertoireMoves: repertoireIndex.get(fk) ?? [],
            sources: {},
            timeControls: {},
          };
          hits.set(fk, acc);
        }
        acc.count += 1;
        acc.recencyWeight += weight;
        if (ply < acc.minPly) acc.minPly = ply;
        if (validPlayedAt !== null && (acc.lastPlayedAt === null || validPlayedAt > acc.lastPlayedAt)) {
          acc.lastPlayedAt = validPlayedAt;
        }
        incrementRecord(acc.sources, sourceLabel);
        incrementRecord(acc.timeControls, tcLabel);
      }

      if (ply === lastPly) break;
      try {
        board.move(sans[ply]);
      } catch {
        break;
      }
    }
  }

  return [...hits.values()].sort((a, b) => {
    if (b.count !== a.count) return b.count - a.count;
    const weightDiff = b.recencyWeight - a.recencyWeight;
    if (Math.abs(weightDiff) > 1e-12) return weightDiff;
    return a.minPly - b.minPly;
  });
}

const TAG_RE = /\[(\w+)\s+"((?:[^"\\]|\\.)*)"\s*\]/g;

function scanPgnHeaders(chunk: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of chunk.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (!trimmed.startsWith("[")) break;
    for (const match of trimmed.matchAll(TAG_RE)) {
      headers[match[1]] = match[2].replace(/\\(["\\])/g, "$1");
    }
  }
  return headers;
}

function parsePgnDate(raw: string | undefined): {
  playedAt: number | null;
  year: number | null;
  month: number | null;
} {
  if (!raw) return { playedAt: null, year: null, month: null };
  const match = /^(\d{4})[.-](\d{2}|\?\?)[.-](\d{2}|\?\?)$/.exec(raw.trim());
  if (!match) return { playedAt: null, year: null, month: null };
  const year = Number.parseInt(match[1], 10);
  if (!Number.isFinite(year) || year <= 0) return { playedAt: null, year: null, month: null };
  const month = match[2] === "??" ? null : Number.parseInt(match[2], 10);
  const day = match[3] === "??" ? null : Number.parseInt(match[3], 10);
  if (month !== null && (month < 1 || month > 12)) return { playedAt: null, year, month: null };
  if (day !== null && (day < 1 || day > 31)) return { playedAt: Date.UTC(year, (month ?? 1) - 1, 1), year, month };
  const playedAt = Date.UTC(year, (month ?? 1) - 1, day ?? 1);
  return { playedAt, year, month };
}

function inferSource(headers: Record<string, string>, fallback?: PlayerSource | "pgn"): PlayerSource | undefined {
  if (fallback && fallback !== "pgn") return fallback;
  const site = (headers.Site ?? "").toLowerCase();
  if (site.includes("lichess")) return "lichess";
  if (site.includes("chess.com")) return "chesscom";
  return undefined;
}

function parseWinner(result: string | undefined): "white" | "black" | "draw" | null {
  if (result === "1-0") return "white";
  if (result === "0-1") return "black";
  if (result === "1/2-1/2") return "draw";
  return null;
}

/**
 * Parses a multi-game PGN string into `PlayerGame[]` suitable for
 * {@link buildOpponentTree} and {@link suggestCommonPositions}.
 */
export function parsePgnToPlayerGames(pgnText: string, options: ParsePgnGamesOptions = {}): PlayerGame[] {
  const chunks = pgnGameChunks(pgnText);
  const targetPlayer = options.playerName?.trim().toLowerCase();
  const games: PlayerGame[] = [];

  for (let i = 0; i < chunks.length; i += 1) {
    const chunk = chunks[i];
    const headers = scanPgnHeaders(chunk);
    const whiteName = headers.White ?? "White";
    const blackName = headers.Black ?? "Black";

    let color: OpponentColor;
    if (targetPlayer) {
      if (whiteName.trim().toLowerCase() === targetPlayer) {
        color = "white";
      } else if (blackName.trim().toLowerCase() === targetPlayer) {
        color = "black";
      } else {
        continue;
      }
    } else if (options.color) {
      color = options.color;
    } else {
      throw new Error("parsePgnToPlayerGames needs either playerName or color");
    }

    const winner = parseWinner(headers.Result);
    const playerResult = winner === null ? null : winner === "draw" ? "draw" : winner === color ? "win" : "loss";
    // Online exports may carry an unknown UTCDate ("????.??.??") next to a valid Date.
    const utcDate = parsePgnDate(headers.UTCDate);
    const { playedAt, year, month } = utcDate.year !== null ? utcDate : parsePgnDate(headers.Date);
    const timeClass = timeClassFromHeaders({
      timeControl: headers.TimeControl ?? null,
      event: headers.Event ?? null,
    });
    const source = inferSource(headers, options.source);

    games.push({
      id: `pgn-${i + 1}`,
      source,
      winner,
      whiteName,
      whiteRating: headers.WhiteElo ? Number.parseInt(headers.WhiteElo, 10) || null : null,
      blackName,
      blackRating: headers.BlackElo ? Number.parseInt(headers.BlackElo, 10) || null : null,
      year,
      month,
      event: headers.Event ?? null,
      eco: headers.ECO ?? null,
      opening: headers.Opening ?? null,
      pgn: chunk,
      timeClass,
      color,
      playerResult,
      playedAt,
    });
  }

  return games;
}

function formatTagCounts(record: Record<string, number>): string {
  const entries = Object.entries(record).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return entries.map(([k, v]) => `${k}:${v}`).join(",");
}

function formatIsoDate(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return "undated";
  return new Date(ms).toISOString().slice(0, 10);
}

export type FormatTreeOptions = {
  /** Maximum depth (plies from root) to print in text mode (default 10). */
  maxDepth?: number;
  /** Minimum move count to print in text mode (default 1). */
  minCount?: number;
};

/** Formats an {@link OpponentTree} as indented human-readable text. */
export function formatOpponentTreeText(tree: OpponentTree, options: FormatTreeOptions = {}): string {
  const maxDepth = options.maxDepth ?? 10;
  const minCount = options.minCount ?? 1;
  const root = tree.nodes[tree.rootKey];
  const lines: string[] = [
    `Opponent (${tree.color}) from ${tree.startFen}`,
    `Games: ${tree.matchedGames}/${tree.totalGames} reached start | Nodes: ${Object.keys(tree.nodes).length} | Max ply after start: ${tree.maxPly}`,
  ];
  if (!root || root.moves.length === 0) {
    lines.push("  (no moves recorded)");
    return lines.join("\n");
  }

  const expandedLabel = new Map<string, string>();
  const activePath = new Set<string>([tree.rootKey]);

  function walk(nodeKey: string, depth: number, moveNumber: number, pathLabel: string): void {
    if (depth >= maxDepth) return;
    const node = tree.nodes[nodeKey];
    if (!node) return;
    const indent = "  ".repeat(depth + 1);
    const prefix = node.turn === "w" ? `${moveNumber}.` : `${moveNumber}...`;

    for (const move of node.moves) {
      if (move.count < minCount) continue;
      const moveLabel = `${prefix} ${move.san}`;
      const nextLabel = pathLabel ? `${pathLabel} ${moveLabel}` : moveLabel;
      const meta = `[src ${formatTagCounts(move.sources)} | tc ${formatTagCounts(move.timeControls)}]`;

      let stats: string;
      if (node.isOpponentTurn) {
        const res = move.results ?? { wins: 0, draws: 0, losses: 0, unknown: 0 };
        stats = `n=${move.count} w=${(move.recencyWeight ?? 0).toFixed(2)} eff=${(move.effectiveN ?? 0).toFixed(1)} W/D/L=${res.wins}/${res.draws}/${res.losses} last=${formatIsoDate(move.lastPlayedAt)} ${meta}`;
      } else {
        stats = `faced=${move.count} ${meta}`;
      }

      if (activePath.has(move.toKey)) {
        lines.push(`${indent}${moveLabel}  ${stats} -> [cycle]`);
        continue;
      }

      const seenAt = expandedLabel.get(move.toKey);
      if (seenAt) {
        lines.push(`${indent}${moveLabel}  ${stats} -> [transposition: ${seenAt}]`);
        continue;
      }

      lines.push(`${indent}${moveLabel}  ${stats}`);
      expandedLabel.set(move.toKey, nextLabel);
      activePath.add(move.toKey);
      const nextMoveNumber = node.turn === "b" ? moveNumber + 1 : moveNumber;
      walk(move.toKey, depth + 1, nextMoveNumber, nextLabel);
      activePath.delete(move.toKey);
    }
  }

  const startMoveNumber = Number.parseInt(tree.startFen.split(/\s+/)[5] ?? "1", 10) || 1;
  expandedLabel.set(tree.rootKey, "start");
  walk(tree.rootKey, 0, startMoveNumber, "");
  return lines.join("\n");
}

/** Formats common-position suggestions as indented human-readable text. */
export function formatCommonPositionsText(
  suggestions: readonly CommonPositionSuggestion[],
  limit = 20,
): string {
  const lines: string[] = [`Common positions (${suggestions.length} total):`];
  if (suggestions.length === 0) {
    lines.push("  (none)");
    return lines.join("\n");
  }
  const shown = suggestions.slice(0, limit);
  for (let i = 0; i < shown.length; i += 1) {
    const item = shown[i];
    const moves = item.repertoireMoves.map((m) => m.san).join(", ") || "(leaf)";
    lines.push(
      `  ${i + 1}. count=${item.count} w=${item.recencyWeight.toFixed(2)} ply=${item.minPly} last=${formatIsoDate(item.lastPlayedAt)} | fen=${item.fenKey} | rep=[${moves}]`,
    );
  }
  return lines.join("\n");
}
