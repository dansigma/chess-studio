"use client";

import { Swords } from "lucide-react";
import { writeCourseStudyImport } from "@/src/chess/share-board";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { playFromHereImport } from "../studio-bridge";
import type { CourseColor } from "../types";

/** SIG-1646: writes the Studio import for `fen` and navigates there. */
export function playFromHere(
  title: string,
  fen: string,
  side: CourseColor,
  navigate: (href: string) => void = (href) => window.location.assign(href),
): void {
  if (writeCourseStudyImport(playFromHereImport(title, fen, side))) navigate("/studio");
}

/**
 * SIG-1646: opens the Studio on a fresh game from `fen`, the student's side
 * preselected. `navigate` defaults to a full navigation so the button also
 * works where no Next router is mounted (the reader, the review).
 */
export function PlayFromHereButton({
  locale,
  title,
  fen,
  side,
  navigate = (href) => window.location.assign(href),
  onPointerEnter,
  onPointerLeave,
  onFocus,
  onBlur,
}: {
  locale: SiteLocale;
  title: string;
  fen: string;
  side: CourseColor;
  navigate?: (href: string) => void;
  onPointerEnter?: () => void;
  onPointerLeave?: () => void;
  onFocus?: () => void;
  onBlur?: () => void;
}) {
  return (
    <Button
      variant="secondary"
      size="sm"
      className="shrink-0"
      aria-label={tCourse(locale, "course.studio.playFromHereAria")}
      onPointerEnter={onPointerEnter}
      onPointerLeave={onPointerLeave}
      onFocus={onFocus}
      onBlur={onBlur}
      onClick={() => playFromHere(title, fen, side, navigate)}
    >
      <Swords size={14} aria-hidden />
      {tCourse(locale, "course.studio.playFromHere")}
    </Button>
  );
}
