"use client";

import { useMemo } from "react";
import { Chess } from "chess.js";
import { sanMovesFromPgn } from "@/src/chess/pgn-clean";
import { START_FEN } from "@/src/chess/tree";
import type { CourseColor } from "@/src/courses/types";
import { StudyBoard } from "@/src/courses/ui/StudyBoard";
import { tCourseAdmin } from "@/src/i18n/course-admin-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";

function formatMovesLine(sans: readonly string[]): string {
  const tokens: string[] = [];
  for (let i = 0; i < sans.length; i += 1) {
    if (i % 2 === 0) {
      tokens.push(`${Math.floor(i / 2) + 1}.${sans[i]}`);
    } else {
      tokens.push(sans[i]);
    }
  }
  return tokens.join(" ");
}

function parseRootLine(value: string): { valid: boolean; fen: string; moves: string[]; isFen: boolean } {
  const trimmed = value.trim();
  if (!trimmed) {
    return { valid: true, fen: START_FEN, moves: [], isFen: false };
  }
  if (trimmed.includes("/")) {
    try {
      const board = new Chess(trimmed);
      return { valid: true, fen: board.fen(), moves: [], isFen: true };
    } catch {
      return { valid: false, fen: START_FEN, moves: [], isFen: true };
    }
  }
  const board = new Chess();
  const moves: string[] = [];
  for (const san of sanMovesFromPgn(trimmed)) {
    try {
      moves.push(board.move(san).san);
    } catch {
      return { valid: false, fen: board.fen(), moves, isFen: false };
    }
  }
  return { valid: true, fen: board.fen(), moves, isFen: false };
}

export function RootLineBoardInput({
  value,
  onChange,
  orientation,
  disabled,
  locale,
}: {
  value: string;
  onChange: (next: string) => void;
  orientation: CourseColor;
  disabled?: boolean;
  locale: SiteLocale;
}) {
  const parsed = useMemo(() => parseRootLine(value), [value]);

  function handleMove(from: string, to: string): boolean {
    if (disabled || !parsed.valid) return false;
    try {
      const board = new Chess(parsed.fen);
      const played = board.move({ from, to, promotion: "q" });
      if (!played) return false;
      if (parsed.isFen) {
        onChange(board.fen());
      } else {
        onChange(formatMovesLine([...parsed.moves, played.san]));
      }
      return true;
    } catch {
      return false;
    }
  }

  function handleUndo() {
    if (disabled || parsed.isFen || parsed.moves.length === 0) return;
    onChange(formatMovesLine(parsed.moves.slice(0, -1)));
  }

  function handleReset() {
    if (disabled) return;
    onChange("");
  }

  return (
    <div className="grid gap-4 md:grid-cols-[minmax(0,1fr)_16rem]">
      <div className="space-y-2">
        <label className="block text-caption text-studio-muted">
          {tCourseAdmin(locale, "course.admin.ai.rootLine")}
          <input
            type="text"
            value={value}
            disabled={disabled}
            onChange={(event) => onChange(event.target.value)}
            placeholder={tCourseAdmin(locale, "course.admin.ai.rootLinePlaceholder")}
            className="mt-1 w-full rounded-lg border border-studio-border bg-studio-chrome px-3 py-2 text-body text-studio-fg"
          />
        </label>
        <p className="text-caption text-studio-faint">
          {tCourseAdmin(locale, "course.admin.ai.rootLineHint")}
        </p>
        {!parsed.valid && (
          <p role="alert" className="text-caption text-studio-warning-fg">
            {tCourseAdmin(locale, "course.admin.ai.rootLineInvalid")}
          </p>
        )}
        <div className="flex flex-wrap gap-2 pt-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled || parsed.isFen || parsed.moves.length === 0}
            onClick={handleUndo}
          >
            {tCourseAdmin(locale, "course.admin.ai.rootLineUndo")}
          </Button>
          <Button
            variant="ghost"
            size="sm"
            disabled={disabled || value.trim().length === 0}
            onClick={handleReset}
          >
            {tCourseAdmin(locale, "course.admin.ai.rootLineReset")}
          </Button>
        </div>
      </div>
      <div className="w-full max-w-[16rem] aspect-square">
        <StudyBoard
          id="ai-chapter-root-board"
          fen={parsed.fen}
          orientation={orientation}
          interactive={!disabled && parsed.valid}
          onMove={handleMove}
        />
      </div>
    </div>
  );
}
