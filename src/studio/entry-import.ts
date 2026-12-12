// SIG-1244: applies what another screen handed to /studio (a course line or a
// puzzle via sessionStorage, or a shared-position FEN in the URL). It must run
// only once the account's board restore has settled: the restore replaces
// `boards` wholesale from the local snapshot and the Supabase rows, so a board
// opened earlier is silently dropped (signed in, the user then saw only the
// "Posição inicial" placeholder).
import { clearCourseStudyImport, type CourseStudyImport, fenFromShareSearch, readCourseStudyImport } from "@/src/chess/share-board";
import { findPathForFen } from "@/src/chess/tree";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { bookFromPgns } from "@/src/courses/studio-bridge";
import { boardTitle, openBoardPanel, openStudioPanel } from "./dock-api";
import { setCourseExploreContext } from "./course-explorer-context";
import { parseLiveStudioLink, withoutLiveStudioLink } from "./live/live-studio-link";
import { openLiveStudioLink } from "./live/open-live-studio-link";

/**
 * True once opening a board can no longer be overwritten by a restore: either
 * the session is a resolved guest (guest boards load synchronously) or the
 * signed-in restore has finished.
 */
export function entryImportReady(state: {
  authResolved: boolean;
  hasUser: boolean;
  restoreSettled: boolean;
}): boolean {
  return state.authResolved && (!state.hasUser || state.restoreSettled);
}

/**
 * SIG-1646: merge course lines into the student's repertoire for the course
 * color. Lines already there are merged (never duplicated); a differing move
 * of the student's own side opens the existing merge-conflict dialog.
 */
function applyRepertoireImport(courseImport: CourseStudyImport): void {
  const color = courseImport.orientation;
  const book = bookFromPgns(courseImport.pgns ?? [courseImport.pgn]);
  if (!color || book.children.length === 0) {
    useStudioStore.setState({
      statusMessage: tStudioChrome(useStudioStore.getState().settings.locale, "chrome.shell.courseLineFailed"),
    });
    return;
  }
  const store = useStudioStore.getState();
  const board = store.addVariationToRepertoire(book, color, courseImport.title);
  if (board) {
    openBoardPanel(board.id, boardTitle(store.settings.locale, board.title));
  }
}

/**
 * Consume the handoff exactly once (the payload is cleared before use). A live-game link (SIG-1315)
 * loads asynchronously; the returned promise settles once it has opened or failed.
 */
export function applyStudioEntryImport(
  search: string,
  onCourseEdit?: (session: { boardId: string; token: string }) => void,
): Promise<void> {
  const liveLink = parseLiveStudioLink(search);
  if (liveLink) {
    // Drop the params first so a reload of this tab doesn't import the game twice.
    const { pathname, hash } = window.location;
    window.history.replaceState(window.history.state, "", `${pathname}${withoutLiveStudioLink(search)}${hash}`);
    return openLiveStudioLink(liveLink).then(() => undefined);
  }
  const courseImport = readCourseStudyImport();
  if (courseImport) {
    clearCourseStudyImport();
    if (courseImport.intent === "repertoire") {
      applyRepertoireImport(courseImport);
      return Promise.resolve();
    }
    if (courseImport.intent === "course-explore" && courseImport.courseExplore) {
      // SIG-1794: open the first root's merged tree on a new board (existing
      // boards untouched) and scope the Explorer panel to the course tree.
      // The payload was already cleared above; the panel state is in-memory.
      try {
        useStudioStore.getState().openListedGame({
          title: courseImport.title,
          pgn: courseImport.courseExplore.roots[0].pgn,
          atFen: courseImport.courseExplore.roots[0].startFen,
          saveNewBoard: false,
          openInNewBoard: true,
          orientation: courseImport.orientation,
        });
        const next = useStudioStore.getState();
        openBoardPanel(next.active().id, boardTitle(next.settings.locale, next.active().title));
        openStudioPanel("explorer");
        setCourseExploreContext(courseImport.courseExplore, next.active().id);
      } catch {
        const locale = useStudioStore.getState().settings.locale;
        useStudioStore.setState({ statusMessage: tStudioChrome(locale, "chrome.shell.courseLineFailed") });
      }
      return Promise.resolve();
    }
    try {
      useStudioStore.getState().openListedGame({
        title: courseImport.title,
        pgn: courseImport.pgn,
        atFen: courseImport.atFen,
        openInNewBoard: true,
        saveNewBoard: courseImport.kind === "shared",
        orientation: courseImport.orientation,
      });
      // SIG-1247: give the new board its own dock tab (named after the import).
      // Without it the board had no `board:*` panel and the visible tab kept
      // the title of the game that was open before.
      const next = useStudioStore.getState();
      const active = next.active();
      if (courseImport.editToken && onCourseEdit) {
        useStudioStore.setState({
          boards: next.boards.map((board) => board.id === active.id
            ? {
                ...board,
                preview: true,
                courseEdit: true,
                path: (courseImport.atFen && findPathForFen(board.tree, courseImport.atFen, board.path)) || board.path,
              }
            : board),
        });
        onCourseEdit({ boardId: active.id, token: courseImport.editToken });
      }
      openBoardPanel(active.id, boardTitle(next.settings.locale, active.title));
      if (courseImport.intent === "play") {
        // SIG-1646: the Studio has no engine-game mode yet (SIG-1598): open the
        // position with the student's side at the bottom and the engine in view.
        openStudioPanel("engine");
        useStudioStore.setState({ statusMessage: tStudioChrome(next.settings.locale, "chrome.shell.playFromCourse") });
      }
    } catch {
      const failedKey = courseImport.kind === "shared"
        ? "chrome.shared.openFailed"
        : courseImport.kind === "puzzle" ? "chrome.shell.puzzleLineFailed" : "chrome.shell.courseLineFailed";
      useStudioStore.setState({ statusMessage: tStudioChrome(useStudioStore.getState().settings.locale, failedKey) });
    }
    return Promise.resolve();
  }
  const fen = fenFromShareSearch(search);
  if (fen) {
    useStudioStore.getState().openSharedPosition(fen);
  }
  return Promise.resolve();
}
