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

// Single in-flight/resolved load shared across instances (see SiteHeader):
// reopening the filter cannot start duplicate chunk loads. Cleared on
// failure so the next click retries instead of staying broken.
let positionDialogPromise: Promise<ComponentType<CatalogPositionDialogProps>> | null = null;

function loadPositionDialog(): Promise<ComponentType<CatalogPositionDialogProps>> {
  positionDialogPromise ??= import("./CatalogPositionDialog").then((mod) => mod.CatalogPositionDialog);
  return positionDialogPromise;
}

export function CatalogPositionFilter({ locale, position, onChange }: {
  locale: SiteLocale;
  position: string | null;
  onChange: (position: string | null) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  // SIG-1729: the position dialog chunk (PositionEditor + Studio store)
  // loads only when the visitor opens the filter, keeping it out of the
  // catalog's first-visit JS. A failed chunk load surfaces the unavailable
  // message instead of silently doing nothing.
  const [PositionDialog, setPositionDialog] = useState<ComponentType<CatalogPositionDialogProps> | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  useEffect(() => {
    if (draft === null || PositionDialog || loadFailed) {
      return;
    }
    let cancel = false;
    void loadPositionDialog()
      .then((Dialog) => {
        if (!cancel) {
          setPositionDialog(() => Dialog);
        }
      })
      .catch(() => {
        positionDialogPromise = null;
        if (!cancel) {
          setLoadFailed(true);
        }
      });
    return () => {
      cancel = true;
    };
  }, [draft, PositionDialog, loadFailed]);
  const title = tCourse(locale, "course.catalog.position");
  return (
    <div role="group" aria-label={title} className="flex flex-wrap gap-2">
      <Button
        size="sm"
        className="h-[30px]"
        onClick={() => {
          setLoadFailed(false);
          setDraft(position ? `${position} 0 1` : START_FEN);
        }}
      >
        <ChessboardIcon size={14} aria-hidden="true" />
        {position ? tCourse(locale, "course.catalog.position.edit") : title}
      </Button>
      {position && (
        <Button size="sm" variant="ghost" onClick={() => onChange(null)}>
          {tCourse(locale, "course.catalog.position.clear")}
        </Button>
      )}
      {draft !== null && loadFailed ? (
        <p role="alert" className="w-full text-body text-studio-warning-fg">
          {tCourse(locale, "course.catalog.position.error")}
        </p>
      ) : null}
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
