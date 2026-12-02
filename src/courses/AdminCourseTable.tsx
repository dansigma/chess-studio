import { useState } from "react";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import { formatDateTime, formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import type { Course, CourseStatus } from "./types";
import type { CourseUsage } from "./course-removal";

export const STATUS_BADGE_KEY = {
  draft: "course.admin.statusBadge.draft",
  in_review: "course.admin.statusBadge.inReview",
  published: "course.admin.statusBadge.published",
  rejected: "course.admin.statusBadge.rejected",
  archived: "course.admin.statusBadge.archived",
} as const satisfies Record<CourseStatus, Parameters<typeof tCourseAdmin>[1]>;

const FILTER_CLASS = "rounded-lg border border-studio-border bg-studio-bg px-3 py-2 text-body text-studio-fg";

export function AdminCourseTable({
  courses,
  details,
  locale,
  selectedId,
  onSelect,
  loading,
  disabled,
}: {
  courses: Course[];
  details: Record<string, (CourseUsage & { updatedAt?: string }) | undefined>;
  locale: SiteLocale;
  selectedId: string;
  onSelect: (course: Course) => void;
  loading: boolean;
  disabled: boolean;
}) {
  const [query, setQuery] = useState("");
  const [status, setStatus] = useState("");
  const search = query.trim().toLocaleLowerCase(locale);
  const filtered = courses.filter((course) =>
    (!status || course.status === status) &&
    [course.title, course.authorName].some((value) => value?.toLocaleLowerCase(locale).includes(search)),
  );
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap gap-2">
        <input
          type="search"
          className={FILTER_CLASS}
          aria-label={tCourseAdmin(locale, "course.admin.list.search")}
          placeholder={tCourseAdmin(locale, "course.admin.list.search")}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <select
          className={FILTER_CLASS}
          aria-label={tCourseAdmin(locale, "course.admin.list.status")}
          value={status}
          onChange={(event) => setStatus(event.target.value)}
        >
          <option value="">{tCourseAdmin(locale, "course.admin.list.allStatuses")}</option>
          {Object.entries(STATUS_BADGE_KEY).map(([value, key]) => (
            <option key={value} value={value}>{tCourseAdmin(locale, key)}</option>
          ))}
        </select>
      </div>
      <div className="overflow-x-auto rounded-lg border border-studio-border">
        <table className="w-full text-left text-body text-studio-fg" aria-busy={loading}>
          <thead className="bg-studio-chrome text-studio-muted">
            <tr>
              {(["title", "status", "author", "students", "updated"] as const).map((column) => (
                <th scope="col" key={column} className="px-3 py-2">
                  {tCourseAdmin(locale, `course.admin.list.${column}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {filtered.map((course) => {
              const detail = details[course.id];
              const selected = course.id === selectedId;
              return (
                <tr key={course.id} className={`border-t border-studio-border ${selected ? "bg-studio-hover" : ""}`}>
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      aria-current={selected || undefined}
                      disabled={disabled}
                      className="text-left font-semibold text-studio-accent-text hover:underline"
                      onClick={() => onSelect(course)}
                    >
                      {course.title}
                    </button>
                  </td>
                  <td className="px-3 py-2">{tCourseAdmin(locale, STATUS_BADGE_KEY[course.status])}</td>
                  <td className="px-3 py-2">{course.authorName || "—"}</td>
                  <td className="px-3 py-2">{detail ? formatInteger(locale, detail.students) : "—"}</td>
                  <td className="whitespace-nowrap px-3 py-2">
                    {detail?.updatedAt ? formatDateTime(locale, Date.parse(detail.updatedAt)) : "—"}
                  </td>
                </tr>
              );
            })}
            {filtered.length === 0 && !loading ? (
              <tr><td colSpan={5} className="px-3 py-2 text-studio-muted">
                {tCourseAdmin(locale, "course.admin.list.empty")}
              </td></tr>
            ) : null}
          </tbody>
        </table>
      </div>
    </section>
  );
}
