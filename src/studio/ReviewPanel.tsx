"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { REVIEW_PRESETS, estimateRemainingMs, type ReviewPreset } from "@/src/chess/review-engine";
import { bookPlyCount, buildReviewReport, evalSeries, keyMoments } from "@/src/chess/review-report";
import { buildReviewSummary } from "@/src/chess/review-share";
import { buildReviewVerdict } from "@/src/chess/review-verdict";
import {
  formatReviewEta,
  momentNavHint,
  presetLabel,
  progressBucket,
  reviewCancelledText,
  reviewCompleteText,
  reviewFailedText,
  reviewPresetOption,
  reviewProgressText,
  reviewResumeText,
  tierName,
  tReview,
} from "@/src/chess/review-strings";
import { indexCatalogOpenings, resolveLineOpening } from "@/src/lib/line-opening";
import { resolveOpeningName } from "@/src/lib/opening-names";
import { loadCatalog } from "@/src/lib/openings-catalog";
import { KeyMomentsList, ReportDetails, ReportSummary, type TimeView } from "./review/ReviewReportCard";
import { nextTierPath, tierPaths } from "@/src/chess/review-tier-nav";
import { useReviewLabelsStore } from "@/src/store/review-labels";
import type { ReviewLabel, TierLabel } from "@/src/chess/review";
import { usePanelSize, REPORT_TABLE_MIN_WIDTH } from "./use-panel-size";
import { ReviewEvalChart, type ReviewChartMoment, type ReviewChartTimeBar } from "./review/ReviewEvalChart";
import { buildTimeReport } from "@/src/chess/review-time";
import { formatDuration } from "@/src/i18n/format";
import { formatSan } from "@/src/chess/move-notation";
import { momentNumberLabel } from "./review/key-moment-format";
import { moveNumberForPath } from "@/src/chess/tree";
import {
  filterKeyMoments,
  chartSummary,
  phaseSeparators,
  prevNextIndices,
  type SideFilter,
  type TierGroup,
} from "./review/review-chart";
import { useGameReview } from "./review/useGameReview";
import { WhyBlock, WhyBody } from "./review/WhyBlock";
import { momentBestSan } from "./review/key-moment-format";
import type { KeyMomentRow } from "./review/ReviewReportCard";
import { DeviationAction, DeviationLine } from "./review/DeviationLine";
import { deviationReviewText } from "@/src/lib/my-games/deviation-for-game";
import { tRepertoire } from "@/src/i18n/repertoire-strings";
import { findDeviation, type DeviationEvent } from "@/src/chess/repertoire-deviation";
import { buildReviewAnnotations, type ReviewAnnotationOptions } from "@/src/chess/review-annotate";
import { boardPngBlob, copyPngToClipboard, downloadPng } from "@/src/chess/copy-board-image";
import { getFenAt, getNodeAt, pathAlongLine, pathsEqual, variationPoints } from "@/src/chess/tree";
import { useActiveBoard } from "@/src/store/hooks";
import { useStudioStore } from "@/src/store/studio-store";
import { TrainMistakesBanner } from "./review/TrainMistakesBanner";
import { RetryCard } from "./review/RetryCard";
import { buildRetryTargets, type RetryTarget } from "@/src/chess/retry";
import { dueExercises } from "@/src/lib/mistake-exercises-store";
import { MoreHorizontal } from "lucide-react";
import { Button, IconButton } from "./ui/Button";
import { Segmented } from "./ui/Controls";
import { MenuDivider, MenuItem, MenuSurface } from "./ui/Menu";
import { Dialog } from "./ui/Dialog";

const PRESET_IDS = Object.keys(REVIEW_PRESETS) as ReviewPreset[];

export function ReviewPanel() {
  const board = useActiveBoard();
  const setupMode = useStudioStore((state) => state.setupMode);
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const goPath = useStudioStore((state) => state.goPath);
  const annotateReview = useStudioStore((state) => state.annotateReview);
  const undoReviewAnnotations = useStudioStore((state) => state.undoReviewAnnotations);
  const setStatus = useStudioStore((state) => state.setStatus);
  const locale = useStudioStore((state) => state.settings.locale);
  // SIG-1209: a retry flips the board to the side to move; the user's side
  // (review side, deviation colour, exercise ownership) stays the original.
  const retry = useStudioStore((state) => state.retry);
  const startRetry = useStudioStore((state) => state.startRetry);
  const retryHere = retry.active && retry.boardId === board.id;
  const userOrientation = retryHere ? retry.returnOrientation : board.orientation;

  // SIG-968: annotate options dialog (NAGs always written, these toggle the
  // comment block lines). Local state — closing the dialog discards them.
  const [annotateOpen, setAnnotateOpen] = useState(false);
  const [annotateEvals, setAnnotateEvals] = useState(true);
  const [annotateBestMove, setAnnotateBestMove] = useState(true);
  const [annotateKeyMomentsOnly, setAnnotateKeyMomentsOnly] = useState(false);
  // SIG-1205: actions ("⋯") menu open state; the menu lives in the header.
  const [actionsOpen, setActionsOpen] = useState(false);
  // SIG-968/1205: report PNG snapshot target. The ref wraps the summary
  // (players, accuracy, chips, rating, opening) plus the key moments, never the menu.
  const reportRef = useRef<HTMLDivElement | null>(null);
  // SIG-1219: the card falls back to compact chips when the panel is narrow (SIG-1197 size mechanism).
  const rootRef = useRef<HTMLDivElement | null>(null);
  const { width: panelWidth } = usePanelSize(rootRef);
  const compactCard = panelWidth < REPORT_TABLE_MIN_WIDTH;

  const points = useMemo(
    () => variationPoints(board.tree, board.path),
    [board.tree, board.path],
  );
  // SIG-1723: name the reviewed line from the opening catalog, as the Explorer does.
  const [openingIndex, setOpeningIndex] = useState<ReturnType<typeof indexCatalogOpenings>>();
  useEffect(() => {
    let active = true;
    void loadCatalog().then((entries) => {
      if (active) setOpeningIndex(indexCatalogOpenings(entries));
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);
  const {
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
  } = useGameReview({
    tree: board.tree,
    points,
    setupMode,
    userSide: userOrientation === "white" ? "w" : "b",
  });

  // SIG-969: coarse polite announcer — ~10% buckets via progressBucket, never
  // per move. Covers running progress + fresh completion. Failed/cancelled
  // rely on their visible role="status" nodes (no duplicate announcement).
  const [liveMessage, setLiveMessage] = useState("");
  const lastAnnouncedBucket = useRef(-1);
  /* eslint-disable react-hooks/set-state-in-effect -- SIG-969: the announcer
     intentionally syncs on progress-bucket changes (ref-gated, ~10% steps)
     so per-move progress never reaches the live region as chatter. */
  useEffect(() => {
    if (running && !setupMode) {
      const bucket = progressBucket(progress.done, progress.total);
      if (bucket !== lastAnnouncedBucket.current) {
        lastAnnouncedBucket.current = bucket;
        if (progress.total > 0 && progress.done >= progress.total) {
          setLiveMessage(reviewCompleteText(locale, { done: progress.done, total: progress.total }));
        } else {
          setLiveMessage(
            reviewProgressText(locale, {
              depth: REVIEW_PRESETS[preset].depth,
              done: progress.done,
              total: progress.total,
            }),
          );
        }
      }
      return;
    }
    // Fresh completion lands here: running flipped false, rows present,
    // progress pinned at total. Cached loads keep IDLE_PROGRESS so they stay
    // silent. Failed/cancelled intentionally stay silent here — their visible
    // role="status" nodes announce once without a duplicate.
    if (!running && rows && progress.total > 0 && progress.done >= progress.total && lastAnnouncedBucket.current >= 0) {
      lastAnnouncedBucket.current = -1;
      setLiveMessage(reviewCompleteText(locale, { done: progress.done, total: progress.total }));
      return;
    }
    if (!running) {
      // Idle / cached loads stay silent: drop any stale completion text so a
      // cached report never re-announces the previous run's totals.
      lastAnnouncedBucket.current = -1;
      setLiveMessage("");
    }
  }, [running, setupMode, progress, rows, locale, preset]);
  /* eslint-enable react-hooks/set-state-in-effect */

  // SIG-1749: tick once a second while a review runs so the ETA extrapolates
  // from the last progress report (and lapses to "estimating…" when a slow
  // position outlasts it) instead of freezing at the last computed value.
  const [etaNow, setEtaNow] = useState(() => Date.now());
  useEffect(() => {
    if (!running || setupMode) {
      return;
    }
    setEtaNow(Date.now());
    const timer = window.setInterval(() => setEtaNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [running, setupMode]);

  // Finished report, else the read-only partial preview (SIG-966).
  const displayRows = rows ?? previewRows;

  // "Why?" follows the board: it explains the reviewed move the board is on.
  const selected = useMemo(
    () => displayRows?.find((row) => pathsEqual(row.path, board.path)) ?? null,
    [displayRows, board.path],
  );
  const selectedContext = useMemo(() => {
    if (!selected) {
      return null;
    }
    const before = points[selected.index];
    const after = points[selected.index + 1];
    if (!before || !after) {
      return null;
    }
    const previousUci = getNodeAt(board.tree, before.path)?.uci ?? "";
    return {
      fenBefore: before.fen,
      fenAfter: after.fen,
      parentPath: before.path,
      previous: before.san ? { to: previousUci.slice(2, 4), capture: before.san.includes("x") } : null,
    };
  }, [selected, points, board.tree]);

  const playLine = (ucis: string[], ply: number) => {
    if (!selectedContext) {
      return;
    }
    const { parentPath, fenBefore } = selectedContext;
    const store = useStudioStore.getState();
    // Already in the notation (e.g. the played move is the engine's): just go there.
    const existing = pathAlongLine(store.active().tree, parentPath, ucis.slice(0, ply + 1));
    if (existing) {
      store.goPath(existing);
      return;
    }
    store.goPath(parentPath);
    store.insertEngineLines(fenBefore, [ucis]);
    const target = pathAlongLine(useStudioStore.getState().active().tree, parentPath, ucis.slice(0, ply + 1));
    if (target) {
      useStudioStore.getState().goPath(target);
    }
  };

  const report = useMemo(
    () => (displayRows ? buildReviewReport(displayRows, board.headers, locale) : null),
    [displayRows, board.headers, locale],
  );
  const moments = useMemo(() => (displayRows ? keyMoments(displayRows) : []), [displayRows]);

  // SIG-1220: time metrics from the clocks kept on import. Null for games
  // without clocks, which then render exactly as before.
  const timeReport = useMemo(
    () =>
      displayRows
        ? buildTimeReport(
            displayRows.map((row) => ({
              side: row.side,
              phase: row.phase,
              label: row.label,
              forced: row.forced,
              weight: row.weight,
              afterPawns: row.afterPawns,
              clockMs: getNodeAt(board.tree, row.path)?.clockMs,
            })),
            board.headers.TimeControl,
          )
        : null,
    [displayRows, board.tree, board.headers.TimeControl],
  );
  const timeView = useMemo<TimeView | null>(
    () =>
      timeReport && displayRows
        ? {
            report: timeReport,
            moves: displayRows.map((row) => ({ path: row.path, san: row.san })),
            moveNotation,
            startFen: board.tree.startFen,
            onSelectMove: goPath,
          }
        : null,
    [timeReport, displayRows, moveNotation, board.tree.startFen, goPath],
  );
  const [chartMode, setChartMode] = useState<"eval" | "time">("eval");
  const activeChartMode = timeReport ? chartMode : "eval";
  const timeBars = useMemo<ReviewChartTimeBar[] | undefined>(
    () =>
      timeReport && displayRows
        ? displayRows.map((row, index) => {
            const ms = timeReport.spentMs[index];
            const number = momentNumberLabel(moveNumberForPath(board.tree.startFen, row.path.length), row.side);
            const parts = [`${number} ${formatSan(row.san, moveNotation, row.side)}`];
            if (row.label) {
              parts.push(tierName(locale, row.label));
            }
            parts.push(ms == null ? "—" : formatDuration(locale, ms));
            return { ms, side: row.side, label: row.label, text: parts.join(" · ") };
          })
        : undefined,
    [timeReport, displayRows, board.tree.startFen, moveNotation, locale],
  );

  // SIG-1219: tier badges on the move list and the board read the labels of
  // the rows scored so far from a tiny store. Forced moves carry no badge.
  const publishLabels = useReviewLabelsStore((state) => state.set);
  useEffect(() => {
    const labels = new Map<string, ReviewLabel>();
    if (displayRows && !setupMode) {
      for (const row of displayRows) {
        if (row.label && row.label !== "forced") {
          labels.set(row.path.join("."), row.label);
        }
      }
    }
    publishLabels(board.id, labels);
  }, [displayRows, board.id, setupMode, publishLabels]);
  useEffect(() => () => publishLabels(null, new Map()), [publishLabels]);

  // SIG-1219: a click on a classification count goes to that side's first move
  // of the tier; further clicks walk the others in game order and wrap.
  const selectTier = (side: "w" | "b", label: TierLabel) => {
    if (!displayRows) {
      return;
    }
    const paths = tierPaths(
      displayRows.filter((row) => !row.forced),
      side,
      label,
    );
    const target = nextTierPath(paths, board.path);
    if (target) {
      goPath(target);
    }
  };

  // SIG-1093: repertoire-deviation line for the active board. The board's
  // orientation is the user side (decided); runs directly on the board tree
  // (no PGN round-trip — findDeviation walks the main-line children[0]
  // chain). Engine-independent: renders before/without any review rows.
  // When the active board IS the repertoire board the event is trivially
  // `none`, so no self-comparison special-case is needed.
  // SIG-1094: the same event drives the one-click fix button below the
  // line; the component stays presentational (button + dispatch live here).
  const repertoireTree = useStudioStore((state) =>
    userOrientation === "white"
      ? (state.boards.find((b) => b.repertoireColor === "white")?.tree ?? null)
      : (state.boards.find((b) => b.repertoireColor === "black")?.tree ?? null),
  );
  const deviationEvent: DeviationEvent | null = useMemo(() => {
    if (!repertoireTree || board.tree.children.length === 0) {
      return null;
    }
    return findDeviation({ repertoire: repertoireTree, game: board.tree, userColor: userOrientation });
  }, [repertoireTree, board.tree, userOrientation]);
  const deviationLine = useMemo(() => {
    if (!deviationEvent) {
      return null;
    }
    return deviationReviewText(locale, deviationEvent);
  }, [deviationEvent, locale]);
  const trainDeviationLine = useStudioStore((state) => state.trainDeviationLine);
  const addGapToRepertoire = useStudioStore((state) => state.addGapToRepertoire);
  const deviationAction =
    deviationEvent?.kind === "user_deviation"
      ? {
          label: tRepertoire(locale, "repertoire.deviation.trainLine"),
          onClick: () => trainDeviationLine(deviationEvent, userOrientation),
        }
      : deviationEvent?.kind === "opponent_gap"
        ? {
            label: tRepertoire(locale, "repertoire.deviation.addGap"),
            onClick: () => addGapToRepertoire(deviationEvent, userOrientation),
          }
        : null;

  // SIG-968: "Annotate game" reads the live tree for comments/NAGs (the pure
  // builder merges with user text) and resolves each fenBefore from the tree —
  // the rows own paths, never cached FENs. Undo consumes the one-level store
  // snapshot; the dialog closes on confirm either way (empty edits also mean
  // "nothing new to write", e.g. a re-annotate with identical options).
  const confirmAnnotate = () => {
    if (!displayRows) {
      return;
    }
    const active = useStudioStore.getState().active();
    const options: ReviewAnnotationOptions = {
      evals: annotateEvals,
      bestMove: annotateBestMove,
      keyMomentsOnly: annotateKeyMomentsOnly,
    };
    const edits = buildReviewAnnotations(
      locale,
      displayRows.map((row) => {
        const parent = points[row.index]?.path ?? [];
        return {
          path: row.path,
          label: row.label,
          afterPawns: row.afterPawns,
          bestPv: row.bestPv,
          playedUci: row.playedUci,
          fenBefore: getFenAt(active.tree, parent),
          comment: getNodeAt(active.tree, row.path)?.comment,
          nags: getNodeAt(active.tree, row.path)?.nags,
        };
      }),
      options,
    );
    setAnnotateOpen(false);
    annotateReview(edits);
    setStatus(tReview(locale, edits.length > 0 ? "annotate.done" : "annotate.upToDate"));
  };
  const openingName = useMemo(() => {
    if (!displayRows || !openingIndex) {
      return null;
    }
    const opening = resolveLineOpening(points.map((point) => point.fen), openingIndex);
    if (!opening?.name) {
      return null;
    }
    const name = resolveOpeningName(opening.eco, opening.name, locale);
    return opening.eco ? `${opening.eco} · ${name}` : name;
  }, [displayRows, points, locale, openingIndex]);
  // SIG-1207: both-player verdict from every reviewed row; none for a partial preview.
  const verdict = useMemo(
    () =>
      report && displayRows
        ? buildReviewVerdict(locale, {
            report,
            rows: displayRows,
            moveNotation,
            startFen: board.tree.startFen,
            partial: !rows,
          })
        : null,
    [report, displayRows, rows, locale, moveNotation, board.tree.startFen],
  );
  const lineNote = points[points.length - 1]?.path.some((index) => index !== 0) ? tReview(locale, "panel.lineNote") : null;

  // SIG-967: chart filter state lives in the component (resets on line change).
  const [sideFilter, setSideFilter] = useState<SideFilter>("both");
  const [tierGroup, setTierGroup] = useState<TierGroup>("all");

  // Reviewed-line identity: stable across cursor moves, changes on a new review.
  const lineKey = useMemo(
    () =>
      displayRows
        ? `${displayRows.length}|${displayRows[0]?.path.join(",") ?? ""}|${displayRows[displayRows.length - 1]?.path.join(",") ?? ""}`
        : "none",
    [displayRows],
  );
  const [lastLineKey, setLastLineKey] = useState(lineKey);
  if (lastLineKey !== lineKey) {
    // New reviewed line: reset filters during render (React-endorsed
    // derived-state pattern — avoids a cascading setState-in-effect).
    setLastLineKey(lineKey);
    setSideFilter("both");
    setTierGroup("all");
  }

  // Chart derivations: white-perspective eval per ply, phase separators,
  // filtered key moments joined with row data, cursor ply (null off-line).
  const series = useMemo(() => (displayRows ? evalSeries(displayRows) : []), [displayRows]);
  // SIG-1225: leading book plies are unscored; the chart shades them instead of drawing a curve.
  const bookPlies = useMemo(() => (displayRows ? bookPlyCount(displayRows) : 0), [displayRows]);
  const separators = useMemo(() => (displayRows ? phaseSeparators(displayRows) : []), [displayRows]);
  const filteredMoments = useMemo(
    () => filterKeyMoments(moments, { side: sideFilter, tierGroup }),
    [moments, sideFilter, tierGroup],
  );
  const plyPaths = useMemo(
    () => [points[0]?.path ?? [], ...(displayRows ? displayRows.map((row) => row.path) : [])],
    [points, displayRows],
  );
  const currentIndex = useMemo(() => {
    const found = plyPaths.findIndex((path) => pathsEqual(path, board.path));
    return found === -1 ? null : found;
  }, [plyPaths, board.path]);
  const chartMoments = useMemo<ReviewChartMoment[]>(
    () =>
      filteredMoments.flatMap((row) =>
        row.label == null
          ? []
          : [
              {
                path: row.path,
                san: row.san,
                side: row.side,
                label: row.label,
                moveIndex: row.index,
                value: row.afterPawns ?? 0,
                lossCp: row.lossCp,
              },
            ],
      ),
    [filteredMoments],
  );

  // Position within the filtered order; prev/next walk game order, no wrap.
  // Off-moment but on-line, anchor to the surrounding moments so Next jumps
  // forward instead of staying disabled.
  const selectedMomentIndex = useMemo(() => {
    const found = filteredMoments.findIndex((row) => pathsEqual(row.path, board.path));
    return found === -1 ? null : found;
  }, [filteredMoments, board.path]);
  // SIG-1208: one-line rows also show evals and the engine's alternative.
  const momentRows = useMemo<KeyMomentRow[]>(
    () =>
      filteredMoments.map((row) => ({
        ...row,
        bestSan: momentBestSan(points[row.index]?.fen ?? "", row.playedUci, row.bestPv),
      })),
    [filteredMoments, points],
  );
  // SIG-1209: every retryable mistake of the line, both sides, in game order.
  // Built for the whole review (not the chart filters) so "Next mistake" walks
  // all of them. Not offered mid-run: the rows are about to be replaced.
  const retryTargets = useMemo<RetryTarget[]>(
    () =>
      displayRows && !running
        ? buildRetryTargets({
            rows: displayRows,
            fens: points.map((point) => point.fen),
            parentPaths: points.map((point) => point.path),
            userSide: userOrientation === "white" ? "w" : "b",
          })
        : [],
    [displayRows, running, points, userOrientation],
  );
  const retryByPath = useMemo(
    () => new Map(retryTargets.map((target) => [target.momentPath.join("."), target])),
    [retryTargets],
  );
  const retryPaths = useMemo<ReadonlySet<string>>(() => new Set(retryByPath.keys()), [retryByPath]);
  const openRetry = (path: number[]) => {
    const target = retryByPath.get(path.join("."));
    if (target) {
      startRetry(target, retryTargets);
    }
  };
  const mistakeExercises = useStudioStore((state) => state.mistakeExercises);
  const bannerRetryTarget = useMemo(() => {
    const userTargets = retryTargets.filter((target) => !target.exercise.fromOpponent);
    if (userTargets.length === 0) {
      return null;
    }
    const dueKeys = new Set(dueExercises(mistakeExercises).map((entry) => entry.exercise.key));
    return userTargets.find((target) => dueKeys.has(target.exercise.key)) ?? userTargets[0];
  }, [retryTargets, mistakeExercises]);
  const { prevMomentIndex, nextMomentIndex } = useMemo(() => {
    if (selectedMomentIndex != null) {
      const { prev, next } = prevNextIndices(filteredMoments.length, selectedMomentIndex);
      return { prevMomentIndex: prev, nextMomentIndex: next };
    }
    if (currentIndex == null) {
      return { prevMomentIndex: null, nextMomentIndex: null };
    }
    const nextIdx = chartMoments.findIndex((moment) => moment.moveIndex + 1 > currentIndex);
    if (nextIdx === -1) {
      return {
        prevMomentIndex: filteredMoments.length > 0 ? filteredMoments.length - 1 : null,
        nextMomentIndex: null,
      };
    }
    return { prevMomentIndex: nextIdx > 0 ? nextIdx - 1 : null, nextMomentIndex: nextIdx };
  }, [selectedMomentIndex, currentIndex, filteredMoments.length, chartMoments]);

  // `[` / `]` walk the filtered moments. Guard editable targets so typing
  // in notation inputs never navigates. SIG-1413: the listener outlives the
  // Studio dock, so also require the Studio view and no modal dialog (same
  // guards as handleStudioShellKey).
  useEffect(() => {
    if (!report) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
      }
      if (event.key !== "[" && event.key !== "]") {
        return;
      }
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) {
        return;
      }
      if (useStudioStore.getState().workspaceView !== "studio") {
        return;
      }
      const target = event.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.tagName === "SELECT" ||
          target.isContentEditable)
      ) {
        return;
      }
      const index = event.key === "[" ? prevMomentIndex : nextMomentIndex;
      if (index == null) {
        return;
      }
      const moment = filteredMoments[index];
      if (moment) {
        event.preventDefault();
        goPath(moment.path);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [report, prevMomentIndex, nextMomentIndex, filteredMoments, goPath]);

  const goToMoment = (index: number | null) => {
    if (index == null) {
      return;
    }
    const moment = filteredMoments[index];
    if (moment) {
      goPath(moment.path);
    }
  };

  // SIG-968: report export. The ref wraps ReviewReportCard only so the PNG
  // snapshots the card in the active theme (no buttons in frame). Copy falls
  // back to download when clipboard image write is unavailable (same grain
  // as MenuBarFileMenu copyBoardImage); the summary is localized plain text.
  const copyReportImage = async () => {
    const element = reportRef.current;
    if (!element) {
      return;
    }
    try {
      const blob = await boardPngBlob(element);
      try {
        await copyPngToClipboard(blob);
        setStatus(tReview(locale, "share.imageCopied"));
      } catch {
        downloadPng(blob, "chess-studio-review.png");
        setStatus(tReview(locale, "share.imageDownloaded"));
      }
    } catch {
      setStatus(tReview(locale, "share.imageFailed"));
    }
  };
  const downloadReportImage = async () => {
    const element = reportRef.current;
    if (!element) {
      return;
    }
    try {
      const blob = await boardPngBlob(element);
      downloadPng(blob, "chess-studio-review.png");
      setStatus(tReview(locale, "share.imageDownloaded"));
    } catch {
      setStatus(tReview(locale, "share.imageFailed"));
    }
  };
  const copyReviewSummary = async () => {
    if (!report) {
      return;
    }
    const text = buildReviewSummary(locale, {
      report,
      moments: filteredMoments,
      moveNotation,
      startFen: board.tree.startFen,
      openingName,
      verdict,
    });
    try {
      await navigator.clipboard.writeText(text);
      setStatus(tReview(locale, "share.copied"));
    } catch {
      setStatus(tReview(locale, "share.copyFailed"));
    }
  };

  return (
    <div ref={rootRef} className="flex h-full min-h-0 flex-col bg-studio-panel text-body text-studio-fg">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-studio-border-subtle px-3 py-1">
        <span className="text-dense font-semibold">{tReview(locale, "panel.title")}</span>
        <div className="flex flex-wrap items-center justify-end gap-2">
          {running ? (
            <Button size="sm" onClick={cancel}>
              {tReview(locale, "panel.cancel")}
            </Button>
          ) : resumable ? (
            <>
              <Button size="sm" variant="primary" disabled={setupMode} onClick={resume}>
                {reviewResumeText(locale, { done: partialDone, total: partialTotal })}
              </Button>
              <Button size="sm" variant="secondary" disabled={setupMode || points.length < 2} onClick={start}>
                {tReview(locale, "panel.reviewAgain")}
              </Button>
            </>
          ) : (
            <>
              <Segmented
                compact
                ariaLabel={tReview(locale, "panel.depthGroup")}
                disabled={running}
                value={preset}
                onChange={setPreset}
                options={PRESET_IDS.map((id) => ({
                  value: id,
                  label: presetLabel(locale, id),
                  title: reviewPresetOption(locale, id, REVIEW_PRESETS[id].depth),
                }))}
              />
              <Button size="sm" variant="primary" disabled={setupMode || points.length < 2} onClick={start}>
                {rows ? tReview(locale, "panel.reviewAgain") : tReview(locale, "panel.reviewGame")}
              </Button>
            </>
          )}
          <div className="relative">
            <IconButton
              size="sm"
              label={tReview(locale, "panel.actions")}
              aria-haspopup="menu"
              aria-expanded={actionsOpen}
              onClick={() => setActionsOpen((open) => !open)}
            >
              <MoreHorizontal size={15} aria-hidden />
            </IconButton>
            {actionsOpen ? (
              <>
                <button
                  type="button"
                  tabIndex={-1}
                  className="fixed inset-0 z-10 cursor-default"
                  aria-label={tReview(locale, "panel.actions")}
                  onClick={() => setActionsOpen(false)}
                />
                <MenuSurface
                  label={tReview(locale, "panel.actions")}
                  onClose={() => setActionsOpen(false)}
                  className="absolute right-0 top-7 z-20 w-64"
                >
                  <div role="group" aria-label={tReview(locale, "panel.depthGroup")}>
                    {PRESET_IDS.map((id) => (
                      <MenuItem
                        key={id}
                        radio
                        checked={preset === id}
                        disabled={running}
                        label={reviewPresetOption(locale, id, REVIEW_PRESETS[id].depth)}
                        onClick={() => {
                          setPreset(id);
                          setActionsOpen(false);
                        }}
                      />
                    ))}
                  </div>
                  <MenuDivider />
                  <MenuItem
                    label={tReview(locale, "annotate.title")}
                    disabled={!report}
                    onClick={() => {
                      setActionsOpen(false);
                      setAnnotateOpen(true);
                    }}
                  />
                  <MenuItem
                    label={tReview(locale, "annotate.undo")}
                    disabled={!board.reviewAnnotateUndo}
                    onClick={() => {
                      setActionsOpen(false);
                      undoReviewAnnotations();
                      setStatus(tReview(locale, "annotate.undone"));
                    }}
                  />
                  <MenuDivider />
                  <MenuItem
                    label={tReview(locale, "share.copyImage")}
                    // SIG-1209: the retry card replaces the summary inside reportRef,
                    // so the PNG would capture it; export waits for the retry to end.
                    disabled={!report || retryHere}
                    onClick={() => {
                      setActionsOpen(false);
                      void copyReportImage();
                    }}
                  />
                  <MenuItem
                    label={tReview(locale, "share.downloadImage")}
                    // SIG-1209: the retry card replaces the summary inside reportRef,
                    // so the PNG would capture it; export waits for the retry to end.
                    disabled={!report || retryHere}
                    onClick={() => {
                      setActionsOpen(false);
                      void downloadReportImage();
                    }}
                  />
                  <MenuItem
                    label={tReview(locale, "share.copySummary")}
                    disabled={!report}
                    onClick={() => {
                      setActionsOpen(false);
                      void copyReviewSummary();
                    }}
                  />
                </MenuSurface>
              </>
            ) : null}
          </div>
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-auto">
        {points.length < 2 ? (
          <p className="px-3 py-4 text-dense text-studio-faint">{tReview(locale, "panel.empty")}</p>
        ) : null}
        {points.length >= 2 && !displayRows && !running && !failed && !cancelled ? (
          <p className="px-3 py-3 text-dense text-studio-muted">{tReview(locale, "panel.emptyIdle")}</p>
        ) : null}
        {setupMode ? <p className="px-3 py-2 text-caption text-studio-warning-fg">{tReview(locale, "panel.pausedSetup")}</p> : null}
        {/* SIG-969: single persistent polite node — coarse ~10% progress plus
            fresh-completion. Never unmounted so SR never loses an announcement.
            Failed/cancelled announce via their visible role="status" nodes. */}
        <span className="sr-only" aria-live="polite">
          {liveMessage}
        </span>
        {running && !setupMode ? (
          <div className="px-3 py-3 text-dense text-studio-muted">
            <div className="mb-1 flex items-center justify-between gap-2">
              <span>
                {reviewProgressText(locale, { depth: REVIEW_PRESETS[preset].depth, done: progress.done, total: progress.total })}
              </span>
              <span className="text-caption text-studio-faint">
                {(() => {
                  const remaining = estimateRemainingMs(progress, etaNow);
                  return remaining == null ? tReview(locale, "panel.estimating") : formatReviewEta(locale, remaining);
                })()}
              </span>
            </div>
            <div
              role="progressbar"
              aria-label={tReview(locale, "panel.progressLabel")}
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              aria-valuetext={reviewProgressText(locale, {
                depth: REVIEW_PRESETS[preset].depth,
                done: progress.done,
                total: progress.total,
              })}
              className="h-1.5 overflow-hidden rounded-full bg-studio-border-subtle"
            >
              <div
                className="h-full bg-studio-accent"
                style={{ width: `${progress.total > 0 ? (progress.done / progress.total) * 100 : 0}%` }}
              />
            </div>
          </div>
        ) : null}
        {failed && !running ? (
          <p role="status" className="px-3 py-3 text-dense text-studio-warning-fg">
            {reviewFailedText(locale, { done: progress.done, total: progress.total })}
          </p>
        ) : null}
        {cancelled && !running && !rows ? (
          <p role="status" className="px-3 py-3 text-dense text-studio-muted">
            {reviewCancelledText(locale, { done: progress.done, total: progress.total })}
          </p>
        ) : null}
        {deviationLine ? <DeviationLine text={deviationLine} /> : null}
        {deviationAction ? (
          <DeviationAction label={deviationAction.label} onClick={deviationAction.onClick} />
        ) : null}
        {report ? (
          <>
            {cached ? (
              <p className="px-3 pt-1 text-caption text-studio-faint">{tReview(locale, "panel.savedReview")}</p>
            ) : null}
            {bookUnavailable ? (
              <p role="status" className="px-3 pt-1 text-caption text-studio-faint" data-book-unavailable>
                {tReview(locale, "panel.bookUnavailable")}
              </p>
            ) : null}
            {!rows && previewRows ? (
              <p className="px-3 pt-1 text-caption text-studio-faint">{tReview(locale, "panel.partialNote")}</p>
            ) : null}
            <div ref={reportRef} className="bg-studio-panel">
              {retryHere ? (
                <RetryCard locale={locale} moveNotation={moveNotation} startFen={board.tree.startFen} />
              ) : (
                <ReportSummary
                  report={report}
                  locale={locale}
                  openingName={openingName}
                  lineNote={lineNote}
                  verdict={verdict}
                  compact={compactCard}
                  onSelectTier={selectTier}
                  time={timeView}
                />
              )}
              <div className="border-b border-studio-border-subtle px-3 py-2">
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="text-caption uppercase tracking-wide text-studio-faint">{tReview(locale, "chart.title")}</span>
                  {timeReport ? (
                    <div
                      role="group"
                      aria-label={tReview(locale, "chart.modeGroup")}
                      data-chart-mode-toggle
                      data-export-ignore
                      className="inline-flex overflow-hidden rounded-md border border-studio-border-strong text-caption"
                    >
                      {(["eval", "time"] as const).map((mode) => (
                        <button
                          key={mode}
                          type="button"
                          data-mode={mode}
                          aria-pressed={activeChartMode === mode}
                          onClick={() => setChartMode(mode)}
                          className={`h-5 px-2 focus-visible:outline-2 focus-visible:outline-studio-accent ${
                            activeChartMode === mode ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"
                          }`}
                        >
                          {tReview(locale, mode === "eval" ? "chart.modeEval" : "chart.modeTime")}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
                <ReviewEvalChart
                  mode={activeChartMode}
                  timeBars={timeBars}
                  timeAriaLabel={tReview(locale, "chart.timeAriaLabel")}
                  series={series}
                  bookPlies={bookPlies}
                  plyPaths={plyPaths}
                  moments={chartMoments}
                  separators={separators}
                  currentIndex={currentIndex}
                  moveNotation={moveNotation}
                  locale={locale}
                  ariaLabel={`${tReview(locale, "chart.ariaLabel")} — ${chartSummary(locale, {
                    plies: series.length,
                    moments: chartMoments.length,
                  })}`}
                  emptyText={tReview(locale, "chart.empty")}
                  onSelect={goPath}
                />
                <div data-export-ignore className="mt-2 flex flex-wrap items-center gap-2">
                  <label className="flex items-center gap-1 text-caption text-studio-muted">
                    <span>{tReview(locale, "filter.side")}</span>
                    <select
                      value={sideFilter}
                      onChange={(event) => setSideFilter(event.target.value as SideFilter)}
                      className="h-6 rounded-md border border-studio-border-strong bg-studio-panel px-1 text-caption text-studio-fg"
                    >
                      <option value="both">{tReview(locale, "filter.sideBoth")}</option>
                      <option value="w">{tReview(locale, "filter.sideWhite")}</option>
                      <option value="b">{tReview(locale, "filter.sideBlack")}</option>
                    </select>
                  </label>
                  <label className="flex items-center gap-1 text-caption text-studio-muted">
                    <span>{tReview(locale, "filter.tierGroup")}</span>
                    <select
                      value={tierGroup}
                      onChange={(event) => setTierGroup(event.target.value as TierGroup)}
                      className="h-6 rounded-md border border-studio-border-strong bg-studio-panel px-1 text-caption text-studio-fg"
                    >
                      <option value="all">{tReview(locale, "filter.tierAll")}</option>
                      <option value="brilliant">{tReview(locale, "filter.tierBrilliant")}</option>
                      <option value="mistakes">{tReview(locale, "filter.tierMistakes")}</option>
                      <option value="misses">{tReview(locale, "filter.tierMisses")}</option>
                      <option value="blunders">{tReview(locale, "filter.tierBlunders")}</option>
                    </select>
                  </label>
                  <span className="ml-auto flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={prevMomentIndex == null}
                      title={momentNavHint(locale, "prev")}
                      onClick={() => goToMoment(prevMomentIndex)}
                    >
                      {tReview(locale, "moments.prev")}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={nextMomentIndex == null}
                      title={momentNavHint(locale, "next")}
                      onClick={() => goToMoment(nextMomentIndex)}
                    >
                      {tReview(locale, "moments.next")}
                    </Button>
                  </span>
                </div>
              </div>
              <KeyMomentsList
                moments={momentRows}
                moveNotation={moveNotation}
                locale={locale}
                onSelectMoment={goPath}
                onRetry={openRetry}
                retryPaths={retryPaths}
                retryActive={retryHere}
                explanation={
                  selected && selectedContext && selectedMomentIndex != null && !running && !retryHere ? (
                    <WhyBody
                      key={selected.path.join(".")}
                      row={selected}
                      startFen={board.tree.startFen}
                      fenBefore={selectedContext.fenBefore}
                      fenAfter={selectedContext.fenAfter}
                      previous={selectedContext.previous}
                      locale={locale}
                      moveNotation={moveNotation}
                      onPlayLine={playLine}
                      onRetry={retryByPath.has(selected.path.join(".")) ? () => openRetry(selected.path) : undefined}
                    />
                  ) : null
                }
                selectedPath={board.path}
                hasUnfilteredMoments={moments.length > 0}
                startFen={board.tree.startFen}
              />
            </div>
            {/* SIG-1206: after the key moments (so the first moment stays above
                the fold) and outside reportRef (so it never lands in the PNG). */}
            {trainBanner ? (
              <TrainMistakesBanner
                banner={trainBanner}
                locale={locale}
                onStartRetry={bannerRetryTarget && !retryHere ? () => startRetry(bannerRetryTarget, retryTargets) : undefined}
              />
            ) : null}
            {selected && selectedContext && selectedMomentIndex == null && !running && !retryHere ? (
              <WhyBlock
                key={selected.path.join(".")}
                row={selected}
                startFen={board.tree.startFen}
                fenBefore={selectedContext.fenBefore}
                fenAfter={selectedContext.fenAfter}
                previous={selectedContext.previous}
                locale={locale}
                moveNotation={moveNotation}
                onPlayLine={playLine}
              />
            ) : null}
            <ReportDetails report={report} locale={locale} />
          </>
        ) : null}
      </div>
      {annotateOpen ? (
        <Dialog
          title={tReview(locale, "annotate.title")}
          onClose={() => setAnnotateOpen(false)}
          footer={<Button onClick={confirmAnnotate}>{tReview(locale, "annotate.confirm")}</Button>}
        >
          <div className="flex flex-col gap-1.5">
            {(
              [
                ["evals", annotateEvals, setAnnotateEvals],
                ["bestMove", annotateBestMove, setAnnotateBestMove],
                ["keyMomentsOnly", annotateKeyMomentsOnly, setAnnotateKeyMomentsOnly],
              ] as const
            ).map(([key, checked, setChecked]) => (
              <label key={key} className="flex cursor-pointer items-center gap-2 text-dense text-studio-fg">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => setChecked(!checked)}
                  className="h-4 w-4 accent-studio-accent"
                />
                {tReview(locale, `annotate.${key}`)}
              </label>
            ))}
          </div>
        </Dialog>
      ) : null}
    </div>
  );
}
