"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { COURSE_SELECT_FIELDS, isCourseId, toCatalogCourse, toCourse } from "../catalog";
import { difficultMoveHref, difficultMoves } from "../difficult-moves";
import type { CourseMoves } from "../move-store";
import type { CatalogCourse } from "../types";

export function DifficultMoves({ courses, progress, locale }: {
  courses: CatalogCourse[];
  progress: CourseMoves;
  locale: SiteLocale;
}) {
  const [archived, setArchived] = useState<CatalogCourse[]>([]);
  useEffect(() => {
    const publishedIds = new Set(courses.map((course) => course.id));
    const missingIds = Object.keys(progress).filter((id) =>
      isCourseId(id) && !publishedIds.has(id) && Object.values(progress[id].moves).some((move) => move.mistakeCount > 0),
    );
    const supabase = missingIds.length ? createBrowserSupabase() : null;
    if (!supabase) return;
    let cancelled = false;
    // RLS returns archived courses the student can still access.
    void (async () => {
      const { data } = await supabase.from("courses").select(COURSE_SELECT_FIELDS).in("id", missingIds).eq("status", "archived");
      if (cancelled) return;
      setArchived((data ?? []).flatMap((row) => {
        const course = toCourse(row);
        return course ? [toCatalogCourse(course)] : [];
      }));
    })();
    return () => { cancelled = true; };
  }, [courses, progress]);

  const moves = useMemo(() => difficultMoves([...courses, ...archived], progress), [archived, courses, progress]);
  if (!moves.length) return null;
  return (
    <details className="my-4 rounded-xl border border-studio-border bg-studio-chrome p-4">
      <summary className="flex min-h-6 cursor-pointer items-center text-body font-medium text-studio-fg">{tCourse(locale, "course.difficult.heading")}</summary>
      <ol className="mt-2 max-h-80 space-y-1 overflow-y-auto">
        {moves.map(({ course, lineId, key, mistakes }) => (
          <li key={JSON.stringify([course.id, key])}>
            <Link
              href={difficultMoveHref(course.slug, lineId, key)}
              prefetch={false}
              className="flex flex-wrap items-baseline justify-between gap-x-3 rounded px-2 py-1 text-body hover:bg-studio-hover"
            >
              <span className="min-w-0 break-words text-studio-accent-text">
                {course.title} · {course.variationTitles[lineId]} · {key.slice(key.lastIndexOf(":") + 1)}
              </span>
              <span className="text-caption text-studio-muted">
                {tCourse(locale, mistakes === 1 ? "course.difficult.oneMiss" : "course.difficult.misses", { count: formatInteger(locale, mistakes) })}
              </span>
            </Link>
          </li>
        ))}
      </ol>
    </details>
  );
}
