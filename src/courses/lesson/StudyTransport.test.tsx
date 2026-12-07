// SIG-1370: the "?" button opens the shortcuts dialog without a keyboard.
// SIG-1698: StudyTransport is now the flip + shortcuts pair shown after the
// move bar under the board, set apart by a vertical divider.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { StudyTransport, courseMoveNavLabels } = await import("./StudyTransport.tsx");

test("StudyTransport shortcuts button calls onHelp", () => {
  let opened = 0;
  const noop = () => {};
  render(<StudyTransport locale="en" onFlip={noop} onHelp={() => (opened += 1)} />);
  const button = screen.getByRole("button", { name: "Keyboard shortcuts" });
  assert.equal(button.getAttribute("title"), "Keyboard shortcuts (?)");
  fireEvent.click(button);
  assert.equal(opened, 1);
});

test("StudyTransport flip button calls onFlip and sits after a vertical divider", () => {
  let flips = 0;
  render(<StudyTransport locale="en" onFlip={() => (flips += 1)} onHelp={() => {}} />);
  const flip = screen.getByRole("button", { name: "Flip board" });
  assert.equal(flip.getAttribute("title"), "Flip board (F)");
  fireEvent.click(flip);
  assert.equal(flips, 1);
  const separator = screen.getByRole("separator");
  assert.equal(separator.getAttribute("aria-orientation"), "vertical");
  assert.equal(separator.compareDocumentPosition(flip) & 4, 4);
});

test("course move bar labels are localized", () => {
  assert.deepEqual(courseMoveNavLabels("en"), { start: "Start", back: "Back", forward: "Forward", end: "End" });
  assert.deepEqual(courseMoveNavLabels("pt-br"), { start: "Início", back: "Voltar", forward: "Avançar", end: "Fim" });
});
