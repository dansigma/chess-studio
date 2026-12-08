"use client";

import { useState } from "react";
import { positionProblem } from "@/src/chess/setup-fen";
import { START_FEN } from "@/src/chess/tree";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { PositionEditor } from "@/src/studio/PositionEditor";
import { Button } from "@/src/studio/ui/Button";
import { ChessboardIcon } from "@/src/studio/ui/ChessboardIcon";
import { Dialog } from "@/src/studio/ui/Dialog";
import { catalogPositionKey } from "../catalog-position";

export function CatalogPositionFilter({ locale, position, onChange }: {
  locale: SiteLocale;
  position: string | null;
  onChange: (position: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const title = tCourse(locale, "course.catalog.position");
  return (
    <div role="group" aria-label={title} className="flex flex-wrap gap-2">
      <Button size="sm" className="h-[30px]" onClick={() => setDraft(position ? `${position} 0 1` : START_FEN)}>
        <ChessboardIcon size={14} aria-hidden="true" />
        {position ? tCourse(locale, "course.catalog.position.edit") : title}
      </Button>
      {position && (
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          {tCourse(locale, "course.catalog.position.clear")}
        </Button>
      )}
      {draft !== null && (
        <PositionDialog
          locale={locale}
          title={title}
          fen={draft}
          onChange={setDraft}
          onClose={() => setDraft(null)}
          onApply={(key) => { onChange(key); setDraft(null); }}
        />
      )}
    </div>
  );
}

function PositionDialog({ locale, title, fen, onChange, onClose, onApply }: {
  locale: SiteLocale;
  title: string;
  fen: string;
  onChange: (fen: string) => void;
  onClose: () => void;
  onApply: (key: string) => void;
}) {
  const boardTheme = useStudioStore((state) => state.settings.boardTheme);
  const pieceSet = useStudioStore((state) => state.settings.pieceSet);
  const showCoordinates = useStudioStore((state) => state.settings.showCoordinates);
  const key = positionProblem(fen) ? null : catalogPositionKey(fen);

  return (
    <Dialog
      title={title}
      onClose={onClose}
      width="w-[30rem]"
      footer={
        <Button size="sm" variant="primary" disabled={!key} onClick={() => { if (key) onApply(key); }}>
          {tCourse(locale, "course.catalog.position.apply")}
        </Button>
      }
    >
      <PositionEditor
        advanced
        trackLegalMoves
        locale={locale}
        boardId="catalog-position"
        orientation="white"
        boardTheme={boardTheme}
        pieceSet={pieceSet}
        showCoordinates={showCoordinates}
        value={fen}
        onChange={onChange}
        error={key ? null : tCourse(locale, "course.catalog.position.invalid")}
        toolbarEnd={
          <Button size="sm" onClick={() => onChange(START_FEN)}>
            {tCourse(locale, "course.catalog.position.reset")}
          </Button>
        }
        className="flex h-[27rem] max-h-[66vh] min-h-0 flex-col overflow-y-auto rounded-lg border border-studio-border"
      />
    </Dialog>
  );
}
