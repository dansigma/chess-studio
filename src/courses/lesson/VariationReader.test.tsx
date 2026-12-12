// SIG-1698: the reading view shows the shared move bar under the board, with
// flip + shortcuts next to it. It has no step counter, so the panel has no header row.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { importPgn } from "@/src/chess/pgn";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { VariationReader } = await import("./VariationReader.tsx");
const { lessonFrames } = await import("../lesson.ts");

function renderReader() {
  const frames = lessonFrames(importPgn("1. e4 e5 2. Nf3 *").tree, "white");
  return render(
    <VariationReader
      id="r"
      title="Reader"
      courseTitle="Course"
      courseHref="/courses/c"
      color="white"
      frames={frames}
      locale="en"
      videoTitle="Video"
    />,
  );
}

const button = (name: string) => screen.getByRole<HTMLButtonElement>("button", { name });

test("the move bar, flip and shortcuts sit under the board, outside the panel", () => {
  const { container } = renderReader();
  const row = container.querySelector("[data-board-controls]");
  const section = container.querySelector("section");
  assert.ok(row && section);
  for (const name of ["Start", "Back", "Forward", "End", "Flip board", "Keyboard shortcuts"]) {
    assert.ok(row.contains(button(name)), `${name} is under the board`);
    assert.equal(section.contains(button(name)), false);
  }
  assert.ok(row.querySelector("[role=separator][aria-orientation=vertical]"));
});

// SIG-1745: the reader bar + board/panel form the page's one <main>
// (the skip-link target); the bar's <header> inside it is not a banner.
test("wraps the reader bar and board in the single main landmark", () => {
  const { container } = renderReader();
  const mains = container.querySelectorAll("main");
  assert.equal(mains.length, 1);
  assert.equal(mains[0]?.getAttribute("id"), "main-content");
  assert.equal(mains[0]?.getAttribute("tabindex"), "-1");
  assert.ok(mains[0]?.querySelector("header"), "reader bar header sits inside main");
  // No <header> outside main => no banner landmark in the reader itself
  // (aria-query counts every <header>, axe only counts banners).
  const headersOutsideMain = [...container.querySelectorAll("header")].filter(
    (el) => !mains[0]?.contains(el),
  );
  assert.equal(headersOutsideMain.length, 0);
});

test("the panel has no header row: the reader has no step counter", () => {
  const { container } = renderReader();
  assert.equal(container.querySelector("[data-panel-header]"), null);
  assert.doesNotMatch(container.querySelector("section")?.textContent ?? "", /\d+ \/ \d+/);
});

function renderReaderPgn(pgn: string) {
  const frames = lessonFrames(importPgn(pgn).tree, "white");
  return render(
    <VariationReader
      id="r"
      title="Reader"
      courseTitle="Course"
      courseHref="/courses/c"
      color="white"
      frames={frames}
      locale="en"
      videoTitle="Video"
    />,
  );
}

test("return restores focus after the origin moves to the pinned block, within this reader", () => {
  const other = render(<button type="button" data-sideline-id="0:0.0">Other lesson</button>);
  const { container } = renderReaderPgn("1. e4 (1. d4) e5 2. Nf3");
  const forward = button("Forward");
  act(() => {
    fireEvent.click(forward);
    fireEvent.click(forward);
  });
  assert.equal(container.querySelector("[data-lesson-move-list] [aria-current=step]")?.getAttribute("data-move-step"), "2");
  fireEvent.click(button("Show position after 1. d4"));
  fireEvent.click(button("Return to main line"));
  const origin = container.querySelector("[data-lesson-pinned] [data-sideline-id]");
  assert.ok(origin);
  assert.equal(document.activeElement, origin);
  assert.equal(other.container.contains(document.activeElement), false);
});

// SIG-1798: clicking a sideline move puts its position on the board (the
// pinned block names the browsed sideline); returning restores the main
// line at the branching step, highlighted in the commentary list.
test("entering a sideline from the commentary and returning restores the branching step", () => {
  const { container } = renderReaderPgn(
    "1. e4 {Main e4.} (1. d4 {Alternative d4.}) e5 (1... c5 {Sicilian sideline.}) 2. Nf3 {Develops.}",
  );
  assert.equal(container.querySelector("[data-lesson-sideline-browsing]"), null);

  fireEvent.click(button("Show position after 1… c5"));
  assert.ok(screen.getByText("Viewing sideline 1… c5"));
  // The main line has not moved while the sideline is on the board.
  assert.equal(container.querySelector("[data-lesson-move-list] [aria-current=step]"), null);

  fireEvent.click(screen.getByRole("button", { name: "Return to position after 1. e4" }));
  assert.equal(container.querySelector("[data-lesson-sideline-browsing]"), null);
  assert.equal(
    container.querySelector("[data-lesson-move-list] [aria-current=step]")?.getAttribute("data-move-step"),
    "1",
    "return lands on the branching main position (after 1. e4)",
  );
});

test("nested sidelines enter and return level by level to the main line", () => {
  const { container } = renderReaderPgn(
    "1. e4 (1. d4 {Alt d4.} d5 {Alt reply.} (1... Nf6 {Nested Nf6.})) e5 2. Nf3",
  );
  fireEvent.click(button("Show position after 1. d4"));
  assert.ok(screen.getByText("Viewing sideline 1. d4"));

  fireEvent.click(button("Show position after 1… Nf6"));
  assert.ok(screen.getByText("Viewing sideline 1… Nf6"));

  // First return: back to the parent sideline, still browsing.
  fireEvent.click(screen.getByRole("button", { name: "Return to position after 1. d4" }));
  assert.ok(screen.getByText("Viewing sideline 1. d4"));

  // Second return: back on the main line at the start position's next move.
  fireEvent.click(screen.getByRole("button", { name: "Return to main line" }));
  assert.equal(container.querySelector("[data-lesson-sideline-browsing]"), null);
});

// SIG-1798: main-line navigation leaves a browsed sideline behind.
test("transport navigation exits a browsed sideline", () => {
  const { container } = renderReaderPgn(
    "1. e4 e5 (1... c5 {Sicilian sideline.}) 2. Nf3",
  );
  fireEvent.click(button("Show position after 1… c5"));
  assert.ok(container.querySelector("[data-lesson-sideline-browsing]"));
  fireEvent.click(button("Forward"));
  assert.equal(container.querySelector("[data-lesson-sideline-browsing]"), null);
  assert.match(
    container.querySelector("[data-lesson-move-list] [aria-current=step]")?.textContent ?? "",
    /e4/,
  );
});

test("the buttons and keyboard shortcuts step through the line", () => {
  renderReader();
  const current = () => document.querySelector("[aria-current=step]")?.textContent ?? "";
  assert.equal(current(), "");
  assert.equal(button("Start").disabled, true);
  assert.equal(button("Back").disabled, true);

  fireEvent.click(button("Forward"));
  assert.match(current(), /e4/);
  fireEvent.click(button("End"));
  assert.match(current(), /Nf3/);
  assert.equal(button("Forward").disabled, true);
  assert.equal(button("End").disabled, true);

  fireEvent.keyDown(window, { key: "ArrowLeft" });
  assert.match(current(), /e5/);
  fireEvent.keyDown(window, { key: "Home" });
  assert.equal(current(), "");
  fireEvent.keyDown(window, { key: "End" });
  assert.match(current(), /Nf3/);
  fireEvent.keyDown(window, { key: "?" });
  assert.ok(screen.getByRole("dialog"));
});

// SIG-1799: the reader header hosts the same display popover as the lesson;
// toggling the fixed header or the board size never moves the reader step.
test("the reader header hosts the display controls without moving the step", () => {
  const { container } = renderReader();
  const header = container.querySelector("header");
  assert.ok(header);
  assert.match(header.className, /(^|\s)sticky(\s|$)/);
  const displayTrigger = screen.getByRole("button", { name: "Display settings" });
  assert.equal(header.contains(displayTrigger), true);

  fireEvent.click(button("Forward"));
  assert.match(document.querySelector("[aria-current=step]")?.textContent ?? "", /e4/);

  fireEvent.click(displayTrigger);
  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Fixed lesson header"));
  assert.equal(header.className.includes("sticky"), false);
  const shell = header.closest("main");
  assert.ok(shell);
  assert.ok(shell.classList.contains("overflow-y-auto"));
  assert.ok(shell.querySelector(":scope > [data-study-grid]"));
  assert.ok(shell.className.includes("[&>[data-study-grid]]:min-h-full"));
  assert.match(header.className, /(^|\s)relative(\s|$)/);

  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Automatic"));
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  slider.focus();
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  assert.match(document.querySelector("[aria-current=step]")?.textContent ?? "", /e4/);

  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  assert.match(document.querySelector("[aria-current=step]")?.textContent ?? "", /e4/);
  window.localStorage.removeItem("courses.lessonFixedHeader");
  window.localStorage.removeItem("courses.lessonBoardSize");
});
