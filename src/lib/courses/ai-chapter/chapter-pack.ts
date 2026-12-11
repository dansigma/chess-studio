// SIG-1669 (epic SIG-1666, step 3/7): turns a `ChapterTree` (steps 1-2/7) into
// the self-contained, budget-bounded data pack that step 4/7 sends to an LLM to
// write the chapter comments.
//
// Design choices documented here:
// 1. Pack shape & versioning: `kind: "ai-chapter-pack"`, `version: 1`, plain
//    JSON with `context`, pre-order `nodes`, and `meta`. Every node has a
//    stable `id` derived from its UCI move path from the root line's end
//    (`"root"` at the root; `"c1g5"`, `"c1g5/f6e4"`, ... below) so step 4/7 can
//    key comments independently of BFS numbering.
// 2. Role mapping (`ChapterTreeNode.role` -> `ChapterPackRole`):
//    - Root -> `"main"`.
//    - Tree `role === "trap"` -> `"trap"`.
//    - Tree `role === "refutation"` -> `"trap"` with `isRefutation: true`.
//    - Tree `role === "main"` on our move -> `"main"` (our single repertoire
//      reply in that line).
//    - Tree `role === "main"` on an opponent move -> among the parent's
//      `role === "main"` opponent children, the most-played move (highest
//      `games`, tie-broken by existing order) is `"main"`; every other
//      `role === "main"` opponent reply is `"alternative"`.
// 3. Rounding rules (both `pt-br` and `en`):
//    - Popularity share (non-root nodes with `games > 0` and `parentGames > 0`):
//      - `< 0.5%` -> `"menos de 1%"` / `"under 1%"` (`sharePct: 0`).
//      - `parentGames >= 100` -> nearest integer %, `"71%"`.
//      - `parentGames < 100` -> avoids false precision by rounding to nearest
//        5% (100% stays `"100%"`, `< 2.5%` -> `"menos de 5%"` / `"under 5%"`,
//        otherwise clamped to `[5, 95]`): `"cerca de 30%"` / `"about 30%"`.
//    - Popularity game counts:
//      - `< 100` -> exact count (`"42 partidas"` / `"42 games"`).
//      - `100..999` -> nearest 10 (`"cerca de 340 partidas"` / `"about 340 games"`).
//      - `1000..9999` -> nearest 100 (`"cerca de 1.400 partidas"` / `"about 1,400 games"`).
//      - `>= 10000` -> nearest 1000 (`"cerca de 12.000 partidas"` / `"about 12,000 games"`).
//    - Results (OUR side's perspective): integer percentages summing to 100%
//      via largest-remainder rounding, plus `scorePct` and `sample`.
//    - Trap Maia probability and expected-score loss: rounded to integer %.
// 4. Plain-language Stockfish evaluation buckets (OUR side's perspective):
//    - Forced mate (`mate !== null`) -> `"winning"` (favor `"us"` or `"opponent"`).
//    - Otherwise uses `ourExpectedScore` (prefers native Stockfish WDL, falls
//      back to `whiteWinChance` from centipawns), centered at `0.50`:
//      - `|es - 0.50| < 0.05` -> `"equal"`
//      - `0.05 <= |es - 0.50| < 0.15` -> `"small_advantage"`
//      - `0.15 <= |es - 0.50| < 0.35` -> `"clear_advantage"`
//      - `|es - 0.50| >= 0.35` (expected score >= 85%, roughly two pawns or
//        more) -> `"winning"`, so a one-pawn edge never reads as "winning".
// 5. Position facts diff: root carries a compact baseline (`rootFacts`); child
//    nodes carry only what CHANGED from their parent (`factsDiff`: pawn
//    structure, centre rams, weak squares excluding pawn-occupied squares,
//    outposts, open/half-open files + heavy pieces, diagonals, threats, and
//    tactical move flags). Empty fields are omitted so quiet moves stay short.
// 6. Size budget (`DEFAULT_CHAPTER_PACK_BYTES = 120 KiB`, about 30k tokens): measured as UTF-8
//    bytes of `JSON.stringify(pack).replaceAll("<", "\\u003c")` (matching
//    `position-pack.ts`). Progressive trimming drops lowest-value details
//    first: (1) shorten PV 6 -> 3 plies on non-trap/non-root nodes, (2) drop PV
//    on non-trap/non-root nodes, (3) drop `factsDiff.diagonals`/`weakSquares`
//    then full `factsDiff` on lowest-`rootShare` deepest non-trap nodes, (4)
//    drop `results` on lowest-`rootShare` deepest nodes, (5) drop games, remaining PV,
//    `rootFacts`, `context.character`, (6) last resort: drop lowest-`rootShare`
//    deepest non-trunk leaf nodes.
// 7. Split into parts (`splitChapterPack`): partitions `pack.nodes` into
//    `trunk` (the main-line spine plus any traps directly attached to trunk
//    nodes) and `branches` (one part per `"alternative"` subtree branching off
//    a trunk node, each carrying a compact `trunkSummary`). Every node belongs
//    to exactly one part. `maxParts` (default 8, trunk included) caps the
//    number of parts: alternatives off the same trunk position share a part,
//    then adjacent groups merge, smallest first.
// 8. Ready-to-cite text: popularity and results carry a `text` phrase in the
//    course language ("42% das partidas da base (cerca de 4.100 partidas)",
//    "26% de vitórias, 34% de empates e 40% de derrotas para as pretas ..."),
//    and the context carries localized notes on the Base XD citation, the
//    browser Maia 1800 floor, and how to read the opening character.

import { Chess, type Square } from "chess.js";
import { applyNullMoveFen } from "@/src/chess/null-move";
import {
  computeMoveFacts,
  computePositionFacts,
  computeThreats,
  computeThreatsToMove,
  structureChanges,
  type Color,
  type PawnKind,
  type PositionFacts,
  type StructureChange,
  type Threat,
  type ThreatKind,
} from "@/src/chess/facts/index";
import type { CourseColor, CourseLanguage, CourseLevel } from "@/src/courses/types";
import { loadLineOpeningCharacter, type OpeningCharacter } from "@/src/lib/ask-master/opening-character";
import { indexCatalogOpenings, openingAnchorKey } from "@/src/lib/line-opening";
import type { CatalogEntry } from "@/src/lib/openings-catalog";
import { ourExpectedScore } from "./traps";
import type {
  ChapterModelGame,
  ChapterProfile,
  ChapterResultCounts,
  ChapterStockfishEval,
  ChapterStopReason,
  ChapterTrapEvalSource,
  ChapterTree,
  ChapterTreeNode,
} from "./types";

export const CHAPTER_PACK_VERSION = 1 as const;
export const DEFAULT_CHAPTER_PACK_BYTES = 120 * 1024;
export const DEFAULT_PV_PLIES = 6;
export const DEFAULT_TRIMMED_PV_PLIES = 3;
export const SMALL_SAMPLE_PARENT_GAMES = 100;
/** Default cap on parts (trunk included) produced by `splitChapterPack`. */
export const DEFAULT_CHAPTER_PACK_MAX_PARTS = 8;

/**
 * Expected-score distance from 0.50 (OUR side's perspective) for plain-language
 * Stockfish evaluation buckets. Uses native Stockfish WDL when present, falling
 * back to `whiteWinChance` from centipawns.
 */
export const EVAL_BUCKET_THRESHOLDS_ES = {
  small: 0.05,
  clear: 0.15,
  winning: 0.35,
} as const;

export type ChapterPackRole = "main" | "alternative" | "trap";

export type ChapterPackEvalBucket = "equal" | "small_advantage" | "clear_advantage" | "winning";

export type ChapterPackEvalFavor = "equal" | "us" | "opponent";

export type ChapterPackOpening = {
  eco: string;
  name: string;
};

export type ChapterPackPopularity = {
  games: number;
  gamesText: string;
  sharePct?: number;
  shareText?: string;
  /** Ready-to-cite phrase, e.g. "42% das partidas da base (cerca de 4.100 partidas)". */
  text: string;
};

export type ChapterPackResults = {
  /** Percentages from OUR side's point of view, summing to 100. */
  winPct: number;
  drawPct: number;
  lossPct: number;
  /** Expected score percentage for OUR side: `round((wins + 0.5 * draws) / sample * 100)`. */
  scorePct: number;
  sample: number;
  /** True when `sample < tree.minPracticalGames`. */
  smallSample?: true;
  /** Ready-to-cite phrase from our side, e.g. "26% de vitórias, 34% de empates e 40% de derrotas para as pretas em cerca de 4.100 partidas da base". */
  text: string;
};

export type ChapterPackEval = {
  bucket: ChapterPackEvalBucket;
  favor: ChapterPackEvalFavor;
  label: string;
  source: ChapterTrapEvalSource;
  /** Positive when our side mates in N, negative when opponent mates in N. */
  mateIn?: number;
  /** Short principal variation in SAN with move numbers. */
  pv?: string;
};

export type ChapterPackTrap = {
  maiaProbPct: number;
  maiaProbText: string;
  /** Opponent expected-score loss in percentage points (0..100). */
  lossPct: number;
  evalSource: ChapterTrapEvalSource;
  popular: boolean;
  refutation: {
    /** Immediate refuting move with move number (e.g. `"7...dxe5"`). */
    move: string;
    /** Full refutation line from the tree (or engine PV fallback) with move numbers. */
    line: string;
    stopReason?: ChapterStopReason;
  };
};

export type ChapterPackTransposition = {
  /** Target node id; null only when the size budget dropped the target (the `line` remains). */
  nodeId: string | null;
  /** Readable SAN line from root to the target node (or `"root"`). */
  line: string;
};

export type ChapterPackThreat = {
  kind: ThreatKind;
  by: Color;
  san: string;
  piece?: string;
  targets: string[];
};

export type ChapterPackPawnItem = {
  kind: PawnKind;
  side: Color;
  square: string;
};

export type ChapterPackWeakSquareItem = {
  side: Color;
  square: string;
};

export type ChapterPackOutpostItem = {
  side: Color;
  piece: "N" | "B";
  square: string;
};

export type ChapterPackDiagonalItem = {
  diagonal: "a1h8" | "h1a8";
  controller: Color | null;
  pieces: string[];
};

export type ChapterPackFileChange = Extract<
  StructureChange,
  { kind: "file-opened" | "file-closed" | "file-half-opened" }
>;

export type ChapterPackFactsDiff = {
  pawns?: {
    added?: ChapterPackPawnItem[];
    removed?: ChapterPackPawnItem[];
  };
  centre?: {
    ramsAdded?: string[];
    ramsRemoved?: string[];
  };
  weakSquares?: {
    added?: ChapterPackWeakSquareItem[];
    removed?: ChapterPackWeakSquareItem[];
  };
  outposts?: {
    added?: ChapterPackOutpostItem[];
    removed?: ChapterPackOutpostItem[];
  };
  files?: {
    changes?: ChapterPackFileChange[];
    heavyPiecesAdded?: Array<{ file: string; piece: string }>;
    heavyPiecesRemoved?: Array<{ file: string; piece: string }>;
  };
  diagonals?: ChapterPackDiagonalItem[];
  threats?: {
    created?: ChapterPackThreat[];
    neutralized?: ChapterPackThreat[];
    exposed?: ChapterPackThreat[];
  };
  tactics?: {
    check?: true;
    mate?: true;
    sacrifice?: true;
    castle?: "k" | "q";
  };
};

export type ChapterPackRootFacts = {
  pawns?: ChapterPackPawnItem[];
  weakSquares?: ChapterPackWeakSquareItem[];
  outposts?: ChapterPackOutpostItem[];
  files?: Array<{ file: string; openness: "open" | "half-open"; halfOpenFor?: Color; heavyPieces?: string[] }>;
  diagonals?: ChapterPackDiagonalItem[];
  threats?: ChapterPackThreat[];
};

export type ChapterPackMove = {
  san: string;
  uci: string;
  moveNumber: number;
  by: "our" | "opponent";
  /** Formatted move with move number, e.g. `"5.Bg5"` or `"5...Ne4"`. */
  label: string;
};

export type ChapterPackNode = {
  games?: ChapterModelGame[];
  /** Stable UCI path id from the root line's end (`"root"` or `"c1g5/f6e4"`). */
  id: string;
  parentId: string | null;
  ply: number;
  role: ChapterPackRole;
  /** True on refutation steps inside a trap branch. */
  isRefutation?: true;
  move: ChapterPackMove | null;
  /** Present only when ECO or opening name changed from the parent. */
  opening?: ChapterPackOpening;
  popularity?: ChapterPackPopularity;
  results?: ChapterPackResults;
  eval?: ChapterPackEval;
  trap?: ChapterPackTrap;
  transposesTo?: ChapterPackTransposition;
  stopReason?: ChapterStopReason;
  rootFacts?: ChapterPackRootFacts;
  factsDiff?: ChapterPackFactsDiff;
};

export type ChapterPackContext = {
  rootLine: string;
  rootMoves: string[];
  startFen: string;
  side: CourseColor;
  level: CourseLevel;
  eloLabel: string;
  language: CourseLanguage;
  profile: ChapterProfile;
  opening: ChapterPackOpening | null;
  character: OpeningCharacter | null;
  popularitySource: {
    name: "Base XD";
    citationNote: string;
  };
  maiaElo: number;
  /** Localized note when browser Maia's 1800 floor is above part of the audience. */
  maiaFloorNote?: string;
  /** Localized guide to the `character` percentiles; dropped with `character`. */
  characterNote?: string;
};

export type ChapterPackBudgetMeta = {
  maxBytes: number;
  actualBytes: number;
  trimmed: boolean;
  droppedFields: string[];
  droppedNodes: number;
};

export type ChapterPack = {
  kind: "ai-chapter-pack";
  version: typeof CHAPTER_PACK_VERSION;
  context: ChapterPackContext;
  nodes: ChapterPackNode[];
  meta: {
    totalNodes: number;
    budget: ChapterPackBudgetMeta;
  };
};

export type ChapterPackTrunkSummary = {
  trunkLine: string;
  lineToBranch: string;
  branchPointId: string;
  mainContinuation?: {
    nodeId: string;
    moveLabel: string;
    popularity?: ChapterPackPopularity;
    evalLabel?: string;
  };
  nodes: Array<{
    id: string;
    moveLabel: string | null;
    evalLabel?: string;
    opening?: ChapterPackOpening;
  }>;
};

export type ChapterPackPart = {
  kind: "trunk" | "branch";
  partId: string;
  /** First (most played) alternative of this part. */
  branchRootId?: string;
  /** Every alternative subtree in this part (more than one only when grouped by `maxParts`). */
  branchRootIds?: string[];
  branchLabel?: string;
  context: ChapterPackContext;
  trunkSummary?: ChapterPackTrunkSummary;
  nodes: ChapterPackNode[];
  meta: {
    totalNodes: number;
    budget: ChapterPackBudgetMeta;
  };
};

export type ChapterPackSplit = {
  kind: "ai-chapter-pack-split";
  version: typeof CHAPTER_PACK_VERSION;
  trunk: ChapterPackPart;
  branches: ChapterPackPart[];
};

export type OpeningCharacterLoader = (
  fens: readonly string[],
  catalog: readonly CatalogEntry[],
) => Promise<{ opening: ChapterPackOpening | null; character: OpeningCharacter | null }>;

export type BuildChapterPackOptions = {
  language: CourseLanguage;
  /** Opening catalog used to resolve opening name/ECO changes along the tree and root character. */
  catalog?: readonly CatalogEntry[];
  /** Override for loading root opening + character (defaults to `loadLineOpeningCharacter`). */
  loadOpeningCharacter?: OpeningCharacterLoader;
  /** Pre-resolved root opening (used when no catalog is supplied, or as fallback). */
  opening?: ChapterPackOpening | null;
  /** Pre-resolved opening character (overrides loader when explicitly provided). */
  character?: OpeningCharacter | null;
  /** UTF-8 JSON byte budget (default 120 KiB). */
  maxBytes?: number;
  /** Max plies in each node's principal variation (default 6). */
  pvPlies?: number;
};

export type SplitChapterPackOptions = {
  /** Optional per-part UTF-8 byte budget (defaults to `pack.meta.budget.maxBytes`). */
  maxPartBytes?: number;
  /**
   * Maximum number of parts, trunk included (default 8). When there are more
   * alternatives than branch parts allowed, alternatives off the same trunk
   * position share one part, then adjacent groups (along the trunk) merge,
   * smallest first.
   */
  maxParts?: number;
};

const utf8Encoder = new TextEncoder();

/** UTF-8 byte length matching `buildPositionPack` (escaping `<` for safe JSON embedding). */
export function packByteLength(value: unknown): number {
  return utf8Encoder.encode(JSON.stringify(value).replaceAll("<", "\\u003c")).byteLength;
}

/** Parse `(turn, fullmove)` from a FEN string. */
function fenTurnAndMoveNumber(fen: string): { turn: Color; moveNumber: number } {
  const parts = fen.trim().split(/\s+/);
  const turn: Color = parts[1] === "b" ? "b" : "w";
  const parsed = Number.parseInt(parts[5] ?? "1", 10);
  return { turn, moveNumber: Number.isFinite(parsed) && parsed > 0 ? parsed : 1 };
}

/** Format a single move with move number, e.g. `"5.Bg5"` or `"5...Ne4"`. */
export function formatMoveLabel(parentFen: string, san: string): { moveNumber: number; label: string } {
  const { turn, moveNumber } = fenTurnAndMoveNumber(parentFen);
  return {
    moveNumber,
    label: turn === "w" ? `${moveNumber}.${san}` : `${moveNumber}...${san}`,
  };
}

/** Format a SAN move sequence starting at `startFen` with move numbers. */
export function formatSanLine(startFen: string, sans: readonly string[], maxPlies = sans.length): string {
  const limit = Math.min(sans.length, Math.max(0, maxPlies));
  if (limit === 0) return "";
  let { turn, moveNumber } = fenTurnAndMoveNumber(startFen);
  const tokens: string[] = [];
  for (let i = 0; i < limit; i += 1) {
    const san = sans[i];
    if (turn === "w") {
      tokens.push(`${moveNumber}.${san}`);
      turn = "b";
    } else {
      tokens.push(i === 0 ? `${moveNumber}...${san}` : san);
      turn = "w";
      moveNumber += 1;
    }
  }
  return tokens.join(" ");
}

/** Format an integer with thousands separator matching `pt-br` (`1.400`) or `en` (`1,400`). */
function formatInteger(n: number, language: CourseLanguage): string {
  const sep = language === "pt-br" ? "." : ",";
  return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, sep);
}

/** Round and phrase a database game count in `pt-br` or `en`. */
export function formatGameCount(games: number, language: CourseLanguage): string {
  const unit = (count: number) => {
    if (language === "pt-br") return count === 1 ? "partida" : "partidas";
    return count === 1 ? "game" : "games";
  };
  const approx = language === "pt-br" ? "cerca de" : "about";
  if (games < 100) {
    return `${games} ${unit(games)}`;
  }
  if (games < 1_000) {
    const rounded = Math.round(games / 10) * 10;
    return `${approx} ${formatInteger(rounded, language)} ${unit(rounded)}`;
  }
  if (games < 10_000) {
    const rounded = Math.round(games / 100) * 100;
    return `${approx} ${formatInteger(rounded, language)} ${unit(rounded)}`;
  }
  const rounded = Math.round(games / 1_000) * 1_000;
  return `${approx} ${formatInteger(rounded, language)} ${unit(rounded)}`;
}

/**
 * Round and phrase a move's share of parent-position games in Base XD.
 * - `parentGames >= 100`: nearest integer percentage (`"71%"`).
 * - `parentGames < 100`: nearest 5% with approximate phrasing (`"cerca de 30%"` / `"about 30%"`),
 *   except `100%` (all games) and `< 2.5%` (`"menos de 5%"` / `"under 5%"`).
 * - `< 0.5%` when `games > 0`: `"menos de 1%"` / `"under 1%"`.
 */
export function formatShare(
  share: number,
  parentGames: number,
  language: CourseLanguage,
): { sharePct: number; shareText: string } {
  const pct = share * 100;
  if (pct < 0.5) {
    return {
      sharePct: 0,
      shareText: language === "pt-br" ? "menos de 1%" : "under 1%",
    };
  }
  if (parentGames < SMALL_SAMPLE_PARENT_GAMES) {
    if (share >= 0.995) {
      return { sharePct: 100, shareText: "100%" };
    }
    if (pct < 2.5) {
      return {
        sharePct: 0,
        shareText: language === "pt-br" ? "menos de 5%" : "under 5%",
      };
    }
    const rounded = Math.min(95, Math.max(5, Math.round(pct / 5) * 5));
    return {
      sharePct: rounded,
      shareText: language === "pt-br" ? `cerca de ${rounded}%` : `about ${rounded}%`,
    };
  }
  const rounded = Math.round(pct);
  return { sharePct: rounded, shareText: `${rounded}%` };
}

export function formatPopularity(
  games: number,
  share: number,
  parentGames: number | null,
  language: CourseLanguage,
): ChapterPackPopularity | undefined {
  if (games <= 0) return undefined;
  const gamesText = formatGameCount(games, language);
  if (parentGames === null || parentGames <= 0) {
    const text = language === "pt-br" ? `${gamesText} na base` : `${gamesText} in the database`;
    return { games, gamesText, text };
  }
  const { sharePct, shareText } = formatShare(share, parentGames, language);
  const text = language === "pt-br"
    ? `${shareText} das partidas da base (${gamesText})`
    : `${shareText} of the database games (${gamesText})`;
  return { games, gamesText, sharePct, shareText, text };
}

/** Round three non-negative counts to integer percentages summing to exactly 100. */
function roundPercentagesTo100(a: number, b: number, c: number): [number, number, number] {
  const total = a + b + c;
  if (total <= 0) return [0, 0, 0];
  const exact = [a, b, c].map((v) => (v * 100) / total);
  const floored = exact.map((v) => Math.floor(v));
  const remainder = 100 - (floored[0] + floored[1] + floored[2]);
  const order = exact
    .map((v, i) => ({ i, frac: v - floored[i] }))
    .sort((x, y) => y.frac - x.frac || x.i - y.i);
  for (let k = 0; k < remainder; k += 1) {
    floored[order[k].i] += 1;
  }
  return [floored[0], floored[1], floored[2]];
}

/** Format Base XD results from OUR side's point of view. */
export function formatResults(
  results: ChapterResultCounts,
  side: CourseColor,
  minPracticalGames: number,
  language: CourseLanguage = "en",
): ChapterPackResults | undefined {
  const sample = results.white + results.draws + results.black;
  if (sample <= 0) return undefined;
  const wins = side === "white" ? results.white : results.black;
  const draws = results.draws;
  const losses = side === "white" ? results.black : results.white;
  const [winPct, drawPct, lossPct] = roundPercentagesTo100(wins, draws, losses);
  const scorePct = Math.round(((wins + 0.5 * draws) / sample) * 100);
  const gamesText = formatGameCount(sample, language);
  const text = language === "pt-br"
    ? `${winPct}% de vitórias, ${drawPct}% de empates e ${lossPct}% de derrotas para as ${side === "white" ? "brancas" : "pretas"} em ${gamesText} da base`
    : `${winPct}% wins, ${drawPct}% draws and ${lossPct}% losses for ${side === "white" ? "White" : "Black"} in ${gamesText} in the database`;
  return {
    winPct,
    drawPct,
    lossPct,
    scorePct,
    sample,
    ...(sample < minPracticalGames ? { smallSample: true as const } : {}),
    text,
  };
}

function evalLabel(
  bucket: ChapterPackEvalBucket,
  favor: ChapterPackEvalFavor,
  language: CourseLanguage,
  mateIn?: number,
): string {
  if (mateIn !== undefined) {
    const plies = Math.abs(mateIn);
    if (language === "pt-br") {
      return favor === "us" ? `posição ganha para nós (mate em ${plies})` : `posição ganha para o adversário (mate em ${plies})`;
    }
    return favor === "us" ? `winning for us (mate in ${plies})` : `winning for the opponent (mate in ${plies})`;
  }
  if (bucket === "equal" || favor === "equal") {
    return language === "pt-br" ? "igualdade" : "equal";
  }
  if (language === "pt-br") {
    switch (bucket) {
      case "small_advantage":
        return favor === "us" ? "pequena vantagem nossa" : "pequena vantagem do adversário";
      case "clear_advantage":
        return favor === "us" ? "vantagem clara nossa" : "vantagem clara do adversário";
      case "winning":
        return favor === "us" ? "posição ganha para nós" : "posição ganha para o adversário";
    }
  }
  switch (bucket) {
    case "small_advantage":
      return favor === "us" ? "small advantage for us" : "small advantage for the opponent";
    case "clear_advantage":
      return favor === "us" ? "clear advantage for us" : "clear advantage for the opponent";
    case "winning":
      return favor === "us" ? "winning for us" : "winning for the opponent";
  }
}

/**
 * Convert a node's best Stockfish line into a plain-language evaluation bucket
 * from OUR side's perspective, plus a short principal variation.
 */
export function formatEval(
  stockfish: ChapterStockfishEval | null,
  fen: string,
  turn: Color,
  side: CourseColor,
  language: CourseLanguage,
  pvPlies = DEFAULT_PV_PLIES,
): ChapterPackEval | undefined {
  const best = stockfish?.lines[0];
  if (!best) return undefined;
  const ourTurn: Color = side === "white" ? "w" : "b";
  const { score, source } = ourExpectedScore(best, turn, ourTurn);
  const pv = formatSanLine(fen, stockfish.principalVariation, pvPlies);

  if (best.mate !== null) {
    const ourMate = side === "white" ? best.mate : -best.mate;
    const favor: ChapterPackEvalFavor = ourMate > 0 ? "us" : "opponent";
    return {
      bucket: "winning",
      favor,
      label: evalLabel("winning", favor, language, ourMate),
      source,
      mateIn: ourMate,
      ...(pv ? { pv } : {}),
    };
  }

  const edge = score - 0.5;
  const absEdge = Math.abs(edge);
  let bucket: ChapterPackEvalBucket;
  if (absEdge < EVAL_BUCKET_THRESHOLDS_ES.small) {
    bucket = "equal";
  } else if (absEdge < EVAL_BUCKET_THRESHOLDS_ES.clear) {
    bucket = "small_advantage";
  } else if (absEdge < EVAL_BUCKET_THRESHOLDS_ES.winning) {
    bucket = "clear_advantage";
  } else {
    bucket = "winning";
  }
  const favor: ChapterPackEvalFavor = bucket === "equal" ? "equal" : edge > 0 ? "us" : "opponent";
  return {
    bucket,
    favor,
    label: evalLabel(bucket, favor, language),
    source,
    ...(pv ? { pv } : {}),
  };
}

function formatPieceLabel(facts: PositionFacts, square: string): string {
  const piece = facts.pieces.find((p) => p.square === square);
  if (!piece) return square;
  return `${piece.type === "p" ? "" : piece.type.toUpperCase()}${square}`;
}

function effectiveWeakSquares(facts: PositionFacts): ChapterPackWeakSquareItem[] {
  const pawnSquares = new Set(facts.pieces.filter((p) => p.type === "p").map((p) => p.square));
  return facts.weakSquares
    .filter(({ square }) => !pawnSquares.has(square))
    .map(({ side, square }) => ({ side, square }))
    .sort((a, b) => a.side.localeCompare(b.side) || a.square.localeCompare(b.square));
}

function formatOutposts(facts: PositionFacts): ChapterPackOutpostItem[] {
  return facts.outposts
    .map(({ color, occupant, square }) => ({
      side: color,
      piece: (occupant === "n" ? "N" : "B") as "N" | "B",
      square,
    }))
    .sort((a, b) => a.side.localeCompare(b.side) || a.square.localeCompare(b.square) || a.piece.localeCompare(b.piece));
}

function formatDiagonals(facts: PositionFacts): ChapterPackDiagonalItem[] {
  return facts.diagonals
    .map(({ diagonal, controller, pieces }) => ({
      diagonal,
      controller,
      pieces: pieces.map((sq) => formatPieceLabel(facts, sq)).sort(),
    }))
    .sort((a, b) => a.diagonal.localeCompare(b.diagonal));
}

function formatThreatOnFen(fen: string, threat: Threat): ChapterPackThreat {
  let san = threat.uci;
  let piece: string | undefined;
  try {
    const base = new Chess(fen);
    const board = base.turn() === threat.by ? base : new Chess(applyNullMoveFen(fen));
    const mover = board.get(threat.from as Square);
    if (mover) {
      piece = `${mover.type === "p" ? "" : mover.type.toUpperCase()}${threat.from}`;
    }
    const found = board.moves({ verbose: true }).find((m) => m.lan === threat.uci);
    if (found) san = found.san;
  } catch {
    // Keep UCI fallback when null move cannot be constructed (e.g. side in check).
  }
  return {
    kind: threat.kind,
    by: threat.by,
    san,
    ...(piece ? { piece } : {}),
    targets: [...threat.targets],
  };
}

/** Compact baseline position facts for the chapter root node. */
export function computeRootFacts(fen: string): ChapterPackRootFacts | undefined {
  const facts = computePositionFacts(fen);
  if (!facts.valid) return undefined;

  const pawns: ChapterPackPawnItem[] = facts.pawns
    .map(({ kind, color, square }) => ({ kind, side: color, square }))
    .sort((a, b) => a.side.localeCompare(b.side) || a.square.localeCompare(b.square) || a.kind.localeCompare(b.kind));
  const weakSquares = effectiveWeakSquares(facts);
  const outposts = formatOutposts(facts);
  const files = facts.files
    .map((f) => ({
      file: f.file,
      openness: f.openness,
      ...(f.halfOpenFor ? { halfOpenFor: f.halfOpenFor } : {}),
      ...(f.heavyPieces.length ? { heavyPieces: f.heavyPieces.map((sq) => formatPieceLabel(facts, sq)).sort() } : {}),
    }))
    .sort((a, b) => a.file.localeCompare(b.file));
  const diagonals = formatDiagonals(facts).filter((d) => d.pieces.length > 0 || d.controller !== null);
  const threats: ChapterPackThreat[] = [];
  for (const set of [computeThreatsToMove(fen), computeThreats(fen)]) {
    if (set.status !== "ok") continue;
    for (const threat of set.threats) {
      threats.push(formatThreatOnFen(fen, threat));
    }
  }

  const rootFacts: ChapterPackRootFacts = {};
  if (pawns.length > 0) rootFacts.pawns = pawns;
  if (weakSquares.length > 0) rootFacts.weakSquares = weakSquares;
  if (outposts.length > 0) rootFacts.outposts = outposts;
  if (files.length > 0) rootFacts.files = files;
  if (diagonals.length > 0) rootFacts.diagonals = diagonals;
  if (threats.length > 0) rootFacts.threats = threats;

  return Object.keys(rootFacts).length > 0 ? rootFacts : undefined;
}

/**
 * Compute only the position facts that CHANGED between `parentFen` and `nodeFen`
 * when `uci` is played. Returns `undefined` when nothing notable changed.
 */
export function computeFactsDiff(parentFen: string, nodeFen: string, uci: string): ChapterPackFactsDiff | undefined {
  const before = computePositionFacts(parentFen);
  const after = computePositionFacts(nodeFen);
  if (!before.valid || !after.valid) return undefined;

  const diff: ChapterPackFactsDiff = {};

  // 1. Pawn structure (isolated, doubled, passed, backward)
  const pawnKey = (p: ChapterPackPawnItem) => `${p.kind}:${p.side}:${p.square}`;
  const beforePawns = new Map(
    before.pawns.map((p) => {
      const item: ChapterPackPawnItem = { kind: p.kind, side: p.color, square: p.square };
      return [pawnKey(item), item];
    }),
  );
  const afterPawns = new Map(
    after.pawns.map((p) => {
      const item: ChapterPackPawnItem = { kind: p.kind, side: p.color, square: p.square };
      return [pawnKey(item), item];
    }),
  );
  const pawnsAdded = [...afterPawns.entries()]
    .filter(([k]) => !beforePawns.has(k))
    .map(([, v]) => v)
    .sort((a, b) => a.side.localeCompare(b.side) || a.square.localeCompare(b.square) || a.kind.localeCompare(b.kind));
  const pawnsRemoved = [...beforePawns.entries()]
    .filter(([k]) => !afterPawns.has(k))
    .map(([, v]) => v)
    .sort((a, b) => a.side.localeCompare(b.side) || a.square.localeCompare(b.square) || a.kind.localeCompare(b.kind));
  if (pawnsAdded.length > 0 || pawnsRemoved.length > 0) {
    diff.pawns = {
      ...(pawnsAdded.length > 0 ? { added: pawnsAdded } : {}),
      ...(pawnsRemoved.length > 0 ? { removed: pawnsRemoved } : {}),
    };
  }

  // Centre rams
  const beforeRams = new Set(before.centre.rams);
  const afterRams = new Set(after.centre.rams);
  const ramsAdded = [...afterRams].filter((sq) => !beforeRams.has(sq)).sort();
  const ramsRemoved = [...beforeRams].filter((sq) => !afterRams.has(sq)).sort();
  if (ramsAdded.length > 0 || ramsRemoved.length > 0) {
    diff.centre = {
      ...(ramsAdded.length > 0 ? { ramsAdded } : {}),
      ...(ramsRemoved.length > 0 ? { ramsRemoved } : {}),
    };
  }

  // 2. Weak squares (excluding squares occupied by a pawn)
  const weakKey = (w: ChapterPackWeakSquareItem) => `${w.side}:${w.square}`;
  const beforeWeak = new Map(effectiveWeakSquares(before).map((w) => [weakKey(w), w]));
  const afterWeak = new Map(effectiveWeakSquares(after).map((w) => [weakKey(w), w]));
  const weakAdded = [...afterWeak.entries()].filter(([k]) => !beforeWeak.has(k)).map(([, v]) => v);
  const weakRemoved = [...beforeWeak.entries()].filter(([k]) => !afterWeak.has(k)).map(([, v]) => v);
  if (weakAdded.length > 0 || weakRemoved.length > 0) {
    diff.weakSquares = {
      ...(weakAdded.length > 0 ? { added: weakAdded } : {}),
      ...(weakRemoved.length > 0 ? { removed: weakRemoved } : {}),
    };
  }

  // 3. Outposts
  const outpostKey = (o: ChapterPackOutpostItem) => `${o.side}:${o.piece}:${o.square}`;
  const beforeOutposts = new Map(formatOutposts(before).map((o) => [outpostKey(o), o]));
  const afterOutposts = new Map(formatOutposts(after).map((o) => [outpostKey(o), o]));
  const outpostsAdded = [...afterOutposts.entries()].filter(([k]) => !beforeOutposts.has(k)).map(([, v]) => v);
  const outpostsRemoved = [...beforeOutposts.entries()].filter(([k]) => !afterOutposts.has(k)).map(([, v]) => v);
  if (outpostsAdded.length > 0 || outpostsRemoved.length > 0) {
    diff.outposts = {
      ...(outpostsAdded.length > 0 ? { added: outpostsAdded } : {}),
      ...(outpostsRemoved.length > 0 ? { removed: outpostsRemoved } : {}),
    };
  }

  // 4. Files (openness changes + heavy pieces entering/leaving open or half-open files)
  const fileChanges = structureChanges(parentFen, nodeFen).filter(
    (c): c is ChapterPackFileChange =>
      c.kind === "file-opened" || c.kind === "file-closed" || c.kind === "file-half-opened",
  );
  const beforeHeavy = new Set(
    before.files.flatMap((f) => f.heavyPieces.map((sq) => `${f.file}:${formatPieceLabel(before, sq)}`)),
  );
  const afterHeavy = new Set(
    after.files.flatMap((f) => f.heavyPieces.map((sq) => `${f.file}:${formatPieceLabel(after, sq)}`)),
  );
  const heavyAdded = [...afterHeavy]
    .filter((k) => !beforeHeavy.has(k))
    .sort()
    .map((k) => {
      const [file, piece] = k.split(":");
      return { file, piece };
    });
  const heavyRemoved = [...beforeHeavy]
    .filter((k) => !afterHeavy.has(k))
    .sort()
    .map((k) => {
      const [file, piece] = k.split(":");
      return { file, piece };
    });
  if (fileChanges.length > 0 || heavyAdded.length > 0 || heavyRemoved.length > 0) {
    diff.files = {
      ...(fileChanges.length > 0 ? { changes: fileChanges } : {}),
      ...(heavyAdded.length > 0 ? { heavyPiecesAdded: heavyAdded } : {}),
      ...(heavyRemoved.length > 0 ? { heavyPiecesRemoved: heavyRemoved } : {}),
    };
  }

  // 5. Diagonals (long diagonals whose controller or pieces changed)
  const beforeDiag = new Map(formatDiagonals(before).map((d) => [d.diagonal, d]));
  const changedDiagonals = formatDiagonals(after).filter((d) => {
    const prev = beforeDiag.get(d.diagonal);
    return !prev || prev.controller !== d.controller || prev.pieces.join(",") !== d.pieces.join(",");
  });
  if (changedDiagonals.length > 0) {
    diff.diagonals = changedDiagonals;
  }

  // 6. Threats & tactical move flags (via computeMoveFacts)
  const moveFacts = computeMoveFacts(parentFen, uci);
  if (moveFacts) {
    const created = moveFacts.threats.created.map((t) => formatThreatOnFen(nodeFen, t));
    const neutralized = moveFacts.threats.neutralized.map((t) => formatThreatOnFen(parentFen, t));
    const exposed = moveFacts.threats.exposed.map((t) => formatThreatOnFen(nodeFen, t));
    if (created.length > 0 || neutralized.length > 0 || exposed.length > 0) {
      diff.threats = {
        ...(created.length > 0 ? { created } : {}),
        ...(neutralized.length > 0 ? { neutralized } : {}),
        ...(exposed.length > 0 ? { exposed } : {}),
      };
    }

    const tactics: NonNullable<ChapterPackFactsDiff["tactics"]> = {};
    if (moveFacts.check) tactics.check = true;
    if (moveFacts.mate) tactics.mate = true;
    if (moveFacts.sacrifice) tactics.sacrifice = true;
    if (moveFacts.castle) tactics.castle = moveFacts.castle;
    if (Object.keys(tactics).length > 0) {
      diff.tactics = tactics;
    }
  }

  return Object.keys(diff).length > 0 ? diff : undefined;
}

/** Reconstruct the FEN history of the root line (oldest first, root last). */
function rootFenHistory(tree: ChapterTree): string[] {
  if (tree.rootMoves.length === 0) return [tree.startFen];
  const board = new Chess();
  const fens = [board.fen()];
  for (const san of tree.rootMoves) {
    try {
      board.move(san);
      fens.push(board.fen());
    } catch {
      return [tree.startFen];
    }
  }
  return fens;
}

/** Derive the pack role (`main` / `alternative` / `trap`) for each child of `parent`. */
function deriveChildRoles(parent: ChapterTreeNode): Map<ChapterTreeNode, ChapterPackRole> {
  const roles = new Map<ChapterTreeNode, ChapterPackRole>();
  let mainOpponentPicked = false;
  // Pick the most-played `role === "main"` opponent child as `"main"`.
  const mainOpponentChildren = parent.children.filter((c) => c.role === "main" && c.move?.by === "opponent");
  let primaryOpponent: ChapterTreeNode | null = null;
  for (const child of mainOpponentChildren) {
    if (!primaryOpponent || child.games > primaryOpponent.games) {
      primaryOpponent = child;
    }
  }

  for (const child of parent.children) {
    if (child.role === "trap" || child.role === "refutation") {
      roles.set(child, "trap");
    } else if (child.move?.by === "opponent") {
      if (!mainOpponentPicked && child === primaryOpponent) {
        roles.set(child, "main");
        mainOpponentPicked = true;
      } else {
        roles.set(child, "alternative");
      }
    } else {
      roles.set(child, "main");
    }
  }
  return roles;
}

/** Extract the refutation SAN line and terminal stop reason from a trap node's descendants. */
function extractRefutation(
  trapNode: ChapterTreeNode,
  maxPlies = DEFAULT_PV_PLIES,
): { line: string; stopReason?: ChapterStopReason } {
  const sans: string[] = [];
  let current = trapNode;
  let stopReason: ChapterStopReason | undefined;

  while (sans.length < maxPlies) {
    const next = current.children.find((c) => c.role === "refutation") ?? current.children.find((c) => c.role === "main");
    if (!next || !next.move) break;
    sans.push(next.move.san);
    current = next;
    if (current.stopReason) stopReason = current.stopReason;
  }

  if (sans.length === 0 && trapNode.stockfish?.principalVariation.length) {
    return {
      line: formatSanLine(trapNode.fen, trapNode.stockfish.principalVariation, maxPlies),
    };
  }
  if (sans.length === 0 && trapNode.trap) {
    return {
      line: formatMoveLabel(trapNode.fen, trapNode.trap.refutationMove.san).label,
    };
  }
  return {
    line: formatSanLine(trapNode.fen, sans, maxPlies),
    ...(stopReason ? { stopReason } : {}),
  };
}

const CHARACTER_NOTE: Record<CourseLanguage, string> = {
  en: "Opening character percentiles are 0-100: decisive (share of decisive games), closed (how closed the positions are), breadth (variety of continuations) and endgame (tendency to reach an endgame). 70 or above is high, 30 or below is low; describe the character in words and do not quote the numbers.",
  "pt-br": "Os percentis do caráter da abertura vão de 0 a 100: decisive (partidas decisivas), closed (posições fechadas), breadth (variedade de continuações) e endgame (tendência a finais). 70 ou mais é alto, 30 ou menos é baixo; descreva o caráter em palavras e não cite os números.",
};

function maiaFloorNote(minElo: number, eloLabel: string, language: CourseLanguage): string {
  return language === "pt-br"
    ? `O Maia do navegador tem Elo mínimo de ${minElo}; para o público ${eloLabel}, as probabilidades das armadilhas podem estar subestimadas.`
    : `The Pinokio human-move model has a minimum Elo of ${minElo}; for a ${eloLabel} audience, trap probabilities may be underestimated.`;
}

function popularityCitationNote(language: CourseLanguage): string {
  return language === "pt-br"
    ? "Popularidade e resultados vêm da Base XD (partidas da base, não do nível do aluno). Cite como \"nas partidas da base\", nunca \"no seu nível\"."
    : "Popularity and results come from Base XD (database games, not the student's rating band). Cite them as \"in the database games\", never \"at your level\".";
}

function formatMaiaProbText(prob: number, language: CourseLanguage): { pct: number; text: string } {
  const raw = prob * 100;
  if (raw < 0.5) {
    return { pct: 0, text: language === "pt-br" ? "menos de 1%" : "under 1%" };
  }
  const pct = Math.round(raw);
  return { pct, text: `${pct}%` };
}

type NodeMetaForBudget = {
  rootShare: number;
  ply: number;
  isTrunk: boolean;
  isTrap: boolean;
  fen: string;
  stockfish: ChapterStockfishEval | null;
};

/** Identify all node IDs belonging to the main-line trunk spine. */
function trunkSpineIds(nodes: readonly ChapterPackNode[]): Set<string> {
  const childrenByParent = new Map<string, ChapterPackNode[]>();
  for (const node of nodes) {
    if (node.parentId !== null) {
      const list = childrenByParent.get(node.parentId) ?? [];
      list.push(node);
      childrenByParent.set(node.parentId, list);
    }
  }
  const spine = new Set<string>();
  let current = nodes.find((n) => n.parentId === null);
  while (current) {
    spine.add(current.id);
    const children: ChapterPackNode[] = childrenByParent.get(current.id) ?? [];
    current = children.find((c) => c.role === "main");
  }
  return spine;
}

/**
 * Enforce `maxBytes` on a `ChapterPack` or `ChapterPackPart` by progressively
 * dropping lowest-value fields first, prioritizing high-`rootShare` and shallow
 * nodes. Mutates `target` in place and updates `target.meta.budget`.
 */
function enforceBudget<T extends { context: ChapterPackContext; nodes: ChapterPackNode[]; meta: { totalNodes: number; budget: ChapterPackBudgetMeta } }>(
  target: T,
  maxBytes: number,
  nodeMeta: ReadonlyMap<string, NodeMetaForBudget>,
  pvPlies: number,
): void {
  const droppedFields = new Set<string>();
  let droppedNodes = 0;

  const updateMeta = () => {
    target.meta.totalNodes = target.nodes.length;
    target.meta.budget = {
      maxBytes,
      actualBytes: 0,
      trimmed: droppedFields.size > 0 || droppedNodes > 0,
      droppedFields: [...droppedFields],
      droppedNodes,
    };
    let bytes = packByteLength(target);
    target.meta.budget.actualBytes = bytes;
    // Re-measure once so the serialized digit width of `actualBytes` itself is exact.
    bytes = packByteLength(target);
    target.meta.budget.actualBytes = bytes;
    const finalBytes = packByteLength(target);
    if (finalBytes !== bytes) {
      target.meta.budget.actualBytes = finalBytes;
    }
  };

  updateMeta();
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Order nodes from lowest priority to highest priority: lowest rootShare, deepest ply, non-trunk first.
  const lowPriorityFirst = () =>
    [...target.nodes]
      .filter((n) => n.parentId !== null)
      .sort((a, b) => {
        const ma = nodeMeta.get(a.id);
        const mb = nodeMeta.get(b.id);
        const trapDiff = Number(Boolean(ma?.isTrap)) - Number(Boolean(mb?.isTrap));
        if (trapDiff !== 0) return trapDiff;
        const shareDiff = (ma?.rootShare ?? 0) - (mb?.rootShare ?? 0);
        if (shareDiff !== 0) return shareDiff;
        return b.ply - a.ply;
      });

  // Stage 1: shorten eval.pv from `pvPlies` down to `DEFAULT_TRIMMED_PV_PLIES` on non-trap/non-root nodes.
  if (pvPlies > DEFAULT_TRIMMED_PV_PLIES) {
    for (const node of lowPriorityFirst()) {
      if (target.meta.budget.actualBytes <= maxBytes) return;
      if (node.role === "trap" || !node.eval?.pv) continue;
      // Each space-separated token of a formatted line is one ply ("5.Bg5",
      // "Ne4", "6.Nxe4"), so the pack's own string can be shortened without
      // the engine data (which split parts do not carry).
      const shorter = node.eval.pv.split(" ").slice(0, DEFAULT_TRIMMED_PV_PLIES).join(" ");
      if (shorter.length < node.eval.pv.length) {
        node.eval.pv = shorter;
        droppedFields.add("eval.pv(shortened)");
        updateMeta();
      }
    }
  }
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Stage 2: drop eval.pv on non-trap/non-root nodes.
  for (const node of lowPriorityFirst()) {
    if (target.meta.budget.actualBytes <= maxBytes) return;
    if (node.role === "trap" || !node.eval?.pv) continue;
    delete node.eval.pv;
    droppedFields.add("eval.pv");
    updateMeta();
  }
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Stage 3a: drop verbose factsDiff sub-fields (diagonals, weakSquares) on non-trap nodes.
  for (const node of lowPriorityFirst()) {
    if (target.meta.budget.actualBytes <= maxBytes) return;
    if (node.role === "trap" || !node.factsDiff) continue;
    let changed = false;
    if (node.factsDiff.diagonals) {
      delete node.factsDiff.diagonals;
      droppedFields.add("factsDiff.diagonals");
      changed = true;
    }
    if (node.factsDiff.weakSquares) {
      delete node.factsDiff.weakSquares;
      droppedFields.add("factsDiff.weakSquares");
      changed = true;
    }
    if (changed) {
      if (Object.keys(node.factsDiff).length === 0) delete node.factsDiff;
      updateMeta();
    }
  }
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Stage 3b: drop remaining factsDiff on lowest-priority non-trap nodes.
  for (const node of lowPriorityFirst()) {
    if (target.meta.budget.actualBytes <= maxBytes) return;
    if (node.role === "trap" || !node.factsDiff) continue;
    delete node.factsDiff;
    droppedFields.add("factsDiff");
    updateMeta();
  }
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Stage 4: drop results on lowest-priority nodes (keeping popularity).
  for (const node of lowPriorityFirst()) {
    if (target.meta.budget.actualBytes <= maxBytes) return;
    if (!node.results) continue;
    delete node.results;
    droppedFields.add("results");
    updateMeta();
  }
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Keep the citations through routine trimming, then free their space
  // before dropping the root facts, remaining PVs or nodes.
  for (const node of [...lowPriorityFirst(), ...target.nodes.filter((n) => n.parentId === null)]) {
    if (target.meta.budget.actualBytes <= maxBytes) return;
    if (node.games) {
      delete node.games;
      droppedFields.add("games");
      updateMeta();
    }
  }

  // Stage 5: drop remaining eval.pv, trap factsDiff, rootFacts, and context.character.
  for (const node of target.nodes) {
    if (target.meta.budget.actualBytes <= maxBytes) return;
    if (node.eval?.pv) {
      delete node.eval.pv;
      droppedFields.add("eval.pv");
      updateMeta();
    }
    if (node.factsDiff) {
      delete node.factsDiff;
      droppedFields.add("factsDiff");
      updateMeta();
    }
    if (node.rootFacts) {
      delete node.rootFacts;
      droppedFields.add("rootFacts");
      updateMeta();
    }
  }
  if (target.meta.budget.actualBytes > maxBytes && target.context.character !== null) {
    target.context.character = null;
    delete target.context.characterNote;
    droppedFields.add("context.character");
    updateMeta();
  }
  if (target.meta.budget.actualBytes <= maxBytes) return;

  // Stage 6 (last resort): prune lowest-priority leaf nodes until under budget (never dropping the first node).
  while (target.meta.budget.actualBytes > maxBytes && target.nodes.length > 1) {
    const parentIds = new Set(target.nodes.map((n) => n.parentId).filter((id): id is string => id !== null));
    // Keep transposition targets while any other leaf can go, so
    // `transposesTo.nodeId` keeps pointing at a node in the pack.
    const referenced = new Set(target.nodes.map((n) => n.transposesTo?.nodeId).filter((id): id is string => Boolean(id)));
    const allLeaves = target.nodes.filter((n, idx) => idx > 0 && !parentIds.has(n.id));
    const freeLeaves = allLeaves.filter((n) => !referenced.has(n.id));
    const leaves = (freeLeaves.length > 0 ? freeLeaves : allLeaves)
      .sort((a, b) => {
        const ma = nodeMeta.get(a.id);
        const mb = nodeMeta.get(b.id);
        const trunkDiff = Number(Boolean(ma?.isTrunk)) - Number(Boolean(mb?.isTrunk));
        if (trunkDiff !== 0) return trunkDiff;
        const shareDiff = (ma?.rootShare ?? 0) - (mb?.rootShare ?? 0);
        if (shareDiff !== 0) return shareDiff;
        return b.ply - a.ply;
      });
    const victim = leaves[0];
    if (!victim) break;
    const idx = target.nodes.indexOf(victim);
    if (idx < 0) break;
    target.nodes.splice(idx, 1);
    // A dropped target leaves its readable `line` on the transposing node.
    for (const node of target.nodes) {
      if (node.transposesTo?.nodeId === victim.id) node.transposesTo = { ...node.transposesTo, nodeId: null };
    }
    droppedNodes += 1;
    updateMeta();
  }
}

/**
 * Build the AI chapter data pack from a `ChapterTree`.
 * Pure and injectable: pass `catalog` and/or `loadOpeningCharacter` in tests so
 * no network or filesystem reads are required.
 */
export async function buildChapterPack(
  tree: ChapterTree,
  options: BuildChapterPackOptions,
): Promise<ChapterPack> {
  const { language } = options;
  const maxBytes = options.maxBytes ?? DEFAULT_CHAPTER_PACK_BYTES;
  if (!Number.isInteger(maxBytes) || maxBytes < 512) {
    throw new Error(`Invalid maxBytes: ${String(maxBytes)}`);
  }
  const pvPlies = options.pvPlies ?? DEFAULT_PV_PLIES;
  if (!Number.isInteger(pvPlies) || pvPlies < 0) {
    throw new Error(`Invalid pvPlies: ${String(pvPlies)}`);
  }

  const catalog = options.catalog;
  const openingIndex = catalog ? indexCatalogOpenings(catalog, true) : null;
  const rootFens = rootFenHistory(tree);

  let rootOpening: ChapterPackOpening | null = options.opening ?? null;
  let character: OpeningCharacter | null = options.character ?? null;

  if (catalog && (options.opening === undefined || options.character === undefined)) {
    const loader = options.loadOpeningCharacter ?? loadLineOpeningCharacter;
    const loaded = await loader(rootFens, catalog);
    if (options.opening === undefined) rootOpening = loaded.opening;
    if (options.character === undefined) character = loaded.character;
  }

  // Pass 1: assign stable UCI-path IDs and readable SAN paths for transposition resolution.
  const treeIdToPackId = new Map<string, string>();
  const treeIdToLine = new Map<string, string>();

  function indexIds(node: ChapterTreeNode, parentPackId: string | null, parentSans: string[]): void {
    const packId = parentPackId === null
      ? "root"
      : parentPackId === "root"
        ? node.move!.uci
        : `${parentPackId}/${node.move!.uci}`;
    const sans = node.move ? [...parentSans, node.move.san] : parentSans;
    treeIdToPackId.set(node.id, packId);
    treeIdToLine.set(node.id, sans.length === 0 ? "root" : formatSanLine(tree.startFen, sans));
    for (const child of node.children) {
      indexIds(child, packId, sans);
    }
  }
  indexIds(tree.root, null, []);

  // Pass 2: build pack nodes in pre-order traversal.
  const nodes: ChapterPackNode[] = [];
  const nodeMeta = new Map<string, NodeMetaForBudget>();

  function visit(
    node: ChapterTreeNode,
    parent: ChapterTreeNode | null,
    role: ChapterPackRole,
    activeOpening: ChapterPackOpening | null,
  ): void {
    const id = treeIdToPackId.get(node.id)!;
    const parentId = parent ? treeIdToPackId.get(parent.id)! : null;

    // Opening name/ECO change detection along the path.
    let nodeOpening: ChapterPackOpening | undefined;
    let nextActiveOpening = activeOpening;
    if (openingIndex && parent !== null) {
      const entry = openingIndex.get(openingAnchorKey(node.fen));
      if (entry && (entry.eco !== activeOpening?.eco || entry.name !== activeOpening?.name)) {
        nodeOpening = { eco: entry.eco, name: entry.name };
        nextActiveOpening = nodeOpening;
      }
    }

    const move: ChapterPackMove | null = parent && node.move
      ? {
          san: node.move.san,
          uci: node.move.uci,
          by: node.move.by,
          ...formatMoveLabel(parent.fen, node.move.san),
        }
      : null;

    const popularity = formatPopularity(
      node.games,
      node.share,
      parent ? parent.games : null,
      language,
    );

    const results = formatResults(node.results, tree.side, tree.minPracticalGames, language);

    const evalInfo = formatEval(node.stockfish, node.fen, node.turn, tree.side, language, pvPlies);

    let trapInfo: ChapterPackTrap | undefined;
    if (node.role === "trap" && node.trap) {
      const maia = formatMaiaProbText(node.trap.maiaProb, language);
      const refutation = extractRefutation(node, pvPlies);
      trapInfo = {
        maiaProbPct: maia.pct,
        maiaProbText: maia.text,
        lossPct: Math.round(node.trap.expectedScoreLoss * 100),
        evalSource: node.trap.evalSource,
        popular: node.trap.popular,
        refutation: {
          move: formatMoveLabel(node.fen, node.trap.refutationMove.san).label,
          line: refutation.line,
          ...(refutation.stopReason ? { stopReason: refutation.stopReason } : {}),
        },
      };
    }

    let transposesTo: ChapterPackTransposition | undefined;
    if (node.transposesTo !== null) {
      const targetId = treeIdToPackId.get(node.transposesTo);
      const targetLine = treeIdToLine.get(node.transposesTo);
      if (targetId && targetLine) {
        transposesTo = { nodeId: targetId, line: targetLine };
      }
    }

    const rootFacts = parent === null ? computeRootFacts(node.fen) : undefined;
    const factsDiff = parent && node.move ? computeFactsDiff(parent.fen, node.fen, node.move.uci) : undefined;

    const packNode: ChapterPackNode = {
      id,
      parentId,
      ply: node.ply,
      role,
      ...(node.role === "refutation" ? { isRefutation: true as const } : {}),
      move,
      ...(nodeOpening ? { opening: nodeOpening } : {}),
      ...(popularity ? { popularity } : {}),
      ...(node.modelGame ? { games: [{ ...node.modelGame }] } : {}),
      ...(results ? { results } : {}),
      ...(evalInfo ? { eval: evalInfo } : {}),
      ...(trapInfo ? { trap: trapInfo } : {}),
      ...(transposesTo ? { transposesTo } : {}),
      ...(node.stopReason ? { stopReason: node.stopReason } : {}),
      ...(rootFacts ? { rootFacts } : {}),
      ...(factsDiff ? { factsDiff } : {}),
    };

    nodes.push(packNode);
    nodeMeta.set(id, {
      rootShare: node.rootShare,
      ply: node.ply,
      isTrunk: false,
      isTrap: role === "trap",
      fen: node.fen,
      stockfish: node.stockfish,
    });

    const childRoles = deriveChildRoles(node);
    for (const child of node.children) {
      visit(child, node, childRoles.get(child) ?? "main", nextActiveOpening);
    }
  }

  visit(tree.root, null, "main", rootOpening);

  const spine = trunkSpineIds(nodes);
  for (const id of spine) {
    const meta = nodeMeta.get(id);
    if (meta) meta.isTrunk = true;
  }

  const context: ChapterPackContext = {
    rootLine: tree.rootLine,
    rootMoves: [...tree.rootMoves],
    startFen: tree.startFen,
    side: tree.side,
    level: tree.level,
    eloLabel: tree.eloLabel,
    language,
    profile: tree.profile,
    opening: rootOpening,
    character,
    popularitySource: {
      name: "Base XD",
      citationNote: popularityCitationNote(language),
    },
    maiaElo: tree.maiaElo,
    ...(tree.traps.maiaFloorApplied
      ? { maiaFloorNote: maiaFloorNote(tree.traps.maiaMinElo, tree.eloLabel, language) }
      : {}),
    ...(character ? { characterNote: CHARACTER_NOTE[language] } : {}),
  };

  const pack: ChapterPack = {
    kind: "ai-chapter-pack",
    version: CHAPTER_PACK_VERSION,
    context,
    nodes,
    meta: {
      totalNodes: nodes.length,
      budget: {
        maxBytes,
        actualBytes: 0,
        trimmed: false,
        droppedFields: [],
        droppedNodes: 0,
      },
    },
  };

  enforceBudget(pack, maxBytes, nodeMeta, pvPlies);
  return pack;
}

/**
 * Split a `ChapterPack` into `trunk` + main `branches` for part-by-part LLM
 * writing in step 4/7.
 *
 * - `trunk`: the main-line spine from root (following `role === "main"`
 *   children) plus any `role === "trap"` subtrees directly attached to trunk
 *   spine nodes.
 * - `branches`: one `ChapterPackPart` per `role === "alternative"` subtree
 *   branching off a trunk spine node, ordered root-to-leaf (preserving sibling
 *   most-played order). Each branch carries a compact `trunkSummary` showing
 *   the trunk line up to the branch point and the main continuation played
 *   there.
 *
 * Every node in `pack.nodes` appears in exactly one part.
 */
export function splitChapterPack(
  pack: ChapterPack,
  options: SplitChapterPackOptions = {},
): ChapterPackSplit {
  const maxPartBytes = options.maxPartBytes ?? pack.meta.budget.maxBytes;
  if (!Number.isInteger(maxPartBytes) || maxPartBytes < 512) {
    throw new Error(`Invalid maxPartBytes: ${String(maxPartBytes)}`);
  }
  const maxParts = options.maxParts ?? DEFAULT_CHAPTER_PACK_MAX_PARTS;
  if (!Number.isInteger(maxParts) || maxParts < 2) {
    throw new Error(`Invalid maxParts: ${String(maxParts)}`);
  }

  const childrenByParent = new Map<string, ChapterPackNode[]>();
  for (const node of pack.nodes) {
    if (node.parentId !== null) {
      const list = childrenByParent.get(node.parentId) ?? [];
      list.push(node);
      childrenByParent.set(node.parentId, list);
    }
  }

  const root = pack.nodes.find((n) => n.parentId === null);
  if (!root) {
    throw new Error("ChapterPack has no root node");
  }

  // Walk the trunk spine (following `role === "main"`).
  const spine: ChapterPackNode[] = [];
  let cursor: ChapterPackNode | undefined = root;
  while (cursor) {
    spine.push(cursor);
    const children: ChapterPackNode[] = childrenByParent.get(cursor.id) ?? [];
    cursor = children.find((c) => c.role === "main");
  }
  const spineSet = new Set(spine.map((n) => n.id));

  const cloneNode = (node: ChapterPackNode): ChapterPackNode => structuredClone(node);

  function collectSubtree(start: ChapterPackNode): ChapterPackNode[] {
    const out: ChapterPackNode[] = [];
    const stack: ChapterPackNode[] = [start];
    while (stack.length > 0) {
      const current = stack.pop()!;
      out.push(cloneNode(current));
      const children = childrenByParent.get(current.id) ?? [];
      for (let i = children.length - 1; i >= 0; i -= 1) {
        stack.push(children[i]);
      }
    }
    return out;
  }

  // Build trunk nodes: spine + any direct non-alternative (i.e. trap) subtrees off spine nodes.
  const trunkNodes: ChapterPackNode[] = [];
  const branchRoots: Array<{ branchPoint: ChapterPackNode; branchRoot: ChapterPackNode }> = [];

  for (const spineNode of spine) {
    trunkNodes.push(cloneNode(spineNode));
    const children = childrenByParent.get(spineNode.id) ?? [];
    for (const child of children) {
      if (spineSet.has(child.id)) continue;
      if (child.role === "alternative") {
        branchRoots.push({ branchPoint: spineNode, branchRoot: child });
      } else {
        // Direct trap (and its refutation) off the trunk stays with the trunk.
        trunkNodes.push(...collectSubtree(child));
      }
    }
  }

  // Reconstruct the full trunk SAN line for branch summaries.
  const spineSans = spine.map((n) => n.move?.san).filter((s): s is string => Boolean(s));
  const fullTrunkLine = spineSans.length > 0
    ? formatSanLine(pack.context.startFen, spineSans)
    : pack.context.rootLine;

  function makePartMeta(part: Omit<ChapterPackPart, "meta">): ChapterPackPart {
    const built: ChapterPackPart = {
      ...part,
      meta: {
        totalNodes: part.nodes.length,
        budget: {
          maxBytes: maxPartBytes,
          actualBytes: 0,
          trimmed: false,
          droppedFields: [],
          droppedNodes: 0,
        },
      },
    };
    const metaMap = new Map<string, NodeMetaForBudget>(
      built.nodes.map((n) => [
        n.id,
        {
          rootShare: (n.popularity?.sharePct ?? 0) / 100,
          ply: n.ply,
          isTrunk: spineSet.has(n.id),
          isTrap: n.role === "trap",
          fen: pack.context.startFen,
          stockfish: null,
        },
      ]),
    );
    enforceBudget(built, maxPartBytes, metaMap, DEFAULT_TRIMMED_PV_PLIES);
    return built;
  }

  const trunk = makePartMeta({
    kind: "trunk",
    partId: "trunk",
    context: structuredClone(pack.context),
    nodes: trunkNodes,
  });

  // Group alternatives so the split never exceeds `maxParts`: one part per
  // alternative when it fits, else one per trunk position, else merge
  // adjacent trunk positions (smallest combined subtree first).
  type BranchItem = { branchPoint: ChapterPackNode; branchRoot: ChapterPackNode; size: number };
  const subtreeSize = (start: ChapterPackNode): number =>
    1 + (childrenByParent.get(start.id) ?? []).reduce((sum, child) => sum + subtreeSize(child), 0);
  const items: BranchItem[] = branchRoots.map((b) => ({ ...b, size: subtreeSize(b.branchRoot) }));
  const maxBranches = maxParts - 1;
  let groups: BranchItem[][] = items.map((item) => [item]);
  if (groups.length > maxBranches) {
    const byPoint = new Map<string, BranchItem[]>();
    for (const item of items) {
      const list = byPoint.get(item.branchPoint.id) ?? [];
      list.push(item);
      byPoint.set(item.branchPoint.id, list);
    }
    groups = [...byPoint.values()].sort(
      (a, b) => spine.indexOf(a[0].branchPoint) - spine.indexOf(b[0].branchPoint),
    );
    const sizeOf = (group: BranchItem[]) => group.reduce((sum, item) => sum + item.size, 0);
    while (groups.length > maxBranches) {
      let best = 0;
      for (let k = 1; k < groups.length - 1; k += 1) {
        if (sizeOf(groups[k]) + sizeOf(groups[k + 1]) < sizeOf(groups[best]) + sizeOf(groups[best + 1])) best = k;
      }
      groups.splice(best, 2, [...groups[best], ...groups[best + 1]]);
    }
  }

  const branches: ChapterPackPart[] = groups.map((group) => {
    // The summary goes up to the deepest branch point of the group; earlier
    // branch points are on that trunk prefix too.
    const branchPoint = group.reduce(
      (deepest, item) => (spine.indexOf(item.branchPoint) > spine.indexOf(deepest) ? item.branchPoint : deepest),
      group[0].branchPoint,
    );
    const branchRoot = group[0].branchRoot;
    const bpIndex = spine.indexOf(branchPoint);
    const prefixSpine = spine.slice(0, bpIndex + 1);
    const prefixSans = prefixSpine.map((n) => n.move?.san).filter((s): s is string => Boolean(s));
    const lineToBranch = prefixSans.length > 0
      ? formatSanLine(pack.context.startFen, prefixSans)
      : "root";
    const mainNext = spine[bpIndex + 1];

    const trunkSummary: ChapterPackTrunkSummary = {
      trunkLine: fullTrunkLine,
      lineToBranch,
      branchPointId: branchPoint.id,
      ...(mainNext && mainNext.move
        ? {
            mainContinuation: {
              nodeId: mainNext.id,
              moveLabel: mainNext.move.label,
              ...(mainNext.popularity ? { popularity: structuredClone(mainNext.popularity) } : {}),
              ...(mainNext.eval ? { evalLabel: mainNext.eval.label } : {}),
            },
          }
        : {}),
      nodes: prefixSpine.map((n) => ({
        id: n.id,
        moveLabel: n.move?.label ?? null,
        ...(n.eval ? { evalLabel: n.eval.label } : {}),
        ...(n.opening ? { opening: { ...n.opening } } : {}),
      })),
    };

    const branchNodes = group.flatMap((item) => collectSubtree(item.branchRoot));

    return makePartMeta({
      kind: "branch",
      partId: `branch:${branchRoot.id}`,
      branchRootId: branchRoot.id,
      branchRootIds: group.map((item) => item.branchRoot.id),
      branchLabel: group.map((item) => item.branchRoot.move?.label ?? item.branchRoot.id).join(" / "),
      context: structuredClone(pack.context),
      trunkSummary,
      nodes: branchNodes,
    });
  });

  return {
    kind: "ai-chapter-pack-split",
    version: CHAPTER_PACK_VERSION,
    trunk,
    branches,
  };
}
