import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { MoveResult } from "./move-progress.ts";
import type { Course, VariationProgress } from "./types.ts";

let recordEnrollmentCalls = 0;
let saveProgressCalls = 0;
let moveResult: MoveResult | undefined;
let savedProgress: Record<string, VariationProgress> = {};
// SIG-1714: lets a test render the pre-progress (server) branch.
let progressReady = true;
// SIG-1721: lets a test render as a guest (no account, no invite signed in).
let signedInUser = true;

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    useSearchParams: () => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search),
    usePathname: () => "/admin/courses/11111111-1111-4111-8111-111111111111/preview/v1",
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
      // SIG-1700: community loaders (comments, missed moves, leaderboard).
      rpc: async () => ({ data: [], error: null }),
      from: () => ({
        select: () => ({
          // SIG-1714: a locked-seeded premium lesson still fetches client-side.
          eq: () => ({
            maybeSingle: async () => ({ data: null, error: null }),
          }),
          maybeSingle: async () => ({ data: null, error: null }),
        }),
      }),
    }),
  },
});

mock.module("@/src/courses/publish.ts", {
  namedExports: {
    currentUserRole: async () => "admin",
  },
});

mock.module("@/app/admin/courses/actions.ts", {
  namedExports: {
    reviewQueueCountAction: async () => ({ ok: true as const, data: { count: 0 } }),
  },
});

mock.module("@/src/courses/use-courses.ts", {
  namedExports: {
    useCourseData: () => ({
      progress: savedProgress,
      admin: true,
      isAdmin: true,
      ready: progressReady,
      signedIn: signedInUser,
      userId: signedInUser ? "admin-1" : null,
      source: "account" as const,
      refreshProgress: () => {},
    }),
  },
});

mock.module("@/src/courses/enrollment.ts", {
  namedExports: {
    checkCourseAccess: async () => true,
    recordEnrollment: async () => {
      recordEnrollmentCalls += 1;
    },
    recordCompletion: async () => {},
    shouldRecordCompletion: () => false,
    resetEnrollmentSession: () => {},
  },
});

const realStore = await import("./store.ts");
mock.module("@/src/courses/store.ts", {
  namedExports: {
    ...realStore,
    saveVariationProgress: async (...args: Parameters<typeof realStore.saveVariationProgress>) => {
      moveResult = args[3];
      saveProgressCalls += 1;
      return null;
    },
  },
});

const { LessonView } = await import("./LessonView.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

// Playing as Black with 1. e4 as the sole move makes Forward advance straight to the summary.
const COURSE: Course = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "sicilian-review",
  title: "Sicilian Defense",
  summary: "",
  theme: "openings",
  color: "black",
  status: "in_review",
  accessTier: "free",
  priceCents: null,
  level: "beginner",
  eloMin: null,
  eloMax: null,
  language: "en",
  durationMinutes: null,
  builtin: false,
  contentLoaded: true,
  chapters: [
    {
      id: "ch1",
      title: "Open Sicilian",
      variations: [
        { id: "v1", title: "Line One", pgn: "1. e4 *" },
        { id: "v2", title: "Line Two", pgn: "1. d4 *" },
      ],
    },
  ],
};

function setTestUrl(path: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    `http://localhost${path}`,
  );
}

before(() => {
  setupDom();
  // SIG-1736: first_lesson_started beacons via navigator.sendBeacon, which
  // happy-dom implements as a fire-and-forget fetch — with this suite's
  // http://localhost URL its rejection is unhandled and fails the file.
  // Stub it to a no-op queue (the reporter unit tests cover the transport).
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: () => true,
  });
});

after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  recordEnrollmentCalls = 0;
  saveProgressCalls = 0;
  moveResult = undefined;
  savedProgress = {};
  progressReady = true;
  signedInUser = true;
  setTestUrl(`/admin/courses/${COURSE.id}/preview/v1`);
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "en", moveSound: false },
    });
  });
});

test("LessonView in preview mode shows banner, rewrites header/next links, and skips enrollment & progress writes", async () => {
  const basePath = `/admin/courses/${COURSE.id}/preview`;
  const { container } = render(
    <LessonView
      course={COURSE}
      variationId="v1"
      previewBasePath={basePath}
      previewQueueHref="/admin/courses"
    />,
  );
  await Promise.resolve();
  await Promise.resolve();

  const banner = container.querySelector("[data-admin-preview-banner]");
  assert.ok(banner, "preview banner should be rendered");
  assert.equal(screen.getByRole("link", { name: "Back to review queue" }).getAttribute("href"), "/admin/courses");

  // Header breadcrumbs & segment links point under previewBasePath.
  assert.equal(screen.getByRole("link", { name: "Sicilian Defense" }).getAttribute("href"), basePath);
  assert.equal(screen.getByRole("link", { name: "Open Sicilian" }).getAttribute("href"), basePath);
  const segmentHrefs = [...container.querySelectorAll("a[data-segment]")].map((a) => a.getAttribute("href"));
  assert.deepEqual(segmentHrefs, [`${basePath}/v1`, `${basePath}/v2`]);

  // Finish Learn and verify the preview enters Train immediately.
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));
  assert.equal(new URLSearchParams(window.location.search).get("modo"), "treinar");
  assert.equal(screen.getByRole("link", { name: "Not now" }).getAttribute("href"), basePath);
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));

  const nextLink = container.querySelector("a[data-lesson-next]");
  assert.equal(nextLink?.getAttribute("href"), `${basePath}/v2`);
  // SIG-1721: signed-in students get no guest sign-up invite in the summary.
  assert.equal(screen.queryByText(/Create a free account/), null);

  assert.equal(recordEnrollmentCalls, 0);
  assert.equal(saveProgressCalls, 0);
});

test("LessonView in preview mode links the last variation's next button back to the preview course page", async () => {
  const basePath = `/admin/courses/${COURSE.id}/preview`;
  setTestUrl(`${basePath}/v2?modo=treinar`);
  const { container } = render(
    <LessonView
      course={COURSE}
      variationId="v2"
      previewBasePath={basePath}
      previewQueueHref="/admin/courses"
    />,
  );
  await Promise.resolve();

  fireEvent.click(screen.getByRole("button", { name: "Forward" }));
  const nextLink = container.querySelector("a[data-lesson-next]");
  assert.equal(nextLink?.getAttribute("href"), basePath);
  assert.equal(nextLink?.getAttribute("data-course-end"), "true");
  assert.equal(recordEnrollmentCalls, 0);
  assert.equal(saveProgressCalls, 0);
});

test("informational lines ignore train mode and browse without recording progress", () => {
  setTestUrl(`/courses/${COURSE.slug}/v1?modo=treinar`);
  const chapter = COURSE.chapters[0];
  const variation = {
    ...chapter.variations[0],
    kind: "informational" as const,
    pgn: "{Introduction.} 1. e4 {Control the center.} e5",
  };
  const course = { ...COURSE, chapters: [{ ...chapter, variations: [variation] }] };

  const { container } = render(<LessonView course={course} variationId={variation.id} />);
  // SIG-1743 review: the reader is an h-dvh shell — footer from lg up only.
  const readerFooter = screen.getByRole("contentinfo");
  assert.ok(readerFooter.className.includes("hidden"));
  assert.ok(readerFooter.className.includes("lg:flex"));
  assert.equal(container.querySelector("[data-lesson-mode]"), null);
  assert.ok(screen.getAllByText("Introduction.").length > 0);
  assert.ok(container.querySelector('[data-sidebar-line="v1"][aria-current="step"]'));
  fireEvent.click(screen.getByRole("button", { name: "Open chapter list" }));
  fireEvent.keyDown(window, { key: "ArrowRight" });
  assert.equal(container.querySelector("[data-move-step='1'][aria-current='step']"), null);
  fireEvent.keyDown(window, { key: "Escape" });
  fireEvent.keyDown(window, { key: "ArrowRight" });
  assert.equal(container.querySelector("[data-move-step='1'][aria-current='step']")?.textContent, "e4");
  assert.ok(screen.getAllByText("Control the center.").length > 0);
  fireEvent.keyDown(window, { key: "End" });
  assert.equal(container.querySelector("[data-move-step='2'][aria-current='step']")?.textContent, "e5");
  assert.equal(saveProgressCalls, 0);
});

// SIG-1698: the move bar sits under the board (like the Studio's); the panel header keeps the step counter.
test("the lesson move bar sits under the board and the step counter stays in the panel header", () => {
  setTestUrl(`/courses/${COURSE.slug}/v1`);
  const { container } = render(<LessonView course={COURSE} variationId="v1" />);
  // SIG-1743 review: the interactive lesson is an h-dvh shell — footer
  // from lg up only, so phones keep the full board/panel height.
  const lessonFooter = screen.getByRole("contentinfo");
  assert.ok(lessonFooter.className.includes("hidden"));
  assert.ok(lessonFooter.className.includes("lg:flex"));
  const row = container.querySelector("[data-board-controls]");
  const section = container.querySelector("section");
  assert.ok(row && section);
  for (const name of ["Start", "Back", "Forward", "End", "Flip board", "Keyboard shortcuts"]) {
    const button = screen.getByRole("button", { name });
    assert.ok(row.contains(button), `${name} is under the board`);
    assert.equal(section.contains(button), false);
  }
  assert.equal(screen.getByRole<HTMLButtonElement>("button", { name: "Start" }).disabled, true);
  assert.match(section.textContent ?? "", /1 \/ 2/);

  fireEvent.click(screen.getByRole("button", { name: "Keyboard shortcuts" }));
  assert.ok(screen.getByRole("dialog"));
});

// SIG-1699: the lesson header is one line; its secondary actions live in "⋯".
test("the lesson header keeps add to repertoire, play from here and open in Studio in the \u22ef menu", () => {
  setTestUrl(`/courses/${COURSE.slug}/v1`);
  const { container } = render(<LessonView course={COURSE} variationId="v1" />);
  const header = container.querySelector("[data-lesson-header]");
  assert.ok(header);
  for (const name of ["Add line to my repertoire", "Play from here", "Open in Studio"]) {
    assert.equal(screen.queryByRole("button", { name }), null, `${name} is not a header button`);
  }
  const trigger = screen.getByRole("button", { name: "More actions" });
  assert.ok(header.contains(trigger));
  fireEvent.click(trigger);
  const menu = screen.getByRole("menu");
  const items = [...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent);
  for (const name of ["Add line to my repertoire", "Play from here", "Open in Studio", "Keyboard shortcuts"]) {
    assert.ok(items.includes(name), `${name} is in the menu`);
  }
  // SIG-1788: Read Mode leads the menu; the Studio actions follow.
  assert.equal(items[0], "Read Mode");
  assert.deepEqual(items.slice(1, 4), ["Add line to my repertoire", "Play from here", "Open in Studio"]);
  fireEvent.click(screen.getByRole("menuitem", { name: "Add line to my repertoire" }));
  assert.equal(screen.queryByRole("menu"), null);
  assert.ok(screen.getByRole("dialog"));
});

// SIG-1700: the "play the shown move" guidance lives only in the pinned
// block (Learn waiting has no footer control), so the text appears once.
test("the guidance prompt appears exactly once while waiting in Learn", () => {
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    color: "white",
    status: "published",
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: "1. e4 e5 2. Nf3" }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  const guidance = screen.getAllByText("Play the shown move on the board.");
  assert.equal(guidance.length, 1);
  const pinned = container.querySelector("[data-lesson-pinned]");
  assert.ok(pinned?.contains(guidance[0]), "the single prompt sits in the pinned block");
  // No footer wrapper: Learn waiting has no interactive control.
  const section = container.querySelector("section");
  assert.ok(section);
  assert.equal(
    [...section.children].some((child) => child.className.includes("border-t") && child.contains(guidance[0])),
    false,
  );
});

// SIG-1700: community lives in the second tab; the count comes from the
// loaded comments; tab state is session-only React state.
test("the panel tabs switch between the lesson and the discussion", async () => {
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    color: "white",
    status: "published",
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: "1. e4 e5 2. Nf3" }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

  const lessonTab = screen.getByRole("radio", { name: "Lesson" });
  const discussionTab = screen.getByRole("radio", { name: "Discussion (0)" });
  assert.equal(lessonTab.getAttribute("aria-checked"), "true");

  const community = container.querySelector("[data-line-community]");
  assert.ok(community, "community is mounted so its count can load");
  assert.match(community.parentElement?.className ?? "", /hidden/);
  assert.ok(container.querySelector("[data-lesson-pinned]"), "pinned shows on the lesson tab");

  fireEvent.click(discussionTab);
  assert.equal(discussionTab.getAttribute("aria-checked"), "true");
  assert.doesNotMatch(community.parentElement?.className ?? "", /hidden/);
  assert.equal(container.querySelector("[data-lesson-pinned]"), null, "no pinned block on discussion");
  const moveList = container.querySelector("[data-lesson-move-list]");
  assert.ok(moveList);
  assert.match(moveList.parentElement?.className ?? "", /hidden/, "lesson content hides on discussion");

  fireEvent.click(lessonTab);
  assert.match(community.parentElement?.className ?? "", /hidden/);
  assert.ok(container.querySelector("[data-lesson-pinned]"));
});

// SIG-1757: every move of v2 is already known (through v1), so reopening it
// starts in Treinar instead of Aprender's summary with "0 new moves".
test("SIG-1757: a fully known line opens in Train, not Aprender with 0 new moves", () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...COURSE.chapters[0], variations: [
      { id: "v1", title: "Learned line", pgn: "1. e4 e5" },
      { id: "v2", title: "Known line", pgn: "1. e4" },
    ] }],
  };
  savedProgress = { v1: { step: 2, learned: true } };
  setTestUrl(`/courses/${course.slug}/v2`);
  const { container } = render(<LessonView course={course} variationId="v2" />);

  assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Quiz 1/1 – White to play");
  assert.equal(screen.queryByText("0 new moves in this line"), null);
  assert.equal(container.querySelector("[data-lesson-summary]"), null);
  assert.equal(container.querySelector("[data-lesson-hint]") !== null, true);
  assert.equal(saveProgressCalls, 0);

  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  clickSquare("e2");
  clickSquare("e4");
  assert.ok(container.querySelector("[data-lesson-summary]"));
  assert.ok(screen.getByText("Right first time: 1"));
});

// SIG-1757: completing Aprender drops into Treinar, where the moves just
// learned are the quiz questions — the header must not still call them new.
test("SIG-1757: the header stops calling moves new once Learn completes into Train", () => {
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: "1. e4" }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  assert.ok(screen.getByText("1 new move in this line"));

  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  clickSquare("e2");
  clickSquare("e4");

  assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Quiz 1/1 – White to play");
  assert.equal(screen.queryByText("1 new move in this line"), null);
  assert.equal(screen.queryByText("0 new moves in this line"), null);
});

test("a Test chapter opens straight in the quiz and shows the author's text only after the answer", () => {
  const fen = "rnbqkbnr/pppp1ppp/8/4p3/4P3/8/PPPP1PPP/RNBQKBNR b KQkq - 0 2";
  const pgn = `[SetUp "1"]\n[FEN "${fen}"]\n\n{Intro text.} 2... Nc6 {Defends the pawn.} 3. Nf3`;
  // White course, but the exercise is Black to move: the student side is the side to move.
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ id: "t1", title: "Final Test", kind: "test", variations: [{ id: "x1", title: "Exercise", pgn }] }],
  };
  setTestUrl(`/courses/${course.slug}/x1`);
  const { container } = render(<LessonView course={course} variationId="x1" />);
  assert.equal(container.querySelector("[data-lesson-guide]"), null);
  assert.ok(container.querySelector("[data-lesson-hint]"));
  assert.equal(screen.queryByText("Intro text."), null);
  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element);
    fireEvent.click(element);
  };
  clickSquare("b8");
  clickSquare("c6");
  assert.ok(screen.getAllByText("Defends the pawn.").length > 0);
});

for (const mode of ["learn", "train"] as const) {
  test(`LessonView gives a free retry for an accepted alternative in ${mode}`, () => {
    const chapter = COURSE.chapters[0];
    const variation = { ...chapter.variations[0], pgn: "1. e4 (1. d4) (1. Nf3)" };
    const course: Course = {
      ...COURSE,
      color: "white",
      chapters: [{ ...chapter, variations: [variation] }],
    };
    setTestUrl(`/courses/${course.slug}/v1${mode === "train" ? "?modo=treinar" : ""}`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element);
      fireEvent.click(element);
    };

    assert.ok(screen.getByText("Also accepted: d4, Nf3"));
    clickSquare("d2");
    clickSquare("d4");

    assert.equal(screen.getByRole("alert").textContent, "Good move, but this course recommends another one. Try again.");
    assert.equal(saveProgressCalls, 0);
    assert.ok(container.querySelector('[data-square="d2"] [data-piece]'));
    assert.equal(container.querySelector("[data-lesson-summary]"), null);

    clickSquare("e2");
    clickSquare("e4");

    assert.equal(screen.queryByRole("alert"), null);
    assert.equal(saveProgressCalls, 1);
    assert.equal(moveResult?.mode, mode);
    assert.deepEqual(Object.values(moveResult?.answers ?? {}), [0]);
    if (mode === "train") {
      assert.ok(screen.getByText("Right first time: 1"));
      assert.ok(screen.getByText("Needed a retry: 0"));
    }
  });
}

test("SIG-1682: a mistake in Train pauses with arrow, author comment, and Continue (Enter/Space), then re-queues the move", async () => {
  const chapter = COURSE.chapters[0];
  const variation = {
    ...chapter.variations[0],
    pgn: "1. e4 {Control the center.} e5 2. Nf3 {Develops the knight.}",
  };
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [variation] }],
  };
  // Reduced motion makes opponent auto-play instant, while a mistake must still pause.
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    setTestUrl(`/courses/${course.slug}/v1?modo=treinar`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };

    // Before the mistake: no arrow, no author comment, no Continue button.
    assert.equal(container.querySelector('[id*="-arrowhead-"]'), null);
    assert.equal(screen.queryByText("Control the center."), null);
    assert.equal(screen.queryByRole("button", { name: "Continue" }), null);

    // Wrong move on step 0 (1. d4 instead of 1. e4).
    clickSquare("d2");
    clickSquare("d4");

    assert.equal(screen.getByRole("alert").textContent, "d4 is not the correct move. e4 is the correct move. This position will come back.");
    assert.equal(container.querySelector("[data-lesson-reveal-comment]")?.textContent, "Control the center.");
    assert.ok(container.querySelector('[id*="-arrowhead-"][id$="-e2-e4"]'));
    assert.ok(container.querySelector('[data-square="e2"] [data-piece]'));

    // Focus moves to Continue; it does not auto-advance even with reduced motion.
    const continueButton = screen.getByRole("button", { name: "Continue" });
    assert.equal(document.activeElement, continueButton);
    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.equal(screen.getByRole("button", { name: "Continue" }), continueButton);
    assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Quiz 1/2 – White to play");

    // Pressing Enter inside an input does not trigger Continue.
    const input = document.createElement("input");
    document.body.appendChild(input);
    input.focus();
    fireEvent.keyDown(input, { key: "Enter", bubbles: true });
    assert.ok(screen.getByRole("button", { name: "Continue" }));
    input.remove();

    // Clicking Continue advances to move 2 (1... e5 auto-plays immediately under reduced motion)
    // and returns focus to the board container.
    fireEvent.click(continueButton);
    assert.notEqual(document.activeElement, document.body);
    assert.equal(screen.queryByRole("alert"), null);
    assert.equal(screen.queryByText("Control the center."), null);

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Quiz 2/2 – White to play");

    // Solve move 2 (2. Nf3) correctly -> missed move 1 (1. e4) comes back as retry.
    clickSquare("g1");
    clickSquare("f3");
    assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Quiz 1/2 – White to play");
    assert.equal(container.querySelector("[data-lesson-summary]"), null);

    // Miss again and continue via Space on body (no button focus).
    clickSquare("d2");
    clickSquare("d4");
    assert.ok(screen.getByRole("button", { name: "Continue" }));
    document.body.focus();
    fireEvent.keyDown(window, { key: " " });
    assert.equal(screen.queryByRole("button", { name: "Continue" }), null);

    // Now play the right move (1. e4) -> summary.
    clickSquare("e2");
    clickSquare("e4");
    assert.ok(container.querySelector("[data-lesson-summary]"));
    assert.ok(screen.getByText("Right first time: 1"));
    assert.ok(screen.getByText("Needed a retry: 1"));
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

// SIG-1756: playing a move the author wrote as a sideline quotes that
// sideline's comment in the feedback, without revealing the correct move
// (an accepted alternative is still a free retry, not a closed question).
test("SIG-1756: an alternative sideline move shows the author's sideline comment, then clears on the right move", () => {
  const chapter = COURSE.chapters[0];
  const variation = {
    ...chapter.variations[0],
    pgn: "1. e4 {Control the center.} (1. d4 {Sideline d4 note.}) e5",
  };
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [variation] }],
  };
  setTestUrl(`/courses/${course.slug}/v1?modo=treinar`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };

  assert.equal(screen.queryByText(/Sideline d4 note\./), null);
  clickSquare("d2");
  clickSquare("d4");

  assert.equal(screen.getByRole("alert").textContent, "Good move, but this course recommends another one. Try again.");
  assert.equal(
    container.querySelector("[data-lesson-wrong-sideline-comment]")?.textContent,
    "On d4, the author notes: Sideline d4 note.",
  );
  assert.equal(container.querySelector("[data-lesson-reveal-comment]"), null);

  clickSquare("e2");
  clickSquare("e4");
  assert.equal(screen.queryByRole("alert"), null);
  assert.equal(container.querySelector("[data-lesson-wrong-sideline-comment]"), null);
});

// SIG-1758: in pt-BR the quiz feedback names played/correct moves with
// Portuguese letters (stored SAN unchanged); English keeps standard SAN
// (covered by the SIG-1682 test above).
test("SIG-1758: pt-BR quiz feedback uses Portuguese letters for played and correct moves", () => {
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "pt-br", moveSound: false },
    });
  });
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: "1. Nf3 e5" }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1?modo=treinar`);
  render(<LessonView course={course} variationId="v1" />);
  const clickSquare = (square: string) => {
    const element = document.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  // Wrong knight move Nc3: feedback must read Cc3 / Cf3, never Nc3 / Nf3.
  clickSquare("b1");
  clickSquare("c3");
  assert.equal(
    screen.getByRole("alert").textContent,
    "Cc3 não é o lance correto. Cf3 é o lance correto. Esta posição vai voltar.",
  );
});

// SIG-1758: also-accepted alternatives and the wrong-sideline quote localize
// the SAN they interpolate; the stored alternative SAN stays English.
test("SIG-1758: pt-BR also-accepted and wrong-sideline feedback localize SAN", () => {
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "pt-br", moveSound: false },
    });
  });
  const chapter = COURSE.chapters[0];
  const variation = {
    ...chapter.variations[0],
    pgn: "1. e4 (1. Nf3 {Knight sideline note.}) e5",
  };
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [variation] }],
  };
  setTestUrl(`/courses/${course.slug}/v1?modo=treinar`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  assert.ok(screen.getByText("Também aceitos: Cf3"));
  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  clickSquare("g1");
  clickSquare("f3");
  assert.equal(
    container.querySelector("[data-lesson-wrong-sideline-comment]")?.textContent,
    "Sobre Cf3, o autor observa: Knight sideline note.",
  );
});

// SIG-1714: with server-seeded content and progress not yet loaded (the
// server render), a free lesson shows its real text — title as h1,
// opening prose, numbered moves with comments — instead of a skeleton.
test("SIG-1714: server-seeded free content renders lesson text before progress loads", () => {
  progressReady = false;
  const chapter = COURSE.chapters[0];
  const fullChapters = [{
    ...chapter,
    variations: [{ id: "v1", title: "Line One", pgn: "{Opening idea.} 1. e4 {Control the center.} e5" }],
  }];
  const course: Course = {
    ...COURSE,
    color: "white",
    status: "published",
    contentLoaded: false,
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: "" }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(
    <LessonView course={course} variationId="v1" initialContent={{ status: "ready", chapters: fullChapters }} />,
  );
  assert.ok(container.querySelector("[data-lesson-static]"), "static lesson text should render");
  assert.equal(container.querySelector("h1")?.textContent, "Line One");
  assert.ok(screen.getByText("Opening idea."));
  assert.ok(screen.getByText("Control the center."));
  assert.match(container.textContent ?? "", /1\.\s*e4/);
  assert.match(container.textContent ?? "", /e5/);
  assert.equal(container.querySelector("[data-board-controls]"), null, "interactive board waits for progress");
});

// SIG-1714: a premium course seeded locked renders title + outline only;
// lesson prose/moves never reach the HTML even if a PGN sits on the row.
test("SIG-1714: premium locked seed renders title + outline, never lesson prose or moves", () => {
  progressReady = false;
  const chapter = COURSE.chapters[0];
  const secret = "SECRET-PREMIUM-COMMENT";
  const course: Course = {
    ...COURSE,
    color: "white",
    status: "published",
    accessTier: "premium",
    contentLoaded: false,
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: `1. e4 {${secret}} e5` }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(
    <LessonView course={course} variationId="v1" initialContent={{ status: "locked", chapters: [] }} />,
  );
  assert.equal(container.querySelector("h1")?.textContent, "Line One");
  assert.ok(screen.getAllByText("Line One").length >= 2, "title plus outline entry");
  assert.equal(container.querySelector("[data-lesson-static]"), null);
  assert.ok(!(container.textContent ?? "").includes(secret), "no premium prose");
  assert.ok(!(container.textContent ?? "").includes("1. e4"), "no premium moves");
});

// SIG-1745: the interactive lesson has exactly one <main> (the skip-link
// target) and exactly one banner (the site header; the lesson bar's
// <header> sits inside main), with headings that never skip a level.
test("SIG-1745: interactive lesson landmarks — one main, one banner, ordered headings", () => {
  setTestUrl(`/courses/${COURSE.slug}/v1`);
  const { container } = render(<LessonView course={{ ...COURSE, status: "published" }} variationId="v1" />);
  const mains = container.querySelectorAll("main");
  assert.equal(mains.length, 1);
  assert.equal(mains[0]?.getAttribute("id"), "main-content");
  assert.equal(mains[0]?.getAttribute("tabindex"), "-1");
  // Axe's banner rule: a <header> is a banner only outside
  // article/aside/main/nav/section — so exactly one header (the site
  // header) may sit outside main. (aria-query counts every <header>.)
  const headersOutsideMain = [...container.querySelectorAll("header")].filter(
    (el) => !mains[0]?.contains(el),
  );
  assert.equal(headersOutsideMain.length, 1, "only the site header is a banner");
  assert.ok(container.querySelector("[data-lesson-header]"), "lesson bar renders inside main");
  assert.ok(mains[0]?.contains(container.querySelector("[data-lesson-header]")));
  const levels = [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((el) => Number(el.tagName[1]));
  assert.equal(levels[0], 1);
  for (let i = 1; i < levels.length; i += 1) {
    assert.ok(levels[i]! <= levels[i - 1]! + 1, `h${levels[i - 1]} -> h${levels[i]} skips`);
  }
});

// SIG-1721: a guest who finishes a line is invited to create a free account,
// landing back on the course after sign-up. Signed-in students (the mock's
// default above) see no invite — the preview test's summary is one example.
test("SIG-1721: a guest's completed line offers sign-up back to the course", () => {
  signedInUser = false;
  setTestUrl(`/courses/${COURSE.slug}/v1`);
  render(<LessonView course={{ ...COURSE, status: "published" }} variationId="v1" />);

  // Learn the line (Forward), then finish the Train pass it drops into.
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));
  assert.equal(screen.queryByText(/Create a free account/), null);
  fireEvent.click(screen.getByRole("button", { name: "Forward" }));

  const invite = screen.getByRole("link", {
    name: "Create a free account to save your progress and get your reviews",
  });
  assert.equal(
    invite.getAttribute("href"),
    `/login?next=${encodeURIComponent(`/courses/${COURSE.slug}`)}&mode=signup`,
  );
});

// SIG-1798: in Learn, sideline moves in the commentary feed are clickable:
// the board shows the sideline position, returning restores the branching
// main position, and browsing writes no progress either way.
test("SIG-1798: browsing a sideline in Learn restores the branch and writes no progress", async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    const chapter = COURSE.chapters[0];
    const course: Course = {
      ...COURSE,
      color: "white",
      status: "published",
      chapters: [{
        ...chapter,
        variations: [{
          id: "v1",
          title: "Line One",
          pgn: "1. e4 {Center.} (1. d4 {Alternative d4.}) e5 {Reply.} (1... c5 {Sicilian sideline.}) 2. Nf3 {Develops.}",
        }],
      }],
    };
    setTestUrl(`/courses/${course.slug}/v1`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };
    // Play 1. e4; the opponent reply auto-plays (reduced motion: no pause).
    clickSquare("e2");
    clickSquare("e4");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(
      container.querySelector("[data-lesson-move-list] [aria-current=step]")?.getAttribute("data-move-step"),
      "2",
      "opponent reply reached; student to move",
    );
    const savesAfterPlaying = saveProgressCalls;

    fireEvent.click(screen.getByRole("button", { name: "Show position after 1… c5" }));
    assert.ok(container.querySelector("[data-lesson-sideline-browsing]"), "sideline on the board");
    assert.equal(
      container.querySelector("[data-lesson-move-list] [aria-current=step]")?.getAttribute("data-move-step"),
      "2",
      "main line untouched while browsing the sideline",
    );
    assert.equal(saveProgressCalls, savesAfterPlaying, "entering a sideline writes no progress");

    const { readCourseStudyImport, clearCourseStudyImport } = await import("@/src/chess/share-board");
    const { Chess } = await import("chess.js");
    const position = new Chess();
    position.move("e4");
    position.move("c5");
    for (const name of ["Play from here", "Open in Studio"]) {
      clearCourseStudyImport();
      fireEvent.click(screen.getByRole("button", { name: "More actions" }));
      fireEvent.click(screen.getByRole("menuitem", { name }));
      assert.equal(readCourseStudyImport()?.atFen, position.fen(), name);
    }
    clearCourseStudyImport();

    fireEvent.click(screen.getByRole("button", { name: "Return to position after 1. e4" }));
    assert.equal(container.querySelector("[data-lesson-sideline-browsing]"), null);
    assert.equal(
      container.querySelector("[data-lesson-move-list] [aria-current=step]")?.getAttribute("data-move-step"),
      "1",
      "return restores the branching position (after 1. e4)",
    );
    assert.equal(saveProgressCalls, savesAfterPlaying, "returning writes no progress");
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

// SIG-1798: in Train, no sideline text or links while a question is open.
test("SIG-1798: Train exposes no sideline commentary or links while a question is open", async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    const chapter = COURSE.chapters[0];
    const course: Course = {
      ...COURSE,
      color: "white",
      status: "published",
      chapters: [{
        ...chapter,
        variations: [{
          id: "v1",
          title: "Line One",
          pgn: "1. e4 {Center.} (1. d4 {Alternative d4.}) e5 {Reply.} (1... c5 {Sicilian sideline.}) 2. Nf3 {Develops.}",
        }],
      }],
    };
    setTestUrl(`/courses/${course.slug}/v1?modo=treinar`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };
    clickSquare("e2");
    clickSquare("e4");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    assert.equal(screen.queryByRole("button", { name: /Show position after/ }), null);
    assert.equal(screen.queryByText(/Sicilian sideline\./), null);
    assert.equal(screen.queryByText(/Alternative d4\./), null);
    assert.equal(screen.queryByText(/Center\./), null);
    assert.equal(saveProgressCalls, 0);
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

// SIG-1798: in a Test chapter, the sideline branching at the pending
// question is never exposed — neither its text nor a clickable link.
test("SIG-1798: a Test chapter never exposes the pending question's sideline", async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    const course: Course = {
      ...COURSE,
      color: "white",
      status: "published",
      chapters: [{
        id: "t1",
        title: "Final Test",
        kind: "test",
        variations: [{
          id: "v1",
          title: "Exercise",
          pgn: "1. e4 {Solution e4.} (1. d4 {Alternative d4.}) e5 {Reply.} 2. Nf3 {Next solution.} (2. Bc4 {Italian sideline.}) Nc6",
        }],
      }],
    };
    setTestUrl(`/courses/${course.slug}/v1`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };
    clickSquare("e2");
    clickSquare("e4");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 30));
    });
    // Now waiting on 2. Nf3: the Bc4 sideline branches at this very frontier.
    assert.equal(screen.queryByText(/Italian sideline\./), null);
    assert.equal(screen.queryByRole("button", { name: "Show position after 2. Bc4" }), null);
    assert.equal(screen.queryByText(/Next solution\./), null);
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

test("SIG-1798: visiting an alternative pauses a pending opponent reply", async () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{
      ...COURSE.chapters[0],
      variations: [{ id: "v1", title: "Line One", pgn: "1. e4 (1. d4 {Alternative.}) e5 2. Nf3" }],
    }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  for (const square of ["e2", "e4"]) {
    fireEvent.click(container.querySelector(`[data-square="${square}"]`)!);
  }
  const saves = saveProgressCalls;
  fireEvent.click(screen.getByRole("button", { name: "Show position after 1. d4" }));
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 550));
  });
  assert.ok(container.querySelector("[data-lesson-sideline-browsing]"));
  const forward = screen.getByRole<HTMLButtonElement>("button", { name: "Forward" });
  assert.equal(forward.disabled, true);
  fireEvent.keyDown(window, { key: "ArrowRight" });
  assert.ok(container.querySelector("[data-lesson-sideline-browsing]"));
  assert.equal(container.querySelector("[data-lesson-move-list] [aria-current=step]")?.getAttribute("data-move-step"), "1");
  assert.equal(saveProgressCalls, saves);
});

// SIG-1787: every chapter of the course sits in the left sidebar, expandable,
// with the current chapter open; tabs, cover fallback and author head it.
test("SIG-1787: the sidebar lists all chapters with the current one expanded", () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    authorName: "Ana Coach",
    chapters: [
      {
        id: "ch1",
        title: "Open Sicilian",
        variations: [
          { id: "v1", title: "Line One", pgn: "1. e4 c5" },
          { id: "v2", title: "Line Two", pgn: "1. e4 c6" },
        ],
      },
      {
        id: "ch2",
        title: "Closed Sicilian",
        variations: [{ id: "v3", title: "Line Three", pgn: "1. e4 e6" }],
      },
    ],
  };
  setTestUrl(`/courses/${course.slug}/v3`);
  const { container } = render(<LessonView course={course} variationId="v3" />);
  const sidebar = container.querySelector("[data-lesson-chapter-sidebar]");
  assert.ok(sidebar, "desktop sidebar renders");
  assert.ok(sidebar.querySelector('[data-testid="course-cover-fallback"]'), "cover fallback shows without a cover");
  assert.match(sidebar.textContent ?? "", /by Ana Coach/);
  assert.match(sidebar.textContent ?? "", /0% learned · 0\/1/);
  // Current chapter expanded, the other collapsed until toggled.
  assert.equal(sidebar.querySelector('[data-sidebar-chapter-toggle="ch2"]')?.getAttribute("aria-expanded"), "true");
  assert.equal(sidebar.querySelector('[data-sidebar-chapter-toggle="ch1"]')?.getAttribute("aria-expanded"), "false");
  assert.equal(sidebar.querySelector('a[data-sidebar-line="v1"]'), null);
  const current = sidebar.querySelector('a[data-sidebar-line="v3"]');
  assert.ok(current);
  assert.equal(current.getAttribute("aria-current"), "step");
  assert.equal(current.getAttribute("href"), `/courses/${course.slug}/v3`);
  fireEvent.click(sidebar.querySelector('[data-sidebar-chapter-toggle="ch1"]')!);
  assert.equal(sidebar.querySelector('a[data-sidebar-line="v1"]')?.getAttribute("href"), `/courses/${course.slug}/v1`);
  // Learn/Review tabs: Learn marks the current section, Review links out.
  assert.equal(sidebar.querySelector('[data-sidebar-tab="learn"]')?.getAttribute("aria-current"), "page");
  assert.equal(screen.getByRole("link", { name: "Review" }).getAttribute("href"), `/courses/${course.slug}/revisar`);
});

// SIG-1787: the header button opens the chapter drawer (narrow windows);
// Escape closes it and following a line closes it too.
test("SIG-1787: the chapter drawer opens from the header and closes on navigate/Escape", () => {
  setTestUrl(`/courses/${COURSE.slug}/v1`);
  render(<LessonView course={{ ...COURSE, color: "white" }} variationId="v1" />);
  const trigger = screen.getByRole<HTMLButtonElement>("button", { name: "Open chapter list" });
  assert.equal(trigger.getAttribute("aria-haspopup"), "dialog");
  assert.equal(trigger.getAttribute("aria-expanded"), "false");
  fireEvent.click(trigger);
  assert.equal(trigger.getAttribute("aria-expanded"), "true");
  const dialog = screen.getByRole("dialog", { name: "Course chapters" });
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.ok(dialog.querySelector('a[data-sidebar-line="v2"]'), "drawer lists the other line");
  fireEvent.keyDown(window, { key: "?" });
  assert.equal(screen.getAllByRole("dialog").length, 1, "lesson shortcuts are suspended inside the drawer");
  // Following a line closes the drawer.
  fireEvent.click(dialog.querySelector('a[data-sidebar-line="v2"]')!);
  assert.equal(screen.queryByRole("dialog"), null);
  // Reopen and close with Escape; focus returns toward the trigger.
  fireEvent.click(screen.getByRole("button", { name: "Open chapter list" }));
  assert.ok(screen.getByRole("dialog"));
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("dialog"), null);
});

test("SIG-1787: resizing to desktop closes the drawer and focuses the active line", () => {
  const width = window.innerWidth;
  try {
    Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1024 });
    setTestUrl(`/courses/${COURSE.slug}/v1`);
    const { container } = render(<LessonView course={{ ...COURSE, color: "white" }} variationId="v1" />);
    const trigger = screen.getByRole("button", { name: "Open chapter list" });
    assert.equal(trigger.hasAttribute("aria-controls"), false);
    fireEvent.click(trigger);
    assert.ok(screen.getByRole("dialog"));
    window.innerWidth = 1280;
    fireEvent.resize(window);
    assert.equal(screen.queryByRole("dialog"), null);
    const line = container.querySelector('[data-study-grid] [data-sidebar-line="v1"]');
    assert.ok(line && document.activeElement === line);
  } finally {
    window.innerWidth = width;
  }
});

// SIG-1787: the sidebar collapse persists per device and is driven from the
// display controls (expand/collapse row + reset).
test("SIG-1787: a persisted sidebar collapse is honoured and reversible in display settings", () => {
  const width = window.innerWidth;
  Object.defineProperty(window, "innerWidth", { configurable: true, writable: true, value: 1366 });
  window.localStorage.setItem("courses.lessonSidebarCollapsed", "1");
  try {
    setTestUrl(`/courses/${COURSE.slug}/v1`);
    const { container } = render(<LessonView course={{ ...COURSE, color: "white" }} variationId="v1" />);
    const grid = container.querySelector("[data-study-grid]") as HTMLElement;
    assert.ok(grid);
    assert.equal(grid.className.includes("xl:grid-cols-[minmax(0,220px)"), false, "no sidebar track while collapsed");
    fireEvent.click(screen.getByRole("button", { name: "Display settings" }));
    const expand = screen.getByLabelText<HTMLInputElement>("Expand chapter sidebar");
    assert.equal(expand.checked, false, "checked means the sidebar is showing");
    fireEvent.click(expand);
    assert.equal(window.localStorage.getItem("courses.lessonSidebarCollapsed"), "0");
    assert.match(grid.className, /xl:grid-cols-\[minmax\(0,220px\)/);
    assert.ok(container.querySelector("[data-lesson-chapter-sidebar]"), "sidebar column renders again");
  } finally {
    window.innerWidth = width;
    window.localStorage.removeItem("courses.lessonSidebarCollapsed");
  }
});

// SIG-1787: the study filter rides along on sidebar, transport and exit links.
test("SIG-1787: the study filter is preserved across sidebar and transport links", () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{
      ...COURSE.chapters[0],
      variations: [
        { id: "v1", title: "Line One", pgn: "1. e4", priority: true },
        { id: "v2", title: "Line Two", pgn: "1. d4", priority: true },
      ],
    }],
  };
  setTestUrl(`/courses/${course.slug}/v1?linhas=priority`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  const sidebar = container.querySelector("[data-lesson-chapter-sidebar]");
  assert.ok(sidebar);
  assert.equal(sidebar.querySelector('a[data-sidebar-line="v2"]')?.getAttribute("href"), `/courses/${course.slug}/v2?linhas=priority`);
  assert.equal(screen.getByRole("link", { name: "Review" }).getAttribute("href"), `/courses/${course.slug}/revisar?linhas=priority`);
  const controls = container.querySelector("[data-board-controls]");
  assert.ok(controls);
  assert.equal(controls.querySelector("a[data-transport-next-variation]")?.getAttribute("href"), `/courses/${course.slug}/v2?linhas=priority`);
  assert.equal(controls.querySelector("a[data-transport-exit]")?.getAttribute("href"), `/courses/${course.slug}?linhas=priority`);
});

// SIG-1787: the transport below the board is complete and contextual —
// repeat restarts the pass, next variation follows course order, exit
// leaves to the course; at the course end the next-variation link is gone.
test("SIG-1787: transport repeat restarts the line and next variation is contextual", () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{
      ...COURSE.chapters[0],
      variations: [
        { id: "v1", title: "Line One", pgn: "1. e4 e5 2. Nf3" },
        { id: "v2", title: "Line Two", pgn: "1. d4" },
      ],
    }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  const controls = container.querySelector("[data-board-controls]");
  assert.ok(controls);
  const repeat = screen.getByRole<HTMLButtonElement>("button", { name: "Repeat line" });
  assert.ok(controls.contains(repeat));
  assert.equal(repeat.disabled, true, "nothing to repeat at the first frame");
  assert.equal(controls.querySelector("a[data-transport-next-variation]")?.getAttribute("href"), `/courses/${course.slug}/v2`);
  assert.equal(controls.querySelector("a[data-transport-exit]")?.getAttribute("href"), `/courses/${course.slug}`);
  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  clickSquare("e2");
  clickSquare("e4");
  assert.equal(repeat.disabled, false, "repeat arms once the pass has advanced");
  fireEvent.click(repeat);
  assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Learn");
  assert.match(container.querySelector("section")?.textContent ?? "", /1 \/ 4/);
  assert.equal(repeat.disabled, true, "repeat disarms back at the first frame");
});

// SIG-1787: the summary reports the chapter tally (the finished line counts)
// plus moves, mistakes and hints.
test("SIG-1787: the summary shows chapter completed X/Y with moves, mistakes and hints", () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{
      ...COURSE.chapters[0],
      variations: [
        { id: "v1", title: "Line One", pgn: "1. e4" },
        { id: "v2", title: "Line Two", pgn: "1. d4" },
      ],
    }],
  };
  setTestUrl(`/courses/${course.slug}/v1`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  const clickSquare = (square: string) => {
    const element = container.querySelector(`[data-square="${square}"]`);
    assert.ok(element, square);
    fireEvent.click(element);
  };
  clickSquare("e2");
  clickSquare("e4"); // Learn completes and drops into Train.
  clickSquare("e2");
  clickSquare("e4"); // Train completes: summary.
  assert.ok(container.querySelector("[data-lesson-summary]"), "summary shows");
  assert.equal(container.querySelector("[data-lesson-summary-chapter]")?.textContent, "Completed · 1/2 variations in this chapter");
  assert.ok(screen.getByText("Moves played: 1"));
  assert.ok(screen.getByText("Mistakes: 0"));
  assert.ok(screen.getByText("Hints: 0"));
});

// SIG-1788: Read Mode freezes a Train session mid-quiz (mistake revealed,
// hint taken, retry queued) and restores it exactly — same step, rung and
// mistakes — while writing no progress and counting nothing.
test("SIG-1788: Read Mode freezes and restores a Train session with zero progress writes", async () => {
  const chapter = COURSE.chapters[0];
  const variation = {
    ...chapter.variations[0],
    pgn: "1. e4 {Control the center. [%cal Ge2e4]} (1. d4 {Sideline d4 note.}) e5 {Reply.} 2. Nf3 {Develops the knight.} Nc6 {The plan.}",
  };
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [variation] }],
  };
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    setTestUrl(`/courses/${course.slug}/v1?modo=treinar`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };
    const tick = async () => {
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };
    const currentStep = () =>
      container.querySelector("[data-move-step][aria-current='step']")?.getAttribute("data-move-step");

    // One mistake on the first question: revealing, Continue focused.
    // (Nf3, not the d4 sideline below — that one is a free alternative.)
    clickSquare("g1");
    clickSquare("f3");
    assert.ok(screen.getByRole("button", { name: "Continue" }));
    assert.equal(saveProgressCalls, 0);

    // Enter reading: the session freezes behind the fully annotated line.
    fireEvent.click(screen.getByRole("button", { name: "Read Mode" }));
    assert.equal(screen.getByRole("button", { name: "Exit Read Mode" }).getAttribute("aria-pressed"), "true");
    assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Read Mode");
    assert.equal(new URLSearchParams(window.location.search).get("modo"), "leitura");
    assert.equal(screen.queryByRole("button", { name: "Continue" }), null);
    assert.equal(screen.queryByRole("alert"), null);
    assert.ok(screen.getAllByText("Control the center.").length > 0, "author comments read in Train");

    // Free navigation past the frontier, with the author's marks on the board.
    fireEvent.keyDown(window, { key: "End" });
    assert.equal(currentStep(), "4");
    fireEvent.keyDown(window, { key: "ArrowRight" });
    assert.equal(currentStep(), "4", "reading past the last frame does not finish the line");
    assert.equal(container.querySelector("[data-lesson-summary]"), null);
    fireEvent.keyDown(window, { key: "Home" });
    fireEvent.keyDown(window, { key: "ArrowRight" });
    assert.equal(currentStep(), "1");
    assert.ok(container.querySelector('[id*="-arrowhead-"][id$="-e2-e4"]'), "authored arrow mark shows");

    // Sidelines read from the board, and playing squares counts nothing.
    const sideline = container.querySelector("[data-sideline-id]");
    assert.ok(sideline, "sideline position is offered");
    fireEvent.click(sideline);
    assert.ok(container.querySelector("[data-lesson-sideline-browsing]"), "sideline position on the board");
    fireEvent.keyDown(window, { key: "End" });
    assert.equal(container.querySelector("[data-lesson-sideline-browsing]"), null);
    clickSquare("d2");
    clickSquare("d4");
    assert.equal(screen.queryByRole("alert"), null);
    assert.equal(saveProgressCalls, 0, "reading writes no progress");

    // Exit: the revealed mistake is exactly where it was, focus on the board.
    fireEvent.click(screen.getByRole("button", { name: "Exit Read Mode" }));
    assert.equal(screen.getByRole("button", { name: "Read Mode" }).getAttribute("aria-pressed"), "false");
    assert.equal(new URLSearchParams(window.location.search).get("modo"), "treinar");
    assert.ok(screen.getByRole("button", { name: "Continue" }), "revealing state restored");
    assert.equal(document.activeElement, container.querySelector("[data-lesson-board]"));
    assert.equal(saveProgressCalls, 0);

    // Continue past the opponent reply, take a hint, read again mid-question.
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    await tick();
    const hint = () => container.querySelector("[data-lesson-hint]");
    assert.equal(hint()?.getAttribute("data-hint-level"), "0");
    fireEvent.click(screen.getByRole("button", { name: "Hint" }));
    assert.equal(hint()?.getAttribute("data-hint-level"), "1");
    fireEvent.click(screen.getByRole("button", { name: "Read Mode" }));
    fireEvent.keyDown(window, { key: "End" });
    assert.equal(currentStep(), "4");
    fireEvent.click(screen.getByRole("button", { name: "Exit Read Mode" }));
    assert.equal(hint()?.getAttribute("data-hint-level"), "1", "hint rung restored");
    assert.equal(saveProgressCalls, 0);

    // Finish: opponent reply, the queued retry, then the summary keeps the
    // one mistake and the one hint taken before reading.
    clickSquare("g1");
    clickSquare("f3");
    await tick();
    clickSquare("e2");
    clickSquare("e4");
    assert.ok(container.querySelector("[data-lesson-summary]"), "summary after the retry");
    assert.ok(screen.getByText("Mistakes: 1"));
    assert.ok(screen.getByText("Hints: 1"));
    // The hinted Nf3 question also counts as needing a retry, so neither
    // question was right first time.
    assert.ok(screen.getByText("Right first time: 0"));
    assert.ok(screen.getByText("Needed a retry: 2"));
    assert.equal(saveProgressCalls, 1, "only the finished pass writes progress");
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});

// SIG-1788: `?modo=leitura` opens Learn straight into the annotated line;
// exiting hands the opening position and the plain address back.
test("SIG-1788: ?modo=leitura opens reading from Learn and exit restores the address", () => {
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{ ...chapter, variations: [{ id: "v1", title: "Line One", pgn: "1. e4 {Control.} e5" }] }],
  };
  setTestUrl(`/courses/${course.slug}/v1?modo=leitura`);
  const { container } = render(<LessonView course={course} variationId="v1" />);
  const currentStep = () =>
    container.querySelector("[data-move-step][aria-current='step']")?.getAttribute("data-move-step");

  assert.equal(screen.getByRole("button", { name: "Exit Read Mode" }).getAttribute("aria-pressed"), "true");
  assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Read Mode");
  fireEvent.keyDown(window, { key: "End" });
  assert.equal(currentStep(), "2");
  assert.equal(saveProgressCalls, 0);

  fireEvent.click(screen.getByRole("button", { name: "Exit Read Mode" }));
  assert.equal(new URLSearchParams(window.location.search).get("modo"), null);
  assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Learn");
  assert.equal(
    container.querySelector("[data-move-step][aria-current='step']"),
    null,
    "back at the opening frame (no move is current there)",
  );
  assert.equal(saveProgressCalls, 0);

  // The header toggle re-enters from Learn just the same.
  fireEvent.click(screen.getByRole("button", { name: "Read Mode" }));
  assert.equal(new URLSearchParams(window.location.search).get("modo"), "leitura");
  fireEvent.click(screen.getByRole("button", { name: "Exit Read Mode" }));
  assert.equal(new URLSearchParams(window.location.search).get("modo"), null);
  assert.equal(saveProgressCalls, 0);
});

// SIG-1788: a Test chapter never leaks its solution through reading — the
// URL and the toggle are blocked with a notice until the quiz is finished,
// after which the annotated line opens and the summary waits behind it.
test("SIG-1788: Test chapters block Read Mode until answered, then read and restore the summary", async () => {
  const course: Course = {
    ...COURSE,
    color: "white",
    chapters: [{
      ...COURSE.chapters[0],
      kind: "test",
      variations: [{ id: "v1", title: "Line One", pgn: "1. e4 {Solution text.} e5 {Reply text.}" }],
    }],
  };
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    setTestUrl(`/courses/${course.slug}/v1?modo=leitura`);
    const { container } = render(<LessonView course={course} variationId="v1" />);
    const clickSquare = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };

    assert.equal(screen.getByRole("button", { name: "Read Mode" }).getAttribute("aria-pressed"), "false");
    assert.equal(
      screen.getByRole("alert").textContent,
      "Read Mode is available after you answer the test questions.",
    );
    assert.equal(screen.queryByText("Solution text."), null, "the solution stays hidden");
    assert.equal(saveProgressCalls, 0);

    // The toggle itself is blocked the same way, and self-heals the address.
    fireEvent.click(screen.getByRole("button", { name: "Read Mode" }));
    assert.equal(screen.getByRole("button", { name: "Read Mode" }).getAttribute("aria-pressed"), "false");
    assert.equal(new URLSearchParams(window.location.search).get("modo"), "treinar");

    // Answer the test: the solution appears with the summary.
    clickSquare("e2");
    clickSquare("e4");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
    assert.ok(container.querySelector("[data-lesson-summary]"), "test summary");
    assert.equal(saveProgressCalls, 1);

    // Now reading opens; exiting returns to the summary, untouched.
    fireEvent.click(screen.getByRole("button", { name: "Read Mode" }));
    assert.equal(screen.getByRole("button", { name: "Exit Read Mode" }).getAttribute("aria-pressed"), "true");
    assert.ok(screen.getAllByText("Solution text.").length > 0);
    assert.equal(container.querySelector("[data-lesson-summary]"), null, "summary waits behind reading");
    fireEvent.keyDown(window, { key: "End" });
    assert.equal(
      container.querySelector("[data-move-step='2'][aria-current='step']")?.textContent,
      "e5",
    );
    fireEvent.click(screen.getByRole("button", { name: "Exit Read Mode" }));
    assert.ok(container.querySelector("[data-lesson-summary]"), "summary restored");
    assert.equal(saveProgressCalls, 1, "reading the test wrote nothing");
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});
