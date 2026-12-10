"use client";

import { useEffect } from "react";
import { CourseChrome } from "@/src/courses/CourseChrome";
import { tCourse } from "@/src/i18n/course-strings";
import { reportClientError } from "@/src/lib/client-error-reporter";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

export default function CoursesError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const locale = usePreferencesStore((state) => state.locale);

  // SIG-1735: record the failure in Workers Logs via /api/client-error
  // (UI unchanged). The reporter dedupes/caps and never throws.
  useEffect(() => {
    reportClientError({ kind: "boundary", error });
  }, [error]);

  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10 outline-none">
        <h1 className="text-2xl font-semibold text-studio-fg">{tCourse(locale, "course.error.title")}</h1>
        <p className="mt-2 text-body text-studio-muted">{tCourse(locale, "course.error.body")}</p>
        <button
          type="button"
          onClick={() => reset()}
          className="mt-4 rounded-lg border border-studio-border bg-studio-chrome px-4 py-2 text-body text-studio-fg hover:border-studio-border-strong"
        >
          {tCourse(locale, "course.error.retry")}
        </button>
      </main>
    </div>
  );
}
