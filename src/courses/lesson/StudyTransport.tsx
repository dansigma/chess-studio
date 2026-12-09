"use client";

import { ArrowUpDown, Keyboard } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { IconButton } from "@/src/studio/ui/Button";
import type { MoveNavLabels } from "@/src/studio/ui/MoveNavBar";

/** Labels for the shared `MoveNavBar` in the course study views. */
export function courseMoveNavLabels(locale: SiteLocale): MoveNavLabels {
  return {
    start: tCourse(locale, "course.lesson.transport.start"),
    back: tCourse(locale, "course.lesson.transport.back"),
    forward: tCourse(locale, "course.lesson.transport.forward"),
    end: tCourse(locale, "course.lesson.transport.end"),
  };
}

/**
 * SIG-1698: flip + shortcuts, shown after the `MoveNavBar` under the board
 * (StudyLayout's `boardControls` slot), set apart by a vertical divider.
 */
export function StudyTransport({
  locale,
  onFlip,
  onHelp,
}: {
  locale: SiteLocale;
  onFlip: () => void;
  onHelp: () => void;
}) {
  return (
    <>
      <div role="separator" aria-orientation="vertical" className="mx-1 h-5 w-px shrink-0 bg-studio-border-strong" />
      <IconButton size="lg" label={tCourse(locale, "course.lesson.flip")} shortcut="F" onClick={onFlip}>
        <ArrowUpDown size={18} aria-hidden="true" />
      </IconButton>
      <IconButton size="lg" label={tCourse(locale, "course.lesson.shortcuts.open")} shortcut="?" onClick={onHelp}>
        <Keyboard size={18} aria-hidden="true" />
      </IconButton>
    </>
  );
}
