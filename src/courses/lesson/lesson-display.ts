"use client";

import { useSyncExternalStore } from "react";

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
    return null;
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
export function boardSizeMaxForViewport(viewportWidth: number, panelWidth: number): number {
  const panel = Number.isFinite(panelWidth) ? panelWidth : 0;
  const available = Math.floor(viewportWidth) - panel - 64;
  return Math.max(BOARD_SIZE_MIN, Math.min(available, BOARD_SIZE_MAX));
}

/** Below `lg` the lesson stacks, so the desktop size/panel adjustments do not fit. */
export const LESSON_DESKTOP_MIN_WIDTH = 1024;

// --- Stored board size / fixed header (the `stored-width`/`stored-flag`
// pattern: guarded localStorage, in-memory session fallback, and a shared
// listener set so every mounted reader of the same key stays in sync). ---

const boardListeners = new Set<() => void>();
const boardMemory = new Map<string, number | null>();

function readBoardSize(key: string): number | null {
  try {
    // Storage answered: its (possibly absent) value wins, so a cleared key
    // means automatic again. The in-memory copy only covers a throwing read.
    return parseBoardSize(window.localStorage.getItem(key));
  } catch {
    return boardMemory.get(key) ?? null;
  }
}

/** The preferred board size, or `null` for automatic. `clear` restores automatic. */
export function useStoredBoardSize(
  key: string = BOARD_SIZE_KEY,
): [number | null, (value: number) => void, () => void] {
  const value = useSyncExternalStore(
    (notify) => {
      boardListeners.add(notify);
      return () => boardListeners.delete(notify);
    },
    () => readBoardSize(key),
    () => null,
  );
  function set(next: number) {
    const normalized = clampBoardSize(next);
    boardMemory.set(key, normalized);
    try {
      window.localStorage.setItem(key, String(normalized));
    } catch {
      // storage unavailable: the choice just does not persist
    }
    boardListeners.forEach((notify) => notify());
  }
  function clear() {
    boardMemory.set(key, null);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // storage unavailable: nothing to clear
    }
    boardListeners.forEach((notify) => notify());
  }
  return [value, set, clear];
}

const fixedListeners = new Set<() => void>();
const fixedMemory = new Map<string, boolean>();

function readFixedHeader(key: string): boolean {
  try {
    // As above: a readable store wins; memory only covers a throwing read.
    return parseFixedHeader(window.localStorage.getItem(key));
  } catch {
    return fixedMemory.get(key) ?? LESSON_DISPLAY_DEFAULTS.fixedHeader;
  }
}

/** Whether the lesson header stays fixed; unusable stored values use the default. */
export function useFixedHeader(
  key: string = FIXED_HEADER_KEY,
): [boolean, (value: boolean) => void] {
  const value = useSyncExternalStore(
    (notify) => {
      fixedListeners.add(notify);
      return () => fixedListeners.delete(notify);
    },
    () => readFixedHeader(key),
    () => LESSON_DISPLAY_DEFAULTS.fixedHeader,
  );
  function set(next: boolean) {
    fixedMemory.set(key, next);
    try {
      window.localStorage.setItem(key, next ? "1" : "0");
    } catch {
      // storage unavailable: the choice just does not persist
    }
    fixedListeners.forEach((notify) => notify());
  }
  return [value, set];
}
