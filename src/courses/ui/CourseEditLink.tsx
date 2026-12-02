import Link from "next/link";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";

export function CourseEditLink({ id, locale }: { id: string; locale: SiteLocale }) {
  return (
    <Link
      href={`/courses/admin?course=${encodeURIComponent(id)}`}
      className="inline-flex items-center rounded-lg border border-studio-border px-3 py-1.5 text-body font-semibold text-studio-accent-text hover:bg-studio-hover"
    >
      {tCourseAdmin(locale, "course.admin.edit")}
    </Link>
  );
}
