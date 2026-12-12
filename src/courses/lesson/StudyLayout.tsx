"use client";

import { useRef, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { ResizeHandle } from "@/src/studio/ui/ResizeHandle";
import { LessonVideoPanel, VIDEO_COLLAPSED_KEY, type LessonVideo } from "./LessonVideoPanel";
import { useStoredNumber } from "./stored-width";
import { useStoredBoardSize } from "./lesson-display";

export { VIDEO_COLLAPSED_KEY };

/** SIG-1704: where the chosen study-panel width is remembered on this device. */
export const STUDY_PANEL_WIDTH_KEY = "courses.studyPanelWidth";
export const STUDY_PANEL_MIN_WIDTH = 340;
export const STUDY_PANEL_MAX_WIDTH = 620;
/** SIG-1699 `lg` panel width; also the pre-hydration/SSR width. */
export const STUDY_PANEL_DEFAULT_WIDTH = 420;
/**
 * SIG-1787: width of the `xl+` chapter-sidebar column (the grid track below
 * repeats the literal). The column only appears from `xl` (1280px): at plain
 * `lg` widths a 220px sidebar beside the reading panel would squeeze the
 * board, so narrower windows reach the same list through the phone drawer.
 */
export const STUDY_SIDEBAR_WIDTH = 220;

export function clampStudyPanelWidth(width: number): number {
  if (!Number.isFinite(width)) {
    return STUDY_PANEL_DEFAULT_WIDTH;
  }
  return Math.max(STUDY_PANEL_MIN_WIDTH, Math.min(Math.round(width), STUDY_PANEL_MAX_WIDTH));
}

/**
 * SIG-1699's panel width for the current viewport (420px, 460px at `xl`,
 * 520px at `2xl`) — the width used until the student drags the divider, and
 * the width a double-click resets to.
 */
export function studyPanelDefaultWidth(): number {
  if (typeof window === "undefined") {
    return STUDY_PANEL_DEFAULT_WIDTH;
  }
  if (window.innerWidth >= 1536) {
    return 520;
  }
  if (window.innerWidth >= 1280) {
    return 460;
  }
  return STUDY_PANEL_DEFAULT_WIDTH;
}

/**
 * Board on the left, panel on the right (stacked below the board on phones).
 * The panel holds the line and chapter videos in a collapsible block (state remembered)
 * and then the line content.
 *
 * SIG-1699: the board is the main element. The layout fills the h-dvh shell
 * (up to 1480px wide); on `lg+` the board track is `1fr` and the panel a
 * reading column (420px, 460px at `xl`, 520px at `2xl`), both top-aligned.
 * The board takes `min(100cqw, 100cqh − nav row, 780px)` of its column and
 * never scrolls; only the panel body does. On phones the board is
 * `min(100vw − 24px, 46dvh)` and the panel takes the remaining height.
 *
 * SIG-1704: on `lg+` the student can drag the divider between the board and
 * the panel (or use its arrow keys) to set the panel width between 340px and
 * 620px; the `1fr` board track — and the board, sized from it with container
 * queries — follows. The chosen width is remembered in localStorage; before
 * the student drags (and after a double-click reset) the SIG-1699
 * viewport-based width above applies. Below `lg` the divider is hidden and
 * the stacked layout is unchanged.
 *
 * Below `lg` the panel is capped (`max-lg:max-h-[45dvh]`) so only its body
 * scrolls; the optional `footer` (the lesson/review action row) sits after the
 * scrolling body, so its buttons stay above the fold on short screens.
 *
 * SIG-1698: the optional `boardControls` (move bar, flip, shortcuts) sit
 * centered right below the board; the board shrinks to leave room for them.
 * On phones (< sm) their buttons are `size-9` with 16px icons.
 *
 * SIG-1700: the optional `pinned` block sits between the panel header and
 * the scrolling body, outside the scroll, so it never leaves view.
 * SIG-1720: the pinned wrapper clips and lets the pinned root scroll only
 * its comments area, so a guidance line rendered outside that area stays
 * fully visible on phones without scrolling inside the pinned block.
 *
 * SIG-1799: a stored preferred board size (the display controls' slider,
 * `lesson-display`) caps the board through `--study-board-size` on `lg+`
 * only — the `min(100cqw, 100cqh − nav, var)` keeps the board square and
 * inside the available space, so a narrow window, a wider panel or a
 * future sidebar clamps the shown board without overwriting the stored
 * preference. Automatic (nothing stored) keeps the 780px cap.
 *
 * SIG-1787: the optional `sidebar` slot is the chapter list. While rendered
 * and not collapsed it adds a 220px `xl+` column before the board (the board
 * track is `1fr`, so the board — sized from its own column with container
 * queries — gives way instead of the stored panel/board preferences being
 * rewritten). Below `xl` the wrapper stays hidden and the lesson reaches
 * the same content through its drawer button, keeping `lg` boards usable.
 */
export function StudyLayout({
  locale,
  board,
  boardControls,
  controls,
  pinned,
  videoUrl,
  videoTitle,
  videos,
  watched,
  onWatched,
  footer,
  sidebar,
  sidebarCollapsed = false,
  children,
}: {
  locale: SiteLocale;
  board: ReactNode;
  /**
   * SIG-1787: the chapter sidebar, rendered as the first `xl+` column while
   * present and not collapsed (hidden below `xl`, where the drawer is used).
   */
  sidebar?: ReactNode;
  sidebarCollapsed?: boolean;
  /** SIG-1698: the row centered right under the board (move bar + board tools). */
  boardControls?: ReactNode;
  /** The panel header (e.g. the step counter); omitted → no header row. */
  controls?: ReactNode;
  /** SIG-1700: fixed block under the header, outside the scrolling body. */
  pinned?: ReactNode;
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
  const panelRef = useRef<HTMLElement | null>(null);
  // SIG-1704 (the stored-flag pattern): the remembered width, read through
  // `useSyncExternalStore` so the server render (the default) hydrates
  // without a mismatch and broken/unavailable storage just falls back.
  const [storedPanelWidth, setStoredPanelWidth, clearStoredPanelWidth] = useStoredNumber(
    STUDY_PANEL_WIDTH_KEY,
    clampStudyPanelWidth,
  );
  // Until the student chooses a width, follow the SIG-1699 breakpoints if
  // the window itself is resized across them.
  const viewportDefaultWidth = useSyncExternalStore(
    (notify) => {
      window.addEventListener("resize", notify);
      window.addEventListener("orientationchange", notify);
      return () => {
        window.removeEventListener("resize", notify);
        window.removeEventListener("orientationchange", notify);
      };
    },
    () => studyPanelDefaultWidth(),
    () => STUDY_PANEL_DEFAULT_WIDTH,
  );
  const panelWidth = storedPanelWidth ?? viewportDefaultWidth;
  // SIG-1799: the preferred desktop board size (`null` = automatic). The
  // `--study-board-size` cap below only applies on `lg+`; the phone size
  // and the stored preference both survive narrow-window rotations.
  const [storedBoardSize] = useStoredBoardSize();

  const handlePanelResize = (width: number) => {
    setStoredPanelWidth(clampStudyPanelWidth(width));
  };

  const resetPanelWidth = () => {
    clearStoredPanelWidth();
  };

  const showSidebar = sidebar !== undefined && !sidebarCollapsed;

  return (
    <div
      // With the header unpinned the parent gives this grid the full scrollport.
      data-study-grid=""
      // The 45vw cap keeps the board usable when a wide stored width meets a
      // narrow `lg` window (e.g. 620px at 1024px wide).
      style={
        {
          "--study-panel-w": `${panelWidth}px`,
          ...(storedBoardSize !== null ? { "--study-board-size": `${storedBoardSize}px` } : {}),
        } as CSSProperties
      }
      className={`mx-auto grid min-h-0 w-full max-w-[1480px] flex-1 grid-rows-[auto_minmax(0,1fr)] gap-3 overflow-y-auto px-3 pb-3 pt-4 lg:grid-rows-1 lg:gap-x-2 lg:overflow-hidden lg:px-6 lg:pb-4 ${
        showSidebar
          ? "lg:grid-cols-[minmax(0,1fr)_auto_min(var(--study-panel-w,420px),45vw)] xl:grid-cols-[minmax(0,220px)_minmax(0,1fr)_auto_min(var(--study-panel-w,420px),45vw)]"
          : "lg:grid-cols-[minmax(0,1fr)_auto_min(var(--study-panel-w,420px),45vw)]"
      }`}
    >
      {showSidebar ? <div className="hidden min-h-0 min-w-0 overflow-hidden xl:block">{sidebar}</div> : null}
      <div
        data-board-column=""
        className="flex min-h-0 w-full flex-col items-center lg:h-full lg:items-end lg:[container-type:size]"
      >
        <div className="flex max-w-full flex-col items-center gap-2">
          <div
            data-study-board=""
            data-board-size={storedBoardSize ?? "auto"}
            className={`size-[min(calc(100vw-24px),46dvh)] ${
              boardControls
                ? "lg:size-[min(100cqw,calc(100cqh-3rem),var(--study-board-size,780px))]"
                : "lg:size-[min(100cqw,100cqh,var(--study-board-size,780px))]"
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
      </div>
      {/* SIG-1704: the divider; hidden below `lg` (the wrapper is the grid
          item, the handle inside it stretches to its height). */}
      <div className="hidden lg:flex">
        <ResizeHandle
          panelRef={panelRef}
          value={panelWidth}
          onResize={handlePanelResize}
          onReset={resetPanelWidth}
          min={STUDY_PANEL_MIN_WIDTH}
          max={STUDY_PANEL_MAX_WIDTH}
          defaultWidth={STUDY_PANEL_DEFAULT_WIDTH}
          side="right"
          keyboardStep={16}
          ariaLabel={tCourse(locale, "course.lesson.resizePanel")}
        />
      </div>
      <section
        ref={panelRef}
        className="flex min-h-36 max-lg:max-h-[45dvh] flex-col overflow-hidden rounded-xl border border-studio-border bg-studio-chrome lg:max-h-full lg:min-h-0 lg:self-start"
      >
        {controls ? (
          <div data-panel-header="" className="flex min-h-9 shrink-0 items-center border-b border-studio-border px-1.5 py-1">
            {controls}
          </div>
        ) : null}
        {/* Capped so a long author comment scrolls inside the block instead of
            squeezing the move list (the phone panel is only 45dvh tall).
            SIG-1720: a flex column that clips instead of scrolling, so the
            pinned root (`LessonPinnedComment`, a `min-h-0` flex column)
            scrolls only its comments area and keeps anything outside that
            area — the Learn guidance line — always fully visible. */}
        {pinned ? <div className="flex max-h-[22dvh] shrink-0 flex-col overflow-hidden lg:max-h-[40dvh]">{pinned}</div> : null}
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
