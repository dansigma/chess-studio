"use client";

import { useEffect, useMemo } from "react";
import { hasStartedLine } from "./progress";
import { prepareCourseMoves, projectMoveProgress } from "./move-progress";
import type { CourseMoves } from "./move-store";
import { persistCourseMoveIndex } from "./store";
import type { Course, VariationProgress } from "./types";

/** Resolve the playable course's line projection once gated content is available. */
export function useProjectedCourseProgress(
  course: Course,
  progress: Record<string, VariationProgress>,
  moves: CourseMoves | undefined,
  enabled: boolean,
): Record<string, VariationProgress> {
  const snapshot = moves?.[course.id];
  const data = useMemo(
    () => enabled ? prepareCourseMoves(course, progress, snapshot) : null,
    [course, enabled, progress, snapshot],
  );
  useEffect(() => {
    if (enabled && data && course.contentLoaded !== false && Object.keys(data.lines).some((id) => hasStartedLine(progress[id]))) {
      persistCourseMoveIndex(course);
    }
  }, [course, data, enabled, progress]);
  return useMemo(() => data ? projectMoveProgress(progress, data, course.id) : {}, [course.id, data, progress]);
}
