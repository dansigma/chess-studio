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
          <label>
            Maia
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
  // clip the Maia/PlentyChess rows off-screen, so the popover flips above.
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
    const { dialog } = openPopover();
    assert.equal(container.querySelector('[role="dialog"]'), null, "dialog is not inside the header subtree");
    assert.ok(document.body.contains(dialog), "dialog is portaled to <body>");
    assert.ok(dialog.contains(screen.getByRole("button", { name: "Inside popover" })));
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
