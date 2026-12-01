"use client";

import { useMemo, useState } from "react";
import { formatInteger } from "@/src/i18n/format";
import { tLibrary, type LibraryStringKey } from "@/src/i18n/library-strings";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { filterGames, overviewKpis } from "@/src/lib/my-games/overview-filters";
import { timeClassOptions } from "@/src/lib/my-games/opening-rows";
import { CHESSCOM_DOSSIER_TIME_CLASSES } from "@/src/lib/players/chesscom-dossier";
import {
  MAX_JOINED_ACCOUNTS,
  PRESENCIAL_TIME_CLASS,
  withDossierTimeClass,
} from "@/src/lib/players/joined-players";
import { LICHESS_DOSSIER_PERFS } from "@/src/lib/players/lichess-dossier";
import type { PlayerGame, PlayerSource } from "@/src/lib/player-types";
import { oppositeSide, type PrepSide } from "@/src/lib/prep/repertoire-coverage";
import { useStudioStore } from "@/src/store/studio-store";
import { openPreparationLayout } from "../../open-preparation-layout";
import { MyStatsFilterBar, MyStatsKpiCards } from "../../MyStatsOverviewHeader";
import { Button, IconButton } from "../../ui/Button";
import { Panel } from "../../ui/Panel";
import { useIsMobile } from "../../use-is-mobile";
import { useJoinedPlayerGames } from "../use-player-games";
import { DossierAccountPicker } from "./DossierAccountPicker";
import { DossierGames } from "./DossierGames";
import { DossierHeadToHead } from "./DossierHeadToHead";
import { DossierOpenings } from "./DossierOpenings";
import { useDossierStore } from "./dossier-store";
import { showPlayerInLibrary } from "./show-in-library";
import { ArrowLeft, UserPlus, X } from "lucide-react";

const ORIGIN_KEYS: Record<PlayerSource, LibraryStringKey> = {
  studio: "library.dossier.origin.local",
  lichess: "library.dossier.origin.lichess",
  chesscom: "library.dossier.origin.chesscom",
  "xadrez-digital": "library.dossier.origin.xadrezDigital",
};

const SOURCE_FILTER_ORDER: readonly PlayerSource[] = ["xadrez-digital", "lichess", "chesscom", "studio"];
const SOURCE_FILTER_KEYS: Record<PlayerSource, LibraryStringKey> = {
  "xadrez-digital": "library.dossier.source.xadrez-digital",
  lichess: "library.dossier.source.lichess",
  chesscom: "library.dossier.source.chesscom",
  studio: "library.dossier.source.studio",
};

const SIDE_LABELS = {
  white: "library.dossier.side.white",
  black: "library.dossier.side.black",
} as const;

export function dominantColor(games: readonly PlayerGame[]): "white" | "black" {
  let white = 0;
  let black = 0;
  for (const game of games) {
    if (game.color === "white") {
      white += 1;
    } else {
      black += 1;
    }
  }
  return black > white ? "black" : "white";
}

function gameYear(game: PlayerGame): number | null {
  if (game.year != null) {
    return game.year;
  }
  if (game.playedAt != null) {
    return new Date(game.playedAt).getUTCFullYear();
  }
  return null;
}

/** First and last year covered by the games, or null when none is dated. */
export function playerYearRange(games: readonly PlayerGame[]): [number, number] | null {
  let first: number | null = null;
  let last: number | null = null;
  for (const game of games) {
    const year = gameYear(game);
    if (year === null) {
      continue;
    }
    first = first === null ? year : Math.min(first, year);
    last = last === null ? year : Math.max(last, year);
  }
  return first === null || last === null ? null : [first, last];
}

export function LibraryPlayerDossier() {
  const isMobile = useIsMobile();
  const locale = useStudioStore((state) => state.settings.locale);
  const player = useDossierStore((state) => state.player);
  const joinedAccounts = useDossierStore((state) => state.joinedAccounts);
  const sourceFilter = useDossierStore((state) => state.sourceFilter);
  const addJoinedAccount = useDossierStore((state) => state.addJoinedAccount);
  const removeJoinedAccount = useDossierStore((state) => state.removeJoinedAccount);
  const setSourceFilter = useDossierStore((state) => state.setSourceFilter);
  const filters = useDossierStore((state) => state.filters);
  const setFilters = useDossierStore((state) => state.setFilters);
  const clearOpening = useDossierStore((state) => state.clearOpening);
  const closePlayer = useDossierStore((state) => state.closePlayer);
  const gameLimit = useDossierStore((state) => state.gameLimit);
  const loadMore = useDossierStore((state) => state.loadMore);
  const [pickerOpen, setPickerOpen] = useState(false);

  const allAccounts = useMemo(() => (player ? [player, ...joinedAccounts] : []), [player, joinedAccounts]);
  const joinedIds = useMemo(() => new Set(allAccounts.map((account) => account.id)), [allAccounts]);
  const games = useJoinedPlayerGames(allAccounts, filters, gameLimit);
  const normalizedGames = useMemo(
    () => games.games.map((game) => withDossierTimeClass(game, player?.source)),
    [games.games, player?.source],
  );
  const presentSources = useMemo(() => {
    const present = new Set<PlayerSource>();
    for (const account of allAccounts) {
      present.add(account.source);
    }
    for (const game of normalizedGames) {
      if (game.source) {
        present.add(game.source);
      }
    }
    return SOURCE_FILTER_ORDER.filter((source) => present.has(source));
  }, [allAccounts, normalizedGames]);
  const sourceGames = useMemo(
    () => (sourceFilter === "all" ? normalizedGames : normalizedGames.filter((game) => game.source === sourceFilter)),
    [normalizedGames, sourceFilter],
  );

  const defaultColor = useMemo(() => dominantColor(sourceGames), [sourceGames]);
  const opponentColor = filters.color === "all" ? defaultColor : filters.color;
  const userColor = oppositeSide(opponentColor);

  /* eslint-disable react-hooks/purity -- `now` is the memo's intentional clock read (same grain as MyStatsPanel). */
  // The prep board records these filters for "Atualizar preparação", so store the
  // colour the opponent actually plays rather than "all".
  const opponentFilters = useMemo(() => ({ ...filters, color: opponentColor }), [filters, opponentColor]);
  const filtered = useMemo(() => filterGames(sourceGames, opponentFilters, Date.now()),
    [sourceGames, opponentFilters]);
  /* eslint-enable react-hooks/purity */
  const kpis = useMemo(() => overviewKpis(filtered), [filtered]);
  const source = player?.source;
  const timeClasses = useMemo(() => {
    const merged = new Set(timeClassOptions(sourceGames));
    const hasLichess = (sourceFilter === "all" || sourceFilter === "lichess")
      && allAccounts.some((account) => account.source === "lichess")
      && Boolean(games.download);
    const hasChesscom = (sourceFilter === "all" || sourceFilter === "chesscom")
      && allAccounts.some((account) => account.source === "chesscom")
      && Boolean(games.download);
    if (hasLichess) {
      for (const perf of LICHESS_DOSSIER_PERFS) {
        merged.add(perf);
      }
    }
    if (hasChesscom) {
      for (const tc of CHESSCOM_DOSSIER_TIME_CLASSES) {
        merged.add(tc);
      }
    }
    return [...merged];
  }, [sourceGames, sourceFilter, allAccounts, games.download]);
  const provider = source === "chesscom" ? "Chess.com" : "Lichess";
  const period = useMemo(() => playerYearRange(sourceGames), [sourceGames]);
  const displayName = games.displayName ?? player?.displayName;
  const recentGamesNotice = games.truncated && games.total !== undefined
    ? tPanels(locale, "players.xd.recent", {
        shown: formatInteger(locale, sourceGames.length),
        total: formatInteger(locale, games.total),
      })
    : null;
  const notice = games.notice ?? recentGamesNotice
    ?? (games.partial || games.truncated ? tLibrary(locale, "library.dossier.partial") : null);

  function chooseSide(side: PrepSide) {
    const color = oppositeSide(side);
    if (color !== opponentColor) {
      clearOpening();
    }
    setFilters({ ...filters, color });
  }

  function openInStudio() {
    if (!player) {
      return;
    }
    const accounts = sourceFilter === "all" ? allAccounts : allAccounts.filter(account => account.source === sourceFilter);
    openPreparationLayout({
      accounts, opponentColor, displayName: displayName ?? player.displayName, filters: opponentFilters, gameLimit, path: [],
    });
  }

  return (
    <Panel
      as="section"
      aria-label={tLibrary(locale, "library.dossier.label")}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      data-testid="library-player-dossier"
    >
      {player === null ? (
        <p className="p-4 text-dense text-studio-muted" data-testid="library-player-dossier-hint">
          {tLibrary(locale, "library.dossier.hint")}
        </p>
      ) : (
        <div className="min-h-0 flex-1 overflow-y-auto">
          <div className="@container flex min-w-0 flex-col gap-3 p-3">
            <header className={`flex min-w-0 ${isMobile ? "flex-wrap items-center" : "items-start"} gap-2`}>
              {isMobile ? (
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={closePlayer}
                  data-testid="dossier-back-button"
                  className="min-h-[44px] shrink-0"
                >
                  <ArrowLeft size={14} aria-hidden="true" />
                  {tLibrary(locale, "library.dossier.back")}
                </Button>
              ) : null}
              <div className="min-w-0 flex-1">
                <h2 className="truncate text-body font-semibold text-studio-fg" data-testid="dossier-player-name">
                  {displayName}
                </h2>
                <p className="text-caption text-studio-faint" data-testid="dossier-player-meta">
                  {tLibrary(locale, ORIGIN_KEYS[player.source])} ·{" "}
                  {tLibrary(
                    locale,
                    sourceGames.length === 1 ? "library.dossier.games.one" : "library.dossier.games.other",
                    { count: formatInteger(locale, sourceGames.length) },
                  )}
                  {period ? ` · ${period[0]}–${period[1]}` : ""}
                </p>
                {joinedAccounts.length > 0 ? (
                  <div
                    className="mt-1 flex flex-wrap items-center gap-1"
                    data-testid="dossier-joined-accounts"
                  >
                    {allAccounts.map((account) => {
                      const isPrimary = account.id === player.id;
                      return (
                        <span
                          key={account.id}
                          data-testid="dossier-joined-account"
                          className="inline-flex items-center gap-1 rounded border border-studio-border-subtle bg-studio-hover/40 px-1.5 py-0.5 text-caption text-studio-fg"
                        >
                          <span>{account.displayName}</span>
                          <span className="text-studio-faint">· {tLibrary(locale, ORIGIN_KEYS[account.source])}</span>
                          {!isPrimary ? (
                            <button
                              type="button"
                              aria-label={tLibrary(locale, "library.dossier.removeAccount", { name: account.displayName })}
                              onClick={() => removeJoinedAccount(account.id)}
                              className="flex h-3.5 w-3.5 items-center justify-center rounded-full text-studio-faint hover:bg-studio-hover-strong hover:text-studio-fg"
                            >
                              <X size={10} />
                            </button>
                          ) : null}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
                {allAccounts.length < MAX_JOINED_ACCOUNTS ? (
                  <div className="mt-1">
                    <button
                      type="button"
                      data-testid="dossier-add-account"
                      onClick={() => setPickerOpen((open) => !open)}
                      className="inline-flex items-center gap-1 text-caption text-studio-accent-text hover:underline"
                    >
                      <UserPlus size={12} aria-hidden="true" />
                      {tLibrary(locale, "library.dossier.addAccount")}
                    </button>
                  </div>
                ) : null}
              </div>
              {games.fromLoadedFiles ? (
                // SIG-1405: the Studio's player panels load a `studio` player
                // through `/api/players/games`, which reads the online Studio
                // database and sample book — not the PGN files loaded here. So
                // the handoff follows where the dossier's games came from (not
                // `inDatabases`, which server hits and URL players also carry):
                // loaded files → Games tab, anything else → Studio.
                <Button size="sm" variant="ghost" onClick={() => showPlayerInLibrary(player, opponentColor)}>
                  {tLibrary(locale, "library.dossier.viewGames")}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" onClick={openInStudio}>
                  {tLibrary(locale, "library.dossier.openInStudio")}
                </Button>
              )}
              {!isMobile ? (
                <IconButton size="sm" label={tLibrary(locale, "library.dossier.close")} onClick={closePlayer}>
                  <X size={14} />
                </IconButton>
              ) : null}
            </header>
            {pickerOpen && allAccounts.length < MAX_JOINED_ACCOUNTS ? (
              <DossierAccountPicker
                joinedIds={joinedIds}
                onSelect={addJoinedAccount}
                onClose={() => setPickerOpen(false)}
              />
            ) : null}
            {presentSources.length > 1 ? (
              <div
                role="group"
                aria-label={tLibrary(locale, "library.dossier.sourceFilter")}
                data-testid="dossier-source-filter"
                className="flex flex-wrap items-center gap-1 text-caption text-studio-muted"
              >
                <span>{tLibrary(locale, "library.dossier.sourceFilter")}</span>
                <button
                  type="button"
                  aria-pressed={sourceFilter === "all"}
                  onClick={() => setSourceFilter("all")}
                  className={`rounded px-2 py-0.5 text-caption ${sourceFilter === "all" ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`}
                >
                  {tLibrary(locale, "library.dossier.sourceAll")}
                </button>
                {presentSources.map((src) => (
                  <button
                    key={src}
                    type="button"
                    aria-pressed={sourceFilter === src}
                    onClick={() => setSourceFilter(src)}
                    className={`rounded px-2 py-0.5 text-caption ${sourceFilter === src ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`}
                  >
                    {tLibrary(locale, SOURCE_FILTER_KEYS[src])}
                  </button>
                ))}
              </div>
            ) : null}
            <div className="flex flex-col gap-1">
              <div
                role="group"
                aria-label={tLibrary(locale, "library.dossier.iPlay")}
                className="flex flex-wrap items-center gap-1 text-caption text-studio-muted"
              >
                <span>{tLibrary(locale, "library.dossier.iPlay")}</span>
                {(["white", "black"] as const).map((side) => (
                  <button
                    key={side}
                    type="button"
                    aria-pressed={userColor === side}
                    onClick={() => chooseSide(side)}
                    className={`rounded px-2 py-0.5 text-caption ${userColor === side ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`}
                  >
                    {tLibrary(locale, SIDE_LABELS[side])}
                  </button>
                ))}
              </div>
              {!games.loading && !games.error ? (
                <p className="text-caption text-studio-muted" data-testid="dossier-matchup">
                  {tLibrary(locale, "library.dossier.matchup", {
                    userSide: tLibrary(locale, SIDE_LABELS[userColor]),
                    player: player.displayName,
                    opponentSide: tLibrary(locale, SIDE_LABELS[opponentColor]),
                    games: tLibrary(
                      locale,
                      filtered.length === 1 ? "library.dossier.games.one" : "library.dossier.games.other",
                      { count: formatInteger(locale, filtered.length) },
                    ),
                  })}
                </p>
              ) : null}
            </div>
            <MyStatsFilterBar
              locale={locale}
              filters={filters}
              onChange={setFilters}
              timeClasses={timeClasses}
              timeClassLabel={(tc) =>
                tc === PRESENCIAL_TIME_CLASS ? tLibrary(locale, "library.dossier.timeClass.presencial") : tc
              }
              hideColor
              hideTimeClass={timeClasses.length === 0}
            />
            <DossierHeadToHead player={player} opponentGames={games.games} gamesLoading={games.loading} />
            {games.loading ? (
              <p role="status" className="text-dense text-studio-faint">
                {games.download?.paused
                  ? tLibrary(locale, "library.dossier.downloadPause", { provider })
                  : games.download
                    ? tLibrary(locale, "library.dossier.downloadProgress", {
                        count: formatInteger(locale, games.games.length),
                        total: formatInteger(locale, gameLimit),
                      })
                    : tLibrary(locale, "library.dossier.loading")}
              </p>
            ) : games.error ? (
              <div role="alert" className="flex flex-col items-start gap-2">
                <p className="text-dense text-studio-fg">
                  {games.download
                    ? tLibrary(locale, "library.dossier.downloadError", { provider })
                    : tLibrary(locale, "library.dossier.error", { message: games.error })}
                </p>
                <Button size="sm" variant="secondary" onClick={games.retry}>
                  {tLibrary(locale, "library.dossier.retry")}
                </Button>
              </div>
            ) : games.noGames ? (
              <p role="status" className="text-dense text-studio-muted">
                {tLibrary(locale, "library.dossier.noGames")}
              </p>
            ) : null}
            {!games.loading && !games.error && !games.noGames && games.download?.hasMore ? (
              <Button size="sm" variant="secondary" className="self-start" onClick={loadMore}>
                {tLibrary(locale, "library.dossier.loadMore")}
              </Button>
            ) : null}
            {notice ? (
              <p
                role="status"
                className="rounded bg-studio-hover/60 px-2 py-1 text-caption text-studio-muted"
                data-testid="dossier-partial"
              >
                {notice}
              </p>
            ) : null}
            {(!games.loading && !games.error && !games.noGames) || games.games.length > 0 ? (
              <>
                {filtered.length === 0 ? (
                  <p role="status" className="text-dense text-studio-muted" data-testid="dossier-filter-empty">
                    {tLibrary(locale, "library.dossier.noMatch")}
                  </p>
                ) : (
                  <MyStatsKpiCards locale={locale} kpis={kpis} hideAccuracy />
                )}
                <div className="grid min-w-0 grid-cols-1 gap-3 @min-[720px]:grid-cols-2">
                  <DossierOpenings
                    games={filtered}
                    historyGames={sourceGames}
                    opponentColor={opponentColor}
                    playerName={displayName}
                    accounts={allAccounts}
                    filters={opponentFilters}
                    gameLimit={gameLimit}
                  />
                  <DossierGames games={filtered} />
                </div>
              </>
            ) : null}
          </div>
        </div>
      )}
    </Panel>
  );
}
