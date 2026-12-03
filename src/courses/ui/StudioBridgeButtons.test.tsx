// SIG-1646: the add-to-repertoire confirmation and the play-from-here button.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => cleanup());

const { AddToRepertoireDialog } = await import("./AddToRepertoireDialog.tsx");
const { PlayFromHereButton } = await import("./PlayFromHereButton.tsx");
const { ChapterStudioMenu } = await import("./ChapterStudioMenu.tsx");
const { readCourseStudyImport } = await import("@/src/chess/share-board.ts");

test("the confirmation names the scope and color, says the schedules are independent, and confirms or cancels", () => {
  let confirmed = 0;
  let closed = 0;
  render(
    <AddToRepertoireDialog
      locale="en" scope="Chapter 1" lineCount={3} color="black"
      onConfirm={() => confirmed++} onClose={() => closed++}
    />,
  );
  const text = screen.getByRole("dialog").textContent ?? "";
  assert.match(text, /Chapter 1 \(3 lines\) to your Black repertoire/);
  assert.match(text, /merged, not duplicated/);
  assert.match(text, /two schedules are independent/);
  fireEvent.click(screen.getByRole("button", { name: "Add and open in Studio" }));
  assert.equal(confirmed, 1);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.equal(closed, 1);
});

test("Play from here hands the position and side to the Studio and navigates", () => {
  const FEN = "rnbqkbnr/pppppppp/8/8/4P3/8/PPPP1PPP/RNBQKBNR b KQkq e3 0 1";
  const visited: string[] = [];
  render(<PlayFromHereButton locale="en" title="T" fen={FEN} side="black" navigate={(href) => visited.push(href)} />);
  fireEvent.click(screen.getByRole("button", { name: /play from this position/i }));
  assert.deepEqual(visited, ["/studio"]);
  const handoff = readCourseStudyImport();
  assert.equal(handoff?.intent, "play");
  assert.equal(handoff?.atFen, FEN);
  assert.equal(handoff?.orientation, "black");
});

test("the chapter menu offers adding the chapter to the repertoire only when wired", () => {
  const lines = [{ id: "a", title: "Line A", pgn: "1. e4 *" }];
  let added = 0;
  render(<ChapterStudioMenu variations={lines} locale="en" onOpen={() => {}} />);
  fireEvent.click(screen.getByRole("button", { name: /open in studio/i }));
  assert.equal(screen.queryByText("Add chapter to my repertoire"), null);
  cleanup();
  render(<ChapterStudioMenu variations={lines} locale="en" onOpen={() => {}} onAddToRepertoire={() => added++} />);
  fireEvent.click(screen.getByRole("button", { name: /open in studio/i }));
  fireEvent.click(screen.getByText("Add chapter to my repertoire"));
  assert.equal(added, 1);
});
