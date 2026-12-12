"use client";

// SIG-1794: the course-scoped explorer state for the Studio session. Set by
// the entry import (once, from the consumed course handoff) and kept only in
// memory: toggling between Course data and Game database, changing the start
// position root, and walking the merged tree never touch the boards, the
// saved layout, or any persisted progress.
import { useSyncExternalStore } from "react";
import { fenKey } from "@/src/chess/tree";
import type { CourseExplorePayload } from "@/src/courses/course-explorer";

export type CourseExplorerMode = "course" | "database";

export type CourseExplorerContext = {
  payload: CourseExplorePayload;
  mode: CourseExplorerMode;
  /** Position key of the selected start position. */
  root: string;
  /** Edge keys walked from the root, in order (repetitions repeat positions). */
  trail: string[];
};

let state: CourseExplorerContext | null = null;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export function setCourseExploreContext(payload: CourseExplorePayload): void {
  const root = payload.model.roots[0] ?? fenKey(payload.roots[0]?.startFen ?? "");
  state = { payload, mode: "course", root, trail: [] };
  emit();
}

export function clearCourseExplorerContext(): void {
  state = null;
  emit();
}

export function setCourseExplorerMode(mode: CourseExplorerMode): void {
  if (!state || state.mode === mode) return;
  state = { ...state, mode };
  emit();
}

export function setCourseExplorerNavigation(root: string, trail: readonly string[]): void {
  if (!state) return;
  state = { ...state, root, trail: [...trail] };
  emit();
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getCourseExplorerContext(): CourseExplorerContext | null {
  return state;
}

export function useCourseExplorerContext(): CourseExplorerContext | null {
  return useSyncExternalStore(
    subscribe,
    () => state,
    () => state,
  );
}

/** Current position key reached by walking the trail from the selected root. */
export function courseExplorerCurrentPosition(context: CourseExplorerContext): string {
  let current = context.root;
  for (const key of context.trail) {
    const edge = context.payload.model.edges[key];
    if (!edge || edge.from !== current) break;
    current = edge.to;
  }
  return current;
}
