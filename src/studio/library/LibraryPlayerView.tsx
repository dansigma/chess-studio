"use client";

import { useMemo, useState, type ReactNode } from "react";
import { Chess } from "chess.js";
import { ArrowLeft, Plus, X } from "lucide-react";
import { formatSan, sideFromFen } from "@/src/chess/move-notation";
import { START_FEN } from "@/src/chess/tree";
import { formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import { tReport } from "@/src/i18n/player-report-strings";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { DEFAULT_OVERVIEW_FILTERS, filterGames } from "@/src/lib/my-games/overview-filters";
import { bookmarkKey } from "@/src/lib/player-bookmarks";
import { playerGamesFromIndex, playerMoveStatsFromIndex } from "@/src/lib/player-stats";
import type { PlayerColorFilter, PlayerHit, PlayerResultFilter } from "@/src/lib/player-types";
import { PLAYER_HISTORY_BATCH_SIZE } from "@/src/lib/players/dossier-download";
import { loadJoinedAccounts, MAX_JOINED_ACCOUNTS, PRESENCIAL_TIME_CLASS, saveJoinedAccounts } from "@/src/lib/players/joined-players";
import { useStudioStore } from "@/src/store/studio-store";
import { MyStatsFilterBar } from "../MyStatsOverviewHeader";
import { PlayerGameRows, playerPositionCount } from "../PlayerGamesPanel";
import { Button, IconButton } from "../ui/Button";
import { ColorLabel } from "../ui/ColorSwatch";
import { Panel } from "../ui/Panel";
import { PLAYER_TREE_ROW_GRID, PlayerTreeRowCells } from "../PlayerTreeRowCells";
import { DossierAccountPicker } from "./dossier/DossierAccountPicker";
import { useJoinedPlayerGames } from "./use-player-games";
import { usePlayerIndex } from "../use-player-index";

const COLORS = { all: "players.filter.all", white: "players.filter.white", black: "players.filter.black" } as const;
const RESULTS = { win: "players.filter.won", loss: "players.filter.lost", draw: "players.filter.draw" } as const;
const SPEEDS = ["ultraBullet", "bullet", "blitz", "rapid", "classical", "daily", "correspondence", PRESENCIAL_TIME_CLASS] as const;

type TreeStep = { fen: string; san: string };

export function LibraryPlayerView({ player, initialColor, onBack, onPrepare }: {
  player: PlayerHit;
  initialColor: PlayerColorFilter;
  onBack: () => void;
  onPrepare: (player: PlayerHit, color: PlayerColorFilter) => void;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const notation = useStudioStore((state) => state.settings.moveNotation);
  const [accounts, setAccounts] = useState(() => {
    const { primary, joined } = loadJoinedAccounts(player);
    return [primary, ...joined];
  });
  const [adding, setAdding] = useState(false);
  const [limit, setLimit] = useState<number>(PLAYER_HISTORY_BATCH_SIZE);
  const [now] = useState(Date.now);
  const [filters, setFilters] = useState({ ...DEFAULT_OVERVIEW_FILTERS, color: initialColor });
  const [result, setResult] = useState<PlayerResultFilter>("all");
  const [path, setPath] = useState<TreeStep[]>([]);
  const fen = path.at(-1)?.fen ?? START_FEN;
  const data = useJoinedPlayerGames(accounts, undefined, limit, true);
  const { index, indexing } = usePlayerIndex(data.games);
  const included = useMemo(() => new Set(filterGames(data.games, filters, now).filter(
    (game) => result === "all" || game.playerResult === result,
  )), [data.games, filters, now, result]);
  const moves = useMemo(() => playerMoveStatsFromIndex(index, fen, false, included), [index, fen, included]);
  const reached = useMemo(() => playerGamesFromIndex(index, fen, included), [index, fen, included]);
  const positionGames = moves.reduce((sum, row) => sum + row.games, 0);

  const sideToMove = sideFromFen(fen);

  function changeAccounts(next: PlayerHit[]) {
    setAccounts(next);
    saveJoinedAccounts(next[0], next.slice(1));
  }

  return (
    <div className="@container min-h-0 flex-1 overflow-y-auto text-dense text-studio-fg">
      <div className="flex min-h-full flex-col gap-1.5 @min-[760px]:h-full">
        <Panel as="header" className="flex shrink-0 flex-col gap-2 p-3">
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="ghost" onClick={onBack}>
              <ArrowLeft size={14} />{tLibrary(locale, "library.dossier.back")}
            </Button>
            <h2 className="text-base font-semibold">{data.displayName ?? accounts[0].displayName}</h2>
            <span className="text-caption text-studio-muted">
              {playerPositionCount(locale, data.games.length, reached.length)}
            </span>
            <Button size="sm" variant="primary" className="ml-auto" onClick={() => onPrepare(accounts[0], filters.color)}>
              {tLibrary(locale, "library.playerTree.prepare")}
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {accounts.map((account, index) => (
              <span key={account.id} className="inline-flex items-center gap-1 rounded bg-studio-hover px-2 py-1 text-caption text-studio-muted">
                {tLibrary(locale, `library.dossier.source.${account.source}`)} · {account.username}
                {index > 0 && (
                  <IconButton size="sm" label={tLibrary(locale, "library.dossier.removeAccount", { name: account.username })}
                    onClick={() => changeAccounts(accounts.filter((item) => item !== account))}>
                    <X size={12} />
                  </IconButton>
                )}
              </span>
            ))}
            {!adding && accounts.length < MAX_JOINED_ACCOUNTS && (
              <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
                <Plus size={14} />{tLibrary(locale, "library.dossier.addAccount")}
              </Button>
            )}
          </div>
          {adding && <DossierAccountPicker joinedIds={new Set(accounts.map((account) => account.id))}
            onSelect={(account) => {
              if (!accounts.some((item) => bookmarkKey(item) === bookmarkKey(account))) changeAccounts([...accounts, account]);
              setAdding(false);
            }} onClose={() => setAdding(false)} />}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <MyStatsFilterBar hideColor locale={locale} filters={filters} onChange={setFilters}
              timeClasses={SPEEDS} timeClassLabel={(speed) => {
                if (speed === PRESENCIAL_TIME_CLASS) return tLibrary(locale, "library.dossier.timeClass.presencial");
                if (speed === "correspondence") return tReport(locale, "correspondence");
                if (speed === "daily") return tLibrary(locale, "library.playerTree.daily");
                if (speed === "ultraBullet") return "UltraBullet";
                return tPanels(locale, `explorer.filter.${speed as "bullet" | "blitz" | "rapid" | "classical"}`);
              }} />
            {data.download?.hasMore && (
              <Button size="sm" disabled={data.loading} onClick={() => setLimit(limit + PLAYER_HISTORY_BATCH_SIZE)}>
                {tLibrary(locale, "library.dossier.loadMore")}
              </Button>
            )}
          </div>
          {(data.loading || indexing) && <p role="status" className="text-caption text-studio-muted">
            {tLibrary(locale, "library.playerTree.progress", { count: formatInteger(locale, data.games.length) })}
          </p>}
          {(data.error || data.partial || data.truncated) && (
            <div className="flex items-center gap-2 text-studio-warning-fg" role="status">
              {data.error ? tPanels(locale, "players.loadError") : tLibrary(locale, "library.dossier.partial")}
              <Button size="sm" disabled={data.loading} onClick={data.retry}>{tLibrary(locale, "library.dossier.retry")}</Button>
            </div>
          )}
          {data.notice && <p role="status" className="text-studio-warning-fg">{data.notice}</p>}
        </Panel>
        <div className="grid min-h-0 flex-1 gap-1.5 @min-[760px]:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <Panel as="section" aria-label={tLibrary(locale, "library.dossier.openings")} className="min-w-0 @min-[760px]:overflow-y-auto">
            <h3 className="px-3 pt-2 font-semibold">{tLibrary(locale, "library.dossier.openings")}</h3>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-2 py-2">
              <FilterChips label={tLibrary(locale, "library.playerTree.color")} active={filters.color}
                options={[
                  ["all", tPanels(locale, COLORS.all)],
                  ["white", <ColorLabel key="white" tone="white" label={tPanels(locale, COLORS.white)} />],
                  ["black", <ColorLabel key="black" tone="black" label={tPanels(locale, COLORS.black)} />],
                ]}
                onChange={(color) => setFilters({ ...filters, color })} />
              <FilterChips label={tLibrary(locale, "library.playerTree.result")} active={result}
                options={[
                  ["all", tLibrary(locale, "library.playerTree.allResults")],
                  ["win", <ColorLabel key="win" tone="white" label={tPanels(locale, RESULTS.win)} />],
                  ["loss", <ColorLabel key="loss" tone="black" label={tPanels(locale, RESULTS.loss)} />],
                  ["draw", <ColorLabel key="draw" tone="draw" label={tPanels(locale, RESULTS.draw)} />],
                ]}
                onChange={setResult} />
            </div>
            <nav aria-label={tLibrary(locale, "library.dossier.moveLines")} className="flex flex-wrap items-center gap-1 border-y border-studio-border-subtle px-2 py-1">
              <Button size="sm" variant="ghost" aria-current={path.length === 0 ? "location" : undefined} onClick={() => setPath([])}>
                {tLibrary(locale, "library.playerTree.start")}
              </Button>
              {path.map((step, index) => {
                const side = index % 2 === 0 ? "w" : "b";
                return (
                  <span key={index} className="flex items-center">
                    <span aria-hidden="true">›</span>
                    <Button size="sm" variant="ghost" aria-current={index === path.length - 1 ? "location" : undefined}
                      onClick={() => setPath(path.slice(0, index + 1))}>
                      {`${Math.floor(index / 2) + 1}${side === "w" ? "." : "…"}${formatSan(step.san, notation, side)}`}
                    </Button>
                  </span>
                );
              })}
            </nav>
            <div className={`${PLAYER_TREE_ROW_GRID} border-b border-studio-border-subtle py-1.5 text-caption uppercase text-studio-faint`}>
              <span>{tPanels(locale, "players.column.move")}</span>
              <span>{tPanels(locale, "players.column.games")}</span>
              <span className="flex items-center gap-2.5 normal-case tracking-normal" aria-label={tPanels(locale, "players.column.split")}>
                <ColorLabel tone="white" label={tPanels(locale, "players.filter.won")} />
                <ColorLabel tone="draw" label={tPanels(locale, "explorer.legend.draws")} />
                <ColorLabel tone="black" label={tPanels(locale, "players.filter.lost")} />
              </span>
            </div>
            {moves.map((row) => (
              <button type="button" key={row.uci} className={`${PLAYER_TREE_ROW_GRID} relative w-full py-1.5 text-left hover:bg-studio-hover`}
                onClick={() => {
                  const chess = new Chess(fen);
                  chess.move(row.san);
                  setPath([...path, { fen: chess.fen(), san: row.san }]);
                }}>
                <PlayerTreeRowCells move={formatSan(row.san, notation, sideToMove)} games={row.games} positionGames={positionGames}
                  white={row.white} draws={row.draws} black={row.black} locale={locale} />
              </button>
            ))}
            {!data.loading && !indexing && moves.length === 0 && <p className="p-3 text-studio-muted">{tPanels(locale, "players.rowEmpty")}</p>}
          </Panel>
          <Panel as="section" aria-label={tPanels(locale, "players.positionGames")} className="min-w-0 @min-[760px]:overflow-y-auto">
            <h3 className="px-3 py-2 font-semibold">{tPanels(locale, "players.positionGames")}</h3>
            <PlayerGameRows key={`${fen}:${filters.color}:${result}:${filters.preset}:${filters.timeClass}`} games={reached} libraryFen={fen} />
            {!data.loading && !indexing && reached.length === 0 && <p className="p-3 text-studio-muted">{tPanels(locale, "players.positionGamesEmpty")}</p>}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function FilterChips<T extends string>({ label, active, options, onChange }: {
  label: string;
  active: T;
  options: [T, ReactNode][];
  onChange: (value: T) => void;
}) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map(([value, name]) => (
        <button type="button" key={value} aria-pressed={active === value} onClick={() => onChange(value)}
          className={`rounded px-2 py-0.5 text-caption ${active === value ? "bg-studio-hover-strong" : "text-studio-muted hover:bg-studio-hover"}`}>
          {name}
        </button>
      ))}
    </div>
  );
}
