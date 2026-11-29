"use client";

import { useEffect, useMemo, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import { formatInteger } from "@/src/i18n/format";
import { tLibrary } from "@/src/i18n/library-strings";
import { localizeOpeningName } from "@/src/lib/opening-names";
import type { PlayerGame, PlayerHit } from "@/src/lib/player-types";
import { headToHead, type HeadToHeadGame } from "@/src/lib/prep/head-to-head";
import { searchXdPlayers } from "@/src/lib/xd-database/client";
import { xdPlayerHit, type XdPlayerSummary } from "@/src/lib/xd-database/players";
import { useStudioStore } from "@/src/store/studio-store";
import { ResultMark } from "../../ResultMark";
import { Button } from "../../ui/Button";
import { SearchInput } from "../../ui/Controls";
import { EcoBadge } from "../../ui/EcoBadge";
import { Panel } from "../../ui/Panel";
import { useDossierStore } from "./dossier-store";
import { useMyGamesForDossier } from "./use-my-games-for-dossier";

const MIN_XD_QUERY = 2;
const XD_DEBOUNCE_MS = 280;
const MAX_XD_RESULTS = 10;

export type DossierHeadToHeadProps = {
  player: PlayerHit;
  opponentGames: readonly PlayerGame[];
  gamesLoading: boolean;
};

function formatGameDate(game: PlayerGame): string {
  if (game.playedAt !== null) {
    return new Date(game.playedAt).toISOString().slice(0, 10);
  }
  if (game.year !== null) {
    return game.month !== null
      ? `${game.year}-${String(game.month).padStart(2, "0")}`
      : String(game.year);
  }
  return "—";
}

function resultBadgeClass(result: HeadToHeadGame["userResult"]): string {
  if (result === "win") return "text-studio-success";
  if (result === "loss") return "text-studio-danger";
  return "text-studio-muted";
}

export function DossierHeadToHead({ player, opponentGames, gamesLoading }: DossierHeadToHeadProps) {
  const locale = useStudioStore((state) => state.settings.locale);
  const xdIdentity = useStudioStore((state) => state.settings.xdIdentity);
  const setXdIdentity = useStudioStore((state) => state.setXdIdentity);
  const previewGame = useDossierStore((state) => state.previewGame);
  const setPreviewGame = useDossierStore((state) => state.setPreviewGame);
  const myGames = useMyGamesForDossier();

  const [collapsed, setCollapsed] = useState(false);
  const [pickingXd, setPickingXd] = useState(false);
  const [xdQuery, setXdQuery] = useState("");
  const [xdResults, setXdResults] = useState<XdPlayerSummary[]>([]);
  const [xdSearching, setXdSearching] = useState(false);
  const [xdFailed, setXdFailed] = useState(false);

  const isXd = player.source === "xadrez-digital";
  const showXdPicker = isXd && (xdIdentity === null || pickingXd);
  const trimmedXdQuery = xdQuery.trim();
  const canSearchXd = showXdPicker && trimmedXdQuery.length >= MIN_XD_QUERY;

  useEffect(() => {
    if (!canSearchXd) {
      // Results, spinner and failure are derived as empty below; nothing to reset here.
      return;
    }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      // The spinner starts with the request, after the debounce.
      setXdSearching(true);
      setXdFailed(false);
      void searchXdPlayers(trimmedXdQuery, controller.signal)
        .then((players) => {
          if (!controller.signal.aborted) {
            setXdResults(players.slice(0, MAX_XD_RESULTS));
            setXdFailed(false);
            setXdSearching(false);
          }
        })
        .catch((error: unknown) => {
          if (error instanceof DOMException && error.name === "AbortError") {
            return;
          }
          if (!controller.signal.aborted) {
            setXdResults([]);
            setXdFailed(true);
            setXdSearching(false);
          }
        });
    }, XD_DEBOUNCE_MS);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [canSearchXd, trimmedXdQuery]);

  // Below the minimum query the search is idle: show no results, spinner or failure.
  const shownXdResults = canSearchXd ? xdResults : [];
  const shownXdSearching = canSearchXd && xdSearching;
  const shownXdFailed = canSearchXd && xdFailed;

  const result = useMemo(
    () =>
      headToHead(isXd ? [] : myGames.games, opponentGames, {
        player,
        xdIdentity,
      }),
    [isXd, myGames.games, opponentGames, player, xdIdentity],
  );

  function openPreview(item: HeadToHeadGame) {
    setPreviewGame(item.game);
    document.querySelector('[data-testid="dossier-game-preview"]')?.scrollIntoView?.({ block: "nearest" });
  }

  function pickXdPlayer(summary: XdPlayerSummary) {
    setXdIdentity({ id: summary.id, name: summary.name });
    setPickingXd(false);
    setXdQuery("");
    setXdResults([]);
  }

  if (!isXd && myGames.status === "signedOut") {
    return (
      <Panel
        as="section"
        aria-label={tLibrary(locale, "library.dossier.h2h.title")}
        data-testid="dossier-head-to-head"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
      >
        <span className="text-caption font-semibold text-studio-muted">
          {tLibrary(locale, "library.dossier.h2h.title")}
        </span>
        <p role="status" data-testid="dossier-h2h-signin" className="text-caption text-studio-faint">
          {tLibrary(locale, "library.dossier.ownGamesSignIn")}
        </p>
      </Panel>
    );
  }

  if (!isXd && myGames.status === "error") {
    return (
      <Panel
        as="section"
        aria-label={tLibrary(locale, "library.dossier.h2h.title")}
        data-testid="dossier-head-to-head"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
      >
        <span className="text-caption font-semibold text-studio-muted">
          {tLibrary(locale, "library.dossier.h2h.title")}
        </span>
        <div role="alert" data-testid="dossier-h2h-error" className="flex items-center gap-2 text-caption text-studio-muted">
          <span>{tLibrary(locale, "library.dossier.ownGamesError")}</span>
          <button
            type="button"
            onClick={myGames.retry}
            className="rounded px-1.5 py-0.5 text-caption font-medium text-studio-accent-text hover:bg-studio-hover"
          >
            {tLibrary(locale, "library.dossier.retry")}
          </button>
        </div>
      </Panel>
    );
  }

  if (!isXd && myGames.status === "loading") {
    return (
      <Panel
        as="section"
        aria-label={tLibrary(locale, "library.dossier.h2h.title")}
        data-testid="dossier-head-to-head"
        className="flex items-center gap-2 px-2.5 py-1.5"
      >
        <span className="text-caption font-semibold text-studio-muted">
          {tLibrary(locale, "library.dossier.h2h.title")}
        </span>
        <span role="status" className="text-caption text-studio-faint">
          {tLibrary(locale, "library.dossier.h2h.loading")}
        </span>
      </Panel>
    );
  }

  if (showXdPicker) {
    return (
      <Panel
        as="section"
        aria-label={tLibrary(locale, "library.dossier.h2h.title")}
        data-testid="dossier-head-to-head"
        className="flex flex-col gap-2 p-2.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-caption font-semibold text-studio-muted">
              {tLibrary(locale, "library.dossier.h2h.title")}
            </h3>
            <span className="text-caption text-studio-fg" data-testid="dossier-h2h-xd-prompt">
              {tLibrary(locale, "library.dossier.h2h.xdPickPrompt")}
            </span>
          </div>
          {xdIdentity !== null ? (
            <div className="flex items-center gap-1">
              <Button
                size="sm"
                variant="ghost"
                data-testid="dossier-h2h-xd-clear"
                onClick={() => {
                  setXdIdentity(null);
                  setPickingXd(false);
                }}
              >
                {tLibrary(locale, "library.dossier.h2h.xdClear")}
              </Button>
              <Button size="sm" variant="ghost" onClick={() => setPickingXd(false)}>
                {tLibrary(locale, "library.dossier.h2h.xdCancel")}
              </Button>
            </div>
          ) : null}
        </div>
        <SearchInput
          value={xdQuery}
          onChange={setXdQuery}
          placeholder={tLibrary(locale, "library.dossier.h2h.xdSearchPlaceholder")}
          label={tLibrary(locale, "library.dossier.h2h.xdPickPrompt")}
          clearLabel={tLibrary(locale, "library.players.clear")}
          data-testid="dossier-h2h-xd-search"
        />
        {shownXdSearching ? (
          <p role="status" className="text-caption text-studio-faint">
            {tLibrary(locale, "library.dossier.h2h.xdSearching")}
          </p>
        ) : shownXdFailed ? (
          <p role="status" className="text-caption text-studio-warning-fg">
            {tLibrary(locale, "library.dossier.h2h.xdSearchFailed")}
          </p>
        ) : canSearchXd && shownXdResults.length === 0 ? (
          <p className="text-caption text-studio-faint">
            {tLibrary(locale, "library.dossier.h2h.xdSearchNone")}
          </p>
        ) : shownXdResults.length > 0 ? (
          <div className="flex max-h-48 flex-col overflow-y-auto rounded border border-studio-border-subtle">
            {shownXdResults.map((summary) => {
              const hit = xdPlayerHit(summary, locale);
              return (
                <button
                  key={summary.id}
                  type="button"
                  data-testid="dossier-h2h-xd-option"
                  onClick={() => pickXdPlayer(summary)}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 text-left text-dense hover:bg-studio-hover"
                >
                  <span className="truncate font-medium text-studio-fg">{summary.name}</span>
                  <span className="shrink-0 text-caption text-studio-faint">{hit.subtitle}</span>
                </button>
              );
            })}
          </div>
        ) : null}
      </Panel>
    );
  }

  const xdBadge =
    isXd && xdIdentity ? (
      <div className="flex items-center gap-1.5 text-caption text-studio-faint">
        <span data-testid="dossier-h2h-xd-name">
          {tLibrary(locale, "library.dossier.h2h.xdYou", { name: xdIdentity.name })}
        </span>
        <button
          type="button"
          data-testid="dossier-h2h-xd-change"
          onClick={() => setPickingXd(true)}
          className="rounded px-1.5 py-0.5 text-caption font-medium text-studio-accent-text hover:bg-studio-hover"
        >
          {tLibrary(locale, "library.dossier.h2h.xdChange")}
        </button>
      </div>
    ) : null;

  if (isXd && gamesLoading && opponentGames.length === 0) {
    return (
      <Panel
        as="section"
        aria-label={tLibrary(locale, "library.dossier.h2h.title")}
        data-testid="dossier-head-to-head"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
      >
        <div className="flex items-center gap-2">
          <span className="text-caption font-semibold text-studio-muted">
            {tLibrary(locale, "library.dossier.h2h.title")}
          </span>
          <span role="status" className="text-caption text-studio-faint">
            {tLibrary(locale, "library.dossier.h2h.loading")}
          </span>
        </div>
        {xdBadge}
      </Panel>
    );
  }

  if (result.games.length === 0) {
    return (
      <Panel
        as="section"
        aria-label={tLibrary(locale, "library.dossier.h2h.title")}
        data-testid="dossier-head-to-head"
        className="flex flex-wrap items-center justify-between gap-2 px-2.5 py-1.5"
      >
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="text-caption font-semibold text-studio-muted">
            {tLibrary(locale, "library.dossier.h2h.title")}
          </span>
          <span className="text-caption text-studio-faint" data-testid="dossier-h2h-empty">
            {tLibrary(locale, "library.dossier.h2h.empty")}
          </span>
        </div>
        {xdBadge}
      </Panel>
    );
  }

  const scoreText = tLibrary(locale, "library.dossier.h2h.score", {
    wins: formatInteger(locale, result.score.wins),
    draws: formatInteger(locale, result.score.draws),
    losses: formatInteger(locale, result.score.losses),
  });

  return (
    <Panel
      as="section"
      aria-label={tLibrary(locale, "library.dossier.h2h.title")}
      data-testid="dossier-head-to-head"
      className="flex flex-col gap-1.5 p-2"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={!collapsed}
          data-testid="dossier-h2h-toggle"
          onClick={() => setCollapsed((value) => !value)}
          className="flex min-w-0 items-center gap-1.5 text-left"
        >
          {collapsed ? <ChevronRight size={14} aria-hidden="true" /> : <ChevronDown size={14} aria-hidden="true" />}
          <span className="text-caption font-semibold text-studio-muted">
            {tLibrary(locale, "library.dossier.h2h.title")}
          </span>
          <span className="text-caption font-medium tabular-nums text-studio-fg" data-testid="dossier-h2h-score">
            {scoreText}
          </span>
        </button>
        {xdBadge}
      </div>
      {!collapsed ? (
        <div className="flex flex-col divide-y divide-studio-border-subtle">
          {result.games.map((item) => {
            const { game, userColor, userResult } = item;
            const selected = previewGame?.id === game.id;
            const openingName = localizeOpeningName(game.opening ?? game.eco ?? "—", locale, game.eco);
            const resultLabel = userResult ? tLibrary(locale, `library.dossier.h2h.result.${userResult}`) : "—";
            return (
              <button
                key={game.id}
                type="button"
                data-testid="dossier-h2h-row"
                aria-pressed={selected}
                onClick={() => openPreview(item)}
                className={`grid grid-cols-[76px_auto_minmax(0,1fr)_auto_auto] items-center gap-2 rounded px-1.5 py-1 text-left text-dense ${
                  selected ? "bg-studio-selected" : "hover:bg-studio-hover-subtle"
                }`}
              >
                <span className="tabular-nums text-caption text-studio-faint">{formatGameDate(game)}</span>
                <span
                  aria-label={tLibrary(locale, userColor === "white" ? "library.dossier.side.white" : "library.dossier.side.black")}
                  title={`${game.whiteName} vs ${game.blackName}`}
                  className={`inline-block h-2.5 w-2.5 shrink-0 rounded-xs border ${
                    userColor === "white"
                      ? "border-studio-border-strong bg-white"
                      : "border-studio-border-strong bg-zinc-900"
                  }`}
                />
                <span className="flex min-w-0 items-center gap-1.5">
                  <EcoBadge code={game.eco} opening={game.opening} />
                  <span className="truncate text-studio-fg">{openingName}</span>
                </span>
                <ResultMark winner={game.winner} />
                <span className={`text-caption font-medium ${resultBadgeClass(userResult)}`}>
                  {resultLabel}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </Panel>
  );
}
