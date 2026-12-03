"use client";

import { useState } from "react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { LINE_STATUSES } from "../line-status";
import type { CourseProgressSummary } from "../progress-summary";
import type { Course, VariationProgress } from "../types";
import { isTrainable } from "../variation-types";

export function CourseLearningStatus({
  course, summary, progress, locale, onPause,
}: {
  course: Course;
  summary: CourseProgressSummary;
  progress: Readonly<Record<string, VariationProgress | undefined>>;
  locale: SiteLocale;
  onPause?: (id: string, paused: boolean) => Promise<string | null>;
}) {
  const [selected, setSelected] = useState("");
  const [notice, setNotice] = useState(false);
  const paused = Boolean(progress[selected]?.paused);
  return (
    <div className="min-w-0">
      <h3 className="font-medium text-studio-fg">{tCourse(locale, "course.status.heading")}</h3>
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
      {onPause ? (
        <details className="mt-2">
          <summary className="cursor-pointer text-studio-accent-text">{tCourse(locale, "course.status.manage")}</summary>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <select
              aria-label={tCourse(locale, "course.status.select")}
              value={selected}
              onChange={(event) => {
                setSelected(event.target.value);
                setNotice(false);
              }}
              className="min-w-0 max-w-full rounded border border-studio-border bg-studio-chrome p-1 text-studio-fg"
            >
              <option value="">{tCourse(locale, "course.status.select")}</option>
              {course.chapters.map((chapter) => {
                const lines = chapter.variations.filter(isTrainable);
                return lines.length ? (
                  <optgroup key={chapter.id} label={chapter.title}>
                    {lines.map(({ id, title }) => (
                      <option key={id} value={id}>
                        {progress[id]?.paused ? `${title} · ${tCourse(locale, "course.status.paused")}` : title}
                      </option>
                    ))}
                  </optgroup>
                ) : null;
              })}
            </select>
            <button
              type="button"
              disabled={!selected}
              onClick={() => void onPause(selected, !paused).then((warning) => setNotice(Boolean(warning)))}
              className="rounded border border-studio-border px-2 py-1 text-studio-fg hover:bg-studio-hover disabled:opacity-50"
            >
              {tCourse(locale, paused ? "course.status.resume" : "course.status.pause")}
            </button>
          </div>
          {notice ? <p role="status" className="mt-1 text-studio-warning-fg">{tCourse(locale, "course.lesson.browserOnlyFallback")}</p> : null}
        </details>
      ) : null}
    </div>
  );
}
