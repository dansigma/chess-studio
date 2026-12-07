"use client";

import type { ReactNode } from "react";
import type { SiteLocale } from "@/src/i18n/locale";
import { LessonVideoPanel, VIDEO_COLLAPSED_KEY, type LessonVideo } from "./LessonVideoPanel";

export { VIDEO_COLLAPSED_KEY };

/**
 * Board on the left, panel on the right (stacked below the board on phones).
 * The panel holds the line and chapter videos in a collapsible block (state remembered)
 * and then the line content.
 *
 * Below `lg` the panel is capped (`max-lg:max-h-[45dvh]`) so only its body
 * scrolls; the optional `footer` (the lesson/review action row) sits after the
 * scrolling body, so its buttons stay above the fold on short screens.
 *
 * SIG-1698: the optional `boardControls` (move bar, flip, shortcuts) sit
 * centered right below the board; the board shrinks to leave room for them.
 * On phones (< sm) their buttons are `size-9` with 16px icons.
 */
export function StudyLayout({
  locale,
  board,
  boardControls,
  controls,
  videoUrl,
  videoTitle,
  videos,
  watched,
  onWatched,
  footer,
  children,
}: {
  locale: SiteLocale;
  board: ReactNode;
  /** SIG-1698: the row centered right under the board (move bar + board tools). */
  boardControls?: ReactNode;
  /** The panel header (e.g. the step counter); omitted → no header row. */
  controls?: ReactNode;
  videoUrl: string | undefined;
  videoTitle: string;
  /** SIG-1642: line + chapter videos; when absent the chapter video above is used. */
  videos?: LessonVideo[];
  watched?: Readonly<Record<string, { percent: number } | undefined>>;
  onWatched?: (id: string, percent: number) => void;
  footer?: ReactNode;
  children: ReactNode;
}) {
  const lessonVideos: LessonVideo[] = videos ?? [
    { id: "chapter", url: videoUrl, title: videoTitle, heading: "course.lesson.video.heading" },
  ];
  return (
    <div className="mx-auto grid min-h-0 w-full max-w-5xl flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3 overflow-y-auto px-4 py-3 lg:grid-cols-[minmax(0,520px)_minmax(0,1fr)] lg:grid-rows-1 lg:gap-6 lg:overflow-visible lg:py-6">
      <div className="flex h-full min-h-0 w-full flex-col items-center justify-center gap-2 [container-type:size]">
        <div
          className={`${
            boardControls ? "size-[min(100cqw,calc(100cqh-3rem),520px)]" : "size-[min(100cqw,100cqh,520px)]"
          } shrink-0 overflow-hidden rounded-lg shadow-[0_6px_20px_rgb(0_0_0/0.28)] ring-1 ring-studio-border-strong`}
        >
          {board}
        </div>
        {boardControls ? (
          <div
            data-board-controls=""
            className="flex h-10 max-w-full shrink-0 select-none items-center justify-center max-sm:[&_button]:size-9 max-sm:[&_svg]:size-4"
          >
            {boardControls}
          </div>
        ) : null}
      </div>
      <section className="flex min-h-36 max-lg:max-h-[45dvh] flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome lg:max-h-[calc(100dvh-8rem)] lg:min-h-0 lg:self-start">
        {controls ? (
          <div data-panel-header="" className="flex min-h-9 shrink-0 items-center border-b border-studio-border px-1.5 py-1">
            {controls}
          </div>
        ) : null}
        <div className="min-h-0 flex-1 overflow-y-auto">
          <LessonVideoPanel locale={locale} videos={lessonVideos} watched={watched} onWatched={onWatched} />
          {children}
        </div>
        {footer ? (
          <div className="shrink-0 border-t border-studio-border p-3">
            {footer}
          </div>
        ) : null}
      </section>
    </div>
  );
}
