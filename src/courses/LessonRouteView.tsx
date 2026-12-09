"use client";

import { useState } from "react";
import Link from "next/link";
import { importPgn } from "@/src/chess/pgn";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { CourseChrome } from "./CourseChrome";
import { SiteFooter } from "@/src/site/SiteFooter";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { DRILL_MOVE_PARAM } from "./difficult-moves";
import { lineStudentColor } from "./student-side";
import { lessonFrames, moveMatches, studentMoveCandidates, type LessonFrame } from "./lesson";
import { LessonView } from "./LessonView";
import { studentMoveKey } from "./move-progress";
import { useCourseContent, type ContentState } from "./use-course-content";
import { useUrlSearchParams } from "./use-url-params";
import type { Course } from "./types";
import { StudyBoard } from "./ui/StudyBoard";

type Props = { course: Course; variationId: string; initialContent?: ContentState };

export function LessonRouteView(props: Props) {
  // SIG-1714: URL params in state (CourseView pattern, SIG-1712) instead of
  // useSearchParams, which bailed this tree out of the ISR prerender to a
  // client-side Suspense fallback. The initial (empty) params render the
  // lesson — including its server text — on the server and on first
  // hydration; the effect in useUrlSearchParams then applies a
  // ?modo=treinar drill deep link.
  const params = useUrlSearchParams();
  const key = params.get("modo") === "treinar" ? params.get(DRILL_MOVE_PARAM) : null;
  return key ? <MoveDrill {...props} moveKey={key} /> : <LessonView {...props} />;
}

function MoveDrill({ course, variationId, moveKey, initialContent }: Props & { moveKey: string }) {
  const locale = usePreferencesStore((state) => state.locale);
  const content = useCourseContent(course, 0, true, initialContent);
  const line = content.chapters.flatMap((chapter) => chapter.variations).find(({ id }) => id === variationId);
  const frames = line?.pgn ? lessonFrames(importPgn(line.pgn).tree, course.color) : [];
  const step = frames.findIndex((frame) => studentMoveKey(frame) === moveKey);
  const lineHref = `/courses/${course.slug}/${variationId}`;

  return (
    <div className="min-h-full bg-studio-bg">
      <CourseChrome />
      <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-xl px-4 py-6 outline-none">
        <h1 className="text-title font-semibold text-studio-fg">{line?.title ?? course.title}</h1>
        <Link href={lineHref} className="text-body text-studio-accent-text hover:underline">
          {tCourse(locale, "course.difficult.openLine")}
        </Link>
        {content.status === "loading" ? <div className="mt-4 aspect-square animate-pulse rounded-lg bg-studio-hover" aria-busy="true" /> :
          step < 0 ? <p className="mt-4 text-body text-studio-muted">{tCourse(locale, "course.difficult.unavailable")}</p> :
          <DrillBoard key={moveKey} frame={frames[step]} correctFen={frames[step + 1].fen} orientation={lineStudentColor(course.color, frames[0].fen)} locale={locale} />}
      </main>
      <SiteFooter />
    </div>
  );
}

function DrillBoard({ frame, correctFen, orientation, locale }: {
  frame: LessonFrame;
  correctFen: string;
  orientation: Course["color"];
  locale: SiteLocale;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const [result, setResult] = useState<"correct" | "incorrect" | "alternative" | null>(null);
  const [promotions, setPromotions] = useState<string[]>([]);

  function answer(uci: string) {
    const correct = moveMatches(frame, uci);
    const alternative = !correct && Boolean(frame.alternatives?.some((move) => move.uci === uci));
    setResult(correct ? "correct" : alternative ? "alternative" : "incorrect");
    setSelected(null);
    setPromotions([]);
    return correct;
  }

  function tryMove(from: string, to: string) {
    const candidates = studentMoveCandidates(frame.fen, from, to);
    if (candidates.length > 1) {
      setPromotions(candidates);
      setSelected(null);
      return false;
    }
    return candidates.length === 1 && answer(candidates[0]);
  }

  return (
    <>
      <p role="status" className="mb-2 mt-4 text-body text-studio-fg">
        {tCourse(locale, result === "correct" ? "course.difficult.success" : result === "incorrect" ? "course.difficult.tryAgain" : result === "alternative" ? "course.lesson.alternativeMove" : "course.difficult.drill")}
      </p>
      <StudyBoard
        id="difficult-move"
        fen={result === "correct" ? correctFen : frame.fen}
        orientation={orientation}
        interactive={result !== "correct" && !promotions.length}
        canDragPiece={({ piece }) => piece.pieceType.startsWith(orientation === "white" ? "w" : "b")}
        squareStyles={selected ? { [selected]: { boxShadow: "inset 0 0 0 3px var(--studio-accent)" } } : {}}
        onMove={tryMove}
        onSquareClick={({ square, piece }) => {
          if (piece?.pieceType.startsWith(orientation === "white" ? "w" : "b")) {
            setSelected(selected === square ? null : square);
            setResult(null);
          } else if (selected) {
            tryMove(selected, square);
          }
        }}
      />
      {promotions.length ? (
        <div className="mt-2 flex flex-wrap gap-2">
          {promotions.map((uci) => {
            const piece = uci.slice(-1) as "q" | "r" | "b" | "n";
            return <button type="button" className="rounded border border-studio-border px-2 py-1" key={uci} onClick={() => answer(uci)}>
              {tCourse(locale, `course.difficult.promote.${piece}`)}
            </button>;
          })}
        </div>
      ) : null}
      {result === "correct" ? <button type="button" className="mt-2 rounded border border-studio-border px-2 py-1" onClick={() => setResult(null)}>
        {tCourse(locale, "course.difficult.tryAgain")}
      </button> : null}
    </>
  );
}
