"use client";

import { useState } from "react";
import { formatInteger } from "@/src/i18n/format";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { trashItemId } from "./trash";
import type { CourseTrashItem } from "./types";

/** SIG-1652: the "Show deleted" view: deleted lines and chapters with Restore. */
export function TrashPanel({
  trash,
  locale,
  disabled,
  onRestore,
}: {
  trash: readonly CourseTrashItem[];
  locale: SiteLocale;
  disabled?: boolean;
  onRestore: (id: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const untitled = tCourseAdmin(locale, "course.admin.trash.untitled");
  return (
    <div className="mt-4">
      <Button variant="ghost" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open
          ? tCourseAdmin(locale, "course.admin.trash.hide")
          : tCourseAdmin(locale, "course.admin.trash.show", { count: formatInteger(locale, trash.length) })}
      </Button>
      {open ? (
        <section aria-label={tCourseAdmin(locale, "course.admin.trash.heading")} className="mt-2 rounded-xl border border-studio-border bg-studio-bg p-4">
          <h3 className="text-body font-semibold text-studio-fg">{tCourseAdmin(locale, "course.admin.trash.heading")}</h3>
          <p className="text-caption text-studio-muted">{tCourseAdmin(locale, "course.admin.trash.hint")}</p>
          {trash.length === 0 ? (
            <p className="mt-2 text-caption text-studio-faint">{tCourseAdmin(locale, "course.admin.trash.empty")}</p>
          ) : (
            <ul className="mt-2 space-y-2">
              {trash.map((item) => (
                <li key={`${item.kind}-${trashItemId(item)}`} className="flex flex-wrap items-center gap-2 text-body text-studio-fg">
                  <span className="min-w-0 flex-1">
                    {item.kind === "line"
                      ? tCourseAdmin(locale, "course.admin.trash.line", {
                          title: item.line.title.trim() || untitled,
                          chapter: item.chapterTitle.trim() || untitled,
                        })
                      : tCourseAdmin(locale, "course.admin.trash.chapter", {
                          title: item.chapter.title.trim() || untitled,
                          count: formatInteger(locale, item.chapter.variations.length),
                        })}
                    <span className="ml-2 text-caption text-studio-muted">
                      {tCourseAdmin(locale, "course.admin.trash.deletedOn", {
                        date: new Date(item.deletedAt).toLocaleDateString(locale),
                      })}
                    </span>
                  </span>
                  <Button size="sm" disabled={disabled} onClick={() => onRestore(trashItemId(item))}>
                    {tCourseAdmin(locale, "course.admin.trash.restore")}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}
