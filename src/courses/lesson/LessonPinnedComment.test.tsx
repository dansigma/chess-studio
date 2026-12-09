// SIG-1700: the pinned block shows the viewed move's comment and collapses
// when there is nothing to say.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";
import type { LessonFrame } from "../lesson.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { LessonPinnedComment } = await import("./LessonPinnedComment.tsx");

const W = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const B = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const W2 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const mv = (student: boolean) => ({ uci: "x", san: "?", from: "a1", to: "a2", student });

const frames: LessonFrame[] = [
  { fen: W, comment: "Start [%cal Ge2e4]", san: null, move: mv(false) },
  { fen: B, comment: "Center", san: "e4", move: mv(true) },
  { fen: W2, comment: "Reply", san: "e5", move: mv(false) },
  { fen: W2, comment: "Develop", san: "Nf3", move: null },
];

function pinned(props: Partial<Parameters<typeof LessonPinnedComment>[0]> = {}) {
  return render(
    <LessonPinnedComment frames={frames} reachedStep={3} viewStep={1} {...props} />,
  );
}

test("shows the viewed move's comment with its label, following viewStep", () => {
  const { container, getByText, rerender } = pinned();
  const block = container.querySelector("[data-lesson-pinned]");
  assert.ok(block);
  assert.match(block.className, /bg-studio-elevated/);
  assert.match(block.className, /border-b/);
  assert.match(block.className, /border-studio-border/);
  assert.ok(getByText("1. e4"));
  const comment = getByText("Center");
  assert.match(comment.className, /text-studio-fg/);
  assert.match(comment.className, /text-\[14px\]/);
  assert.match(comment.className, /leading-\[1\.6\]/);
  assert.match(comment.className, /max-w-\[58ch\]/);
  assert.match(comment.className, /data-text-size=large/);
  assert.match(comment.className, /text-\[15px\]/);

  rerender(<LessonPinnedComment frames={frames} reachedStep={3} viewStep={2} />);
  assert.ok(getByText("1… e5"));
  assert.ok(getByText("Reply"));
});

test("at the start it shows the author's opening text without a move label", () => {
  const { container, getByText, queryByText } = pinned({ viewStep: 0 });
  const block = container.querySelector("[data-lesson-pinned]");
  assert.ok(block);
  assert.ok(getByText("Start"));
  assert.equal(queryByText(/e4/), null);
});

test("collapses when the viewed move has no comment and nothing to play", () => {
  const quiet: LessonFrame[] = frames.map((frame) => ({ ...frame, comment: "" }));
  const { container } = render(
    <LessonPinnedComment frames={quiet} reachedStep={3} viewStep={2} showOpening={false} />,
  );
  assert.equal(container.querySelector("[data-lesson-pinned]"), null);
  assert.equal(container.textContent, "");
});

test("the guide explains the move to play, with the single guidance line", () => {
  const { container, getByText } = pinned({
    viewStep: 2,
    guide: "Develop",
    guidance: "Jogue no tabuleiro o lance indicado.",
  });
  assert.ok(container.querySelector("[data-lesson-guide]"));
  assert.ok(getByText("2. Nf3"));
  assert.ok(getByText("Develop"));
  const guidance = getByText("Jogue no tabuleiro o lance indicado.");
  assert.match(guidance.className, /text-studio-accent-text/);
  assert.match(guidance.className, /font-semibold/);
});

// SIG-1720: below `lg` the move list is hidden, so while Learn waits the
// pinned block shows the last played move's comment above the guide (the
// desktop list already carries it, hence `lg:hidden`). The guidance line
// renders outside the scrolling comments area, so the block cap in
// StudyLayout can never clip it.
test("while waiting, the last played comment pins above the guide below lg", () => {
  const { container, getByText } = pinned({
    viewStep: 2,
    guide: "Develop",
    guidance: "Jogue no tabuleiro o lance indicado.",
  });
  const lastPlayed = container.querySelector("[data-lesson-last-played]");
  assert.ok(lastPlayed, "the last played block renders");
  assert.match(lastPlayed.className, /lg:hidden/);
  assert.ok(getByText("1… e5"));
  const playedComment = getByText("Reply");
  assert.ok(lastPlayed.contains(playedComment));
  assert.match(playedComment.className, /text-studio-muted/);
  // It sits above the guide in the scrolling comments area.
  const guideLabel = getByText("2. Nf3");
  assert.equal(lastPlayed.compareDocumentPosition(guideLabel) & 4, 4);
  const scrolling = container.querySelector("[data-lesson-pinned-scroll]");
  assert.ok(scrolling, "the comments area scrolls");
  assert.ok(scrolling.contains(lastPlayed));
  assert.ok(scrolling.contains(guideLabel));
  const guidance = getByText("Jogue no tabuleiro o lance indicado.");
  assert.equal(scrolling.contains(guidance), false);
  assert.match(guidance.className, /shrink-0/);
  const root = container.querySelector("[data-lesson-pinned]");
  assert.ok(root);
  assert.match(root.className, /min-h-0/);
  assert.match(root.className, /flex-col/);
});

test("without a guide the viewed comment is the pin and nothing repeats", () => {
  const { container, getByText } = pinned({ viewStep: 2 });
  assert.equal(container.querySelector("[data-lesson-last-played]"), null);
  assert.ok(getByText("Reply"));
});

test("Treinar hides the last played comment with the guide", () => {
  const { container, queryByText } = pinned({
    viewStep: 2,
    showComments: false,
    guide: "Develop",
    guidance: "Encontre o lance no tabuleiro.",
  });
  assert.equal(container.querySelector("[data-lesson-last-played]"), null);
  assert.equal(queryByText("Reply"), null);
  assert.equal(queryByText("Develop"), null);
});

// SIG-1718: the viewed position's sidelines pin below the main comment.
test("shows the viewed position's sidelines as reading text", () => {
  const withSidelines: LessonFrame[] = frames.map((frame, i) =>
    i === 0
      ? { ...frame, sidelines: [[{ san: "d4", label: "1.", comment: "Alternative idea.", variations: [] }]] }
      : frame);
  const { getByText } = render(
    <LessonPinnedComment locale="en" frames={withSidelines} reachedStep={3} viewStep={1} />,
  );
  assert.ok(getByText(/Alternative idea\./));
  assert.ok(getByText(/1\. d4/));
});

test("Treinar hides sidelines too, until the summary opts in", () => {
  const withSidelines: LessonFrame[] = frames.map((frame, i) =>
    i === 0
      ? { ...frame, sidelines: [[{ san: "d4", label: "1.", comment: "Alternative idea.", variations: [] }]] }
      : frame);
  const { queryByText } = render(
    <LessonPinnedComment locale="en" frames={withSidelines} reachedStep={3} viewStep={1} showComments={false} />,
  );
  assert.equal(queryByText(/Alternative idea\./), null);
});

test("Treinar hides the comment but keeps the guidance line", () => {
  const { container, getByText, queryByText } = pinned({
    viewStep: 1,
    showComments: false,
    guidance: "Encontre o lance no tabuleiro.",
  });
  assert.equal(container.querySelector("[data-lesson-guide]"), null);
  assert.equal(queryByText("Center"), null);
  assert.ok(getByText("Encontre o lance no tabuleiro."));
});
