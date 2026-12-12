import { useState } from "react";
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Course, VariationProgress } from "../types.ts";
import type { CourseMoveData } from "../move-progress.ts";

let rpcCalls: Array<{ name: string; args: Record<string, unknown> }> = [];
let joined = false;
let displayName: string | null = null;
let rows: Array<{ place: number; nickname: string; points: number; mine: boolean }> = [];

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      rpc: async (name: string, args: Record<string, unknown>) => {
        rpcCalls.push({ name, args });
        return { data: rows, error: null };
      },
      from: (table: string) => ({
        select: () => ({
          maybeSingle: async () => {
            if (table === "course_leaderboard_members") {
              return { data: joined ? { user_id: "student-1" } : null, error: null };
            }
            return { data: displayName ? { display_name: displayName } : null, error: null };
          },
        }),
      }),
    }),
  },
});

const { CourseStudyRail } = await import("./CourseStudyRail.tsx");

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());
beforeEach(() => {
  rpcCalls = [];
  joined = false;
  displayName = null;
  rows = [];
});

const NOW = new Date("2026-01-10T12:00:00Z");
const PAST = "2026-01-09T00:00:00Z";
const HOUR_MS = 3_600_000;
const offsetIso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

const course = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "caro",
  title: "Caro",
  theme: "openings",
  color: "white",
  status: "published",
  builtin: false,
  chapters: [
    {
      id: "ch1",
      title: "One",
      variations: [
        { id: "a", title: "A", pgn: "" },
        { id: "b", title: "B", pgn: "" },
      ],
    },
    {
      id: "ch2",
      title: "Two",
      variations: [
        { id: "c", title: "C", pgn: "" },
        { id: "d", title: "D", pgn: "" },
        { id: "info", title: "Reader", pgn: "", kind: "informational" },
      ],
    },
  ],
} as unknown as Course;

const learned = (due: string, reviewLevel = 1): VariationProgress => ({
  step: 3,
  learned: true,
  reviewLevel,
  reviewDueAt: due,
});

/** a difficult + due, b mature due in 2h, c paused, d not learned. */
const progress: Record<string, VariationProgress> = {
  a: {
    step: 3,
    learned: true,
    reviewLevel: 1,
    reviewDueAt: PAST,
    studentMoves: [{
      key: "m1",
      progress: { reviewLevel: 1, reviewDueAt: PAST, lastReviewedAt: PAST, mistakeCount: 3 },
    }],
  },
  b: learned(offsetIso(2 * HOUR_MS), 6),
  c: { step: 2, learned: false, paused: true },
};

const recent = new Date().toISOString();
const moveData: CourseMoveData = {
  lines: { a: ["m1"], b: ["m2"] },
  moves: {
    m1: { reviewLevel: 1, reviewDueAt: null, lastReviewedAt: recent, mistakeCount: 0 },
    m2: { reviewLevel: 6, reviewDueAt: null, lastReviewedAt: recent, mistakeCount: 0 },
  },
};

function view(overrides: {
  progress?: Record<string, VariationProgress>;
  course?: Course;
  userId?: string | null;
  courseHref?: string;
  onPauseLines?: (ids: string[], paused: boolean) => Promise<string | null>;
  onResetLines?: (ids: string[]) => Promise<string | null>;
  ready?: boolean;
  onExploreCourse?: () => void;
  exploreAvailable?: boolean;
} = {}) {
  return render(<RailWithNotice overrides={overrides} />).container;
}

function RailWithNotice({ overrides }: { overrides: NonNullable<Parameters<typeof view>[0]> }) {
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <CourseStudyRail
      notice={notice}
      onNotice={setNotice}
      course={overrides.course ?? course}
      courseHref={overrides.courseHref}
      progress={overrides.progress ?? progress}
      ready={overrides.ready ?? true}
      locale="en"
      now={NOW}
      userId={overrides.userId === undefined ? "student-1" : overrides.userId}
      moveData={moveData}
      onPauseLines={overrides.onPauseLines}
      onResetLines={overrides.onResetLines}
      onExploreCourse={overrides.onExploreCourse}
      exploreAvailable={overrides.exploreAvailable}
    />
  );
}

test("SIG-1794: Explore this course renders only with an available payload and opens the Studio explorer", () => {
  const plain = view();
  assert.equal(plain.querySelector("[data-study-rail-explore]"), null);
  cleanup();

  let opened = 0;
  const c = view({ onExploreCourse: () => { opened += 1; }, exploreAvailable: true });
  assert.ok(c.querySelector("[data-study-rail-explore]"), "explore section present");
  fireEvent.click(screen.getByRole("button", { name: "Explore this course" }));
  assert.equal(opened, 1);
  cleanup();

  const unavailable = view({ onExploreCourse: () => { opened += 1; }, exploreAvailable: false });
  assert.equal(unavailable.querySelector("[data-study-rail-explore]"), null);
  cleanup();

  const preview = view({ onExploreCourse: () => { opened += 1; }, exploreAvailable: true, courseHref: "/admin/courses/c1/preview" });
  assert.equal(preview.querySelector("[data-study-rail-explore]"), null, "no explore links under a preview base");
  assert.equal(opened, 1);
});

test("SIG-1789: no progress (or not ready) renders no rail", () => {
  assert.equal(view({ progress: {} }).textContent, "");
  assert.equal(view({ ready: false }).textContent, "");
});

test("SIG-1789: learning status shows all five statuses with counts and percentages, sticky on desktop", () => {
  const c = view();
  const rail = c.querySelector("[data-course-study-rail]");
  assert.ok(rail, "rail present");
  assert.match(rail.className, /xl:sticky/, "sticky desktop rail");
  const text = c.textContent ?? "";
  for (const expected of [
    "Not learned1 · 25%",
    "Learning0 · 0%",
    "Mature1 · 25%",
    "Difficult1 · 25%",
    "Paused1 · 25%",
  ]) {
    assert.ok(text.includes(expected), `${expected} in ${text}`);
  }
});

test("SIG-1789: planner links due-now to the course review, future buckets are informational, workload shown", () => {
  const c = view();
  const text = c.textContent ?? "";
  assert.match(text, /Study plannerLow workload/);
  const due = c.querySelector('[data-study-rail-due-review]');
  assert.ok(due, "due-now row is a link");
  assert.equal(due.getAttribute("href"), "/courses/caro/revisar");
  assert.match(due.textContent ?? "", /Due now1/);
  const planner = c.querySelector("[data-study-rail-planner]");
  const plannerLinks = [...(planner?.querySelectorAll("a") ?? [])];
  assert.deepEqual(plannerLinks.map((link) => link.getAttribute("href")), ["/courses/caro/revisar"], "only due-now links out");
  assert.match(planner?.textContent ?? "", /Next 4 h1/);
  assert.match(planner?.textContent ?? "", /4–24 h0/);
  assert.match(planner?.textContent ?? "", /Days 2–30/);
  assert.match(planner?.textContent ?? "", /Days 4–70/);
});

test("SIG-1789: due-now is not linked under a custom (preview) base", () => {
  const c = view({ courseHref: "/admin/courses/c1/preview" });
  assert.equal(c.querySelector('[data-study-rail-due-review]'), null);
  assert.match(c.querySelector("[data-study-rail-planner]")?.textContent ?? "", /Due now1/);
});

test("SIG-1789: leaderboard is course-scoped with week/month/all periods, own points, and an opt-in nickname form", async () => {
  rows = [{ place: 2, nickname: "OtherFan", points: 5, mine: false }];
  const c = view();
  assert.ok(await screen.findByText("Your points: 2"), "own week points from local progress");
  assert.ok(c.querySelector("[data-study-rail-leaderboard]"), "leaderboard section present");
  assert.equal(screen.queryByRole("radio", { name: "Whole course" }), null, "no scope toggle in the rail");
  assert.equal(screen.queryByRole("radio", { name: "This chapter" }), null);
  assert.ok(screen.getByRole("radio", { name: "Week" }));
  assert.ok(screen.getByRole("radio", { name: "Month" }));
  assert.ok(screen.getByRole("radio", { name: "All time" }));
  assert.deepEqual(rpcCalls.at(-1)?.args, { p_course_id: course.id, p_chapter_id: null, p_period: "week" });

  fireEvent.click(screen.getByRole("radio", { name: "All time" }));
  assert.ok(await screen.findByText("Your points: 9"), "own all-time points after switching period");
  assert.deepEqual(rpcCalls.at(-1)?.args, { p_course_id: course.id, p_chapter_id: null, p_period: "all" });

  // Opt-in: nobody is ranked without joining with a nickname.
  const nickname = screen.getByLabelText(/Nickname/) as HTMLInputElement;
  const join = screen.getByRole("button", { name: "Join the leaderboard" }) as HTMLButtonElement;
  assert.equal(join.disabled, true, "join stays disabled until a valid nickname is typed");
  fireEvent.change(nickname, { target: { value: "Ace" } });
  assert.equal(join.disabled, false);
  assert.ok(!screen.queryByText(/\(you\)/), "not ranked before opting in");
});

test("SIG-1789: a joined student's own row shows their rank, and guests never see the leaderboard", async () => {
  joined = true;
  displayName = "Ace";
  rows = [
    { place: 1, nickname: "Ace", points: 9, mine: true },
    { place: 2, nickname: "OtherFan", points: 5, mine: false },
  ];
  view();
  assert.ok(await screen.findByText(/Ace \(you\)/), "own rank row is shown once joined");
  assert.ok(screen.getByText("You appear as Ace."));

  cleanup();
  rpcCalls = [];
  const guest = view({ userId: null });
  assert.equal(guest.querySelector("[data-study-rail-leaderboard]"), null);
  assert.ok(!(guest.textContent ?? "").includes("Leaderboard"));
  assert.equal(rpcCalls.length, 0, "guests make no leaderboard requests");
});

test("SIG-1789: pause all chapters asks for confirmation and uses every trainable line id", async () => {
  const calls: Array<[string[], boolean]> = [];
  view({ onPauseLines: async (ids, paused) => { calls.push([ids, paused]); return null; } });
  fireEvent.click(screen.getByRole("button", { name: "Pause all chapters" }));
  assert.ok(screen.getByText(/Pause every line in this course\?/));
  assert.equal(calls.length, 0, "nothing runs before confirming");
  fireEvent.click(screen.getByRole("button", { name: "Yes, pause all" }));
  await waitFor(() => assert.deepEqual(calls, [[["a", "b", "c", "d"], true]]));
});

test("SIG-1789: resume all chapters appears when every line is paused", async () => {
  const calls: Array<[string[], boolean]> = [];
  const pausedProgress: Record<string, VariationProgress> = {
    a: { step: 2, learned: false, paused: true },
    b: { step: 2, learned: false, paused: true },
    c: { step: 2, learned: false, paused: true },
    d: { step: 2, learned: false, paused: true },
  };
  view({
    progress: pausedProgress,
    onPauseLines: async (ids, paused) => { calls.push([ids, paused]); return null; },
  });
  assert.equal(screen.queryByRole("button", { name: "Pause all chapters" }), null);
  fireEvent.click(screen.getByRole("button", { name: "Resume all chapters" }));
  assert.ok(screen.getByText(/Resume every line in this course\?/));
  fireEvent.click(screen.getByRole("button", { name: "Yes, resume all" }));
  await waitFor(() => assert.deepEqual(calls, [[["a", "b", "c", "d"], false]]));
});

test("SIG-1789: delete my progress asks for confirmation and resets every trainable line", async () => {
  const calls: string[][] = [];
  view({ onResetLines: async (ids) => { calls.push(ids); return null; } });
  fireEvent.click(screen.getByRole("button", { name: "Delete my progress" }));
  const prompt = screen.getByText(/Delete all progress in this course\? This cannot be undone\./);
  assert.equal(screen.getByRole("alertdialog").getAttribute("aria-describedby"), prompt.id);
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  assert.deepEqual(calls, [], "cancel runs nothing");
  fireEvent.click(screen.getByRole("button", { name: "Delete my progress" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, delete my progress" }));
  await waitFor(() => assert.deepEqual(calls, [["a", "b", "c", "d"]]));
});

test("SIG-1789: a browser-only save failure is surfaced instead of failing silently", async () => {
  view({ onPauseLines: async () => "browser-only" });
  fireEvent.click(screen.getByRole("button", { name: "Pause all chapters" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, pause all" }));
  assert.ok(await screen.findByRole("alert"));
  assert.equal(screen.getByRole("alert").textContent, "Progress stayed in this browser.");
});

test("SIG-1789: a thrown save failure is surfaced instead of failing silently", async () => {
  view({
    onResetLines: async () => {
      throw new Error("boom");
    },
  });
  fireEvent.click(screen.getByRole("button", { name: "Delete my progress" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, delete my progress" }));
  assert.ok(await screen.findByRole("alert"));
  assert.equal(screen.getByRole("alert").textContent, "Could not save. Try again.");
});
