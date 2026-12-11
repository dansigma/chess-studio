"use client";

// SIG-1779: trainer layout shown while an exercise loads, so /puzzles/play
// paints the real board/panel geometry from the first frame instead of a
// blank screen followed by a layout jump. The <main> and grid classes are
// copied verbatim from the ready branch of Trainer.tsx (and the board/panel
// shells from PuzzleBoard/PuzzlePanel), so the skeleton occupies exactly the
// space the loaded trainer will fill.
import { useEffect, useState } from "react";
import { boardSquareStyles, type BoardTheme } from "@/src/chess/board-themes";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPuzzle } from "@/src/i18n/puzzle-strings";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { usePreferencesStore } from "@/src/store/preferences-store";

/** After this long the placeholder panel notes the load is taking a while. */
export const TRAINER_SKELETON_SLOW_LOADING_MS = 3000;

const SQUARES = Array.from({ length: 64 }, (_, index) => index);

export function TrainerSkeleton({
  locale: localeProp,
  boardTheme,
}: {
  locale?: SiteLocale;
  boardTheme?: BoardTheme;
} = {}) {
  // SIG-1779: without a locale prop (the Suspense fallback) read the small
  // preferences store, like SiteHeader/SiteFooter — never the Studio store,
  // so the fallback does not pull the Studio store into the preload shell.
  const storedLocale = usePreferencesStore((state) => state.locale);
  const locale = localeProp ?? storedLocale;
  const [slowLoading, setSlowLoading] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setSlowLoading(true), TRAINER_SKELETON_SLOW_LOADING_MS);
    return () => clearTimeout(timer);
  }, []);

  // Neutral fallback palette when no theme is known yet (Suspense fallback):
  // the default studio theme colours, without importing the Studio store.
  const styles = boardSquareStyles(boardTheme ?? "studio");

  return (
    <main
      id={MAIN_CONTENT_ID}
      tabIndex={-1}
      className="flex min-h-0 w-full flex-1 flex-col px-4 py-3 outline-none lg:items-center lg:justify-center lg:px-8 lg:py-6 lg:[container-type:size]"
      role="status"
      data-testid="trainer-skeleton"
    >
      <h1 className="sr-only">{tPuzzle(locale, "puzzle.dashboard.heading")}</h1>
      <span className="sr-only">{tPuzzle(locale, "puzzle.trainer.loading")}</span>
      <div className="grid min-h-0 w-full flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3 lg:h-[var(--board)] lg:w-auto lg:flex-none lg:grid-cols-[var(--board)_24rem] lg:grid-rows-1 lg:gap-6 lg:[--board:min(100cqh,calc(100cqw_-_25.5rem),880px)]">
        <div
          className="flex h-full min-h-0 w-full items-center justify-center [container-type:size]"
          aria-hidden="true"
          data-testid="trainer-skeleton-board"
        >
          <div className="relative size-[min(100cqw,100cqh,520px)] lg:size-[min(100cqw,100cqh)] overflow-hidden rounded-lg shadow-[0_6px_20px_rgb(0_0_0/0.28)] ring-1 ring-studio-border-strong">
            <div className="grid h-full w-full grid-cols-8 grid-rows-8">
              {SQUARES.map((index) => {
                const row = Math.floor(index / 8);
                const col = index % 8;
                return (
                  <div
                    key={index}
                    data-testid="trainer-skeleton-square"
                    style={(row + col) % 2 === 0 ? styles.light : styles.dark}
                  />
                );
              })}
            </div>
          </div>
        </div>
        <section
          className="flex max-h-[min(48dvh,420px)] min-h-40 flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome lg:h-full lg:max-h-none lg:min-h-0"
          data-testid="trainer-skeleton-panel"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 px-4 py-3">
            <div className="h-5 w-36 rounded motion-safe:animate-pulse bg-studio-hover" aria-hidden="true" />
            <div className="h-5 w-20 rounded motion-safe:animate-pulse bg-studio-hover" aria-hidden="true" />
          </div>
          <div className="min-h-0 flex-1 space-y-4 overflow-hidden px-4 pb-4">
            <div className="h-12 rounded motion-safe:animate-pulse bg-studio-hover" aria-hidden="true" />
            <div className="h-3 w-3/4 rounded motion-safe:animate-pulse bg-studio-hover" aria-hidden="true" />
            <div className="space-y-2 rounded-xl bg-studio-hover px-4 py-3">
              <div className="h-4 w-2/3 rounded motion-safe:animate-pulse bg-studio-chrome" aria-hidden="true" />
              <div className="h-4 w-1/2 rounded motion-safe:animate-pulse bg-studio-chrome" aria-hidden="true" />
              {/* Reserved line: the slow-load note appears here after 3s
                  without resizing the panel (or shifting the board). */}
              <p className="min-h-4 text-caption leading-4 text-studio-muted" data-testid="trainer-skeleton-slow-note">
                {slowLoading ? tPuzzle(locale, "puzzle.trainer.slowLoading") : null}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 flex-col gap-2 border-t border-studio-border p-3">
            <div className="h-9 rounded-lg motion-safe:animate-pulse bg-studio-hover" aria-hidden="true" />
            <div className="h-8 rounded-lg motion-safe:animate-pulse bg-studio-hover" aria-hidden="true" />
          </div>
        </section>
      </div>
    </main>
  );
}
