"use client";

import type { ReactNode } from "react";
import { Pause, Play, RotateCcw, Settings2 } from "lucide-react";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { IconButton } from "./ui/Button";

export type EngineHeaderProps = {
  locale: SiteLocale;
  running: boolean;
  isPaused: boolean;
  failed?: boolean;
  startLabel: string;
  pauseLabel: string;
  onTogglePlay: () => void;
  evalLabel: string;
  nameSlot: ReactNode;
  statusLine: string;
  coresCount: number;
  onRestart?: () => void;
  actionsSlot?: ReactNode;
  settingsLabel: string;
  closeSettingsLabel: string;
  settingsOpen: boolean;
  onToggleSettings: () => void;
  onCloseSettings: () => void;
  settingsContent: ReactNode;
  className?: string;
};

/**
 * Shared 32px control header for an engine block (play/pause, eval, bold name,
 * status + core count, optional actions, and settings gear popover).
 */
export function EngineHeader({
  locale,
  running,
  isPaused,
  failed = false,
  startLabel,
  pauseLabel,
  onTogglePlay,
  evalLabel,
  nameSlot,
  statusLine,
  coresCount,
  onRestart,
  actionsSlot,
  settingsLabel,
  closeSettingsLabel,
  settingsOpen,
  onToggleSettings,
  onCloseSettings,
  settingsContent,
  className = "",
}: EngineHeaderProps) {
  const coresLabel =
    coresCount === 1
      ? tPanels(locale, "engine.cores.short.one", { count: coresCount })
      : tPanels(locale, "engine.cores.short.other", { count: coresCount });

  return (
    <div className={`flex h-8 shrink-0 items-center gap-1.5 border-b border-studio-border pl-1 pr-1.5 ${className}`}>
      <IconButton
        size="sm"
        label={isPaused ? startLabel : pauseLabel}
        active={running}
        onClick={onTogglePlay}
      >
        {isPaused ? <Play size={13} fill="currentColor" /> : <Pause size={13} fill="currentColor" />}
      </IconButton>
      <span
        className="min-w-[3.25rem] text-[16px] font-bold leading-none tabular-nums text-studio-fg"
        aria-hidden="true"
      >
        {evalLabel || "–"}
      </span>
      {evalLabel ? (
        <span className="sr-only">{tPanels(locale, "engine.evaluation", { label: evalLabel })}</span>
      ) : null}
      {nameSlot}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-caption tabular-nums text-studio-faint" role="status">
        {running ? (
          <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-studio-success" aria-hidden="true" />
        ) : null}
        <span className="truncate">{statusLine}</span>
        <span className="shrink-0 whitespace-nowrap">{coresLabel}</span>
        {failed && onRestart ? (
          <button
            type="button"
            className="shrink-0 rounded-md border border-studio-border-strong px-1.5 py-0.5 text-caption font-medium text-studio-fg hover:bg-studio-hover"
            onClick={onRestart}
          >
            <span className="inline-flex items-center gap-1">
              <RotateCcw size={12} aria-hidden="true" />
              {tPanels(locale, "engine.restart")}
            </span>
          </button>
        ) : null}
      </div>
      {actionsSlot}
      <div className="relative">
        <IconButton
          size="sm"
          label={settingsLabel}
          active={settingsOpen}
          aria-expanded={settingsOpen}
          onClick={onToggleSettings}
        >
          <Settings2 size={14} />
        </IconButton>
        {settingsOpen ? (
          <>
            <button
              type="button"
              className="fixed inset-0 z-10 cursor-default"
              aria-label={closeSettingsLabel}
              onClick={onCloseSettings}
            />
            <div
              role="dialog"
              aria-label={settingsLabel}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  onCloseSettings();
                }
              }}
              className="absolute right-0 top-7 z-20 flex w-64 flex-col gap-3 rounded-[9px] border border-studio-border-strong bg-studio-elevated p-3 shadow-2xl"
            >
              {settingsContent}
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

export function SharedCoresBar({
  locale,
  stockfishThreads,
  plentychessThreads,
  totalCores,
}: {
  locale: SiteLocale;
  stockfishThreads: number;
  plentychessThreads: number;
  totalCores: number;
}) {
  const sum = stockfishThreads + plentychessThreads;
  const overLimit = sum > totalCores;
  const free = Math.max(0, totalCores - sum);
  const denom = Math.max(1, overLimit ? sum : totalCores);
  const sfPct = (stockfishThreads / denom) * 100;
  const pcPct = (plentychessThreads / denom) * 100;

  return (
    <div className="mt-1.5 flex flex-col gap-1">
      <div
        className="flex h-1.5 w-full overflow-hidden rounded-full bg-studio-hover-strong"
        aria-hidden="true"
      >
        <div
          className={overLimit ? "h-full bg-studio-warning-fg" : "h-full bg-studio-accent"}
          style={{ width: `${sfPct}%` }}
        />
        <div
          className={overLimit ? "h-full bg-studio-warning-fg/60" : "h-full bg-studio-success"}
          style={{ width: `${pcPct}%` }}
        />
      </div>
      <p
        data-cores-warning={overLimit ? "" : undefined}
        className={`text-caption tabular-nums ${
          overLimit ? "text-studio-warning-fg" : "text-studio-faint"
        }`}
      >
        {overLimit
          ? tPanels(locale, "engine.cores.splitOver", {
              sf: stockfishThreads,
              pc: plentychessThreads,
              sum,
              total: totalCores,
            })
          : tPanels(locale, "engine.cores.splitFree", {
              sf: stockfishThreads,
              pc: plentychessThreads,
              free,
              total: totalCores,
            })}
      </p>
    </div>
  );
}
