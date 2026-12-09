import Link from "next/link";
import { Pencil } from "lucide-react";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { buttonClasses } from "@/src/studio/ui/Button";

export function CourseEditLink({ id, locale }: { id: string; locale: SiteLocale }) {
  return (
    <Link
      href={`/courses/admin?course=${encodeURIComponent(id)}`}
      className={buttonClasses({ variant: "secondary", size: "sm" })}
    >
      <Pencil size={14} aria-hidden="true" />
      {tCourseAdmin(locale, "course.admin.edit")}
    </Link>
  );
}
