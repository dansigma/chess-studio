"use client";

import { useDisplayPreference } from "./stored-width";

/**
 * SIG-1799: the lesson display preferences kept on this device (shared by the
 * lesson, the reader and every `StudyLayout` consumer — never per lesson).
 * Board size is a *preferred desktop* size in px (`null` = automatic, the
 * default); the panel width keeps its SIG-1704 key in `StudyLayout`, and the
 * fixed-header flag lives here. Changing any of these only touches these
 * keys — never the lesson session or stored progress.
 */
export const BOARD_SIZE_KEY = "courses.lessonBoardSize";
export const FIXED_HEADER_KEY = "courses.lessonFixedHeader";
/** SIG-1787: the chapter sidebar starts expanded; only an explicit "1" collapses it. */
export const LESSON_SIDEBAR_MIN_WIDTH = 1280; // Tailwind xl
export const SIDEBAR_COLLAPSED_KEY = "courses.lessonSidebarCollapsed";

export const BOARD_SIZE_MIN = 360;
export const BOARD_SIZE_MAX = 780;
/** Native slider step; stored values are rounded to whole px and clamped. */
export const BOARD_SIZE_STEP = 10;

/** What a reset restores: automatic board size + the fixed header. */
export const LESSON_DISPLAY_DEFAULTS = {
  boardSize: null,
  fixedHeader: true,
} as const;

export function clampBoardSize(size: number): number {
  if (!Number.isFinite(size)) {
    return BOARD_SIZE_MAX;
  }
  return Math.max(BOARD_SIZE_MIN, Math.min(Math.round(size), BOARD_SIZE_MAX));
}

/**
 * Strict parse of the stored board size: anything unusable (`""`, text,
 * non-finite, absent) means automatic sizing instead of a clamped guess.
 */
export function parseBoardSize(raw: string | null): number | null {
  if (raw === null || raw.trim() === "") {
    return LESSON_DISPLAY_DEFAULTS.boardSize;
  }
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? clampBoardSize(parsed) : null;
}

/** Strict parse of the stored fixed-header flag; unusable values keep the default. */
export function parseFixedHeader(raw: string | null): boolean {
  if (raw === "0") {
    return false;
  }
  if (raw === "1") {
    return true;
  }
  return LESSON_DISPLAY_DEFAULTS.fixedHeader;
}

/** Strict parse of the stored sidebar-collapse flag; anything but "1" keeps it expanded. */
export function parseSidebarCollapsed(raw: string | null): boolean {
  return raw === "1";
}

/**
 * The board size that can actually be shown in `available` px: the preferred
 * size bounded to the space (never below the minimum, except that the CSS
 * container query shrinks further on very short viewports). `null` stays
 * automatic. This only *displays* clamped — the stored preference is kept,
 * so growing the window (or unfolding a sidebar) restores it untouched.
 */
export function boardSizeForSpace(preferred: number | null, available: number): number | null {
  if (preferred === null) {
    return null;
  }
  const space = Number.isFinite(available) ? available : BOARD_SIZE_MAX;
  return Math.min(clampBoardSize(preferred), Math.max(Math.floor(space), BOARD_SIZE_MIN));
}

/**
 * Largest board the current window can host next to a panel of `panelWidth`:
 * the window minus the layout gutters (`px-6` ×2), the column gap and the
 * divider — bounded to the board's own range. Used as the slider's max (and
 * to disable the size controls when the window is below the `lg` layout).
 */
export function boardSizeMaxForViewport(viewportWidth: number, panelWidth: number, sidebarWidth = 0): number {
  const panel = Number.isFinite(panelWidth) ? panelWidth : 0;
  const sidebar = Number.isFinite(sidebarWidth) && sidebarWidth > 0 ? sidebarWidth : 0;
  const available = Math.floor(viewportWidth) - panel - sidebar - 64;
  return Math.max(BOARD_SIZE_MIN, Math.min(available, BOARD_SIZE_MAX));
}

/** Below `lg` the lesson stacks, so the desktop size/panel adjustments do not fit. */
export const LESSON_DESKTOP_MIN_WIDTH = 1024;

export function useStoredBoardSize() {
  const [raw, write] = useDisplayPreference(BOARD_SIZE_KEY);
  return [parseBoardSize(raw), (size: number) => write(String(clampBoardSize(size))), () => write(null)] as const;
}

export function useFixedHeader() {
  const [raw, write] = useDisplayPreference(FIXED_HEADER_KEY);
  return [parseFixedHeader(raw), (fixed: boolean) => write(fixed ? "1" : "0"), () => write(null)] as const;
}

/** SIG-1787: whether the chapter sidebar column is collapsed on this device. */
export function useSidebarCollapsed() {
  const [raw, write] = useDisplayPreference(SIDEBAR_COLLAPSED_KEY);
  return [parseSidebarCollapsed(raw), (collapsed: boolean) => write(collapsed ? "1" : "0"), () => write(null)] as const;
}
