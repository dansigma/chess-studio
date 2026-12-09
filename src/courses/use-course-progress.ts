"use client";

import { useEffect, useMemo } from "react";
import { rememberCourses } from "@/src/lib/local-cache";
import { hasStartedLine } from "./progress";
import { prepareCourseMoves, projectMoveProgress } from "./move-progress";
import { notifyCourseProgress, type CourseMoves } from "./move-store";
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
    // SIG-1690: this hook is the one place every course, lesson and review
    // page loads a DB course through, so remember its slug/title here for
    // the header badge's direct review links. Loading the outline is
    // enough (no gated content needed); a changed map refreshes the badge
    // in this tab right away.
    if (enabled && rememberCourses([course])) {
      notifyCourseProgress();
    }
    if (enabled && data && course.contentLoaded !== false && Object.keys(data.lines).some((id) => hasStartedLine(progress[id]))) {
      persistCourseMoveIndex(course);
    }
  }, [course, data, enabled, progress]);
  return useMemo(() => data ? projectMoveProgress(progress, data, course.id) : {}, [course.id, data, progress]);
}
