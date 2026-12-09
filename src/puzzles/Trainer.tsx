"use client";

import { useEffect, useMemo } from "react";
import { useSearchParams } from "next/navigation";
import Link from "next/link";
import { SiteHeader as CourseChrome } from "@/src/site/SiteHeader";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { tMistakes } from "@/src/i18n/mistakes-strings";
import { tPuzzle } from "@/src/i18n/puzzle-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { PuzzleBoard } from "./PuzzleBoard";
import { MistakesFilterPill, PuzzlePanel, formatMistakeFilterLabel } from "./PuzzlePanel";
import { parseDifficulty, type Difficulty } from "./difficulty";
import { hintAvailableForMode, isPuzzleMode, isPuzzleTheme } from "./engine";
import { parseMistakeFilter } from "./mistake-puzzle";
import {
  hasOpenDialog,
  isEditableTarget,
  isInteractiveTarget,
  resolveTrainerKeyAction,
} from "./trainer-keyboard";
import type { PuzzleMode, PuzzleTheme } from "./types";
import { usePuzzleFeedback } from "./use-puzzle-feedback";
import { usePuzzleScoring } from "./use-puzzle-scoring";
import { usePuzzleSession } from "./use-puzzle-session";

export function PuzzleTrainer() {
  useHydrateLocalSettingsOnce();
  const params = useSearchParams();
  const modeParam = params.get("mode") ?? "";
  const themeParam = params.get("theme") ?? "";
  const mode: PuzzleMode = isPuzzleMode(modeParam) ? modeParam : "rated";
  const theme: PuzzleTheme | null = modeParam === "daily" || !isPuzzleTheme(themeParam) ? null : themeParam;

  // SIG-1256: a difficulty only applies to rated sessions; invalid means none.
  const difficulty: Difficulty | null = mode === "rated" ? parseDifficulty(params.get("difficulty")) : null;

  // SIG-1307: optional label/phase filter, mistakes mode only; invalid ignored.
  const labelParam = params.get("label");
  const phaseParam = params.get("phase");
  const mistakeFilter = useMemo(
    () => (mode === "mistakes" ? parseMistakeFilter(labelParam, phaseParam) : {}),
    [mode, labelParam, phaseParam],
  );

  const locale = usePreferencesStore((state) => state.locale);
  const boardTheme = useStudioStore((state) => state.settings.boardTheme);
  const pieceSet = useStudioStore((state) => state.settings.pieceSet);
  const showCoordinates = useStudioStore((state) => state.settings.showCoordinates);
  const puzzleSound = useStudioStore((state) => state.settings.puzzleSound);
  const togglePuzzleSound = useStudioStore((state) => state.togglePuzzleSound);

  const filterText = mode === "mistakes" ? formatMistakeFilterLabel(locale, mistakeFilter) : "";

  const scoring = usePuzzleScoring(mode, difficulty !== null);
  const session = usePuzzleSession({ mode, theme, difficulty, mistakeFilter, sound: puzzleSound, scoring });
  const feedback = usePuzzleFeedback({ mode, session, locale, chosenTheme: theme });

  const {
    puzzle,
    fen,
    loadError,
    caughtUp,
    exhausted,
    summaryVisible,
    sessionStart,
    status,
    userTurn,
    canScrub,
    setHintLevel,
    nextPuzzle,
    stepView,
  } = session;
  const { continueLabel } = feedback;
  const ready = Boolean(scoring.progress && puzzle && fen && !loadError && !caughtUp && !exhausted);
  const canContinue = ready && status !== "playing" && !summaryVisible && Boolean(continueLabel);
  // SIG-1759: the `h` shortcut follows the same rule as the Hint button.
  const canPlayHint = ready && userTurn && !summaryVisible && hintAvailableForMode(mode);
  const canScrubMoves = ready && canScrub;

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      const action = resolveTrainerKeyAction({
        key: event.key,
        ctrlKey: event.ctrlKey,
        metaKey: event.metaKey,
        altKey: event.altKey,
        shiftKey: event.shiftKey,
        defaultPrevented: event.defaultPrevented,
        inEditable: isEditableTarget(event.target),
        inInteractive: isInteractiveTarget(event.target),
        dialogOpen: hasOpenDialog(document),
        userTurn: canPlayHint,
        canContinue,
        canScrub: canScrubMoves,
      });
      if (!action) {
        return;
      }
      event.preventDefault();
      if (action === "hint") {
        setHintLevel((current) => Math.min(2, current + 1));
      } else if (action === "continue") {
        nextPuzzle();
      } else if (action === "scrub-back") {
        stepView(-1);
      } else if (action === "scrub-forward") {
        stepView(1);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [canPlayHint, canContinue, canScrubMoves, setHintLevel, nextPuzzle, stepView]);

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-studio-bg">
      <CourseChrome />
      {session.loadError ? (
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 px-6 py-10 text-body text-studio-warning-fg outline-none">
          <h1 className="sr-only">{tPuzzle(locale, "puzzle.dashboard.heading")}</h1>
          {tPuzzle(locale, "puzzle.trainer.loadError")}
        </main>
      ) : mode === "mistakes" && session.caughtUp && session.attempts.length === 0 && scoring.progress ? (
        // SIG-1097: empty queue renders the caught-up state, not the spinner.
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 outline-none">
          {filterText ? (
            <div className="mb-3">
              <MistakesFilterPill locale={locale} filterText={filterText} />
            </div>
          ) : null}
          <h1 className="text-2xl font-semibold text-studio-fg">
            {tMistakes(locale, "mistakes.trainer.caughtUp.title")}
          </h1>
          <p className="mt-2 text-body text-studio-muted">
            {session.nextDue
              ? tMistakes(locale, "mistakes.trainer.caughtUp.nextDue", { date: session.nextDue })
              : tMistakes(locale, "mistakes.trainer.caughtUp.body")}
          </p>
          <Link href="/puzzles" className="mt-4 inline-flex min-h-6 items-center text-body text-studio-accent-text">
            {tMistakes(locale, "mistakes.trainer.caughtUp.back")}
          </Link>
        </main>
      ) : session.exhausted && session.attempts.length === 0 && scoring.progress ? (
        // SIG-1179: every puzzle in the widened pool is seen — show the empty
        // state instead of re-serving a seen puzzle.
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto w-full max-w-5xl flex-1 px-4 py-10 outline-none">
          <h1 className="text-2xl font-semibold text-studio-fg">
            {tPuzzle(locale, "puzzle.trainer.exhausted.title")}
          </h1>
          <p className="mt-2 text-body text-studio-muted">
            {tPuzzle(locale, "puzzle.trainer.exhausted.body")}
          </p>
          <Link href="/puzzles" className="mt-4 inline-flex min-h-6 items-center text-body text-studio-accent-text">
            {tPuzzle(locale, "puzzle.trainer.exhausted.back")}
          </Link>
        </main>
      ) : !scoring.progress || !session.puzzle || !session.fen ? (
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex-1 px-6 py-10 text-body text-studio-muted outline-none" role="status">
          <h1 className="sr-only">{tPuzzle(locale, "puzzle.dashboard.heading")}</h1>
          {tPuzzle(locale, "puzzle.trainer.loading")}
        </main>
      ) : (
        // SIG-1248: on lg+ this region is a size container; the board is
        // min(available height, available width - panel - gap, 880px) and the
        // panel takes exactly that height. Below lg the layout stays stacked.
        <main id={MAIN_CONTENT_ID} tabIndex={-1} className="flex min-h-0 w-full flex-1 flex-col px-4 py-3 outline-none lg:items-center lg:justify-center lg:px-8 lg:py-6 lg:[container-type:size]">
        {/* SIG-1745 review: PuzzlePanel's h1 is replaced by SessionSummary
            (h2-headed) in the summary state, so supply the page h1 there —
            and only there, so the playing state keeps exactly one h1. */}
        {summaryVisible && sessionStart ? (
          <h1 className="sr-only">{tPuzzle(locale, "puzzle.dashboard.heading")}</h1>
        ) : null}
        <div className="grid min-h-0 w-full flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3 lg:h-[var(--board)] lg:w-auto lg:flex-none lg:grid-cols-[var(--board)_24rem] lg:grid-rows-1 lg:gap-6 lg:[--board:min(100cqh,calc(100cqw_-_25.5rem),880px)]">
          <PuzzleBoard
            session={session}
            feedback={feedback}
            boardTheme={boardTheme}
            pieceSet={pieceSet}
            showCoordinates={showCoordinates}
            locale={locale}
          />
          <PuzzlePanel
            mode={mode}
            theme={theme}
            difficulty={difficulty}
            mistakeFilter={mistakeFilter}
            session={session}
            feedback={feedback}
            locale={locale}
            sound={puzzleSound}
            onToggleSound={togglePuzzleSound}
          />
        </div>
        </main>
      )}
      {/* SIG-1743: the shared site footer closes the trainer shell too;
          hidden below lg in this h-dvh shell so phones keep the board. */}
      <SiteFooter hideBelowLg />
    </div>
  );
}
