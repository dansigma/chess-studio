"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { ArrowUpDown } from "lucide-react";
import { playMoveSound } from "@/src/chess/move-sound";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { Button, IconButton } from "@/src/studio/ui/Button";
import { classifyStudentMove } from "../lesson.ts";
import { colorToSide, lineStudentColor } from "../student-side";
import type { Course } from "../types";
import { PlayFromHereButton } from "../ui/PlayFromHereButton";
import { StudyBoard } from "../ui/StudyBoard";
import { lessonShortcut } from "./model";
import { guideComment, moveArrow } from "./session.ts";
import { StudyLayout } from "./StudyLayout";
import type { ReviewItem } from "./review-session";

/** Pause before the board lets the student answer, so the opponent's move is seen. */
const OPPONENT_MS = 450;
/** The right move stays on the board this long after a correct answer. */
const CORRECT_MS = 500;

type Phase = "opponent" | "waiting" | "correct" | "missed";

/**
 * SIG-1640: one due move. The board jumps to the position before the move,
 * plays the opponent's last move (if any) and waits, with no text and no
 * arrows. The first attempt decides the grade: a right move is reported
 * through `onAnswer(true)`, a wrong one pauses with the right-move arrow and
 * author comment until the student clicks Continue (or presses Enter/Space),
 * then reports `onAnswer(false)`. An accepted alternative is a soft fail: a
 * short notice and the student tries again, without a mistake.
 */
export function ReviewMove({
  locale,
  course,
  item,
  autoFocusBoard = false,
  onAnswer,
}: {
  locale: SiteLocale;
  course: Course;
  item: ReviewItem;
  autoFocusBoard?: boolean;
  onAnswer: (correct: boolean) => void;
}) {
  const { frames, step } = item.move;
  const frame = frames[step];
  const previous = step > 0 ? frames[step - 1] : null;
  const [phase, setPhase] = useState<Phase>(previous ? "opponent" : "waiting");
  const [notice, setNotice] = useState("");
  const [selected, setSelected] = useState<string | null>(null);
  const [flipped, setFlipped] = useState(false);
  // SIG-1646: hovering or focusing "Play from here" pauses the move to the next item.
  const [held, setHeld] = useState(false);
  const moveSound = useStudioStore((state) => state.settings.moveSound);
  const studentColor = lineStudentColor(course.color, frames[0].fen);
  const studentSide = colorToSide(studentColor);
  const waiting = phase === "waiting";
  const continueButtonRef = useRef<HTMLButtonElement>(null);
  const boardContainerRef = useRef<HTMLDivElement>(null);
  const continuedRef = useRef(false);

  const latest = useRef({ onAnswer, moveSound });
  useEffect(() => {
    latest.current = { onAnswer, moveSound };
  });

  function continueAfterMiss() {
    if (continuedRef.current) {
      return;
    }
    continuedRef.current = true;
    latest.current.onAnswer(false);
  }

  // Return focus to the board container when moving on from a prior mistake.
  useEffect(() => {
    if (autoFocusBoard) {
      boardContainerRef.current?.focus();
    }
  }, [autoFocusBoard]);

  // SIG-1682: focus "Continuar" on a mistake so Enter/Space advances cleanly.
  useEffect(() => {
    if (phase !== "missed") {
      return;
    }
    continueButtonRef.current?.focus();
    function onKey(event: KeyboardEvent) {
      if (lessonShortcut(event) !== "primary") {
        return;
      }
      event.preventDefault();
      continueAfterMiss();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [phase]);

  // The opponent's move appears after a short pause (none with reduced motion).
  useEffect(() => {
    if (phase !== "opponent") {
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const timer = window.setTimeout(() => {
      if (latest.current.moveSound) {
        playMoveSound();
      }
      setPhase("waiting");
    }, reduced ? 0 : OPPONENT_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // After a correct answer the parent moves to the next item.
  // A missed move pauses until the student clicks Continue (SIG-1682).
  useEffect(() => {
    if (phase !== "correct" || held) {
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const timer = window.setTimeout(
      () => latest.current.onAnswer(true),
      reduced ? 0 : CORRECT_MS,
    );
    return () => window.clearTimeout(timer);
  }, [phase, held]);

  function tryStudentMove(from: string, to: string): boolean {
    if (!waiting || !frame?.move?.student || from === to) {
      return false;
    }
    const result = classifyStudentMove(frame, from, to);
    setSelected(null);
    if (result === "alternative") {
      setNotice(tCourse(locale, "course.lesson.alternativeMove"));
      return false;
    }
    if (result === "wrong") {
      setNotice(tCourse(locale, "course.lesson.quiz.answer", { move: frame.move.san }));
      setPhase("missed");
      return false;
    }
    if (latest.current.moveSound) {
      playMoveSound();
    }
    setNotice("");
    setPhase("correct");
    return true;
  }

  const dests = useMemo(() => {
    if (!selected || !waiting) {
      return [] as string[];
    }
    try {
      return new Chess(frame.fen)
        .moves({ square: selected as Square, verbose: true })
        .map((move) => move.to);
    } catch {
      return [] as string[];
    }
  }, [frame.fen, selected, waiting]);

  const squareStyles: Record<string, { boxShadow?: string; backgroundImage?: string }> = {};
  if (selected) {
    squareStyles[selected] = { boxShadow: "inset 0 0 0 3px rgba(255, 255, 255, 0.55)" };
  }
  for (const square of dests) {
    squareStyles[square] = {
      backgroundImage: "radial-gradient(circle, rgba(0,0,0,0.28) 22%, transparent 23%)",
    };
  }

  const answered = phase === "correct" || phase === "missed";
  const fen =
    phase === "opponent" && previous
      ? previous.fen
      : phase === "correct" && frames[step + 1]
        ? frames[step + 1].fen
        : frame.fen;
  const arrows = phase === "missed" ? moveArrow(frame) : [];
  const revealComment = phase === "missed" ? guideComment(frames, step) : "";
  const orientation = (studentColor === "white") !== flipped ? "white" : "black";

  return (
    <StudyLayout
      locale={locale}
      videoUrl={undefined}
      videoTitle={item.move.chapterTitle}
      board={
        <div ref={boardContainerRef} tabIndex={-1} className="size-full outline-none">
          <StudyBoard
            id={`review-${item.move.variationId}-${step}-${item.retry ? "retry" : "first"}`}
            fen={fen}
            orientation={orientation}
            arrows={arrows}
            squareStyles={squareStyles}
            interactive={waiting}
            canDragPiece={({ piece }) => (piece.pieceType.startsWith("w") ? "w" : "b") === studentSide}
            onMove={tryStudentMove}
            onSquareClick={({ square, piece }) => {
              if (selected && dests.includes(square)) {
                tryStudentMove(selected, square);
                return;
              }
              if (piece && (piece.pieceType.startsWith("w") ? "w" : "b") === studentSide) {
                setSelected(square);
                return;
              }
              setSelected(null);
            }}
          />
        </div>
      }
      controls={
        <>
          <IconButton label={tCourse(locale, "course.lesson.flip")} onClick={() => setFlipped((value) => !value)}>
            <ArrowUpDown size={14} aria-hidden="true" />
          </IconButton>
          {answered ? (
            // Only once the move is answered: the position then includes the answer.
            <PlayFromHereButton
              locale={locale}
              title={`${course.title} — ${item.move.chapterTitle}`}
              fen={fen}
              side={studentColor}
              onPointerEnter={() => setHeld(true)}
              onPointerLeave={() => setHeld(false)}
              onFocus={() => setHeld(true)}
              onBlur={() => setHeld(false)}
            />
          ) : null}
        </>
      }
      footer={
        phase === "missed" ? (
          <Button
            ref={continueButtonRef}
            variant="primary"
            className="max-sm:h-11"
            data-review-continue
            onClick={continueAfterMiss}
          >
            {tCourse(locale, "course.review.continue")}
          </Button>
        ) : undefined
      }
    >
      <div className="space-y-3 p-4 text-body leading-relaxed text-studio-fg" aria-live="polite">
        {notice ? (
          <p role="alert" className="rounded-lg bg-studio-warning-bg px-3 py-2 text-studio-warning-fg">
            {notice}
          </p>
        ) : null}
        {revealComment ? (
          <p data-review-reveal-comment className="text-studio-comment">
            {revealComment}
          </p>
        ) : null}
      </div>
    </StudyLayout>
  );
}
