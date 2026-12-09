"use client";

import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Pause, Play, RotateCcw, Settings2 } from "lucide-react";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { IconButton } from "./ui/Button";
import { MenuSurface } from "./ui/Menu";
import { DIALOG_FOCUSABLE_SELECTOR } from "./ui/use-dialog-focus";

export const ENGINE_SETTINGS_VIEWPORT_MARGIN = 8;
const ENGINE_SETTINGS_GAP = 4;

/**
 * SIG-1750: place the settings popover below the gear button, aligned to its
 * right edge; flip above (and clamp to the viewport) when below would clip.
 * Pure so the collision math is unit-testable without layout.
 */
export function resolveEngineSettingsPosition(
  triggerRect: { top: number; bottom: number; right: number },
  popoverSize: { width: number; height: number },
  viewport: { width: number; height: number },
): { top: number; left: number } {
  const margin = ENGINE_SETTINGS_VIEWPORT_MARGIN;
  const belowTop = triggerRect.bottom + ENGINE_SETTINGS_GAP;
  const fitsBelow = belowTop + popoverSize.height <= viewport.height - margin;
  const preferredTop = fitsBelow
    ? belowTop
    : triggerRect.top - popoverSize.height - ENGINE_SETTINGS_GAP;
  const top = Math.max(
    margin,
    Math.min(preferredTop, Math.max(margin, viewport.height - popoverSize.height - margin)),
  );
  const preferredLeft = triggerRect.right - popoverSize.width;
  const left = Math.max(
    margin,
    Math.min(preferredLeft, Math.max(margin, viewport.width - popoverSize.width - margin)),
  );
  return { top, left };
}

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

  // SIG-1750: the popover portals to <body> so the dock panel cannot clip it.
  // Escape is owned here (window capture, like the MenuBar) because focus may
  // sit on the gear button or anywhere inside the form — the old handler on
  // the popover div only fired when focus was already inside it.
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const settingsPopoverRef = useRef<HTMLDivElement>(null);
  const settingsId = useId();
  const onCloseSettingsRef = useRef(onCloseSettings);
  useEffect(() => {
    onCloseSettingsRef.current = onCloseSettings;
  }, [onCloseSettings]);

  useEffect(() => {
    if (!settingsOpen) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }
      // SIG-1750: only consume Escape when this popover is topmost. A modal
      // dialog, another menu, or another data-escape-defer layer (the marker
      // Dialog/BottomSheet defer to) owns the first press, as does any other
      // dialog the event originates in.
      const target = event.target instanceof HTMLElement ? event.target : null;
      const targetDialog = target?.closest('[role="dialog"]');
      if (targetDialog && targetDialog.id !== settingsId) {
        return;
      }
      if (document.querySelector('[aria-modal="true"]')) {
        return;
      }
      if (document.querySelector('[role="menu"]')) {
        return;
      }
      const deferredElsewhere = Array.from(document.querySelectorAll("[data-escape-defer]")).some(
        (element) => element !== settingsPopoverRef.current,
      );
      if (deferredElsewhere) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      onCloseSettingsRef.current();
      settingsButtonRef.current?.focus({ preventScroll: true });
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [settingsOpen, settingsId]);

  useLayoutEffect(() => {
    if (!settingsOpen) {
      return;
    }
    const position = () => {
      const trigger = settingsButtonRef.current;
      const popover = settingsPopoverRef.current;
      if (!trigger || !popover) {
        return;
      }
      const triggerRect = trigger.getBoundingClientRect();
      const popoverRect = popover.getBoundingClientRect();
      const { top, left } = resolveEngineSettingsPosition(
        triggerRect,
        popoverRect,
        { width: window.innerWidth, height: window.innerHeight },
      );
      popover.style.top = `${top}px`;
      popover.style.left = `${left}px`;
      popover.style.visibility = "visible";
    };
    position();
    // SIG-1750: move focus into the dialog on open (Escape/outside-click
    // close returns it to the gear button).
    settingsPopoverRef.current
      ?.querySelector<HTMLElement>(DIALOG_FOCUSABLE_SELECTOR)
      ?.focus({ preventScroll: true });
    // Resize/scroll bursts reposition at most once per frame (SIG-1750).
    let frame: number | null = null;
    const schedulePosition = () => {
      if (typeof window.requestAnimationFrame !== "function") {
        position();
        return;
      }
      if (frame !== null) {
        return;
      }
      frame = window.requestAnimationFrame(() => {
        frame = null;
        position();
      });
    };
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(schedulePosition);
    if (settingsPopoverRef.current) {
      observer?.observe(settingsPopoverRef.current);
    }
    window.addEventListener("resize", schedulePosition);
    window.addEventListener("scroll", schedulePosition, true);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", schedulePosition);
      window.removeEventListener("scroll", schedulePosition, true);
      if (frame !== null) {
        window.cancelAnimationFrame?.(frame);
      }
    };
  }, [settingsOpen]);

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
          ref={settingsButtonRef}
          size="sm"
          label={settingsLabel}
          active={settingsOpen}
          aria-expanded={settingsOpen}
          aria-haspopup="dialog"
          aria-controls={settingsOpen ? settingsId : undefined}
          onClick={onToggleSettings}
        >
          <Settings2 size={14} />
        </IconButton>
        {settingsOpen && typeof document !== "undefined"
          ? createPortal(
              <>
                <button
                  type="button"
                  className="fixed inset-0 z-[1090] cursor-default"
                  aria-label={closeSettingsLabel}
                  onClick={() => {
                    onCloseSettings();
                    settingsButtonRef.current?.focus({ preventScroll: true });
                  }}
                />
                <div
                  ref={settingsPopoverRef}
                  data-escape-defer=""
                  className="fixed z-[1100]"
                  style={{ left: 0, top: 0, visibility: "hidden" }}
                >
                  <MenuSurface
                    id={settingsId}
                    role="dialog"
                    label={settingsLabel}
                    className="max-h-[calc(100dvh-16px)] w-64 overflow-y-auto"
                    onClose={onCloseSettings}
                  >
                    <div className="flex flex-col gap-3 p-2">{settingsContent}</div>
                  </MenuSurface>
                </div>
              </>,
              document.body,
            )
          : null}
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
