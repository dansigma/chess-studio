"use client";

import { useRouter } from "next/navigation";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { studyFilter, withStudyFilter, type StudyFilter } from "../variation-types";

export function StudyFilterSelect({
  locale,
  href,
  filter,
}: {
  locale: SiteLocale;
  href: string;
  filter: StudyFilter;
}) {
  const router = useRouter();
  return (
    <label className="inline-flex items-center gap-2 text-caption text-studio-fg">
      {tCourse(locale, "course.variation.filter")}
      <select
        value={filter}
        onChange={(event) => router.push(withStudyFilter(href, studyFilter(event.target.value)), { scroll: false })}
        className="rounded-lg border border-studio-border bg-studio-chrome px-2 py-1"
      >
        <option value="all">{tCourse(locale, "course.variation.all")}</option>
        <option value="priority">{tCourse(locale, "course.variation.priorityOnly")}</option>
        <option value="quickstart">{tCourse(locale, "course.variation.quickstart")}</option>
      </select>
    </label>
  );
}
