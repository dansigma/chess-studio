"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DEFAULT_REVIEW_PRESET,
  REVIEW_PRESETS,
  gradePreviewRows,
  runReview,
  scoredMoveCount,
  type ReviewPartial,
  type ReviewPreset,
  type ReviewProgress,
  type ReviewRow,
} from "@/src/chess/review-engine";
import { getNodeAt, type GameTree, type Path, type VariationPoint } from "@/src/chess/tree";
import { createReviewPool, reviewPoolSize } from "@/src/engine/review-pool";
import { createE2eFakeReviewEngine, isE2eFakeReviewEnabled } from "./e2e-fake-review-engine";
import { resolveBook } from "./resolve-book";
import { extractMistakeExercises } from "@/src/chess/mistake-exercises";
import type { ReviewSide } from "@/src/chess/review-report";
import {
  countAddedExercises,
  dueExercises,
  mergeNewExercises,
  readLocalExercises,
  type MistakeExercisesMap,
} from "@/src/lib/mistake-exercises-store";
import { useStudioStore } from "@/src/store/studio-store";
import {
  getCachedReview,
  hydrateReviewCache,
  persistentReviewKey,
  persistReview,
  reviewCacheKey,
  setCachedReview,
} from "./review-cache";
import { trackFunnelEventOnce } from "@/src/lib/analytics-reporter";
import { formatScore } from "@/src/engine/stockfish-client";
import { isMatePawns } from "./review-chart";
import { getReviewStore } from "./review-store";
import { trainBannerFor } from "./train-mistakes";

export type ReviewMoveRow = ReviewRow & {
  path: Path;
  san: string;
};

type Options = {
  tree: GameTree;
  points: VariationPoint[];
  setupMode: boolean;
  userSide: ReviewSide;
};

const IDLE_PROGRESS: ReviewProgress = { done: 0, total: 0, elapsedMs: 0 };

/**
 * Cache label for a white-perspective review pawns value. Plain scores go
 * through the live engine's `formatScore` (synthetic centipawn line, White
 * to move) so a cached FEN reads identically whoever analysed it last;
 * mate markers carry no distance in a ReviewRow, so they read "+M" / "-M"
 * (as in key-moment-format), gated by the shared REVIEW_MATE_PAWNS threshold.
 */
export function reviewEvalCacheLabel(pawns: number): string {
  if (isMatePawns(pawns)) {
    return pawns > 0 ? "+M" : "-M";
  }
  return formatScore(
    {
      multipv: 1,
      depth: 0,
      scoreCp: Math.round(pawns * 100),
      mate: null,
      pvUci: [],
      pvSan: [],
      bound: null,
    },
    "w",
  );
}

// SIG-1096: persist freshly extracted mistake exercises after a finished
// review. Local-read + merge, then route the write through the zustand slice
// (`setMistakeExercises`, which sets the live store and persists) so
// `state.mistakeExercises` reflects reviews completed this session; returns
// the merged map plus `added` (SIG-1206: how many exercises were new to the
// store) so callers can react without re-reading. Failures log with an
// `[exercises]` prefix and never break the review.
export function captureMistakes(input: {
  fens: string[];
  rows: ReviewRow[];
  userSide: ReviewSide;
}): { merged: MistakeExercisesMap; added: number } | null {
  try {
    const incoming = extractMistakeExercises({
      fens: input.fens,
      rows: input.rows,
      userSide: input.userSide,
    });
    if (incoming.length === 0) {
      return null;
    }
    const existing = readLocalExercises();
    const merged = mergeNewExercises(existing, incoming);
    useStudioStore.getState().setMistakeExercises(merged);
    return { merged, added: countAddedExercises(existing, incoming, merged) };
  } catch (error) {
    console.warn("[exercises] capture failed", error);
    return null;
  }
}

// SIG-965: one-shot session hydration shared across hook instances. Kicked off
// lazily on first mount (client only); every lookup awaits it so a reload shows
// the persisted report instantly. Never rejects.
let hydratePromise: Promise<void> | null = null;
function ensureHydrated(): Promise<void> {
  if (typeof window === "undefined") {
    return Promise.resolve();
  }
  if (!hydratePromise) {
    hydratePromise = hydrateReviewCache().catch(() => undefined);
  }
  return hydratePromise;
}

export function useGameReview({ tree, points, setupMode, userSide }: Options) {
  const [preset, setPreset] = useState<ReviewPreset>(DEFAULT_REVIEW_PRESET);
  const [running, setRunning] = useState(false);
  const [cancelled, setCancelled] = useState(false);
  const [failed, setFailed] = useState(false);
  // SIG-1225: the opening book could not be resolved for the last run; every position was scored.
  const [bookUnavailable, setBookUnavailable] = useState(false);
  const [progress, setProgress] = useState<ReviewProgress>(IDLE_PROGRESS);
  // SIG-966: scored positions from the last cancelled/failed run, memory-only
  // (never cached or persisted). Keyed by cacheKey: a line/preset/engine
  // change discards it via the key-change branch below.
  const [partial, setPartial] = useState<ReviewPartial | null>(null);
  // Payload for the next run only; consumed by the run effect so a fresh
  // start() never reuses scores.
  const resumeRef = useRef<ReviewPartial | null>(null);
  // SIG-1749: book plies of the current/last run, captured from its first
  // progress report (whose done is exactly the book count). The resume
  // button's partialDone needs the same book credit runReview gives, without
  // guessing it from the partial's first scored position (a missed or
  // in-flight first position would look like book moves). State (not a ref)
  // because partialDone reads it during render; the seen-flag stays a ref
  // because only the progress callback consults it.
  const [bookPlies, setBookPlies] = useState(0);
  const bookPliesSeenRef = useRef(false);

  const ucis = useMemo(
    () => points.slice(1).map((point) => getNodeAt(tree, point.path)?.uci ?? ""),
    [tree, points],
  );
  const cacheKey = useMemo(
    () => reviewCacheKey(points.map((point) => point.fen), ucis, preset),
    [points, ucis, preset],
  );

  const [core, setCore] = useState<ReviewRow[] | null>(() => getCachedReview(cacheKey));
  // SIG-1749: the cacheKey each published source belongs to. The eval-cache
  // publish effect pairs rows with `points` by index, so it must only ever
  // run for rows produced for the CURRENT line/preset — never combine a
  // previous line's rows with the new line's FENs if an update lands between
  // the points change and the core reset below.
  const [coreKey, setCoreKey] = useState(cacheKey);
  const [partialKey, setPartialKey] = useState<string | null>(null);
  const [freshRun, setFreshRun] = useState(false);
  // SIG-1206: new exercises captured by the last fresh run, with the side they
  // belong to (userSide at capture time). Cleared with the line.
  const [capture, setCapture] = useState<{ added: number; side: ReviewSide } | null>(null);
  const [lastKey, setLastKey] = useState(cacheKey);
  if (lastKey !== cacheKey) {
    // A different line / preset / engine: drop the running review and show any cached result.
    setLastKey(cacheKey);
    setRunning(false);
    setCancelled(false);
    setFailed(false);
    setBookUnavailable(false);
    setFreshRun(false);
    setCapture(null);
    setProgress(IDLE_PROGRESS);
    setCore(getCachedReview(cacheKey));
    setCoreKey(cacheKey);
    // A line/preset/engine change discards the partial (SIG-966: edit game discards partial).
    setPartial(null);
    setPartialKey(null);
  }

  // SIG-965: async persistent lookup per line-key. The hot layer is checked
  // synchronously above; when it misses, hydration + IndexedDB get one chance
  // to fill `core` — guarded so a late resolve never clobbers a newer key or a
  // just-finished fresh run.
  useEffect(() => {
    void ensureHydrated();
    if (getCachedReview(cacheKey)) {
      return;
    }
    let stale = false;
    void (async () => {
      try {
        await ensureHydrated();
        if (stale) {
          return;
        }
        const hot = getCachedReview(cacheKey);
        if (hot) {
          setCoreKey(cacheKey);
          setCore((prev) => prev ?? hot);
          return;
        }
        const key = await persistentReviewKey(
          points.map((point) => point.fen),
          ucis,
          preset,
        );
        if (stale) {
          return;
        }
        const rows = await getReviewStore().loadReview(key);
        if (stale || !rows) {
          return;
        }
        setCachedReview(cacheKey, rows);
        setCoreKey(cacheKey);
        setCore((prev) => prev ?? rows);
      } catch {
        // Silent: persistence is best-effort.
      }
    })();
    return () => {
      stale = true;
    };
  }, [cacheKey, points, ucis, preset]);

  // The run reads the latest line from a ref so a tree edit that leaves the line
  // unchanged (comments, NAGs) does not restart it.
  const lineRef = useRef({ tree, points, ucis, cacheKey, userSide });
  useEffect(() => {
    lineRef.current = { tree, points, ucis, cacheKey, userSide };
  });

  useEffect(() => {
    if (!running || setupMode || lineRef.current.points.length < 2) {
      return;
    }
    const line = lineRef.current;
    // SIG-970: deterministic e2e seam — no worker. Fails closed: production
    // builds never set the flag, so this branch is unreachable there.
    const useFake = isE2eFakeReviewEnabled();
    let stopped = false;
    const isCancelled = () => stopped;
    // SIG-1223: the review owns its workers (lite, Threads 1), independent of the
    // analysis engine settings; terminated in the cleanup below.
    const pool = useFake ? null : createReviewPool({ size: reviewPoolSize(), isCancelled });
    // SIG-1087: per-run controller so cancelling the review aborts the
    // in-flight opening-book fetch, not just the loop's next iteration.
    const bookController = new AbortController();
    let bookMissing = false;
    // Payload for this run only: resume() stashes the partial here, start()
    // leaves it null for a fresh run.
    const resume = resumeRef.current;
    resumeRef.current = null;

    void runReview({
      fens: line.points.map((point) => point.fen),
      moves: line.ucis.map((uci) => ({ uci })),
      preset,
      engine: pool ?? createE2eFakeReviewEngine({ delayMs: 40, isCancelled }),
      // SIG-1225: the book is resolved first, in one request; the engine starts after it.
      book: async () => {
        const book = useFake
          ? { plies: 0 }
          : await resolveBook(line.tree.startFen, line.ucis, bookController.signal);
        if (!stopped) {
          setBookUnavailable(book == null);
        }
        bookMissing = book == null;
        return book;
      },
      isCancelled,
      resume: resume ?? undefined,
      onProgress: (value) => {
        if (!bookPliesSeenRef.current) {
          bookPliesSeenRef.current = true;
          setBookPlies(value.done);
        }
        if (!stopped) {
          setProgress(value);
        }
      },
    }).then((outcome) => {
      if (outcome.status === "cancelled" || outcome.status === "failed") {
        // A user cancel stops the effect (stopped=true) before the promise
        // settles, so the partial must be kept even when stopped — but only
        // when the line is still current. A key change already cleared the
        // partial; the stale promise must not restore it.
        if (line.cacheKey !== lineRef.current.cacheKey) {
          return;
        }
        // Never cache or persist partials (SIG-966: memory-only).
        setPartial(outcome.partial);
        setPartialKey(line.cacheKey);
        setRunning(false);
        if (outcome.status === "failed") {
          setFailed(true);
        } else if (!stopped) {
          // Engine-observed cancel without a user cancel() call.
          setCancelled(true);
        }
        return;
      }
      if (stopped) {
        return;
      }
      if (outcome.status !== "done") {
        return;
      }
      // A review scored without its book is shown but not cached: reopening the
      // game later retries the book instead of freezing the no-book labels.
      if (!bookMissing) {
        setCachedReview(line.cacheKey, outcome.rows);
        persistReview(
          line.points.map((point) => point.fen),
          line.ucis,
          preset,
          line.cacheKey,
          outcome.rows,
        );
      }
      setCore(outcome.rows);
      setCoreKey(line.cacheKey);
      setFreshRun(true);
      // SIG-1096: fresh runs only — cached/IndexedDB restores never reach here.
      const captured = captureMistakes({
        fens: line.points.map((point) => point.fen),
        rows: outcome.rows,
        userSide: line.userSide,
      });
      setCapture({ added: captured?.added ?? 0, side: line.userSide });
      // A finished run supersedes any partial it resumed from.
      setPartial(null);
      setPartialKey(null);
      setRunning(false);
    });

    return () => {
      stopped = true;
      bookController.abort();
      pool?.dispose();
    };
  }, [running, setupMode, preset, cacheKey]);

  const start = useCallback(() => {
    // SIG-1736: first game review started in this browser = first analysis
    // (once per browser via a localStorage flag; never throws).
    trackFunnelEventOnce({ event: "first_analysis" });
    // Destructive fresh start: drop the partial (SIG-966, no confirm).
    resumeRef.current = null;
    bookPliesSeenRef.current = false;
    setBookPlies(0);
    setPartial(null);
    setPartialKey(null);
    setCancelled(false);
    setFailed(false);
    setBookUnavailable(false);
    // SIG-1749: progress is in moves (points.length - 1, the start point is
    // not a move) — the same total runReview reports from its first update,
    // so the denominator never flips once the book resolves.
    setProgress({ done: 0, total: Math.max(0, points.length - 1), elapsedMs: 0 });
    setRunning(true);
  }, [points.length]);

  const cancel = useCallback(() => {
    setRunning(false);
    setCancelled(true);
  }, []);

  // Positions with a score, while the exposed partialDone/partialTotal are in
  // moves like every other progress number (SIG-1749): the partial itself is
  // position-indexed (fens.length), so partialDone uses runReview's own rule
  // (scoredMoveCount): book moves (captured from the run's first report)
  // plus moves whose both adjacent positions are scored — a missed middle
  // position completes neither adjacent move. `scored` stays the position
  // count that gates resumability.
  const scored = useMemo(() => partial?.filter((entry) => entry != null).length ?? 0, [partial]);
  const partialDone = useMemo(() => {
    if (!partial || scored === 0) {
      return 0;
    }
    return scoredMoveCount(partial, ucis.length, bookPlies);
  }, [partial, scored, ucis.length, bookPlies]);
  const partialTotal = Math.max(0, points.length - 1);
  // Resumable when the partial has at least one scored entry and there is no
  // finished report to show.
  const resumable = !running && scored > 0 && partialTotal > 0 && core == null;

  const resume = useCallback(() => {
    if (!partial) {
      return;
    }
    resumeRef.current = partial;
    bookPliesSeenRef.current = false;
    setBookPlies(0);
    setCancelled(false);
    setFailed(false);
    setProgress({ done: 0, total: Math.max(0, points.length - 1), elapsedMs: 0 });
    setRunning(true);
  }, [partial, points.length]);

  const rows = useMemo<ReviewMoveRow[] | null>(() => {
    if (!core) {
      return null;
    }
    return core.flatMap((row) => {
      const point = points[row.index + 1];
      const node = point ? getNodeAt(tree, point.path) : null;
      return point && node ? [{ ...row, path: point.path, san: node.san }] : [];
    });
  }, [core, points, tree]);

  // Read-only preview of the scored prefix (SIG-966, req. 5 minimal): pure
  // grading, no engine calls, no book/recheck. Shown only while there is no
  // finished report.
  const previewRows = useMemo<ReviewMoveRow[] | null>(() => {
    if (core || !partial || scored === 0) {
      return null;
    }
    const fens = points.map((point) => point.fen);
    const graded = gradePreviewRows(
      fens,
      ucis.map((uci) => ({ uci })),
      partial,
    );
    if (graded.length === 0) {
      return null;
    }
    return graded.flatMap((row) => {
      const point = points[row.index + 1];
      const node = point ? getNodeAt(tree, point.path) : null;
      return point && node ? [{ ...row, path: point.path, san: node.san }] : [];
    });
  }, [core, partial, scored, points, ucis, tree]);

  // SIG-1749: publish the reviewed positions into the shared eval cache
  // (`evalByFen`) the Eval Graph panel and engine sparkline read, so a
  // finished (or cached, or partially previewed) review shows there
  // immediately instead of the graph re-walking the line from scratch and
  // sitting near-empty. Book positions have no score (null pawns) and are
  // skipped; putEvalCache keeps any deeper live eval already cached.
  // Only rows tagged with the CURRENT cacheKey publish, paired with the
  // current points — a previous line's rows must never be written under the
  // new line's FENs while a switch settles.
  useEffect(() => {
    const source = core && coreKey === cacheKey ? core : previewRows && partialKey === cacheKey ? previewRows : null;
    if (!source) {
      return;
    }
    const depth = REVIEW_PRESETS[preset].depth;
    const putEvalCache = useStudioStore.getState().putEvalCache;
    for (const row of source) {
      if (row.beforePawns != null) {
        const fen = points[row.index]?.fen;
        if (fen) {
          putEvalCache(fen, { pawns: row.beforePawns, label: reviewEvalCacheLabel(row.beforePawns), depth });
        }
      }
      if (row.afterPawns != null) {
        const fen = points[row.index + 1]?.fen;
        if (fen) {
          putEvalCache(fen, { pawns: row.afterPawns, label: reviewEvalCacheLabel(row.afterPawns), depth });
        }
      }
    }
  }, [core, coreKey, previewRows, partialKey, points, preset, cacheKey]);

  const cached = rows != null && !freshRun && !running;

  // SIG-1206: "train these mistakes" banner model. Fresh run: the new
  // exercises it captured. Cached report: this game's exercises still due,
  // matched by position key (`mx:` + fenKey of the position before the move).
  const mistakeExercises = useStudioStore((state) => state.mistakeExercises);
  const trainBanner = useMemo(() => {
    if (setupMode || running || !core) {
      return null;
    }
    const lineId = points.map((point) => point.fen).join("|");
    const banner = trainBannerFor({
      fresh: freshRun,
      capture,
      userSide,
      fens: points.map((point) => point.fen),
      due: dueExercises(mistakeExercises).map((entry) => entry.exercise),
    });
    return banner ? { ...banner, lineId } : null;
  }, [setupMode, running, core, freshRun, capture, userSide, points, mistakeExercises]);

  return {
    trainBanner,
    preset,
    setPreset,
    running,
    cancelled,
    failed,
    bookUnavailable,
    progress,
    rows,
    cached,
    start,
    cancel,
    resumable,
    partialDone,
    partialTotal,
    resume,
    previewRows,
  };
}
