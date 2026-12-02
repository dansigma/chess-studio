import { Chess } from "chess.js";
import { bookKey } from "@/src/chess/opening-book";
import type { CountsBook } from "@/src/chess/opening-book-counts-format";
import { combinedChances } from "@/src/engine/maia/calibration";
import type { MaiaChances } from "@/src/engine/maia/protocol";
import type { PlayerGame } from "@/src/lib/player-types";
import { ERROR_REGRET_THRESHOLD, expectedScore } from "@/src/lib/prep/opponent-model";
import {
  buildOpponentTree,
  type OpponentColor,
  type OpponentTree,
  type OpponentTreeNode,
} from "./opponent-tree";

/**
 * NOTE ON CALIBRATION:
 * `REGRET_CALIBRATION_FACTOR = 0.5` in `src/lib/prep/opponent-model.ts` only corrected
 * the legacy raw Maia table. The Preparação v2 eval service runs the full calibrated stack
 * (fine-tuned Maia3-23M + rerank-v2 + temperature/calibration), which SIG-1622 validated
 * as calibrated as-is. Do NOT apply `REGRET_CALIBRATION_FACTOR` here.
 */

export type PrepProfile = "solida" | "pratica" | "armadilha";

export const PROFILE_DEFAULT_CONCESSION_CP: Record<PrepProfile, number> = {
  solida: 20,
  pratica: 60,
  armadilha: Number.POSITIVE_INFINITY,
};

export const DEFAULT_POLICY_COVERAGE = 0.92;
export const DEFAULT_MAX_OUR_MOVES = 10;
export const DEFAULT_MIN_REACH_PROB = 0.01;
export const DEFAULT_MAX_DEVIATIONS = 3;
export const PRIOR_STRENGTH = 1;

export type EvalBudget = "search" | "deep_leaf";

export type EvalRequest = {
  fen: string;
  historyFens?: readonly string[];
  elo: number;
  oppoElo?: number;
  budget: EvalBudget;
  depth?: number;
  multipv?: number;
  previousUci?: string;
};

export type StockfishLineEval = {
  move: string;
  pv: readonly string[];
  cp: number | null;
  mate: number | null;
  wdl: readonly [number, number, number] | null;
  depth: number;
  nodes: number;
};

export type MaiaMoveEval = {
  uci: string;
  prob: number;
  rawProb?: number;
};

export type PositionEval = {
  fen: string;
  positionKey?: string;
  budget: EvalBudget;
  stockfish: {
    depth: number;
    nodes: number;
    bestMove: string | null;
    lines: readonly StockfishLineEval[];
  };
  maia: {
    elo: number;
    oppoElo?: number;
    moves: readonly MaiaMoveEval[];
    rawChances?: MaiaChances | null;
    expectedScoreWhite: number | null;
    expectedScoreStm: number | null;
  };
};

export interface PositionEvaluator {
  evaluateBatch(requests: readonly EvalRequest[]): Promise<PositionEval[]>;
}

export type CandidateOrigin = "stockfish" | "book" | "unfaced";

export type StopReason =
  | "terminal"
  | "move_cap"
  | "low_reach_prob"
  | "out_of_prep_settled"
  | "budget";

export type RepertoireNode = {
  fen: string;
  key: string;
  turn: "w" | "b";
  isOurTurn: boolean;
  ourMovesFromDeviation: number;
  reachProb: number;
  inOpponentPrep: boolean;
  isOnlyMove: boolean;
  stopReason: StopReason | null;
  practicalValue: number;
  sfExpectedScore: number;
  sfCp: number | null;
  sfMate: number | null;
  deepLeafDepth: number | null;
  children: RepertoireEdge[];
};

export type RepertoireEdge = {
  uci: string;
  san: string;
  /** Probability under opponent policy (at his nodes) or 1.0 (our prepared move). */
  prob: number;
  isCriticalDefence: boolean;
  isNaturalMove: boolean;
  origins?: CandidateOrigin[];
  node: RepertoireNode;
};

export type DeviationMetrics = {
  concessionCp: number;
  concessionExpectedScore: number;
  practicalValue: number;
  mainLinePracticalValue: number;
  practicalGain: number;
  opponentKeepAdvantageChance: number;
  opponentOnlyMoves: number;
  naturalMoveLossEs: number;
  naturalMoveLossCp: number;
  worstCaseEs: number;
  worstCaseCp: number | null;
  branchesToMemorize: number;
};

export type RankedDeviation = {
  rank: number;
  nodeKey: string;
  nodeFen: string;
  pathSans: string[];
  nodeGames: number;
  nodeReachProb: number;
  moveUci: string;
  moveSan: string;
  mainMoveUci: string;
  mainMoveSan: string;
  origins: CandidateOrigin[];
  isTrap: boolean;
  recommended: boolean;
  metrics: DeviationMetrics;
  tree: RepertoireNode;
};

export type RejectedCandidate = {
  nodeKey: string;
  nodeFen: string;
  pathSans: string[];
  moveUci: string;
  moveSan: string;
  origins: CandidateOrigin[];
  concessionCp: number;
  concessionExpectedScore: number;
  reason: "concession_limit" | "no_gain";
};

export type PracticalPrepInput = {
  games: readonly PlayerGame[];
  ourColor: OpponentColor;
  ourRating: number;
  opponentRating: number;
  start: string;
  profile?: PrepProfile;
  concessionLimitCp?: number;
  countsBook?: CountsBook | null;
  now?: number;
  maxPly?: number;
  maxDeviations?: number;
  maxOurMoves?: number;
  policyCoverage?: number;
  minReachProb?: number;
  maxRepliesPerNode?: number;
  maxDeviationNodes?: number;
  maxShortlist?: number;
  maxEvalCalls?: number;
  minNodeGames?: number;
  skipDeepLeaf?: boolean;
};

export type PracticalPrepStats = {
  searchBatchCalls: number;
  deepLeafBatchCalls: number;
  totalPositionsEvaluated: number;
  elapsedMs: number;
};

export type PracticalPrepResult = {
  ourColor: OpponentColor;
  ourRating: number;
  opponentRating: number;
  profile: PrepProfile;
  concessionLimitCp: number;
  startFen: string;
  rootKey: string;
  deviations: RankedDeviation[];
  rejected: RejectedCandidate[];
  /** Reserved for SIG-1626 full main line fallback when no deviation passes. */
  mainLine: RepertoireNode | null;
  stats: PracticalPrepStats;
};

type EvalStatsCounter = {
  searchBatchCalls: number;
  deepLeafBatchCalls: number;
  totalPositionsEvaluated: number;
};

function keyHex(key: bigint): string {
  return key.toString(16).padStart(16, "0");
}

function turnFromFen(fen: string): "w" | "b" {
  const parts = fen.split(" ");
  return parts[1] === "b" ? "b" : "w";
}

function toOurPov(stmScore: number, turn: "w" | "b", ourColor: OpponentColor): number {
  const ourTurn = ourColor === "white" ? "w" : "b";
  return turn === ourTurn ? stmScore : 1 - stmScore;
}

export type LineEvalContext = {
  fen: string;
  rawChances?: MaiaChances | null;
  /** Rating band for combinedChances; we use the average rating of the two players. */
  band: number;
};

/**
 * Convert a Stockfish line to expected score in [0, 1] from side-to-move POV.
 * Uses band-calibrated `combinedChances` (fine-tuned 23M classical calibration) when
 * `rawChances` are available, so concessions, natural-move losses, and only-move gaps
 * reflect human play at the players' average rating rather than draw-heavy engine WDL.
 * Falls back to Stockfish WDL / logistic cp only when `rawChances` are missing.
 */
export function evalLineToExpectedScoreStm(
  line: StockfishLineEval,
  ctx?: LineEvalContext,
): number {
  if (ctx?.rawChances) {
    const turn = turnFromFen(ctx.fen);
    const cpStm =
      line.cp !== null
        ? line.cp
        : line.mate !== null
          ? line.mate > 0
            ? 1000
            : -1000
          : 0;
    const cpWhite = turn === "w" ? cpStm : -cpStm;
    const chances = combinedChances(ctx.rawChances, cpWhite, ctx.fen, ctx.band);
    return turn === "w" ? chances.white + 0.5 * chances.draw : chances.black + 0.5 * chances.draw;
  }
  if (line.wdl) {
    return expectedScore([line.wdl[0], line.wdl[1], line.wdl[2]], "balanced");
  }
  if (line.mate !== null) {
    return line.mate > 0 ? 1 : 0;
  }
  if (line.cp !== null) {
    return 1 / (1 + 10 ** (-line.cp / 400));
  }
  return 0.5;
}

function lineEvalContext(evalRes: PositionEval, band: number): LineEvalContext {
  return {
    fen: evalRes.fen,
    rawChances: evalRes.maia.rawChances,
    band,
  };
}

function lineCpStm(line: StockfishLineEval): number {
  if (line.cp !== null) return line.cp;
  if (line.mate !== null) {
    return line.mate > 0
      ? 10_000 - Math.min(99, line.mate) * 10
      : -10_000 + Math.min(99, -line.mate) * 10;
  }
  return 0;
}

function nodeSfScoreOurPov(
  evalRes: PositionEval,
  ourColor: OpponentColor,
  band: number,
): {
  es: number;
  cp: number | null;
  mate: number | null;
} {
  const turn = turnFromFen(evalRes.fen);
  const ourTurn = ourColor === "white" ? "w" : "b";
  const sign = turn === ourTurn ? 1 : -1;
  const top = evalRes.stockfish.lines[0];
  if (top) {
    const ctx = lineEvalContext(evalRes, band);
    return {
      es: toOurPov(evalLineToExpectedScoreStm(top, ctx), turn, ourColor),
      cp: top.cp !== null ? top.cp * sign : null,
      mate: top.mate !== null ? top.mate * sign : null,
    };
  }
  if (evalRes.maia.expectedScoreWhite !== null) {
    const esWhite = evalRes.maia.expectedScoreWhite;
    return {
      es: ourColor === "white" ? esWhite : 1 - esWhite,
      cp: null,
      mate: null,
    };
  }
  // Terminal position without lines (checkmate or stalemate)
  const board = new Chess(evalRes.fen);
  if (board.isCheckmate()) {
    return { es: turn === ourTurn ? 0 : 1, cp: null, mate: turn === ourTurn ? -1 : 1 };
  }
  return { es: 0.5, cp: 0, mate: null };
}

/**
 * Compute mixed opponent policy at a HIS node:
 * `(own + PRIOR_STRENGTH * prior) / (ownTotal + PRIOR_STRENGTH)`
 * where `own` uses recency-weighted counts from his games and `prior` comes from Maia.
 */
export function computeOpponentPolicy(
  fen: string,
  evalRes: PositionEval,
  treeNode: OpponentTreeNode | undefined,
): Map<string, number> {
  const board = new Chess(fen);
  const legal = board.moves({ verbose: true }).map((m) => m.lan);
  if (legal.length === 0) return new Map();

  const maiaRaw = new Map(evalRes.maia.moves.map((m) => [m.uci, Math.max(0, m.prob)]));
  let maiaSum = 0;
  let missing = 0;
  for (const uci of legal) {
    const p = maiaRaw.get(uci);
    if (p !== undefined) maiaSum += p;
    else missing += 1;
  }
  const tail = missing > 0 ? Math.max(0, 1 - maiaSum) / missing : 0;
  const maiaTotal = maiaSum + missing * tail;

  const own = new Map<string, number>();
  let ownTotal = 0;
  if (treeNode && treeNode.isOpponentTurn) {
    for (const m of treeNode.moves) {
      const w = m.recencyWeight ?? m.count;
      if (w > 0) {
        own.set(m.uci, w);
        ownTotal += w;
      }
    }
  }

  const policy = new Map<string, number>();
  let norm = 0;
  for (const uci of legal) {
    const maiaP = maiaTotal > 0 ? (maiaRaw.get(uci) ?? tail) / maiaTotal : 1 / legal.length;
    const mixed = ((own.get(uci) ?? 0) + PRIOR_STRENGTH * maiaP) / (ownTotal + PRIOR_STRENGTH);
    policy.set(uci, mixed);
    norm += mixed;
  }
  if (norm > 0) {
    for (const [uci, p] of policy) policy.set(uci, p / norm);
  }
  return policy;
}

export function detectOnlyMove(fen: string, evalRes: PositionEval, band = 2200): boolean {
  const board = new Chess(fen);
  const legalCount = board.moves().length;
  if (legalCount <= 1) return false;
  const lines = evalRes.stockfish.lines;
  if (lines.length === 0) return false;
  const ctx = lineEvalContext(evalRes, band);
  const bestE = evalLineToExpectedScoreStm(lines[0], ctx);
  const goodCount = lines.filter(
    (l) => bestE - evalLineToExpectedScoreStm(l, ctx) <= ERROR_REGRET_THRESHOLD,
  ).length;
  return goodCount === 1;
}

function selectOpponentReplies(
  fen: string,
  evalRes: PositionEval,
  policy: ReadonlyMap<string, number>,
  coverageTarget: number,
  maxReplies: number,
): {
  selected: Array<{ uci: string; san: string; prob: number; isCritical: boolean; isNatural: boolean }>;
  unexpandedProb: number;
} {
  const board = new Chess(fen);
  const legalMoves = board.moves({ verbose: true });
  const sanByUci = new Map(legalMoves.map((m) => [m.lan, m.san]));

  const sorted = [...policy.entries()].sort((a, b) => b[1] - a[1]);
  const naturalUci = sorted[0]?.[0] ?? null;
  const criticalUci = evalRes.stockfish.bestMove ?? evalRes.stockfish.lines[0]?.move ?? null;

  const chosen = new Set<string>();
  let covered = 0;
  for (const [uci, prob] of sorted) {
    if (chosen.size >= maxReplies) break;
    chosen.add(uci);
    covered += prob;
    if (covered >= coverageTarget) break;
  }
  if (criticalUci && sanByUci.has(criticalUci) && !chosen.has(criticalUci)) {
    chosen.add(criticalUci);
    covered += policy.get(criticalUci) ?? 0;
  }

  const selected = [...chosen]
    .map((uci) => ({
      uci,
      san: sanByUci.get(uci) ?? uci,
      prob: policy.get(uci) ?? 0,
      isCritical: uci === criticalUci,
      isNatural: uci === naturalUci,
    }))
    .sort((a, b) => b.prob - a.prob);

  return {
    selected,
    unexpandedProb: Math.max(0, 1 - covered),
  };
}

function makeMove(fen: string, uci: string): { fen: string; san: string; key: string } {
  const board = new Chess(fen);
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  const promotion = uci.length > 4 ? uci[4] : undefined;
  const moved = board.move({ from, to, promotion });
  const nextFen = board.fen();
  return {
    fen: nextFen,
    san: moved.san,
    key: keyHex(bookKey(nextFen)),
  };
}

type OurNodeEntry = {
  key: string;
  fen: string;
  pathSans: string[];
  historyFens: string[];
  games: number;
  reachProb: number;
};

function collectOurNodes(
  tree: OpponentTree,
  maxNodes: number,
  minNodeGames: number,
): OurNodeEntry[] {
  const root = tree.nodes[tree.rootKey];
  if (!root || root.games === 0) return [];

  const queue: Array<{ key: string; pathSans: string[]; historyFens: string[] }> = [
    { key: tree.rootKey, pathSans: [], historyFens: [root.fen] },
  ];
  const visited = new Set<string>([tree.rootKey]);
  const ourNodes: OurNodeEntry[] = [];

  while (queue.length > 0) {
    const cur = queue.shift()!;
    const node = tree.nodes[cur.key];
    if (!node) continue;

    if (!node.isOpponentTurn && node.games >= minNodeGames) {
      ourNodes.push({
        key: node.key,
        fen: node.fen,
        pathSans: cur.pathSans,
        historyFens: cur.historyFens,
        games: node.games,
        reachProb: node.games / root.games,
      });
    }

    for (const move of node.moves) {
      if (!visited.has(move.toKey) && tree.nodes[move.toKey]) {
        visited.add(move.toKey);
        const child = tree.nodes[move.toKey];
        queue.push({
          key: move.toKey,
          pathSans: [...cur.pathSans, move.san],
          historyFens: [...cur.historyFens.slice(-7), child.fen],
        });
      }
    }
  }

  ourNodes.sort((a, b) => {
    if (a.pathSans.length === 0) return -1;
    if (b.pathSans.length === 0) return 1;
    return b.games - a.games;
  });

  return ourNodes.slice(0, maxNodes);
}

type CandidateMoveInfo = {
  uci: string;
  san: string;
  origins: CandidateOrigin[];
};

function gatherCandidatesAtOurNode(
  fen: string,
  evalRes: PositionEval,
  treeNode: OpponentTreeNode | undefined,
  countsBook: CountsBook | null,
): CandidateMoveInfo[] {
  const board = new Chess(fen);
  const legal = board.moves({ verbose: true });
  const sanByUci = new Map(legal.map((m) => [m.lan, m.san]));
  const facedSet = new Set(treeNode?.moves.map((m) => m.uci) ?? []);

  const originsMap = new Map<string, Set<CandidateOrigin>>();
  const add = (uci: string, origin: CandidateOrigin) => {
    if (!sanByUci.has(uci)) return;
    let set = originsMap.get(uci);
    if (!set) {
      set = new Set();
      originsMap.set(uci, set);
    }
    set.add(origin);
  };

  for (const line of evalRes.stockfish.lines) {
    add(line.move, "stockfish");
  }

  if (countsBook) {
    const bookPos = countsBook.positionFor(bookKey(fen));
    if (bookPos) {
      for (const m of bookPos.moves.slice(0, 6)) {
        add(m.uci, "book");
      }
    }
  }

  // Also include top Maia moves if unfaced (practical human alternatives)
  for (const m of evalRes.maia.moves.slice(0, 4)) {
    if (!facedSet.has(m.uci)) {
      add(m.uci, "unfaced");
    }
  }

  // Mark any already-collected candidate that he has never faced as "unfaced"
  for (const [uci, set] of originsMap) {
    if (!facedSet.has(uci)) {
      set.add("unfaced");
    }
  }

  return [...originsMap.entries()].map(([uci, set]) => ({
    uci,
    san: sanByUci.get(uci) ?? uci,
    origins: [...set],
  }));
}

function resolveMainMoveAtNode(
  fen: string,
  evalRes: PositionEval,
  treeNode: OpponentTreeNode | undefined,
  countsBook: CountsBook | null,
): { uci: string; san: string } | null {
  const board = new Chess(fen);
  const sanByUci = new Map(board.moves({ verbose: true }).map((m) => [m.lan, m.san]));

  if (treeNode && treeNode.moves.length > 0) {
    const topFaced = treeNode.moves[0];
    if (sanByUci.has(topFaced.uci)) return { uci: topFaced.uci, san: topFaced.san };
  }
  if (countsBook) {
    const bookPos = countsBook.positionFor(bookKey(fen));
    if (bookPos && bookPos.moves.length > 0) {
      const topBook = bookPos.moves[0];
      if (sanByUci.has(topBook.uci)) {
        return { uci: topBook.uci, san: sanByUci.get(topBook.uci)! };
      }
    }
  }
  const sfBest = evalRes.stockfish.bestMove ?? evalRes.stockfish.lines[0]?.move;
  if (sfBest && sanByUci.has(sfBest)) {
    return { uci: sfBest, san: sanByUci.get(sfBest)! };
  }
  const first = board.moves({ verbose: true })[0];
  return first ? { uci: first.lan, san: first.san } : null;
}

class CachedEvaluator {
  private readonly searchCache = new Map<string, PositionEval>();
  private readonly deepCache = new Map<string, PositionEval>();
  private readonly evaluator: PositionEvaluator;
  private readonly ourRating: number;
  private readonly opponentRating: number;
  /** Average rating of the two players, used as the band for combinedChances. */
  readonly band: number;
  private readonly ourColor: OpponentColor;
  private readonly maxEvalCalls: number;
  readonly stats: EvalStatsCounter = {
    searchBatchCalls: 0,
    deepLeafBatchCalls: 0,
    totalPositionsEvaluated: 0,
  };

  constructor(
    evaluator: PositionEvaluator,
    ourColor: OpponentColor,
    ourRating: number,
    opponentRating: number,
    maxEvalCalls: number,
  ) {
    this.evaluator = evaluator;
    this.ourColor = ourColor;
    this.ourRating = ourRating;
    this.opponentRating = opponentRating;
    this.band = Math.round((ourRating + opponentRating) / 2);
    this.maxEvalCalls = maxEvalCalls;
  }

  hasBudget(): boolean {
    return this.stats.totalPositionsEvaluated < this.maxEvalCalls;
  }

  private cacheKey(fen: string, budget: EvalBudget): string {
    return `${budget}:${keyHex(bookKey(fen))}:${turnFromFen(fen)}`;
  }

  getCached(fen: string, budget: EvalBudget): PositionEval | undefined {
    const cache = budget === "deep_leaf" ? this.deepCache : this.searchCache;
    return cache.get(this.cacheKey(fen, budget));
  }

  async ensureBatch(
    items: Array<{ fen: string; historyFens?: readonly string[]; previousUci?: string }>,
    budget: EvalBudget,
  ): Promise<Map<string, PositionEval>> {
    const cache = budget === "deep_leaf" ? this.deepCache : this.searchCache;
    const missing: Array<{
      cKey: string;
      req: EvalRequest;
    }> = [];
    const seenKeys = new Set<string>();

    for (const item of items) {
      const cKey = this.cacheKey(item.fen, budget);
      if (cache.has(cKey) || seenKeys.has(cKey)) continue;
      if (this.stats.totalPositionsEvaluated + missing.length >= this.maxEvalCalls) break;
      seenKeys.add(cKey);
      const turn = turnFromFen(item.fen);
      const isOurTurn = turn === (this.ourColor === "white" ? "w" : "b");
      missing.push({
        cKey,
        req: {
          fen: item.fen,
          historyFens: item.historyFens,
          elo: isOurTurn ? this.ourRating : this.opponentRating,
          oppoElo: isOurTurn ? this.opponentRating : this.ourRating,
          budget,
          multipv: 5,
          previousUci: item.previousUci,
        },
      });
    }

    if (missing.length > 0) {
      if (budget === "deep_leaf") this.stats.deepLeafBatchCalls += 1;
      else this.stats.searchBatchCalls += 1;

      const results = await this.evaluator.evaluateBatch(missing.map((m) => m.req));
      this.stats.totalPositionsEvaluated += results.length;
      for (let i = 0; i < missing.length && i < results.length; i += 1) {
        cache.set(missing[i].cKey, results[i]);
      }
    }

    const out = new Map<string, PositionEval>();
    for (const item of items) {
      const hit = cache.get(this.cacheKey(item.fen, budget));
      if (hit) out.set(item.fen, hit);
    }
    return out;
  }
}

type BuildConfig = {
  ourColor: OpponentColor;
  band: number;
  opponentTree: OpponentTree;
  countsBook: CountsBook | null;
  concessionLimitCp: number;
  maxOurMoves: number;
  policyCoverage: number;
  minReachProb: number;
  maxRepliesPerNode: number;
  skipDeepLeaf: boolean;
};

type TreeDraftNode = {
  fen: string;
  key: string;
  turn: "w" | "b";
  isOurTurn: boolean;
  ourMovesFromDeviation: number;
  reachProb: number;
  historyFens: string[];
  previousUci?: string;
  inOpponentPrep: boolean;
  isOnlyMove: boolean;
  consecutiveNoOnlyOutOfPrep: number;
  stopReason: StopReason | null;
  unexpandedProb: number;
  children: Array<{
    uci: string;
    san: string;
    prob: number;
    isCriticalDefence: boolean;
    isNaturalMove: boolean;
    origins?: CandidateOrigin[];
    node: TreeDraftNode;
  }>;
};

async function developMiniRepertoire(
  rootFen: string,
  rootHistoryFens: readonly string[],
  deviationUci: string,
  deviationSan: string,
  deviationOrigins: CandidateOrigin[] | undefined,
  cachedEval: CachedEvaluator,
  cfg: BuildConfig,
): Promise<{
  tree: RepertoireNode;
  naturalMoveLossEs: number;
  naturalMoveLossCp: number;
}> {
  const afterDev = makeMove(rootFen, deviationUci);
  const ourTurnChar = cfg.ourColor === "white" ? "w" : "b";

  const devChild: TreeDraftNode = {
    fen: afterDev.fen,
    key: afterDev.key,
    turn: turnFromFen(afterDev.fen),
    isOurTurn: turnFromFen(afterDev.fen) === ourTurnChar,
    ourMovesFromDeviation: 1,
    reachProb: 1.0,
    historyFens: [...rootHistoryFens.slice(-7), afterDev.fen],
    previousUci: deviationUci,
    inOpponentPrep: (cfg.opponentTree.nodes[afterDev.key]?.games ?? 0) > 0,
    isOnlyMove: false,
    consecutiveNoOnlyOutOfPrep: 0,
    stopReason: null,
    unexpandedProb: 0,
    children: [],
  };

  // Level-by-level BFS expansion using batched search evaluations
  let frontier: TreeDraftNode[] = [devChild];
  while (frontier.length > 0) {
    if (!cachedEval.hasBudget()) {
      for (const n of frontier) n.stopReason = "budget";
      break;
    }

    await cachedEval.ensureBatch(
      frontier.map((n) => ({
        fen: n.fen,
        historyFens: n.historyFens,
        previousUci: n.previousUci,
      })),
      "search",
    );

    const nextFrontier: TreeDraftNode[] = [];
    for (const node of frontier) {
      const board = new Chess(node.fen);
      if (board.isGameOver()) {
        node.stopReason = "terminal";
        continue;
      }
      if (node.reachProb < cfg.minReachProb) {
        node.stopReason = "low_reach_prob";
        continue;
      }
      if (node.ourMovesFromDeviation >= cfg.maxOurMoves && node.isOurTurn) {
        node.stopReason = "move_cap";
        continue;
      }

      const evalRes = cachedEval.getCached(node.fen, "search");
      if (!evalRes) {
        node.stopReason = "budget";
        continue;
      }

      if (!node.isOurTurn) {
        // HIS NODE
        const isOnly = detectOnlyMove(node.fen, evalRes, cfg.band);
        node.isOnlyMove = isOnly;
        const nextNoOnly = !node.inOpponentPrep && !isOnly ? node.consecutiveNoOnlyOutOfPrep + 1 : 0;
        node.consecutiveNoOnlyOutOfPrep = nextNoOnly;

        if (!node.inOpponentPrep && nextNoOnly >= 2) {
          node.stopReason = "out_of_prep_settled";
          continue;
        }
        if (node.ourMovesFromDeviation >= cfg.maxOurMoves) {
          node.stopReason = "move_cap";
          continue;
        }

        const treeNode = cfg.opponentTree.nodes[node.key];
        const policy = computeOpponentPolicy(node.fen, evalRes, treeNode);
        const { selected, unexpandedProb } = selectOpponentReplies(
          node.fen,
          evalRes,
          policy,
          cfg.policyCoverage,
          cfg.maxRepliesPerNode,
        );
        node.unexpandedProb = unexpandedProb;

        for (const reply of selected) {
          const childPos = makeMove(node.fen, reply.uci);
          const childNode: TreeDraftNode = {
            fen: childPos.fen,
            key: childPos.key,
            turn: turnFromFen(childPos.fen),
            isOurTurn: turnFromFen(childPos.fen) === ourTurnChar,
            ourMovesFromDeviation: node.ourMovesFromDeviation,
            reachProb: node.reachProb * reply.prob,
            historyFens: [...node.historyFens.slice(-7), childPos.fen],
            previousUci: reply.uci,
            inOpponentPrep: (cfg.opponentTree.nodes[childPos.key]?.games ?? 0) > 0,
            isOnlyMove: false,
            consecutiveNoOnlyOutOfPrep: nextNoOnly,
            stopReason: null,
            unexpandedProb: 0,
            children: [],
          };
          node.children.push({
            uci: reply.uci,
            san: reply.san,
            prob: reply.prob,
            isCriticalDefence: reply.isCritical,
            isNaturalMove: reply.isNatural,
            node: childNode,
          });
          nextFrontier.push(childNode);
        }
      } else {
        // OUR NODE: pick ONE prepared answer (best immediate SF/practical choice within concession)
        // To keep tree expansion tractable, at high reachProb (>= 0.05) we can compare top 2 SF/book
        // candidates by 1-ply opponent policy + SF; otherwise SF #1.
        const lines = evalRes.stockfish.lines;
        const bestLine = lines[0];
        if (!bestLine) {
          node.stopReason = "terminal";
          continue;
        }
        const chosenUci = bestLine.move;
        const childPos = makeMove(node.fen, chosenUci);
        const origins: CandidateOrigin[] = ["stockfish"];
        const treeNode = cfg.opponentTree.nodes[node.key];
        if (!treeNode?.moves.some((m) => m.uci === chosenUci)) origins.push("unfaced");

        const childNode: TreeDraftNode = {
          fen: childPos.fen,
          key: childPos.key,
          turn: turnFromFen(childPos.fen),
          isOurTurn: turnFromFen(childPos.fen) === ourTurnChar,
          ourMovesFromDeviation: node.ourMovesFromDeviation + 1,
          reachProb: node.reachProb,
          historyFens: [...node.historyFens.slice(-7), childPos.fen],
          previousUci: chosenUci,
          inOpponentPrep: (cfg.opponentTree.nodes[childPos.key]?.games ?? 0) > 0,
          isOnlyMove: false,
          consecutiveNoOnlyOutOfPrep: node.consecutiveNoOnlyOutOfPrep,
          stopReason: null,
          unexpandedProb: 0,
          children: [],
        };
        node.children.push({
          uci: chosenUci,
          san: childPos.san,
          prob: 1.0,
          isCriticalDefence: false,
          isNaturalMove: false,
          origins,
          node: childNode,
        });
        nextFrontier.push(childNode);
      }
    }

    frontier = nextFrontier;
  }

  // Collect all non-terminal leaves for Stockfish depth 30 evaluation
  const leaves: TreeDraftNode[] = [];
  const collectLeaves = (n: TreeDraftNode) => {
    if (n.children.length === 0) {
      if (n.stopReason !== "terminal") leaves.push(n);
      return;
    }
    for (const c of n.children) collectLeaves(c.node);
  };
  collectLeaves(devChild);

  if (!cfg.skipDeepLeaf && leaves.length > 0 && cachedEval.hasBudget()) {
    await cachedEval.ensureBatch(
      leaves.map((l) => ({
        fen: l.fen,
        historyFens: l.historyFens,
        previousUci: l.previousUci,
      })),
      "deep_leaf",
    );
  }

  // Bottom-up backup from leaves
  const finalize = (n: TreeDraftNode): RepertoireNode => {
    const deepEval = !cfg.skipDeepLeaf ? cachedEval.getCached(n.fen, "deep_leaf") : undefined;
    const searchEval = cachedEval.getCached(n.fen, "search");
    const evalUsed = deepEval ?? searchEval;
    const sfScore = evalUsed
      ? nodeSfScoreOurPov(evalUsed, cfg.ourColor, cfg.band)
      : { es: 0.5, cp: null, mate: null };

    if (n.children.length === 0) {
      return {
        fen: n.fen,
        key: n.key,
        turn: n.turn,
        isOurTurn: n.isOurTurn,
        ourMovesFromDeviation: n.ourMovesFromDeviation,
        reachProb: n.reachProb,
        inOpponentPrep: n.inOpponentPrep,
        isOnlyMove: n.isOnlyMove,
        stopReason: n.stopReason,
        practicalValue: sfScore.es,
        sfExpectedScore: sfScore.es,
        sfCp: sfScore.cp,
        sfMate: sfScore.mate,
        deepLeafDepth: deepEval ? deepEval.stockfish.depth : null,
        children: [],
      };
    }

    const finalizedChildren = n.children.map((edge) => ({
      uci: edge.uci,
      san: edge.san,
      prob: edge.prob,
      isCriticalDefence: edge.isCriticalDefence,
      isNaturalMove: edge.isNaturalMove,
      origins: edge.origins,
      node: finalize(edge.node),
    }));

    let practicalValue: number;
    if (!n.isOurTurn) {
      let sum = 0;
      for (const edge of finalizedChildren) {
        sum += edge.prob * edge.node.practicalValue;
      }
      // Unexpanded probability mass uses the Stockfish evaluation of the node (never ignored)
      sum += n.unexpandedProb * sfScore.es;
      practicalValue = sum;
    } else {
      // Our node: prepared move
      practicalValue = finalizedChildren[0].node.practicalValue;
    }

    return {
      fen: n.fen,
      key: n.key,
      turn: n.turn,
      isOurTurn: n.isOurTurn,
      ourMovesFromDeviation: n.ourMovesFromDeviation,
      reachProb: n.reachProb,
      inOpponentPrep: n.inOpponentPrep,
      isOnlyMove: n.isOnlyMove,
      stopReason: n.stopReason,
      practicalValue,
      sfExpectedScore: sfScore.es,
      sfCp: sfScore.cp,
      sfMate: sfScore.mate,
      deepLeafDepth: null,
      children: finalizedChildren,
    };
  };

  const finalizedChild = finalize(devChild);
  const rootNode: RepertoireNode = {
    fen: rootFen,
    key: keyHex(bookKey(rootFen)),
    turn: turnFromFen(rootFen),
    isOurTurn: true,
    ourMovesFromDeviation: 0,
    reachProb: 1.0,
    inOpponentPrep: (cfg.opponentTree.nodes[keyHex(bookKey(rootFen))]?.games ?? 0) > 0,
    isOnlyMove: false,
    stopReason: null,
    practicalValue: finalizedChild.practicalValue,
    sfExpectedScore: finalizedChild.sfExpectedScore,
    sfCp: finalizedChild.sfCp,
    sfMate: finalizedChild.sfMate,
    deepLeafDepth: null,
    children: [
      {
        uci: deviationUci,
        san: deviationSan,
        prob: 1.0,
        isCriticalDefence: false,
        isNaturalMove: false,
        origins: deviationOrigins,
        node: finalizedChild,
      },
    ],
  };

  // Natural move loss at his first reply after the deviation
  let naturalMoveLossEs = 0;
  let naturalMoveLossCp = 0;
  const firstHisEval = cachedEval.getCached(afterDev.fen, "search");
  if (firstHisEval && firstHisEval.stockfish.lines.length > 0) {
    const natEdge = finalizedChild.children.find((e) => e.isNaturalMove);
    const bestLine = firstHisEval.stockfish.lines[0];
    if (natEdge && natEdge.uci !== bestLine.move) {
      const natLine = firstHisEval.stockfish.lines.find((l) => l.move === natEdge.uci);
      const refLine = natLine ?? firstHisEval.stockfish.lines[firstHisEval.stockfish.lines.length - 1];
      const ctx = lineEvalContext(firstHisEval, cfg.band);
      naturalMoveLossEs = Math.max(
        0,
        evalLineToExpectedScoreStm(bestLine, ctx) - evalLineToExpectedScoreStm(refLine, ctx),
      );
      naturalMoveLossCp = Math.max(0, lineCpStm(bestLine) - lineCpStm(refLine));
    }
  }

  return { tree: rootNode, naturalMoveLossEs, naturalMoveLossCp };
}

function computeTreeSummaryMetrics(
  tree: RepertoireNode,
  cachedEval: CachedEvaluator,
): {
  opponentKeepAdvantageChance: number;
  opponentOnlyMoves: number;
  worstCaseEs: number;
  worstCaseCp: number | null;
  branchesToMemorize: number;
} {
  // Branches to memorize = number of leaves in the mini-repertoire
  let branchesToMemorize = 0;
  const countLeaves = (n: RepertoireNode) => {
    if (n.children.length === 0) {
      branchesToMemorize += 1;
      return;
    }
    for (const c of n.children) countLeaves(c.node);
  };
  countLeaves(tree);

  // Follow critical defence path for worstCase and opponentOnlyMoves
  let cur: RepertoireNode = tree;
  let opponentOnlyMoves = 0;
  while (cur.children.length > 0) {
    if (!cur.isOurTurn) {
      if (cur.isOnlyMove) opponentOnlyMoves += 1;
      const crit = cur.children.find((c) => c.isCriticalDefence) ?? cur.children[0];
      cur = crit.node;
    } else {
      cur = cur.children[0].node;
    }
  }
  const worstCaseEs = cur.sfExpectedScore;
  const worstCaseCp = cur.sfCp;

  // Chance he keeps his advantage (finds a good move within 0.10 E of best at every his-node)
  const keepChance = (n: RepertoireNode): number => {
    if (n.children.length === 0) return 1.0;
    if (n.isOurTurn) return keepChance(n.children[0].node);
    const ev = cachedEval.getCached(n.fen, "search");
    const lines = ev?.stockfish.lines ?? [];
    const ctx = ev ? lineEvalContext(ev, cachedEval.band) : undefined;
    const bestE = lines[0] ? evalLineToExpectedScoreStm(lines[0], ctx) : null;
    let total = 0;
    for (const edge of n.children) {
      const line = lines.find((l) => l.move === edge.uci);
      const isGood =
        bestE === null ||
        (line !== undefined && bestE - evalLineToExpectedScoreStm(line, ctx) <= ERROR_REGRET_THRESHOLD);
      if (isGood) {
        total += edge.prob * keepChance(edge.node);
      }
    }
    return total;
  };

  return {
    opponentKeepAdvantageChance: keepChance(tree.children[0].node),
    opponentOnlyMoves,
    worstCaseEs,
    worstCaseCp,
    branchesToMemorize,
  };
}

/**
 * Search for practical deviations across an opponent's real game tree,
 * develop each into a mini-repertoire, evaluate leaves at Stockfish depth 30,
 * and return the top 2–3 ranked deviations with separate metrics.
 */
export async function searchPracticalDeviations(
  input: PracticalPrepInput,
  evaluator: PositionEvaluator,
): Promise<PracticalPrepResult> {
  const tStart = Date.now();
  const profile: PrepProfile = input.profile ?? "pratica";
  const concessionLimitCp = input.concessionLimitCp ?? PROFILE_DEFAULT_CONCESSION_CP[profile];
  const maxDeviations = input.maxDeviations ?? DEFAULT_MAX_DEVIATIONS;
  const maxOurMoves = input.maxOurMoves ?? DEFAULT_MAX_OUR_MOVES;
  const policyCoverage = input.policyCoverage ?? DEFAULT_POLICY_COVERAGE;
  const minReachProb = input.minReachProb ?? DEFAULT_MIN_REACH_PROB;
  const maxRepliesPerNode = input.maxRepliesPerNode ?? 6;
  const maxDeviationNodes = input.maxDeviationNodes ?? 12;
  const maxShortlist = input.maxShortlist ?? 6;
  const maxEvalCalls = input.maxEvalCalls ?? 500;
  const minNodeGames = input.minNodeGames ?? 1;
  const skipDeepLeaf = input.skipDeepLeaf ?? false;

  const opponentColor: OpponentColor = input.ourColor === "white" ? "black" : "white";
  const opponentTree = buildOpponentTree(input.games, {
    color: opponentColor,
    start: input.start,
    now: input.now,
    maxPly: input.maxPly,
  });

  const cachedEval = new CachedEvaluator(
    evaluator,
    input.ourColor,
    input.ourRating,
    input.opponentRating,
    maxEvalCalls,
  );

  const ourNodes = collectOurNodes(opponentTree, maxDeviationNodes, minNodeGames);
  if (ourNodes.length === 0) {
    return {
      ourColor: input.ourColor,
      ourRating: input.ourRating,
      opponentRating: input.opponentRating,
      profile,
      concessionLimitCp,
      startFen: opponentTree.startFen,
      rootKey: opponentTree.rootKey,
      deviations: [],
      rejected: [],
      mainLine: null,
      stats: { ...cachedEval.stats, elapsedMs: Date.now() - tStart },
    };
  }

  // Batch-evaluate all selected OUR nodes
  await cachedEval.ensureBatch(
    ourNodes.map((n) => ({ fen: n.fen, historyFens: n.historyFens })),
    "search",
  );

  const rejected: RejectedCandidate[] = [];
  type ShortlistCandidate = {
    node: OurNodeEntry;
    candidate: CandidateMoveInfo;
    mainMove: { uci: string; san: string };
    concessionCp: number;
    concessionEs: number;
    promiseScore: number;
  };
  const shortlistPool: ShortlistCandidate[] = [];
  const childEvalsNeeded: Array<{ fen: string; historyFens: string[]; previousUci: string }> = [];

  type PendingCandidate = {
    node: OurNodeEntry;
    candidate: CandidateMoveInfo;
    mainMove: { uci: string; san: string };
    bestCp: number;
    bestEs: number;
    lineCp: number | null;
    lineEs: number | null;
    childFen: string;
    childHistory: string[];
  };
  const pending: PendingCandidate[] = [];

  for (const node of ourNodes) {
    const evalRes = cachedEval.getCached(node.fen, "search");
    if (!evalRes || evalRes.stockfish.lines.length === 0) continue;

    const treeNode = opponentTree.nodes[node.key];
    const mainMove = resolveMainMoveAtNode(node.fen, evalRes, treeNode, input.countsBook ?? null);
    if (!mainMove) continue;

    const bestLine = evalRes.stockfish.lines[0];
    const nodeCtx = lineEvalContext(evalRes, cachedEval.band);
    const bestCp = lineCpStm(bestLine);
    const bestEs = evalLineToExpectedScoreStm(bestLine, nodeCtx);

    const candidates = gatherCandidatesAtOurNode(
      node.fen,
      evalRes,
      treeNode,
      input.countsBook ?? null,
    );

    // Ensure mainMove child is evaluated too for comparison
    const mainChild = makeMove(node.fen, mainMove.uci);
    childEvalsNeeded.push({
      fen: mainChild.fen,
      historyFens: [...node.historyFens.slice(-7), mainChild.fen],
      previousUci: mainMove.uci,
    });

    for (const cand of candidates) {
      if (cand.uci === mainMove.uci) continue;
      const sfLine = evalRes.stockfish.lines.find((l) => l.move === cand.uci);
      const childPos = makeMove(node.fen, cand.uci);
      const childHistory = [...node.historyFens.slice(-7), childPos.fen];

      if (sfLine) {
        const cCp = Math.max(0, bestCp - lineCpStm(sfLine));
        const cEs = Math.max(0, bestEs - evalLineToExpectedScoreStm(sfLine, nodeCtx));
        if (cCp > concessionLimitCp) {
          rejected.push({
            nodeKey: node.key,
            nodeFen: node.fen,
            pathSans: node.pathSans,
            moveUci: cand.uci,
            moveSan: cand.san,
            origins: cand.origins,
            concessionCp: cCp,
            concessionExpectedScore: cEs,
            reason: "concession_limit",
          });
          continue;
        }
        pending.push({
          node,
          candidate: cand,
          mainMove,
          bestCp,
          bestEs,
          lineCp: lineCpStm(sfLine),
          lineEs: evalLineToExpectedScoreStm(sfLine, nodeCtx),
          childFen: childPos.fen,
          childHistory,
        });
        childEvalsNeeded.push({ fen: childPos.fen, historyFens: childHistory, previousUci: cand.uci });
      } else {
        // Non-SF candidate (e.g. book/unfaced): evaluate child to check concession
        pending.push({
          node,
          candidate: cand,
          mainMove,
          bestCp,
          bestEs,
          lineCp: null,
          lineEs: null,
          childFen: childPos.fen,
          childHistory,
        });
        childEvalsNeeded.push({ fen: childPos.fen, historyFens: childHistory, previousUci: cand.uci });
      }
    }
  }

  // Batch evaluate all 1-ply children
  if (childEvalsNeeded.length > 0 && cachedEval.hasBudget()) {
    await cachedEval.ensureBatch(childEvalsNeeded, "search");
  }

  for (const p of pending) {
    const childEval = cachedEval.getCached(p.childFen, "search");
    let concessionCp: number;
    let concessionEs: number;

    if (p.lineCp !== null && p.lineEs !== null) {
      concessionCp = Math.max(0, p.bestCp - p.lineCp);
      concessionEs = Math.max(0, p.bestEs - p.lineEs);
    } else if (childEval && childEval.stockfish.lines.length > 0) {
      const childScore = nodeSfScoreOurPov(childEval, input.ourColor, cachedEval.band);
      const childCp = childScore.cp !== null ? childScore.cp : 0;
      concessionCp = Math.max(0, p.bestCp - childCp);
      concessionEs = Math.max(0, p.bestEs - childScore.es);
    } else {
      continue;
    }

    if (concessionCp > concessionLimitCp) {
      rejected.push({
        nodeKey: p.node.key,
        nodeFen: p.node.fen,
        pathSans: p.node.pathSans,
        moveUci: p.candidate.uci,
        moveSan: p.candidate.san,
        origins: p.candidate.origins,
        concessionCp,
        concessionExpectedScore: concessionEs,
        reason: "concession_limit",
      });
      continue;
    }

    // 1-ply practical promise: how much Maia/his policy errs at the immediate reply
    let promiseScore = p.node.reachProb * 0.01;
    if (childEval && childEval.stockfish.lines.length > 0) {
      const childKey = keyHex(bookKey(p.childFen));
      const childPolicy = computeOpponentPolicy(p.childFen, childEval, opponentTree.nodes[childKey]);
      const childCtx = lineEvalContext(childEval, cachedEval.band);
      const bestReplyEs = evalLineToExpectedScoreStm(childEval.stockfish.lines[0], childCtx);
      let expectedRegret = 0;
      for (const [uci, prob] of childPolicy) {
        const line = childEval.stockfish.lines.find((l) => l.move === uci);
        if (line) {
          expectedRegret += prob * Math.max(0, bestReplyEs - evalLineToExpectedScoreStm(line, childCtx));
        } else {
          const worstLine = childEval.stockfish.lines[childEval.stockfish.lines.length - 1];
          expectedRegret += prob * Math.max(0, bestReplyEs - evalLineToExpectedScoreStm(worstLine, childCtx));
        }
      }
      const outOfPrepBonus = opponentTree.nodes[childKey]?.games ? 0 : 0.02;
      promiseScore =
        (expectedRegret - concessionEs * 0.5 + outOfPrepBonus) * Math.sqrt(p.node.reachProb);
    }

    shortlistPool.push({
      node: p.node,
      candidate: p.candidate,
      mainMove: p.mainMove,
      concessionCp,
      concessionEs,
      promiseScore,
    });
  }

  shortlistPool.sort((a, b) => b.promiseScore - a.promiseScore);
  const shortlisted = shortlistPool.slice(0, maxShortlist);

  const buildCfg: BuildConfig = {
    ourColor: input.ourColor,
    band: cachedEval.band,
    opponentTree,
    countsBook: input.countsBook ?? null,
    concessionLimitCp,
    maxOurMoves,
    policyCoverage,
    minReachProb,
    maxRepliesPerNode,
    skipDeepLeaf,
  };

  // Cache main-line mini-repertoire per nodeKey so we don't recompute if multiple deviations share a node
  const mainLineCache = new Map<string, number>();
  const developed: Array<Omit<RankedDeviation, "rank"> & { rankScore: number }> = [];
  const practicalLimitCp = PROFILE_DEFAULT_CONCESSION_CP.pratica;

  for (const item of shortlisted) {
    if (!cachedEval.hasBudget()) break;

    let mainLinePracticalValue = mainLineCache.get(item.node.key);
    if (mainLinePracticalValue === undefined) {
      const mainRes = await developMiniRepertoire(
        item.node.fen,
        item.node.historyFens,
        item.mainMove.uci,
        item.mainMove.san,
        undefined,
        cachedEval,
        buildCfg,
      );
      mainLinePracticalValue = mainRes.tree.practicalValue;
      mainLineCache.set(item.node.key, mainLinePracticalValue);
    }

    const devRes = await developMiniRepertoire(
      item.node.fen,
      item.node.historyFens,
      item.candidate.uci,
      item.candidate.san,
      item.candidate.origins,
      cachedEval,
      buildCfg,
    );

    const summary = computeTreeSummaryMetrics(devRes.tree, cachedEval);
    const practicalGain = devRes.tree.practicalValue - mainLinePracticalValue;
    const isTrap = item.concessionCp > practicalLimitCp;
    const recommended = !isTrap;

    developed.push({
      nodeKey: item.node.key,
      nodeFen: item.node.fen,
      pathSans: item.node.pathSans,
      nodeGames: item.node.games,
      nodeReachProb: item.node.reachProb,
      moveUci: item.candidate.uci,
      moveSan: item.candidate.san,
      mainMoveUci: item.mainMove.uci,
      mainMoveSan: item.mainMove.san,
      origins: item.candidate.origins,
      isTrap,
      recommended,
      metrics: {
        concessionCp: item.concessionCp,
        concessionExpectedScore: item.concessionEs,
        practicalValue: devRes.tree.practicalValue,
        mainLinePracticalValue,
        practicalGain,
        opponentKeepAdvantageChance: summary.opponentKeepAdvantageChance,
        opponentOnlyMoves: summary.opponentOnlyMoves,
        naturalMoveLossEs: devRes.naturalMoveLossEs,
        naturalMoveLossCp: devRes.naturalMoveLossCp,
        worstCaseEs: summary.worstCaseEs,
        worstCaseCp: summary.worstCaseCp,
        branchesToMemorize: summary.branchesToMemorize,
      },
      tree: devRes.tree,
      rankScore: practicalGain * Math.sqrt(item.node.reachProb),
    });
  }

  developed.sort((a, b) => b.rankScore - a.rankScore);

  const deviations: RankedDeviation[] = developed
    .slice(0, maxDeviations)
    .map((d, idx) => {
      const { rankScore: _unused, ...rest } = d;
      void _unused;
      return { rank: idx + 1, ...rest };
    });

  return {
    ourColor: input.ourColor,
    ourRating: input.ourRating,
    opponentRating: input.opponentRating,
    profile,
    concessionLimitCp,
    startFen: opponentTree.startFen,
    rootKey: opponentTree.rootKey,
    deviations,
    rejected,
    mainLine: null,
    stats: {
      ...cachedEval.stats,
      elapsedMs: Date.now() - tStart,
    },
  };
}

/** Format the practical preparation result as an indented human-readable text report. */
export function formatPracticalPrepText(result: PracticalPrepResult): string {
  const lines: string[] = [];
  const limitLabel = Number.isFinite(result.concessionLimitCp)
    ? `${result.concessionLimitCp} cp`
    : "no limit (traps flagged)";
  lines.push(
    `Preparação v2 — Our colour: ${result.ourColor} (${result.ourRating}) vs ${result.opponentRating} | profile: ${result.profile} (limit: ${limitLabel})`,
  );
  lines.push(`Start FEN: ${result.startFen}`);
  lines.push(
    `Service calls: ${result.stats.searchBatchCalls} search batches, ${result.stats.deepLeafBatchCalls} deep_leaf batches (${result.stats.totalPositionsEvaluated} positions, ${(result.stats.elapsedMs / 1000).toFixed(1)}s)`,
  );
  lines.push("");

  if (result.deviations.length === 0) {
    lines.push("No deviations passed the profile criteria.");
    return lines.join("\n");
  }

  for (const dev of result.deviations) {
    const where =
      dev.pathSans.length > 0 ? `after ${dev.pathSans.join(" ")}` : "at start position";
    const trapTag = dev.isTrap ? " [TRAP - NOT RECOMMENDED]" : "";
    lines.push(
      `#${dev.rank} ${dev.moveSan} (${dev.moveUci}) vs main ${dev.mainMoveSan} — ${where} (${dev.nodeGames} games, ${(dev.nodeReachProb * 100).toFixed(1)}% reach) [${dev.origins.join(", ")}]${trapTag}`,
    );
    const m = dev.metrics;
    const sign = m.practicalGain >= 0 ? "+" : "";
    lines.push(
      `  Concession: ${m.concessionCp} cp (${m.concessionExpectedScore.toFixed(3)} E) | Practical value: ${m.practicalValue.toFixed(3)} vs main ${m.mainLinePracticalValue.toFixed(3)} (${sign}${m.practicalGain.toFixed(3)})`,
    );
    lines.push(
      `  Opponent keeps advantage: ${(m.opponentKeepAdvantageChance * 100).toFixed(1)}% | Only moves: ${m.opponentOnlyMoves} | Natural move loss: ${m.naturalMoveLossCp} cp (${m.naturalMoveLossEs.toFixed(3)} E)`,
    );
    const worstCpStr = m.worstCaseCp !== null ? ` (${m.worstCaseCp} cp)` : "";
    lines.push(
      `  Worst case: ${m.worstCaseEs.toFixed(3)} E${worstCpStr} | Branches to memorize: ${m.branchesToMemorize}`,
    );

    const printNode = (node: RepertoireNode, prefix: string) => {
      for (let i = 0; i < node.children.length; i += 1) {
        const edge = node.children[i];
        const isLast = i === node.children.length - 1;
        const connector = isLast ? "└─" : "├─";
        const nextPrefix = prefix + (isLast ? "   " : "│  ");

        const role = node.isOurTurn
          ? "OUR"
          : `HIS ${(edge.prob * 100).toFixed(1)}%`;
        const tags: string[] = [];
        if (edge.isCriticalDefence) tags.push("critical");
        if (edge.isNaturalMove) tags.push("natural");
        if (edge.node.isOnlyMove) tags.push("only-move");
        if (!edge.node.inOpponentPrep && edge.node.children.length > 0) tags.push("out-of-prep");
        const tagStr = tags.length > 0 ? ` [${tags.join(", ")}]` : "";

        const leaf = edge.node;
        let leafStr = "";
        if (leaf.children.length === 0) {
          const depthTag = leaf.deepLeafDepth ? `d${leaf.deepLeafDepth}` : "search";
          const cpStr = leaf.sfCp !== null ? `${leaf.sfCp}cp` : leaf.sfMate !== null ? `#${leaf.sfMate}` : "?";
          leafStr = ` -> ${leaf.practicalValue.toFixed(3)} E (${cpStr}, ${depthTag}, ${leaf.stopReason ?? "leaf"})`;
        } else {
          leafStr = ` -> ${leaf.practicalValue.toFixed(3)} E`;
        }

        lines.push(`${prefix}${connector} ${edge.san} (${role})${tagStr}${leafStr}`);
        printNode(leaf, nextPrefix);
      }
    };

    printNode(dev.tree, "  ");
    lines.push("");
  }

  return lines.join("\n");
}
