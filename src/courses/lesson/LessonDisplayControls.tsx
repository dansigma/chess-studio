"use client";

import {
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { SlidersHorizontal } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { IconButton } from "@/src/studio/ui/Button";
import { MenuSurface } from "@/src/studio/ui/Menu";
import { useStoredNumber } from "./stored-width";
import {
  boardSizeForSpace,
  boardSizeMaxForViewport,
  BOARD_SIZE_MIN,
  BOARD_SIZE_STEP,
  LESSON_DESKTOP_MIN_WIDTH,
  LESSON_SIDEBAR_MIN_WIDTH,
  useFixedHeader,
  useStoredBoardSize,
} from "./lesson-display";
import {
  clampStudyPanelWidth,
  studyPanelDefaultWidth,
  STUDY_PANEL_DEFAULT_WIDTH,
  STUDY_PANEL_MAX_WIDTH,
  STUDY_PANEL_MIN_WIDTH,
  STUDY_PANEL_WIDTH_KEY,
  STUDY_SIDEBAR_WIDTH,
} from "./StudyLayout";

function subscribeViewport(notify: () => void): () => void {
  window.addEventListener("resize", notify);
  window.addEventListener("orientationchange", notify);
  return () => {
    window.removeEventListener("resize", notify);
    window.removeEventListener("orientationchange", notify);
  };
}

/**
 * SIG-1799: the lesson toolbar's display popover (board size with automatic
 * sizing, commentary panel width, fixed-header toggle, reset), shared by the
 * lesson (`LessonHeader`) and the reader (`VariationReader`) headers. Every
 * control writes the per-device preferences in `lesson-display`/`StudyLayout`
 * immediately (live preview) and never touches the lesson session, so the
 * active question and progress survive any display change. Below `lg` the
 * size sliders are disabled (the stacked layout has no room for them) while
 * the stored desktop preferences are kept untouched. Escape (or the backdrop)
 * closes the popover; Escape returns focus to the trigger.
 *
 * SIG-1787 wires the sidebar seam: a parent that owns a chapter sidebar
 * passes `onToggleSidebar`/`sidebarCollapsed` (persisted by the parent)
 * and the row appears; reset expands it again through `onResetSidebar`.
 * While the `xl+` sidebar column is expanded it also takes its width out
 * of the board-size slider's maximum, so the offered sizes stay usable at
 * 1366px instead of promising room the sidebar already occupies.
 */
export function LessonDisplayControls({
  locale,
  sidebarCollapsed = false,
  onToggleSidebar,
  onResetSidebar,
}: {
  locale: SiteLocale;
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
  onResetSidebar?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const boardSliderRef = useRef<HTMLInputElement | null>(null);
  const fixedHeaderRef = useRef<HTMLInputElement | null>(null);
  const panelId = `lesson-display-${useId().replace(/:/g, "")}`;
  const boardSliderId = `${panelId}-board-size`;
  const panelSliderId = `${panelId}-panel-width`;
  const narrowHintId = `${panelId}-narrow-hint`;

  const [preferredBoardSize, setBoardSize, clearBoardSize] = useStoredBoardSize();
  const [fixedHeader, setFixedHeader, clearFixedHeader] = useFixedHeader();
  const [storedPanelWidth, setStoredPanelWidth, clearStoredPanelWidth] = useStoredNumber(
    STUDY_PANEL_WIDTH_KEY,
    clampStudyPanelWidth,
  );
  const viewportWidth = useSyncExternalStore(
    subscribeViewport,
    () => window.innerWidth,
    () => null,
  );
  const viewportDefaultPanelWidth = useSyncExternalStore(
    subscribeViewport,
    () => studyPanelDefaultWidth(),
    () => STUDY_PANEL_DEFAULT_WIDTH,
  );
  // Mirror the grid's 45vw cap without changing the saved desktop width.
  const panelMax = viewportWidth !== null && viewportWidth >= LESSON_DESKTOP_MIN_WIDTH
    ? Math.min(STUDY_PANEL_MAX_WIDTH, Math.floor(viewportWidth * 0.45))
    : STUDY_PANEL_MAX_WIDTH;
  const panelWidth = Math.min(storedPanelWidth ?? viewportDefaultPanelWidth, panelMax);

  const narrow = viewportWidth !== null && viewportWidth < LESSON_DESKTOP_MIN_WIDTH;
  // The sidebar column only joins the grid at `xl` (see StudyLayout); its
  // width plus the extra column gap come out of the board's budget there.
  const canShowSidebar = viewportWidth !== null && viewportWidth >= LESSON_SIDEBAR_MIN_WIDTH;
  const sidebarSpace =
    onToggleSidebar && !sidebarCollapsed && canShowSidebar
      ? STUDY_SIDEBAR_WIDTH + 8
      : 0;
  const boardSpaceMax = boardSizeMaxForViewport(viewportWidth ?? LESSON_DESKTOP_MIN_WIDTH, panelWidth, sidebarSpace);
  const automatic = preferredBoardSize === null;
  // Leaving automatic mode starts at the current limit. Resizing alone never writes.
  const shownBoardSize = boardSizeForSpace(preferredBoardSize, boardSpaceMax) ?? boardSpaceMax;
  const boardSizeValue = automatic
    ? tCourse(locale, "course.lesson.display.automatic")
    : tCourse(locale, "course.lesson.display.pixelValue", {
        size: formatInteger(locale, shownBoardSize),
      });
  const panelSizeValue = tCourse(locale, "course.lesson.display.pixelValue", {
    size: formatInteger(locale, panelWidth),
  });

  const close = () => {
    setOpen(false);
    triggerRef.current?.focus({ preventScroll: true });
  };

  // Focus the first usable control when the popover opens.
  useEffect(() => {
    if (!open) {
      return;
    }
    (boardSliderRef.current?.disabled ? fixedHeaderRef.current : boardSliderRef.current)?.focus({
      preventScroll: true,
    });
  }, [open]);

  // Escape closes even if focus somehow sits outside the popover.
  useEffect(() => {
    if (!open) {
      return;
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault();
        event.stopPropagation();
        close();
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // `close` reads only refs/setters, so re-subscribing on `open` is enough.
  }, [open]);

  const resetDisplay = () => {
    clearBoardSize();
    clearStoredPanelWidth();
    clearFixedHeader();
    if (canShowSidebar) onResetSidebar?.();
  };

  const sliderClass =
    "w-full accent-studio-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-accent disabled:opacity-50";
  const checkboxClass =
    "size-4 shrink-0 accent-studio-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-accent disabled:opacity-50";

  return (
    <div
      className="relative shrink-0"
      data-lesson-display=""
      onKeyDown={(event) => {
        if (!open) {
          return;
        }
        // Keys typed in the open popover belong to it alone: the lesson
        // listens on `window` (arrows/Home/End/F/?) and slider arrows must
        // adjust the slider, not step through the line.
        event.stopPropagation();
        if (event.key === "Escape") {
          event.preventDefault();
          close();
        }
      }}
    >
      <IconButton
        ref={triggerRef}
        label={tCourse(locale, "course.lesson.display.open")}
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelId}
        className={open ? "bg-studio-hover-strong" : undefined}
        onClick={() => setOpen((value) => !value)}
      >
        <SlidersHorizontal size={16} aria-hidden="true" />
      </IconButton>
      {open ? (
        <>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            className="fixed inset-0 z-30 cursor-default"
            onClick={close}
          />
          <MenuSurface
            id={panelId}
            role="dialog"
            label={tCourse(locale, "course.lesson.display.open")}
            className="absolute right-0 top-[calc(100%+5px)] z-40 w-72 max-w-[calc(100vw-1.5rem)]"
          >
            <div className="space-y-3 p-2 text-body text-studio-fg">
              <p aria-hidden="true" className="font-semibold">{tCourse(locale, "course.lesson.display.open")}</p>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={boardSliderId} className="font-medium">
                    {tCourse(locale, "course.lesson.display.boardSize")}
                  </label>
                  <output htmlFor={boardSliderId} className="tabular-nums text-studio-muted">
                    {boardSizeValue}
                  </output>
                </div>
                <input
                  ref={boardSliderRef}
                  id={boardSliderId}
                  type="range"
                  min={BOARD_SIZE_MIN}
                  max={boardSpaceMax}
                  step={BOARD_SIZE_STEP}
                  value={shownBoardSize}
                  disabled={automatic || narrow}
                  aria-describedby={narrow ? narrowHintId : undefined}
                  aria-valuetext={boardSizeValue}
                  onChange={(event) => setBoardSize(Number(event.target.value))}
                  className={sliderClass}
                />
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={automatic}
                    onChange={(event) => {
                      if (event.target.checked) {
                        clearBoardSize();
                      } else {
                        setBoardSize(shownBoardSize);
                      }
                    }}
                    className={checkboxClass}
                  />
                  <span>{tCourse(locale, "course.lesson.display.automatic")}</span>
                </label>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor={panelSliderId} className="font-medium">
                    {tCourse(locale, "course.lesson.display.panelWidth")}
                  </label>
                  <output htmlFor={panelSliderId} className="tabular-nums text-studio-muted">
                    {panelSizeValue}
                  </output>
                </div>
                <input
                  id={panelSliderId}
                  type="range"
                  min={STUDY_PANEL_MIN_WIDTH}
                  max={panelMax}
                  step={1}
                  value={panelWidth}
                  disabled={narrow}
                  aria-describedby={narrow ? narrowHintId : undefined}
                  aria-valuetext={panelSizeValue}
                  onChange={(event) =>
                    setStoredPanelWidth(clampStudyPanelWidth(Number(event.target.value)))
                  }
                  className={sliderClass}
                />
              </div>

              {narrow ? (
                <p id={narrowHintId} className="text-caption text-studio-muted">
                  {tCourse(locale, "course.lesson.display.unavailableNarrow")}
                </p>
              ) : null}

              <label className="flex cursor-pointer items-center gap-2">
                <input
                  ref={fixedHeaderRef}
                  type="checkbox"
                  checked={fixedHeader}
                  onChange={(event) => setFixedHeader(event.target.checked)}
                  className={checkboxClass}
                />
                <span>{tCourse(locale, "course.lesson.display.fixedHeader")}</span>
              </label>

              {onToggleSidebar && canShowSidebar ? (
                <label className="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    checked={!sidebarCollapsed}
                    onChange={() => onToggleSidebar()}
                    className={checkboxClass}
                  />
                  <span>
                    {tCourse(
                      locale,
                      sidebarCollapsed
                        ? "course.lesson.display.sidebarExpand"
                        : "course.lesson.display.sidebarCollapse",
                    )}
                  </span>
                </label>
              ) : null}

              <div className="border-t border-studio-border pt-2">
                <button
                  type="button"
                  onClick={resetDisplay}
                  className="inline-flex h-8 items-center rounded-lg bg-studio-hover-strong px-3.5 text-body font-medium text-studio-fg hover:bg-studio-selected focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-studio-accent"
                >
                  {tCourse(locale, "course.lesson.display.reset")}
                </button>
              </div>
            </div>
          </MenuSurface>
        </>
      ) : null}
    </div>
  );
}
