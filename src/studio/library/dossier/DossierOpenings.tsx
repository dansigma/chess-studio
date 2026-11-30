"use client";

// SIG-1341: the dossier's "Openings" area. Lists the player's main openings
// for the chosen side as compact cards and shows the move-by-move tree below. Clicking a
// card selects that group for the dossier's games area; "Prepare line" opens
// any line in the Studio oriented to the user's side.
import { useMemo, useState, type KeyboardEvent } from "react";
import { MAIA_DEFAULT_ELO } from "@/src/engine/maia/protocol";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { tLibrary } from "@/src/i18n/library-strings";
import { tMyGames } from "@/src/i18n/my-games-strings";
import { localizeOpeningName } from "@/src/lib/opening-names";
import { buildOpeningTree, worstLines, type OpeningTreeGame } from "@/src/lib/my-games/opening-tree";
import {
  openingFilterToTreeFilters,
  openingRows,
  timeClassOptions,
  type OpeningUiFilters,
} from "@/src/lib/my-games/opening-rows";
import type { OpeningSort } from "@/src/lib/my-games/stats";
import type { OverviewFilters } from "@/src/lib/my-games/overview-filters";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import type { PrepSide } from "@/src/lib/prep/repertoire-coverage";
import { dossierOpenings, type DossierOpeningRow } from "@/src/lib/prep/dossier-openings";
import { buildOpponentHistory } from "@/src/lib/prep/opponent-model";
import { openingGroupKey } from "@/src/lib/prep/opening-group";
import { preparationDepth } from "@/src/lib/prep/preparation-depth";
import { sanMovesForGame } from "@/src/lib/prep/game-sans";
import { useStudioStore } from "@/src/store/studio-store";
import { OpeningLinesTree } from "../../stats/OpeningLinesTree";
import { EcoBadge } from "../../ui/EcoBadge";
import { Panel } from "../../ui/Panel";
import { DossierOpeningMine } from "./DossierOpeningMine";
import { DossierOpeningStatus } from "./DossierOpeningStatus";
import { DossierOpeningWeapons } from "./DossierOpeningWeapons";
import { DossierOpeningsNotice } from "./DossierOpeningsNotice";
import { DossierRepertoireGaps } from "./DossierRepertoireGaps";
import { useDossierStore } from "./dossier-store";
import { prepareLine } from "./prepare-line";
import { useCountsBook } from "./use-counts-book";

const MIN_GAMES_OPTIONS = [1, 3, 5, 10] as const;
const OPENING_SORT_OPTIONS = ["games", "score", "exploitable"] as const;
type DossierOpeningSort = OpeningSort | "exploitable";

function sortRows(rows: readonly DossierOpeningRow[], sort: DossierOpeningSort): DossierOpeningRow[] {
  return [...rows].sort((a, b) => {
    if (sort === "exploitable" && a.performancePct !== b.performancePct) {
      return (a.performancePct ?? Infinity) - (b.performancePct ?? Infinity);
    }
    if (sort === "score" && a.scorePct !== b.scorePct) {
      return b.scorePct - a.scorePct;
    }
    if (a.games !== b.games) {
      return b.games - a.games;
    }
    return a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  });
}

function openingName(row: DossierOpeningRow, locale: SiteLocale): string {
  const name = row.opening ?? row.eco ?? row.key;
  return localizeOpeningName(name, locale, row.eco);
}

function OpeningCard({
  row,
  locale,
  opponentColor,
  selected,
  depth,
  onToggle,
}: {
  row: DossierOpeningRow;
  locale: SiteLocale;
  opponentColor: "white" | "black";
  selected: boolean;
  depth: ReturnType<typeof preparationDepth>;
  onToggle: () => void;
}) {
  const name = openingName(row, locale);
  const lastYear =
    row.lastYear === null ? null : tLibrary(locale, "library.dossier.lastPlayed", { year: row.lastYear });
  const performance = row.performancePct === null ? null : Math.round(row.performancePct);
  function onKeyDown(event: KeyboardEvent<HTMLDivElement>): void {
    // Only the card itself reacts; keys pressed on the nested "Prepare line"
    // button (or a later slot) keep their own behaviour.
    if (event.target !== event.currentTarget) {
      return;
    }
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      onToggle();
    }
  }
  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={name}
      aria-pressed={selected}
      data-testid="dossier-opening-card"
      data-key={row.key}
      onClick={onToggle}
      onKeyDown={onKeyDown}
      className={`flex min-w-0 cursor-pointer flex-col gap-1 rounded-t border p-1.5 text-left ${
        selected
          ? "border-studio-accent bg-studio-accent-soft"
          : "border-transparent hover:border-studio-border-strong hover:bg-studio-hover/40"
      }`}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-dense text-studio-fg">
        <EcoBadge code={row.eco} opening={row.opening} />
        <span className="min-w-0 flex-1 truncate" title={name}>
          {name}
        </span>
        <span className="shrink-0 tabular-nums text-studio-muted" title={tMyGames(locale, "myGames.statsGames")}>
          {formatInteger(locale, row.games)}
        </span>
        <span className="flex shrink-0 items-center gap-1" title={`${formatInteger(locale, row.sharePct)}%`}>
          <span aria-hidden className="h-1.5 w-10 overflow-hidden rounded bg-studio-hover-strong">
            <span
              className="block h-full rounded bg-studio-accent"
              style={{ width: `${Math.max(0, Math.min(100, row.sharePct))}%` }}
            />
          </span>
          <span className="text-caption tabular-nums text-studio-muted">
            {formatInteger(locale, row.sharePct)}%
          </span>
        </span>
        <span className="shrink-0 text-caption tabular-nums text-studio-muted" title={tMyGames(locale, "myGames.statsScore")}>
          {formatInteger(locale, row.scorePct)}%
        </span>
        {row.lastYear === null || lastYear === null ? null : (
          <span className="shrink-0 text-caption tabular-nums text-studio-faint" title={lastYear}>
            {row.lastYear}
          </span>
        )}
      </div>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <DossierOpeningStatus row={row} opponentColor={opponentColor} />
          <DossierOpeningMine row={row} opponentColor={opponentColor} />
        </div>
        <button
          type="button"
          data-testid="dossier-opening-prepare"
          disabled={row.line.length === 0}
          onClick={(event) => {
            event.stopPropagation();
            prepareLine(row.line, opponentColor);
          }}
          className="shrink-0 rounded px-1.5 py-0.5 text-caption font-medium text-studio-accent-text hover:bg-studio-hover disabled:cursor-default disabled:text-studio-disabled"
        >
          {tLibrary(locale, "library.dossier.prepareLine")}
        </button>
      </div>
      {performance !== null || row.recency || row.predictability ? (
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5 text-caption text-studio-muted">
          {performance !== null && (
            <span className="tabular-nums" title={tLibrary(locale, "library.dossier.performance.tooltip")}>
              {tLibrary(locale, "library.dossier.performance", {
                delta: `${performance < 0 ? "−" : performance > 0 ? "+" : ""}${formatInteger(locale, Math.abs(performance))}`,
              })}
            </span>
          )}
          {row.recency && (
            <span className="rounded bg-studio-hover-strong px-1">
              {tLibrary(locale, `library.dossier.recency.${row.recency}`)}
            </span>
          )}
          {row.predictability && (
            <span className="tabular-nums">
              {tLibrary(locale, "library.dossier.predictability", {
                move: row.predictability.move,
                share: formatInteger(locale, row.predictability.sharePct),
              })}
            </span>
          )}
        </div>
      ) : null}
      {depth && (
        <div className="flex flex-wrap gap-x-2 gap-y-0.5 text-caption tabular-nums text-studio-muted">
          {depth.theoryMove !== null && (
            <span>{tLibrary(locale, "library.dossier.theoryDepth", { move: formatInteger(locale, depth.theoryMove) })}</span>
          )}
          {depth.consistencyPct !== null && (
            <span>{tLibrary(locale, "library.dossier.lineConsistency", { share: formatInteger(locale, depth.consistencyPct) })}</span>
          )}
          {depth.firstLongThinkMove !== null && (
            <span>{tLibrary(locale, "library.dossier.firstLongThink", { move: formatInteger(locale, depth.firstLongThinkMove) })}</span>
          )}
        </div>
      )}
    </div>
  );
}

export function DossierOpenings({ games, opponentColor, historyGames = games, playerName, accounts, filters, gameLimit }: {
  games: PlayerGame[];
  opponentColor: PrepSide;
  historyGames?: PlayerGame[];
  playerName?: string;
  accounts?: readonly PlayerHit[];
  filters?: OverviewFilters;
  gameLimit?: number;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const selectedOpening = useDossierStore((state) => state.selectedOpening);
  const selectOpening = useDossierStore((state) => state.selectOpening);
  const clearOpening = useDossierStore((state) => state.clearOpening);
  const [sort, setSort] = useState<DossierOpeningSort>("games");
  const [minGames, setMinGames] = useState(1);
  const [uiFilters, setUiFilters] = useState<OpeningUiFilters>({
    timeClass: "all",
    ratedOnly: false,
    preset: "all",
  });
  const [expandedKeys, setExpandedKeys] = useState<ReadonlySet<string>>(new Set());

  /* eslint-disable react-hooks/purity -- Read the clock when aggregating the loaded games. */
  const openingRowsForSide = useMemo(
    () => dossierOpenings(games, opponentColor, { minGames, now: Date.now() }),
    [games, opponentColor, minGames],
  );
  const opponent = useMemo(() => {
    let rating = MAIA_DEFAULT_ELO;
    let latest = -Infinity;
    for (const game of historyGames) {
      const elo = game.color === "white" ? game.whiteRating : game.blackRating;
      const date = game.playedAt ?? (game.year ? Date.UTC(game.year, (game.month ?? 1) - 1) : -Infinity);
      if (elo !== null && Number.isFinite(elo) && elo > 0 && date >= latest) {
        rating = elo;
        latest = date;
      }
    }
    return { rating, history: buildOpponentHistory(historyGames, Date.now()) };
  }, [historyGames]);
  /* eslint-enable react-hooks/purity */
  const preparationSources = useMemo(() => {
    const labels = { lichess: "Lichess", chesscom: "Chess.com", studio: "Studio", "xadrez-digital": "Base Xadrez Digital" };
    return [...new Set(historyGames.map(game => game.source ? labels[game.source] : "Fonte não informada"))];
  }, [historyGames]);
  const firstGame = historyGames[0];
  const preparationPlayer = playerName ?? (firstGame?.color === "black" ? firstGame.blackName : firstGame?.whiteName) ?? "Oponente";
  const rows = useMemo(() => sortRows(openingRowsForSide, sort), [openingRowsForSide, sort]);

  const book = useCountsBook();
  const depths = useMemo(() => {
    const result = new Map<string, ReturnType<typeof preparationDepth>>();
    if (!book) {
      return result;
    }
    const groups = new Map<string, PlayerGame[]>();
    for (const game of games) {
      if (game.color !== opponentColor) {
        continue;
      }
      const key = openingGroupKey(game);
      if (key === "") {
        continue;
      }
      const group = groups.get(key);
      if (group) {
        group.push(game);
      } else {
        groups.set(key, [game]);
      }
    }
    for (const [key, group] of groups) {
      result.set(key, preparationDepth(group, book, opponentColor));
    }
    return result;
  }, [games, book, opponentColor]);

  const timeClasses = useMemo(() => timeClassOptions(games), [games]);
  // The tree follows the same side and keeps its own (separate) filters.
  const treeGames = useMemo<OpeningTreeGame[]>(
    () =>
      games.flatMap((game) => {
        const sans = sanMovesForGame(game);
        if (sans.length === 0) {
          return [];
        }
        return [
          {
            sans,
            color: game.color,
            result: game.playerResult,
            playedAt: game.playedAt,
            accuracy: null,
            timeClass: game.timeClass ?? null,
            rated: game.rated ?? null,
          },
        ];
      }),
    [games],
  );
  /* eslint-disable react-hooks/purity -- `now` is the memo's intentional clock read (same grain as MyStatsPanel). */
  const treeRoot = useMemo(() => {
    const now = Date.now();
    return buildOpeningTree(treeGames, {
      color: opponentColor,
      now,
      filters: openingFilterToTreeFilters(uiFilters, now),
    });
  }, [treeGames, opponentColor, uiFilters]);
  /* eslint-enable react-hooks/purity */
  const worstKeys = useMemo(
    () => new Set(worstLines(treeRoot).map((line) => line.path.join(" "))),
    [treeRoot],
  );
  const lineRows = useMemo(() => openingRows(treeRoot, expandedKeys, worstKeys), [treeRoot, expandedKeys, worstKeys]);

  function toggle(row: DossierOpeningRow): void {
    if (selectedOpening === row.key) {
      clearOpening();
    } else {
      selectOpening(row.key, row.line);
    }
  }

  function resetTree(): void {
    setExpandedKeys(new Set());
  }

  return (
    <Panel
      as="section"
      aria-label={tLibrary(locale, "library.dossier.openings")}
      className="flex min-w-0 flex-col gap-2 p-2"
      data-testid="dossier-openings"
    >
      <h3 className="text-caption font-semibold text-studio-muted">
        {tLibrary(locale, "library.dossier.openings")}
      </h3>
      <DossierOpeningsNotice />
      <section aria-labelledby="dossier-main-openings" className="flex min-w-0 flex-col gap-1">
        <h4 id="dossier-main-openings" className="text-caption font-semibold text-studio-muted">
          {tLibrary(locale, "library.dossier.mainOpenings")}
        </h4>
        <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-caption text-studio-muted">
          <div role="group" aria-label={tMyGames(locale, "myGames.statsSortBy")} className="flex flex-wrap items-center gap-1">
            <span>{tMyGames(locale, "myGames.statsSortBy")}</span>
            {OPENING_SORT_OPTIONS.map((option) => (
              <button
                key={option}
                type="button"
                aria-pressed={sort === option}
                onClick={() => setSort(option)}
                className={`rounded px-2 py-0.5 text-caption ${sort === option ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`}
              >
                {option === "exploitable"
                  ? tLibrary(locale, "library.dossier.sortExploitable")
                  : tMyGames(locale, option === "games" ? "myGames.statsSortGames" : "myGames.statsSortScore")}
              </button>
            ))}
          </div>
          <div role="group" aria-label={tMyGames(locale, "myGames.statsMinGames")} className="flex items-center gap-1">
            <span>{tMyGames(locale, "myGames.statsMinGames")}</span>
            {MIN_GAMES_OPTIONS.map((value) => (
              <button
                key={value}
                type="button"
                aria-pressed={minGames === value}
                onClick={() => setMinGames(value)}
                className={`rounded px-2 py-0.5 text-caption tabular-nums ${minGames === value ? "bg-studio-hover-strong text-studio-fg" : "text-studio-muted hover:bg-studio-hover"}`}
              >
                {formatInteger(locale, value)}
              </button>
            ))}
          </div>
        </div>
        {rows.length === 0 ? (
          <p
            className="rounded border border-studio-border-subtle p-2 text-dense text-studio-faint"
            data-testid="dossier-openings-empty"
          >
            {tLibrary(locale, "library.dossier.openingsEmpty")}
          </p>
        ) : (
          <ul className="flex min-w-0 flex-col gap-1" data-testid="dossier-openings-list">
            {rows.map((row) => (
              <li key={row.key} className="min-w-0 rounded border border-studio-border-subtle">
                <OpeningCard
                  row={row}
                  depth={depths.get(row.key) ?? null}
                  locale={locale}
                  opponentColor={opponentColor}
                  selected={selectedOpening === row.key}
                  onToggle={() => toggle(row)}
                />
                <DossierOpeningWeapons
                  key={row.eco}
                  row={row}
                  locale={locale}
                  opponentColor={opponentColor}
                  opponent={opponent}
                  player={preparationPlayer}
                  openingLabel={openingName(row, locale)}
                  sources={preparationSources}
                  gameCount={historyGames.length}
                  book={book}
                  accounts={accounts}
                  filters={filters}
                  gameLimit={gameLimit}
                />
              </li>
            ))}
          </ul>
        )}
      </section>
      <section aria-labelledby="dossier-move-lines" className="flex min-w-0 flex-col gap-1">
        <h4 id="dossier-move-lines" className="text-caption font-semibold text-studio-muted">
          {tLibrary(locale, "library.dossier.moveLines")}
        </h4>
        <OpeningLinesTree
          embedded
          locale={locale}
          lineColor={opponentColor}
          // Embedded: the tree's own colour tabs are hidden, and the dossier's
          // top filter is the only colour control (SIG-1405).
          setLineColor={() => undefined}
          uiFilters={uiFilters}
          setUiFilters={(next) => {
            setUiFilters(next);
            resetTree();
          }}
          timeClasses={timeClasses}
          rows={lineRows}
          totalGames={treeRoot.games}
          onToggle={(key) => {
            setExpandedKeys((previous) => {
              const next = new Set(previous);
              if (next.has(key)) {
                next.delete(key);
              } else {
                next.add(key);
              }
              return next;
            });
          }}
          onOpenLine={(path) => prepareLine(path, opponentColor)}
          openLineLabel={tLibrary(locale, "library.dossier.prepareLine")}
        />
      </section>
      <DossierRepertoireGaps games={games} opponentColor={opponentColor} minGames={minGames} />
    </Panel>
  );
}
