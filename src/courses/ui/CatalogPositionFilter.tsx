"use client";

import { useEffect, useState, type ComponentType } from "react";
import { START_FEN } from "@/src/chess/tree";
import { tCourse } from "@/src/i18n/course-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import { ChessboardIcon } from "@/src/studio/ui/ChessboardIcon";

type CatalogPositionDialogProps = {
  locale: SiteLocale;
  title: string;
  fen: string;
  onChange: (fen: string) => void;
  onClose: () => void;
  onApply: (key: string | null) => void;
};

export function CatalogPositionFilter({ locale, position, onChange }: {
  locale: SiteLocale;
  position: string | null;
  onChange: (position: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // SIG-1729: the position dialog chunk (PositionEditor + Studio store)
  // loads only when the visitor opens the filter, keeping it out of the
  // catalog's first-visit JS.
  const [PositionDialog, setPositionDialog] = useState<ComponentType<CatalogPositionDialogProps> | null>(null);
  useEffect(() => {
    if (draft === null || PositionDialog) {
      return;
    }
    let cancel = false;
    void import("./CatalogPositionDialog")
      .then((mod) => {
        if (!cancel) {
          setPositionDialog(() => mod.CatalogPositionDialog);
        }
      })
      .catch(() => undefined);
    return () => {
      cancel = true;
    };
  }, [draft, PositionDialog]);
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
      {draft !== null && PositionDialog && (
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
