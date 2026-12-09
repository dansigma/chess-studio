"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStudioStore } from "@/src/store/studio-store";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { explorerSourceTitle, type ExplorerGameRow, type ExplorerResponse } from "@/src/lib/explorer-types";
import { fetchXdGames } from "@/src/lib/xd-database/explorer";
import { xdSameGameIds } from "@/src/lib/xd-database/manifest";

// Releases that share game ids (v4 and v5) page the same posting lists.
const sameXdGames = (a?: number, b?: number) => a === b || (a !== undefined && b !== undefined && xdSameGameIds(a, b));
import { formatYearMonth } from "@/src/lib/game-date";
import { openXdGame, revealActiveBoard } from "./open-xd-game";
import { useExplorerData } from "./use-explorer-data";
import { trackGamesList } from "./games-list-visibility";
import { lockedExplorerData, useLockablePosition } from "./use-lockable-position";
import { PositionLockButton } from "./PositionLockButton";
import { LibraryLoadingStatus } from "./library/LibraryLoadingStatus";
import { GAMES_DATE_MIN_WIDTH, GAMES_ECO_MIN_WIDTH, GAMES_EVENT_MIN_WIDTH, useElementPanelSize } from "./use-panel-size";
import { GameOpenRow } from "./GameOpenRow";
import { ResultMark } from "./ResultMark";
import { PlayerCell, outcomeFor } from "./ui/PlayerCell";

async function loadMastersPgn(id: string): Promise<string> {
  const response = await fetch(`/api/masters-pgn?id=${encodeURIComponent(id)}`);
  if (!response.ok) throw new Error("not found");
  return response.text();
}

/**
 * SIG-1746: which table columns fit the panel width. Event hides first, then
 * date, then ECO (the thresholds nest, so each wider column set implies the
 * narrower ones), keeping the player columns readable instead of letting
 * headers and ratings overlap in a narrow panel.
 */
export function gamesTableLayout(width: number, hasEvent: boolean): {
  showEventColumn: boolean;
  showDateColumn: boolean;
  showEcoColumn: boolean;
  gridCols: string;
} {
  const showEventColumn = hasEvent && width >= GAMES_EVENT_MIN_WIDTH;
  const showDateColumn = width >= GAMES_DATE_MIN_WIDTH;
  const showEcoColumn = width >= GAMES_ECO_MIN_WIDTH;
  const gridCols = showEventColumn
    ? "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_minmax(0,0.8fr)_56px_36px]"
    : showDateColumn
      ? "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_56px_36px]"
      : showEcoColumn
        ? "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)_36px]"
        : "grid-cols-[44px_minmax(0,1fr)_minmax(0,1fr)]";
  return { showEventColumn, showDateColumn, showEcoColumn, gridCols };
}

export function GamesPanel() {
  const locale = useStudioStore((state) => state.settings.locale);
  const sharedExplorer = useStudioStore((state) => state.explorer);
  const sharedLoading = useStudioStore((state) => state.explorerGamesLoading);
  const sharedError = useStudioStore((state) => state.explorerError);
  const sharedRetry = useStudioStore((state) => state.retryExplorer);
  const openListedGame = useStudioStore((state) => state.openListedGame);
  const setStatus = useStudioStore((state) => state.setStatus);
  const filters = useStudioStore((state) => state.settings.xdExplorerFilters);
  const source = useStudioStore((state) => state.databaseSource);
  const filesHydrated = useStudioStore((state) => state.filesHydrated);
  const databases = useStudioStore((state) => state.files.databases);
  const setActivity = useStudioStore((state) => state.setActivity);
  // SIG-1455: the shared feed always follows the board, so a locked Games
  // panel runs its own query for the locked FEN until it is unlocked.
  const position = useLockablePosition();
  const [retryTick, setRetryTick] = useState(0);
  // SIG-1746: column hiding follows the panel's own width. The root element
  // is state (not just a ref) so the observer follows it when it mounts late
  // (the LibraryLoadingStatus early return above mounts it only after files
  // hydrate). The games-list tracker shares the callback; React calls the
  // old callback (or its returned cleanup) when `locked` flips the identity,
  // so registration stops while locked and resumes on unlock.
  const [rootElement, setRootElement] = useState<HTMLDivElement | null>(null);
  const setRootRef = useCallback(
    (element: HTMLDivElement | null) => {
      setRootElement(element);
      if (!element || position.locked) {
        return;
      }
      return trackGamesList(element);
    },
    [position.locked],
  );
  const { width: panelWidth } = useElementPanelSize(rootElement);
  const own = useExplorerData(source, retryTick, true, position.fen, position.locked);
  const explorer = position.locked ? lockedExplorerData(own.explorer, sharedExplorer, position.fen) : sharedExplorer;
  const loading = position.locked ? own.gamesLoading : sharedLoading;
  const explorerError = position.locked ? own.error : sharedError;
  const retryExplorer = position.locked ? () => setRetryTick((count) => count + 1) : sharedRetry;

  // SIG-1192: masters/online rows carry no event name, so the column is
  // only shown when at least one listed game has one (curated, personal).
  const xd = source === "xadrez-digital";
  const error = xd && explorerError;
  const [more, setMore] = useState<{
    explorer: ExplorerResponse; rows: ExplorerGameRow[]; cursor: string | null; loading: boolean; error: boolean;
  }>();
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => {
    request.current?.abort();
    request.current = null;
  }, [explorer, filters, source]);

  const extra = more?.explorer === explorer ? more : undefined;
  const cursor = extra ? extra.cursor : explorer?.nextCursor;
  const games = xd && (loading || error || explorer?.source !== source)
    ? [] : [...(explorer?.games ?? []), ...(extra?.rows ?? [])];

  async function loadMore() {
    if (!explorer || !cursor || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    const rows = extra?.rows ?? [];
    setMore({ explorer, rows, cursor, loading: true, error: false });
    try {
      const page = await fetchXdGames(explorer.fen, filters, controller.signal, undefined, cursor);
      if (page.games.length && !sameXdGames(page.xdRelease, explorer.xdRelease)) throw new Error("XD release changed during paging");
      if (!controller.signal.aborted) {
        setMore({ explorer, rows: [...rows, ...page.games], cursor: page.nextCursor ?? null, loading: false, error: false });
      }
    } catch {
      if (!controller.signal.aborted) setMore({ explorer, rows, cursor, loading: false, error: true });
    } finally {
      if (request.current === controller) request.current = null;
    }
  }

  const showEvent = games.some((game) => Boolean(game.event));
  // SIG-1192: each rating lives inside its player's cell. As separate
  // right-aligned columns, White's rating sat against Black's name and read
  // as Black's. SIG-1746: narrow panels hide event/date/ECO progressively.
  const { showEventColumn, showDateColumn, showEcoColumn, gridCols } = gamesTableLayout(panelWidth, showEvent);

  async function openGame(game: ExplorerGameRow, openInNewBoard = false) {
    const gameSource = explorer?.source ?? source;
    const board = {
      title: `${game.whiteName} vs ${game.blackName}`,
      atFen: explorer?.fen,
      openInNewBoard,
    };
    if (!game.pgn && gameSource === "xadrez-digital") {
      await openXdGame({ id: game.id, xdRelease: explorer?.xdRelease, ...board }, locale);
      return;
    }
    setStatus(tPanels(locale, "games.loading"));
    try {
      if (!game.pgn && gameSource !== "masters") {
        setStatus(tPanels(locale, "games.noPgn"));
        return;
      }
      const pgn = game.pgn || await loadMastersPgn(game.id);
      openListedGame({ ...board, pgn });
      setStatus(null);
      revealActiveBoard();
    } catch {
      setStatus(tPanels(locale, "games.loadFailed"));
    }
  }

  if (!filesHydrated && source.startsWith("file:")) return <LibraryLoadingStatus />;

  return (
    <div
      ref={setRootRef}
      className="flex h-full flex-col bg-studio-panel text-dense text-studio-fg"
    >
      <div className="flex items-center justify-between border-b border-studio-border-subtle px-3 py-2 text-caption text-studio-faint">
        {/* SIG-1192: name the source, not the tab ("Games · Games" before). */}
        <span>{tPanels(locale, "games.title", { name: explorerSourceTitle(source, databases, locale) })}</span>
        <span className="flex items-center gap-1">
          {games.length === 1
            ? tPanels(locale, "games.shown.one", { count: games.length })
            : tPanels(locale, "games.shown.other", { count: games.length })}
          <PositionLockButton position={position} locale={locale} />
        </span>
      </div>
      <div className={`grid ${gridCols} gap-x-3 border-b border-studio-border-subtle px-3 py-1.5 text-[10px] uppercase tracking-wide text-studio-faint`}>
        <span className="min-w-0 truncate">{tPanels(locale, "games.column.result")}</span>
        <span className="min-w-0 truncate">{tPanels(locale, "games.column.white")}</span>
        <span className="min-w-0 truncate">{tPanels(locale, "games.column.black")}</span>
        {showEventColumn ? <span className="min-w-0 truncate">{tPanels(locale, "games.column.event")}</span> : null}
        {showDateColumn ? <span className="min-w-0 truncate">{tPanels(locale, "games.column.date")}</span> : null}
        {showEcoColumn ? <span className="min-w-0 truncate">{tPanels(locale, "games.column.eco")}</span> : null}
      </div>
      <div className="min-h-0 flex-1 overflow-auto" aria-busy={loading || undefined}>
        {loading ? (
          <div className="px-3 py-4 text-studio-faint" role="status">
            {tPanels(locale, "games.loadingGames")}
          </div>
        ) : null}
        {!loading && error ? (
          <div className="px-3 py-4 text-studio-faint" role="alert">
            {tPanels(locale, "explorer.error")}{" "}
            <button type="button" className="underline" onClick={retryExplorer}>
              {tPanels(locale, "explorer.errorRetry")}
            </button>
          </div>
        ) : null}
        {!loading && !error && !cursor && games.length === 0 ? (
          <div className="flex flex-col items-start gap-2 px-3 py-4 text-studio-faint">
            <p>{tPanels(locale, "games.empty")}</p>
            {/* SIG-1385: the empty row points at the import flow — same
                `setActivity("mygames")` the activity bar uses to open My Games. */}
            <button
              type="button"
              onClick={() => setActivity("mygames")}
              className="rounded bg-studio-hover px-2 py-0.5 text-caption font-medium text-studio-accent-text hover:bg-studio-hover-strong"
            >
              {tPanels(locale, "games.import")}
            </button>
          </div>
        ) : null}
        {games.map((game) => (
          <GameOpenRow
            key={game.id}
            className={`grid w-full ${gridCols} items-center gap-x-3 px-3 py-1.5 text-left hover:bg-studio-hover`}
            onOpen={() => void openGame(game)}
            onOpenNew={() => void openGame(game, true)}
          >
            <ResultMark winner={game.winner} />
            <PlayerCell name={game.whiteName} rating={game.whiteRating} outcome={outcomeFor(game.winner, "white")} />
            <PlayerCell name={game.blackName} rating={game.blackRating} outcome={outcomeFor(game.winner, "black")} />
            {showEventColumn ? <span className="truncate text-studio-muted">{game.event ?? ""}</span> : null}
            {showDateColumn ? (
              <span className="truncate tabular-nums text-studio-faint">{formatYearMonth(game.year, game.month)}</span>
            ) : null}
            {showEcoColumn ? <span className="font-medium tabular-nums text-studio-muted">{game.eco ?? ""}</span> : null}
          </GameOpenRow>
        ))}
        {xd && explorer?.index && explorer.source === source && !loading && !error && cursor ? (
          <div className="px-3 py-2">
            {extra?.error ? <p role="alert">{tPanels(locale, "explorer.error")}</p> : null}
            <button type="button" className="text-studio-accent" disabled={extra?.loading} onClick={() => void loadMore()}>
              {tPanels(locale, extra?.loading ? "games.loadingGames" : "games.loadMore")}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
