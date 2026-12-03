"use client";

import { useState } from "react";
import { START_FEN } from "@/src/chess/tree";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { PositionEditor } from "@/src/studio/PositionEditor";
import { Button } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import { exercisePositionProblem } from "../exercise";

/** SIG-1647: set up a position on a board to start a new exercise. */
export function ExercisePositionDialog({ locale, onApply, onClose }: {
  locale: SiteLocale;
  onApply: (fen: string) => void;
  onClose: () => void;
}) {
  const [fen, setFen] = useState(START_FEN);
  const boardTheme = useStudioStore((state) => state.settings.boardTheme);
  const pieceSet = useStudioStore((state) => state.settings.pieceSet);
  const showCoordinates = useStudioStore((state) => state.settings.showCoordinates);
  const valid = !exercisePositionProblem(fen);
  return (
    <Dialog
      title={tCourseAdmin(locale, "course.admin.line.exercise.title")}
      onClose={onClose}
      width="w-[30rem]"
      footer={
        <Button size="sm" variant="primary" disabled={!valid} onClick={() => onApply(fen)}>
          {tCourseAdmin(locale, "course.admin.line.exercise.apply")}
        </Button>
      }
    >
      <PositionEditor
        advanced
        trackLegalMoves
        locale={locale}
        boardId="course-exercise-position"
        orientation="white"
        boardTheme={boardTheme}
        pieceSet={pieceSet}
        showCoordinates={showCoordinates}
        value={fen}
        onChange={setFen}
        error={valid ? null : tCourseAdmin(locale, "course.admin.line.exercise.invalid")}
        toolbarEnd={
          <Button size="sm" onClick={() => setFen(START_FEN)}>
            {tCourseAdmin(locale, "course.admin.line.exercise.reset")}
          </Button>
        }
        className="flex h-[27rem] max-h-[66vh] min-h-0 flex-col overflow-y-auto rounded-lg border border-studio-border"
      />
    </Dialog>
  );
}
