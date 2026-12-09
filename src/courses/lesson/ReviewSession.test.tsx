// SIG-1682: ReviewSession shows chapter and line in the header and pauses on mistakes.
import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import type { CourseMoves } from "../move-store.ts";
import type { Course, VariationProgress } from "../types.ts";

let savedProgress: Record<string, VariationProgress> = {};
let savedMoves: CourseMoves = {};

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    useSearchParams: () => new URLSearchParams(),
    usePathname: () => "/courses/sicilian/revisar",
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
    }),
  },
});

mock.module("@/src/courses/publish.ts", {
  namedExports: {
    currentUserRole: async () => "user",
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
      moveProgress: savedMoves,
      admin: false,
      isAdmin: false,
      ready: true,
      signedIn: false,
      userId: null,
      source: "local" as const,
      refreshProgress: () => {},
    }),
  },
});

const realStore = await import("../store.ts");
mock.module("@/src/courses/store.ts", {
  namedExports: {
    ...realStore,
    loadProgress: () => savedProgress,
    saveVariationProgress: async () => null,
  },
});

const { ReviewSession } = await import("./ReviewSession.tsx");
const { prepareCourseMoves, projectMoveProgress } = await import("../move-progress.ts");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const COURSE: Course = {
  id: "course-review-header",
  slug: "sicilian",
  title: "Sicilian Defense",
  summary: "",
  theme: "openings",
  color: "white",
  status: "published",
  accessTier: "free",
  priceCents: null,
  level: "beginner",
  eloMin: null,
  eloMax: null,
  language: "en",
  durationMinutes: null,
  builtin: true,
  contentLoaded: true,
  chapters: [
    {
      id: "ch1",
      title: "Open Sicilian",
      variations: [{ id: "v1", title: "Najdorf", pgn: "1. e4 {Claim the center.} *" }],
    },
    {
      id: "ch2",
      title: "Closed Sicilian",
      variations: [{ id: "v2", title: "Fianchetto", pgn: "1. d4 {Queen pawn.} *" }],
    },
  ],
};

function makeAllDue(course: Course): { progress: Record<string, VariationProgress>; moves: CourseMoves } {
  const data = prepareCourseMoves(course, {});
  for (const key of Object.values(data.lines).flat()) {
    data.moves[key] = {
      reviewLevel: 1,
      reviewDueAt: "2020-01-01T00:00:00Z",
      lastReviewedAt: null,
      mistakeCount: 0,
    };
  }
  return {
    progress: projectMoveProgress({}, data, course.id),
    moves: { [course.id]: data },
  };
}

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  const due = makeAllDue(COURSE);
  savedProgress = due.progress;
  savedMoves = due.moves;
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "en", moveSound: false },
    });
  });
});

test("SIG-1682: ReviewSession shows chapter and line in header, pauses on mistake, restores focus, and re-queues", async () => {
  const originalMatchMedia = window.matchMedia;
  window.matchMedia = (() => ({ matches: true })) as unknown as typeof window.matchMedia;
  try {
    const { container } = render(<ReviewSession course={COURSE} />);
    const click = (square: string) => {
      const element = container.querySelector(`[data-square="${square}"]`);
      assert.ok(element, square);
      fireEvent.click(element);
    };

    // SIG-1701: chapter · line appears in the header and again in the waiting
    // card, so header assertions scope to the review header element.
    // SIG-1745: the review bar is a <div> now (a <header> there was a
    // second banner landmark next to the site header); scope via its hook.
    const inReviewHeader = (text: string) =>
      within(container.querySelector("[data-review-header]") as HTMLElement).getByText(text);

    // First due move: Chapter 1 · Line 1.
    inReviewHeader("Open Sicilian · Najdorf");
    assert.equal(screen.getAllByText("Open Sicilian · Najdorf").length, 2, "header + waiting card");

    // Miss move 1 -> pauses with comment and Continue focused.
    click("d2");
    click("d4");
    assert.equal(container.querySelector("[data-review-reveal-comment]")?.textContent, "Claim the center.");
    const continueButton = screen.getByRole("button", { name: "Continue" });
    assert.equal(document.activeElement, continueButton);

    // Clicking Continue moves to Chapter 2 · Line 2 and returns focus to the board container.
    fireEvent.click(continueButton);
    inReviewHeader("Closed Sicilian · Fianchetto");
    assert.notEqual(document.activeElement, document.body);
    assert.equal(document.activeElement?.getAttribute("tabindex"), "-1");

    // Answer move 2 correctly -> auto-advances back to the missed move 1 (retry).
    click("d2");
    click("d4");
    await waitFor(() => inReviewHeader("Open Sicilian · Najdorf"));

    // Answer the retry correctly -> summary omits the chapter · line subtitle.
    click("e2");
    click("e4");
    await waitFor(() => screen.getByText("Review complete"));
    assert.equal(screen.queryByText("Open Sicilian · Najdorf"), null);
    assert.equal(screen.queryByText("Closed Sicilian · Fianchetto"), null);
  } finally {
    window.matchMedia = originalMatchMedia;
  }
});
