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

// SIG-1787: the contextual row — repeat the pass, next variation, exit —
// only renders when the lesson passes those actions.
test("the contextual transport renders repeat, next variation and exit", () => {
  let repeats = 0;
  const { container } = render(
    <StudyTransport
      locale="en"
      onFlip={() => {}}
      onHelp={() => {}}
      onRepeat={() => {
        repeats += 1;
      }}
      nextHref="/courses/caro/next?linhas=priority"
      exitHref="/courses/caro?linhas=priority"
    />,
  );
  const repeat = screen.getByRole("button", { name: "Repeat line" });
  fireEvent.click(repeat);
  assert.equal(repeats, 1);
  const next = container.querySelector<HTMLAnchorElement>("[data-transport-next-variation]");
  assert.ok(next);
  assert.equal(next.getAttribute("href"), "/courses/caro/next?linhas=priority");
  assert.match(next.textContent ?? "", /Next variation/);
  const exit = container.querySelector<HTMLAnchorElement>("[data-transport-exit]");
  assert.ok(exit);
  assert.equal(exit.getAttribute("href"), "/courses/caro?linhas=priority");
  assert.match(exit.textContent ?? "", /Back to course/);
  // Order: repeat, next variation, exit, then flip/shortcuts.
  const flip = screen.getByRole("button", { name: "Flip board" });
  assert.equal(exit.compareDocumentPosition(flip) & 4, 4);
  assert.equal(next.compareDocumentPosition(exit) & 4, 4);
});

test("repeat can be disabled at the first frame and the row localizes", () => {
  render(
    <StudyTransport
      locale="pt-br"
      onFlip={() => {}}
      onHelp={() => {}}
      onRepeat={() => {}}
      repeatDisabled
      nextHref="/courses/caro/next"
      exitHref="/courses/caro"
    />,
  );
  const repeat = screen.getByRole<HTMLButtonElement>("button", { name: "Repetir linha" });
  assert.equal(repeat.disabled, true);
  assert.ok(screen.getByText("Próxima variação"));
  assert.ok(screen.getByText("Voltar ao curso"));
});

test("without the contextual props the transport stays flip + shortcuts only", () => {
  const { container } = render(
    <StudyTransport locale="en" onFlip={() => {}} onHelp={() => {}} />,
  );
  assert.equal(screen.queryByRole("button", { name: "Repeat line" }), null);
  assert.equal(container.querySelector("[data-transport-next-variation]"), null);
  assert.equal(container.querySelector("[data-transport-exit]"), null);
});
