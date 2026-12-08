"use client";

import { useRouter } from "next/navigation";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { studyFilter, withStudyFilter, type StudyFilter } from "../variation-types";

export function StudyFilterSelect({
  locale,
  href,
  filter,
  onChange,
}: {
  locale: SiteLocale;
  href: string;
  filter: StudyFilter;
  /**
   * SIG-1712: notified of the new filter so owners that track the URL in
   * state (CourseView) stay in step with the router.push below, which
   * fires no popstate. Optional: router-driven owners update on navigation.
   */
  onChange?: (filter: StudyFilter) => void;
}) {
  const router = useRouter();
  return (
    <label className="inline-flex items-center gap-2 text-caption text-studio-fg">
      {tCourse(locale, "course.variation.filter")}
      <select
        value={filter}
        onChange={(event) => {
          const next = studyFilter(event.target.value);
          onChange?.(next);
          router.push(withStudyFilter(href, next), { scroll: false });
        }}
        className="rounded-lg border border-studio-border bg-studio-chrome px-2 py-1"
      >
        <option value="all">{tCourse(locale, "course.variation.all")}</option>
        <option value="priority">{tCourse(locale, "course.variation.priorityOnly")}</option>
        <option value="quickstart">{tCourse(locale, "course.variation.quickstart")}</option>
      </select>
    </label>
  );
}
