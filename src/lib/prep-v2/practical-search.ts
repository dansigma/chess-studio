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
export const DEFAULT_STAGE1_COVERAGE = 0.90;
export const DEFAULT_STAGE1_DEPTH = 16;
export const DEFAULT_STAGE1_MAX_HIS_MOVES = 2;
export const DEFAULT_MIN_HIS_MOVES_BEFORE_SETTLE = 3;
export const DEFAULT_STABILITY_THRESHOLD_ES = 0.03;
export const DEFAULT_MIN_PRACTICAL_GAIN = 0.015;
export const DEFAULT_MAX_FACED_COUNT = 2;
export const DEFAULT_MAX_OUR_MOVES = 10;
export const DEFAULT_MIN_REACH_PROB = 0.01;
export const DEFAULT_MAX_DEVIATIONS = 3;
export const DEFAULT_MIN_HIS_GAMES = 3;
export const DEFAULT_MIN_BOOK_GAMES = 20;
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
  /** Product over his nodes along the critical line of P(move within 0.10 E of best). */
  findPathChance: number;
  /** Stage-2 expected opponent error: sum over his nodes of reachProb * sum_m p(m) * loss(m) in E. */
  expectedOpponentError: number;
  stage1ExpectedOpponentError: number;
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
  facedCount: number;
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
  facedCount: number;
  moveUci: string;
  moveSan: string;
  origins: CandidateOrigin[];
  concessionCp: number;
  concessionExpectedScore: number;
  stage1ExpectedOpponentError?: number;
  practicalGain?: number;
  reason: "concession_limit" | "known_to_him" | "no_gain" | "stage1_cutoff";
};

export type PracticalPrepInput = {
  games: readonly PlayerGame[];
  ourColor: OpponentColor;
  ourRating: number;
  opponentRating: number;
  start: string;
  profile?: PrepProfile;
  concessionLimitCp?: number;
  minPracticalGain?: number;
  maxFacedCount?: number;
  countsBook?: CountsBook | null;
  now?: number;
  maxPly?: number;
  maxDeviations?: number;
  maxOurMoves?: number;
  minHisMovesBeforeSettle?: number;
  policyCoverage?: number;
  minReachProb?: number;
  maxRepliesPerNode?: number;
  maxDeviationNodes?: number;
  maxShortlist?: number;
  maxEvalCalls?: number;
  minNodeGames?: number;
  minHisGames?: number;
  minBookGames?: number;
  skipDeepLeaf?: boolean;
};

export type MainLineMoveSource = "his games" | "xd book";

export type MainLineStopReason = "out_of_theory" | "ply_cap" | "terminal";

export type MainLineMove = {
  ply: number;
  san: string;
  uci: string;
  playedBy: "our" | "his";
  turn: "w" | "b";
  source: MainLineMoveSource;
  /** Number of games this move was played (his games, faced against him, or XD book games). */
  games: number;
  /** Total games at this position (his games at node or XD book total). */
  nodeGames: number;
};

export type MainLine = {
  startFen: string;
  moves: MainLineMove[];
  endFen: string;
  stopReason: MainLineStopReason;
  /** Stockfish depth-30 evaluation from OUR POV in centipawns (null if mate or unavailable). */
  sfCp: number | null;
  /** Stockfish mate in N from OUR POV (null if not mate). */
  sfMate: number | null;
  /** Band-calibrated expected score (combinedChances) from OUR POV; null when the service gave no eval. */
  expectedScore: number | null;
  /** Evaluation depth (30 for deep_leaf, or search depth when skipDeepLeaf is true). */
  evalDepth: number | null;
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
  /** Full main line from start position (his games -> XD book) with d30 evaluation. */
  mainLine: MainLine | null;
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

export function lineEvalContext(evalRes: PositionEval, band: number): LineEvalContext {
  return {
    fen: evalRes.fen,
    rawChances: evalRes.maia.rawChances,
    band,
  };
}

export function lineCpStm(line: StockfishLineEval): number {
  if (line.cp !== null) return line.cp;
  if (line.mate !== null) {
    return line.mate > 0
      ? 10_000 - Math.min(99, line.mate) * 10
      : -10_000 + Math.min(99, -line.mate) * 10;
  }
  return 0;
}

export function nodeSfScoreOurPov(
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

export class CachedEvaluator {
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

  private cacheKey(fen: string, budget: EvalBudget, depth?: number): string {
    return `${budget}:${depth ?? "default"}:${keyHex(bookKey(fen))}:${turnFromFen(fen)}`;
  }

  getCached(fen: string, budget: EvalBudget, depth?: number): PositionEval | undefined {
    const cache = budget === "deep_leaf" ? this.deepCache : this.searchCache;
    return cache.get(this.cacheKey(fen, budget, depth));
  }

  async ensureBatch(
    items: Array<{ fen: string; historyFens?: readonly string[]; previousUci?: string }>,
    budget: EvalBudget,
    depth?: number,
    ignoreBudget = false,
  ): Promise<Map<string, PositionEval>> {
    const cache = budget === "deep_leaf" ? this.deepCache : this.searchCache;
    const missing: Array<{
      cKey: string;
      req: EvalRequest;
    }> = [];
    const seenKeys = new Set<string>();

    for (const item of items) {
      const cKey = this.cacheKey(item.fen, budget, depth);
      if (cache.has(cKey) || seenKeys.has(cKey)) continue;
      if (!ignoreBudget && this.stats.totalPositionsEvaluated + missing.length >= this.maxEvalCalls) break;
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
          depth,
          multipv: 5,
          previousUci: item.previousUci,
        },
      });
    }

    if (missing.length > 0) {
      if (budget === "deep_leaf") this.stats.deepLeafBatchCalls += 1;
      else this.stats.searchBatchCalls += 1;

      const results = await this.evaluator.evaluateBatch(missing.map((m) => m.req));
      if (results.length !== missing.length) {
        throw new Error(`Eval service returned ${results.length} results for ${missing.length} positions`);
      }
      this.stats.totalPositionsEvaluated += results.length;
      for (let i = 0; i < missing.length; i += 1) {
        cache.set(missing[i].cKey, results[i]);
      }
    }

    const out = new Map<string, PositionEval>();
    for (const item of items) {
      const hit = cache.get(this.cacheKey(item.fen, budget, depth));
      if (hit) out.set(item.fen, hit);
    }
    return out;
  }
}

export type BuildConfig = {
  ourColor: OpponentColor;
  band: number;
  opponentTree: OpponentTree;
  countsBook: CountsBook | null;
  concessionLimitCp: number;
  maxOurMoves: number;
  minHisMovesBeforeSettle: number;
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
  hisMovesFromDeviation: number;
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

export async function developMiniRepertoire(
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
    hisMovesFromDeviation: 0,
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

    // Identify HIS nodes that meet depth + out-of-prep + 2-node-no-only-move and need stability check
    const settleCandidates: TreeDraftNode[] = [];
    if (!cfg.skipDeepLeaf) {
      for (const node of frontier) {
        if (node.isOurTurn) continue;
        if (node.reachProb < cfg.minReachProb || node.ourMovesFromDeviation >= cfg.maxOurMoves) continue;
        if (node.hisMovesFromDeviation < cfg.minHisMovesBeforeSettle || node.inOpponentPrep) continue;
        const board = new Chess(node.fen);
        if (board.isGameOver()) continue;
        const evalRes = cachedEval.getCached(node.fen, "search");
        if (!evalRes) continue;
        const isOnly = detectOnlyMove(node.fen, evalRes, cfg.band);
        const nextNoOnly = !isOnly ? node.consecutiveNoOnlyOutOfPrep + 1 : 0;
        if (nextNoOnly >= 2) {
          settleCandidates.push(node);
        }
      }
      if (settleCandidates.length > 0 && cachedEval.hasBudget()) {
        await cachedEval.ensureBatch(
          settleCandidates.map((n) => ({
            fen: n.fen,
            historyFens: n.historyFens,
            previousUci: n.previousUci,
          })),
          "deep_leaf",
        );
      }
    }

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

        // Settle requires: >= 3 his moves expanded, out of prep, no only-move at last 2 nodes,
        // AND |E(search) - E(depth 30)| <= 0.03.
        if (
          node.hisMovesFromDeviation >= cfg.minHisMovesBeforeSettle &&
          !node.inOpponentPrep &&
          nextNoOnly >= 2
        ) {
          if (cfg.skipDeepLeaf) {
            node.stopReason = "out_of_prep_settled";
            continue;
          }
          const deepEval = cachedEval.getCached(node.fen, "deep_leaf");
          if (deepEval) {
            const searchEs = nodeSfScoreOurPov(evalRes, cfg.ourColor, cfg.band).es;
            const deepEs = nodeSfScoreOurPov(deepEval, cfg.ourColor, cfg.band).es;
            if (Math.abs(searchEs - deepEs) <= DEFAULT_STABILITY_THRESHOLD_ES) {
              node.stopReason = "out_of_prep_settled";
              continue;
            }
          }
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
            hisMovesFromDeviation: node.hisMovesFromDeviation + 1,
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
        // OUR NODE: pick ONE prepared answer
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
          hisMovesFromDeviation: node.hisMovesFromDeviation,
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

function expectedNodeOpponentError(
  fen: string,
  evalRes: PositionEval,
  treeNode: OpponentTreeNode | undefined,
  band: number,
): number {
  const lines = evalRes.stockfish.lines;
  if (lines.length === 0) return 0;
  const ctx = lineEvalContext(evalRes, band);
  const bestE = evalLineToExpectedScoreStm(lines[0], ctx);
  const worstE = evalLineToExpectedScoreStm(lines[lines.length - 1], ctx);
  const lineByMove = new Map(lines.map((l) => [l.move, evalLineToExpectedScoreStm(l, ctx)]));
  const policy = computeOpponentPolicy(fen, evalRes, treeNode);
  let err = 0;
  for (const [uci, prob] of policy) {
    const moveE = lineByMove.get(uci) ?? worstE;
    err += prob * Math.max(0, bestE - moveE);
  }
  return err;
}

export function computeTreeSummaryMetrics(
  tree: RepertoireNode,
  cachedEval: CachedEvaluator,
  opponentTree: OpponentTree,
): {
  findPathChance: number;
  expectedOpponentError: number;
  opponentOnlyMoves: number;
  worstCaseEs: number;
  worstCaseCp: number | null;
  branchesToMemorize: number;
} {
  // Branches to memorize = number of leaves in the mini-repertoire
  let branchesToMemorize = 0;
  let expectedOpponentError = 0;
  const walk = (n: RepertoireNode) => {
    if (!n.isOurTurn && n.children.length > 0) {
      const ev = cachedEval.getCached(n.fen, "search");
      if (ev) {
        expectedOpponentError +=
          n.reachProb * expectedNodeOpponentError(n.fen, ev, opponentTree.nodes[n.key], cachedEval.band);
      }
    }
    if (n.children.length === 0) {
      branchesToMemorize += 1;
      return;
    }
    for (const c of n.children) walk(c.node);
  };
  walk(tree);

  // Follow critical defence path (his best defence at each of his nodes)
  // for worstCase, opponentOnlyMoves, and findPathChance.
  let cur: RepertoireNode = tree;
  let opponentOnlyMoves = 0;
  let findPathChance = 1.0;
  while (cur.children.length > 0) {
    if (!cur.isOurTurn) {
      if (cur.isOnlyMove) opponentOnlyMoves += 1;
      const ev = cachedEval.getCached(cur.fen, "search");
      if (ev && ev.stockfish.lines.length > 0) {
        const lines = ev.stockfish.lines;
        const ctx = lineEvalContext(ev, cachedEval.band);
        const bestE = evalLineToExpectedScoreStm(lines[0], ctx);
        const policy = computeOpponentPolicy(cur.fen, ev, opponentTree.nodes[cur.key]);
        let goodProb = 0;
        for (const line of lines) {
          if (bestE - evalLineToExpectedScoreStm(line, ctx) <= ERROR_REGRET_THRESHOLD) {
            goodProb += policy.get(line.move) ?? 0;
          }
        }
        findPathChance *= goodProb;
      }
      const crit = cur.children.find((c) => c.isCriticalDefence) ?? cur.children[0];
      cur = crit.node;
    } else {
      cur = cur.children[0].node;
    }
  }
  const worstCaseEs = cur.sfExpectedScore;
  const worstCaseCp = cur.sfCp;

  return {
    findPathChance,
    expectedOpponentError,
    opponentOnlyMoves,
    worstCaseEs,
    worstCaseCp,
    branchesToMemorize,
  };
}

/**
 * Stage 1 cheap screening: for each candidate deviation, expand 2 of HIS moves deep
 * (at depth 16, replies covering 90% + critical defence) in level-by-level batches
 * across all candidates, and score each by expected opponent error:
 *   sum_{his nodes} reachProb * sum_m p(m) * loss(m) in calibrated E.
 */
async function screenCandidatesStage1(
  candidates: Array<{
    node: OurNodeEntry;
    candidate: CandidateMoveInfo;
    mainMove: { uci: string; san: string };
    facedCount: number;
    concessionCp: number;
    concessionEs: number;
  }>,
  cachedEval: CachedEvaluator,
  ourColor: OpponentColor,
  opponentTree: OpponentTree,
): Promise<Map<number, number>> {
  const ourTurnChar = ourColor === "white" ? "w" : "b";
  const scores = new Map<number, number>();
  type S1Node = {
    candIdx: number;
    fen: string;
    key: string;
    isOurTurn: boolean;
    hisMoves: number;
    reachProb: number;
    historyFens: string[];
    previousUci?: string;
  };

  let frontier: S1Node[] = [];
  for (let idx = 0; idx < candidates.length; idx += 1) {
    scores.set(idx, 0);
    const item = candidates[idx];
    const afterDev = makeMove(item.node.fen, item.candidate.uci);
    frontier.push({
      candIdx: idx,
      fen: afterDev.fen,
      key: afterDev.key,
      isOurTurn: turnFromFen(afterDev.fen) === ourTurnChar,
      hisMoves: 0,
      reachProb: 1.0,
      historyFens: [...item.node.historyFens.slice(-7), afterDev.fen],
      previousUci: item.candidate.uci,
    });
  }

  while (frontier.length > 0 && cachedEval.hasBudget()) {
    await cachedEval.ensureBatch(
      frontier.map((n) => ({
        fen: n.fen,
        historyFens: n.historyFens,
        previousUci: n.previousUci,
      })),
      "search",
      DEFAULT_STAGE1_DEPTH,
    );

    const nextFrontier: S1Node[] = [];
    for (const node of frontier) {
      const board = new Chess(node.fen);
      if (board.isGameOver() || node.reachProb < DEFAULT_MIN_REACH_PROB) continue;
      const evalRes = cachedEval.getCached(node.fen, "search", DEFAULT_STAGE1_DEPTH);
      if (!evalRes || evalRes.stockfish.lines.length === 0) continue;

      if (!node.isOurTurn) {
        if (node.hisMoves >= DEFAULT_STAGE1_MAX_HIS_MOVES) continue;
        const treeNode = opponentTree.nodes[node.key];
        const nodeErr = expectedNodeOpponentError(node.fen, evalRes, treeNode, cachedEval.band);
        scores.set(node.candIdx, (scores.get(node.candIdx) ?? 0) + node.reachProb * nodeErr);

        if (node.hisMoves + 1 >= DEFAULT_STAGE1_MAX_HIS_MOVES) continue;
        const policy = computeOpponentPolicy(node.fen, evalRes, treeNode);
        const { selected } = selectOpponentReplies(
          node.fen,
          evalRes,
          policy,
          DEFAULT_STAGE1_COVERAGE,
          5,
        );
        for (const reply of selected) {
          const childPos = makeMove(node.fen, reply.uci);
          nextFrontier.push({
            candIdx: node.candIdx,
            fen: childPos.fen,
            key: childPos.key,
            isOurTurn: turnFromFen(childPos.fen) === ourTurnChar,
            hisMoves: node.hisMoves + 1,
            reachProb: node.reachProb * reply.prob,
            historyFens: [...node.historyFens.slice(-7), childPos.fen],
            previousUci: reply.uci,
          });
        }
      } else {
        const bestMove = evalRes.stockfish.lines[0].move;
        const childPos = makeMove(node.fen, bestMove);
        nextFrontier.push({
          candIdx: node.candIdx,
          fen: childPos.fen,
          key: childPos.key,
          isOurTurn: turnFromFen(childPos.fen) === ourTurnChar,
          hisMoves: node.hisMoves,
          reachProb: node.reachProb,
          historyFens: [...node.historyFens.slice(-7), childPos.fen],
          previousUci: bestMove,
        });
      }
    }
    frontier = nextFrontier;
  }

  return scores;
}

/**
 * Walk the full main line from the start position:
 * 1. Follow his games (most-played at HIS turn, most-faced at OUR turn).
 * 2. When his games run out, continue with the Base XD counts book (most-played move)
 *    until the position has fewer than `minBookGames` games or `opponentTree.maxPly` is reached.
 * 3. Evaluate the end position with `deep_leaf` (Stockfish depth 30) and band-calibrated `combinedChances`.
 */
async function computeMainLine(
  opponentTree: OpponentTree,
  ourColor: OpponentColor,
  countsBook: CountsBook | null,
  minHisGames: number,
  minBookGames: number,
  skipDeepLeaf: boolean,
  cachedEval: CachedEvaluator,
): Promise<MainLine> {
  const ourTurn = ourColor === "white" ? "w" : "b";
  let currentFen = opponentTree.startFen;
  let currentKey = opponentTree.rootKey;
  let ply = 0;
  let stopReason: MainLineStopReason = "out_of_theory";
  let historyFens: string[] = [currentFen];
  let previousUci: string | undefined;
  const moves: MainLineMove[] = [];

  while (true) {
    if (ply >= opponentTree.maxPly) {
      stopReason = "ply_cap";
      break;
    }

    const board = new Chess(currentFen);
    const legal = board.moves({ verbose: true });
    if (board.isGameOver() || legal.length === 0) {
      stopReason = "terminal";
      break;
    }

    const sanByUci = new Map(legal.map((m) => [m.lan, m.san]));
    const turn = turnFromFen(currentFen);
    const playedBy: "our" | "his" = turn === ourTurn ? "our" : "his";
    const treeNode = opponentTree.nodes[currentKey];

    let uci: string | null = null;
    let san: string | null = null;
    let source: MainLineMoveSource = "his games";
    let games = 0;
    let nodeGames = 0;

    if (
      treeNode &&
      treeNode.moves.length > 0 &&
      treeNode.moves[0].count >= minHisGames &&
      sanByUci.has(treeNode.moves[0].uci)
    ) {
      const top = treeNode.moves[0];
      uci = top.uci;
      san = sanByUci.get(uci)!;
      source = "his games";
      games = top.count;
      nodeGames = treeNode.games;
    } else if (countsBook) {
      const bookPos = countsBook.positionFor(bookKey(currentFen));
      if (!bookPos || bookPos.total < minBookGames || bookPos.moves.length === 0) {
        stopReason = "out_of_theory";
        break;
      }
      const topBook = bookPos.moves.find((m) => sanByUci.has(m.uci));
      if (!topBook) {
        stopReason = "out_of_theory";
        break;
      }
      uci = topBook.uci;
      san = sanByUci.get(uci)!;
      source = "xd book";
      games = topBook.games;
      nodeGames = bookPos.total;
    } else {
      stopReason = "out_of_theory";
      break;
    }

    const next = makeMove(currentFen, uci);
    ply += 1;
    moves.push({
      ply,
      san,
      uci,
      playedBy,
      turn,
      source,
      games,
      nodeGames,
    });
    currentFen = next.fen;
    currentKey = next.key;
    previousUci = uci;
    historyFens = [...historyFens.slice(-7), currentFen];
  }

  const budget: EvalBudget = skipDeepLeaf ? "search" : "deep_leaf";
  if (!cachedEval.getCached(currentFen, budget)) {
    await cachedEval.ensureBatch([{ fen: currentFen, historyFens, previousUci }], budget, undefined, true);
  }
  const evalRes =
    cachedEval.getCached(currentFen, budget) ?? cachedEval.getCached(currentFen, "search");

  let sfCp: number | null = null;
  let sfMate: number | null = null;
  let expectedScoreVal: number | null = null;
  let evalDepth: number | null = null;

  if (evalRes) {
    const score = nodeSfScoreOurPov(evalRes, ourColor, cachedEval.band);
    sfCp = score.cp;
    sfMate = score.mate;
    expectedScoreVal = score.es;
    evalDepth = evalRes.stockfish.depth;
  }

  return {
    startFen: opponentTree.startFen,
    moves,
    endFen: currentFen,
    stopReason,
    sfCp,
    sfMate,
    expectedScore: expectedScoreVal,
    evalDepth,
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
  const minPracticalGain = input.minPracticalGain ?? DEFAULT_MIN_PRACTICAL_GAIN;
  const maxFacedCount = input.maxFacedCount ?? DEFAULT_MAX_FACED_COUNT;
  const maxDeviations = input.maxDeviations ?? DEFAULT_MAX_DEVIATIONS;
  const maxOurMoves = input.maxOurMoves ?? DEFAULT_MAX_OUR_MOVES;
  const minHisMovesBeforeSettle =
    input.minHisMovesBeforeSettle ?? DEFAULT_MIN_HIS_MOVES_BEFORE_SETTLE;
  const policyCoverage = input.policyCoverage ?? DEFAULT_POLICY_COVERAGE;
  const minReachProb = input.minReachProb ?? DEFAULT_MIN_REACH_PROB;
  const maxRepliesPerNode = input.maxRepliesPerNode ?? 6;
  const maxDeviationNodes = input.maxDeviationNodes ?? 12;
  const maxShortlist = input.maxShortlist ?? 6;
  const maxEvalCalls = input.maxEvalCalls ?? 1500;
  const minNodeGames = input.minNodeGames ?? 1;
  const minHisGames = input.minHisGames ?? DEFAULT_MIN_HIS_GAMES;
  const minBookGames = input.minBookGames ?? DEFAULT_MIN_BOOK_GAMES;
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
    const mainLine = await computeMainLine(
      opponentTree,
      input.ourColor,
      input.countsBook ?? null,
      minHisGames,
      minBookGames,
      skipDeepLeaf,
      cachedEval,
    );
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
      mainLine,
      stats: { ...cachedEval.stats, elapsedMs: Date.now() - tStart },
    };
  }

  // Batch-evaluate all selected OUR nodes
  await cachedEval.ensureBatch(
    ourNodes.map((n) => ({ fen: n.fen, historyFens: n.historyFens })),
    "search",
  );

  const rejected: RejectedCandidate[] = [];
  type PendingCandidate = {
    node: OurNodeEntry;
    candidate: CandidateMoveInfo;
    mainMove: { uci: string; san: string };
    facedCount: number;
    bestCp: number;
    bestEs: number;
    lineCp: number | null;
    lineEs: number | null;
    childFen: string;
    childHistory: string[];
  };
  const pending: PendingCandidate[] = [];
  const childEvalsNeeded: Array<{ fen: string; historyFens: string[]; previousUci: string }> = [];

  for (const node of ourNodes) {
    const evalRes = cachedEval.getCached(node.fen, "search");
    if (!evalRes || evalRes.stockfish.lines.length === 0) continue;

    const treeNode = opponentTree.nodes[node.key];
    const mainMove = resolveMainMoveAtNode(node.fen, evalRes, treeNode, input.countsBook ?? null);
    if (!mainMove) continue;

    const facedCountMap = new Map(treeNode?.moves.map((m) => [m.uci, m.count]) ?? []);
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

    for (const cand of candidates) {
      if (cand.uci === mainMove.uci) continue;
      const facedCount = facedCountMap.get(cand.uci) ?? 0;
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
            facedCount,
            moveUci: cand.uci,
            moveSan: cand.san,
            origins: cand.origins,
            concessionCp: cCp,
            concessionExpectedScore: cEs,
            reason: "concession_limit",
          });
          continue;
        }
        if (facedCount > maxFacedCount) {
          rejected.push({
            nodeKey: node.key,
            nodeFen: node.fen,
            pathSans: node.pathSans,
            facedCount,
            moveUci: cand.uci,
            moveSan: cand.san,
            origins: cand.origins,
            concessionCp: cCp,
            concessionExpectedScore: cEs,
            reason: "known_to_him",
          });
          continue;
        }
        pending.push({
          node,
          candidate: cand,
          mainMove,
          facedCount,
          bestCp,
          bestEs,
          lineCp: lineCpStm(sfLine),
          lineEs: evalLineToExpectedScoreStm(sfLine, nodeCtx),
          childFen: childPos.fen,
          childHistory,
        });
      } else {
        // Non-SF candidate (e.g. book/unfaced): evaluate child to check concession
        pending.push({
          node,
          candidate: cand,
          mainMove,
          facedCount,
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

  if (childEvalsNeeded.length > 0 && cachedEval.hasBudget()) {
    await cachedEval.ensureBatch(childEvalsNeeded, "search");
  }

  const stage1Candidates: Array<{
    node: OurNodeEntry;
    candidate: CandidateMoveInfo;
    mainMove: { uci: string; san: string };
    facedCount: number;
    concessionCp: number;
    concessionEs: number;
    stage1ExpectedOpponentError: number;
  }> = [];

  for (const p of pending) {
    let concessionCp: number;
    let concessionEs: number;

    if (p.lineCp !== null && p.lineEs !== null) {
      concessionCp = Math.max(0, p.bestCp - p.lineCp);
      concessionEs = Math.max(0, p.bestEs - p.lineEs);
    } else {
      const childEval = cachedEval.getCached(p.childFen, "search");
      if (!childEval || childEval.stockfish.lines.length === 0) continue;
      const childScore = nodeSfScoreOurPov(childEval, input.ourColor, cachedEval.band);
      const childCp = childScore.cp !== null ? childScore.cp : 0;
      concessionCp = Math.max(0, p.bestCp - childCp);
      concessionEs = Math.max(0, p.bestEs - childScore.es);
    }

    if (concessionCp > concessionLimitCp) {
      rejected.push({
        nodeKey: p.node.key,
        nodeFen: p.node.fen,
        pathSans: p.node.pathSans,
        facedCount: p.facedCount,
        moveUci: p.candidate.uci,
        moveSan: p.candidate.san,
        origins: p.candidate.origins,
        concessionCp,
        concessionExpectedScore: concessionEs,
        reason: "concession_limit",
      });
      continue;
    }

    if (p.facedCount > maxFacedCount) {
      rejected.push({
        nodeKey: p.node.key,
        nodeFen: p.node.fen,
        pathSans: p.node.pathSans,
        facedCount: p.facedCount,
        moveUci: p.candidate.uci,
        moveSan: p.candidate.san,
        origins: p.candidate.origins,
        concessionCp,
        concessionExpectedScore: concessionEs,
        reason: "known_to_him",
      });
      continue;
    }

    stage1Candidates.push({
      node: p.node,
      candidate: p.candidate,
      mainMove: p.mainMove,
      facedCount: p.facedCount,
      concessionCp,
      concessionEs,
      stage1ExpectedOpponentError: 0,
    });
  }

  // Stage 1: cheap depth-16 look-ahead (2 his moves, 90% coverage + critical)
  const stage1Scores = await screenCandidatesStage1(
    stage1Candidates,
    cachedEval,
    input.ourColor,
    opponentTree,
  );
  for (let i = 0; i < stage1Candidates.length; i += 1) {
    stage1Candidates[i].stage1ExpectedOpponentError = stage1Scores.get(i) ?? 0;
  }

  stage1Candidates.sort((a, b) => b.stage1ExpectedOpponentError - a.stage1ExpectedOpponentError);
  const shortlisted = stage1Candidates.slice(0, maxShortlist);
  for (const dropped of stage1Candidates.slice(maxShortlist)) {
    rejected.push({
      nodeKey: dropped.node.key,
      nodeFen: dropped.node.fen,
      pathSans: dropped.node.pathSans,
      facedCount: dropped.facedCount,
      moveUci: dropped.candidate.uci,
      moveSan: dropped.candidate.san,
      origins: dropped.candidate.origins,
      concessionCp: dropped.concessionCp,
      concessionExpectedScore: dropped.concessionEs,
      stage1ExpectedOpponentError: dropped.stage1ExpectedOpponentError,
      reason: "stage1_cutoff",
    });
  }

  const buildCfg: BuildConfig = {
    ourColor: input.ourColor,
    band: cachedEval.band,
    opponentTree,
    countsBook: input.countsBook ?? null,
    concessionLimitCp,
    maxOurMoves,
    minHisMovesBeforeSettle,
    policyCoverage,
    minReachProb,
    maxRepliesPerNode,
    skipDeepLeaf,
  };

  // Stage 2: full depth-20 + depth-30 leaves on top shortlist
  const mainLineCache = new Map<string, number>();
  const developed: Array<Omit<RankedDeviation, "rank">> = [];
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

    const summary = computeTreeSummaryMetrics(devRes.tree, cachedEval, opponentTree);
    const practicalGain = devRes.tree.practicalValue - mainLinePracticalValue;

    if (practicalGain < minPracticalGain) {
      rejected.push({
        nodeKey: item.node.key,
        nodeFen: item.node.fen,
        pathSans: item.node.pathSans,
        facedCount: item.facedCount,
        moveUci: item.candidate.uci,
        moveSan: item.candidate.san,
        origins: item.candidate.origins,
        concessionCp: item.concessionCp,
        concessionExpectedScore: item.concessionEs,
        stage1ExpectedOpponentError: item.stage1ExpectedOpponentError,
        practicalGain,
        reason: "no_gain",
      });
      continue;
    }

    const isTrap = item.concessionCp > practicalLimitCp;
    const recommended = !isTrap;

    developed.push({
      nodeKey: item.node.key,
      nodeFen: item.node.fen,
      pathSans: item.node.pathSans,
      nodeGames: item.node.games,
      nodeReachProb: item.node.reachProb,
      facedCount: item.facedCount,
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
        findPathChance: summary.findPathChance,
        expectedOpponentError: summary.expectedOpponentError,
        stage1ExpectedOpponentError: item.stage1ExpectedOpponentError,
        opponentOnlyMoves: summary.opponentOnlyMoves,
        naturalMoveLossEs: devRes.naturalMoveLossEs,
        naturalMoveLossCp: devRes.naturalMoveLossCp,
        worstCaseEs: summary.worstCaseEs,
        worstCaseCp: summary.worstCaseCp,
        branchesToMemorize: summary.branchesToMemorize,
      },
      tree: devRes.tree,
    });
  }

  // Rank by practicalGain descending; ties by expectedOpponentError descending
  developed.sort((a, b) => {
    const gainDiff = b.metrics.practicalGain - a.metrics.practicalGain;
    if (Math.abs(gainDiff) > 1e-9) return gainDiff;
    return b.metrics.expectedOpponentError - a.metrics.expectedOpponentError;
  });

  const deviations: RankedDeviation[] = developed
    .slice(0, maxDeviations)
    .map((d, idx) => ({ rank: idx + 1, ...d }));

  const mainLine = await computeMainLine(
    opponentTree,
    input.ourColor,
    input.countsBook ?? null,
    minHisGames,
    minBookGames,
    skipDeepLeaf,
    cachedEval,
  );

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
    mainLine,
    stats: {
      ...cachedEval.stats,
      elapsedMs: Date.now() - tStart,
    },
  };
}

function formatPtDecimal(value: number, digits: number): string {
  return value.toFixed(digits).replace(".", ",");
}

function formatRejectionReasonPtBr(c: RejectedCandidate, concessionLimitCp: number): string {
  switch (c.reason) {
    case "concession_limit": {
      const pawns = formatPtDecimal(c.concessionCp / 100, 2);
      const limitStr = Number.isFinite(concessionLimitCp) ? ` (${c.concessionCp} cp > ${concessionLimitCp} cp)` : "";
      return `concessão de ${pawns} acima do limite${limitStr}`;
    }
    case "known_to_him":
      return `ele já jogou isto ${c.facedCount}×`;
    case "no_gain": {
      const gain = c.practicalGain ?? 0;
      if (gain < 0) {
        return `ganho prático negativo (−${formatPtDecimal(Math.abs(gain), 3)})`;
      }
      return `ganho prático insuficiente (+${formatPtDecimal(gain, 3)})`;
    }
    case "stage1_cutoff": {
      const err = c.stage1ExpectedOpponentError ?? 0;
      return `cortado na triagem (erro esperado ${formatPtDecimal(err, 3)} E)`;
    }
  }
}

function formatMainLineMovesCompact(mainLine: MainLine): string {
  if (mainLine.moves.length === 0) return "(sem lances)";
  const fenParts = mainLine.startFen.split(" ");
  let fullmove = Number(fenParts[5] ?? "1") || 1;
  const tokens: string[] = [];
  for (let i = 0; i < mainLine.moves.length; i += 1) {
    const m = mainLine.moves[i];
    if (m.turn === "w") {
      tokens.push(`${fullmove}. ${m.san}`);
    } else {
      if (i === 0) tokens.push(`${fullmove}... ${m.san}`);
      else tokens.push(m.san);
      fullmove += 1;
    }
  }
  return tokens.join(" ");
}

function formatMainLineBlock(
  mainLine: MainLine,
  ourColor: OpponentColor,
  isReference: boolean,
): string[] {
  const out: string[] = [];
  out.push(
    isReference
      ? "Variante principal completa (referência):"
      : "Variante principal completa:",
  );
  const depthTag = mainLine.evalDepth !== null ? `d${mainLine.evalDepth}` : "sem eval";
  let cpStr = "?";
  if (mainLine.sfCp !== null) {
    cpStr = `${mainLine.sfCp >= 0 ? "+" : ""}${mainLine.sfCp} cp`;
  } else if (mainLine.sfMate !== null) {
    cpStr = `#${mainLine.sfMate}`;
  }
  const colorLabel = ourColor === "white" ? "brancas" : "pretas";
  const stopLabels: Record<MainLineStopReason, string> = {
    out_of_theory: "fim das partidas dele e da teoria da Base XD",
    ply_cap: "limite de lances",
    terminal: "fim de jogo",
  };
  const stopLabel = stopLabels[mainLine.stopReason];
  const esStr = mainLine.expectedScore === null ? "? E" : `${mainLine.expectedScore.toFixed(3)} E`;
  out.push(
    `  Avaliação (${depthTag}): ${cpStr} | ${esStr} (${colorLabel}) | Parada: ${stopLabel} (${mainLine.moves.length} lances)`,
  );
  out.push(`  Linha: ${formatMainLineMovesCompact(mainLine)}`);
  out.push(`  FEN final: ${mainLine.endFen}`);

  if (mainLine.moves.length > 0) {
    const fenParts = mainLine.startFen.split(" ");
    let fullmove = Number(fenParts[5] ?? "1") || 1;
    out.push("  Lances:");
    for (const m of mainLine.moves) {
      const moveLabel = m.turn === "w" ? `${fullmove}. ${m.san}` : `${fullmove}... ${m.san}`;
      if (m.turn === "b") fullmove += 1;
      const actor = m.playedBy === "his" ? "HIS" : "OUR";
      out.push(
        `    ${moveLabel} (${m.uci}) [${actor}] ${m.games}/${m.nodeGames} jogos (${m.source})`,
      );
    }
  }
  return out;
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
    lines.push(
      `Nenhum desvio passou no perfil ${result.profile} (limite: ${limitLabel}).`,
    );
    if (result.rejected.length > 0) {
      lines.push("Candidatos testados e descartados:");
      const primary = result.rejected.filter((r) => r.reason !== "stage1_cutoff");
      const stage1 = result.rejected
        .filter((r) => r.reason === "stage1_cutoff")
        .sort(
          (a, b) =>
            (b.stage1ExpectedOpponentError ?? 0) - (a.stage1ExpectedOpponentError ?? 0),
        );

      for (const c of primary) {
        const where =
          c.pathSans.length > 0 ? `após ${c.pathSans.join(" ")}` : "na posição inicial";
        const origins = c.origins.length > 0 ? c.origins.join(", ") : "desconhecida";
        lines.push(
          `  - ${c.moveSan} (${c.moveUci}) ${where} [${origins}] — ${formatRejectionReasonPtBr(c, result.concessionLimitCp)}`,
        );
      }
      if (stage1.length > 0) {
        const STAGE1_PREVIEW_LIMIT = 5;
        const shown = stage1.slice(0, STAGE1_PREVIEW_LIMIT);
        lines.push(
          `  - ${stage1.length} candidato(s) cortado(s) na triagem (Stage 1); principais:`,
        );
        for (const c of shown) {
          const where =
            c.pathSans.length > 0 ? `após ${c.pathSans.join(" ")}` : "na posição inicial";
          const origins = c.origins.length > 0 ? c.origins.join(", ") : "desconhecida";
          lines.push(
            `    • ${c.moveSan} (${c.moveUci}) ${where} [${origins}] — ${formatRejectionReasonPtBr(c, result.concessionLimitCp)}`,
          );
        }
        if (stage1.length > STAGE1_PREVIEW_LIMIT) {
          lines.push(
            `    • ... e mais ${stage1.length - STAGE1_PREVIEW_LIMIT} candidato(s) cortado(s) na triagem.`,
          );
        }
      }
    } else {
      lines.push("Nenhum candidato encontrado nas posições do oponente.");
    }
    if (result.mainLine) {
      lines.push("");
      lines.push(...formatMainLineBlock(result.mainLine, result.ourColor, false));
    }
    return lines.join("\n");
  }

  if (result.mainLine) {
    lines.push(...formatMainLineBlock(result.mainLine, result.ourColor, true));
    lines.push("");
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
      `  Chance he finds the path: ${(m.findPathChance * 100).toFixed(1)}% | Expected opponent error: ${m.expectedOpponentError.toFixed(3)} E | Only moves: ${m.opponentOnlyMoves} | Natural move loss: ${m.naturalMoveLossCp} cp (${m.naturalMoveLossEs.toFixed(3)} E)`,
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
          let cpStr = "?";
          if (leaf.sfCp !== null) cpStr = `${leaf.sfCp}cp`;
          else if (leaf.sfMate !== null) cpStr = `#${leaf.sfMate}`;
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
