// SIG-1341: "Prepare line" from the Library player dossier. Opens the line on
// a fresh Studio board oriented to the USER's side (the opposite of the
// dossier player's colour), reveals the Explorer on that position and leaves
// the Library. Same grain as the retired Opponent prep panel's "Prepare
// against" flow.
// SIG-1344: an empty path is a position too — a gap on the opponent's first
// move prepares the start position, so it must open the Studio as well.
// SIG-1345: "Train" reuses the same import but starts training from the first
// move instead of revealing the Explorer.
import { Chess } from "chess.js";
import { goEnd, START_FEN } from "@/src/chess/tree";
import { preparationLineTitle, prepareAgainstLine } from "@/src/lib/prep/prep-rows";
import { selectActiveBoard, useStudioStore } from "@/src/store/studio-store";
import { openBoardPanel, openStudioPanel, revealExplorerPanel } from "../../dock-api";

type PrepareLineOptions = {
  atEnd?: boolean;
  explorer?: boolean;
  startFen?: string;
  title?: string;
};

/** Imports the line on a fresh board oriented to the user's side. */
export function prepareLine(
  path: string[], opponentColor: "white" | "black",
  { atEnd = false, explorer = true, startFen, title: boardTitle }: PrepareLineOptions = {},
): void {
  const state = useStudioStore.getState();
  const title = boardTitle ?? preparationLineTitle(state.settings.locale, path);
  const { game, orientation } = prepareAgainstLine(path, opponentColor, title);
  // The synthetic game carries "?" for both players and the line title in
  // `Opening`, so the notation header names the line instead of showing
  // "Opening line contra Opening line"; the tab uses the same title.
  if (startFen && startFen !== START_FEN) {
    const board = new Chess(startFen);
    board.setHeader("Opening", title);
    for (const move of path) board.move(move);
    state.openListedGame({ title, pgn: board.pgn(), openInNewBoard: true, orientation });
  } else {
    state.importPlayerGame(game, { openInNewBoard: true, title });
  }
  // A fresh import is white-oriented (`emptyBoard`); flip when the user's
  // side is black, then reveal the board panel (and the Explorer).
  if (orientation === "black" && selectActiveBoard(useStudioStore.getState()).orientation !== "black") {
    useStudioStore.getState().flip();
  }
  // `importPlayerGame` can land on the position of the previously active
  // board if its FEN matches a node of this line. Set the cursor explicitly.
  if (atEnd) {
    const imported = useStudioStore.getState();
    imported.goPath(goEnd(selectActiveBoard(imported).tree, []));
  } else if (selectActiveBoard(useStudioStore.getState()).path.length > 0) {
    useStudioStore.getState().goPath([]);
  }
  const active = selectActiveBoard(useStudioStore.getState());
  openBoardPanel(active.id, active.title);
  if (explorer) {
    // Reuse the Explorer the user already has; each click used to add another.
    revealExplorerPanel();
  }
  useStudioStore.getState().setWorkspaceView("studio");
}

/** SIG-1345: "Train" opens the line from the first move and starts training. */
export function trainLine(path: string[], opponentColor: "white" | "black"): void {
  prepareLine(path, opponentColor, { explorer: false });
  useStudioStore.getState().startTraining();
  // The training UI lives in the Repertoire panel; bring it forward so the
  // user lands on the first move instead of only seeing the flipped board.
  openStudioPanel("repertoire");
}
