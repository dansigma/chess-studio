"use client";

import Link from "next/link";
import { ArrowUpDown, Keyboard, RotateCcw, SkipForward, X } from "lucide-react";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { IconButton, buttonClasses } from "@/src/studio/ui/Button";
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

function Separator() {
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      className="mx-1 h-5 w-px shrink-0 bg-studio-border-strong"
    />
  );
}

/**
 * SIG-1698: flip + shortcuts, shown after the `MoveNavBar` under the board
 * (StudyLayout's `boardControls` slot), set apart by a vertical divider.
 *
 * SIG-1787: the lesson also passes the contextual actions that complete the
 * transport row under the board — repeat the current pass, jump to the next
 * variation and exit to the course. Each is optional: the informational
 * reader keeps the flip/shortcuts pair alone. The labelled links collapse
 * to icon-only below `sm` so the row still fits a phone next to the move
 * bar (their full names stay the accessible names).
 */
export function StudyTransport({
  locale,
  onFlip,
  onHelp,
  onRepeat,
  repeatDisabled = false,
  nextHref,
  exitHref,
}: {
  locale: SiteLocale;
  onFlip: () => void;
  onHelp: () => void;
  /** SIG-1787: restart the current pass from the first frame. */
  onRepeat?: () => void;
  repeatDisabled?: boolean;
  /** SIG-1787: link to the next variation (study filter already applied). */
  nextHref?: string;
  /** SIG-1787: link out of the lesson (the course page, filter applied). */
  exitHref?: string;
}) {
  const contextualLink = buttonClasses({
    variant: "secondary",
    size: "sm",
    className: "max-sm:size-9 max-sm:px-0",
  });
  return (
    <>
      {onRepeat ? (
        <>
          <Separator />
          <IconButton
            size="lg"
            label={tCourse(locale, "course.lesson.transport.repeat")}
            disabled={repeatDisabled}
            onClick={onRepeat}
          >
            <RotateCcw size={18} aria-hidden="true" />
          </IconButton>
        </>
      ) : null}
      {nextHref ? (
        <Link
          href={nextHref}
          data-transport-next-variation=""
          className={contextualLink}
        >
          <SkipForward size={14} aria-hidden="true" className="shrink-0" />
          <span className="sr-only sm:not-sr-only">
            {tCourse(locale, "course.lesson.transport.nextVariation")}
          </span>
        </Link>
      ) : null}
      {exitHref ? (
        <Link href={exitHref} data-transport-exit="" className={contextualLink}>
          <X size={14} aria-hidden="true" className="shrink-0" />
          <span className="sr-only md:not-sr-only">
            {tCourse(locale, "course.lesson.backToCourse")}
          </span>
        </Link>
      ) : null}
      <Separator />
      <IconButton size="lg" label={tCourse(locale, "course.lesson.flip")} shortcut="F" onClick={onFlip}>
        <ArrowUpDown size={18} aria-hidden="true" />
      </IconButton>
      <IconButton size="lg" label={tCourse(locale, "course.lesson.shortcuts.open")} shortcut="?" onClick={onHelp}>
        <Keyboard size={18} aria-hidden="true" />
      </IconButton>
    </>
  );
}
