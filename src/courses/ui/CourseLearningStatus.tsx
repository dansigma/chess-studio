"use client";

import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { LINE_STATUSES } from "../line-status";
import type { CourseProgressSummary } from "../progress-summary";

export function CourseLearningStatus({
  summary, locale,
}: {
  summary: CourseProgressSummary;
  locale: SiteLocale;
}) {
  return (
    <div className="min-w-0">
      <h2 className="font-medium text-studio-fg">{tCourse(locale, "course.status.heading")}</h2>
      <dl className="mt-1 grid grid-cols-2 gap-x-3 gap-y-1">
        {LINE_STATUSES.map((status) => {
          const count = summary.statuses[status];
          const percent = summary.total ? Math.round(count / summary.total * 100) : 0;
          return (
            <div key={status}>
              <dt>{tCourse(locale, `course.status.${status}`)}</dt>
              <dd className="font-medium text-studio-fg">{formatInteger(locale, count)} · {formatInteger(locale, percent)}%</dd>
            </div>
          );
        })}
      </dl>
    </div>
  );
}
