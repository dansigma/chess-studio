import { Chess, type Square } from "chess.js";
import { CORRUPT_TIME_TOTAL_MS, normalizeDays, recordActivity } from "./activity";
import {
  PUZZLE_MODES,
  PUZZLE_THEMES,
  type Puzzle,
  type MotifStat,
  type PuzzleHistoryEntry,
  type PuzzleMode,
  type PuzzleModeAttempt,
  type PuzzleProgress,
  type PuzzleTheme,
} from "./types";
import { xpBreakdown, type XpBreakdown } from "./xp";

export type CompiledPuzzle = Omit<Puzzle, "initialFen" | "lastMove"> & {
  uci: string[];
  sans: string[];
  endFen: string;
  // SIG-1759: normalized intro (null when the source puzzle carries none —
  // the trainer then starts straight at `fen`, exactly as before).
  initialFen: string | null;
  lastMove: { from: string; to: string; san: string; uci: string } | null;
};

// SIG-1759: hint/solution availability per mode (the rule the trainer UI
// enforces and shows). Streak records lose their meaning with a hint
// (Lichess streak has none) and Rush records with a shown solution, so both
// are simply unavailable there; every other mode keeps both. The server
// stays consistent without new checks: a Rush "solution" claim is an empty
// move list, which `validateAttemptMoves` already scores as failed, and a
// Streak hint claim only ever lowers XP via the existing `hinted` factor.
export function hintAvailableForMode(mode: PuzzleMode): boolean {
  return mode !== "streak";
}

export function solutionAvailableForMode(mode: PuzzleMode): boolean {
  return mode !== "rush";
}

const PIECE_VALUE: Record<string, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };

export function emptyProgress(): PuzzleProgress {
  return {
    rating: 1200,
    solved: 0,
    failed: 0,
    streak: 0,
    bestStreak: 0,
    rushBest: 0,
    daily: "",
    xp: 0,
    history: [],
    motifs: {},
    days: {},
  };
}

// SIG-1234: XP rules and the level curve live in ./xp (pure, unit-tested).
export { levelFromXp, xpForLevel } from "./xp";

export function isPuzzleTheme(value: string): value is PuzzleTheme {
  return (PUZZLE_THEMES as readonly string[]).includes(value);
}

export function isPuzzleMode(value: string): value is PuzzleMode {
  return (PUZZLE_MODES as readonly string[]).includes(value);
}

function isSquare(value: string): value is Square {
  return /^[a-h][1-8]$/.test(value);
}

const LAST_MOVE_UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

// SIG-1759: board/turn/castling/en-passant identity of a FEN. Move counters
// are deliberately excluded: the opponent move increments them, and authored
// or imported positions legitimately differ there while describing the same
// position.
function positionIdentity(fen: string): string {
  return fen.split(" ").slice(0, 4).join(" ");
}

export function compilePuzzle(puzzle: Puzzle): CompiledPuzzle {
  const chess = new Chess(puzzle.fen);
  if (chess.isCheck()) {
    throw new Error(`${puzzle.id} starts in check`);
  }
  // SIG-1759: optional opponent-move intro. Both fields must arrive together
  // and the move must land exactly on the solver position — a mismatch is a
  // data error, never something to animate around.
  let initialFen: string | null = null;
  let lastMove: CompiledPuzzle["lastMove"] = null;
  if (puzzle.initialFen !== undefined || puzzle.lastMove !== undefined) {
    if (!puzzle.initialFen || !puzzle.lastMove) {
      throw new Error(`${puzzle.id} needs both initialFen and lastMove`);
    }
    if (!LAST_MOVE_UCI_RE.test(puzzle.lastMove)) {
      throw new Error(`${puzzle.id} has a bad lastMove ${puzzle.lastMove}`);
    }
    try {
      const step = playUci(puzzle.initialFen, puzzle.lastMove);
      if (positionIdentity(step.fen) !== positionIdentity(puzzle.fen)) {
        throw new Error(`${puzzle.id} lastMove does not land on fen`);
      }
      initialFen = puzzle.initialFen;
      lastMove = { from: step.from, to: step.to, san: step.san, uci: puzzle.lastMove };
    } catch (error) {
      if (error instanceof Error && error.message.includes("does not land")) {
        throw error;
      }
      throw new Error(`${puzzle.id} rejected lastMove ${puzzle.lastMove}`);
    }
  }
  const uci: string[] = [];
  const sans: string[] = [];
  for (const san of puzzle.moves) {
    const move = chess.move(san);
    if (!move) {
      throw new Error(`${puzzle.id} rejected ${san}`);
    }
    uci.push(`${move.from}${move.to}${move.promotion ?? ""}`);
    sans.push(move.san);
  }
  if (uci.length === 0 || uci.length % 2 === 0) {
    throw new Error(`${puzzle.id} line must end on the solver's move`);
  }
  return { ...puzzle, moves: sans, uci, sans, endFen: chess.fen(), initialFen, lastMove };
}

export function materialFor(fen: string, color: "w" | "b"): number {
  const board = new Chess(fen).board();
  let score = 0;
  for (const row of board) {
    for (const piece of row) {
      if (!piece) {
        continue;
      }
      const value = PIECE_VALUE[piece.type] ?? 0;
      score += piece.color === color ? value : -value;
    }
  }
  return score;
}

export function dateKey(now: number): string {
  // UTC so the daily puzzle rolls over at the same instant for every timezone (SIG-853).
  const date = new Date(now);
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");
  return `${date.getUTCFullYear()}-${month}-${day}`;
}

export function dailyPuzzle(puzzles: readonly CompiledPuzzle[], now: number): CompiledPuzzle | null {
  if (puzzles.length === 0) {
    return null;
  }
  const key = dateKey(now);
  let hash = 0;
  for (let index = 0; index < key.length; index += 1) {
    hash = (Math.imul(hash, 33) + key.charCodeAt(index)) >>> 0;
  }
  return puzzles[hash % puzzles.length] ?? null;
}

export function rate(user: number, puzzle: number, success: boolean): number {
  const expected = 1 / (1 + 10 ** ((puzzle - user) / 400));
  const score = success ? 1 : 0;
  const next = Math.round(user + 32 * (score - expected));
  return Math.min(3000, Math.max(100, next));
}

export function rankedPuzzles(
  puzzles: readonly CompiledPuzzle[],
  rating: number,
  exclude: ReadonlySet<string>,
  theme?: PuzzleTheme,
): CompiledPuzzle[] {
  // SIG-1179: no silent-repeat fallback. When every candidate is seen, the
  // caller gets an empty list and surfaces the exhausted empty state instead
  // of re-serving a seen puzzle.
  const fresh = (theme ? puzzles.filter((puzzle) => puzzle.themes.includes(theme)) : [...puzzles]).filter(
    (puzzle) => !exclude.has(puzzle.id),
  );
  return [...fresh].sort(
    (a, b) => Math.abs(a.rating - rating) - Math.abs(b.rating - rating) || a.id.localeCompare(b.id),
  );
}

export function sessionTarget(startRating: number, solvedInSession: number, mode: PuzzleMode): number {
  if (mode === "rush") {
    return startRating - 100 + solvedInSession * 140;
  }
  if (mode === "streak") {
    return startRating - 150 + solvedInSession * 70;
  }
  return startRating;
}

export type PromotionPiece = "q" | "r" | "b" | "n";

export const PROMOTION_PIECES: readonly PromotionPiece[] = ["q", "r", "b", "n"];

export function isPromotionMove(fen: string, from: string, to: string): boolean {
  if (!isSquare(from) || !isSquare(to)) {
    return false;
  }
  try {
    const chess = new Chess(fen);
    return chess
      .moves({ square: from, verbose: true })
      .some((move) => move.to === to && Boolean(move.promotion));
  } catch {
    return false;
  }
}

export type JudgedMove =
  | { kind: "illegal" }
  | { kind: "correct" | "wrong"; fen: string; from: string; to: string; san: string; uci: string; mate: boolean };

export function judgeMove(
  fen: string,
  expected: string,
  from: string,
  to: string,
  acceptMate = false,
  promotion?: PromotionPiece,
): JudgedMove {
  if (!isSquare(from) || !isSquare(to)) {
    return { kind: "illegal" };
  }
  const chess = new Chess(fen);
  const piece = chess.get(from);
  const promotionRank = piece?.color === "w" ? "8" : "1";
  const isPromo = piece?.type === "p" && to[1] === promotionRank;
  const candidates: Array<string | undefined> = isPromo
    ? promotion
      ? [promotion]
      : ["q", "r", "b", "n"]
    : [undefined];
  let played: { fen: string; from: string; to: string; san: string; uci: string; mate: boolean } | null =
    null;
  let mateAlt: { fen: string; from: string; to: string; san: string; uci: string; mate: boolean } | null =
    null;
  for (const promo of candidates) {
    const probe = new Chess(fen);
    let move;
    try {
      move = probe.move({ from, to, promotion: promo });
    } catch {
      continue;
    }
    if (!move) {
      continue;
    }
    const uci = `${move.from}${move.to}${move.promotion ?? ""}`;
    const outcome = {
      fen: probe.fen(),
      from: move.from,
      to: move.to,
      san: move.san,
      uci,
      mate: probe.isCheckmate(),
    };
    if (uci === expected) {
      return { kind: "correct", ...outcome };
    }
    if (!mateAlt && outcome.mate) {
      mateAlt = outcome;
    }
    if (!played) {
      played = outcome;
    }
  }
  if (acceptMate && mateAlt) {
    return { kind: "correct", ...mateAlt };
  }
  if (!played) {
    return { kind: "illegal" };
  }
  return { kind: "wrong", ...played };
}

// SIG-1734: server-side attempt validation. Replays the solver's played UCI
// moves against the compiled solution with the same judgeMove the trainer
// uses (including alternative mates for mate-themed puzzles), so the outcome
// a server derives is the outcome the client committed. `invalid` means the
// sequence itself is impossible (bad UCI, illegal move, more solver moves
// than the solution has) and must not be scored at all; `failed` covers a
// wrong move and a give-up (a correct prefix, possibly empty).
export type AttemptValidation =
  | { kind: "solved" }
  | { kind: "failed" }
  | { kind: "invalid"; reason: string };

const PLAYED_UCI_RE = /^[a-h][1-8][a-h][1-8][qrbn]?$/;

export function validateAttemptMoves(
  puzzle: CompiledPuzzle,
  played: readonly string[],
): AttemptValidation {
  const solverMoves = Math.ceil(puzzle.uci.length / 2);
  if (played.length > solverMoves) {
    return { kind: "invalid", reason: "more solver moves than the solution" };
  }
  let fen = puzzle.fen;
  for (let index = 0; index < played.length; index += 1) {
    const uci = played[index] ?? "";
    if (!PLAYED_UCI_RE.test(uci)) {
      return { kind: "invalid", reason: `bad uci ${uci}` };
    }
    const ply = index * 2;
    const expected = puzzle.uci[ply] ?? "";
    const promotion = uci[4] as PromotionPiece | undefined;
    const judged = judgeMove(
      fen,
      expected,
      uci.slice(0, 2),
      uci.slice(2, 4),
      puzzle.themes.includes("mate"),
      promotion,
    );
    if (judged.kind === "illegal") {
      return { kind: "invalid", reason: `illegal uci ${uci}` };
    }
    if (judged.kind === "wrong") {
      return { kind: "failed" };
    }
    if (judged.mate || ply === puzzle.uci.length - 1) {
      return { kind: "solved" };
    }
    try {
      fen = playUci(judged.fen, puzzle.uci[ply + 1] ?? "").fen;
    } catch {
      // A truncated/malformed solution line (missing or illegal opponent
      // reply) is an impossible sequence, never a crash: compilePuzzle
      // guarantees well-formed lines, but this pure validator must not
      // throw on any input it is handed.
      return { kind: "invalid", reason: "solution reply is not playable" };
    }
  }
  return { kind: "failed" };
}

export function playUci(fen: string, uci: string): { fen: string; from: string; to: string; san: string } {
  const from = uci.slice(0, 2);
  const to = uci.slice(2, 4);
  if (!isSquare(from) || !isSquare(to)) {
    throw new Error(`bad uci ${uci}`);
  }
  const chess = new Chess(fen);
  const move = chess.move({ from, to, promotion: uci[4] });
  if (!move) {
    throw new Error(`illegal uci ${uci}`);
  }
  return { fen: chess.fen(), from: move.from, to: move.to, san: move.san };
}

export function fenAtPly(fen: string, uci: readonly string[], ply: number): string {
  let current = fen;
  for (let index = 0; index < ply; index += 1) {
    current = playUci(current, uci[index] ?? "").fen;
  }
  return current;
}

function finiteNumber(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

// SIG-1268: bounds for the optional per-attempt fields kept in history. One
// attempt over an hour is not honest play (SIG-1250 stored Unix timestamps,
// ~1.79e12, as durations); ratings outside 0-4000 are not Elo-like values.
export const MAX_HISTORY_MS = 3_600_000;
export const MAX_HISTORY_RATING = 4000;
const MAX_HISTORY_THEMES = 3;

function historyThemes(value: unknown): PuzzleTheme[] | undefined {
  if (!Array.isArray(value)) {
    return undefined;
  }
  const known = new Set<string>(PUZZLE_THEMES);
  const out: PuzzleTheme[] = [];
  for (const item of value) {
    if (typeof item === "string" && known.has(item) && !out.includes(item as PuzzleTheme)) {
      out.push(item as PuzzleTheme);
    }
  }
  return out.length > 0 ? out.slice(0, MAX_HISTORY_THEMES) : undefined;
}

function historyMs(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= MAX_HISTORY_MS
    ? Math.round(value)
    : undefined;
}

function historyRating(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) && value > 0 && value <= MAX_HISTORY_RATING
    ? Math.round(value)
    : undefined;
}

function normalizeHistory(value: unknown): PuzzleHistoryEntry[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const entries: PuzzleHistoryEntry[] = [];
  for (const item of value) {
    if (!item || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    if (typeof record.id !== "string" || typeof record.mode !== "string" || !isPuzzleMode(record.mode)) {
      continue;
    }
    if (typeof record.success !== "boolean") {
      continue;
    }
    const themes = historyThemes(record.themes);
    const ms = historyMs(record.ms);
    const puzzleRating = historyRating(record.puzzleRating);
    entries.push({
      id: record.id,
      mode: record.mode,
      success: record.success,
      at: finiteNumber(record.at, 0),
      delta: finiteNumber(record.delta, 0),
      ...(themes ? { themes } : {}),
      ...(ms !== undefined ? { ms } : {}),
      ...(puzzleRating !== undefined ? { puzzleRating } : {}),
    });
  }
  return entries.slice(0, 20);
}

function normalizeMotifs(value: unknown): Record<string, MotifStat> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {};
  }
  const themes = new Set<string>(PUZZLE_THEMES);
  const motifs: Record<string, MotifStat> = {};
  for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
    if (!themes.has(key) || !item || typeof item !== "object") {
      continue;
    }
    const record = item as Record<string, unknown>;
    const attempts = Math.max(0, Math.round(finiteNumber(record.attempts, 0)));
    const solved = Math.min(attempts, Math.max(0, Math.round(finiteNumber(record.solved, 0))));
    const timedAttempts = Math.min(
      attempts,
      Math.max(0, Math.round(finiteNumber(record.timedAttempts, 0))),
    );
    const totalMs = Math.max(0, Math.round(finiteNumber(record.totalMs, 0)));
    const recent =
      typeof record.recent === "string"
        ? record.recent.replace(/[^01]/g, "").slice(-10)
        : "";
    // SIG-1250: a timestamp-sized total is unrecoverable (attempts store no
    // individual durations), so reset the time fields and let the motif show
    // "—" until its next timed attempt. Attempts/solved/recent stay untouched.
    if (totalMs >= CORRUPT_TIME_TOTAL_MS) {
      motifs[key] = { attempts, solved, timedAttempts: 0, totalMs: 0, recent };
      continue;
    }
    motifs[key] = { attempts, solved, timedAttempts, totalMs, recent };
  }
  return motifs;
}

export function normalizeProgress(value: unknown): PuzzleProgress {
  const empty = emptyProgress();
  if (!value || typeof value !== "object") {
    return empty;
  }
  const record = value as Record<string, unknown>;
  return {
    rating: Math.min(3000, Math.max(100, Math.round(finiteNumber(record.rating, empty.rating)))),
    solved: Math.max(0, Math.round(finiteNumber(record.solved, 0))),
    failed: Math.max(0, Math.round(finiteNumber(record.failed, 0))),
    streak: Math.max(0, Math.round(finiteNumber(record.streak, 0))),
    bestStreak: Math.max(0, Math.round(finiteNumber(record.bestStreak, 0))),
    rushBest: Math.max(0, Math.round(finiteNumber(record.rushBest, 0))),
    daily: typeof record.daily === "string" ? record.daily : "",
    xp:
      typeof record.xp === "number" && Number.isFinite(record.xp)
        ? Math.max(0, Math.round(record.xp))
        : Math.max(0, Math.round(finiteNumber(record.solved, 0))) * 40,
    history: normalizeHistory(record.history),
    motifs: normalizeMotifs(record.motifs),
    days: normalizeDays(record.days),
  };
}

/**
 * SIG-1234: the XP breakdown for one attempt, scored against the rating the
 * user had before the attempt. `applyResult` adds `total` to `xp`; the UI
 * renders the same object.
 */
export function attemptXp(progress: PuzzleProgress, attempt: PuzzleModeAttempt): XpBreakdown {
  return xpBreakdown({
    success: attempt.success,
    puzzleRating: attempt.puzzleRating,
    userRating: progress.rating,
    solverMoves: attempt.solverMoves ?? 1,
    ms: attempt.ms,
    hinted: attempt.hinted ?? false,
  });
}

export function applyResult(progress: PuzzleProgress, attempt: PuzzleModeAttempt): PuzzleProgress {
  // SIG-1097: mistakes practice never touches puzzle progress — no rating,
  // XP, solved/failed, streak, daily, history, or motif changes.
  // SIG-1232: the one exception is today's activity counter (practice still
  // counts as a day played); it carries no rating/xp.
  if (attempt.mode === "mistakes") {
    return recordActivity(progress, {
      now: attempt.now,
      success: attempt.success,
      ms: attempt.ms,
      xp: 0,
      timeZone: attempt.timeZone,
    });
  }
  if (attempt.mode === "daily" && progress.daily === dateKey(attempt.now)) {
    return progress;
  }
  const rated = attempt.mode === "rated" && !attempt.unrated;
  const rating = rated ? rate(progress.rating, attempt.puzzleRating, attempt.success) : progress.rating;
  const tracksStreak = attempt.mode === "rated" || attempt.mode === "streak";
  const streak = !tracksStreak ? progress.streak : attempt.success ? progress.streak + 1 : 0;
  const gained = attemptXp(progress, attempt).total;
  const motifs =
    attempt.mode === "rated" ||
    attempt.mode === "streak" ||
    attempt.mode === "rush" ||
    attempt.mode === "daily"
      ? recordMotifs(progress.motifs, attempt)
      : progress.motifs;
  const next: PuzzleProgress = {
    rating,
    solved: progress.solved + (attempt.success ? 1 : 0),
    failed: progress.failed + (attempt.success ? 0 : 1),
    streak,
    bestStreak: Math.max(progress.bestStreak, streak),
    rushBest: attempt.mode === "rush" ? Math.max(progress.rushBest, attempt.sessionScore) : progress.rushBest,
    xp: progress.xp + gained,
    daily: attempt.mode === "daily" ? dateKey(attempt.now) : progress.daily,
    history: [
      {
        id: attempt.id,
        mode: attempt.mode,
        success: attempt.success,
        at: attempt.now,
        delta: rating - progress.rating,
        ...historyExtras(attempt),
      },
      ...progress.history,
    ].slice(0, 20),
    motifs,
    days: progress.days,
  };
  return recordActivity(next, {
    now: attempt.now,
    success: attempt.success,
    ms: attempt.ms,
    xp: gained,
    timeZone: attempt.timeZone,
  });
}

// SIG-1268: the themes, time and puzzle rating of an attempt, validated like
// on load; invalid or missing values are left out of the entry.
function historyExtras(attempt: PuzzleModeAttempt): Partial<PuzzleHistoryEntry> {
  const themes = historyThemes(attempt.themes);
  const ms = historyMs(attempt.ms);
  const puzzleRating = historyRating(attempt.puzzleRating);
  return {
    ...(themes ? { themes } : {}),
    ...(ms !== undefined ? { ms } : {}),
    ...(puzzleRating !== undefined ? { puzzleRating } : {}),
  };
}

// SIG-1103: fold one attempt into the per-motif stats. Unknown theme ids are
// skipped and per-attempt duplicates are folded once, so a future theme
// rename or a multi-tagged puzzle cannot corrupt the table.
function recordMotifs(
  motifs: Record<string, MotifStat>,
  attempt: PuzzleModeAttempt,
): Record<string, MotifStat> {
  const themes = new Set<string>(PUZZLE_THEMES);
  const seen = new Set<string>();
  const ms =
    typeof attempt.ms === "number" && Number.isFinite(attempt.ms) && attempt.ms >= 0
      ? Math.round(attempt.ms)
      : null;
  let changed = false;
  const next: Record<string, MotifStat> = { ...motifs };
  for (const theme of attempt.themes ?? []) {
    if (!themes.has(theme) || seen.has(theme)) {
      continue;
    }
    seen.add(theme);
    const prev = next[theme] ?? { attempts: 0, solved: 0, timedAttempts: 0, totalMs: 0, recent: "" };
    next[theme] = {
      attempts: prev.attempts + 1,
      solved: prev.solved + (attempt.success ? 1 : 0),
      timedAttempts: prev.timedAttempts + (ms === null ? 0 : 1),
      totalMs: prev.totalMs + (ms === null ? 0 : ms),
      recent: `${prev.recent}${attempt.success ? "1" : "0"}`.slice(-10),
    };
    changed = true;
  }
  return changed ? next : motifs;
}
