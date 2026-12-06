// SIG-1045 smoke test: proves Escape-to-close wiring works under happy-dom.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { fireEvent, render, screen, cleanup } from "@testing-library/react";
import { BottomSheet } from "../BottomSheet.tsx";
import { Dialog } from "./Dialog.tsx";

before(() => {
  setupDom();
});

after(() => {
  teardownDom();
});

test("Dialog renders its children when open", () => {
  let closed = 0;
  const onClose = (): void => {
    closed += 1;
  };
  try {
    render(<Dialog title="About" onClose={onClose}>review-body-marker</Dialog>);
    assert.ok(screen.getByRole("dialog"));
    assert.ok(screen.getByText("review-body-marker"));
    assert.ok(screen.getByText("About"));
  } finally {
    assert.equal(closed, 0);
    cleanup();
  }
});

test("Dialog calls onClose on Escape", () => {
  let closed = 0;
  try {
    render(
      <Dialog title="About" onClose={() => { closed += 1; }}>
        review-body-marker
      </Dialog>,
    );
    fireEvent.keyDown(window, { key: "Escape" });
    assert.equal(closed, 1);
  } finally {
    cleanup();
  }
});

test("Dialog caps height as a flex column with pinned header/footer and scrolling body", () => {
  try {
    render(
      <Dialog title="Settings" onClose={() => {}} footer={<button type="button">Done</button>}>
        <p>scroll-body-marker</p>
      </Dialog>,
    );
    const dialog = screen.getByRole("dialog");
    assert.match(dialog.className, /\bflex\b/);
    assert.match(dialog.className, /\bflex-col\b/);
    assert.match(dialog.className, /max-h-\[calc\(100dvh-2rem\)\]/);

    const header = screen.getByRole("heading", { name: "Settings" }).parentElement!;
    assert.match(header.className, /\bshrink-0\b/);

    const body = screen.getByText("scroll-body-marker").parentElement!;
    assert.match(body.className, /\bmin-h-0\b/);
    assert.match(body.className, /\bflex-1\b/);
    assert.match(body.className, /\boverflow-y-auto\b/);

    const footer = screen.getByRole("button", { name: "Done" }).parentElement!;
    assert.match(footer.className, /\bshrink-0\b/);
  } finally {
    cleanup();
  }
});

// SIG-1679: a dialog nested inside another (the image-import dialog opens
// inside the position dialogs) owns Escape; the outer dialog stays open.
test("Escape in nested dialogs closes only the topmost one", () => {
  let outerClosed = 0;
  let innerClosed = 0;
  try {
    render(
      <Dialog title="Outer" onClose={() => { outerClosed += 1; }}>
        <Dialog title="Inner" onClose={() => { innerClosed += 1; }}>
          inner-marker
        </Dialog>
      </Dialog>,
    );
    assert.equal(screen.getAllByRole("dialog").length, 2);
    fireEvent.keyDown(window, { key: "Escape" });
    assert.equal(innerClosed, 1);
    assert.equal(outerClosed, 0);
  } finally {
    cleanup();
  }
});

// SIG-1510: "Add to database" opens above the Library's mobile preview sheet.
test("the sheet below a sibling dialog leaves Shift+Tab to the dialog", () => {
  try {
    render(
      <>
        <BottomSheet title="Preview" onClose={() => {}}>sheet</BottomSheet>
        <Dialog title="Add to database" onClose={() => {}}>
          <button type="button">Add</button>
        </Dialog>
      </>,
    );
    const add = screen.getByRole("button", { name: "Add" });
    add.focus();
    // Mid-dialog, so no trap may act: the browser moves focus by itself.
    assert.equal(fireEvent.keyDown(add, { key: "Tab", shiftKey: true }), true);
    assert.equal(document.activeElement, add);
  } finally {
    cleanup();
  }
});
