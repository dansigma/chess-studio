"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { COURSE_PROGRESS_KEY, isCourseProgressOwnedBy, readJsonCache } from "@/src/lib/local-cache";
import { COURSE_PROGRESS_EVENT, readLocalCourseMoves } from "@/src/courses/move-store";
import { totalDueMoves } from "@/src/courses/due-total";
import type { VariationProgress } from "@/src/courses/types";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";

/**
 * SIG-1640: moves due for review across all courses, from the progress saved
 * in this browser (the account copy lands there when a course page hydrates,
 * and the progress event refreshes the count). Nothing is read on the server
 * and nothing renders until the count is above zero, so signed-out visitors
 * with no progress, SSR and ISR pages are unaffected.
 */
export function DueReviewBadge({ locale, userId }: { locale: SiteLocale; userId: string | null }) {
  const [count, setCount] = useState(0);

  useEffect(() => {
    function refresh() {
      if (!isCourseProgressOwnedBy(userId)) {
        setCount(0);
        return;
      }
      const progress = readJsonCache<Record<string, VariationProgress>>(COURSE_PROGRESS_KEY, {});
      setCount(totalDueMoves(progress, readLocalCourseMoves(), new Date()));
    }
    refresh();
    window.addEventListener(COURSE_PROGRESS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    // Moves come due with time: look again when the student returns to the tab.
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(COURSE_PROGRESS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [userId]);

  if (count <= 0) {
    return null;
  }
  return (
    <Link
      // The catalog opens on the "Continue studying" rail, each course with its Review button.
      href="/courses"
      data-due-reviews={count}
      className="shrink-0 rounded-md bg-studio-accent-soft px-2 py-1 text-caption font-medium text-studio-fg transition-colors duration-150 hover:bg-studio-hover-strong"
    >
      {tCourse(locale, count === 1 ? "course.chrome.dueReviews.one" : "course.chrome.dueReviews.other", {
        count: formatInteger(locale, count),
      })}
    </Link>
  );
}
