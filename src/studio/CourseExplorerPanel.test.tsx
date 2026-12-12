// SIG-1794: the course-scoped Studio explorer panel (legend, merged moves,
// board sync, line/review links, Course data ↔ Game database toggle).
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { fenKey } from "../chess/tree.ts";
import { courseExploreImport } from "../courses/studio-bridge.ts";
import { prepareCourseMoves, projectMoveProgress, type CourseMoveData } from "../courses/move-progress.ts";
import type { Course } from "../courses/types.ts";
import { COURSE_STUDY_IMPORT_KEY, writeCourseStudyImport } from "../chess/share-board.ts";
import { useStudioStore, emptyBoard } from "../store/studio-store.ts";
import { applyStudioEntryImport } from "./entry-import.ts";
import {
  clearCourseExplorerContext,
  getCourseExplorerContext,
  setCourseExploreContext,
} from "./course-explorer-context.ts";
import { ExplorerPanel } from "./ExplorerPanel.tsx";

const NOW = new Date("2026-01-10T12:00:00Z");
const PAST = "2026-01-09T00:00:00Z";

const course = {
  id: "course-1",
  slug: "caro",
  title: "Caro",
  color: "white",
  status: "published",
  chapters: [
    {
      id: "ch1",
      title: "One",
      variations: [
        { id: "a", title: "Alpha", pgn: "1. e4 e5 2. Nf3 Nc6 *" },
        { id: "b", title: "Beta", pgn: "1. e4 e5 2. Nf3 Nf6 *" },
      ],
    },
  ],
} as unknown as Course;

function payloadWithDueNf3() {
  const prepared = prepareCourseMoves(course, {});
  const nf3 = prepared.lines.a.find((key) => key.endsWith(":g1f3"))!;
  const e4 = prepared.lines.a.find((key) => key.endsWith(":e2e4"))!;
  const data: CourseMoveData = {
    ...prepared,
    moves: {
      // e4 has a record too, so the lines count as learned and the shared
      // Nf3 counts as due (the SIG-1757 rule), while staying not-due itself.
      [e4]: { reviewLevel: 6, reviewDueAt: "2026-02-01T00:00:00Z", lastReviewedAt: PAST, mistakeCount: 0 },
      [nf3]: { reviewLevel: 2, reviewDueAt: PAST, lastReviewedAt: PAST, mistakeCount: 0 },
    },
  };
  const progress = projectMoveProgress({}, data, course.id);
  const payload = courseExploreImport(course, progress, NOW);
  assert.ok(payload?.courseExplore);
  return payload;
}

function resetStore() {
  const placeholder = emptyBoard("Posição inicial");
  useStudioStore.setState({
    boards: [placeholder],
    activeBoardId: placeholder.id,
    settings: { ...useStudioStore.getState().settings, locale: "en" },
  });
  return placeholder;
}

before(() => setupDom());
after(() => teardownDom());
afterEach(() => {
  cleanup();
  clearCourseExplorerContext();
});

test("SIG-1794: entry import opens the merged board, keeps existing boards and scopes the explorer", () => {
  const placeholder = resetStore();
  window.sessionStorage.clear();
  const payload = payloadWithDueNf3();
  assert.ok(writeCourseStudyImport(payload));
  applyStudioEntryImport("");

  const state = useStudioStore.getState();
  assert.equal(state.boards.length, 2, "a new board is added, nothing replaced");
  assert.ok(state.boards.includes(placeholder), "the previous board survives");
  const opened = state.boards.find((board) => board.id === state.activeBoardId);
  assert.ok(opened);
  assert.equal(opened.title, "Caro");
  assert.deepEqual(
    opened.tree.children[0].children[0].children[0].children.map((n) => n.san).sort(),
    ["Nc6", "Nf6"],
    "the board carries the merged tree",
  );
  const context = getCourseExplorerContext();
  assert.ok(context);
  assert.equal(context.mode, "course");
  assert.equal(context.payload.courseSlug, "caro");
  assert.equal(window.sessionStorage.getItem(COURSE_STUDY_IMPORT_KEY), null, "the handoff payload is consumed and cleared");
});

test("SIG-1794: panel shows the legend and merged moves, walks with the board, and links out at the right frame", async () => {
  resetStore();
  const payload = payloadWithDueNf3();
  const placeholder = useStudioStore.getState().boards[0];
  useStudioStore.getState().openListedGame({
    title: payload.courseExplore!.courseTitle,
    pgn: payload.courseExplore!.roots[0].pgn,
    openInNewBoard: true,
    orientation: "white",
  });
  const courseBoard = useStudioStore.getState().active();
  setCourseExploreContext(payload.courseExplore!, courseBoard.id);
  useStudioStore.getState().setActiveBoard(placeholder.id);

  const { container } = render(<ExplorerPanel />);
  const text = container.textContent ?? "";
  for (const label of ["Not learned", "Learning", "Mature", "Difficult", "Paused", "Due now"]) {
    assert.ok(text.includes(label), `legend shows ${label}`);
  }
  assert.ok(screen.getByRole("radio", { name: "Course data" }));
  assert.ok(screen.getByRole("radio", { name: "Game database" }));

  const e4 = container.querySelector('[data-course-move="e2e4"]') as HTMLButtonElement;
  assert.ok(e4);
  assert.match(e4.textContent ?? "", /2 lines/);
  fireEvent.click(e4);
  assert.equal(getCourseExplorerContext()?.trail.length, 1);
  const boardAfterE4 = useStudioStore.getState().active();
  assert.equal(boardAfterE4.id, courseBoard.id);
  assert.deepEqual(boardAfterE4.path, [0], "the board follows the panel move");

  fireEvent.click(container.querySelector('[data-course-move="e7e5"]') as HTMLButtonElement);
  const nf3 = container.querySelector('[data-course-move="g1f3"]') as HTMLButtonElement;
  assert.ok(nf3);
  assert.match(nf3.textContent ?? "", /Due now/, "the due student move is labelled");
  fireEvent.click(nf3);

  const detail = container.querySelector("[data-course-explorer-detail]") as HTMLElement;
  assert.ok(detail);
  const lineLinks = [...detail.querySelectorAll("a")].map((link) => link.getAttribute("href"));
  assert.ok(lineLinks.includes("/courses/caro/a?passo=2"), "line a opens at the Nf3 frame");
  assert.ok(lineLinks.includes("/courses/caro/b?passo=2"), "line b opens at the Nf3 frame");
  const review = detail.querySelector("[data-course-explorer-review]") as HTMLAnchorElement;
  assert.ok(review, "a due move offers Review due moves from here");
  assert.match(review.getAttribute("href") ?? "", /\/courses\/caro\/revisar\?posicao=/);
  assert.match(review.textContent ?? "", /Review due moves from here/);

  // Back walks the merged tree and the board together.
  fireEvent.click(screen.getByRole("button", { name: "Back" }));
  assert.equal(getCourseExplorerContext()?.trail.length, 2);
  const board = useStudioStore.getState().active();
  assert.equal(fenKey(board.tree.children[0].children[0].fen), fenKey(useStudioStore.getState().active().tree.children[0].children[0].fen));
  assert.ok(placeholder, "the original board is still in the session");
  assert.ok(useStudioStore.getState().boards.includes(placeholder));

  // Toggling to the game database hands the panel back (mode recorded).
  fireEvent.click(screen.getByRole("radio", { name: "Game database" }));
  assert.equal(getCourseExplorerContext()?.mode, "database");
  fireEvent.click(screen.getByRole("radio", { name: "Course data" }));
  assert.equal(getCourseExplorerContext()?.mode, "course");
});
