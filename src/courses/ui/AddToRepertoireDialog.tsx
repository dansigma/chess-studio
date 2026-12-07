"use client";

import { GitBranch } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import type { CourseColor } from "../types";

/**
 * SIG-1646: confirmation before course lines go into the student's Studio
 * repertoire. It says what is added and that the course ladder and the
 * repertoire's spaced repetition are two independent schedules.
 */
export function AddToRepertoireDialog({
  locale,
  scope,
  lineCount,
  color,
  onConfirm,
  onClose,
}: {
  locale: SiteLocale;
  /** What is added: the course, chapter or line title. */
  scope: string;
  lineCount: number;
  color: CourseColor;
  onConfirm: () => void;
  onClose: () => void;
}) {
  const lines = lineCount === 1
    ? tCourse(locale, "course.catalog.lines.one")
    : tCourse(locale, "course.catalog.lines.other", { count: formatInteger(locale, lineCount) });
  return (
    <Dialog
      title={tCourse(locale, "course.studio.addDialog.title")}
      onClose={onClose}
      footer={
        <>
          <Button variant="ghost" onClick={onClose}>
            {tCourse(locale, "course.studio.addDialog.cancel")}
          </Button>
          <Button variant="primary" onClick={onConfirm}>
            <GitBranch size={14} aria-hidden="true" />
            {tCourse(locale, "course.studio.addDialog.confirm")}
          </Button>
        </>
      }
    >
      <div className="space-y-3 text-body text-studio-fg">
        <p>
          {tCourse(locale, "course.studio.addDialog.body", {
            scope,
            lines,
            color: tCourse(locale, color === "white" ? "course.catalog.color.white" : "course.catalog.color.black"),
          })}
        </p>
        <p className="text-caption text-studio-muted">{tCourse(locale, "course.studio.addDialog.merge")}</p>
        <p className="text-caption text-studio-muted">{tCourse(locale, "course.studio.addDialog.schedule")}</p>
      </div>
    </Dialog>
  );
}
