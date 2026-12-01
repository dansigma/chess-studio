"use client";

import { useCallback, useEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { Database } from "lucide-react";
import { useStudioStore } from "@/src/store/studio-store";
import { tLibrary } from "@/src/i18n/library-strings";
import { BottomSheet } from "../BottomSheet";
import { Button } from "../ui/Button";
import { Panel } from "../ui/Panel";
import { useIsMobile } from "../use-is-mobile";
import { hasActiveFilters, useLibraryStore } from "./library-store";
import { useLibraryGames, type LibraryGamesState } from "./use-library-games";
import { LibraryFilterChips, LibraryToolbar } from "./LibraryToolbar";
import { LibraryActions } from "./LibraryActions";
import { LibrarySourceRail } from "./LibrarySourceRail";
import { LibrarySummary } from "./LibrarySummary";
import { useLibrarySources } from "./library-sources";
import { useMyGamesIndexing, type MyGamesIndexingState } from "./use-my-games-indexing";
import {
  DEFAULT_LIBRARY_SPLIT,
  clampLibrarySplit,
  readLibrarySplit,
  writeLibrarySplit,
} from "./library-layout";
import { LibraryTable } from "./LibraryTable";
import { LibraryPartialNotice } from "./LibraryPartialNotice";
import type { LibraryGameItem } from "@/src/lib/library/types";
import { LibraryPreview } from "./LibraryPreview";
import { LibraryLoadingStatus } from "./LibraryLoadingStatus";
import { LibraryPlayerView } from "./LibraryPlayerView";
import { LibraryPlayers } from "./LibraryPlayers";
import { useDossierStore } from "./dossier/dossier-store";
import { LibraryReports, type ReportRoute } from "./reports/LibraryReports";
import { oppositeSide } from "@/src/lib/prep/repertoire-coverage";
import { useLibraryDrop } from "./use-library-import";
import { LibraryImportWidget } from "./LibraryImportWidget";

const SKELETON_ROWS = 8;

/** SIG-1274: slots filled by 4/10 (table), 5/10 (toolbar) and 9/10 (preview). */
export type LibraryViewSlots = {
  toolbar?: ReactNode;
  table?: (games: LibraryGamesState) => ReactNode;
  preview?: (selected: LibraryGameItem | null) => ReactNode;
};

export function LibraryView(slots: LibraryViewSlots = {}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const mode = useLibraryStore((s) => s.mode);
  const setMode = useLibraryStore((s) => s.setMode);
  const linkedPlayer = useDossierStore((state) => state.player);
  const linkedColor = useDossierStore((state) => state.filters.color);
  const prepareLinkedPlayer = useDossierStore((state) => state.prepare);
  const [reportRoute, setReportRoute] = useState<ReportRoute>({ screen: "list" });
  const linkedRoute: ReportRoute | null = mode === "players" && linkedPlayer && prepareLinkedPlayer ? {
    screen: "player",
    player: linkedPlayer,
    reuse: true,
    myColor: linkedColor === "all" ? undefined : oppositeSide(linkedColor),
  } : null;
  const activeTab = linkedRoute ? "reports" : mode;

  function navigateToReport(route: ReportRoute) {
    setReportRoute(route);
    setMode("reports");
  }
  const drop = useLibraryDrop(mode === "games");
  const tabs = (
    <div role="tablist" aria-label={tLibrary(locale, "library.mode.label")} className="flex shrink-0 gap-1">
      {(["games", "players", "reports"] as const).map((item) => (
        <button
          key={item}
          type="button"
          role="tab"
          aria-selected={activeTab === item}
          onClick={() => {
            if (item === "reports" && mode !== "reports") setReportRoute({ screen: "list" });
            if (item === "players" && (mode === "players" || prepareLinkedPlayer)) useDossierStore.getState().closePlayer();
            setMode(item);
          }}
          className={`rounded px-2.5 py-1 text-dense ${activeTab === item ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`}
        >
          {tLibrary(locale, `library.mode.${item}`)}
        </button>
      ))}
    </div>
  );
  return (
    <div
      className="relative flex h-full min-h-0 w-full flex-col gap-1.5 bg-studio-bg p-1.5"
      data-testid="library-view"
      {...drop.handlers}
    >
      {drop.active ? (
        <div
          role="status"
          data-testid="library-drop-overlay"
          className="pointer-events-none absolute inset-1.5 z-50 flex items-center justify-center rounded-lg border-2 border-dashed border-studio-accent bg-studio-bg/80 text-body font-medium text-studio-accent-text"
        >
          {tLibrary(locale, "library.import.drop")}
        </div>
      ) : null}
      {activeTab === "reports" ? (
        <LibraryReports tabs={tabs} route={linkedRoute ?? reportRoute} navigate={navigateToReport} />
      ) : mode === "players" ? (
        <>
          <div className="flex shrink-0 items-center gap-2" data-testid="library-header">
            {tabs}
          </div>
          <div className={linkedPlayer ? "hidden" : "flex min-h-0 flex-1"}>
            <LibraryPlayers onOpen={useDossierStore.getState().openPlayer} />
          </div>
          {linkedPlayer && (
            <LibraryPlayerView
              key={linkedPlayer.id}
              player={linkedPlayer}
              initialColor={linkedColor}
              onBack={useDossierStore.getState().closePlayer}
              onPrepare={(player, color) => navigateToReport({
                screen: "player",
                player,
                reuse: true,
                myColor: color === "all" ? undefined : oppositeSide(color),
              })}
            />
          )}
        </>
      ) : (
        <LibraryGames {...slots} tabs={tabs} />
      )}
      <LibraryImportWidget />
    </div>
  );
}

function LibraryGames({ toolbar, table, preview, tabs }: LibraryViewSlots & { tabs: ReactNode }) {
  useLibrarySources();
  const isMobile = useIsMobile();
  const locale = useStudioStore((state) => state.settings.locale);
  const selectedKey = useLibraryStore((s) => s.selectedKey);
  const selectGame = useLibraryStore((s) => s.selectGame);
  const games = useLibraryGames();
  const filters = useLibraryStore((s) => s.filters);
  const indexing = useMyGamesIndexing(
    filters.position !== null && filters.sources.includes("my-games"),
    games.retry,
  );
  const containerRef = useRef<HTMLDivElement | null>(null);
  const [split, setSplit] = useState(DEFAULT_LIBRARY_SPLIT);
  const [sourcesOpen, setSourcesOpen] = useState(false);

  useEffect(() => {
    // Read after mount so server and first client render agree.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setSplit(readLibrarySplit());
  }, []);

  const applySplit = useCallback((value: number, persist: boolean) => {
    const next = clampLibrarySplit(value);
    setSplit(next);
    if (persist) {
      writeLibrarySplit(next);
    }
  }, []);

  const selected = games.items.find((item) => item.key === selectedKey) ?? null;
  const dragging = useRef(false);

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) {
      return;
    }
    event.preventDefault();
    dragging.current = true;
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!dragging.current || !rect || rect.width === 0) {
      return;
    }
    applySplit(((event.clientX - rect.left) / rect.width) * 100, false);
  };
  const endDrag = () => {
    if (dragging.current) {
      dragging.current = false;
      setSplit((current) => {
        writeLibrarySplit(current);
        return current;
      });
    }
  };
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? 5 : 2;
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      applySplit(split - step, true);
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      applySplit(split + step, true);
    } else if (event.key === "Enter") {
      event.preventDefault();
      applySplit(DEFAULT_LIBRARY_SPLIT, true);
    }
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-1.5">
      <div
        className={`@container flex min-w-0 shrink-0 ${isMobile ? "flex-wrap" : "flex-nowrap"} items-center gap-2`}
        data-testid="library-header"
      >
        {tabs}
        {isMobile ? (
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setSourcesOpen(true)}
            data-testid="library-sources-button"
            className="ml-auto min-h-[44px] shrink-0"
          >
            <Database size={14} aria-hidden="true" />
            {tLibrary(locale, "library.sources.rail.title")}
          </Button>
        ) : null}
        <div
          aria-label={tLibrary(locale, "library.toolbar.label")}
          role="search"
          data-testid="library-toolbar-slot"
          className={isMobile ? "flex w-full min-w-0 basis-full" : "flex min-w-0 flex-1"}
        >
          {toolbar ?? <LibraryToolbar total={games.total} />}
        </div>
        {isMobile ? null : <LibraryActions />}
      </div>
      {toolbar ? null : <LibraryFilterChips />}
      {isMobile ? (
        <>
          <Panel
            as="section"
            aria-label={tLibrary(locale, "library.table.label")}
            className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
            data-testid="library-table-slot"
          >
            <IndexingNotice state={indexing} />
            {table ? table(games) : <LibraryTable games={games} />}
          </Panel>
          {sourcesOpen ? (
            <BottomSheet
              title={tLibrary(locale, "library.sources.rail.title")}
              onClose={() => setSourcesOpen(false)}
            >
              <LibraryActions inSheet />
              <LibrarySourceRail sourceErrors={games.sourceErrors} inSheet />
            </BottomSheet>
          ) : null}
          {selected ? (
            <BottomSheet
              title={`${selected.white} – ${selected.black}`}
              onClose={() => selectGame(null)}
            >
              <div data-testid="library-preview-slot" className="flex min-w-0 flex-col">
                {preview ? preview(selected) : <LibraryPreview item={selected} />}
              </div>
            </BottomSheet>
          ) : null}
        </>
      ) : (
        <div className="flex min-h-0 flex-1">
          <LibrarySourceRail sourceErrors={games.sourceErrors} />
          <div aria-hidden className="w-1.5 shrink-0" />
          {/* SIG-1337: the rail sits outside the resizable split, so the split keeps its own width. */}
          <div ref={containerRef} className="flex min-h-0 min-w-0 flex-1">
            <Panel
              as="section"
              aria-label={tLibrary(locale, "library.table.label")}
              className="flex min-w-0 flex-col overflow-hidden"
              style={{ width: `${split}%` }}
              data-testid="library-table-slot"
            >
              <IndexingNotice state={indexing} />
              {table ? table(games) : <LibraryTable games={games} />}
            </Panel>
            <div
              role="separator"
              tabIndex={0}
              aria-orientation="vertical"
              aria-valuenow={Math.round(split)}
              aria-valuemin={30}
              aria-valuemax={85}
              aria-label={tLibrary(locale, "library.resize")}
              className="group flex w-1.5 shrink-0 cursor-col-resize touch-none select-none items-center justify-center outline-none"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
              onDoubleClick={() => applySplit(DEFAULT_LIBRARY_SPLIT, true)}
              onKeyDown={onKeyDown}
            >
              <div className="h-full w-0.5 rounded-full bg-transparent transition-colors group-hover:bg-studio-border group-focus-visible:bg-studio-accent" />
            </div>
            <Panel
              as="section"
              aria-label={tLibrary(locale, "library.preview.label")}
              className="min-w-0 flex-1 overflow-hidden"
              data-testid="library-preview-slot"
            >
              {preview ? preview(selected) : selected ? <LibraryPreview item={selected} /> : <LibrarySummary />}
            </Panel>
          </div>
        </div>
      )}
    </div>
  );
}

/** SIG-1275: My Games position backfill progress, shown above the list. */
function IndexingNotice({ state }: { state: MyGamesIndexingState }) {
  const locale = useStudioStore((s) => s.settings.locale);
  if (state.phase === "idle") {
    return null;
  }
  const text =
    state.phase === "running"
      ? state.remaining === null
        ? tLibrary(locale, "library.indexing.running")
        : tLibrary(locale, "library.indexing.remaining", { count: String(state.remaining) })
      : tLibrary(locale, "library.indexing.incomplete");
  return (
    <p role="status" aria-live="polite" className="px-3 py-1 text-xs text-studio-muted" data-testid="library-indexing">
      {text}
    </p>
  );
}

/** Loading / empty / error / partial states plus a one-line-per-game list (until 4/10). */
export function LibraryPlaceholderList({ games }: { games: LibraryGamesState }) {
  const locale = useStudioStore((state) => state.settings.locale);
  const filters = useLibraryStore((s) => s.filters);
  const resetFilters = useLibraryStore((s) => s.resetFilters);
  const selectedKey = useLibraryStore((s) => s.selectedKey);
  const selectGame = useLibraryStore((s) => s.selectGame);
  const filesHydrated = useStudioStore((state) => state.filesHydrated);
  const { items, loading, error, sourceErrors } = games;
  const failed = Object.keys(sourceErrors);

  if (!filesHydrated && items.length === 0) {
    return <LibraryLoadingStatus />;
  }

  if (error && items.length === 0) {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 p-4 text-sm text-studio-fg">
        <p>{tLibrary(locale, "library.error.title", { message: error })}</p>
        <button type="button" className="rounded-md bg-studio-accent px-3 py-1 text-studio-bg" onClick={games.retry}>
          {tLibrary(locale, "library.error.retry")}
        </button>
      </div>
    );
  }
  if (loading && items.length === 0) {
    return (
      <ul aria-busy="true" aria-label={tLibrary(locale, "library.loading")} className="flex flex-col gap-1 p-2">
        {Array.from({ length: SKELETON_ROWS }, (_, index) => (
          <li key={index} data-testid="library-skeleton-row" className="h-6 animate-pulse rounded bg-studio-border/40" />
        ))}
      </ul>
    );
  }
  if (!loading && items.length === 0 && !games.hasMore) {
    const noSources = filters.sources.length === 0 || (failed.length > 0 && failed.length >= filters.sources.length);
    return (
      <div className="flex flex-col items-start gap-2 p-4 text-sm text-studio-muted">
        {failed.length > 0 && <LibraryPartialNotice failed={failed} onRetry={games.retry} textClassName="text-xs" />}
        <p>{tLibrary(locale, noSources ? "library.empty.noSources" : "library.empty.noMatch")}</p>
        {!noSources && hasActiveFilters(filters) && (
          <button type="button" className="rounded-md px-2 py-1 text-studio-accent" onClick={resetFilters}>
            {tLibrary(locale, "library.empty.clearFilters")}
          </button>
        )}
      </div>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {failed.length > 0 && <LibraryPartialNotice failed={failed} onRetry={games.retry} textClassName="text-xs" />}
      {error && (
        <div role="alert" className="flex items-center gap-2 px-3 py-1 text-xs text-studio-fg">
          <span>{tLibrary(locale, "library.error.title", { message: error })}</span>
          <button type="button" className="text-studio-accent" onClick={games.retry}>
            {tLibrary(locale, "library.error.retry")}
          </button>
        </div>
      )}
      <ul className={`min-h-0 flex-1 overflow-auto text-sm ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
        {items.map((item) => (
          <li key={item.key}>
            <button
              type="button"
              aria-pressed={item.key === selectedKey}
              className={`flex w-full gap-2 px-3 py-1 text-left hover:bg-studio-border/30 ${
                item.key === selectedKey ? "bg-studio-border/50" : ""
              }`}
              onClick={() => selectGame(item.key)}
            >
              <span className="truncate">
                {item.white} – {item.black}
              </span>
              <span className="ml-auto shrink-0 text-studio-muted">
                {item.result} {item.date ?? ""}
              </span>
            </button>
          </li>
        ))}
        {games.hasMore && (
          <li className="p-2">
            <button type="button" className="text-studio-accent" onClick={games.loadMore} disabled={games.loadingMore}>
              {tLibrary(locale, games.loadingMore ? "library.loadingMore" : "library.loadMore")}
            </button>
          </li>
        )}
      </ul>
    </div>
  );
}
