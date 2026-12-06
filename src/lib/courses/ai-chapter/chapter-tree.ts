// SIG-1667 / SIG-1668 (epic SIG-1666, steps 1-2/7): builds the move tree of an
// AI-generated course chapter from a root line, in the browser, with no UI and
// no comments yet. The result is a plain JSON tree that later steps consume.
//
// - Opponent moves come from Base XD only (no Lichess, no rating filter: the XD
//   tree only holds games with a player >= 1800 or unrated, so popularity means
//   share of the database games). Children are ordered most played first and
//   only moves at or above a minimum share of the position's games are kept.
// - Our moves: exactly one per position, among the Stockfish MultiPV candidates
//   within the course profile's concession, preferring the best practical score
//   for our side in the database (moves with too few games are unscored, so a
//   few lucky games cannot beat a well-tested move).
// - Traps (SIG-1668): after the main tree is built, each expanded opponent-to-move
//   main node is checked for moves that Maia plays often at the audience's level
//   and that lose at least the expected-score threshold according to Stockfish
//   (native WDL via `expectedScore`, with `whiteWinChance` fallback). Popular
//   main-line moves that qualify are marked `role: "trap"` in place (the main
//   line below is their refutation). Other qualifying moves are ranked by
//   relevance (reach x Maia probability x loss) and the best ones are added as
//   `role: "trap"` nodes within the profile limits, each with a Stockfish
//   refutation (`role: "refutation"`) until material is cleanly won, the
//   evaluation stabilizes in a quiet position, or the refutation ply cap is
//   reached.
// - A line ends when the budget runs out, the position leaves theory (small
//   sample), the game is over, or a move transposes into a position already in
//   the tree (compared by `bookKey`); a transposing node is a leaf that stores
//   where it transposes to.
// - Every node stores games and share, results, the Stockfish eval with its
//   principal variation and WDL, and Maia's move probabilities. Stockfish, Maia
//   and XD results are cached by `bookKey` (in-flight requests included).
import { Chess, type Move } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import { sanMovesFromPgn } from "@/src/chess/pgn-clean";
import type { PositionEval } from "@/src/chess/review-engine";
import { HISTORY_LENGTH } from "@/src/engine/maia/encode";
import { clampMaiaLines, type MaiaResult } from "@/src/engine/maia/protocol";
import { clampDepth, clampLines } from "@/src/engine/stockfish-client";
import { pickModelGame, selectModelGameNodes } from "./model-games";
import {
  COURSE_PROFILE_CONCESSION_CP,
  DEFAULT_CHAPTER_TREE_BUDGET,
  DEFAULT_MAIA_LINES,
  DEFAULT_MIN_GAMES,
  DEFAULT_MIN_OPPONENT_SHARE,
  DEFAULT_MIN_PRACTICAL_GAMES,
  DEFAULT_REFUTATION_MATERIAL_GAIN,
  DEFAULT_REFUTATION_STABILITY_ES,
  DEFAULT_STOCKFISH_DEPTH,
  DEFAULT_STOCKFISH_LINES,
  TRAP_CANDIDATE_POOL_FACTOR,
  LEVEL_MAIA_ELO,
  type BuildChapterTreeInput,
  type ChapterMaiaEval,
  type ChapterResultCounts,
  type ChapterStockfishEval,
  type ChapterStockfishLine,
  type ChapterTrapEvalSource,
  type ChapterTree,
  type ChapterTreeDeps,
  type ChapterTreeNode,
  type ChapterXdMove,
  type ChapterXdPosition,
  type CourseLevelMaia,
} from "./types";
import {
  isTacticalMove,
  lineExpectedScoreStm,
  opponentMoveLoss,
  ourExpectedScore,
  ourMaterialDiff,
  resolveTrapConfig,
} from "./traps";

export * from "./types";
export { lineExpectedScoreStm, opponentMoveLoss, ourExpectedScore, ourMaterialDiff } from "./traps";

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
  const trapConfig = resolveTrapConfig(profile, input.level, input.traps);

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

  let createdCount = 0;
  let trapsFoundCount = 0;
  let currentStage: "tree" | "traps" = "tree";
  // Progress is observational: a throwing listener never breaks the build.
  const emitProgress = () => {
    try {
      input.onProgress?.({
        stage: currentStage,
        positionsEvaluated: stockfishCache.size,
        trapsFound: trapsFoundCount,
        nodesCreated: createdCount,
      });
    } catch {
      // ignore listener errors
    }
  };
  emitProgress();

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
          wdl: line.wdl ? [line.wdl[0], line.wdl[1], line.wdl[2]] : null,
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

  const root: ChapterTreeNode = {
    id: `n${createdCount++}`,
    role: "main",
    fen: start.fen,
    key: rootKey,
    ply: 0,
    turn: turnOf(start.fen),
    isOurTurn: turnOf(start.fen) === ourTurn,
    move: null,
    trap: null,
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
  emitProgress();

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
      role: "main",
      fen: move.after,
      key,
      ply: parent.node.ply + 1,
      turn: turnOf(move.after),
      isOurTurn: turnOf(move.after) === ourTurn,
      move: { uci: move.uci, san: move.san, by: move.by },
      trap: null,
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
    emitProgress();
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

  // Phase 2 (SIG-1668): detect traps at expanded opponent-to-move main nodes
  // in BFS order (closest to the root / most-played lines first). Running after
  // Phase 1 keeps main theory first in line for `budget.maxNodes` and prevents
  // main lines from ever transposing into a trap or refutation node.
  async function buildRefutation(
    trapNode: ChapterTreeNode,
    trapHistory: string[],
    baselineMaterialOur: number,
    trapOurEs: number,
  ): Promise<void> {
    let current = trapNode;
    let currentHistory = trapHistory;
    let prevOurEs = trapOurEs;

    for (let refPly = 1; refPly <= trapConfig.maxRefutationPlies; refPly += 1) {
      signal.throwIfAborted();
      if (createdCount >= maxNodes) {
        current.stopReason = "max_nodes";
        return;
      }
      if (!current.stockfish || current.stockfish.lines.length === 0) {
        current.stopReason = "no_engine_eval";
        return;
      }
      const bestLine = current.stockfish.lines[0];
      const currentBoard = new Chess(current.fen);
      const legalMove = currentBoard.moves({ verbose: true }).find((m) => m.lan === bestLine.uci);
      if (!legalMove) {
        current.stopReason = "no_our_move";
        return;
      }

      const nextFen = legalMove.after;
      const nextKey = keyHexOf(nextFen);
      const nextHistory = [...currentHistory, nextFen].slice(-HISTORY_LENGTH);
      const nextNode: ChapterTreeNode = {
        id: `n${createdCount++}`,
        role: "refutation",
        fen: nextFen,
        key: nextKey,
        ply: current.ply + 1,
        turn: turnOf(nextFen),
        isOurTurn: turnOf(nextFen) === ourTurn,
        move: { uci: legalMove.lan, san: legalMove.san, by: current.isOurTurn ? "our" : "opponent" },
        trap: null,
        games: 0,
        share: 0,
        rootShare: 0,
        results: { white: 0, draws: 0, black: 0 },
        ...(await evaluate(nextHistory, nextKey)),
        practicalScore: null,
        transposesTo: null,
        transposesToKey: null,
        stopReason: null,
        children: [],
      };
      current.children.push(nextNode);

      const targetId = seen.get(nextKey);
      if (targetId !== undefined) {
        nextNode.transposesTo = targetId;
        nextNode.transposesToKey = nextKey;
        nextNode.stopReason = "transposition";
        return;
      }
      seen.set(nextKey, nextNode.id);

      const nextBoard = new Chess(nextFen);
      const nextLegal = nextBoard.moves({ verbose: true });
      if (nextBoard.isGameOver() || nextLegal.length === 0) {
        nextNode.stopReason = "terminal";
        return;
      }
      if (!nextNode.stockfish || nextNode.stockfish.lines.length === 0) {
        nextNode.stopReason = "no_engine_eval";
        return;
      }

      const nextBest = nextNode.stockfish.lines[0];
      const nextOur = ourExpectedScore(nextBest, nextNode.turn, ourTurn).score;
      const nextBestMove = nextLegal.find((m) => m.lan === nextBest.uci);

      // Stop as soon as our side has won >= 2 points of material cleanly
      // (opponent's best reply cannot immediately recapture it back) while
      // maintaining the trap advantage.
      if (!nextNode.isOurTurn && nextOur >= trapOurEs - DEFAULT_REFUTATION_STABILITY_ES) {
        const matGain = ourMaterialDiff(nextFen, side) - baselineMaterialOur;
        if (matGain >= DEFAULT_REFUTATION_MATERIAL_GAIN) {
          const matAfterOppBest = nextBestMove
            ? ourMaterialDiff(nextBestMove.after, side) - baselineMaterialOur
            : matGain;
          if (matAfterOppBest >= DEFAULT_REFUTATION_MATERIAL_GAIN) {
            nextNode.stopReason = "refutation_material_won";
            return;
          }
        }
      }

      // Stop once the refutation reaches a quiet position (not in check and
      // best move is non-tactical) whose expected score has stabilized.
      if (
        refPly >= 2 &&
        !nextBoard.isCheck() &&
        (!nextBestMove || !isTacticalMove(nextBestMove)) &&
        Math.abs(nextOur - prevOurEs) <= DEFAULT_REFUTATION_STABILITY_ES &&
        nextOur >= trapOurEs - DEFAULT_REFUTATION_STABILITY_ES
      ) {
        nextNode.stopReason = "refutation_stable";
        return;
      }

      if (refPly >= trapConfig.maxRefutationPlies) {
        nextNode.stopReason = "refutation_max_plies";
        return;
      }

      current = nextNode;
      currentHistory = nextHistory;
      prevOurEs = nextOur;
    }
  }

  // Trap selection runs in three steps:
  //  1. Popular blunders: a main-line opponent move (already in the tree from
  //     XD) that Maia plays often enough and that loses the threshold is marked
  //     `role: "trap"` in place. Its refutation is the main line below it (our
  //     chosen reply), so it adds no nodes and does not consume the trap caps.
  //  2. Collect: walk expanded opponent-to-move main nodes in BFS order and
  //     evaluate Maia candidates that are not in the tree yet. Collection stops
  //     once `TRAP_CANDIDATE_POOL_FACTOR * maxPerChapter` traps qualified, which
  //     bounds engine work on large trees.
  //  3. Build: rank the qualified candidates by relevance (how often the
  //     position is reached x how often Maia plays the move x how much it
  //     loses) and add the best ones within the per-position, per-chapter and
  //     node-budget limits, each with its refutation line.
  type TrapCandidate = {
    order: number;
    item: QueueItem;
    parentNode: ChapterTreeNode;
    maiaProb: number;
    legalMove: Move;
    afterFen: string;
    afterKey: string;
    afterSf: ChapterStockfishEval;
    afterOurEs: number;
    expectedScoreLoss: number;
    evalSource: ChapterTrapEvalSource;
    xdRow: ChapterXdMove | undefined;
    relevance: number;
  };

  currentStage = "traps";
  emitProgress();
  const candidates: TrapCandidate[] = [];
  const candidatePool = trapConfig.maxPerChapter * TRAP_CANDIDATE_POOL_FACTOR;
  for (const item of queue) {
    signal.throwIfAborted();
    const parentNode = item.node;
    if (parentNode.isOurTurn || parentNode.stopReason !== null) continue;
    if (!parentNode.stockfish || parentNode.stockfish.lines.length === 0) continue;
    if (!parentNode.maia || parentNode.maia.moves.length === 0) continue;

    const bestLine = parentNode.stockfish.lines[0];
    const maiaByUci = new Map(parentNode.maia.moves.map((m) => [m.uci, m.prob]));
    const sfLineByUci = new Map(parentNode.stockfish.lines.map((l) => [l.uci, l]));

    // Step 1: popular blunders already on the main line.
    for (const child of [...parentNode.children]) {
      if (child.role !== "main" || !child.move) continue;
      const prob = maiaByUci.get(child.move.uci) ?? 0;
      if (prob < trapConfig.minMaiaProb) continue;
      const childBest = child.stockfish?.lines[0];
      if (!childBest) continue;
      // Prefer the parent's own MultiPV line for the move (same search as the
      // best line, so the comparison is like for like); otherwise use the eval
      // of the position after it.
      const multiPvLine = sfLineByUci.get(child.move.uci);
      const { loss, source } = multiPvLine
        ? opponentMoveLoss(bestLine, parentNode.turn, multiPvLine, parentNode.turn)
        : opponentMoveLoss(bestLine, parentNode.turn, childBest, child.turn);
      if (loss < trapConfig.minExpectedScoreLoss) continue;
      const reply = child.children.find((c) => c.role === "main" && c.move?.by === "our")?.move ?? null;
      child.role = "trap";
      trapsFoundCount += 1;
      child.trap = {
        maiaProb: prob,
        expectedScoreLoss: loss,
        evalSource: source,
        refutationMove: reply ? { uci: reply.uci, san: reply.san } : { uci: childBest.uci, san: childBest.san },
        popular: true,
        relevance: Math.max(parentNode.rootShare, 0) * prob * loss,
      };
      emitProgress();
      // A popular trap whose main line ended right there (sample, depth) still
      // gets its refutation line, budget permitting.
      if (
        child.children.length === 0 &&
        (child.stopReason === "out_of_theory" || child.stopReason === "max_depth" || child.stopReason === "no_our_move") &&
        createdCount < maxNodes
      ) {
        child.stopReason = null;
        const childHistory = [...item.history, child.fen].slice(-HISTORY_LENGTH);
        await buildRefutation(child, childHistory, ourMaterialDiff(parentNode.fen, side), lineExpectedScoreStm(childBest, child.turn).score);
      }
    }

    // Step 2: collect trap candidates that are not in the tree yet.
    if (trapConfig.maxPerChapter === 0 || trapConfig.maxPerPosition === 0) continue;
    if (candidates.length >= candidatePool) continue;

    const parentBoard = new Chess(parentNode.fen);
    const legalByUci = new Map(parentBoard.moves({ verbose: true }).map((m) => [m.lan, m]));
    const existingChildUcis = new Set(parentNode.children.map((c) => c.move?.uci).filter((u): u is string => Boolean(u)));
    const parentPosition = await getXd(parentNode.fen, parentNode.key);
    const xdByUci = new Map(parentPosition.moves.map((m) => [m.uci, m]));

    const maiaCandidates = [...parentNode.maia.moves]
      .filter((m) => m.prob >= trapConfig.minMaiaProb && legalByUci.has(m.uci) && !existingChildUcis.has(m.uci))
      .sort((a, b) => b.prob - a.prob || a.san.localeCompare(b.san));

    for (const candidate of maiaCandidates) {
      signal.throwIfAborted();
      if (candidates.length >= candidatePool) break;
      // Fast reject: a move in the parent's MultiPV that does not lose enough
      // expected score needs no evaluation of the position after it.
      const multiPvLine = sfLineByUci.get(candidate.uci);
      if (multiPvLine) {
        const { loss } = opponentMoveLoss(bestLine, parentNode.turn, multiPvLine, parentNode.turn);
        if (loss < trapConfig.minExpectedScoreLoss) continue;
      }

      const legalMove = legalByUci.get(candidate.uci)!;
      const afterFen = legalMove.after;
      const afterKey = keyHexOf(afterFen);
      const afterBoard = new Chess(afterFen);
      const afterLegal = afterBoard.moves({ verbose: true });
      if (afterBoard.isGameOver() || afterLegal.length === 0) continue;

      const afterSf = await getStockfish(afterFen, afterKey, afterLegal.length);
      emitProgress();
      if (!afterSf || afterSf.lines.length === 0) continue;

      const { loss: expectedScoreLoss, source: evalSource } = opponentMoveLoss(
        bestLine,
        parentNode.turn,
        afterSf.lines[0],
        turnOf(afterFen),
      );
      if (expectedScoreLoss < trapConfig.minExpectedScoreLoss) continue;
      // Baseline for the refutation stop rules (our expected score after the trap).
      const afterOur = lineExpectedScoreStm(afterSf.lines[0], turnOf(afterFen));

      candidates.push({
        order: candidates.length,
        item,
        parentNode,
        maiaProb: candidate.prob,
        legalMove,
        afterFen,
        afterKey,
        afterSf,
        afterOurEs: afterOur.score,
        expectedScoreLoss,
        evalSource,
        xdRow: xdByUci.get(legalMove.lan),
        relevance: Math.max(parentNode.rootShare, 0) * candidate.prob * expectedScoreLoss,
      });
    }
  }

  // Step 3: build the most relevant traps (ties keep BFS order).
  candidates.sort((a, b) => b.relevance - a.relevance || a.order - b.order);
  let trapCount = 0;
  const trapsAt = new Map<string, number>();
  for (const c of candidates) {
    if (trapCount >= trapConfig.maxPerChapter || createdCount >= maxNodes) break;
    signal.throwIfAborted();
    const here = trapsAt.get(c.parentNode.id) ?? 0;
    if (here >= trapConfig.maxPerPosition) continue;
    const isTransposition = seen.has(c.afterKey);
    // A non-transposing trap needs budget for the trap node and its first refuting move.
    if (!isTransposition && createdCount + 2 > maxNodes) continue;

    const trapHistory = [...c.item.history, c.afterFen].slice(-HISTORY_LENGTH);
    const afterMaia = await getMaia(trapHistory, c.afterKey);
    const trapGames = c.xdRow?.games ?? 0;
    const refutation = c.afterSf.lines[0];

    const trapNode: ChapterTreeNode = {
      id: `n${createdCount++}`,
      role: "trap",
      fen: c.afterFen,
      key: c.afterKey,
      ply: c.parentNode.ply + 1,
      turn: turnOf(c.afterFen),
      isOurTurn: turnOf(c.afterFen) === ourTurn,
      move: { uci: c.legalMove.lan, san: c.legalMove.san, by: "opponent" },
      trap: {
        maiaProb: c.maiaProb,
        expectedScoreLoss: c.expectedScoreLoss,
        evalSource: c.evalSource,
        refutationMove: { uci: refutation.uci, san: refutation.san },
        popular: false,
        relevance: c.relevance,
      },
      games: trapGames,
      share: c.parentNode.games > 0 ? trapGames / c.parentNode.games : 0,
      rootShare: rootGames > 0 ? trapGames / rootGames : 0,
      results: { white: c.xdRow?.white ?? 0, draws: c.xdRow?.draws ?? 0, black: c.xdRow?.black ?? 0 },
      stockfish: c.afterSf,
      maia: afterMaia,
      practicalScore: null,
      transposesTo: null,
      transposesToKey: null,
      stopReason: null,
      children: [],
    };
    c.parentNode.children.push(trapNode);
    trapCount += 1;
    trapsFoundCount += 1;
    trapsAt.set(c.parentNode.id, here + 1);
    emitProgress();

    const targetId = seen.get(c.afterKey);
    if (targetId !== undefined) {
      trapNode.transposesTo = targetId;
      trapNode.transposesToKey = c.afterKey;
      trapNode.stopReason = "transposition";
      continue;
    }
    seen.set(c.afterKey, trapNode.id);

    await buildRefutation(trapNode, trapHistory, ourMaterialDiff(c.parentNode.fen, side), c.afterOurEs);
  }

  const { xdGames } = deps;
  if (xdGames) {
    signal.throwIfAborted();
    const selected = selectModelGameNodes(root);
    const pages = await Promise.all(selected.map((node) => softly(() => xdGames(node.fen, signal))));
    signal.throwIfAborted();
    const usedIds = new Set<string>();
    for (const [index, node] of selected.entries()) {
      const game = pickModelGame(pages[index] ?? [], side, usedIds);
      if (game) {
        node.modelGame = game;
        usedIds.add(game.id);
      }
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
    traps: trapConfig,
    stats: {
      nodes: flat.length,
      leaves: flat.filter((n) => n.children.length === 0).length,
      transpositions: flat.filter((n) => n.transposesTo !== null).length,
      traps: flat.filter((n) => n.role === "trap").length,
      popularTraps: flat.filter((n) => n.trap?.popular === true).length,
      refutationNodes: flat.filter((n) => n.role === "refutation").length,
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
