"use client";

import { useEffect, useRef, useState } from "react";
import { Cpu, ListPlus } from "lucide-react";
import { useMenuKeyDown } from "./ui/use-menu-keyboard";
import {
  ENGINE_BUILD_INFO,
  ENGINE_BUILDS,
  MAX_DEPTH,
  MAX_LINES,
  MIN_DEPTH,
  MIN_LINES,
  formatNps,
  formatScore,
  maxHardwareThreads,
  scoreNumber,
  supportsEngineThreads,
  type EngineInfo,
} from "@/src/engine/stockfish-client";
import { PLENTYCHESS_INFO, PLENTYCHESS_MAX_THREADS, supportsPlentyChess } from "@/src/engine/plentychess";
import { acquire, type SharedEngineLease } from "@/src/engine/shared-engine";
import { useActiveFen, useSideToMove } from "@/src/store/hooks";
import { useStudioStore } from "@/src/store/studio-store";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { tReview } from "@/src/chess/review-strings";
import { EngineLineContextMenu, type EngineLineMenuState } from "./EngineLineContextMenu";
import { EngineLineRow, toggledLine } from "./EngineLineRow";
import { fenKey } from "@/src/chess/tree";
import { resolveEvalDisplay } from "@/src/lib/eval-cache";
import { throttleLatest } from "@/src/lib/throttle";
import { IconButton } from "./ui/Button";
import { Stepper } from "./ui/Controls";
import { EngineHeader, SharedCoresBar } from "./EngineHeader";
import { EvalSparkline } from "./EvalGraphPanel";
import { TABLEBASE_OUTCOMES } from "@/src/lib/tablebase/lichess";
import { MaiaLines } from "./MaiaLines";
import { PlentyChessBlock } from "./PlentyChessBlock";
import { isMaiaChancesMode, MAIA_MAX_LINES, MAIA_MIN_LINES } from "@/src/engine/maia/protocol";
import { useTablebase } from "./useTablebase";
import { ENGINE_SPARKLINE_MIN_HEIGHT, usePanelSize } from "./use-panel-size";

export function EnginePanel({ mobile = false }: { mobile?: boolean } = {}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const fen = useActiveFen();
  const depthTarget = useStudioStore((state) => state.settings.engineDepth);
  const multiPv = useStudioStore((state) => state.settings.multiPv);
  const threads = useStudioStore((state) => state.settings.engineThreads);
  const engineBuild = useStudioStore((state) => state.settings.engineBuild);
  const setEngineDepth = useStudioStore((state) => state.setEngineDepth);
  const setMultiPv = useStudioStore((state) => state.setMultiPv);
  const setEngineThreads = useStudioStore((state) => state.setEngineThreads);
  const setEngineBuild = useStudioStore((state) => state.setEngineBuild);
  const playUciSequence = useStudioStore((state) => state.playUciSequence);
  const insertEngineLines = useStudioStore((state) => state.insertEngineLines);
  const setEnginePreview = useStudioStore((state) => state.setEnginePreview);
  const setEngineEval = useStudioStore((state) => state.setEngineEval);
  const setEngineActive = useStudioStore((state) => state.setEngineActive);
  const putEvalCache = useStudioStore((state) => state.putEvalCache);
  const previewKey = useStudioStore((state) => state.enginePreview?.key ?? null);
  const moveNotation = useStudioStore((state) => state.settings.moveNotation);
  const side = useSideToMove();
  // SIG-1209: a Game Review retry sits on the position before the mistake; the
  // engine would show the answer, so it is stopped and its output replaced.
  const retryActive = useStudioStore((state) => state.retry.active);
  // SIG-856: the cached eval for this FEN (shown immediately, no engine
  // wait) and the last displayed eval (held instead of zeroed on fresh FENs).
  const cachedForFen = useStudioStore((state) => state.evalByFen[fenKey(fen)]);
  const heldEval = useStudioStore((state) => state.engineEval);
  // SIG-1293: the dock is only CSS-hidden outside the studio view; pause the
  // search there so a hidden panel never keeps the shared worker busy. Panel
  // state (paused, depth, ...) is untouched, so coming back re-analyzes.
  const inStudio = useStudioStore((state) => state.workspaceView === "studio");
  const tablebase = useTablebase(inStudio && !retryActive ? fen : null);
  const outcome = tablebase && TABLEBASE_OUTCOMES[tablebase.category];
  const tablebaseMove = tablebase?.bestMove;
  const engineRef = useRef<SharedEngineLease | null>(null);
  const [started, setStarted] = useState(false);
  const [paused, setPaused] = useState(true);
  const [runId, setRunId] = useState(0);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const showSparkline = useStudioStore((state) => state.settings.engineSparkline);
  const maiaEnabled = useStudioStore((state) => state.settings.maiaEnabled);
  const setMaiaEnabled = useStudioStore((state) => state.setMaiaEnabled);
  const maiaLines = useStudioStore((state) => state.settings.maiaLines);
  const setMaiaLines = useStudioStore((state) => state.setMaiaLines);
  const maiaChancesMode = useStudioStore((state) => state.settings.maiaChancesMode);
  const setMaiaChancesMode = useStudioStore((state) => state.setMaiaChancesMode);
  const plentychessEnabled = useStudioStore((state) => state.settings.plentychessEnabled);
  const setPlentychessEnabled = useStudioStore((state) => state.setPlentychessEnabled);
  const plentychessView = useStudioStore((state) => state.settings.plentychessView);
  const plentychessThreadsSetting = useStudioStore((state) => state.settings.plentychessThreads);
  const toggleSparkline = useStudioStore((state) => state.toggleEngineSparkline);
  const rootRef = useRef<HTMLDivElement>(null);
  const panelSize = usePanelSize(rootRef);
  const [buildOpen, setBuildOpen] = useState(false);
  const [lineMenu, setLineMenu] = useState<EngineLineMenuState | null>(null);
  // SIG-1192: PVs render on one line; clicking a line's score expands it.
  const [expandedLines, setExpandedLines] = useState<ReadonlySet<number>>(() => new Set());
  const buildMenuRef = useRef<HTMLDivElement>(null);
  const handleBuildMenuKeyDown = useMenuKeyDown(buildMenuRef, () => setBuildOpen(false), buildOpen);
  const [info, setInfo] = useState<EngineInfo>({
    depth: 0,
    running: false,
    ready: false,
    failed: false,
    lines: [],
    nps: 0,
    nodes: 0,
    threaded: false,
    fen: "",
  });

  useEffect(() => {
    if (!started) {
      return;
    }
    const lease = acquire("engine", engineBuild);
    engineRef.current = lease;
    // SIG-1080: the engine emits dozens of snapshots per second; throttle
    // to at most one state update per 150 ms with a trailing flush so the
    // last snapshot is always shown.
    const throttled = throttleLatest(setInfo, 150);
    const unsubscribe = lease.subscribe((snapshot) => throttled(snapshot));
    return () => {
      throttled.flush();
      unsubscribe();
      lease.release();
      engineRef.current = null;
    };
  }, [engineBuild, started]);

  useEffect(() => {
    if (!started) {
      return;
    }
    if (paused || retryActive || !inStudio) {
      engineRef.current?.stop();
      return;
    }
    engineRef.current?.analyze(fen, depthTarget, multiPv, threads);
  }, [fen, depthTarget, multiPv, threads, paused, runId, engineBuild, started, retryActive, inStudio]);

  // SIG-856 choice (b): on a FEN change, show the cached eval immediately
  // when present; otherwise hold the last displayed value — never zero the
  // bar while the engine analyzes the new FEN. The cleanup must not clear
  // the eval either: passive-effect cleanup runs after paint, so a
  // clear-then-set would flash a zero frame.
  useEffect(() => {
    setEnginePreview(null);
    const cached = useStudioStore.getState().evalByFen[fenKey(fen)];
    if (cached) {
      setEngineEval({ pawns: cached.pawns, label: cached.label, depth: cached.depth });
    }
    return () => {
      setEnginePreview(null);
    };
  }, [fen, setEnginePreview, setEngineEval]);

  // SIG-1196: once this panel pauses, the eval walk (sparkline / graph) takes
  // the shared engine and its snapshots carry other FENs. Keep the last lines
  // this panel saw for the current FEN instead of blanking them.
  const [keptLines, setKeptLines] = useState<{ fen: string; lines: EngineInfo["lines"] } | null>(null);
  if (info.fen === fen && info.lines.length > 0 && keptLines?.lines !== info.lines) {
    setKeptLines({ fen, lines: info.lines });
  }
  const lines = info.fen === fen ? info.lines : keptLines?.fen === fen ? keptLines.lines : [];
  const best = lines[0];
  const evalLabel = formatScore(best, side);
  const evalValue = scoreNumber(best, side);
  const display = resolveEvalDisplay(
    best ? { pawns: evalValue, label: evalLabel, depth: info.depth } : null,
    cachedForFen,
    heldEval,
    info.depth,
  );

  useEffect(() => {
    if (!best) {
      return;
    }
    setEngineEval({ pawns: evalValue, label: evalLabel, depth: info.depth });
    putEvalCache(fen, { pawns: evalValue, label: evalLabel, depth: info.depth });
  }, [best, evalLabel, evalValue, fen, info.depth, putEvalCache, setEngineEval]);
  const maxCores = info.threaded ? maxHardwareThreads() : 1;
  const nps = formatNps(info.nps);
  const status = info.failed
    ? tPanels(locale, "engine.status.failed")
    : !started
    ? tPanels(locale, "engine.status.paused")
    : !info.ready
    ? tPanels(locale, "engine.status.loading")
    : paused || !info.running
      ? info.depth >= depthTarget && info.depth > 0
        ? tPanels(locale, "engine.status.maxDepth")
        : tPanels(locale, "engine.status.stopped")
      : nps
        ? tPanels(locale, "engine.status.analyzing", { nps })
        : tPanels(locale, "engine.status.analyzingPlain");
  const engineInfo = ENGINE_BUILD_INFO[engineBuild];

  const statusLine = info.failed || !started || !info.ready
    ? status
    : paused || !info.running
      ? info.depth >= depthTarget && info.depth > 0
        ? tPanels(locale, "engine.status.lineMax", { depth: display.depth, target: depthTarget })
        : tPanels(locale, "engine.status.stopped")
      : nps
        ? tPanels(locale, "engine.status.line", { depth: display.depth, target: depthTarget, nps })
        : tPanels(locale, "engine.status.lineNoNps", { depth: display.depth, target: depthTarget });
  const running = info.running && !paused;
  const live = inStudio && !info.failed && (running || (started && !paused && !info.ready));
  // SIG-1518: MaiaLines combines Maia with the cached eval only while the engine is active.
  const engineActive = started && !paused && !info.failed && inStudio && !retryActive;
  useEffect(() => {
    setEngineActive(engineActive);
  }, [engineActive, setEngineActive]);
  useEffect(() => () => setEngineActive(false), [setEngineActive]);
  const togglePlay = (): void => {
    if (info.running && !paused) {
      setPaused(true);
      return;
    }
    if (!started) {
      setStarted(true);
      setPaused(false);
      return;
    }
    if (paused) {
      setPaused(false);
      return;
    }
    setRunId((value) => value + 1);
  };
  // SIG-1459: the E shortcut bumps `engineToggleRequest`. Only a change seen
  // while mounted counts, so a request made with no panel open is dropped.
  const toggleRequest = useStudioStore((state) => state.engineToggleRequest);
  const seenToggleRequest = useRef(toggleRequest);
  const togglePlayRef = useRef(togglePlay);
  useEffect(() => {
    togglePlayRef.current = togglePlay;
  });
  useEffect(() => {
    if (seenToggleRequest.current === toggleRequest) {
      return;
    }
    seenToggleRequest.current = toggleRequest;
    togglePlayRef.current();
  }, [toggleRequest]);
  const plentychessAvailable = !mobile && supportsPlentyChess();
  const plentychessShown = plentychessEnabled && plentychessAvailable && inStudio && !retryActive && plentychessView === "inline";
  const totalHardwareCores = maxHardwareThreads();
  const maxPlentychessCores = Math.min(totalHardwareCores, PLENTYCHESS_MAX_THREADS);
  // A value saved on a machine with more cores is clamped to this one, everywhere it shows.
  const plentychessThreadsValue = Math.min(plentychessThreadsSetting, maxPlentychessCores);
  const placeholderLines = live ? Math.max(0, multiPv - lines.length) : 0;

  if (retryActive) {
    return (
      <div
        ref={rootRef}
        role="status"
        data-engine-hidden=""
        className="flex h-full items-center justify-center bg-studio-panel px-3 text-center text-dense text-studio-faint"
      >
        {tReview(locale, "retry.engineHidden")}
      </div>
    );
  }

  return (
    <div ref={rootRef} className="flex h-full flex-col bg-studio-panel text-body text-studio-fg">
      {/* SIG-1195: one 32px control row. Depth, lines and cores moved into the
          gear popover; status lives in the row's depth text. */}
      <EngineHeader
        locale={locale}
        running={running}
        isPaused={paused || !info.running}
        failed={info.failed}
        startLabel={tPanels(locale, "engine.start")}
        pauseLabel={tPanels(locale, "engine.pause")}
        onTogglePlay={togglePlay}
        evalLabel={display.label}
        nameSlot={
          <div className="relative min-w-0 shrink">
            <button
              type="button"
              aria-expanded={buildOpen}
              aria-haspopup="menu"
              className="flex max-w-[10rem] items-center rounded-md px-1 py-0.5 text-dense font-semibold text-studio-fg hover:bg-studio-hover-strong"
              onClick={() => setBuildOpen((open) => !open)}
            >
              <span className="truncate">{engineInfo.label}</span>
            </button>
            {buildOpen ? (
              <>
                <button
                  className="fixed inset-0 z-10 cursor-default"
                  aria-label={tPanels(locale, "engine.closeMenu")}
                  onClick={() => setBuildOpen(false)}
                />
                <div
                  ref={buildMenuRef}
                  role="menu"
                  aria-label={tPanels(locale, "engine.buildMenu")}
                  onKeyDown={handleBuildMenuKeyDown}
                  className="absolute left-0 top-7 z-20 w-64 rounded-[9px] border border-studio-border-strong bg-studio-elevated p-1.5 shadow-2xl"
                >
                  {ENGINE_BUILDS.map((build) => {
                    const item = ENGINE_BUILD_INFO[build];
                    const selected = build === engineBuild;
                    return (
                      <button
                        key={build}
                        type="button"
                        role="menuitemradio"
                        aria-checked={selected}
                        className={`flex w-full flex-col rounded-md px-2 py-1.5 text-left hover:bg-studio-hover ${
                          selected ? "bg-studio-hover" : ""
                        }`}
                        onClick={() => {
                          setEngineBuild(build);
                          setBuildOpen(false);
                          setPaused(false);
                        }}
                      >
                        <span className="text-dense font-medium text-studio-fg">{item.label}</span>
                        <span className="text-caption text-studio-faint">
                          {item.detail} · {item.size}
                        </span>
                      </button>
                    );
                  })}
                  <p className="px-2 pb-1 pt-1.5 text-caption text-studio-faint">
                    {tPanels(locale, "engine.buildNote", { size: "99 MB" })}
                  </p>
                </div>
              </>
            ) : null}
          </div>
        }
        statusLine={statusLine}
        coresCount={threads}
        onRestart={() => engineRef.current?.restart()}
        actionsSlot={
          <IconButton
            size="sm"
            label={tPanels(locale, "engine.insertLines")}
            disabled={lines.length === 0}
            onClick={() =>
              insertEngineLines(
                fen,
                lines.map((line) => ({ pvUci: line.pvUci, evalLabel: formatScore(line, side) })),
              )
            }
          >
            <ListPlus size={14} />
          </IconButton>
        }
        settingsLabel={tPanels(locale, "engine.settings")}
        closeSettingsLabel={tPanels(locale, "engine.closeSettings")}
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
                    {display.depth}
                    <span className="text-studio-faint"> / {depthTarget}</span>
                  </span>
                }
                canDecrement={depthTarget > MIN_DEPTH}
                canIncrement={depthTarget < MAX_DEPTH}
                onDecrement={() => setEngineDepth(depthTarget - 1)}
                onIncrement={() => setEngineDepth(depthTarget + 1)}
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-dense text-studio-muted">{tPanels(locale, "engine.lines")}</span>
              <Stepper
                label={tPanels(locale, "engine.lines")}
                hideLabel
                decrementLabel={tPanels(locale, "engine.lines.decrease")}
                incrementLabel={tPanels(locale, "engine.lines.increase")}
                value={multiPv}
                canDecrement={multiPv > MIN_LINES}
                canIncrement={multiPv < MAX_LINES}
                onDecrement={() => setMultiPv(multiPv - 1)}
                onIncrement={() => setMultiPv(multiPv + 1)}
              />
            </div>
            <div>
              <div className="mb-1.5 flex items-center justify-between text-dense text-studio-muted">
                <span className="inline-flex items-center gap-1.5">
                  <Cpu size={13} aria-hidden="true" />
                  {threads === 1
                    ? tPanels(locale, "engine.cores.title.one", { count: threads })
                    : tPanels(locale, "engine.cores.title.other", { count: threads })}
                </span>
                <span className="font-semibold tabular-nums text-studio-fg">{threads}</span>
              </div>
              <input
                type="range"
                min={1}
                max={maxCores}
                value={Math.min(threads, maxCores)}
                aria-label={tPanels(locale, "engine.cores.title.other", { count: threads })}
                onChange={(event) => setEngineThreads(Number(event.target.value))}
                className="w-full accent-studio-accent"
              />
              {!supportsEngineThreads() ? (
                <p className="mt-1.5 text-caption text-studio-warning-fg">
                  {tPanels(locale, "engine.cores.singleThreadWarning")}
                </p>
              ) : plentychessAvailable && plentychessEnabled ? (
                <SharedCoresBar
                  locale={locale}
                  stockfishThreads={threads}
                  plentychessThreads={plentychessThreadsValue}
                  totalCores={totalHardwareCores}
                />
              ) : (
                <p className="mt-1.5 text-caption text-studio-faint">
                  {tPanels(locale, "engine.cores.available", { count: maxCores })}
                </p>
              )}
            </div>
            <label className="flex cursor-pointer items-center justify-between gap-2 text-dense text-studio-muted">
              {tPanels(locale, "engine.sparkline")}
              <input
                type="checkbox"
                checked={showSparkline}
                onChange={toggleSparkline}
                className="h-3.5 w-3.5 accent-studio-accent"
              />
            </label>
            <div className="flex flex-col gap-2.5 border-t border-studio-border pt-2.5">
              <span className="text-caption font-semibold uppercase tracking-wide text-studio-faint">
                {tPanels(locale, "engine.enginesSection")}
              </span>
              <label className="flex cursor-pointer items-center justify-between gap-2 text-dense text-studio-muted">
                {tPanels(locale, "maia.enabled")}
                <input
                  type="checkbox"
                  role="switch"
                  checked={maiaEnabled}
                  onChange={(event) => setMaiaEnabled(event.target.checked)}
                  className="h-3.5 w-3.5 accent-studio-accent"
                />
              </label>
              {maiaEnabled ? (
                <>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-dense text-studio-muted">{tPanels(locale, "maia.lines")}</span>
                    <Stepper
                      label={tPanels(locale, "maia.lines")}
                      hideLabel
                      decrementLabel={tPanels(locale, "maia.lines.decrease")}
                      incrementLabel={tPanels(locale, "maia.lines.increase")}
                      value={maiaLines}
                      canDecrement={maiaLines > MAIA_MIN_LINES}
                      canIncrement={maiaLines < MAIA_MAX_LINES}
                      onDecrement={() => setMaiaLines(maiaLines - 1)}
                      onIncrement={() => setMaiaLines(maiaLines + 1)}
                    />
                  </div>
                  <label className="flex items-center justify-between gap-2 text-dense text-studio-muted">
                    {tPanels(locale, "maia.chances.mode")}
                    <select
                      value={maiaChancesMode}
                      onChange={(event) => {
                        if (isMaiaChancesMode(event.target.value)) setMaiaChancesMode(event.target.value);
                      }}
                      className="h-6 cursor-pointer rounded-[5px] border-0 bg-studio-elevated px-1.5 text-dense text-studio-fg ring-1 ring-studio-border-strong"
                    >
                      <option value="classical">{tPanels(locale, "maia.chances.mode.classical")}</option>
                      <option value="online">{tPanels(locale, "maia.chances.mode.online")}</option>
                    </select>
                  </label>
                </>
              ) : null}
              {plentychessAvailable ? (
                <div>
                  <label className="flex cursor-pointer items-center justify-between gap-2 text-dense text-studio-muted">
                    {tPanels(locale, "plentychess.enabled")}
                    <input
                      type="checkbox"
                      role="switch"
                      checked={plentychessEnabled}
                      onChange={(event) => setPlentychessEnabled(event.target.checked)}
                      className="h-3.5 w-3.5 accent-studio-accent"
                    />
                  </label>
                  <p className="mt-0.5 text-caption text-studio-faint">
                    {tPanels(locale, "plentychess.downloadHint", { size: PLENTYCHESS_INFO.size })}
                  </p>
                </div>
              ) : null}
            </div>
          </>
        }
      />

      {/* SIG-1196: the line's eval at a glance; walks only once the engine was started. */}
      {/* SIG-1197: short panels drop the sparkline so at least one line shows. */}
      {showSparkline && panelSize.height >= ENGINE_SPARKLINE_MIN_HEIGHT ? <EvalSparkline walk={started} /> : null}

      <div className="flex min-h-0 flex-1">
        <div className="min-h-0 min-w-0 flex-1 overflow-auto">
          {tablebase && outcome ? (
            <div className="flex items-center gap-2 border-b border-studio-border-subtle px-2 py-1 text-caption">
              <span className="text-studio-muted">Lichess tablebase</span>
              <span title={"title" in outcome ? outcome.title : undefined}>
                {outcome.label}
                {tablebase.dtz !== null ? ` · DTZ ${tablebase.dtz}` : ""}
                {tablebase.dtm !== null ? ` · DTM ${tablebase.dtm}` : ""}
              </span>
              {tablebaseMove ? (
                <button
                  type="button"
                  className="font-semibold hover:text-studio-accent-text hover:underline"
                  onClick={() => playUciSequence([tablebaseMove.uci])}
                >
                  {tablebaseMove.san}
                </button>
              ) : null}
            </div>
          ) : null}
          {lines.map((line) => (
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
              tablebase={tablebase}
              onPlay={playUciSequence}
              onPreview={setEnginePreview}
              onContextMenu={setLineMenu}
            />
          ))}
          {inStudio && !live && !info.failed && lines.length === 0 && !(tablebase && outcome) ? (
            <p className="px-2 py-1 text-dense text-studio-muted">
              {tPanels(locale, "engine.lines.pausedHint")}
            </p>
          ) : null}
          {Array.from({ length: placeholderLines }, (_, index) => (
            <div
              key={`empty-${index}`}
              data-engine-placeholder
              aria-hidden="true"
              className="flex h-7 items-center gap-2 border-b border-studio-border-subtle px-2"
            >
              <span className="h-5 min-w-12 animate-pulse rounded-[5px] bg-studio-hover-strong" />
              <span
                className="h-2.5 animate-pulse rounded bg-studio-hover-strong"
                style={{ width: `${70 - index * 12}%` }}
              />
            </div>
          ))}
          {plentychessShown ? <PlentyChessBlock mode="inline" /> : null}
          {maiaEnabled && inStudio ? <MaiaLines onPlay={playUciSequence} /> : null}
        </div>
      </div>
      {lineMenu ? (
        <EngineLineContextMenu
          menu={lineMenu}
          fen={fen}
          locale={locale}
          onClose={() => setLineMenu(null)}
        />
      ) : null}
    </div>
  );
}
