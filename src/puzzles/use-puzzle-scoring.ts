"use client";

import { useCallback, useRef, useState } from "react";
import { applyResult, attemptXp, type CompiledPuzzle } from "./engine";
import { progressSource, saveProgress, submitPuzzleAttempt } from "./progress";
import type { PuzzleMode, PuzzleModeAttempt, PuzzleProgress } from "./types";
import type { XpBreakdown } from "./xp";

// SIG-1234: what the panel renders after a puzzle. `awarded` is false when the
// attempt scored XP on paper but progress did not change (mistakes practice,
// a repeated daily), so the UI can say so instead of implying a gain.
export type XpResult = { breakdown: XpBreakdown; awarded: boolean };

// SIG-1734: the browser time zone for the server's local-day counters. The
// route validates it and buckets activity on the same local date this
// client would (the runtime zone here is already the browser's).
function browserTimeZone(): string | undefined {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone;
  } catch {
    return undefined;
  }
}

export function applyPuzzleResult(
  current: PuzzleProgress,
  attempt: PuzzleModeAttempt,
): { next: PuzzleProgress; delta: number; gained: number; xp: XpResult } {
  const next = applyResult(current, attempt);
  const breakdown = attemptXp(current, attempt);
  return {
    next,
    delta: next.rating - current.rating,
    gained: next.xp - current.xp,
    // Since SIG-1232, mistakes practice returns a new object (activity
    // counter), so "awarded" compares the XP actually added, not identity.
    xp: { breakdown, awarded: next.xp - current.xp === breakdown.total },
  };
}

export function usePuzzleScoring(mode: PuzzleMode, unrated = false) {
  const [progress, setProgress] = useState<PuzzleProgress | null>(null);
  const [delta, setDelta] = useState<number | null>(null);
  const [gained, setGained] = useState(0);
  const [xpResult, setXpResult] = useState<XpResult | null>(null);
  // SIG-1234: XP awarded since the session started, for the summary (SIG-1235).
  const [sessionXp, setSessionXp] = useState(0);
  // SIG-1235: progress when the session started, the "before" of the summary.
  const [sessionStart, setSessionStart] = useState<PuzzleProgress | null>(null);
  const progressRef = useRef<PuzzleProgress | null>(null);
  const recorded = useRef(false);
  // SIG-1734: signed-in attempts are also scored by the server, in commit
  // order (the chain keeps the server's read-modify-write sequential on this
  // device). `attemptSeq` identifies the newest submission: a response is
  // adopted only while it is still the newest, so an older response landing
  // after a newer local commit cannot roll progress back.
  const attemptSeq = useRef(0);
  const serverChain = useRef<Promise<void>>(Promise.resolve());

  const hydrate = useCallback((loaded: PuzzleProgress) => {
    attemptSeq.current += 1;
    progressRef.current = loaded;
    setProgress(loaded);
    setSessionXp(0);
    setSessionStart(loaded);
  }, []);

  // A new session (retry) starts from whatever progress is current.
  const resetSessionXp = useCallback(() => {
    setSessionXp(0);
    setSessionStart(progressRef.current);
  }, []);

  const resetResult = useCallback(() => {
    recorded.current = false;
    setDelta(null);
    setGained(0);
    setXpResult(null);
  }, []);

  const commit = useCallback(
    (
      success: boolean,
      currentPuzzle: CompiledPuzzle,
      sessionScore: number,
      ms: number | null = null,
      hinted = false,
      playedUci: readonly string[] = [],
    ): XpResult | null => {
      const current = progressRef.current;
      if (!current || recorded.current) {
        return null;
      }
      recorded.current = true;
      const { next, delta: ratingDelta, gained: xpGained, xp } = applyPuzzleResult(current, {
        id: currentPuzzle.id,
        mode,
        success,
        puzzleRating: currentPuzzle.rating,
        sessionScore,
        now: Date.now(),
        themes: currentPuzzle.themes,
        ms,
        hinted,
        solverMoves: Math.ceil(currentPuzzle.uci.length / 2),
        unrated,
      });
      progressRef.current = next;
      setProgress(next);
      setDelta(ratingDelta);
      setGained(xpGained);
      setXpResult(xp);
      setSessionXp((total) => total + xpGained);
      // SIG-1097/SIG-1232: mistakes practice changes only today's activity
      // counter, which is persisted like any other mode.
      if (next !== current) {
        void saveProgress(next);
      }
      // SIG-1734: signed-in attempts are scored again by the server (which
      // validates the played moves and owns rating/XP). The optimistic local
      // result above stays on screen; the server progress replaces it when
      // it lands and is still the newest submission. Any failure keeps the
      // local state untouched.
      if (next !== current && progressSource() === "account") {
        const seq = ++attemptSeq.current;
        const prevRating = current.rating;
        const prevXp = current.xp;
        const payload = {
          puzzleId: currentPuzzle.id,
          mode,
          moves: [...playedUci],
          ms,
          hinted,
          unrated,
          sessionScore,
          timeZone: browserTimeZone(),
        };
        const adoptServerProgress = async () => {
          const serverProgress = await submitPuzzleAttempt(payload);
          if (!serverProgress || attemptSeq.current !== seq) {
            return;
          }
          progressRef.current = serverProgress;
          setProgress(serverProgress);
          setDelta(serverProgress.rating - prevRating);
          setGained(serverProgress.xp - prevXp);
          void saveProgress(serverProgress);
        };
        // SIG-1734 review: a rejected link must never stall later
        // submissions, and adoption replaces persistent totals only — the
        // optimistic session XP counter is left as-is (identical numbers
        // in honest play, and reconciling it against a server total that
        // may include other tabs' attempts only drifts).
        serverChain.current = serverChain.current.then(adoptServerProgress).catch(() => undefined);
      }
      return xp;
    },
    [mode, unrated],
  );

  return {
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
    commit,
  };
}

export type PuzzleScoring = ReturnType<typeof usePuzzleScoring>;
