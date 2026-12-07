"use client";

import { useEffect, useState } from "react";
import { Flame } from "lucide-react";
import { COURSE_PROGRESS_KEY, isCourseProgressOwnedBy, readJsonCache } from "@/src/lib/local-cache";
import { COURSE_PROGRESS_EVENT, readLocalCourseMoves } from "@/src/courses/move-store";
import { dropOrphanLegacyProgress } from "@/src/courses/progress";
import { allActivityDays, currentStreak } from "@/src/courses/community/streak";
import type { VariationProgress } from "@/src/courses/types";
import { tCommunity } from "@/src/i18n/course-community-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";

/**
 * SIG-1648: consecutive days with a lesson or review, next to the due-review
 * badge. Computed in the browser from the progress saved locally; shown from
 * two days on so a first lesson does not add header noise.
 */
export function StreakBadge({ locale, userId }: { locale: SiteLocale; userId: string | null }) {
  const [streak, setStreak] = useState(0);
  useEffect(() => {
    function refresh() {
      if (!isCourseProgressOwnedBy(userId)) {
        setStreak(0);
        return;
      }
      const progress = readJsonCache<Record<string, VariationProgress>>(COURSE_PROGRESS_KEY, {});
      // SIG-1680: activity timestamps of orphan legacy lines (removed
      // built-in course) must not feed the streak either.
      setStreak(currentStreak(allActivityDays(readLocalCourseMoves(), dropOrphanLegacyProgress(progress)), new Date()));
    }
    refresh();
    window.addEventListener(COURSE_PROGRESS_EVENT, refresh);
    window.addEventListener("storage", refresh);
    window.addEventListener("focus", refresh);
    return () => {
      window.removeEventListener(COURSE_PROGRESS_EVENT, refresh);
      window.removeEventListener("storage", refresh);
      window.removeEventListener("focus", refresh);
    };
  }, [userId]);
  if (streak < 2) return null;
  return (
    <span
      data-study-streak={streak}
      className="inline-flex shrink-0 items-center gap-1 rounded-md bg-studio-hover px-2 py-1 text-caption font-medium text-studio-fg"
    >
      <Flame size={13} aria-hidden="true" className="shrink-0" />
      {tCommunity(locale, streak === 1 ? "community.streak.one" : "community.streak.other", { count: formatInteger(locale, streak) })}
    </span>
  );
}
