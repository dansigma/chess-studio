// SIG-1668 (epic SIG-1666, step 2/7): expected-score, material, and config
// helpers for Maia + Stockfish trap detection and refutation stop rules.
//
// Calibration note: we reuse `ERROR_REGRET_THRESHOLD` (0.10) and
// `expectedScore(wdl, "balanced")` from `src/lib/prep/opponent-model.ts`, and
// deliberately do NOT apply `REGRET_CALIBRATION_FACTOR` (see the note at the
// top of `src/lib/prep-v2/practical-search.ts`).
import type { Move } from "chess.js";
import type { CourseColor, CourseLevel } from "@/src/courses/types";
import { materialBalance } from "@/src/chess/material";
import { whiteWinChance } from "@/src/chess/review-accuracy";
import { MAIA_ELOS } from "@/src/engine/maia/protocol";
import { expectedScore } from "@/src/lib/prep/opponent-model";
import {
  COURSE_PROFILE_TRAP_CONFIG,
  DEFAULT_MAX_REFUTATION_PLIES,
  LEVEL_MAIA_ELO,
  type ChapterProfile,
  type ChapterStockfishLine,
  type ChapterTrapEvalSource,
  type ChapterTrapMetadata,
  type TrapConfigInput,
} from "./types";

/**
 * Expected score in [0, 1] from the side-to-move's perspective for a Stockfish
 * line. Uses native Stockfish WDL (`expectedScore(wdl, "balanced")`) when
 * present; otherwise falls back to `whiteWinChance(whitePawns) / 100` (flipped
 * when Black is to move), which already handles mate scores and cp clamping.
 */
export function lineExpectedScoreStm(
  line: Pick<ChapterStockfishLine, "whitePawns" | "wdl">,
  turn: "w" | "b",
): { score: number; source: ChapterTrapEvalSource } {
  if (line.wdl) {
    return {
      score: expectedScore([line.wdl[0], line.wdl[1], line.wdl[2]], "balanced"),
      source: "wdl",
    };
  }
  const whiteEs = whiteWinChance(line.whitePawns) / 100;
  return {
    score: turn === "w" ? whiteEs : 1 - whiteEs,
    source: "cp_fallback",
  };
}

/**
 * Expected-score loss (0..1) of an opponent move against the best move at the
 * same position. `best` is the opponent position's best line (opponent to
 * move); `played` is either another line of that MultiPV (same side to move)
 * or the best line of the position after the move (our side to move).
 *
 * Both sides of the comparison always use the same source: native WDL when
 * both lines carry it, otherwise the `whiteWinChance` fallback for both. Mixing
 * a WDL score with a cp-derived one would compare two different scales and can
 * invent (or hide) a 0.10 loss.
 */
export function opponentMoveLoss(
  best: Pick<ChapterStockfishLine, "whitePawns" | "wdl">,
  bestTurn: "w" | "b",
  played: Pick<ChapterStockfishLine, "whitePawns" | "wdl">,
  playedTurn: "w" | "b",
): { loss: number; source: ChapterTrapEvalSource } {
  const bothWdl = Boolean(best.wdl && played.wdl);
  const strip = <T extends Pick<ChapterStockfishLine, "whitePawns" | "wdl">>(line: T) =>
    bothWdl ? line : { whitePawns: line.whitePawns, wdl: null };
  const bestEs = lineExpectedScoreStm(strip(best), bestTurn).score;
  const playedStm = lineExpectedScoreStm(strip(played), playedTurn).score;
  const playedEs = playedTurn === bestTurn ? playedStm : 1 - playedStm;
  return { loss: Math.max(0, bestEs - playedEs), source: bothWdl ? "wdl" : "cp_fallback" };
}

/** Return the loss evidence only when the move passes both trap thresholds. */
export function assessPracticalTrap(
  probability: number,
  thresholds: Pick<ChapterTrapMetadata, "minMaiaProb" | "minExpectedScoreLoss">,
  ...evaluation: Parameters<typeof opponentMoveLoss>
): ReturnType<typeof opponentMoveLoss> | undefined {
  if (!(probability >= thresholds.minMaiaProb)) return;
  const result = opponentMoveLoss(...evaluation);
  if (result.loss >= thresholds.minExpectedScoreLoss) return result;
}

/** Expected score in [0, 1] from our course side's perspective. */
export function ourExpectedScore(
  line: Pick<ChapterStockfishLine, "whitePawns" | "wdl">,
  turn: "w" | "b",
  ourTurn: "w" | "b",
): { score: number; source: ChapterTrapEvalSource } {
  const stm = lineExpectedScoreStm(line, turn);
  return {
    score: turn === ourTurn ? stm.score : 1 - stm.score,
    source: stm.source,
  };
}

/** Material balance from our course side's perspective (P=1, N/B=3, R=5, Q=9). */
export function ourMaterialDiff(fen: string, side: CourseColor): number {
  const diffWhite = materialBalance(fen).difference;
  return side === "white" ? diffWhite : -diffWhite;
}

/** True when a move is a capture, promotion, check, or checkmate (position is not quiet). */
export function isTacticalMove(move: Pick<Move, "captured" | "promotion" | "san">): boolean {
  return Boolean(move.captured || move.promotion || move.san.includes("+") || move.san.includes("#"));
}

/** Validate and resolve trap thresholds and browser-Maia Elo floor metadata. */
export function resolveTrapConfig(
  profile: ChapterProfile,
  level: CourseLevel,
  overrides: TrapConfigInput = {},
): ChapterTrapMetadata {
  const defaults = COURSE_PROFILE_TRAP_CONFIG[profile];
  const minMaiaProb = overrides.minMaiaProb ?? defaults.minMaiaProb;
  if (!(minMaiaProb >= 0 && minMaiaProb <= 1)) {
    throw new Error(`Invalid traps.minMaiaProb: ${String(minMaiaProb)}`);
  }
  const minExpectedScoreLoss = overrides.minExpectedScoreLoss ?? defaults.minExpectedScoreLoss;
  if (!(minExpectedScoreLoss >= 0 && minExpectedScoreLoss <= 1)) {
    throw new Error(`Invalid traps.minExpectedScoreLoss: ${String(minExpectedScoreLoss)}`);
  }
  const maxPerChapter = overrides.maxPerChapter ?? defaults.maxPerChapter;
  if (!Number.isInteger(maxPerChapter) || maxPerChapter < 0) {
    throw new Error(`Invalid traps.maxPerChapter: ${String(maxPerChapter)}`);
  }
  const maxPerPosition = overrides.maxPerPosition ?? defaults.maxPerPosition;
  if (!Number.isInteger(maxPerPosition) || maxPerPosition < 0) {
    throw new Error(`Invalid traps.maxPerPosition: ${String(maxPerPosition)}`);
  }
  const maxRefutationPlies = overrides.maxRefutationPlies ?? DEFAULT_MAX_REFUTATION_PLIES;
  if (!Number.isInteger(maxRefutationPlies) || maxRefutationPlies < 1) {
    throw new Error(`Invalid traps.maxRefutationPlies: ${String(maxRefutationPlies)}`);
  }

  const maiaMinElo = MAIA_ELOS[0];
  // Beginner (u1600) and intermediate (1600-2000) are both clamped to the
  // lowest browser Maia Elo, so part (or all) of the audience is weaker than the
  // model and their blunder probabilities are underestimated.
  const maiaFloorApplied = level === "beginner" || level === "intermediate";
  const maiaFloorNote = maiaFloorApplied
    ? `The Pinokio human-move model has a minimum Elo of ${maiaMinElo}; for ${LEVEL_MAIA_ELO[level].label} audiences, trap move probabilities may be underestimated.`
    : null;

  return {
    minMaiaProb,
    minExpectedScoreLoss,
    maxPerChapter,
    maxPerPosition,
    maxRefutationPlies,
    maiaMinElo,
    maiaFloorApplied,
    maiaFloorNote,
  };
}
