// SIG-1371: the move list only reports the viewed step and hides unreached moves.
// SIG-1700: past comments are muted; the viewed comment lives in the pinned block.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render } from "@testing-library/react";
import type { LessonFrame } from "../lesson.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { LessonMoveList, LessonMoveStrip } = await import("./LessonMoveList.tsx");

const W = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const B = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 1";
const W2 = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR w KQkq - 0 2";
const mv = (student: boolean) => ({ uci: "x", san: "?", from: "a1", to: "a2", student });

const frames: LessonFrame[] = [
  { fen: W, comment: "Start [%cal Ge2e4]", san: null, move: mv(false) },
  { fen: B, comment: "Center", san: "e4", move: mv(true) },
  { fen: W2, comment: "Reply", san: "e5", move: mv(false) },
  { fen: W2, comment: "", san: "Nf3", move: null },
];

test("Treinar hides every author comment and keeps only the moves", () => {
  const { getByText, queryByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={frames}
      reachedStep={2}
      viewStep={2}
      showComments={false}
      onSelect={() => {}}
    />,
  );
  getByText("e4");
  getByText("e5");
  assert.equal(queryByText("Start"), null);
  assert.equal(queryByText("Center"), null);
});

test("lists reached moves with comments, hides the rest, marks Sua vez", () => {
  const selected: number[] = [];
  const { container, queryByText, getByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={frames}
      reachedStep={1}
      viewStep={1}
      onSelect={(step) => selected.push(step)}
    />,
  );
  // SIG-1700: the opening stays muted in the list; the viewed move's comment
  // ("Center") is pinned above instead of repeated here.
  assert.ok(queryByText("Start"));
  assert.equal(queryByText("Center"), null);
  assert.equal(queryByText("e5"), null);
  assert.ok(getByText("Sua vez"));
  fireEvent.click(getByText("e4"));
  assert.deepEqual(selected, [1]);
  assert.equal(
    container.querySelector('[aria-current="step"]')?.textContent,
    "e4",
  );
});

test("the opening leaves the list at the start; past comments are muted", () => {
  const { queryByText, getByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={frames}
      reachedStep={2}
      viewStep={0}
      onSelect={() => {}}
    />,
  );
  // At viewStep 0 the pinned block shows the opening, so the list skips it.
  assert.equal(queryByText("Start"), null);
  const past = getByText("Center");
  assert.match(past.className, /text-studio-muted/);
  assert.match(past.className, /text-body/);
});

test("past comments use the muted class and tokens are 13px semibold", () => {
  const { getByText, queryByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={frames}
      reachedStep={2}
      viewStep={1}
      onSelect={() => {}}
    />,
  );
  const opening = getByText("Start");
  assert.match(opening.className, /text-studio-muted/);
  const past = getByText("Reply");
  assert.match(past.className, /text-studio-muted/);
  assert.equal(queryByText("Center"), null);
  const token = getByText("e4");
  assert.match(token.className, /text-\[13px\]/);
  assert.match(token.className, /font-semibold/);
});

// SIG-1720: the phone strip is the only move navigation below `lg`, so
// its buttons carry a 44px touch target and still report the step.
test("the move strip buttons are tappable on mobile and report the step", () => {
  const selected: number[] = [];
  const { container, getByText } = render(
    <LessonMoveStrip
      locale="pt-br"
      frames={frames}
      reachedStep={2}
      viewStep={2}
      onSelect={(step) => selected.push(step)}
    />,
  );
  const strip = container.querySelector("[data-lesson-move-strip]");
  assert.ok(strip);
  const first = getByText(/1\. e4/);
  assert.match(first.className, /min-h-11/);
  assert.match(first.className, /min-w-11/);
  assert.match(first.className, /inline-flex/);
  assert.match(first.className, /items-center/);
  fireEvent.click(first);
  assert.deepEqual(selected, [1]);
});

// SIG-1718: reached entries carry their sideline reading; the viewed set
// is pinned above instead of repeated, unless Learn waits on the guide.
const sidelineFrames: LessonFrame[] = [
  {
    ...frames[0],
    sidelines: [[{ san: "d4", label: "1.", comment: "Alternative idea.", variations: [] }]],
  },
  {
    ...frames[1],
    sidelines: [[{ san: "c5", label: "1…", comment: "Sicilian sideline.", variations: [] }]],
  },
  frames[2],
  frames[3],
];

test("reached entries show sideline commentary as muted reading text", () => {
  const { queryByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={sidelineFrames}
      reachedStep={2}
      viewStep={2}
      onSelect={() => {}}
    />,
  );
  // Entry 1 (e4) is a past entry: its sideline reads in the list.
  assert.ok(queryByText(/Alternative idea\./));
  // Entry 2 (e5) is viewed: its sidelines live in the pinned block.
  assert.equal(queryByText(/Sicilian sideline\./), null);
});

test("while Learn waits on the guide, the viewed entry keeps its sidelines in the list", () => {
  const { queryByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={sidelineFrames}
      reachedStep={1}
      viewStep={1}
      onSelect={() => {}}
      guide="Attack e5"
    />,
  );
  assert.ok(queryByText(/Alternative idea\./));
});

test("Treinar hides sideline commentary with the other author comments", () => {
  const { queryByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={sidelineFrames}
      reachedStep={2}
      viewStep={2}
      showComments={false}
      onSelect={() => {}}
    />,
  );
  assert.equal(queryByText(/Alternative idea\./), null);
  assert.equal(queryByText(/Sicilian sideline\./), null);
});

// SIG-1758: the list and strip render Portuguese letters in pt-BR and
// standard SAN in English; stored SAN (frame.san) is never rewritten.
test("pt-BR renders Portuguese piece letters in the list and strip; English keeps SAN", () => {
  const knightFrames: LessonFrame[] = [
    frames[0],
    { ...frames[1], san: "Nf3" },
    { ...frames[2], san: "Rf8+" },
    { fen: W2, comment: "", san: "e8=Q", move: null },
    { fen: W2, comment: "", san: "O-O", move: null },
  ];
  const pt = render(
    <LessonMoveList locale="pt-br" frames={knightFrames} reachedStep={4} viewStep={4} onSelect={() => {}} />,
  );
  pt.getByText("Cf3");
  pt.getByText("Tf8+");
  pt.getByText("e8=D");
  pt.getByText("O-O");
  assert.equal(pt.queryByText("Nf3"), null);
  assert.equal(pt.queryByText("Rf8+"), null);
  pt.unmount();

  const en = render(
    <LessonMoveList locale="en" frames={knightFrames} reachedStep={4} viewStep={4} onSelect={() => {}} />,
  );
  en.getByText("Nf3");
  en.getByText("Rf8+");
  en.getByText("e8=Q");
  en.getByText("O-O");
  en.unmount();

  const strip = render(
    <LessonMoveStrip locale="pt-br" frames={knightFrames} reachedStep={4} viewStep={4} onSelect={() => {}} />,
  );
  strip.getByText(/Cf3/);
  assert.equal(strip.queryByText(/Nf3/), null);
  assert.equal(knightFrames[1].san, "Nf3");
});

test("while Learn waits on the guide, the viewed entry keeps its muted comment", () => {
  const { getByText } = render(
    <LessonMoveList
      locale="pt-br"
      frames={frames}
      reachedStep={1}
      viewStep={1}
      onSelect={() => {}}
      guide="Attack e5"
    />,
  );
  // The pinned block shows the guide for the move to play, so "Center"
  // (the previous move) stays in the list instead of being suppressed.
  assert.match(getByText("Center").className, /text-studio-muted/);
});
