"use client";

import { useMemo, useState } from "react";
import { formatYearMonth } from "@/src/lib/game-date";
import type { PlayerGame } from "@/src/lib/player-types";
import { loadXdGamePgn } from "@/src/lib/xd-database/client";
import { formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { useActiveFen } from "@/src/store/hooks";
import { tPanels } from "@/src/i18n/studio-panel-strings.ts";
import { tPrep } from "@/src/i18n/prep-strings";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { openBoardPanel } from "./dock-api";
import { openPlayerDossier } from "./library/dossier/open-player-dossier";
import { GameOpenRow } from "./GameOpenRow";
import { buildPlayerIndex, filterPlayerGames, playerGamesFromIndex } from "@/src/lib/player-stats";
import { useLegacyPlayerGames } from "./use-player-games";
import { ResultMark } from "./ResultMark";
import { parsePlayerPanelParams } from "./player-panel-params";
import { PlayerCell, outcomeFor } from "./ui/PlayerCell";

export function PlayerGamesPanel({ params }: { params?: unknown } = {}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const persisted = parsePlayerPanelParams(params);
  const profile = useStudioStore((state) => state.playerProfile);
  const player = persisted.colorLocked ? persisted.player : profile;
  const { games, loading, notice, loadMore, retry } = useLegacyPlayerGames(player);
  const colorFilter = useStudioStore((state) => state.playerColorFilter);
  const color = persisted.colorLocked ? persisted.color : colorFilter;
  const resultFilter = useStudioStore((state) => state.playerResultFilter);
  const result = persisted.colorLocked ? persisted.result : resultFilter;
  const visible = useMemo(() => filterPlayerGames(games, color, result), [games, color, result]);

  const fen = useActiveFen();
  const index = useMemo(() => buildPlayerIndex(games), [games]);
  const count = useMemo(
    () => filterPlayerGames(playerGamesFromIndex(index, fen), color, result).length,
    [index, fen, color, result],
  );

  if (!player) {
    return (
      <div className="flex h-full items-center justify-center bg-studio-panel text-sm text-studio-faint">
        {tPanels(locale, "players.searchGames")}
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col bg-studio-panel text-dense text-studio-fg">
      <div className="flex items-center justify-between border-b border-studio-border-subtle px-3 py-2 text-caption text-studio-faint">
        <span className="truncate">{tPanels(locale, "players.gamesTitle", { name: player.displayName })}</span>
        <span className="flex items-center gap-2">
          {playerPositionCount(locale, games.length, count)}
          {player.source === "lichess" || player.source === "chesscom" ? (
            <button
              type="button"
              onClick={() => openPlayerDossier(player, "all", true)}
              className="shrink-0 font-medium text-studio-accent-text hover:underline"
            >
              {tPrep(locale, "prep.prepareAgainst")}
            </button>
          ) : null}
        </span>
      </div>
      {notice ? (
        <div className="border-b border-studio-border-subtle bg-studio-warning-bg px-3 py-1.5 text-caption text-studio-warning-fg">
          {notice}
          {retry && <button type="button" className="ml-2 underline" disabled={loading} onClick={retry}>
            {tLibrary(locale, "library.dossier.retry")}
          </button>}
        </div>
      ) : null}
      <div className="min-h-0 flex-1 overflow-auto" aria-busy={loading || undefined}>
        {loading ? (
          <div className="px-3 py-4 text-studio-faint" role="status">
            {tLibrary(locale, "library.playerTree.progress", { count: formatInteger(locale, games.length) })}
          </div>
        ) : null}
        <PlayerGameRows key={`${player.id}:${color}:${result}`} games={visible} />
        {loadMore && <button type="button" className="p-2 text-studio-accent-text" disabled={loading} onClick={loadMore}>
          {tLibrary(locale, "library.dossier.loadMore")}
        </button>}
        {!loading && visible.length === 0 ? (
          <div className="px-3 py-4 text-studio-faint">{tPanels(locale, "players.empty")}</div>
        ) : null}
      </div>
    </div>
  );
}

export function playerPositionCount(locale: SiteLocale, total: number, count: number) {
  return tPanels(locale, "players.countAtPosition", {
    total: tPanels(locale, total === 1 ? "players.count.one" : "players.count.other", { count: formatInteger(locale, total) }),
    count: formatInteger(locale, count),
  });
}

const PAGE_SIZE = 80;

export function PlayerGameRows({ games, libraryFen }: { games: PlayerGame[]; libraryFen?: string }) {
  const [limit, setLimit] = useState(PAGE_SIZE);
  const columns = libraryFen === undefined
    ? "grid-cols-[24px_minmax(0,1fr)_minmax(0,1fr)_50px]"
    : "grid-cols-[24px_minmax(0,1fr)_minmax(0,1fr)_50px_minmax(52px,0.65fr)]";
  const locale = useStudioStore((state) => state.settings.locale);
  const importPlayerGame = useStudioStore((state) => state.importPlayerGame);
  const setStatus = useStudioStore((state) => state.setStatus);

  function openGame(game: PlayerGame, openInNewBoard = false) {
    if (game.xdId !== undefined) {
      // Base Xadrez Digital lines are cut at 50 plies: open the full game.
      void loadXdGamePgn(String(game.xdId)).then(
        (pgn) => showGame({ ...game, pgn, moves: undefined }, openInNewBoard),
        () => setStatus(tPanels(locale, "players.noPgn")),
      );
      return;
    }
    if (!game.pgn && !game.moves) {
      setStatus(tPanels(locale, "players.noPgn"));
      return;
    }
    showGame(game, openInNewBoard);
  }

  function showGame(game: PlayerGame, openInNewBoard: boolean) {
    importPlayerGame(game, { openInNewBoard: openInNewBoard || libraryFen !== undefined, atFen: libraryFen });
    setStatus(null);
    // SIG-911: the import activates a board session in the store, so reveal
    // its `board:*` panel too — otherwise the game sits on an invisible board
    // and notation navigation looks frozen. Unconditional: it covers the
    // preview board on a plain click and the new board opened via
    // double-click/Shift+Enter.
    const active = selectActiveBoard(useStudioStore.getState());
    openBoardPanel(active.id, active.title);
    if (libraryFen !== undefined) useStudioStore.getState().setWorkspaceView("studio");
  }

  return (
    <>
      <div className={`grid ${columns} gap-x-2 border-b border-studio-border-subtle px-3 py-1.5 text-[10px] uppercase tracking-wide text-studio-faint`}>
        <span className="truncate">{tPanels(locale, "games.column.result")}</span>
        <span className="truncate">{tPanels(locale, "games.column.white")}</span>
        <span className="truncate">{tPanels(locale, "games.column.black")}</span>
        <span className="truncate">{tPanels(locale, "games.column.date")}</span>
        {libraryFen !== undefined && <span className="truncate">{tLibrary(locale, "library.dossier.sourceFilter")}</span>}
      </div>
      {games.slice(0, limit).map((game) => (
        <GameOpenRow
          key={game.id}
          className={`grid w-full ${columns} items-center gap-x-2 px-3 py-1.5 text-left hover:bg-studio-hover`}
          previewEnabled={libraryFen === undefined ? undefined : false}
          title={libraryFen === undefined ? undefined : tLibrary(locale, "library.dossier.openInStudio")}
          onOpen={() => openGame(game)}
          onOpenNew={() => openGame(game, true)}
        >
          <ResultMark winner={game.winner} />
          <PlayerCell name={game.whiteName} rating={game.whiteRating ?? null} outcome={outcomeFor(game.winner, "white")} />
          <PlayerCell name={game.blackName} rating={game.blackRating ?? null} outcome={outcomeFor(game.winner, "black")} />
          <span className="truncate tabular-nums text-studio-faint">{formatYearMonth(game.year, game.month)}</span>
          {libraryFen !== undefined && game.source && (
            <span className="truncate text-caption text-studio-faint" title={tLibrary(locale, `library.dossier.source.${game.source}`)}>
              {tLibrary(locale, `library.dossier.source.${game.source}`)}
            </span>
          )}
        </GameOpenRow>
      ))}
      {games.length > limit && <button type="button" className="p-2 text-studio-accent-text" onClick={() => setLimit(limit + PAGE_SIZE)}>
        {tLibrary(locale, "library.playerTree.showMore")}
      </button>}
    </>
  );
}
