// SIG-1667 (epic SIG-1666, step 1/7): builds the move tree of an AI-generated
// course chapter from a root line, in the browser, with no UI and no comments
// or traps yet. The result is a plain JSON tree that later steps consume.
//
// - Opponent moves come from Base XD only (no Lichess, no rating filter: the XD
//   tree only holds games with a player >= 1800 or unrated, so popularity means
//   share of the database games). Children are ordered most played first and
//   only moves at or above a minimum share of the position's games are kept.
// - Our moves: exactly one per position, among the Stockfish MultiPV candidates
//   within the course profile's concession, preferring the best practical score
//   for our side in the database (moves with too few games are unscored, so a
//   few lucky games cannot beat a well-tested move).
// - A line ends when the budget runs out, the position leaves theory (small
//   sample), the game is over, or a move transposes into a position already in
//   the tree (compared by `bookKey`); a transposing node is a leaf that stores
//   where it transposes to.
// - Every node stores games and share, results, the Stockfish eval with its
//   principal variation and Maia's move probabilities. Stockfish, Maia and XD
//   results are cached by `bookKey` (in-flight requests included).
import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import { sanMovesFromPgn } from "@/src/chess/pgn-clean";
import type { PositionEval } from "@/src/chess/review-engine";
import { HISTORY_LENGTH } from "@/src/engine/maia/encode";
import { clampMaiaLines, type MaiaResult } from "@/src/engine/maia/protocol";
import { clampDepth, clampLines } from "@/src/engine/stockfish-client";
import {
  COURSE_PROFILE_CONCESSION_CP,
  DEFAULT_CHAPTER_TREE_BUDGET,
  DEFAULT_MAIA_LINES,
  DEFAULT_MIN_GAMES,
  DEFAULT_MIN_OPPONENT_SHARE,
  DEFAULT_MIN_PRACTICAL_GAMES,
  DEFAULT_STOCKFISH_DEPTH,
  DEFAULT_STOCKFISH_LINES,
  LEVEL_MAIA_ELO,
  type BuildChapterTreeInput,
  type ChapterMaiaEval,
  type ChapterResultCounts,
  type ChapterStockfishEval,
  type ChapterStockfishLine,
  type ChapterTree,
  type ChapterTreeDeps,
  type ChapterTreeNode,
  type ChapterXdMove,
  type ChapterXdPosition,
  type CourseLevelMaia,
} from "./types";

export * from "./types";

/** Scores at or beyond this many pawns are mate scores (see `scoreNumber`). */
const MATE_PAWNS = 900;

export function maiaEloForLevel(level: BuildChapterTreeInput["level"]): CourseLevelMaia {
  const mapped = LEVEL_MAIA_ELO[level];
  if (!mapped) throw new Error(`Unknown course level: ${String(level)}`);
  return { ...mapped };
}

export function keyHexOf(fen: string): string {
  return bookKey(fen).toString(16).padStart(16, "0");
}

function turnOf(fen: string): "w" | "b" {
  return fen.split(" ")[1] === "b" ? "b" : "w";
}

/** Mate in N from White's point of view, decoded from the pawn score. */
export function mateFromWhitePawns(whitePawns: number): number | null {
  if (Math.abs(whitePawns) < MATE_PAWNS) return null;
  const moves = Math.max(1, Math.round((10_000 - Math.abs(whitePawns)) / 10));
  return whitePawns > 0 ? moves : -moves;
}

/**
 * Expected score for our side from a database move row, or null when the move
 * was never played or has fewer than `minGames` games. `minGames: 0` disables
 * the sample rule (any played move is scored).
 */
export function practicalScore(
  move: Pick<ChapterXdMove, "games" | "white" | "draws" | "black"> | undefined,
  side: BuildChapterTreeInput["side"],
  minGames: number,
): number | null {
  if (!move || move.games <= 0 || move.games < minGames) return null;
  return ((side === "white" ? move.white : move.black) + 0.5 * move.draws) / move.games;
}

function sansFromUci(fen: string, pv: readonly string[]): string[] {
  const board = new Chess(fen);
  const sans: string[] = [];
  for (const uci of pv) {
    try {
      sans.push(board.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] }).san);
    } catch {
      break;
    }
  }
  return sans;
}

/** Root position plus the FEN history leading to it (oldest first), for Maia. */
function resolveRoot(rootLine: string): { fen: string; history: string[]; moves: string[] } {
  const trimmed = rootLine.trim();
  if (trimmed.includes("/")) {
    try {
      const fen = new Chess(trimmed).fen();
      return { fen, history: [fen], moves: [] };
    } catch {
      throw new Error(`Invalid root FEN: "${rootLine}"`);
    }
  }
  const board = new Chess();
  const history = [board.fen()];
  const moves: string[] = [];
  for (const san of sanMovesFromPgn(trimmed)) {
    try {
      moves.push(board.move(san).san);
    } catch {
      throw new Error(`Invalid move "${san}" in root line "${rootLine}"`);
    }
    history.push(board.fen());
  }
  return { fen: board.fen(), history, moves };
}

function cached<T>(cache: Map<string, Promise<T>>, key: string, load: () => Promise<T>): Promise<T> {
  let value = cache.get(key);
  if (!value) {
    value = load();
    cache.set(key, value);
  }
  return value;
}

export async function buildChapterTree(
  input: BuildChapterTreeInput,
  deps: ChapterTreeDeps,
): Promise<ChapterTree> {
  const { profile, side } = input;
  if (!(profile in COURSE_PROFILE_CONCESSION_CP)) {
    throw new Error(`Unknown chapter profile: ${String(profile)}`);
  }
  if (side !== "white" && side !== "black") {
    throw new Error(`Unknown course side: ${String(side)}`);
  }
  const concessionCp = COURSE_PROFILE_CONCESSION_CP[profile];
  const { elo: maiaElo, label: eloLabel } = maiaEloForLevel(input.level);

  const maxDepth = input.budget?.maxDepth ?? DEFAULT_CHAPTER_TREE_BUDGET.maxDepth;
  const maxNodes = input.budget?.maxNodes ?? DEFAULT_CHAPTER_TREE_BUDGET.maxNodes;
  if (!Number.isInteger(maxDepth) || maxDepth < 0) throw new Error(`Invalid budget.maxDepth: ${String(maxDepth)}`);
  if (!Number.isInteger(maxNodes) || maxNodes < 1) throw new Error(`Invalid budget.maxNodes: ${String(maxNodes)}`);
  const minOpponentShare = input.minOpponentShare ?? DEFAULT_MIN_OPPONENT_SHARE;
  if (!(minOpponentShare >= 0 && minOpponentShare <= 1)) {
    throw new Error(`Invalid minOpponentShare: ${String(minOpponentShare)}`);
  }
  const minGames = input.minGames ?? DEFAULT_MIN_GAMES;
  if (!Number.isInteger(minGames) || minGames < 0) throw new Error(`Invalid minGames: ${String(minGames)}`);
  const minPracticalGames = input.minPracticalGames ?? DEFAULT_MIN_PRACTICAL_GAMES;
  if (!Number.isInteger(minPracticalGames) || minPracticalGames < 0) {
    throw new Error(`Invalid minPracticalGames: ${String(minPracticalGames)}`);
  }

  const stockfishDepth = clampDepth(input.stockfishDepth ?? DEFAULT_STOCKFISH_DEPTH);
  const stockfishLines = clampLines(input.stockfishLines ?? DEFAULT_STOCKFISH_LINES);
  const maiaLines = clampMaiaLines(input.maiaLines ?? DEFAULT_MAIA_LINES);
  const signal = input.signal ?? new AbortController().signal;
  const ourTurn = side === "white" ? "w" : "b";
  signal.throwIfAborted();

  const start = resolveRoot(input.rootLine);
  const rootKey = keyHexOf(start.fen);

  const xdCache = new Map<string, Promise<ChapterXdPosition>>();
  const stockfishCache = new Map<string, Promise<ChapterStockfishEval | null>>();
  const maiaCache = new Map<string, Promise<ChapterMaiaEval | null>>();

  /** A failed engine call leaves the node without that evaluation, unless the build was cancelled. */
  async function softly<T>(load: () => Promise<T | null>): Promise<T | null> {
    try {
      return await load();
    } catch (error) {
      if (signal.aborted) throw error;
      return null;
    }
  }

  function getXd(fen: string, key: string): Promise<ChapterXdPosition> {
    return cached(xdCache, key, () => deps.xd(fen, signal));
  }

  function getStockfish(fen: string, key: string, legalMoves: number): Promise<ChapterStockfishEval | null> {
    return cached(stockfishCache, key, async () => {
      const raw: PositionEval | null = await softly(() =>
        deps.stockfish(fen, { depth: stockfishDepth, multiPv: stockfishLines, legalMoves, signal }),
      );
      const legal = new Map(new Chess(fen).moves({ verbose: true }).map((m) => [m.lan, m.san]));
      const lines: ChapterStockfishLine[] = (raw?.lines ?? []).flatMap((line) => {
        const uci = line.uci ?? line.pv?.[0];
        const san = uci ? legal.get(uci) : undefined;
        if (!uci || !san) return [];
        const pvUci = line.pv?.length ? [...line.pv] : [uci];
        return [{
          uci,
          san,
          pvUci,
          pvSan: sansFromUci(fen, pvUci),
          whitePawns: line.whitePawns,
          mate: mateFromWhitePawns(line.whitePawns),
        }];
      });
      if (!raw || lines.length === 0) return null;
      return { depth: raw.depth, lines, principalVariation: lines[0].pvSan };
    });
  }

  function getMaia(fens: readonly string[], key: string): Promise<ChapterMaiaEval | null> {
    // Keyed by position (bookKey), as the issue asks: a transposition reuses the
    // evaluation computed with the first path's history. Transposing nodes are
    // leaves that point at that first node, so the approximation stays local.
    return cached(maiaCache, key, async () => {
      const fen = fens[fens.length - 1];
      const raw: MaiaResult | null = await softly(() =>
        deps.maia(fens.slice(-HISTORY_LENGTH), { elo: maiaElo, oppoElo: maiaElo, lines: maiaLines, signal }),
      );
      if (!raw) return null;
      const legal = new Map(new Chess(fen).moves({ verbose: true }).map((m) => [m.lan, m.san]));
      return {
        elo: maiaElo,
        moves: raw.moves.flatMap((m) => {
          const san = legal.get(m.uci);
          return san ? [{ uci: m.uci, san, prob: m.prob }] : [];
        }),
        chances: raw.chances,
      };
    });
  }

  async function evaluate(fens: readonly string[], key: string) {
    const fen = fens[fens.length - 1];
    const legalMoves = new Chess(fen).moves().length;
    if (legalMoves === 0) return { stockfish: null, maia: null };
    const [stockfish, maia] = await Promise.all([getStockfish(fen, key, legalMoves), getMaia(fens, key)]);
    return { stockfish, maia };
  }

  const rootPosition = await getXd(start.fen, rootKey);
  const rootGames = rootPosition.total;

  let createdCount = 0;
  const root: ChapterTreeNode = {
    id: `n${createdCount++}`,
    fen: start.fen,
    key: rootKey,
    ply: 0,
    turn: turnOf(start.fen),
    isOurTurn: turnOf(start.fen) === ourTurn,
    move: null,
    games: rootGames,
    share: 1,
    rootShare: 1,
    results: { white: rootPosition.white, draws: rootPosition.draws, black: rootPosition.black },
    ...(await evaluate(start.history, rootKey)),
    practicalScore: null,
    transposesTo: null,
    transposesToKey: null,
    stopReason: null,
    children: [],
  };

  const seen = new Map<string, string>([[rootKey, root.id]]);
  type QueueItem = { node: ChapterTreeNode; history: string[] };
  const queue: QueueItem[] = [{ node: root, history: start.history }];

  async function createChild(
    parent: QueueItem,
    move: { uci: string; san: string; by: "our" | "opponent"; after: string },
    stats: { games: number; results: ChapterResultCounts; practicalScore: number | null },
  ): Promise<void> {
    const key = keyHexOf(move.after);
    const history = [...parent.history, move.after].slice(-HISTORY_LENGTH);
    const node: ChapterTreeNode = {
      id: `n${createdCount++}`,
      fen: move.after,
      key,
      ply: parent.node.ply + 1,
      turn: turnOf(move.after),
      isOurTurn: turnOf(move.after) === ourTurn,
      move: { uci: move.uci, san: move.san, by: move.by },
      games: stats.games,
      share: parent.node.games > 0 ? stats.games / parent.node.games : 0,
      rootShare: rootGames > 0 ? stats.games / rootGames : 0,
      results: stats.results,
      ...(await evaluate(history, key)),
      practicalScore: stats.practicalScore,
      transposesTo: null,
      transposesToKey: null,
      stopReason: null,
      children: [],
    };
    parent.node.children.push(node);
    const targetId = seen.get(key);
    if (targetId !== undefined) {
      node.transposesTo = targetId;
      node.transposesToKey = key;
      node.stopReason = "transposition";
      return;
    }
    seen.set(key, node.id);
    queue.push({ node, history });
  }

  // Breadth-first: the most-played replies near the root get the budget first.
  for (let index = 0; index < queue.length; index += 1) {
    signal.throwIfAborted();
    const item = queue[index];
    const { node } = item;

    const board = new Chess(node.fen);
    const legal = board.moves({ verbose: true });
    if (board.isGameOver() || legal.length === 0) {
      node.stopReason = "terminal";
      continue;
    }
    if (node.ply >= maxDepth) {
      node.stopReason = "max_depth";
      continue;
    }
    if (node.games < minGames) {
      node.stopReason = "out_of_theory";
      continue;
    }
    if (createdCount >= maxNodes) {
      node.stopReason = "max_nodes";
      continue;
    }

    const position = await getXd(node.fen, node.key);
    if (position.total < minGames) {
      node.stopReason = "out_of_theory";
      continue;
    }
    const legalByUci = new Map(legal.map((m) => [m.lan, m]));
    const byUci = new Map(position.moves.filter((m) => legalByUci.has(m.uci)).map((m) => [m.uci, m]));

    if (node.isOurTurn) {
      if (!node.stockfish) {
        // Our move must come from the engine (concession), so without an eval
        // the line ends here, flagged apart from "no candidate in concession".
        node.stopReason = "no_engine_eval";
        continue;
      }
      const lines = node.stockfish.lines;
      const sign = side === "white" ? 1 : -1;
      const bestCp = Math.max(...lines.map((line) => line.whitePawns * sign * 100));
      const candidates = lines
        .map((line, rank) => ({
          line,
          rank,
          concession: Math.round(bestCp - line.whitePawns * sign * 100),
          score: practicalScore(byUci.get(line.uci), side, minPracticalGames),
        }))
        .filter((c) => c.concession <= concessionCp && legalByUci.has(c.line.uci))
        .sort((a, b) =>
          (b.score ?? -1) - (a.score ?? -1) ||
          (byUci.get(b.line.uci)?.games ?? 0) - (byUci.get(a.line.uci)?.games ?? 0) ||
          a.concession - b.concession ||
          a.rank - b.rank,
        );
      const chosen = candidates[0];
      if (!chosen) {
        node.stopReason = "no_our_move";
        continue;
      }
      const legalMove = legalByUci.get(chosen.line.uci)!;
      const row = byUci.get(legalMove.lan);
      await createChild(
        item,
        { uci: legalMove.lan, san: legalMove.san, by: "our", after: legalMove.after },
        {
          games: row?.games ?? 0,
          results: { white: row?.white ?? 0, draws: row?.draws ?? 0, black: row?.black ?? 0 },
          practicalScore: chosen.score,
        },
      );
      continue;
    }

    const replies = [...byUci.values()]
      .filter((m) => m.games > 0 && m.games / position.total >= minOpponentShare)
      .sort((a, b) => b.games - a.games || a.san.localeCompare(b.san));
    if (replies.length === 0) {
      node.stopReason = position.moves.length ? "below_share_threshold" : "out_of_theory";
      continue;
    }
    for (const reply of replies) {
      if (createdCount >= maxNodes) break;
      signal.throwIfAborted();
      const legalMove = legalByUci.get(reply.uci)!;
      await createChild(
        item,
        { uci: legalMove.lan, san: legalMove.san, by: "opponent", after: legalMove.after },
        {
          games: reply.games,
          results: { white: reply.white, draws: reply.draws, black: reply.black },
          practicalScore: null,
        },
      );
    }
  }

  const flat = flattenChapterTree(root);
  return {
    kind: "ai-chapter-tree",
    version: 1,
    source: "xd",
    rootLine: input.rootLine,
    rootMoves: start.moves,
    startFen: start.fen,
    rootKey,
    side,
    level: input.level,
    eloLabel,
    maiaElo,
    profile,
    concessionCp,
    budget: { maxDepth, maxNodes },
    minOpponentShare,
    minGames,
    minPracticalGames,
    stats: {
      nodes: flat.length,
      leaves: flat.filter((n) => n.children.length === 0).length,
      transpositions: flat.filter((n) => n.transposesTo !== null).length,
      stockfishEvaluations: stockfishCache.size,
      maiaEvaluations: maiaCache.size,
      xdPositions: xdCache.size,
    },
    root,
  };
}

/** All nodes of a chapter tree in breadth-first (creation) order. */
export function flattenChapterTree(root: ChapterTreeNode): ChapterTreeNode[] {
  const out: ChapterTreeNode[] = [];
  const queue = [root];
  for (let index = 0; index < queue.length; index += 1) {
    out.push(queue[index]);
    queue.push(...queue[index].children);
  }
  return out;
}
