"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Chess, type Square } from "chess.js";
import { FlipVertical2 } from "lucide-react";
import { playMoveSound } from "@/src/chess/move-sound";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { IconButton } from "@/src/studio/ui/Button";
import { classifyStudentMove } from "../lesson.ts";
import { colorToSide, lineStudentColor } from "../student-side";
import type { Course } from "../types";
import { PlayFromHereButton } from "../ui/PlayFromHereButton";
import { StudyBoard } from "../ui/StudyBoard";
import { StudyLayout } from "./StudyLayout";
import type { ReviewItem } from "./review-session";

/** Pause before the board lets the student answer, so the opponent's move is seen. */
const OPPONENT_MS = 450;
/** The right move stays on the board this long after a correct answer or a miss. */
const CORRECT_MS = 500;
const MISSED_MS = 1500;

type Phase = "opponent" | "waiting" | "correct" | "missed";

/**
 * SIG-1640: one due move. The board jumps to the position before the move,
 * plays the opponent's last move (if any) and waits, with no text and no
 * arrows. The first attempt decides the grade: a right move is reported
 * through `onAnswer(true)`, a wrong one shows the right move for a moment and
 * reports `onAnswer(false)`. An accepted alternative is a soft fail: a short
 * notice and the student tries again, without a mistake.
 */
export function ReviewMove({
  locale,
  course,
  item,
  onAnswer,
}: {
  locale: SiteLocale;
  course: Course;
  item: ReviewItem;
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

  const latest = useRef({ onAnswer, moveSound });
  useEffect(() => {
    latest.current = { onAnswer, moveSound };
  });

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

  // After the answer the parent moves to the next item.
  useEffect(() => {
    if ((phase !== "correct" && phase !== "missed") || held) {
      return;
    }
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches ?? false;
    const timer = window.setTimeout(
      () => latest.current.onAnswer(phase === "correct"),
      reduced ? 0 : phase === "correct" ? CORRECT_MS : MISSED_MS,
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
    if (latest.current.moveSound) {
      playMoveSound();
    }
    if (result === "wrong") {
      setNotice(tCourse(locale, "course.lesson.quiz.answer", { move: frame.move.san }));
      setPhase("missed");
      return false;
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
  const fen = phase === "opponent" && previous ? previous.fen : answered && frames[step + 1] ? frames[step + 1].fen : frame.fen;
  const orientation = (studentColor === "white") !== flipped ? "white" : "black";

  return (
    <StudyLayout
      locale={locale}
      videoUrl={undefined}
      videoTitle={item.move.chapterTitle}
      board={
        <StudyBoard
          id={`review-${item.move.variationId}-${step}-${item.retry ? "retry" : "first"}`}
          fen={fen}
          orientation={orientation}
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
      }
      controls={
        <>
          <IconButton label={tCourse(locale, "course.lesson.flip")} onClick={() => setFlipped((value) => !value)}>
            <FlipVertical2 size={15} />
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
    >
      <div className="space-y-3 p-4 text-body leading-relaxed text-studio-fg" aria-live="polite">
        {notice ? (
          <p role="alert" className="rounded-lg bg-studio-warning-bg px-3 py-2 text-studio-warning-fg">
            {notice}
          </p>
        ) : null}
      </div>
    </StudyLayout>
  );
}
