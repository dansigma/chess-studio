// SIG-1799: the lesson display popover — localized trigger, live board-size
// slider with automatic sizing, panel width, fixed-header toggle, reset,
// Escape/focus handling, narrow-screen disabling and the guarantee that a
// display change never resets surrounding (session) state.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";

after(() => teardownDom());
afterEach(() => {
  cleanup();
  setViewportWidth(1024);
});
beforeEach(() => {
  setupDom();
  window.localStorage.clear();
  window.localStorage.removeItem(BOARD_SIZE_KEY);
  window.localStorage.removeItem(FIXED_HEADER_KEY);
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "420");
  setViewportWidth(1366);
});

const { LessonDisplayControls } = await import("./LessonDisplayControls.tsx");
const { StudyLayout, STUDY_PANEL_WIDTH_KEY } = await import("./StudyLayout.tsx");
const { BOARD_SIZE_KEY, FIXED_HEADER_KEY } = await import("./lesson-display.ts");

function setViewportWidth(width: number) {
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: width });
}

function renderControls({
  locale = "en" as const,
  sidebarCollapsed,
  onToggleSidebar,
}: {
  locale?: "en" | "pt-br";
  sidebarCollapsed?: boolean;
  onToggleSidebar?: () => void;
} = {}) {
  return render(
    <LessonDisplayControls locale={locale} sidebarCollapsed={sidebarCollapsed} onToggleSidebar={onToggleSidebar} />,
  );
}

const trigger = (name = "Display settings") =>
  screen.getByRole<HTMLButtonElement>("button", { name });

function openControls(name = "Display settings") {
  const button = trigger(name);
  fireEvent.click(button);
  return button;
}

test("the trigger is localized and opens a labelled dialog (PT-BR)", () => {
  renderControls({ locale: "pt-br" });
  const button = trigger("Configurações de exibição");
  assert.equal(button.getAttribute("aria-haspopup"), "dialog");
  assert.equal(button.getAttribute("aria-expanded"), "false");
  fireEvent.click(button);
  assert.equal(button.getAttribute("aria-expanded"), "true");
  const dialog = screen.getByRole("dialog", { name: "Configurações de exibição" });
  assert.ok(dialog.contains(screen.getByLabelText("Tamanho do tabuleiro")));
  const automatic = screen.getByLabelText<HTMLInputElement>("Automático");
  assert.equal(automatic.checked, true);
  assert.match(dialog.textContent ?? "", /Automático/);
});

test("automatic sizing disables the board slider; moving it stores a live px preference", () => {
  renderControls();
  openControls();
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  const automatic = screen.getByLabelText<HTMLInputElement>("Automatic");
  assert.equal(switchType(slider), "range");
  assert.equal(slider.disabled, true);
  assert.match(screen.getByText("Automatic", { selector: "output" }).textContent ?? "", /Automatic/);

  // Leaving automatic enables the slider at the currently available size.
  fireEvent.click(automatic);
  assert.equal(automatic.checked, false);
  assert.equal(slider.disabled, false);
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), slider.value);

  fireEvent.change(slider, { target: { value: "560" } });
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), "560");
  assert.equal(screen.getByText("560 px", { selector: "output" }).textContent, "560 px");

  fireEvent.click(automatic);
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), null);
  assert.equal(slider.disabled, true);
});

function switchType(input: HTMLInputElement) {
  return input.type;
}

test("stored preferences apply on open; invalid values fall back to automatic and out-of-range clamps", () => {
  window.localStorage.setItem(BOARD_SIZE_KEY, "9999");
  const wide = renderControls();
  openControls();
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  assert.equal(slider.value, "780");
  assert.equal(screen.getByText("780 px", { selector: "output" }).textContent, "780 px");
  wide.unmount();

  window.localStorage.setItem(BOARD_SIZE_KEY, "not-a-size");
  renderControls();
  openControls();
  assert.equal(screen.getByLabelText<HTMLInputElement>("Automatic").checked, true);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Board size").disabled, true);
});

test("the panel slider writes the shared study-panel width preference", () => {
  renderControls();
  openControls();
  const slider = screen.getByLabelText<HTMLInputElement>("Commentary panel width");
  assert.equal(slider.value, "420");
  fireEvent.change(slider, { target: { value: "500" } });
  assert.equal(window.localStorage.getItem(STUDY_PANEL_WIDTH_KEY), "500");
  assert.equal(screen.getByText("500 px", { selector: "output" }).textContent, "500 px");
});

test("the fixed-header toggle persists 1/0 per device", () => {
  renderControls();
  openControls();
  const fixed = screen.getByLabelText<HTMLInputElement>("Fixed lesson header");
  assert.equal(fixed.checked, true);
  fireEvent.click(fixed);
  assert.equal(fixed.checked, false);
  assert.equal(window.localStorage.getItem(FIXED_HEADER_KEY), "0");
  fireEvent.click(fixed);
  assert.equal(window.localStorage.getItem(FIXED_HEADER_KEY), "1");
});

test("reset restores automatic sizing, the default panel width and the fixed header", () => {
  window.localStorage.setItem(BOARD_SIZE_KEY, "560");
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "500");
  window.localStorage.setItem(FIXED_HEADER_KEY, "0");
  renderControls();
  openControls();
  fireEvent.click(screen.getByRole("button", { name: "Reset display settings" }));
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), null);
  assert.equal(window.localStorage.getItem(STUDY_PANEL_WIDTH_KEY), null);
  assert.equal(window.localStorage.getItem(FIXED_HEADER_KEY), null);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Automatic").checked, true);
  assert.equal(screen.getByLabelText<HTMLInputElement>("Fixed lesson header").checked, true);
  // The panel falls back to the viewport default (460px at 1366px wide).
  assert.equal(screen.getByLabelText<HTMLInputElement>("Commentary panel width").value, "460");
});

test("Escape closes the popover and returns focus to the trigger", () => {
  renderControls();
  const button = openControls();
  const dialog = screen.getByRole("dialog");
  assert.ok(dialog.contains(document.activeElement), "focus moves into the popover on open");
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
  assert.equal(document.activeElement, button);
});

test("on narrow screens the size sliders are disabled with a hint, without overwriting the stored size", () => {
  window.localStorage.setItem(BOARD_SIZE_KEY, "560");
  setViewportWidth(390);
  renderControls();
  openControls();
  const board = screen.getByLabelText<HTMLInputElement>("Board size");
  const panel = screen.getByLabelText<HTMLInputElement>("Commentary panel width");
  assert.equal(board.disabled, true);
  assert.equal(panel.disabled, true);
  assert.match(board.getAttribute("aria-describedby") ?? "", /narrow-hint/);
  assert.ok(screen.getByText("Board and panel sizes are available on larger screens."));
  // The fixed-header toggle still fits and works on a phone.
  const fixed = screen.getByLabelText<HTMLInputElement>("Fixed lesson header");
  assert.equal(fixed.disabled, false);
  fireEvent.click(fixed);
  assert.equal(window.localStorage.getItem(FIXED_HEADER_KEY), "0");
  // The preferred desktop board size survives the narrow layout untouched.
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), "560");
});

test("resizing reclamps the shown board size but keeps the stored preference", () => {
  window.localStorage.setItem(BOARD_SIZE_KEY, "700");
  renderControls();
  openControls();
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  assert.equal(slider.value, "700");
  setViewportWidth(1024);
  fireEvent.resize(window);
  // 1024 - 420px panel - 64px gutters/divider = 540px of board space.
  assert.equal(slider.max, "540");
  assert.equal(slider.value, "540");
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), "700");
});

// SIG-1787: with the sidebar expanded at `xl`, its column width comes out
// of the board slider's budget (1366 − 460 panel − 64 gutters − 228 sidebar).
test("an expanded sidebar shrinks the board slider maximum at 1366px", () => {
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "460");
  renderControls({ onToggleSidebar: () => {} });
  openControls();
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  assert.equal(slider.max, "614");
  cleanup();

  renderControls({ onToggleSidebar: () => {}, sidebarCollapsed: true });
  openControls();
  assert.equal(screen.getByLabelText<HTMLInputElement>("Board size").max, "780");
});

test("reset restores desktop sidebar preferences even after resizing to drawer width", () => {
  let resets = 0;
  render(
    <LessonDisplayControls
      locale="en"
      sidebarCollapsed
      onToggleSidebar={() => {}}
      onResetSidebar={() => {
        resets += 1;
      }}
    />,
  );
  openControls();
  setViewportWidth(1024);
  fireEvent.resize(window);
  assert.equal(screen.queryByLabelText("Expand chapter sidebar"), null);
  fireEvent.click(screen.getByRole("button", { name: "Reset display settings" }));
  assert.equal(resets, 1);
});

test("the sidebar toggle row only appears when a parent supplies the handler (SIG-1787 seam)", () => {
  renderControls();
  openControls();
  assert.equal(screen.queryByText("Collapse chapter sidebar"), null);
  assert.equal(screen.queryByText("Expand chapter sidebar"), null);
  cleanup();

  let toggles = 0;
  renderControls({ onToggleSidebar: () => toggles++ });
  openControls();
  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Collapse chapter sidebar"));
  assert.equal(toggles, 1);
  cleanup();

  renderControls({ onToggleSidebar: () => toggles++, sidebarCollapsed: true });
  openControls();
  assert.ok(screen.getByLabelText("Expand chapter sidebar"));
});

test("sidebar controls follow the desktop column breakpoint", () => {
  setViewportWidth(1024);
  renderControls({ onToggleSidebar: () => {} });
  openControls();
  assert.equal(screen.queryByLabelText("Collapse chapter sidebar"), null);
  setViewportWidth(1280);
  fireEvent.resize(window);
  assert.ok(screen.getByLabelText("Collapse chapter sidebar"));
});

function SessionProbe() {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount((value) => value + 1)}>
      session:{count}
    </button>
  );
}

test("changing display settings previews live in StudyLayout without resetting surrounding state", () => {
  render(
    <>
      <LessonDisplayControls locale="en" />
      <SessionProbe />
      <StudyLayout
        locale="en"
        board={<div data-testid="board" />}
        videoUrl={undefined}
        videoTitle="Chapter"
      >
        <p>Body</p>
      </StudyLayout>
    </>,
  );
  fireEvent.click(screen.getByRole("button", { name: "session:0" }));
  fireEvent.click(screen.getByRole("button", { name: "session:1" }));
  openControls();
  fireEvent.click(screen.getByLabelText<HTMLInputElement>("Automatic"));
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  fireEvent.change(slider, { target: { value: "560" } });
  const layout = document.querySelector("section")?.parentElement as HTMLElement;
  assert.ok(layout);
  assert.equal(layout.style.getPropertyValue("--study-board-size"), "560px");
  // The sibling session state was not reset by the display change.
  assert.ok(screen.getByRole("button", { name: "session:2" }));
});

test("panel width follows the grid cap and recovers the desktop preference", () => {
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "620");
  setViewportWidth(1024);
  renderControls();
  openControls();
  const panel = screen.getByLabelText<HTMLInputElement>("Commentary panel width");
  assert.equal(panel.value, "460");
  assert.equal(panel.max, "460");
  assert.equal(panel.getAttribute("aria-valuetext"), "460 px");
  setViewportWidth(1500);
  fireEvent.resize(window);
  assert.equal(panel.value, "620");
});

test("dialog keys stay local and backdrop dismissal restores focus", () => {
  const { container } = renderControls();
  const button = openControls();
  const keys: string[] = [];
  const onKey = (event: KeyboardEvent) => keys.push(event.key);
  window.addEventListener("keydown", onKey);
  try {
    fireEvent.keyDown(screen.getByLabelText("Commentary panel width"), { key: "ArrowLeft" });
    fireEvent.keyDown(screen.getByLabelText("Fixed lesson header"), { key: "?" });
    assert.deepEqual(keys, []);
    fireEvent.click(container.querySelector('button[aria-hidden="true"]')!);
    assert.equal(document.activeElement, button);
  } finally {
    window.removeEventListener("keydown", onKey);
  }
});

test("a failed write overrides a stale readable preference until reset", () => {
  window.localStorage.setItem(BOARD_SIZE_KEY, "500");
  renderControls();
  openControls();
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  const storage = window.localStorage;
  const original = Object.getOwnPropertyDescriptor(window, "localStorage")!;
  try {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      value: {
        getItem: (key: string) => storage.getItem(key),
        setItem: () => { throw new Error("quota"); },
      },
    });
    fireEvent.change(slider, { target: { value: "600" } });
    assert.equal(slider.value, "600");
    assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), "500");
    storage.setItem(BOARD_SIZE_KEY, "540");
    fireEvent(window, new window.StorageEvent("storage", { key: BOARD_SIZE_KEY, newValue: "540" }));
    assert.equal(slider.value, "540", "a newer write from another tab supersedes the failed write");
  } finally {
    Object.defineProperty(window, "localStorage", original);
    fireEvent.click(screen.getByLabelText("Automatic"));
  }
});

test("the last confirmed display choice survives temporary read failures", () => {
  renderControls();
  openControls();
  fireEvent.click(screen.getByLabelText("Automatic"));
  const slider = screen.getByLabelText<HTMLInputElement>("Board size");
  fireEvent.change(slider, { target: { value: "580" } });
  assert.equal(window.localStorage.getItem(BOARD_SIZE_KEY), "580");
  const original = Object.getOwnPropertyDescriptor(window, "localStorage")!;
  try {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get() { throw new Error("storage blocked"); },
    });
    setViewportWidth(1500);
    fireEvent.resize(window);
    assert.equal(slider.value, "580");
  } finally {
    Object.defineProperty(window, "localStorage", original);
  }
});
