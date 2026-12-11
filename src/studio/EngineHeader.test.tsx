// SIG-1750: the engine settings popover must escape the dock panel (portal +
// collision handling) and Escape must close it from anywhere, returning
// focus to the settings (gear) button.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

const { EngineHeader, resolveEngineSettingsPosition } = await import("./EngineHeader.tsx");

before(() => setupDom());
after(() => teardownDom());

function Harness() {
  const [open, setOpen] = useState(false);
  return (
    <EngineHeader
      locale="en"
      running={false}
      isPaused
      startLabel="Start engine"
      pauseLabel="Pause engine"
      onTogglePlay={() => {}}
      evalLabel=""
      nameSlot={<span>Stockfish</span>}
      statusLine="Paused"
      coresCount={1}
      settingsLabel="Engine settings"
      closeSettingsLabel="Close engine settings"
      settingsOpen={open}
      onToggleSettings={() => setOpen((value) => !value)}
      onCloseSettings={() => setOpen(false)}
      settingsContent={
        <>
          <button type="button">Inside popover</button>
          <input type="range" aria-label="CPU cores" min={1} max={8} defaultValue={4} />
          <label>
            Pinokio
            <input type="checkbox" role="switch" />
          </label>
        </>
      }
    />
  );
}

function openPopover() {
  const gear = screen.getByRole("button", { name: "Engine settings" });
  fireEvent.click(gear);
  const dialog = screen.getByRole("dialog", { name: "Engine settings" });
  return { gear, dialog };
}

test("resolveEngineSettingsPosition places below the trigger when it fits", () => {
  assert.deepEqual(
    resolveEngineSettingsPosition(
      { top: 100, bottom: 124, right: 1200 },
      { width: 256, height: 300 },
      { width: 1440, height: 900 },
    ),
    { top: 128, left: 944 },
  );
});

test("resolveEngineSettingsPosition flips above and clamps horizontally near the bottom-right corner", () => {
  // Default-layout engine panel sits low on a 1440x900 viewport: below would
  // clip the Pinokio/PlentyChess rows off-screen, so the popover flips above.
  assert.deepEqual(
    resolveEngineSettingsPosition(
      { top: 700, bottom: 724, right: 1400 },
      { width: 256, height: 420 },
      { width: 1440, height: 900 },
    ),
    { top: 276, left: 1144 },
  );
});

test("resolveEngineSettingsPosition clamps to the viewport margins", () => {
  assert.deepEqual(
    resolveEngineSettingsPosition(
      { top: 0, bottom: 24, right: 100 },
      { width: 256, height: 300 },
      { width: 1440, height: 900 },
    ),
    { top: 28, left: 8 },
  );
  // Taller than the viewport: pin to the top margin (the surface scrolls).
  assert.deepEqual(
    resolveEngineSettingsPosition(
      { top: 100, bottom: 124, right: 1200 },
      { width: 256, height: 1000 },
      { width: 1440, height: 900 },
    ),
    { top: 8, left: 944 },
  );
});

test("settings popover portals out of the header so the dock cannot clip it", () => {
  try {
    const { container } = render(<Harness />);
    const { gear, dialog } = openPopover();
    assert.equal(container.querySelector('[role="dialog"]'), null, "dialog is not inside the header subtree");
    assert.ok(document.body.contains(dialog), "dialog is portaled to <body>");
    assert.ok(dialog.contains(screen.getByRole("button", { name: "Inside popover" })));
    // SIG-1750 triage: form controls live in a single dialog, not a nested menu.
    assert.equal(screen.getAllByRole("dialog").length, 1, "exactly one dialog role");
    assert.equal(screen.queryByRole("menu"), null, "no menu role inside the settings popover");
    assert.equal(gear.getAttribute("aria-controls"), dialog.id, "gear controls the dialog");
    // Hidden until the first position is computed, then revealed in place.
    assert.equal(dialog.parentElement?.style.visibility, "visible");
  } finally {
    cleanup();
  }
});

function appendFakeLayer(html: string): HTMLElement {
  const element = document.createElement("div");
  element.innerHTML = html;
  document.body.append(element);
  return element;
}

test("Escape defers to a modal dialog open above the popover", () => {
  const modal = appendFakeLayer(
    '<div role="dialog" aria-modal="true" aria-label="Modal"><button type="button">Modal button</button></div>',
  );
  try {
    render(<Harness />);
    const { gear } = openPopover();
    fireEvent.keyDown(gear, { key: "Escape" });
    assert.ok(screen.getByRole("dialog", { name: "Engine settings" }), "popover stays open under a modal");
    fireEvent.keyDown(screen.getByRole("button", { name: "Modal button" }), { key: "Escape" });
    assert.ok(screen.getByRole("dialog", { name: "Engine settings" }), "Escape inside the modal is not consumed");
  } finally {
    modal.remove();
    cleanup();
  }
});

test("Escape defers to another open menu", () => {
  const menu = appendFakeLayer('<div role="menu"><button type="button" role="menuitem">Item</button></div>');
  try {
    render(<Harness />);
    const { gear } = openPopover();
    fireEvent.keyDown(gear, { key: "Escape" });
    assert.ok(screen.getByRole("dialog", { name: "Engine settings" }), "popover stays open under another menu");
  } finally {
    menu.remove();
    cleanup();
  }
});

test("Escape defers to another data-escape-defer layer", () => {
  const defer = appendFakeLayer('<span data-escape-defer="">deferred</span>');
  try {
    render(<Harness />);
    const { gear } = openPopover();
    fireEvent.keyDown(gear, { key: "Escape" });
    assert.ok(screen.getByRole("dialog", { name: "Engine settings" }), "popover stays open under a defer layer");
  } finally {
    defer.remove();
    cleanup();
  }
});

test("Escape originating in another dialog is ignored, then works from the gear", () => {
  const other = appendFakeLayer(
    '<div role="dialog" aria-label="Other dialog"><button type="button">Other button</button></div>',
  );
  try {
    render(<Harness />);
    const { gear } = openPopover();
    fireEvent.keyDown(screen.getByRole("button", { name: "Other button" }), { key: "Escape" });
    assert.ok(screen.getByRole("dialog", { name: "Engine settings" }), "Escape in another dialog does not close the popover");
    gear.focus();
    fireEvent.keyDown(gear, { key: "Escape" });
    assert.equal(screen.queryByRole("dialog", { name: "Engine settings" }), null, "Escape from the gear closes it");
    assert.equal(document.activeElement, gear);
  } finally {
    other.remove();
    cleanup();
  }
});

test("opening moves focus to the first focusable control in the dialog", () => {
  try {
    render(<Harness />);
    openPopover();
    assert.equal(
      document.activeElement,
      screen.getByRole("button", { name: "Inside popover" }),
      "first focusable control receives focus on open",
    );
  } finally {
    cleanup();
  }
});

test("ArrowRight on the CPU slider is not prevented by menu keyboard handling", () => {
  try {
    render(<Harness />);
    openPopover();
    const slider = screen.getByLabelText("CPU cores");
    slider.focus();
    assert.equal(fireEvent.keyDown(slider, { key: "ArrowRight" }), true, "ArrowRight not prevented");
    assert.equal(fireEvent.keyDown(slider, { key: "ArrowDown" }), true, "ArrowDown not prevented");
    assert.equal(fireEvent.keyDown(slider, { key: "Home" }), true, "Home not prevented");
    assert.equal(fireEvent.keyDown(slider, { key: "End" }), true, "End not prevented");
    assert.ok(screen.getByRole("dialog", { name: "Engine settings" }), "popover still open");
  } finally {
    cleanup();
  }
});

test("outside-click close returns focus to the gear button", () => {
  try {
    render(<Harness />);
    const { gear } = openPopover();
    fireEvent.click(screen.getByRole("button", { name: "Close engine settings" }));
    assert.equal(screen.queryByRole("dialog"), null, "popover closed on outside click");
    assert.equal(document.activeElement, gear, "focus returns to the settings button");
  } finally {
    cleanup();
  }
});

test("Escape with focus on the gear button closes the popover and returns focus to it", () => {
  try {
    render(<Harness />);
    const { gear } = openPopover();
    gear.focus();
    assert.equal(document.activeElement, gear);
    fireEvent.keyDown(gear, { key: "Escape" });
    assert.equal(screen.queryByRole("dialog"), null, "popover closed on Escape");
    assert.equal(document.activeElement, gear, "focus returns to the settings button");
  } finally {
    cleanup();
  }
});

test("Escape with focus inside the popover closes it and returns focus to the gear button", () => {
  try {
    render(<Harness />);
    const { gear } = openPopover();
    const inside = screen.getByRole("button", { name: "Inside popover" });
    inside.focus();
    assert.equal(document.activeElement, inside);
    fireEvent.keyDown(inside, { key: "Escape" });
    assert.equal(screen.queryByRole("dialog"), null, "popover closed on Escape from inside");
    assert.equal(document.activeElement, gear, "focus returns to the settings button");
  } finally {
    cleanup();
  }
});

test("Escape dispatched on window closes the popover", () => {
  try {
    render(<Harness />);
    const { gear } = openPopover();
    fireEvent.keyDown(window, { key: "Escape" });
    assert.equal(screen.queryByRole("dialog"), null);
    assert.equal(document.activeElement, gear);
  } finally {
    cleanup();
  }
});
