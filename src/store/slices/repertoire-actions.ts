// SIG-1094: one-click deviation fixes. `trainDeviationLine` activates the
// side's repertoire board at the deviation position, marks the repertoire's
// own move due, and starts training there; `addGapToRepertoire` appends the
// opponent's novelty move to the repertoire board exactly once and selects
// it. Both fail closed (status hint, no crash) when the side has no marked
// repertoire board or the event kind does not apply.
import { Chess } from "chess.js";
import type { StateCreator, StoreApi } from "zustand";
import { addOpponentMove, findPathToPosition, withMoveDue } from "@/src/chess/repertoire-actions";
import type { DeviationEvent } from "@/src/chess/repertoire-deviation";
import { applyMerge, planMerge, type VariationMergeDecisions } from "@/src/chess/repertoire-merge";
import { getNodeAt, pathAlongLine, type GameTree } from "@/src/chess/tree";
import { tPanels } from "@/src/i18n/studio-panel-strings";
import { tRepertoire } from "@/src/i18n/repertoire-strings";
import { preparationColor, preparationImportTree } from "@/src/lib/prep/preparation-import";
import { applyPreparationRefresh, prepareRefreshTrees } from "@/src/lib/prep/preparation-refresh";
import { saveRepertoireProgress } from "@/src/lib/repertoire-progress";
import { editBoard } from "./board-history";
import { withActive } from "./board-helpers";
import { selectRepertoireBoard } from "./selectors";
import type { BoardOrientation, BoardSession, StudioState } from "./types";

export type RepertoireActionsSlice = Pick<
  StudioState,
  "trainDeviationLine" | "addGapToRepertoire" | "addVariationToRepertoire"
  | "addPreparationToRepertoire" | "refreshPreparationBoard" | "pendingVariationMerge" | "resolveVariationMerge" | "cancelVariationMerge"
>;

function parseUci(playedUci: string): { from: string; to: string; promotion?: string } | null {
  if (!/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(playedUci)) {
    return null;
  }
  const from = playedUci.slice(0, 2);
  const to = playedUci.slice(2, 4);
  const promotion = playedUci.length > 4 ? playedUci.slice(4) : undefined;
  return { from, to, promotion };
}

function finishMerge(
  set: StoreApi<StudioState>["setState"],
  get: StoreApi<StudioState>["getState"],
  board: BoardSession,
  book: GameTree,
  color: BoardOrientation,
  title: string,
  decisions: VariationMergeDecisions,
  preparation = false,
) {
  const { tree, addedLines, keptConflicts } = applyMerge(board.tree, book, color, decisions, preparation);
  // Promoting a continuation can change the indices of the current path.
  const ucis = board.path.map((_, index) => getNodeAt(board.tree, board.path.slice(0, index + 1))?.uci ?? "");
  const { locale } = get().settings;
  const lines = tRepertoire(locale, addedLines === 1 ? "variation.newLines.one" : "variation.newLines.other", { count: addedLines });
  const conflicts = tRepertoire(locale, keptConflicts === 1 ? "variation.keptConflicts.one" : "variation.keptConflicts.other", { count: keptConflicts });
  get().setActiveBoard(board.id);
  set((state) => ({
    pendingVariationMerge: null,
    statusMessage: tRepertoire(locale, "variation.mergeSummary", { title, lines, conflicts }),
    ...editBoard(state, (active) => ({
      ...active,
      tree,
      path: pathAlongLine(tree, [], ucis) ?? [],
      dirty: active.dirty || tree !== board.tree,
    })),
  }));
  return get().active();
}

function finishPreparationRefresh(
  set: StoreApi<StudioState>["setState"],
  get: StoreApi<StudioState>["getState"],
  board: BoardSession,
  freshTree: GameTree,
  color: BoardOrientation,
  meta: { gameCount: number; date: string; versions?: readonly string[] },
  decisions: VariationMergeDecisions,
) {
  const { tree, addedLines, keptConflicts } = applyPreparationRefresh(
    board.tree,
    freshTree,
    color,
    { gameCount: meta.gameCount, updatedDate: meta.date, versions: meta.versions },
    decisions,
  );
  const ucis = board.path.map((_, index) => getNodeAt(board.tree, board.path.slice(0, index + 1))?.uci ?? "");
  const { locale } = get().settings;
  const lines = tRepertoire(locale, addedLines === 1 ? "variation.newLines.one" : "variation.newLines.other", { count: addedLines });
  const conflicts = tRepertoire(locale, keptConflicts === 1 ? "variation.keptConflicts.one" : "variation.keptConflicts.other", { count: keptConflicts });
  get().setActiveBoard(board.id);
  set((state) => ({
    pendingVariationMerge: null,
    statusMessage: tRepertoire(locale, "preparation.refreshSummary", { title: board.title, lines, conflicts }),
    ...editBoard(state, (active) => ({
      ...active,
      tree,
      path: pathAlongLine(tree, [], ucis) ?? [],
      dirty: active.dirty || tree !== board.tree,
    })),
  }));
  return get().active();
}

function beginMerge(
  set: StoreApi<StudioState>["setState"],
  get: StoreApi<StudioState>["getState"],
  board: BoardSession,
  book: GameTree,
  color: BoardOrientation,
  title: string,
  preparation = false,
) {
  const { conflicts } = planMerge(board.tree, book, color, preparation);
  if (conflicts.length) {
    set({ pendingVariationMerge: { boardId: board.id, repertoire: board.tree, book, color, title, conflicts, preparation } });
    return null;
  }
  return finishMerge(set, get, board, book, color, title, {}, preparation);
}

export const createRepertoireActionsSlice: StateCreator<
  StudioState,
  [],
  [],
  RepertoireActionsSlice
> = (set, get) => ({
  pendingVariationMerge: null,
  addVariationToRepertoire: (book, color, title) => {
    const board = selectRepertoireBoard(get(), color);
    if (!board) {
      get().newBoard();
      const { id, orientation } = get().active();
      get().renameBoard(id, tPanels(get().settings.locale, `repertoire.boardTitle.${color}`));
      get().setBoardRepertoire(id, color);
      if (orientation !== color) get().flip();
      return finishMerge(set, get, get().active(), book, color, title, {});
    }
    return beginMerge(set, get, board, book, color, title);
  },
  addPreparationToRepertoire: (boardId, path) => {
    const source = get().boards.find((board) => board.id === boardId);
    const color = source && preparationColor(source);
    if (!source || !color) return null;

    const board = selectRepertoireBoard(get(), color);
    if (!board || preparationColor(board)) {
      set({ statusMessage: tRepertoire(get().settings.locale, "repertoire.deviation.noBoard") });
      return null;
    }

    const book = preparationImportTree(source.tree, path);
    return book?.children.length ? beginMerge(set, get, board, book, color, source.title, true) : null;
  },
  refreshPreparationBoard: (boardId, freshTree, meta) => {
    const board = get().boards.find((b) => b.id === boardId);
    const color = board && preparationColor(board);
    if (!board || !color) return null;

    const year = Number(meta.date.slice(0, 4)) || new Date().getFullYear();
    const { preparedExisting, mergeBook } = prepareRefreshTrees(board.tree, freshTree, color, year);
    const { conflicts } = planMerge(preparedExisting, mergeBook, color, true);
    if (conflicts.length) {
      set({
        pendingVariationMerge: {
          boardId: board.id,
          repertoire: board.tree,
          book: freshTree,
          color,
          title: board.title,
          conflicts,
          preparation: true,
          refresh: meta,
        },
      });
      return null;
    }
    return finishPreparationRefresh(set, get, board, freshTree, color, meta, {});
  },
  resolveVariationMerge: (decisions) => {
    const pending = get().pendingVariationMerge;
    if (!pending) return null;

    const { boardId, repertoire, book, color, title, preparation, refresh } = pending;
    if (refresh) {
      const board = get().boards.find((b) => b.id === boardId);
      if (!board || preparationColor(board) !== color) {
        set({
          pendingVariationMerge: null,
          statusMessage: tRepertoire(get().settings.locale, "variation.mergeBoardChanged"),
        });
        return null;
      }
      if (board.tree !== repertoire) {
        return get().refreshPreparationBoard(board.id, book, refresh);
      }
      return finishPreparationRefresh(set, get, board, book, color, refresh, decisions);
    }
    const board = selectRepertoireBoard(get(), color);
    if (board?.id !== boardId || (preparation && preparationColor(board))) {
      set({
        pendingVariationMerge: null,
        statusMessage: tRepertoire(get().settings.locale, "variation.mergeBoardChanged"),
      });
      return null;
    }
    if (board.tree !== repertoire) {
      return beginMerge(set, get, board, book, color, title, preparation);
    }
    return finishMerge(set, get, board, book, color, title, decisions, preparation);
  },
  cancelVariationMerge: () => set({ pendingVariationMerge: null }),
  trainDeviationLine: (event: DeviationEvent, color: BoardOrientation) => {
    if (event.kind !== "user_deviation" || !event.repertoireMoves[0]) {
      return;
    }
    const locale = get().settings.locale;
    const board = selectRepertoireBoard(get(), color);
    if (!board) {
      set({ statusMessage: tRepertoire(locale, "repertoire.deviation.noBoard") });
      return;
    }
    // Deviation position must still exist in the repertoire; a stale event
    // (repertoire edited since the badge rendered) fails closed so training
    // never starts on the wrong line.
    const target = findPathToPosition(board.tree, event.fen);
    if (!target) {
      set({ statusMessage: tRepertoire(locale, "repertoire.deviation.missingLine") });
      return;
    }
    // setActiveBoard clears training, so activate first, then land the path
    // and due mark in one write before startTraining() reads the active
    // path. Never goPath here — it no-ops while training.
    get().setActiveBoard(board.id);
    const moveUci = event.repertoireMoves[0].uci;
    const progress = withMoveDue(get().repertoireProgress, event.fen, moveUci, new Date());
    set((state) => ({
      statusMessage: null,
      repertoireProgress: progress,
      boards: withActive(state.boards, state.activeBoardId, (active) => ({
        ...active,
        path: [...target],
      })),
    }));
    void saveRepertoireProgress(progress, get().user?.id ?? null);
    get().startTraining();
  },
  addGapToRepertoire: (event: DeviationEvent, color: BoardOrientation) => {
    if (event.kind !== "opponent_gap") {
      return;
    }
    const locale = get().settings.locale;
    const board = selectRepertoireBoard(get(), color);
    if (!board) {
      set({ statusMessage: tRepertoire(locale, "repertoire.deviation.noBoard") });
      return;
    }
    // Derive the post-move FEN/coordinates from the pre-move FEN + played
    // UCI (same Chess grain as makeUciMove); fail closed on illegal input so
    // a corrupt event can never corrupt the tree.
    const parts = parseUci(event.playedUci);
    if (!parts) {
      return;
    }
    let san: string;
    let fen: string;
    try {
      const chess = new Chess(event.fen);
      const move = chess.move({ from: parts.from, to: parts.to, promotion: parts.promotion });
      san = move.san;
      fen = chess.fen();
    } catch {
      set({ statusMessage: tRepertoire(locale, "repertoire.deviation.gapInvalid") });
      return;
    }
    const added = addOpponentMove(board.tree, event.fen, {
      san,
      uci: event.playedUci,
      fen,
      from: parts.from,
      to: parts.to,
    });
    // Same fail-closed grain as above: the event predates a repertoire edit.
    if (!added) {
      set({ statusMessage: tRepertoire(locale, "repertoire.deviation.missingLine") });
      return;
    }
    get().setActiveBoard(board.id);
    set((state) => ({
      statusMessage: tRepertoire(locale, "repertoire.deviation.gapAdded"),
      ...editBoard(state, (active) => ({
        ...active,
        tree: added.tree,
        path: [...added.path],
        dirty: true,
      })),
    }));
  },
});
