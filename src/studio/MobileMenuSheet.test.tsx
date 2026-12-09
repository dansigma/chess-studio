// SIG-1753: the mobile sheet is shorter on touch — the priority actions
// (share, copy FEN, flip, new board, import) come first, no keyboard
// shortcut hints render on coarse pointers, and board themes / piece sets
// start collapsed behind expandable group rows instead of listing every
// theme and set inline.
import assert from "node:assert/strict";
import { useState } from "react";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

mock.module("next/navigation", {
  namedExports: { useRouter: () => ({ push() {} }), usePathname: () => "/studio" },
});

const { MobileMenuSheet } = await import("./MobileMenuSheet.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { BOARD_THEME_IDS } = await import("@/src/chess/board-themes.ts");
const { PIECE_SET_IDS } = await import("@/src/chess/piece-sets.tsx");

const realMatchMedia = window.matchMedia;

/** Touch phone: coarse pointer at a narrow (mobile) width. */
function stubTouchMatchMedia(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("pointer: coarse") || query.includes("max-width"),
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }),
  });
}

function Harness({
  onClose,
  onOpenPgn,
  onShare,
}: {
  onClose: () => void;
  onOpenPgn?: () => void;
  onShare?: (url: string, copied: boolean) => void;
}) {
  const [sheetOpen, setSheetOpen] = useState(true);
  return sheetOpen ? (
    <MobileMenuSheet
      onOpenPgn={onOpenPgn ?? (() => {})}
      onShare={onShare ?? (() => {})}
      onOpenSettings={() => {}}
      onClose={() => {
        onClose();
        setSheetOpen(false);
      }}
    />
  ) : null;
}

function menuItemLabels(menu: HTMLElement): string[] {
  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent?.trim() ?? "");
}

before(() => setupDom());
after(async () => {
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: realMatchMedia });
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  stubTouchMatchMedia();
  act(() => {
    useStudioStore.setState({
      user: null,
      settings: { ...DEFAULT_SETTINGS, locale: "en" },
    });
  });
});

test("SIG-1753: priority actions come first, exactly once, with no shortcut hints on touch", () => {
  render(<Harness onClose={() => {}} />);
  const menu = screen.getByRole("menu");
  const labels = menuItemLabels(menu);

  assert.deepEqual(labels.slice(0, 5), [
    "Share board…",
    "Copy FEN",
    "Flip board",
    "New empty board",
    "Open PGN…",
  ]);

  // Each priority action appears once (priority row only, not again in the
  // File/View sections below).
  for (const label of labels.slice(0, 5)) {
    assert.equal(labels.filter((entry) => entry === label).length, 1, label);
  }

  // No keyboard shortcut text anywhere in the sheet on a touch device.
  const text = menu.textContent ?? "";
  for (const hint of ["Ctrl+N", "Ctrl+O", "Ctrl+S", "Ctrl+Shift+S", "Ctrl+P", "Ctrl+V", "Alt+Shift+W", "Ctrl+Z", "Ctrl+Y", "Ctrl+F", "Ctrl+Shift+L"]) {
    assert.ok(!text.includes(hint), `no ${hint} hint`);
  }
  assert.doesNotMatch(text, /(^|\s)Del($|\s)/);
});

test("SIG-1753: board themes start collapsed and expand inline; choosing one applies and closes", () => {
  let closed = 0;
  render(<Harness onClose={() => { closed += 1; }} />);
  const menu = screen.getByRole("menu");

  // Collapsed by default: not one of the 10 themes is listed yet.
  assert.equal(within(menu).queryByRole("menuitemcheckbox", { name: "Grey" }), null);
  const themeGroup = within(menu).getByRole("menuitem", { name: "Board theme" });
  assert.equal(themeGroup.getAttribute("aria-expanded"), "false");

  fireEvent.click(themeGroup);
  assert.equal(within(menu).getByRole("menuitem", { name: "Board theme" }).getAttribute("aria-expanded"), "true");
  assert.equal(within(menu).getAllByRole("menuitemcheckbox").filter((item) => BOARD_THEMES_LABELS.has(item.textContent?.trim() ?? "")).length, BOARD_THEME_IDS.length);

  fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Grey" }));
  assert.equal(useStudioStore.getState().settings.boardTheme, "grey");
  assert.equal(closed, 1);
});

test("SIG-1753: piece sets start collapsed and expand inline; choosing one applies and closes", () => {
  let closed = 0;
  render(<Harness onClose={() => { closed += 1; }} />);
  const menu = screen.getByRole("menu");

  assert.equal(within(menu).queryByRole("menuitemcheckbox", { name: "Merida" }), null);
  fireEvent.click(within(menu).getByRole("menuitem", { name: "Piece set" }));
  assert.equal(within(menu).getAllByRole("menuitemcheckbox").filter((item) => PIECE_SET_LABELS.has(item.textContent?.trim() ?? "")).length, PIECE_SET_IDS.length);

  fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Merida" }));
  assert.equal(useStudioStore.getState().settings.pieceSet, "merida");
  assert.equal(closed, 1);
});

test("SIG-1753: Copy FEN priority row copies the current FEN and closes the sheet", async () => {
  const writes: string[] = [];
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async (text: string) => { writes.push(text); }, readText: async () => "" },
  });
  let closed = 0;
  render(<Harness onClose={() => { closed += 1; }} />);
  fireEvent.click(screen.getByRole("menuitem", { name: "Copy FEN" }));
  assert.equal(closed, 1);
  await waitFor(() => assert.equal(useStudioStore.getState().statusMessage, "FEN copied to clipboard"));
  assert.deepEqual(writes, ["rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]);
});

test("SIG-1753: Share priority row hands the share URL to onShare and closes the sheet", async () => {
  // happy-dom's default origin is "null", which `new URL` rejects; a real
  // page origin is all shareActiveBoard needs to build the link.
  try {
    Object.defineProperty(window.location, "origin", { configurable: true, get: () => "http://localhost:3000" });
  } catch {
    // Location may refuse the shadow in some happy-dom versions; the
    // assertion below then fails loudly instead of passing vacuously.
  }
  Object.defineProperty(navigator, "clipboard", {
    configurable: true,
    value: { writeText: async () => {}, readText: async () => "" },
  });
  const shares: Array<[string, boolean]> = [];
  let closed = 0;
  render(
    <Harness
      onClose={() => { closed += 1; }}
      onShare={(url, copied) => { shares.push([url, copied]); }}
    />,
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Share board…" }));
  assert.equal(closed, 1);
  await waitFor(() => assert.equal(shares.length, 1));
  assert.match(shares[0]![0], /\/studio\?fen=rnbqkbnr%2Fpppppppp/);
  assert.equal(shares[0]![1], true);
});

test("SIG-1753: the import (Open PGN) priority row opens PGN and closes the sheet", () => {
  let opened = 0;
  let closed = 0;
  render(
    <Harness
      onClose={() => { closed += 1; }}
      onOpenPgn={() => { opened += 1; }}
    />,
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Open PGN…" }));
  assert.equal(opened, 1);
  assert.equal(closed, 1);
});

const BOARD_THEMES_LABELS = new Set(["Studio", "Grey", "Brown", "Green", "Blue", "Purple", "Newspaper", "Wood", "Grass", "Ice"]);
const PIECE_SET_LABELS = new Set([
  "Classic",
  "Cburnett",
  "Merida",
  "Alpha",
  "California",
  "Cardinal",
  "Companion",
  "Fantasy",
  "Spatial",
  "Staunty",
  "Letter",
  "Shapes",
]);
