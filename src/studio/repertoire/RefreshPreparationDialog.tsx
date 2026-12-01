"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { planMerge } from "@/src/chess/repertoire-merge";
import { fenKey, type GameTree } from "@/src/chess/tree";
import { runPreparation, runWeaponSearch } from "@/src/engine/weapon-search";
import { tRepertoire } from "@/src/i18n/repertoire-strings";
import { PREPARATION_NODE_BUDGET, parsePreparationHeader, type PreparationInput } from "@/src/lib/prep/preparation-board";
import {
  extractPreparationWeapons,
  formatPreparationRefreshSummary,
  prepareRefreshTrees,
  preserveModelGames,
  summarizePreparationRefresh,
  type PreparationRefreshSummary,
} from "@/src/lib/prep/preparation-refresh";
import type { WeaponProgress, WeaponResult, WeaponSearchInput } from "@/src/lib/prep/weapon-search";
import { selectRepertoireBoard } from "@/src/store/slices/selectors";
import type { BoardOrientation, BoardSession } from "@/src/store/slices/types";
import { useStudioStore } from "@/src/store/studio-store";
import {
  buildPreparationOpponentAsync,
  loadPreparationGames,
  resolveOpeningAnchor,
  resolvePreparationSources,
} from "../library/prep-refresh-loader";
import { Button } from "../ui/Button";
import { Dialog } from "../ui/Dialog";
import { VariationConflictDialog } from "./AddVariationDialog";

type RefreshState =
  | { status: "loading" }
  | { status: "searching"; progress?: WeaponProgress }
  | { status: "building"; nodes: number }
  | {
      status: "ready";
      freshTree: GameTree;
      summary: PreparationRefreshSummary;
      hasConflicts: boolean;
      gameCount: number;
      date: string;
    }
  | { status: "error"; reason: "noSources" | "failed" };

function fallbackWeaponResult(opening: string, ply: number, fen: string, move: string): WeaponResult {
  return {
    opening,
    ply,
    fen,
    move,
    mainMove: move,
    label: "dentro da variante",
    line: [move],
    soundScore: 0.5,
    mainSoundScore: null,
    expectedScore: 0.5,
    mainExpectedScore: 0.5,
    gain: 0,
    newMoves: 0,
    gainPerNewMove: 0,
    hardOnlyMoves: 0,
    findAllChance: 1,
    opponentErrorChance: 0,
    outOfPreparation: false,
    familiarFromOtherSide: false,
  };
}

export function RefreshPreparationDialog({
  board,
  color,
  onClose,
}: {
  board: BoardSession;
  color: BoardOrientation;
  onClose: () => void;
}) {
  const locale = useStudioStore((state) => state.settings.locale);
  const pending = useStudioStore((state) => state.pendingVariationMerge);
  const [state, setState] = useState<RefreshState>({ status: "loading" });

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;

    async function run() {
      const header = parsePreparationHeader(board.tree.startComment);
      const { lineMoves, weapons } = extractPreparationWeapons(board.tree, color);
      if (!header || weapons.length === 0) {
        setState({ status: "error", reason: "noSources" });
        return;
      }

      const resolvedSources = resolvePreparationSources(board.headers, header);
      if (resolvedSources.accounts.length === 0) {
        setState({ status: "error", reason: "noSources" });
        return;
      }

      const store = useStudioStore.getState();
      const games = await loadPreparationGames(
        resolvedSources.accounts,
        resolvedSources.filters,
        resolvedSources.gameLimit,
        store.files.databases,
        signal,
      );
      signal.throwIfAborted();

      const opponent = await buildPreparationOpponentAsync(games, Date.now(), signal);
      signal.throwIfAborted();
      const opening = resolvedSources.opening ?? (board.headers.Opening || "Abertura");
      const repertoire = selectRepertoireBoard(store, color)?.tree;
      const searchInput: WeaponSearchInput = {
        lines: [{
          opening,
          moves: resolvedSources.searchAtEnd ? lineMoves.slice(0, weapons[0].ply - 1) : lineMoves,
          startFen: board.tree.startFen,
          searchAtEnd: resolvedSources.searchAtEnd,
        }],
        opponent,
        userColor: color,
        userRating: store.settings.maiaElo,
        repertoire,
        goal: header.goal,
        soundMargin: header.soundMargin,
        maxNewMoves: header.maxNewMoves,
        avoidOpening: header.avoidOpening,
      };

      setState({ status: "searching" });
      const anchored = await resolveOpeningAnchor(searchInput, resolvedSources.eco);
      signal.throwIfAborted();

      const searchResult = await runWeaponSearch(anchored, {
        signal,
        onProgress: (progress) => {
          if (!signal.aborted) setState({ status: "searching", progress });
        },
      });
      signal.throwIfAborted();

      const matchedWeapons = weapons.map((chosen) =>
        searchResult.results.find(
          (candidate) =>
            candidate.ply === chosen.ply &&
            candidate.move === chosen.move &&
            fenKey(candidate.fen) === fenKey(chosen.fen),
        ) ?? fallbackWeaponResult(opening, chosen.ply, chosen.fen, chosen.move),
      );

      const date = new Date().toISOString().slice(0, 10);
      const prepInput: PreparationInput = {
        search: anchored,
        weapons: matchedWeapons,
        title: board.title,
        player: header.player,
        sources: header.sources,
        gameCount: games.length,
        date,
      };

      setState({ status: "building", nodes: 0 });
      const freshTree = await runPreparation(prepInput, {
        signal,
        onProgress: (nodes) => {
          if (!signal.aborted) setState({ status: "building", nodes });
        },
      });
      signal.throwIfAborted();

      preserveModelGames(board.tree, freshTree);
      const summary = summarizePreparationRefresh(board.tree, freshTree, color, games.length - header.gameCount);
      const { preparedExisting, mergeBook } = prepareRefreshTrees(board.tree, freshTree, color, Number(date.slice(0, 4)));
      const hasConflicts = planMerge(preparedExisting, mergeBook, color, true).conflicts.length > 0;

      setState({
        status: "ready",
        freshTree,
        summary,
        hasConflicts,
        gameCount: games.length,
        date,
      });
    }

    void run().catch(() => {
      if (!signal.aborted) {
        setState({ status: "error", reason: "failed" });
      }
    });

    return () => controller.abort();
  }, [board, color]);

  if (pending?.refresh) {
    return (
      <VariationConflictDialog
        pending={pending}
        locale={locale}
        onComplete={() => onClose()}
        onCancel={() => {
          useStudioStore.getState().cancelVariationMerge();
          onClose();
        }}
      />
    );
  }

  function apply() {
    if (state.status !== "ready") return;
    useStudioStore.getState().refreshPreparationBoard(board.id, state.freshTree, {
      gameCount: state.gameCount,
      date: state.date,
    });
    if (!useStudioStore.getState().pendingVariationMerge) {
      onClose();
    }
  }

  return createPortal(
    <Dialog
      title={tRepertoire(locale, "preparation.refreshTitle")}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {tRepertoire(locale, "variation.mergeCancel")}
          </Button>
          {state.status === "ready" && (
            <Button variant="primary" onClick={apply}>
              {tRepertoire(locale, "preparation.refreshApply")}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-3 text-dense text-studio-fg">
        {state.status === "loading" && (
          <p role="status" className="text-studio-muted">
            {tRepertoire(locale, "preparation.refreshLoading")}
          </p>
        )}
        {state.status === "searching" && (
          <p role="status" className="text-studio-muted">
            {tRepertoire(locale, "preparation.refreshSearching")}
            {state.progress && state.progress.total > 0 ? ` ${state.progress.done}/${state.progress.total}` : ""}
          </p>
        )}
        {state.status === "building" && (
          <p role="status" className="text-studio-muted">
            {tRepertoire(locale, "preparation.refreshBuilding")} {state.nodes}/{PREPARATION_NODE_BUDGET}
          </p>
        )}
        {state.status === "ready" && (
          <>
            <p role="status" className="rounded-lg border border-studio-border bg-studio-elevated p-3">
              {formatPreparationRefreshSummary(state.summary, locale)}
            </p>
            {state.hasConflicts && (
              <p className="text-caption text-studio-muted">
                {tRepertoire(locale, "preparation.refreshConflictsNote")}
              </p>
            )}
          </>
        )}
        {state.status === "error" && (
          <p role="status" className="text-studio-muted">
            {tRepertoire(locale, state.reason === "noSources" ? "preparation.refreshNoSources" : "preparation.refreshError")}
          </p>
        )}
      </div>
    </Dialog>,
    document.body,
  );
}
