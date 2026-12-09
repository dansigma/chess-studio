// SIG-1667 / SIG-1668 (epic SIG-1666, steps 1-2/7): types and constants of the
// AI chapter move tree (main lines + Maia/Stockfish trap branches). The builder
// lives in `chapter-tree.ts`, trap helpers in `traps.ts`, browser wiring in
// `browser.ts`.
import type { CourseColor, CourseLevel } from "@/src/courses/types";
import type { PositionEval } from "@/src/chess/review-engine";
import { MAIA_ELOS, type MaiaChances, type MaiaResult } from "@/src/engine/maia/protocol";
import type { ExplorerGameRow } from "@/src/lib/explorer-types";
import { ERROR_REGRET_THRESHOLD } from "@/src/lib/prep/opponent-model";
import { DEFAULT_STABILITY_THRESHOLD_ES, type PrepProfile } from "@/src/lib/prep-v2/practical-search";

export type ChapterProfile = PrepProfile;

/**
 * Course concession table (centipawns). Deliberately separate from the prep
 * table (`PROFILE_DEFAULT_CONCESSION_CP` in `src/lib/prep-v2/practical-search.ts`):
 * prep's `armadilha` is unbounded, a course chapter concedes at most 100 cp.
 */
export const COURSE_PROFILE_CONCESSION_CP: Readonly<Record<ChapterProfile, number>> = {
  solida: 20,
  pratica: 60,
  armadilha: 100,
};

export type CourseLevelMaia = {
  /** Course rating band. */
  label: string;
  /** Maia Elo actually used (recorded in the output tree). */
  elo: number;
};

/**
 * Level -> Maia Elo. Maia only ships 1800..2600 (`MAIA_ELOS`), so the two lower
 * course bands use the lowest available Elo (1800) and 2000+ uses 2200.
 */
export const LEVEL_MAIA_ELO: Readonly<Record<CourseLevel, CourseLevelMaia>> = {
  beginner: { label: "u1600", elo: MAIA_ELOS[0] },
  intermediate: { label: "1600-2000", elo: MAIA_ELOS[0] },
  advanced: { label: "2000+", elo: MAIA_ELOS[2] },
};

export const DEFAULT_MIN_OPPONENT_SHARE = 0.05;
export const DEFAULT_MIN_GAMES = 20;
/**
 * Games a move needs before its database result counts as its practical score.
 * Below it the move is ranked as unscored, so a handful of lucky games cannot
 * beat a well-tested move.
 */
export const DEFAULT_MIN_PRACTICAL_GAMES = 10;
export const DEFAULT_STOCKFISH_DEPTH = 18;
export const DEFAULT_STOCKFISH_LINES = 5;
export const DEFAULT_MAIA_LINES = 5;
export const DEFAULT_CHAPTER_TREE_BUDGET = { maxDepth: 12, maxNodes: 250 } as const;

/** Minimum opponent expected-score loss (0..1) for a move to qualify as a trap. */
export const DEFAULT_TRAP_LOSS_THRESHOLD = ERROR_REGRET_THRESHOLD;
/**
 * Maximum plies in a trap's refutation line (after the trap move itself). The
 * same for every profile: the profile decides which traps enter the chapter,
 * not how far a refutation must go to show the gain.
 */
export const DEFAULT_MAX_REFUTATION_PLIES = 6;
/**
 * Trap candidates collected before ranking, as a multiple of the chapter cap:
 * bounds the extra Stockfish work on large trees while still letting a more
 * relevant trap deeper in the tree beat a weak one near the root.
 */
export const TRAP_CANDIDATE_POOL_FACTOR = 3;
/** Clean material gain (points: P=1, N/B=3, R=5, Q=9) that ends a refutation early. */
export const DEFAULT_REFUTATION_MATERIAL_GAIN = 2;
/** Expected-score delta (0..1) within which a quiet refutation position is considered stable. */
export const DEFAULT_REFUTATION_STABILITY_ES = DEFAULT_STABILITY_THRESHOLD_ES;

export type TrapProfileConfig = {
  /** Minimum Maia probability at the audience's level for an opponent move to be a trap (0..1). */
  minMaiaProb: number;
  /** Minimum expected-score loss for the opponent (0..1, raw without REGRET_CALIBRATION_FACTOR). */
  minExpectedScoreLoss: number;
  /** Maximum trap branches allowed across the entire chapter. */
  maxPerChapter: number;
  /** Maximum trap branches allowed at a single opponent position. */
  maxPerPosition: number;
};

/**
 * Profile-specific trap selection defaults (initial SIG-1668 values, not yet
 * calibrated on real chapters; tune them here). All profiles require at least
 * `ERROR_REGRET_THRESHOLD` (0.10) expected-score loss so a trap is always a
 * genuine blunder; `solida` keeps only frequent traps and fewer branches, while
 * `armadilha` admits rarer human mistakes and a higher chapter cap.
 */
export const COURSE_PROFILE_TRAP_CONFIG: Readonly<Record<ChapterProfile, TrapProfileConfig>> = {
  solida: {
    minMaiaProb: 0.08,
    minExpectedScoreLoss: DEFAULT_TRAP_LOSS_THRESHOLD,
    maxPerChapter: 4,
    maxPerPosition: 1,
  },
  pratica: {
    minMaiaProb: 0.05,
    minExpectedScoreLoss: DEFAULT_TRAP_LOSS_THRESHOLD,
    maxPerChapter: 8,
    maxPerPosition: 2,
  },
  armadilha: {
    minMaiaProb: 0.03,
    minExpectedScoreLoss: DEFAULT_TRAP_LOSS_THRESHOLD,
    maxPerChapter: 12,
    maxPerPosition: 3,
  },
};

export type TrapConfigInput = {
  minMaiaProb?: number;
  minExpectedScoreLoss?: number;
  maxPerChapter?: number;
  maxPerPosition?: number;
  maxRefutationPlies?: number;
};

export type ChapterResultCounts = { white: number; draws: number; black: number };

export type ChapterModelGame = {
  id: string;
  white: string;
  black: string;
  year: number;
  event: string;
  result: NonNullable<ExplorerGameRow["winner"]>;
  /** Ready-to-cite plain text, e.g. "Carlsen–Caruana, 2019". */
  citation: string;
};

export type ChapterXdMove = ChapterResultCounts & {
  uci: string;
  san: string;
  games: number;
};

export type ChapterXdPosition = ChapterResultCounts & {
  /** Games reaching this position in Base XD. */
  total: number;
  moves: ChapterXdMove[];
};

export type StockfishRequest = { depth: number; multiPv: number; legalMoves: number; signal: AbortSignal };
export type MaiaRequest = { elo: number; oppoElo: number; lines: number; signal: AbortSignal };

/**
 * External services, injected so tests run in Node with fakes. A Stockfish or
 * Maia call that fails or returns null leaves that node without the
 * evaluation; it never aborts the whole chapter.
 */
export type ChapterTreeDeps = {
  /** Base XD moves for one position (no Lichess). */
  xd: (fen: string, signal: AbortSignal) => Promise<ChapterXdPosition>;
  /** Base XD game headers for a selected citation position. */
  xdGames?: (fen: string, signal: AbortSignal) => Promise<readonly ExplorerGameRow[]>;
  /** Stockfish MultiPV, best line first, scores from White's point of view. */
  stockfish: (fen: string, request: StockfishRequest) => Promise<PositionEval | null>;
  /** Maia for the last position of `fens` (oldest first, current last). */
  maia: (fens: readonly string[], request: MaiaRequest) => Promise<MaiaResult | null>;
};

export type ChapterStockfishLine = {
  uci: string;
  san: string;
  pvUci: string[];
  pvSan: string[];
  /** Pawns from White's point of view (mate encoded as ±(10000 − 10·N)). */
  whitePawns: number;
  /** Mate in N from White's point of view (positive: White mates), or null. */
  mate: number | null;
  /** Native Stockfish WDL from the side-to-move perspective (per thousand), or null when absent. */
  wdl: [number, number, number] | null;
};

export type ChapterStockfishEval = {
  depth: number;
  lines: ChapterStockfishLine[];
  /** SAN principal variation of the best line. */
  principalVariation: string[];
};

export type ChapterMaiaEval = {
  /** Elo actually used for this node (see `LEVEL_MAIA_ELO`). */
  elo: number;
  moves: { uci: string; san: string; prob: number }[];
  chances: MaiaChances | null;
};

export type ChapterNodeRole = "main" | "trap" | "refutation";

export type ChapterTrapEvalSource = "wdl" | "cp_fallback";

export type ChapterTrapInfo = {
  /** Maia probability of the opponent playing this trap move at `maiaElo` (0..1). */
  maiaProb: number;
  /** Expected-score loss suffered by the opponent (0..1, uncalibrated). */
  expectedScoreLoss: number;
  /** Whether `expectedScoreLoss` came from native Stockfish WDL or the cp -> win-chance fallback. */
  evalSource: ChapterTrapEvalSource;
  /** Our immediate refuting move against this trap. */
  refutationMove: { uci: string; san: string };
  /**
   * True for a popular database move already on the main line (its refutation
   * is the main line below it, no extra nodes, not counted in the trap caps);
   * false for a trap branch added from Maia.
   */
  popular: boolean;
  /** Ranking score: parent `rootShare` x `maiaProb` x `expectedScoreLoss`. */
  relevance: number;
};

export type ChapterStopReason =
  | "terminal"
  | "max_depth"
  | "max_nodes"
  | "out_of_theory"
  | "below_share_threshold"
  | "transposition"
  | "no_our_move"
  | "no_engine_eval"
  | "refutation_material_won"
  | "refutation_stable"
  | "refutation_max_plies";

export type ChapterTreeNode = {
  id: string;
  /** Role of this node: regular main-line theory, an opponent trap blunder, or a refutation step. */
  role: ChapterNodeRole;
  fen: string;
  /** `bookKey(fen)` as 16-char hex: the transposition identity of this node. */
  key: string;
  /** Plies after the root line (root is 0). */
  ply: number;
  turn: "w" | "b";
  isOurTurn: boolean;
  /** The move that produced this node; null at the root. */
  move: { uci: string; san: string; by: "our" | "opponent" } | null;
  /** Trap metadata; non-null iff `role === "trap"`. */
  trap: ChapterTrapInfo | null;
  /** Database games with this move (the position total at the root). */
  games: number;
  modelGame?: ChapterModelGame;
  /** Share of the parent position's games (1 at the root). */
  share: number;
  /** Share of the root position's games. */
  rootShare: number;
  results: ChapterResultCounts;
  stockfish: ChapterStockfishEval | null;
  /** Cached by position: on a transposing leaf it comes from the first path's history. */
  maia: ChapterMaiaEval | null;
  /** On our move: the practical score that chose it (our side, 0..1), or null when unscored. */
  practicalScore: number | null;
  /** Node id this node transposes to; such nodes are leaves. */
  transposesTo: string | null;
  transposesToKey: string | null;
  /** Why the line ends here; null on a node that was expanded. */
  stopReason: ChapterStopReason | null;
  children: ChapterTreeNode[];
};

export type ChapterTrapMetadata = {
  minMaiaProb: number;
  minExpectedScoreLoss: number;
  maxPerChapter: number;
  maxPerPosition: number;
  maxRefutationPlies: number;
  /** Minimum Elo supported by browser Maia (`MAIA_ELOS[0]`, 1800). */
  maiaMinElo: number;
  /** True when the course audience band reaches below `maiaMinElo` (beginner, intermediate), so trap probabilities may be underestimated. */
  maiaFloorApplied: boolean;
  /** Human-readable note when `maiaFloorApplied` is true; null otherwise. */
  maiaFloorNote: string | null;
};

export type ChapterTree = {
  kind: "ai-chapter-tree";
  version: 1;
  source: "xd";
  rootLine: string;
  /** SAN moves of the root line (empty when it was given as a FEN). */
  rootMoves: string[];
  startFen: string;
  rootKey: string;
  side: CourseColor;
  level: CourseLevel;
  eloLabel: string;
  /** Maia Elo actually used everywhere in this tree. */
  maiaElo: number;
  profile: ChapterProfile;
  concessionCp: number;
  budget: { maxDepth: number; maxNodes: number };
  minOpponentShare: number;
  minGames: number;
  minPracticalGames: number;
  traps: ChapterTrapMetadata;
  stats: {
    nodes: number;
    leaves: number;
    transpositions: number;
    /** All `role: "trap"` nodes, popular ones included. */
    traps: number;
    /** Popular main-line moves marked as traps in place. */
    popularTraps: number;
    refutationNodes: number;
    stockfishEvaluations: number;
    maiaEvaluations: number;
    xdPositions: number;
  };
  root: ChapterTreeNode;
};

export type ChapterTreeStage = "tree" | "traps";

export type ChapterTreeProgress = {
  stage: ChapterTreeStage;
  positionsEvaluated: number;
  trapsFound: number;
  nodesCreated: number;
};

export type BuildChapterTreeInput = {
  /** Root line as SAN moves (e.g. "1.d4 f5 2.c4 Nf6 3.Nc3 g6 4.Nf3 Bg7") or a FEN. */
  rootLine: string;
  /** Course colour: the side being taught ("our" side). */
  side: CourseColor;
  level: CourseLevel;
  profile: ChapterProfile;
  budget?: { maxDepth?: number; maxNodes?: number };
  /** Opponent moves below this share of the position's games are dropped. */
  minOpponentShare?: number;
  /** Positions with fewer database games than this are out of theory. */
  minGames?: number;
  /** Games a move needs for its database result to count (default 10). */
  minPracticalGames?: number;
  /** Trap detection and refutation overrides (defaults come from `COURSE_PROFILE_TRAP_CONFIG`). */
  traps?: TrapConfigInput;
  stockfishDepth?: number;
  stockfishLines?: number;
  maiaLines?: number;
  signal?: AbortSignal;
  /** Optional observational progress callback (never alters tree output). */
  onProgress?: (progress: ChapterTreeProgress) => void;
};
