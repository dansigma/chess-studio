// SIG-1640: one due move on the board: opponent move first, first attempt decides.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Course, VariationProgress } from "../types.ts";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => cleanup());

const { ReviewMove } = await import("./ReviewMove.tsx");
const { dueMoveQueue } = await import("../review-queue.ts");
const { prepareCourseMoves, projectMoveProgress } = await import("../move-progress.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { LESSON_SETTINGS_DEFAULTS } = await import("./lesson-settings.ts");

const withSettings = (patch: Partial<typeof LESSON_SETTINGS_DEFAULTS>) => ({
  ...LESSON_SETTINGS_DEFAULTS,
  ...patch,
});

beforeEach(() => {
  act(() => {
    useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en", moveSound: false } });
  });
});

const NOW = new Date("2026-12-03T10:00:00Z");

function courseWith(pgn: string, color: "white" | "black"): Course {
  return {
    id: "course",
    slug: "review-move",
    title: "Review move",
    summary: "",
    color,
    theme: "openings",
    chapters: [{ id: "c1", title: "Chapter 1", variations: [{ id: "v1", title: "Main", pgn }] }],
    status: "published",
    accessTier: "free",
    priceCents: null,
    level: "beginner",
    language: "en",
    eloMin: null,
    eloMax: null,
    durationMinutes: null,
  };
}

/** Every student move of the line is due; returns the queue for the course. */
function dueItems(course: Course) {
  const data = prepareCourseMoves(course, {});
  for (const key of Object.values(data.lines).flat()) {
    data.moves[key] = { reviewLevel: 1, reviewDueAt: "2026-12-01T00:00:00Z", lastReviewedAt: null, mistakeCount: 0 };
  }
  const progress: Record<string, VariationProgress> = projectMoveProgress({}, data, course.id);
  return dueMoveQueue(course, progress, NOW).map((move) => ({ move, retry: false }));
}

type ReviewSettings = Parameters<typeof ReviewMove>[0]["settings"];

function setup(
  course: Course,
  index: number,
  locale: "en" | "pt-br" = "en",
  settings?: ReviewSettings,
  settingsOpen?: boolean,
) {
  const answers: boolean[] = [];
  const view = render(
    <ReviewMove
      locale={locale}
      course={course}
      item={dueItems(course)[index]}
      onAnswer={(correct) => answers.push(correct)}
      settings={settings}
      settingsOpen={settingsOpen}
    />,
  );
  const click = (square: string) => {
    const element = view.container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  return { answers, click, container: view.container };
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

const realMatchMedia = window.matchMedia;

/** Touch device: coarse primary pointer (SIG-1753). */
function stubCoarseMatchMedia(): void {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({
      matches: query.includes("pointer: coarse"),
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

function restoreMatchMedia(): void {
  Object.defineProperty(window, "matchMedia", { configurable: true, writable: true, value: realMatchMedia });
}

test("the opponent's last move is played, then a right move answers true with no text", async () => {
  const { answers, click, container } = setup(courseWith("1. e4 e5 2. Nf3 Nc6 *", "white"), 1);
  // Nothing but the board: no hint button, no prompt, no arrows.
  assert.equal(screen.queryByRole("button", { name: "Hint" }), null);
  assert.equal(container.querySelector("svg line, [data-arrow]"), null);
  await wait(650);
  click("g1");
  click("f3");
  assert.equal(screen.queryByRole("alert"), null);
  await waitFor(() => assert.deepEqual(answers, [true]), { timeout: 3000 });
});

test("SIG-1701: waiting shows the sua vez card (side to move, instruction, line + chapter, F hint)", async () => {
  const { answers, click, container } = setup(courseWith("1. e4 e5 2. Nf3 Nc6 *", "black"), 0);
  // Black to move, asked after White's e4: the opponent phase ends, then the card waits.
  await wait(650);
  const card = container.querySelector("[data-review-waiting]");
  assert.ok(card, "waiting card renders");
  assert.equal(card?.getAttribute("data-review-waiting-side"), "black");
  assert.match(card?.textContent ?? "", /Black/);
  assert.match(card?.textContent ?? "", /Your turn/);
  assert.match(card?.textContent ?? "", /Find the course move\./);
  assert.match(card?.textContent ?? "", /Chapter 1 · Main/);
  assert.match(card?.textContent ?? "", /to flip the board/);
  assert.ok([...card!.querySelectorAll("kbd")].some((kbd) => kbd.textContent === "F"), "F key hinted");

  // F flips the board (lesson shortcut) without answering the move.
  fireEvent.keyDown(window, { key: "f" });
  assert.deepEqual(answers, []);
  click("e7");
  click("e5");
  await waitFor(() => assert.deepEqual(answers, [true]), { timeout: 3000 });
});

test("SIG-1753: on a coarse (touch) pointer the waiting card hides the F-to-flip keyboard hint", async () => {
  stubCoarseMatchMedia();
  try {
    const { container } = setup(courseWith("1. e4 e5 2. Nf3 Nc6 *", "black"), 0);
    await wait(650);
    const card = container.querySelector("[data-review-waiting]");
    assert.ok(card, "waiting card still renders on touch");
    assert.match(card?.textContent ?? "", /Your turn/);
    assert.doesNotMatch(card?.textContent ?? "", /to flip the board/);
    assert.equal([...card!.querySelectorAll("kbd")].some((kbd) => kbd.textContent === "F"), false, "no F key hinted");
    // The flip button itself stays (it is the touch way to flip), but its
    // title no longer advertises the keyboard shortcut.
    const flipButton = screen.getByRole("button", { name: "Flip board" });
    assert.equal(flipButton.getAttribute("title"), "Flip board");
  } finally {
    restoreMatchMedia();
  }
});

test("a wrong move pauses with the arrow and author comment until Continue, without auto-advancing", async () => {
  const { answers, click, container } = setup(
    courseWith("1. e4 e5 2. Nf3 {Develops and attacks e5.} Nc6 *", "white"),
    1,
  );
  await wait(650);
  // Before the mistake: no arrow, no author comment, no Continue button.
  assert.equal(container.querySelector('[id*="-arrowhead-"]'), null);
  assert.equal(screen.queryByText("Develops and attacks e5."), null);
  assert.equal(screen.queryByRole("button", { name: "Continue" }), null);

  click("b1");
  click("c3");
  assert.equal(screen.getByRole("alert").textContent, "Nc3 is not the correct move. Nf3 is the correct move. This position will come back.");
  assert.equal(container.querySelector("[data-review-reveal-comment]")?.textContent, "Develops and attacks e5.");
  // The board stays on the position of the mistake (knight still on g1) with the expected-move arrow.
  assert.ok(container.querySelector('[data-square="g1"] [data-piece]'));
  assert.equal(container.querySelector('[data-square="f3"] [data-piece]'), null);
  assert.ok(container.querySelector('[id*="-arrowhead-"][id$="-g1-f3"]'));

  // Focus moves to Continue; waiting does not auto-advance.
  const continueButton = screen.getByRole("button", { name: "Continue" });
  assert.equal(document.activeElement, continueButton);
  await wait(150);
  assert.deepEqual(answers, []);

  fireEvent.click(continueButton);
  assert.deepEqual(answers, [false]);
});

// SIG-1758: Review feedback shares the lesson quiz string, so pt-BR names
// the played/correct moves with Portuguese letters (English covered above).
test("SIG-1758: a wrong move in pt-BR names Cc3/Cf3 in the feedback", async () => {
  const { answers, click } = setup(
    courseWith("1. e4 e5 2. Nf3 {Develops and attacks e5.} Nc6 *", "white"),
    1,
    "pt-br",
  );
  await wait(650);
  click("b1");
  click("c3");
  assert.equal(
    screen.getByRole("alert").textContent,
    "Cc3 não é o lance correto. Cf3 é o lance correto. Esta posição vai voltar.",
  );
  fireEvent.click(screen.getByRole("button", { name: "Continuar" }));
  assert.deepEqual(answers, [false]);
});

test("Enter or Space continues after a mistake in Review without double-firing or hijacking inputs", async () => {
  const { answers, click } = setup(courseWith("1. e4 e5 *", "white"), 0);
  click("d2");
  click("d4");
  const continueButton = screen.getByRole("button", { name: "Continue" });
  assert.equal(document.activeElement, continueButton);

  // Focusing an input keeps Enter/Space out of the shortcut handler.
  const input = document.createElement("input");
  document.body.appendChild(input);
  input.focus();
  fireEvent.keyDown(input, { key: "Enter", bubbles: true });
  assert.deepEqual(answers, []);
  input.remove();

  // Pressing Enter when focus is on body continues once.
  document.body.focus();
  fireEvent.keyDown(window, { key: "Enter" });
  fireEvent.keyDown(window, { key: " " });
  assert.deepEqual(answers, [false]);
});

test("an accepted alternative is a soft fail: a notice, no answer, and the right move still counts", async () => {
  const { answers, click } = setup(courseWith("1. e4 (1. d4) 1... e5 *", "white"), 0);
  click("d2");
  click("d4");
  assert.equal(screen.getByRole("alert").textContent, "Good move, but this course recommends another one. Try again.");
  await wait(100);
  assert.deepEqual(answers, []);
  click("e2");
  click("e4");
  await waitFor(() => assert.deepEqual(answers, [true]), { timeout: 3000 });
});

test("a black student's move is asked after the opponent's first move", async () => {
  const { answers, click } = setup(courseWith("1. e4 e5 2. Nf3 *", "black"), 0);
  await wait(650);
  click("e7");
  click("e5");
  await waitFor(() => assert.deepEqual(answers, [true]), { timeout: 3000 });
});

// SIG-1718: sideline commentary at the asked position reads after the
// answer (missed pause), never while the question is open.
test("sideline commentary shows after a missed answer, not while waiting", async () => {
  const { answers, click, container } = setup(
    courseWith("1. e4 e5 2. Nf3 (2. Bc4 {Italian sideline note.}) Nc6 *", "white"),
    1,
  );
  await wait(650);
  assert.equal(screen.queryByText(/Italian sideline note\./), null);
  click("b1");
  click("c3");
  assert.ok(screen.getByText(/Italian sideline note\./));
  assert.ok(container.querySelector("[data-lesson-sidelines]"));
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  assert.deepEqual(answers, [false]);
});

// SIG-1792: immediate retry stays on the position without naming the
// answer; only the spent attempt limit reveals it (arrow + comment), and
// Continue then grades the first miss as false.
test("SIG-1792: immediate retry defers the reveal until the attempt limit", async () => {
  const { answers, click, container } = setup(
    courseWith("1. e4 e5 2. Nf3 {Develops and attacks e5.} Nc6 *", "white"),
    1,
    "en",
    withSettings({ immediateRetry: true, maxAttempts: 2 }),
  );
  await wait(650);
  click("b1");
  click("c3");
  assert.equal(screen.getByRole("alert").textContent, "That is not the correct move. Try again.");
  assert.equal(container.querySelector('[id*="-arrowhead-"]'), null);
  assert.equal(screen.queryByText("Develops and attacks e5."), null);
  assert.equal(screen.queryByRole("button", { name: "Continue" }), null);
  assert.deepEqual(answers, []);

  click("b1");
  click("c3");
  assert.equal(
    screen.getByRole("alert").textContent,
    "Nc3 is not the correct move. Nf3 is the correct move. This position will come back.",
  );
  assert.ok(container.querySelector('[id*="-arrowhead-"][id$="-g1-f3"]'));
  assert.equal(container.querySelector("[data-review-reveal-comment]")?.textContent, "Develops and attacks e5.");
  fireEvent.click(screen.getByRole("button", { name: "Continue" }));
  assert.deepEqual(answers, [false]);
});

test("SIG-1792: a correct move after immediate retries still grades the first miss false", async () => {
  const { answers, click } = setup(
    courseWith("1. e4 e5 2. Nf3 Nc6 *", "white"),
    1,
    "en",
    withSettings({ immediateRetry: true, maxAttempts: 3 }),
  );
  await wait(650);
  click("b1");
  click("c3");
  assert.deepEqual(answers, []);
  click("g1");
  click("f3");
  await waitFor(() => assert.deepEqual(answers, [false]), { timeout: 3000 });
});

test("SIG-1792: hiding legal-move dots keeps click-to-move working", async () => {
  const { answers, click, container } = setup(
    courseWith("1. e4 e5 2. Nf3 Nc6 *", "white"),
    1,
    "en",
    withSettings({ highlightLegalMoves: false }),
  );
  await wait(650);
  click("g1");
  const destSquare = container.querySelector('[data-square="f3"]');
  assert.ok(destSquare);
  assert.doesNotMatch(destSquare.outerHTML, /radial-gradient/);
  // The destination was not lost: clicking it still plays the move.
  click("f3");
  await waitFor(() => assert.deepEqual(answers, [true]), { timeout: 3000 });
});

test("SIG-1792: guided key move while reviewing shows the arrow while waiting", async () => {
  const guided = setup(
    courseWith("1. e4 e5 2. Nf3 Nc6 *", "white"),
    1,
    "en",
    withSettings({ guidedWhileReviewing: true }),
  );
  await wait(650);
  assert.ok(guided.container.querySelector('[id*="-arrowhead-"][id$="-g1-f3"]'));
  guided.click("g1");
  guided.click("f3");
  await waitFor(() => assert.deepEqual(guided.answers, [true]), { timeout: 3000 });
});

test("SIG-1792: the lesson settings modal pauses the opponent timer behind it", async () => {
  const { answers, container } = setup(
    courseWith("1. e4 e5 2. Nf3 Nc6 *", "white"),
    1,
    "en",
    withSettings({}),
    true,
  );
  await wait(650);
  // Still in the opponent phase behind the modal: no waiting card yet.
  assert.equal(container.querySelector("[data-review-waiting]"), null);
  assert.deepEqual(answers, []);
});

test("SIG-1646: Play from here appears only after the move is answered", async () => {
  const { answers, click } = setup(courseWith("1. e4 e5 2. Nf3 Nc6 *", "white"), 1);
  await wait(650);
  assert.equal(screen.queryByRole("button", { name: /play from this position/i }), null);
  click("g1");
  click("f3");
  assert.ok(screen.getByRole("button", { name: /play from this position/i }));
  await waitFor(() => assert.deepEqual(answers, [true]), { timeout: 3000 });
});
