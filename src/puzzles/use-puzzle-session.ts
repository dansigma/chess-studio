"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { playErrorSound, playMoveSound, playSuccessSound } from "@/src/chess/move-sound";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import {
  dueExercises,
  hydrateExercises,
  recordAttempt,
  saveExercises,
  type MistakeExercisesMap,
} from "@/src/lib/mistake-exercises-store";
import { difficultyTarget, inDifficultyBand, DIFFICULTY_BANDS, type Difficulty, type RatingWindow } from "./difficulty";
import {
  dailyPuzzle,
  hintAvailableForMode,
  judgeMove,
  playUci,
  rankedPuzzles,
  sessionTarget,
  solutionAvailableForMode,
  type CompiledPuzzle,
  type PromotionPiece,
} from "./engine";
import {
  exerciseKeyForPuzzle,
  mistakesQueue,
  type MistakeFilter,
  nextDueDate,
  type MistakesQueueEntry,
} from "./mistake-puzzle";
import { trackFunnelEventOnce } from "@/src/lib/analytics-reporter";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/src/lib/supabase/database.types";
import { loadPuzzleCatalog } from "./puzzle-client";
import { hydratePuzzleProgress } from "./progress";
import { loadSeenIds, mergeLocalSeenToAccount, recordSeen } from "./seen";
import { summaryVisible as isSummaryVisible, type SessionAttempt } from "./session-summary";
import type { PuzzleMode, PuzzleTheme } from "./types";
import type { PuzzleScoring } from "./use-puzzle-scoring";

export const RUSH_SECONDS = 180;
export const RUSH_STRIKES = 3;
// SIG-1759: how long the board rests on the position before the opponent's
// last move before that move animates in (the board itself animates pieces
// over its own duration once the FEN flips).
export const LAST_MOVE_ANIMATION_MS = 400;

export type Miss = { fen: string; from: string; to: string; san: string };
export type Status = "playing" | "solved" | "failed";

export function clock(total: number): string {
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

export function pickPuzzle(
  puzzles: readonly CompiledPuzzle[],
  mode: PuzzleMode,
  theme: PuzzleTheme | null,
  progress: { rating: number },
  solvedInSession: number,
  exclude: ReadonlySet<string>,
  difficulty: Difficulty | null = null,
): CompiledPuzzle | null {
  if (mode === "daily") {
    return dailyPuzzle(puzzles, Date.now());
  }
  // SIG-1256: a band session aims at the band, not at the user's rating.
  const target = difficulty ? difficultyTarget(difficulty) : sessionTarget(progress.rating, solvedInSession, mode);
  const pool = difficulty ? puzzles.filter((item) => inDifficultyBand(item.rating, difficulty)) : puzzles;
  const ranked = rankedPuzzles(pool, target, exclude, theme ?? undefined);
  if (ranked.length === 0) {
    return null;
  }
  const windowed = ranked.slice(0, Math.min(4, ranked.length));
  return windowed[Math.floor(Math.random() * windowed.length)] ?? ranked[0] ?? null;
}

/**
 * SIG-1102: rating windows for the windowed table load, ordered narrowest
 * to widest (±100, ±200, …), so rated mode draws within ±100 whenever the
 * table has them.
 *
 * SIG-1780: ratingWindowRequests only builds the ordered windows.
 * loadWindowedCatalog fetches them in parallel stages of two in that
 * order; the first window in order with at least 5 puzzles wins (its
 * unawaited stage sibling is aborted), otherwise the last non-empty
 * fulfilled window is served, and a fully rejected stage with no
 * non-empty fallback rethrows immediately.
 */
export function ratingWindowRequests(
  target: number,
  attempts = 4,
  step = 100,
): RatingWindow[] {
  const windows: RatingWindow[] = [];
  for (let attempt = 0; attempt < attempts; attempt += 1) {
    const half = step * (attempt + 1);
    windows.push({
      minRating: Math.max(0, Math.floor(target - half)),
      maxRating: Math.ceil(target + half),
    });
  }
  return windows;
}

export function nextSessionScore(success: boolean, solved: number): number {
  return success ? solved + 1 : solved;
}

/**
 * SIG-1102: load the rating window around the session target, widening on
 * thin results (SIG-1780: in parallel stages of two windows). Daily mode is
 * excluded by the caller (date-keyed identity comes from the full catalog).
 *
 * SIG-1179: when the session exclude set is large (persistent seen history),
 * callers cap what they send — anonymous clients pass at most
 * MAX_EXCLUDE_IDS session+local ids; signed-in clients pass session ids only
 * because the `puzzles_unseen` RPC excludes the account ledger server-side.
 */
export const MAX_EXCLUDE_IDS = 500;

export function capExcludeIds(exclude: ReadonlySet<string>, max: number = MAX_EXCLUDE_IDS): string[] {
  const ids = [...exclude];
  return ids.slice(Math.max(0, ids.length - Math.max(1, max)));
}

// SIG-1780 (PR #809 OCR r6): standardized auth-fallback warn — `[puzzles]`
// prefix (project pattern, cf. puzzle-store.ts), reduced `{ message, status }`
// payload in production so a failed token refresh inside its expiry margin
// does not dump the full Supabase error object into every visitor's console;
// the full error is logged only outside production.
function warnSessionResolve(message: string, error: unknown): void {
  const record =
    error && typeof error === "object" ? (error as { message?: unknown; status?: unknown }) : null;
  // OCR r7: never degrade to "null"/"undefined"/"[object Object]" — the
  // production payload omits the full error, so fall back explicitly.
  let errorMessage: string;
  if (record && typeof record.message === "string" && record.message.length > 0) {
    errorMessage = record.message;
  } else if (typeof error === "string" && error.length > 0) {
    errorMessage = error;
  } else {
    errorMessage = "unknown error";
  }
  const summary = {
    message: errorMessage,
    status: record && typeof record.status === "number" ? record.status : undefined,
  };
  if (process.env.NODE_ENV === "production") {
    console.warn(`[puzzles] ${message}`, summary);
  } else {
    console.warn(`[puzzles] ${message}`, summary, error);
  }
}

/**
 * SIG-1780 (PR #809 OCR rework): resolve the user id for puzzle-session init.
 *
 * Fast path: `getSession()` trusts the locally stored (cookie) session, so
 * a usable session costs no auth-server round-trip — unlike `getUser()`,
 * which validates against the auth server. In the pinned auth-js,
 * `getSession()` refreshes a token inside its expiry margin and resolves
 * `session: null` when that refresh fails and the stored access token has
 * actually expired. Fallback: whenever `getSession()` yields no session
 * (or throws), `getUser()` decides instead, and only its server-validated
 * user id is used. If neither yields a user, this returns `null` and init
 * takes the anonymous/local path rather than firing account reads/writes
 * (progress hydrate, seen merge, mistakes hydrate, `recordSeen`) with an
 * unverified id taken from a dead session. Residual, stated plainly: a
 * session that is present but whose token the server rejects for another
 * reason (e.g. revoked before expiry) still takes the fast path; those
 * account calls then fail server-side and the existing local fallbacks
 * engage (hydrate/merge return local data, `recordSeen` swallows the
 * remote error) — sync is deferred, never widened to another user.
 *
 * What this id does and does not decide (precise scope): on the client it
 * only selects rows (`.eq("user_id", id)` in progress/seen/mistakes
 * helpers) and stamps `sessionUserIdRef` for later `recordSeen` calls.
 * It does NOT decide server-side seen-ledger exclusion: `queryTableFirst`
 * (src/puzzles/served-catalog.ts) sets `unseen` from a server-side
 * `getUser()` on the request's cookie JWT, and the `puzzles_unseen` RPC
 * anti-joins on `auth.uid()` taken from that JWT — never from this
 * client-supplied id. Likewise RLS policies on `puzzle_progress`,
 * `puzzle_seen` and `mistake_exercises` key on `auth.uid() = user_id`, so
 * a stale/tampered local id can at worst miss its own rows or fail its
 * own writes. The `exclude` ids sent to the catalog are only a
 * `p_exclude` filter over the caller's own pool; they grant nothing.
 *
 * Deliberately not standardized with Dashboard.tsx, which keeps plain
 * `getUser()`: the Dashboard surfaces signed-in state to the UI (it gates
 * whole sections on it), so it needs the server-validated user, while the
 * Trainer never displays signed-in state. Privileged actions elsewhere
 * keep using `getUser()`.
 */
export async function resolveSessionUserId(
  client: SupabaseClient<Database> | null,
): Promise<string | null> {
  if (!client) {
    return null;
  }
  try {
    const { data, error } = await client.auth.getSession();
    const sessionUserId = !error ? data?.session?.user?.id : undefined;
    if (sessionUserId) {
      return sessionUserId;
    }
    if (error) {
      warnSessionResolve("resolveSessionUserId: getSession failed, falling back to getUser", error);
    }
  } catch (error) {
    warnSessionResolve("resolveSessionUserId: getSession threw, falling back to getUser", error);
  }
  try {
    const { data, error } = await client.auth.getUser();
    if (error) {
      warnSessionResolve("resolveSessionUserId: getUser failed", error);
      return null;
    }
    return data?.user?.id ?? null;
  } catch (error) {
    warnSessionResolve("resolveSessionUserId: getUser threw", error);
    return null;
  }
}

/**
 * Load rating windows in parallel stages of two, selecting in window order.
 * Windows are ordered narrowest to widest and fetched in parallel stages of
 * two in that order. Contract: the first window in order with at least 5
 * puzzles wins (its unawaited stage sibling is aborted); otherwise the last
 * non-empty fulfilled window is served (silent degradation is intentional —
 * once a non-empty candidate has been fulfilled, serve it rather than fail on
 * another window's rejection); if an entire stage rejects before any non-empty
 * candidate has been fulfilled, stop immediately and rethrow the first
 * rejection in window order without requesting later stages (fast-fail on
 * outages/rate limits); if every window fulfilled empty, return `[]`. Per-window seed; the ≥5 early return aborts unawaited stage siblings
 * via `AbortSignal`.
 */
export async function loadWindowedCatalog(
  mode: PuzzleMode,
  theme: PuzzleTheme | null,
  rating: number,
  solvedInSession: number,
  exclude: ReadonlySet<string>,
  loader: typeof loadPuzzleCatalog = loadPuzzleCatalog,
  difficulty: Difficulty | null = null,
): Promise<CompiledPuzzle[]> {
  // SIG-1256: a band is one fixed window; it never widens past the band.
  const windows = difficulty
    ? [DIFFICULTY_BANDS[difficulty]]
    : ratingWindowRequests(sessionTarget(rating, solvedInSession, mode));
  return loadWindowStages(windows, theme, capExcludeIds(exclude), loader);
}

/** Stage runner for `loadWindowedCatalog`; exported so its empty-windows guard is directly testable. */
export async function loadWindowStages(
  windows: readonly RatingWindow[],
  theme: PuzzleTheme | null,
  excludeIds: string[],
  loader: typeof loadPuzzleCatalog,
): Promise<CompiledPuzzle[]> {
  // Intentional (OCR r7): empty windows is an invariant violation, not an
  // empty pool — both derivations above always yield ≥1 window (band
  // singleton / rating windows), so throw loudly (the init effect's generic
  // catch surfaces it as loadError) instead of masquerading as exhausted [].
  if (windows.length === 0) {
    throw new Error("loadWindowedCatalog: no puzzle windows were requested");
  }
  // SIG-1780: fetch windows in parallel stages of two; the narrowest with at
  // least 5 wins in window order, else the last non-empty fulfilled window.
  // A fully rejected stage with no non-empty fallback rethrows immediately.
  // Seed is per window (random per call), not shared across windows.
  let lastFulfilled: CompiledPuzzle[] | null = null;
  // Single rejection slot (SIG-1780 OCR r6): null until the first rejected
  // window in window order, then its normalized Error — no separate boolean.
  let firstRejection: Error | null = null;
  const asError = (reason: unknown): Error =>
    reason instanceof Error
      ? reason
      : new Error(`loadWindowedCatalog: puzzle catalog request failed: ${String(reason)}`);
  const fetchWindow = async (window: RatingWindow, signal: AbortSignal): Promise<CompiledPuzzle[]> =>
    loader({
      minRating: window.minRating,
      maxRating: window.maxRating,
      theme: theme ?? undefined,
      limit: 50,
      exclude: excludeIds,
      seed: (Math.random() * 0xffffffff) >>> 0,
      signal,
    });
  for (let start = 0; start < windows.length; start += 2) {
    // Fire both stage windows now, then await their settled outcomes in window
    // order: a narrowest window with >=5 returns without waiting for its sibling.
    // Each window gets its own AbortController so that early return can abort
    // the not-yet-awaited sibling(s) of this stage (OCR r6; the request was
    // already sent, so it still counts toward the /api/puzzles rate limit).
    const stageWindows = windows.slice(start, start + 2);
    const controllers = stageWindows.map(() => new AbortController());
    // Both promise handlers are attached immediately when the stage windows
    // are fired, so a sibling that is never awaited (early return after
    // abort, or any odd trailing stage) always has its rejection consumed
    // and cannot surface as an unhandled rejection.
    const settled = stageWindows.map((window, index) =>
      fetchWindow(window, controllers[index]!.signal).then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason: unknown) => ({ status: "rejected" as const, reason }),
      ),
    );
    // True when some window of this stage fulfilled (even empty) — not a
    // stage "success" verdict.
    let stageHadFulfilled = false;
    for (let index = 0; index < settled.length; index += 1) {
      const result = await settled[index]!;
      if (result.status === "fulfilled") {
        stageHadFulfilled = true;
        if (result.value.length > 0) {
          lastFulfilled = result.value;
        }
        if (result.value.length >= 5) {
          // Abort only the siblings not yet awaited in this stage.
          for (let sibling = index + 1; sibling < controllers.length; sibling += 1) {
            controllers[sibling]!.abort();
          }
          return result.value;
        }
      } else if (firstRejection === null) {
        firstRejection = asError(result.reason);
      }
    }
    // Fast-fail before trying later stages when this entire stage rejected and
    // no earlier stage produced a non-empty candidate: silent degradation only
    // applies once a usable candidate has already been fulfilled, so stop here
    // and rethrow `firstRejection` instead of spending later stages on an
    // outage or rate limit. (All promises in this stage have already settled.)
    if (firstRejection !== null && lastFulfilled === null && !stageHadFulfilled) {
      throw firstRejection;
    }
  }
  if (lastFulfilled !== null) {
    return lastFulfilled;
  }
  if (firstRejection !== null) {
    throw firstRejection;
  }
  // Invariant: `windows.length > 0` (guard above) and the loop completed, so
  // with no non-empty fallback and no rejection every window fulfilled empty.
  return [];
}

export function rushAfterMiss(strikes: number, secondsLeft: number): { strikes: number; over: boolean } {
  const next = strikes + 1;
  return { strikes: next, over: next >= RUSH_STRIKES || secondsLeft <= 0 };
}

// SIG-1250: elapsed solve time for one attempt. `shownAt === null` means the
// clock was never stamped — record no time (null) instead of `now - 0`.
// Extracted pure so the unstamped-clock rule is unit-testable without the hook.
export function elapsedMs(shownAt: number | null, now: number): number | null {
  if (shownAt === null) {
    return null;
  }
  return Math.max(0, now - shownAt);
}

export type ScrubFrame = {
  fen: string;
  last: { from: string; to: string } | null;
};

export function buildScrubFrames(
  puzzle: CompiledPuzzle | null,
  played: readonly ScrubFrame[],
  status: Status,
  ply: number,
): ScrubFrame[] {
  if (!puzzle) {
    return [];
  }
  // SIG-1759: with an opponent-move intro the scrub timeline starts one frame
  // earlier (initial position, then the solver position with the opponent
  // move highlighted); solver frames follow unchanged.
  const frames: ScrubFrame[] =
    puzzle.initialFen && puzzle.lastMove
      ? [
          { fen: puzzle.initialFen, last: null },
          { fen: puzzle.fen, last: { from: puzzle.lastMove.from, to: puzzle.lastMove.to } },
          ...played,
        ]
      : [{ fen: puzzle.fen, last: null }, ...played];
  if (status === "failed") {
    let currentFen = frames[frames.length - 1]?.fen ?? puzzle.fen;
    for (let index = ply; index < puzzle.uci.length; index += 1) {
      const uci = puzzle.uci[index];
      if (!uci) {
        break;
      }
      try {
        const step = playUci(currentFen, uci);
        currentFen = step.fen;
        frames.push({ fen: step.fen, last: { from: step.from, to: step.to } });
      } catch {
        break;
      }
    }
  }
  return frames;
}

export function nextViewPly({
  currentViewPly,
  status,
  ply,
  frameCount,
  delta,
  baseIndex = 0,
}: {
  currentViewPly: number | null;
  status: Status;
  ply: number;
  frameCount: number;
  delta: -1 | 1;
  // SIG-1759: frames preceding the solver position (the opponent-move intro
  // frame), so the failed-state anchor still lands on the missed ply.
  baseIndex?: number;
}): number | null {
  if (status === "playing" || frameCount <= 0) {
    return null;
  }
  const maxIndex = frameCount - 1;
  const anchor = status === "solved" ? maxIndex : Math.min(ply + baseIndex, maxIndex);
  const current = currentViewPly ?? anchor;
  return Math.max(0, Math.min(maxIndex, current + delta));
}

export function usePuzzleSession({
  mode,
  theme,
  difficulty = null,
  mistakeFilter = null,
  sound,
  scoring,
}: {
  mode: PuzzleMode;
  theme: PuzzleTheme | null;
  difficulty?: Difficulty | null;
  /** SIG-1307: optional label/phase filter for the mistakes queue. */
  mistakeFilter?: MistakeFilter | null;
  sound: boolean;
  scoring: PuzzleScoring;
}) {
  const {
    progress,
    delta,
    gained,
    xpResult,
    sessionXp,
    sessionStart,
    progressRef,
    hydrate,
    resetResult,
    resetSessionXp,
    commit: applyScore,
  } = scoring;

  // Primitive deps + a memo keep the filter stable across renders.
  const filterLabel = mistakeFilter?.label;
  const filterPhase = mistakeFilter?.phase;
  const filter = useMemo<MistakeFilter | null>(
    () => (filterLabel || filterPhase ? { label: filterLabel, phase: filterPhase } : null),
    [filterLabel, filterPhase],
  );
  const [puzzle, setPuzzle] = useState<CompiledPuzzle | null>(null);
  const [fen, setFen] = useState("");
  const [ply, setPly] = useState(0);
  const [status, setStatus] = useState<Status>("playing");
  const [last, setLast] = useState<{ from: string; to: string } | null>(null);
  const [playedFrames, setPlayedFrames] = useState<ScrubFrame[]>([]);
  const [viewPly, setViewPly] = useState<number | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [hintLevel, setHintLevelState] = useState(0);
  // SIG-1759: true while the board still shows the position before the
  // opponent's last move; the intro effect flips the FEN and clears it.
  const [playingLastMove, setPlayingLastMove] = useState(false);
  const [reveal, setReveal] = useState(false);
  const [miss, setMiss] = useState<Miss | null>(null);
  const [wrongTick, setWrongTick] = useState(0);
  const [correctTick, setCorrectTick] = useState(0);
  const [sessionSolved, setSessionSolved] = useState(0);
  const [strikes, setStrikes] = useState(0);
  const [sessionOver, setSessionOver] = useState(false);
  const [secondsLeft, setSecondsLeft] = useState(RUSH_SECONDS);
  const [loadError, setLoadError] = useState<boolean>(false);
  // SIG-1179: true when every puzzle in the widened pool is seen. The trainer
  // renders the exhausted empty state instead of re-serving a seen puzzle.
  const [exhausted, setExhausted] = useState(false);
  // SIG-1097: mistakes queue state. `caughtUp` is true when the queue is
  // empty; `nextDue` is the earliest scheduled due date (null when no
  // scheduled entries exist).
  const [caughtUp, setCaughtUp] = useState(false);
  const [nextDue, setNextDue] = useState<string | null>(null);
  const [mistakesTotal, setMistakesTotal] = useState(0);
  const [mistakesIndex, setMistakesIndex] = useState(0);
  // SIG-1235: attempts of this session for the end-of-session summary, whether
  // the user ended a rated/mistakes session, and how many mistakes are due
  // (null until looked up) for the "Review my mistakes" button.
  const [attempts, setAttempts] = useState<SessionAttempt[]>([]);
  const [finished, setFinished] = useState(false);
  const [dueMistakes, setDueMistakes] = useState<number | null>(null);
  // SIG-1070: the display sentence resolves through the puzzle string table
  // at the render site (Trainer), which owns the store locale.

  const catalogRef = useRef<CompiledPuzzle[]>([]);
  const mistakesRef = useRef<MistakesQueueEntry[]>([]);
  const mistakesIndexRef = useRef(0);
  const exercisesRef = useRef<MistakeExercisesMap>({});
  const exercisesUserIdRef = useRef<string | null>(null);
  const sessionSolvedRef = useRef(0);
  const strikesRef = useRef(0);
  const secondsRef = useRef(RUSH_SECONDS);
  // SIG-1179: signed-in user for seen recording; set once per init effect.
  const sessionUserIdRef = useRef<string | null>(null);
  const exclude = useRef(new Set<string>());
  const fenRef = useRef("");
  const advanceTimer = useRef<number | null>(null);
  // SIG-1103: solve-time clock. Stamped when a puzzle is shown, read when the
  // attempt commits — time is measured, never limited.
  // SIG-1250: null means never stamped; commit() then records no time
  // (ms: null) instead of `Date.now() - 0`, a Unix timestamp.
  const shownAtRef = useRef<number | null>(null);
  // SIG-1234: any hint on this puzzle removes the speed and first-try bonuses.
  // hintLevel itself resets after every move, so the flag is kept separately.
  const hintedRef = useRef(false);
  // SIG-1734: the solver UCI moves played on the current puzzle, in order
  // (the played wrong move included; a give-up leaves the correct prefix).
  // Sent with the attempt so the server can validate the sequence itself.
  const playedSolverUciRef = useRef<string[]>([]);

  useEffect(() => {
    fenRef.current = fen;
  });

  useEffect(() => {
    if (hintLevel > 0) {
      hintedRef.current = true;
    }
  }, [hintLevel]);

  const clearAdvance = useCallback(() => {
    if (advanceTimer.current !== null) {
      window.clearTimeout(advanceTimer.current);
      advanceTimer.current = null;
    }
  }, []);

  // SIG-1759: Streak has no hints (see hintAvailableForMode). The guard lives
  // here so the panel button, the `h` shortcut and any other caller share it.
  function setHintLevel(action: Parameters<typeof setHintLevelState>[0]) {
    if (!hintAvailableForMode(mode)) {
      return;
    }
    setHintLevelState(action);
  }

  const showPuzzle = useCallback(
    (next: CompiledPuzzle) => {
      clearAdvance();
      resetResult();
      shownAtRef.current = Date.now();
      hintedRef.current = false;
      playedSolverUciRef.current = [];
      setExhausted(false);
      setPuzzle(next);
      // SIG-1759: start one move earlier when the puzzle carries the opponent
      // move; the intro effect animates it in and hands over the turn.
      setPlayingLastMove(Boolean(next.initialFen && next.lastMove));
      setFen(next.initialFen ?? next.fen);
      setPly(0);
      setStatus("playing");
      setLast(null);
      setPlayedFrames([]);
      setViewPly(null);
      setSelected(null);
      setHintLevelState(0);
      setReveal(false);
      setMiss(null);
      setWrongTick(0);
      setCorrectTick(0);
    },
    [clearAdvance, resetResult],
  );

  function commit(success: boolean, currentPuzzle: CompiledPuzzle) {
    // SIG-1736: first puzzle attempt in this browser (once, localStorage).
    trackFunnelEventOnce({ event: "first_puzzle" });
    // SIG-1097: record the spaced-repetition outcome. Board ids are mapped
    // back to exercise keys (colons break the board's querySelector).
    if (mode === "mistakes") {
      const next = recordAttempt(exercisesRef.current, exerciseKeyForPuzzle(currentPuzzle.id), success);
      exercisesRef.current = next;
      setNextDue(nextDueDate(next));
      void saveExercises(next, exercisesUserIdRef.current);
    }
    const score = nextSessionScore(success, sessionSolvedRef.current);
    // SIG-1250: an unstamped clock records no time (ms: null), never
    // `Date.now() - 0`. Downstream already handles null (motifs skip time
    // fields, XP speed factor is neutral, daily ms adds 0).
    const ms = elapsedMs(shownAtRef.current, Date.now());
    const xp = applyScore(success, currentPuzzle, score, ms, hintedRef.current, [
      ...playedSolverUciRef.current,
    ]);
    if (!xp) {
      return;
    }
    // SIG-1179: the attempt commits → the puzzle is seen, whatever the
    // outcome (solve, fail, give-up all funnel here). Daily is date-keyed and
    // mistakes re-shows by SRS design, so neither records. The id is also in
    // exclude.current already (added at show time); the remote write lands
    // async, so the in-memory set stays the immediate guard.
    if (mode !== "mistakes" && mode !== "daily") {
      recordSeen(currentPuzzle.id, sessionUserIdRef.current);
    }
    sessionSolvedRef.current = score;
    setSessionSolved(score);
    // SIG-1245: keep the puzzle and its XP so the summary can list them.
    const played = { id: currentPuzzle.id, fen: currentPuzzle.fen, sans: currentPuzzle.sans };
    setAttempts((list) => [
      ...list,
      { success, firstTry: success && !hintedRef.current, ms, at: Date.now(), puzzle: played, xp },
    ]);
    if (!success && mode === "streak") {
      setSessionOver(true);
    }
  }

  function scheduleRush(delay: number) {
    clearAdvance();
    advanceTimer.current = window.setTimeout(() => {
      advanceTimer.current = null;
      if (secondsRef.current > 0 && strikesRef.current < RUSH_STRIKES) {
        nextPuzzle();
      }
    }, delay);
  }

  function registerRushMiss() {
    const { strikes: next, over } = rushAfterMiss(strikesRef.current, secondsRef.current);
    strikesRef.current = next;
    setStrikes(next);
    if (over) {
      clearAdvance();
      setSessionOver(true);
      return;
    }
    scheduleRush(900);
  }

  useEffect(() => {
    let cancel = false;
    // SIG-1243: the hook outlives a mode change (e.g. "Train again" from the
    // daily summary), so drop the previous mode's puzzle immediately; the
    // Trainer shows its loading state instead of the stale panel while the
    // new pool loads.
    void (async () => {
      setPuzzle(null);
      setFen("");
      setExhausted(false);
      try {
        const supabase = createBrowserSupabase();
        // SIG-1780: client id from resolveSessionUserId (getSession fast path, getUser fallback) only.
        const userId = await resolveSessionUserId(supabase);
        if (cancel) {
          return;
        }
        sessionUserIdRef.current = userId;
        // SIG-1780: hydration and seen merge are independent, so run concurrently.
        // Cancel semantics: the `if (cancel) return` above (during
        // resolveSessionUserId) skips firing both calls entirely; a cancel set
        // while this Promise.all is in flight does NOT abort the calls — both
        // were already fired and their network calls/remote writes run to
        // completion; only the React state update from the settled result is
        // discarded at the check below.
        // Daily/mistakes keep an empty seen set; server-side unseen uses the JWT, not this id.
        // A merge rejection is isolated so it cannot reject the whole
        // Promise.all and discard the already-resolved progress. The fallback
        // is the local seen set, not empty: mergeLocalSeenToAccount already
        // swallows remote upsert failures and returns the local set, so this
        // catch covers only unexpected rejections of the merge itself and
        // degrades to the local seen set — degrading to an empty set would
        // drop the local seen ledger from `exclude` below and could re-serve
        // seen puzzles.
        // mergeLocalSeenToAccount performs its module-state assignment
        // (seenAccountUserId) and seen-owner writes (writeSeenOwner /
        // writeLocalSeen) in its synchronous prefix, before its first await
        // (the remote upsert): calling it runs that prefix synchronously, so
        // those writes complete before Promise.all yields, and the
        // loadSeenIds fallback in the catch below — which runs only after
        // that prefix has finished or thrown — cannot race them.
        const [loaded, seenLocal] = await Promise.all([
          hydratePuzzleProgress(userId),
          mode === "daily" || mode === "mistakes"
            ? Promise.resolve(new Set<string>())
            : mergeLocalSeenToAccount(userId).catch(() => loadSeenIds()),
        ]);
        // Cancel check (see cancel semantics above).
        if (cancel) {
          return;
        }
        if (mode === "mistakes") {
          // SIG-1097: no catalog fetch — the queue comes from saved exercises.
          const map = await hydrateExercises(userId);
          if (cancel) {
            return;
          }
          exercisesRef.current = map;
          exercisesUserIdRef.current = userId;
          exclude.current = new Set();
          const queue = mistakesQueue(map, exclude.current, new Date(), filter);
          mistakesRef.current = queue;
          mistakesIndexRef.current = 0;
          hydrate(loaded);
          sessionSolvedRef.current = 0;
          setSessionSolved(0);
          setAttempts([]);
          setFinished(false);
          setDueMistakes(null);
          strikesRef.current = 0;
          setStrikes(0);
          setSessionOver(false);
          secondsRef.current = RUSH_SECONDS;
          setSecondsLeft(RUSH_SECONDS);
          setMistakesTotal(queue.length);
          setMistakesIndex(0);
          setNextDue(nextDueDate(map));
          const first = queue[0]?.puzzle ?? null;
          setCaughtUp(!first);
          if (!first) {
            setPuzzle(null);
            setLoadError(false);
            return;
          }
          exclude.current.add(first.id);
          showPuzzle(first);
          setLoadError(false);
          return;
        }
        const catalog =
          mode === "daily"
            ? await loadPuzzleCatalog()
            : await loadWindowedCatalog(
                mode,
                theme,
                loaded.rating,
                0,
                new Set([...seenLocal, ...exclude.current]),
                undefined,
                difficulty,
              );
        if (cancel) {
          return;
        }
        catalogRef.current = catalog;
        hydrate(loaded);
        sessionSolvedRef.current = 0;
        // SIG-1179: keep the seeded seen ids — never reset to empty, so a
        // retry or remount cannot re-serve an attempted puzzle.
        exclude.current = new Set(seenLocal);
        setSessionSolved(0);
        setAttempts([]);
        setFinished(false);
        setDueMistakes(null);
        strikesRef.current = 0;
        setStrikes(0);
        setSessionOver(false);
        secondsRef.current = RUSH_SECONDS;
        setSecondsLeft(RUSH_SECONDS);
        setExhausted(false);
        const first = pickPuzzle(catalogRef.current, mode, theme, loaded, 0, exclude.current, difficulty);
        if (!first) {
          setPuzzle(null);
          setLoadError(false);
          // SIG-1179: widened windows came back with nothing fresh — the pool
          // is exhausted, not broken. Daily always has its date-keyed puzzle.
          // (The mistakes branch returns earlier, so `mode` is narrowed past
          // it here; the guard reads oddly but keeps tsc honest.)
          if (mode !== "daily") {
            setExhausted(true);
          }
          return;
        }
        exclude.current.add(first.id);
        showPuzzle(first);
        setLoadError(false);
      } catch (error) {
        console.error("Failed to load puzzle progress.", error);
        if (!cancel) {
          setLoadError(true);
        }
      }
    })();
    return () => {
      cancel = true;
    };
  }, [mode, theme, difficulty, filter, hydrate, resetResult, showPuzzle]);

  useEffect(() => {
    return () => clearAdvance();
  }, [clearAdvance]);

  // SIG-1759: animate the opponent's last move. The board still shows
  // `initialFen`; flipping to the solver FEN lets react-chessboard animate
  // the piece, and `last` carries the highlight. Runs once per shown puzzle
  // (guarded by `playingLastMove`, which showPuzzle arms).
  useEffect(() => {
    const lastMove = puzzle?.lastMove;
    if (!puzzle || !playingLastMove || !puzzle.initialFen || !lastMove) {
      return;
    }
    const timer = window.setTimeout(() => {
      setFen(puzzle.fen);
      setLast({ from: lastMove.from, to: lastMove.to });
      setPlayingLastMove(false);
      if (sound) {
        playMoveSound();
      }
    }, LAST_MOVE_ANIMATION_MS);
    return () => window.clearTimeout(timer);
  }, [puzzle, playingLastMove, sound]);

  useEffect(() => {
    if (!puzzle || status !== "playing" || sessionOver || ply % 2 === 0 || ply >= puzzle.uci.length) {
      return;
    }
    const uci = puzzle.uci[ply];
    if (!uci) {
      return;
    }
    const timer = window.setTimeout(() => {
      const step = playUci(fenRef.current, uci);
      setFen(step.fen);
      setLast({ from: step.from, to: step.to });
      setPlayedFrames((prev) => [...prev, { fen: step.fen, last: { from: step.from, to: step.to } }]);
      setPly((current) => current + 1);
      if (sound) {
        playMoveSound();
      }
    }, 340);
    return () => window.clearTimeout(timer);
  }, [puzzle, status, sessionOver, ply, sound]);

  useEffect(() => {
    if (status !== "failed" || !miss || reveal) {
      return;
    }
    const timer = window.setTimeout(() => {
      setFen(miss.fen);
      setLast(null);
      setReveal(true);
    }, 420);
    return () => window.clearTimeout(timer);
  }, [status, miss, reveal]);

  useEffect(() => {
    if (mode !== "rush" || sessionOver || !progress) {
      return;
    }
    const timer = window.setInterval(() => {
      setSecondsLeft((value) => {
        const next = value <= 1 ? 0 : value - 1;
        secondsRef.current = next;
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [mode, sessionOver, progress]);

  useEffect(() => {
    if (sessionOver) {
      clearAdvance();
    }
  }, [sessionOver, clearAdvance]);

  if (mode === "rush" && secondsLeft === 0 && !sessionOver) {
    setSessionOver(true);
  }

  // SIG-1759: no input while the opponent's move is still animating in.
  const userTurn = status === "playing" && !sessionOver && !finished && !playingLastMove && ply % 2 === 0;
  const failedInSession = attempts.filter((attempt) => !attempt.success).length;
  const summaryVisible = isSummaryVisible({
    mode,
    attempts: attempts.length,
    finished,
    sessionOver,
    status,
    reveal,
    caughtUp,
    exhausted,
  });

  // SIG-1235: "Review my mistakes" needs exercises to review. Look them up once
  // the summary shows a failure; the mistakes mode itself never offers it
  // (its own "Train again" replays the failed, due exercises).
  useEffect(() => {
    if (!summaryVisible || mode === "mistakes" || failedInSession === 0 || dueMistakes !== null) {
      return;
    }
    let cancel = false;
    void (async () => {
      try {
        const map = await hydrateExercises(sessionUserIdRef.current);
        if (!cancel) {
          setDueMistakes(dueExercises(map).length);
        }
      } catch {
        if (!cancel) {
          setDueMistakes(0);
        }
      }
    })();
    return () => {
      cancel = true;
    };
  }, [summaryVisible, mode, failedInSession, dueMistakes]);
  const expected = puzzle && ply < puzzle.uci.length ? puzzle.uci[ply] : undefined;

  function onDrop(from: string, to: string, promotion?: PromotionPiece): boolean {
    if (!puzzle || !userTurn || !expected) {
      return false;
    }
    const judged = judgeMove(fen, expected, from, to, puzzle.themes.includes("mate"), promotion);
    if (judged.kind === "illegal") {
      return false;
    }
    setSelected(null);
    setHintLevelState(0);
    if (judged.kind === "wrong") {
      playedSolverUciRef.current.push(judged.uci);
      if (sound) {
        playErrorSound();
      }
      setWrongTick((current) => current + 1);
      setFen(judged.fen);
      setLast({ from: judged.from, to: judged.to });
      setMiss({ fen, from: expected.slice(0, 2), to: expected.slice(2, 4), san: puzzle.sans[ply] ?? "" });
      setStatus("failed");
      commit(false, puzzle);
      if (mode === "rush") {
        registerRushMiss();
      }
      return true;
    }
    playedSolverUciRef.current.push(judged.uci);
    setCorrectTick((current) => current + 1);
    setFen(judged.fen);
    setLast({ from: judged.from, to: judged.to });
    setPlayedFrames((prev) => [...prev, { fen: judged.fen, last: { from: judged.from, to: judged.to } }]);
    const nextPly = ply + 1;
    setPly(nextPly);
    if (judged.mate || nextPly >= puzzle.uci.length) {
      if (sound) {
        playSuccessSound();
      }
      setStatus("solved");
      commit(true, puzzle);
      if (mode === "rush" && secondsRef.current > 0) {
        scheduleRush(700);
      }
    } else if (sound) {
      playMoveSound();
    }
    return true;
  }

  function giveUp() {
    // SIG-1759: Rush has no solution button (see solutionAvailableForMode);
    // the guard keeps the hook honest even if a caller renders one anyway.
    if (!puzzle || !userTurn || !expected || !solutionAvailableForMode(mode)) {
      return;
    }
    setSelected(null);
    setMiss({ fen, from: expected.slice(0, 2), to: expected.slice(2, 4), san: puzzle.sans[ply] ?? "" });
    setStatus("failed");
    commit(false, puzzle);
    if (mode === "rush") {
      registerRushMiss();
    }
  }

  // SIG-1235: the user ends a rated or mistakes session (the others end on
  // their own: first miss, timer, the puzzle itself).
  function finishSession() {
    clearAdvance();
    setFinished(true);
  }

  function nextPuzzle() {
    clearAdvance();
    if (mode === "mistakes") {
      // SIG-1097: sequential walk over the queue built at load. Every entry
      // gets one pass; SRS state (`recordAttempt` at commit time) decides
      // whether it returns tomorrow (failed) or later (solved) — the queue
      // itself just advances to the next unshown entry.
      const queue = mistakesRef.current.length > 0 ? mistakesRef.current : mistakesQueue(exercisesRef.current, exclude.current, new Date(), filter);
      mistakesRef.current = queue;
      const at = mistakesIndexRef.current + 1;
      if (at >= queue.length) {
        mistakesIndexRef.current = queue.length;
        setMistakesIndex(queue.length);
        setCaughtUp(true);
        setNextDue(nextDueDate(exercisesRef.current));
        return;
      }
      mistakesIndexRef.current = at;
      setMistakesIndex(at);
      const chosen = queue[at];
      if (!chosen) {
        setCaughtUp(true);
        setNextDue(nextDueDate(exercisesRef.current));
        return;
      }
      exclude.current.add(chosen.puzzle.id);
      showPuzzle(chosen.puzzle);
      return;
    }
    const current = progressRef.current;
    if (!current || mode === "daily") {
      return;
    }
    // SIG-1179: refetch when the cached window is exhausted so a thin window
    // (all ids seen) widens instead of yielding nothing while unseen puzzles
    // exist outside the window. Empty refetch → exhausted empty state.
    const chosen = pickPuzzle(catalogRef.current, mode, theme, current, sessionSolvedRef.current, exclude.current, difficulty);
    if (!chosen) {
      setExhausted(true);
      return;
    }
    const freshRemaining = catalogRef.current.filter((p) => !exclude.current.has(p.id)).length;
    if (freshRemaining <= 1) {
      void (async () => {
        const refetched = await loadWindowedCatalog(
          mode,
          theme,
          current.rating,
          sessionSolvedRef.current,
          exclude.current,
          undefined,
          difficulty,
        ).catch(() => null);
        if (!refetched || refetched.length === 0) {
          return;
        }
        catalogRef.current = refetched;
      })();
    }
    exclude.current.add(chosen.id);
    showPuzzle(chosen);
  }

  function retry() {
    if (mode === "mistakes") {
      // SIG-1097: rebuild from the current map — failed exercises are due
      // again, solved ones are scheduled out.
      const queue = mistakesQueue(exercisesRef.current, new Set(), new Date(), filter);
      mistakesRef.current = queue;
      mistakesIndexRef.current = 0;
      exclude.current = new Set();
      sessionSolvedRef.current = 0;
      setSessionSolved(0);
      setAttempts([]);
      setFinished(false);
      setDueMistakes(null);
      resetSessionXp();
      strikesRef.current = 0;
      setStrikes(0);
      setSessionOver(false);
      secondsRef.current = RUSH_SECONDS;
      setSecondsLeft(RUSH_SECONDS);
      setMistakesTotal(queue.length);
      setMistakesIndex(0);
      setNextDue(nextDueDate(exercisesRef.current));
      const chosen = queue[0]?.puzzle ?? null;
      setCaughtUp(!chosen);
      if (!chosen) {
        return;
      }
      exclude.current.add(chosen.id);
      showPuzzle(chosen);
      return;
    }
    const current = progressRef.current;
    if (!current) {
      return;
    }
    // SIG-1179: retry replays the same pool — keep the seen ids so seen
    // puzzles stay excluded, but clear the exhausted flag for a fresh attempt.
    setExhausted(false);
    sessionSolvedRef.current = 0;
    setSessionSolved(0);
    setAttempts([]);
    setFinished(false);
    setDueMistakes(null);
    resetSessionXp();
    strikesRef.current = 0;
    setStrikes(0);
    setSessionOver(false);
    secondsRef.current = RUSH_SECONDS;
    setSecondsLeft(RUSH_SECONDS);
    const chosen = pickPuzzle(catalogRef.current, mode, theme, current, 0, exclude.current, difficulty);
    if (!chosen) {
      setExhausted(true);
      return;
    }
    exclude.current.add(chosen.id);
    showPuzzle(chosen);
  }

  const scrubFrames = useMemo(
    () => buildScrubFrames(puzzle, playedFrames, status, ply),
    [puzzle, playedFrames, status, ply],
  );
  const canScrub = status !== "playing" && !summaryVisible && !(mode === "rush" && !sessionOver);
  const activeViewPly =
    canScrub && viewPly !== null && scrubFrames.length > 0
      ? Math.max(0, Math.min(scrubFrames.length - 1, viewPly))
      : null;
  const displayFen = activeViewPly !== null ? (scrubFrames[activeViewPly]?.fen ?? fen) : fen;
  const displayLast = activeViewPly !== null ? (scrubFrames[activeViewPly]?.last ?? null) : last;

  function stepView(delta: -1 | 1) {
    if (!canScrub) {
      return;
    }
    setViewPly((current) =>
      nextViewPly({
        currentViewPly: current,
        status,
        ply,
        frameCount: scrubFrames.length,
        delta,
        // SIG-1759: skip the opponent-move intro frame when anchoring.
        baseIndex: puzzle?.lastMove ? 1 : 0,
      }),
    );
  }

  return {
    puzzle,
    fen: displayFen,
    ply,
    status,
    last: displayLast,
    viewPly: activeViewPly,
    scrubFrames,
    canScrub,
    stepView,
    selected,
    hintLevel,
    reveal,
    miss,
    wrongTick,
    correctTick,
    sessionSolved,
    strikes,
    sessionOver,
    secondsLeft,
    loadError,
    exhausted,
    caughtUp,
    nextDue,
    mistakesTotal,
    mistakesIndex,
    progress,
    delta,
    gained,
    xpResult,
    sessionXp,
    sessionStart,
    attempts,
    summaryVisible,
    dueMistakes,
    finishSession,
    userTurn,
    expected,
    onDrop,
    giveUp,
    nextPuzzle,
    retry,
    setSelected,
    setHintLevel,
  };
}

export type PuzzleSession = ReturnType<typeof usePuzzleSession>;
