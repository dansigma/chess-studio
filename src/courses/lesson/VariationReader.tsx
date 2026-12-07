"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { BookOpen } from "lucide-react";
import { START_FEN } from "@/src/chess/tree";
import { tCourse } from "@/src/i18n/course-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { MoveNavBar } from "@/src/studio/ui/MoveNavBar";
import type { LessonFrame } from "../lesson";
import type { CourseColor } from "../types";
import { PlayFromHereButton } from "../ui/PlayFromHereButton";
import { StudyBoard } from "../ui/StudyBoard";
import { LessonMoveList, LessonMoveStrip } from "./LessonMoveList";
import { ShortcutsDialog } from "./ShortcutsDialog";
import type { LessonVideo } from "./LessonVideoPanel";
import { StudyLayout } from "./StudyLayout";
import { courseMoveNavLabels, StudyTransport } from "./StudyTransport";
import { lessonShortcut } from "./model";

export function VariationReader({
  id, title, courseTitle, courseHref, color, frames, locale, videoUrl, videoTitle, videos, watched, onWatched,
}: {
  id: string;
  title: string;
  courseTitle: string;
  courseHref: string;
  color: CourseColor;
  frames: LessonFrame[];
  locale: SiteLocale;
  videoUrl?: string;
  videoTitle: string;
  videos?: LessonVideo[];
  watched?: Readonly<Record<string, { percent: number } | undefined>>;
  onWatched?: (id: string, percent: number) => void;
}) {
  const [step, setStep] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [showShortcuts, setShowShortcuts] = useState(false);
  const last = Math.max(frames.length - 1, 0);
  const frame = frames[Math.min(step, last)];

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const action = lessonShortcut(event, { dialogOpen: showShortcuts });
      if (!action || action === "primary") return;
      event.preventDefault();
      switch (action) {
        case "start": setStep(0); break;
        case "end": setStep(last); break;
        case "back": setStep((value) => Math.max(0, value - 1)); break;
        case "forward": setStep((value) => Math.min(last, value + 1)); break;
        case "flip": setFlipped((value) => !value); break;
        case "help": setShowShortcuts(true); break;
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [last, showShortcuts]);

  const moveList = { locale, frames, reachedStep: last, viewStep: step, onSelect: setStep, showComments: true };
  return (
    <>
      <header className="shrink-0 border-b border-studio-border bg-studio-chrome px-4 py-3">
        <Link href={courseHref} className="text-caption text-studio-muted hover:text-studio-fg">{courseTitle}</Link>
        <div className="flex items-center gap-2">
          <h1 className="text-body font-semibold text-studio-fg">{title}</h1>
          <span className="inline-flex items-center gap-1 text-caption text-studio-muted"><BookOpen size={14} aria-hidden="true" />{tCourse(locale, "course.variation.reader")}</span>
          {frame ? (
            <span className="ml-auto">
              <PlayFromHereButton locale={locale} title={`${courseTitle} — ${title}`} fen={frame.fen} side={color} />
            </span>
          ) : null}
        </div>
      </header>
      <StudyLayout
        locale={locale}
        videoUrl={videoUrl}
        videoTitle={videoTitle}
        videos={videos}
        watched={watched}
        onWatched={onWatched}
        board={
          <StudyBoard
            id={`reader-${id}`}
            fen={frame?.fen ?? START_FEN}
            
            orientation={(color === "white") !== flipped ? "white" : "black"}
            marks={frame?.marks}
            interactive={false}
          />
        }
        boardControls={
          <>
            <MoveNavBar
              atStart={step === 0}
              canForward={step < last}
              canEnd={step < last}
              labels={courseMoveNavLabels(locale)}
              onStart={() => setStep(0)}
              onBack={() => setStep((value) => Math.max(0, value - 1))}
              onForward={() => setStep((value) => Math.min(last, value + 1))}
              onEnd={() => setStep(last)}
            />
            <StudyTransport
              locale={locale}
              onFlip={() => setFlipped(!flipped)}
              onHelp={() => setShowShortcuts(true)}
            />
          </>
        }
        controls={
          frames.length ? (
            <span className="ml-auto px-2 text-caption tabular-nums text-studio-muted">
              {tCourse(locale, "course.lesson.stepCounter", {
                current: formatInteger(locale, Math.min(step, last) + 1),
                total: formatInteger(locale, frames.length),
              })}
            </span>
          ) : null
        }
      >
        <LessonMoveList {...moveList} />
        <LessonMoveStrip {...moveList} />
      </StudyLayout>
      {showShortcuts ? <ShortcutsDialog locale={locale} onClose={() => setShowShortcuts(false)} /> : null}
    </>
  );
}
