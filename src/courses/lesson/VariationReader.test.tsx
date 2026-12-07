// SIG-1698: the reading view shows the shared move bar under the board, with
// flip + shortcuts next to it; the step counter stays in the panel header.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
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

test("the buttons and keyboard shortcuts step through the line and update the header counter", () => {
  const { container } = renderReader();
  const section = container.querySelector("section");
  assert.ok(section);
  assert.match(section.textContent ?? "", /1 \/ 4/);
  assert.equal(button("Start").disabled, true);
  assert.equal(button("Back").disabled, true);

  fireEvent.click(button("Forward"));
  assert.match(section.textContent ?? "", /2 \/ 4/);
  fireEvent.click(button("End"));
  assert.match(section.textContent ?? "", /4 \/ 4/);
  assert.equal(button("Forward").disabled, true);
  assert.equal(button("End").disabled, true);

  fireEvent.keyDown(window, { key: "ArrowLeft" });
  assert.match(section.textContent ?? "", /3 \/ 4/);
  fireEvent.keyDown(window, { key: "Home" });
  assert.match(section.textContent ?? "", /1 \/ 4/);
  fireEvent.keyDown(window, { key: "End" });
  assert.match(section.textContent ?? "", /4 \/ 4/);
  fireEvent.keyDown(window, { key: "?" });
  assert.ok(screen.getByRole("dialog"));
});
