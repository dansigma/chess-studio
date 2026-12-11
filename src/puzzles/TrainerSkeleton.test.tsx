// SIG-1779: the trainer skeleton shown while an exercise loads — final
// board/panel geometry, one polite status with one h1, motion-safe pulse
// placeholders, and the slow-load note after 3s.
import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render, screen } from "@testing-library/react";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { TRAINER_SKELETON_SLOW_LOADING_MS, TrainerSkeleton } from "./TrainerSkeleton";

before(() => setupDom());
afterEach(() => {
  cleanup();
  mock.timers.reset();
  act(() => {
    usePreferencesStore.setState({ locale: "pt-br", localeExplicit: false });
  });
});
after(() => teardownDom());

test("renders the skeleton grid, board and panel placeholders with one status and one sr-only h1", () => {
  render(<TrainerSkeleton locale="en" boardTheme="brown" />);

  const statuses = screen.getAllByRole("status");
  assert.equal(statuses.length, 1, "exactly one polite loading status");
  const main = statuses[0]!;
  assert.equal(main.tagName, "MAIN");
  assert.equal(main.id, "main-content");
  assert.match(main.className, /lg:\[container-type:size\]/);

  const grid = screen.getByTestId("trainer-skeleton").querySelector(".grid");
  assert.ok(grid, "the ready-branch grid wrapper is present");
  assert.match(grid!.className, /lg:grid-cols-\[var\(--board\)_24rem\]/);
  assert.match(grid!.className, /lg:\[--board:min\(100cqh,calc\(100cqw_-_25\.5rem\),880px\)\]/);

  const board = screen.getByTestId("trainer-skeleton-board");
  assert.match(board.className, /\[container-type:size\]/);
  const frame = board.firstElementChild!;
  assert.match(frame.className, /size-\[min\(100cqw,100cqh,520px\)\]/);
  assert.match(frame.className, /lg:size-\[min\(100cqw,100cqh\)\]/);
  assert.equal(screen.getAllByTestId("trainer-skeleton-square").length, 64, "8x8 checkerboard");

  const panel = screen.getByTestId("trainer-skeleton-panel");
  assert.equal(panel.tagName, "SECTION");
  assert.match(panel.className, /max-h-\[min\(48dvh,420px\)\]/);
  assert.match(panel.className, /lg:h-full/);
  assert.match(panel.className, /bg-studio-chrome/);

  const h1s = screen.getAllByRole("heading", { level: 1 });
  assert.equal(h1s.length, 1, "exactly one h1");
  assert.match(h1s[0]!.className, /sr-only/);
  assert.equal(h1s[0]!.textContent, "Puzzles");

  // The loading text stays in the DOM for screen readers / existing queries.
  assert.ok(screen.getByText("Loading puzzle…"));
});

test("placeholder blocks pulse only under motion-safe (reduced motion respected)", () => {
  const { container } = render(<TrainerSkeleton locale="en" />);
  const elements = Array.from(container.querySelectorAll("*"));
  const pulsing = elements.filter((el) => el.classList.contains("motion-safe:animate-pulse"));
  assert.ok(pulsing.length > 0, "panel placeholders use motion-safe:animate-pulse");
  const bare = elements.filter((el) => el.classList.contains("animate-pulse"));
  assert.equal(bare.length, 0, "no bare animate-pulse anywhere (prefers-reduced-motion respected)");
});

test("checkerboard uses boardTheme colours when provided and neutral colours when omitted", () => {
  const { unmount } = render(<TrainerSkeleton locale="en" boardTheme="brown" />);
  const brownSquares = screen.getAllByTestId("trainer-skeleton-square");
  const brownLight = brownSquares[0]!.style.backgroundColor;
  const brownDark = brownSquares[1]!.style.backgroundColor;
  assert.ok(brownLight, "light square has a background");
  assert.ok(brownDark, "dark square has a background");
  assert.notEqual(brownLight, brownDark, "checkerboard alternates");
  // Diagonal neighbour (row 2, col 2) matches the first square's colour.
  assert.equal(brownSquares[9]!.style.backgroundColor, brownLight);
  unmount();

  render(<TrainerSkeleton locale="en" />);
  const neutralSquares = screen.getAllByTestId("trainer-skeleton-square");
  assert.equal(neutralSquares.length, 64);
  const neutralLight = neutralSquares[0]!.style.backgroundColor;
  const neutralDark = neutralSquares[1]!.style.backgroundColor;
  assert.ok(neutralLight && neutralDark, "neutral fallback still paints squares");
  assert.notEqual(neutralLight, brownLight, "omitted theme does not reuse the brown theme");
  assert.notEqual(neutralDark, brownDark);
});

test("slow-load note appears only after 3000ms, in EN and PT-BR, and the timer is cleaned up on unmount", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const { unmount } = render(<TrainerSkeleton locale="en" boardTheme="studio" />);
  const slowNote = screen.getByTestId("trainer-skeleton-slow-note");
  assert.match(slowNote.className, /\bmin-h-4\b/, "reserves a line so revealing the note does not shift layout");
  assert.equal(slowNote.textContent, "");
  assert.equal(screen.queryByText("Still loading…"), null);

  act(() => {
    mock.timers.tick(TRAINER_SKELETON_SLOW_LOADING_MS - 1);
  });
  assert.equal(screen.queryByText("Still loading…"), null, "not shown before 3s");

  act(() => {
    mock.timers.tick(1);
  });
  assert.equal(slowNote.textContent, "Still loading…", "shown at 3s");
  unmount();

  // Unmount before the timer fires: the effect cleanup must call clearTimeout.
  const clearSpy = mock.method(globalThis, "clearTimeout");
  try {
    const second = render(<TrainerSkeleton locale="en" />);
    const callsBefore = clearSpy.mock.callCount();
    second.unmount();
    assert.ok(clearSpy.mock.callCount() > callsBefore, "clearTimeout called on unmount");
  } finally {
    clearSpy.mock.restore();
  }

  render(<TrainerSkeleton locale="pt-br" />);
  assert.ok(screen.getByText("Carregando exercício…"));
  act(() => {
    mock.timers.tick(TRAINER_SKELETON_SLOW_LOADING_MS);
  });
  assert.ok(screen.getByText("Ainda carregando…"), "PT-BR slow-load note at 3s");
});

test("without a locale prop it reads the locale from the preferences store", () => {
  act(() => {
    usePreferencesStore.setState({ locale: "en", localeExplicit: false });
  });
  render(<TrainerSkeleton />);
  assert.ok(screen.getByText("Loading puzzle…"));
  assert.equal(screen.getAllByRole("heading", { level: 1 })[0]!.textContent, "Puzzles");
});
