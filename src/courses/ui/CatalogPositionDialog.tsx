"use client";

import { positionProblem } from "@/src/chess/setup-fen";
import { START_FEN } from "@/src/chess/tree";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useStudioStore } from "@/src/store/studio-store";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { PositionEditor } from "@/src/studio/PositionEditor";
import { Button } from "@/src/studio/ui/Button";
import { Dialog } from "@/src/studio/ui/Dialog";
import { catalogPositionKey } from "../catalog-position";

// SIG-1729: split from CatalogPositionFilter so the catalog page does not
// statically import the Studio store / PositionEditor — this dialog (and
// its chunk) loads only when the visitor opens the position filter.
export function CatalogPositionDialog({
  locale,
  title,
  fen,
  onChange,
  onClose,
  onApply,
}: {
  locale: SiteLocale;
  title: string;
  fen: string;
  onChange: (fen: string) => void;
  onClose: () => void;
  onApply: (key: string | null) => void;
}) {
  useHydrateLocalSettingsOnce();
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
