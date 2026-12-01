import { exportPgn } from "@/src/chess/pgn";
import { PREPARATION_TRAINING_TAG } from "@/src/chess/training";
import type { GameTree } from "@/src/chess/tree";
import type { PreparationInput } from "@/src/lib/prep/preparation-board";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { openBoardPanel } from "../../dock-api";

export function openPreparationBoard(tree: GameTree, input: PreparationInput) {
  const state = useStudioStore.getState();
  const [line] = input.search.lines;
  const prepSources = input.accounts || input.filters || input.gameLimit !== undefined || line
    ? JSON.stringify({
        ...(input.accounts ? { accounts: input.accounts } : {}),
        ...(input.filters ? { filters: input.filters } : {}),
        ...(input.gameLimit !== undefined ? { gameLimit: input.gameLimit } : {}),
        ...(line ? { opening: line.opening } : {}),
        ...(line?.searchAtEnd ? { searchAtEnd: true } : {}),
        ...(input.eco ? { eco: input.eco } : {}),
      })
    : undefined;
  state.openListedGame({
    pgn: exportPgn(tree, {
      Event: input.title,
      Opening: input.title,
      PrepColor: input.search.userColor,
      Date: input.date.replaceAll("-", "."),
      [PREPARATION_TRAINING_TAG]: "1",
      ...(prepSources ? { PrepSources: prepSources } : {}),
    }),
    title: input.title,
    atFen: tree.startFen,
    openInNewBoard: true,
    orientation: input.search.userColor,
  });
  const active = selectActiveBoard(useStudioStore.getState());
  openBoardPanel(active.id, active.title);
  state.setWorkspaceView("studio");
}
