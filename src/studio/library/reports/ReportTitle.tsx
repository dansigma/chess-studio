"use client";

import { useState } from "react";
import { Check, Pencil, X } from "lucide-react";
import type { SiteLocale } from "@/src/i18n/locale";
import { tReport } from "@/src/i18n/player-report-strings";
import type { PlayerReport } from "@/src/lib/player-reports";
import { IconButton } from "../../ui/Button";
import { usePlayerReportsStore } from "../player-reports-store";

export function ReportTitle({ report, locale, onOpen }: {
  report: PlayerReport;
  locale: SiteLocale;
  onOpen?: () => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const rename = tReport(locale, "rename");
  if (draft !== null) {
    return (
      <form className="flex min-w-0 items-center gap-1" onSubmit={(event) => {
        event.preventDefault();
        const name = draft.trim();
        if (!name) return;
        if (name !== report.name) usePlayerReportsStore.getState().rename(report.id, name);
        setDraft(null);
      }}>
        <input aria-label={rename} autoFocus value={draft} onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setDraft(null);
            }
          }}
          className="min-w-0 rounded border border-studio-border-strong bg-studio-bg px-2 py-1 font-semibold" />
        <IconButton size="sm" type="submit" label={tReport(locale, "save")} disabled={!draft.trim()}><Check size={14} /></IconButton>
        <IconButton size="sm" label={tReport(locale, "cancel")} onClick={() => setDraft(null)}><X size={14} /></IconButton>
      </form>
    );
  }
  return (
    <div className="flex min-w-0 items-center gap-1">
      {onOpen ? (
        <button type="button" className="min-w-0 truncate text-left font-semibold hover:underline" onClick={onOpen}>{report.name}</button>
      ) : <h2 className="min-w-0 break-words font-semibold">{report.name}</h2>}
      <IconButton size="sm" label={rename} onClick={() => setDraft(report.name)}><Pencil size={13} /></IconButton>
    </div>
  );
}
