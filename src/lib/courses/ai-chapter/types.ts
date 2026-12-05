// SIG-1667 (epic SIG-1666, step 1/7): types and constants of the AI chapter
// move tree. The builder lives in `chapter-tree.ts`, the browser wiring in
// `browser.ts`.
import type { CourseColor, CourseLevel } from "@/src/courses/types";
import type { PositionEval } from "@/src/chess/review-engine";
import { MAIA_ELOS, type MaiaChances, type MaiaResult } from "@/src/engine/maia/protocol";
import type { PrepProfile } from "@/src/lib/prep-v2/practical-search";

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

export type ChapterResultCounts = { white: number; draws: number; black: number };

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

export type ChapterStopReason =
  | "terminal"
  | "max_depth"
  | "max_nodes"
  | "out_of_theory"
  | "below_share_threshold"
  | "transposition"
  | "no_our_move"
  | "no_engine_eval";

export type ChapterTreeNode = {
  id: string;
  fen: string;
  /** `bookKey(fen)` as 16-char hex: the transposition identity of this node. */
  key: string;
  /** Plies after the root line (root is 0). */
  ply: number;
  turn: "w" | "b";
  isOurTurn: boolean;
  /** The move that produced this node; null at the root. */
  move: { uci: string; san: string; by: "our" | "opponent" } | null;
  /** Database games with this move (the position total at the root). */
  games: number;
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
  stats: {
    nodes: number;
    leaves: number;
    transpositions: number;
    stockfishEvaluations: number;
    maiaEvaluations: number;
    xdPositions: number;
  };
  root: ChapterTreeNode;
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
  stockfishDepth?: number;
  stockfishLines?: number;
  maiaLines?: number;
  signal?: AbortSignal;
};
