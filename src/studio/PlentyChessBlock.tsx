"use client";

import { useState } from "react";
import { Cpu, PanelLeftClose, SquareArrowOutUpRight } from "lucide-react";
import {
  MAX_DEPTH,
  MAX_LINES,
  MIN_DEPTH,
  MIN_LINES,
  formatNps,
  formatScore,
  maxHardwareThreads,
  type EngineInfo,
} from "@/src/engine/stockfish-client";
import { PLENTYCHESS_MAX_THREADS } from "@/src/engine/plentychess";
import type { SiteLocale } from "@/src/i18n/locale";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { useActiveFen, useSideToMove } from "@/src/store/hooks";
import { useStudioStore } from "@/src/store/studio-store";
import { movePlentyChessToEngineTab, openPlentyChessTab } from "./dock-api";
import { EngineHeader, SharedCoresBar } from "./EngineHeader";
import { EngineLineContextMenu, type EngineLineMenuState } from "./EngineLineContextMenu";
import { EngineLineRow, toggledLine } from "./EngineLineRow";
import { usePlentyChessStore } from "./plentychess-store";
import { IconButton } from "./ui/Button";
import { Stepper } from "./ui/Controls";

function plentychessStatusLine(
  locale: SiteLocale,
  info: EngineInfo | null,
  started: boolean,
  paused: boolean,
  running: boolean,
  depthTarget: number,
): string {
  if (info?.failed) {
    return tPanels(locale, "engine.status.failed");
  }
  if (!started) {
    return tPanels(locale, "engine.status.paused");
  }
  if (paused || (info && info.ready && !info.running)) {
    return info && info.depth >= depthTarget && info.depth > 0
      ? tPanels(locale, "engine.status.lineMax", { depth: info.depth, target: depthTarget })
      : tPanels(locale, "engine.status.stopped");
  }
  if (!running || !info || !info.ready) {
    return tPanels(locale, "engine.status.loading");
  }
  const nps = formatNps(info.nps);
  if (!nps) {
    return tPanels(locale, "engine.status.lineNoNps", { depth: info.depth, target: depthTarget });
  }
  return tPanels(locale, "engine.status.line", { depth: info.depth, target: depthTarget, nps });
}

export function PlentyChessBlock({ mode }: { mode: "inline" | "tab" }) {
  const locale = useStudioStore((state) => state.settings.locale);
  const fen = useActiveFen();
  const side = useSideToMove();
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const threads = useStudioStore((state) => state.settings.engineThreads);
  const plentychessDepth = useStudioStore((state) => state.settings.plentychessDepth);
  const setPlentychessDepth = useStudioStore((state) => state.setPlentychessDepth);
  const plentychessLines = useStudioStore((state) => state.settings.plentychessLines);
  const setPlentychessLines = useStudioStore((state) => state.setPlentychessLines);
  const plentychessThreadsSetting = useStudioStore((state) => state.settings.plentychessThreads);
  const setPlentychessThreads = useStudioStore((state) => state.setPlentychessThreads);
  const playUciSequence = useStudioStore((state) => state.playUciSequence);
  const setEnginePreview = useStudioStore((state) => state.setEnginePreview);
  const previewKey = useStudioStore((state) => state.enginePreview?.key ?? null);
  const inStudio = useStudioStore((state) => state.workspaceView === "studio");
  const retryActive = useStudioStore((state) => state.retry.active);

  const started = usePlentyChessStore((state) => state.started);
  const paused = usePlentyChessStore((state) => state.paused);
  const storedInfo = usePlentyChessStore((state) => state.info);
  // The runner publishes info one render after the position changes; never show
  // (or insert) lines computed for another position.
  const info = storedInfo && storedInfo.fen === fen ? storedInfo : null;
  const togglePlay = usePlentyChessStore((state) => state.togglePlay);

  const [settingsOpen, setSettingsOpen] = useState(false);
  const [expandedLines, setExpandedLines] = useState<ReadonlySet<number>>(() => new Set());
  const [lineMenu, setLineMenu] = useState<EngineLineMenuState | null>(null);

  const totalHardwareCores = maxHardwareThreads();
  const maxPlentychessCores = Math.min(totalHardwareCores, PLENTYCHESS_MAX_THREADS);
  // A value saved on a machine with more cores is clamped to this one, everywhere it shows.
  const plentychessThreadsValue = Math.min(plentychessThreadsSetting, maxPlentychessCores);

  const running = inStudio && !retryActive && started && !paused;
  const best =
    info && !info.failed
      ? (info.lines.find((line) => line.multipv === 1) ?? info.lines[0])
      : undefined;
  const evalLabel = formatScore(best, side);
  const isPaused = paused || !started || Boolean(info && info.ready && !info.running);
  const isRunning = running && !info?.failed && (Boolean(info?.running) || !info?.ready);
  const statusLine = plentychessStatusLine(locale, info, started, paused, running, plentychessDepth);

  const viewActionLabel = tPanels(
    locale,
    mode === "inline" ? "plentychess.openInTab" : "plentychess.moveToEngineTab",
  );
  const handleViewAction = (): void => {
    setSettingsOpen(false);
    if (mode === "inline") {
      openPlentyChessTab();
    } else {
      movePlentyChessToEngineTab();
    }
  };

  const header = (
    <EngineHeader
      locale={locale}
      running={isRunning}
      isPaused={isPaused}
      failed={Boolean(info?.failed)}
      startLabel={tPanels(locale, "plentychess.start")}
      pauseLabel={tPanels(locale, "plentychess.pause")}
      onTogglePlay={() => togglePlay(isRunning)}
      evalLabel={evalLabel}
      nameSlot={
        <span className="max-w-[10rem] shrink-0 truncate px-1 text-dense font-semibold text-studio-fg">
          {tPanels(locale, "plentychess.enabled")}
        </span>
      }
      statusLine={statusLine}
      coresCount={plentychessThreadsValue}
      actionsSlot={
        <IconButton size="sm" label={viewActionLabel} onClick={handleViewAction}>
          {mode === "inline" ? <SquareArrowOutUpRight size={13} /> : <PanelLeftClose size={13} />}
        </IconButton>
      }
      settingsLabel={tPanels(locale, "plentychess.settings")}
      closeSettingsLabel={tPanels(locale, "plentychess.closeSettings")}
      settingsOpen={settingsOpen}
      onToggleSettings={() => setSettingsOpen((open) => !open)}
      onCloseSettings={() => setSettingsOpen(false)}
      settingsContent={
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-dense text-studio-muted">{tPanels(locale, "engine.depth")}</span>
            <Stepper
              label={tPanels(locale, "engine.depth")}
              hideLabel
              decrementLabel={tPanels(locale, "engine.depth.decrease")}
              incrementLabel={tPanels(locale, "engine.depth.increase")}
              value={
                <span>
                  {info && !info.failed ? info.depth : 0}
                  <span className="text-studio-faint"> / {plentychessDepth}</span>
                </span>
              }
              canDecrement={plentychessDepth > MIN_DEPTH}
              canIncrement={plentychessDepth < MAX_DEPTH}
              onDecrement={() => setPlentychessDepth(plentychessDepth - 1)}
              onIncrement={() => setPlentychessDepth(plentychessDepth + 1)}
            />
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-dense text-studio-muted">{tPanels(locale, "engine.lines")}</span>
            <Stepper
              label={tPanels(locale, "engine.lines")}
              hideLabel
              decrementLabel={tPanels(locale, "engine.lines.decrease")}
              incrementLabel={tPanels(locale, "engine.lines.increase")}
              value={plentychessLines}
              canDecrement={plentychessLines > MIN_LINES}
              canIncrement={plentychessLines < MAX_LINES}
              onDecrement={() => setPlentychessLines(plentychessLines - 1)}
              onIncrement={() => setPlentychessLines(plentychessLines + 1)}
            />
          </div>
          <div>
            <div className="mb-1.5 flex items-center justify-between text-dense text-studio-muted">
              <span className="inline-flex items-center gap-1.5">
                <Cpu size={13} aria-hidden="true" />
                {plentychessThreadsValue === 1
                  ? tPanels(locale, "engine.cores.title.one", { count: plentychessThreadsValue })
                  : tPanels(locale, "engine.cores.title.other", { count: plentychessThreadsValue })}
              </span>
              <span className="font-semibold tabular-nums text-studio-fg">
                {plentychessThreadsValue}
              </span>
            </div>
            <input
              type="range"
              min={1}
              max={maxPlentychessCores}
              value={plentychessThreadsValue}
              aria-label={tPanels(locale, "engine.cores.title.other", {
                count: plentychessThreadsValue,
              })}
              onChange={(event) => setPlentychessThreads(Number(event.target.value))}
              className="w-full accent-studio-accent"
            />
            <SharedCoresBar
              locale={locale}
              stockfishThreads={threads}
              plentychessThreads={plentychessThreadsValue}
              totalCores={totalHardwareCores}
            />
          </div>
          <div className="border-t border-studio-border pt-2">
            <button
              type="button"
              onClick={handleViewAction}
              className="flex w-full items-center justify-center gap-1.5 rounded-[5px] border border-studio-border-strong px-2 py-1 text-dense font-medium text-studio-fg hover:bg-studio-hover"
            >
              {mode === "inline" ? <SquareArrowOutUpRight size={13} aria-hidden="true" /> : <PanelLeftClose size={13} aria-hidden="true" />}
              <span>{viewActionLabel}</span>
            </button>
          </div>
        </>
      }
    />
  );

  const linesContent =
    info && !info.failed
      ? info.lines.map((line) => (
          <EngineLineRow
            key={line.multipv}
            line={line}
            fen={fen}
            side={side}
            locale={locale}
            moveNotation={moveNotation}
            expanded={expandedLines.has(line.multipv)}
            onToggleExpand={() => setExpandedLines((current) => toggledLine(current, line.multipv))}
            previewKey={previewKey}
            keyPrefix="pc-"
            onPlay={playUciSequence}
            onPreview={setEnginePreview}
            onContextMenu={setLineMenu}
          />
        ))
      : null;

  const contextMenu = lineMenu ? (
    <EngineLineContextMenu
      menu={lineMenu}
      fen={fen}
      locale={locale}
      onClose={() => setLineMenu(null)}
    />
  ) : null;

  if (mode === "tab") {
    return (
      <div data-plentychess-lines className="flex h-full flex-col bg-studio-panel text-body text-studio-fg">
        {header}
        <div className="min-h-0 flex-1 overflow-auto">{linesContent}</div>
        {contextMenu}
      </div>
    );
  }

  return (
    <section data-plentychess-lines className="border-t border-studio-border-strong">
      {header}
      {linesContent}
      {contextMenu}
    </section>
  );
}
