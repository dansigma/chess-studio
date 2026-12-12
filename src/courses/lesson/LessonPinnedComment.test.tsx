// SIG-1700: the pinned block shows the viewed move's comment and collapses
// when there is nothing to say.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

// SIG-1798: while a sideline position is on the board, the pinned block
// names it and offers the return outside the scrolling comments area.
test("browsing a sideline shows the return bar outside the pinned scroll area", () => {
  const { container, getByText, getByRole } = render(
    <LessonPinnedComment
      locale="en"
      frames={frames}
      reachedStep={3}
      viewStep={2}
      sidelineTrail={[{ id: "1:0.0", fen: W2, label: "1… c5", branchStep: 1 }]}
      onSidelineTrailChange={() => {}}
      onSelectStep={() => {}}
    />,
  );
  const bar = container.querySelector("[data-lesson-sideline-browsing]");
  assert.ok(bar);
  assert.ok(getByText("Viewing sideline 1… c5"));
  const button = getByRole("button", { name: "Return to position after 1. e4" });
  assert.equal(button.textContent, "Return to position after 1. e4");
  const scrolling = container.querySelector("[data-lesson-pinned-scroll]");
  assert.equal(scrolling?.contains(button), false, "return stays visible above the scroll");
  assert.equal(scrolling?.contains(bar), false);
});

test("returning from a sideline restores the branching step and focuses its entry", () => {
  const trails: unknown[] = [];
  const steps: number[] = [];
  const { container, getByRole } = render(
    <>
      <button type="button" data-move-step={1}>jump target</button>
      <LessonPinnedComment
        locale="pt-br"
        frames={frames}
        reachedStep={3}
        viewStep={2}
        sidelineTrail={[{ id: "1:0.0", fen: W2, label: "1… c5", branchStep: 1 }]}
        onSidelineTrailChange={(next) => trails.push(next)}
        onSelectStep={(step) => steps.push(step)}
      />
    </>,
  );
  fireEvent.click(getByRole("button", { name: "Voltar à posição após 1. e4" }));
  assert.deepEqual(trails, [[]]);
  assert.deepEqual(steps, [1]);
  assert.equal(
    document.activeElement,
    container.querySelector('[data-move-step="1"]'),
    "focus lands on the restored branching entry",
  );
});

test("returning from a nested sideline pops one level and focuses its origin button", () => {
  const root = { id: "1:0.0", fen: B, label: "1… c5", branchStep: 1 };
  const nested = { id: "1:0.0.0.1", fen: W2, label: "3. Nf3", branchStep: 1 };
  const trails: unknown[] = [];
  const steps: number[] = [];
  const { container } = render(
    <>
      <button type="button" data-sideline-id="1:0.0.0.1">nested origin</button>
      <LessonPinnedComment
        locale="en"
        frames={frames}
        reachedStep={3}
        viewStep={2}
        sidelineTrail={[root, nested]}
        onSidelineTrailChange={(next) => trails.push(next)}
        onSelectStep={(step) => steps.push(step)}
      />
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "Return to position after 1… c5" }));
  assert.deepEqual(trails, [[root]]);
  assert.deepEqual(steps, [], "still inside the parent sideline: no main-line navigation yet");
  assert.equal(document.activeElement, container.querySelector('[data-sideline-id="1:0.0.0.1"]'));
});

test("returning from a start-branch sideline focuses the origin sideline button", () => {
  const steps: number[] = [];
  const { container } = render(
    <>
      <button type="button" data-sideline-id="0:0.0">origin</button>
      <LessonPinnedComment
        locale="en"
        frames={frames}
        reachedStep={3}
        viewStep={1}
        sidelineTrail={[{ id: "0:0.0", fen: B, label: "1. d4", branchStep: 0 }]}
        onSidelineTrailChange={() => {}}
        onSelectStep={(step) => steps.push(step)}
      />
    </>,
  );
  fireEvent.click(container.querySelector("[data-lesson-sideline-return]") as Element);
  assert.deepEqual(steps, [0]);
  assert.equal(document.activeElement, container.querySelector('[data-sideline-id="0:0.0"]'));
});

test("pinned sidelines are clickable trail entries when a trail handler is passed", () => {
  const withSidelines: LessonFrame[] = frames.map((frame, i) =>
    i === 0
      ? { ...frame, sidelines: [[{ san: "d4", label: "1.", comment: "Alternative idea.", variations: [], fen: B }]] }
      : frame,
  );
  const trails: unknown[] = [];
  const { getByRole } = render(
    <LessonPinnedComment
      locale="en"
      frames={withSidelines}
      reachedStep={3}
      viewStep={1}
      sidelineTrail={[]}
      onSidelineTrailChange={(next) => trails.push(next)}
    />,
  );
  fireEvent.click(getByRole("button", { name: "Show position after 1. d4" }));
  assert.deepEqual(trails, [[{ id: "0:0.0", fen: B, label: "1. d4", branchStep: 0 }]]);
});
