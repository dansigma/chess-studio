import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import type { Course, VariationProgress } from "./types.ts";

let pushedUrls: string[] = [];

/**
 * SIG-1712: CourseView reads the URL params from window.location on mount.
 * The test Window starts on about:blank, where relative history URLs are a
 * no-op; give it a real origin first (use-workspace-view-url.test.tsx grain).
 */
function setUrlSearch(search: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    `http://localhost/courses/london-review${search}`,
  );
}
let recordEnrollmentCalls = 0;
let checkCourseAccessCalls = 0;
let canRate = false;
let savedRating: { stars: number; review: string } | null = null;
let fakeCourseData = {
  progress: {} as Record<string, VariationProgress>,
  admin: true,
  isAdmin: true,
  ready: true,
  signedIn: true,
  userId: "admin-1" as string | null,
  source: "account" as "account" | "browser",
  refreshProgress: () => {},
};

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({
      push: (url: string) => {
        pushedUrls.push(url);
        window.history.replaceState(null, "", url);
      },
    }),
    usePathname: () => "/admin/courses/c1/preview",
    useSearchParams: () => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search),
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      rpc: async (name: string, args: { p_stars?: number; p_review?: string }) => {
        if (name === "can_rate_course") return { data: canRate };
        if (name === "save_course_rating") {
          savedRating = { stars: args.p_stars ?? 0, review: args.p_review ?? "" };
          return { error: null };
        }
        if (name === "course_reviews") return { data: savedRating ? [savedRating] : [] };
        if (name === "course_leaderboard") return { data: [], error: null };
        return { data: [{ course_id: COURSE.id, average: savedRating?.stars ?? null, count: savedRating ? 1 : 0 }] };
      },
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: savedRating, error: null }) }),
          maybeSingle: async () => ({ data: savedRating, error: null }),
        }),
      }),
      auth: { getUser: async () => ({ data: { user: null }, error: null }) },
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
    useCourseData: () => fakeCourseData,
  },
});

mock.module("@/src/courses/enrollment.ts", {
  namedExports: {
    checkCourseAccess: async () => {
      checkCourseAccessCalls += 1;
      return true;
    },
    recordEnrollment: async () => {
      recordEnrollmentCalls += 1;
    },
    recordCompletion: async () => {},
    shouldRecordCompletion: () => false,
    resetEnrollmentSession: () => {},
  },
});

let pauseLinesCalls: Array<[string[], boolean]> = [];
let resetLinesCalls: string[][] = [];
let resetResult: Promise<string | null> | undefined;
const realStore = await import("./store.ts");
mock.module("@/src/courses/store.ts", {
  namedExports: {
    ...realStore,
    setCourseLinesPaused: async (...args: [unknown, string[], boolean]) => {
      pauseLinesCalls.push([args[1], args[2]]);
      return null;
    },
    resetCourseLines: async (...args: [unknown, string[]]) => {
      resetLinesCalls.push(args[1]);
      return resetResult ?? null;
    },
  },
});

const { CourseView } = await import("./CourseView.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const COURSE: Course = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "london-review",
  title: "London System",
  summary: "<p>Solid opening.</p>",
  theme: "openings",
  color: "white",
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
      title: "Main Setup",
      variations: [
        { id: "v1", title: "1. d4 d5 2. Bf4", pgn: "1. d4 d5 2. Bf4 *" },
        { id: "v2", title: "1. d4 Nf6 2. Bf4", pgn: "1. d4 Nf6 2. Bf4 *" },
      ],
    },
  ],
};

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  setUrlSearch("");
  pushedUrls = [];
  recordEnrollmentCalls = 0;
  checkCourseAccessCalls = 0;
  canRate = false;
  savedRating = null;
  pauseLinesCalls = [];
  resetLinesCalls = [];
  fakeCourseData = {
    progress: {
      v1: {
        step: 2,
        learned: true,
        reviewLevel: 1,
        reviewDueAt: "2020-01-01T00:00:00.000Z",
      },
    },
    admin: true,
    isAdmin: true,
    ready: true,
    signedIn: true,
    userId: "admin-1",
    source: "account",
    refreshProgress: () => {},
  };
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "en" },
    });
  });
});

test("CourseView in preview mode shows banner, uses previewBasePath links, forces full syllabus, and skips recordEnrollment", async () => {
  const basePath = `/admin/courses/${COURSE.id}/preview`;
  const { container } = render(
    <CourseView
      course={COURSE}
      previewBasePath={basePath}
      previewQueueHref="/admin/courses"
    />,
  );
  await Promise.resolve();
  await Promise.resolve();

  const banner = container.querySelector("[data-admin-preview-banner]");
  assert.ok(banner, "preview banner should be rendered");
  assert.match(banner.textContent ?? "", /Preview — this course is awaiting review/);
  const backLink = screen.getByRole("link", { name: "Back to review queue" });
  assert.equal(backLink.getAttribute("href"), "/admin/courses");

  // Full syllabus is shown (no student-progress mode / no progress header or review links).
  assert.equal(screen.queryByRole("region", { name: "Course progress" }), null);
  assert.equal(container.querySelector("a[href*='/revisar']"), null);

  // Start button and syllabus variation links point under previewBasePath.
  const startLink = screen.getByRole("link", { name: "Start course" });
  assert.equal(startLink.getAttribute("href"), `${basePath}/v1`);

  const variationHrefs = [...container.querySelectorAll("section a")]
    .map((a) => a.getAttribute("href"));
  assert.deepEqual(variationHrefs, [`${basePath}/v1`, `${basePath}/v2`]);

  assert.equal(checkCourseAccessCalls, 0);
  assert.equal(recordEnrollmentCalls, 0);
});

test("CourseView without preview props records enrollment and uses public /courses links", async () => {
  fakeCourseData = { ...fakeCourseData, progress: {}, admin: false, isAdmin: false, userId: "student-1" };
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  await Promise.resolve();
  await Promise.resolve();

  assert.equal(container.querySelector("[data-admin-preview-banner]"), null);
  assert.equal(screen.getByRole("link", { name: "Start course" }).getAttribute("href"), "/courses/london-review/v1");
  assert.equal(checkCourseAccessCalls, 1);
  assert.equal(recordEnrollmentCalls, 1);
  assert.equal(screen.queryByRole("button", { name: "Save rating" }), null);
});

test("the course page keeps full counts while scoping Learn and Review links to the URL filter", () => {
  setUrlSearch("?linhas=quickstart");
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    chapters: [{
      ...chapter,
      variations: [
        { ...chapter.variations[0], quickstart: true },
        chapter.variations[1],
        { id: "reader", title: "Reader", pgn: "", kind: "informational" },
      ],
    }],
  };
  // First-time visitor: landing page with the info-card counts and CTA.
  fakeCourseData = { ...fakeCourseData, progress: {} };
  const { container } = render(<CourseView course={course} />);
  assert.equal((screen.getByRole("combobox", { name: "Study lines" }) as HTMLSelectElement).value, "quickstart");
  assert.equal(screen.getByText("Informational").nextElementSibling?.textContent, "1");
  assert.equal(screen.getByText("Trainable").nextElementSibling?.textContent, "2");
  assert.ok(container.querySelector('a[href="/courses/london-review/v1?linhas=quickstart"]'));
  cleanup();

  // Returning student: compact bar + chapters tab, links scoped the same way.
  fakeCourseData = {
    ...fakeCourseData,
    progress: {
      v1: { step: 2, learned: true, reviewLevel: 1, reviewDueAt: "2020-01-01T00:00:00.000Z" },
    },
  };
  const returning = render(<CourseView course={course} />);
  assert.equal((screen.getByRole("combobox", { name: "Study lines" }) as HTMLSelectElement).value, "quickstart");
  assert.ok(returning.container.querySelector('a[href="/courses/london-review/revisar?linhas=quickstart"]'));
  assert.ok(returning.container.querySelector('a[data-chapter-open][href="?capitulo=1&linhas=quickstart"], a[data-chapter-open][href="/courses/london-review?capitulo=1&linhas=quickstart"]'));
  // The scoped course is fully learned, so the bar's one primary is Revisar curso.
  assert.equal(screen.getAllByRole("link", { name: "Review course" }).length, 1);
});

test("CourseView links admins to the course editor without creating an enrollment", async () => {
  render(<CourseView course={{ ...COURSE, status: "published" }} />);
  await Promise.resolve();
  assert.equal(screen.getByRole("link", { name: "Edit" }).getAttribute("href"), `/courses/admin?course=${COURSE.id}`);
  assert.equal(recordEnrollmentCalls, 0);
});


test("an eligible student can edit a rating and see the refreshed public review", async () => {
  // SIG-1702: ratings live on the "Sobre o curso" tab for returning students.
  setUrlSearch("?aba=sobre");
  canRate = true;
  savedRating = { stars: 4, review: "Earlier review" };
  render(<CourseView course={{ ...COURSE, status: "published" }} />);
  const stars = await screen.findByRole("combobox", { name: "Your rating (1–5)" }) as HTMLSelectElement;
  assert.equal(stars.value, "4");
  const review = screen.getByRole("textbox", { name: "Review (optional, public)" }) as HTMLTextAreaElement;
  assert.equal(review.value, "Earlier review");
  fireEvent.change(stars, { target: { value: "5" } });
  fireEvent.change(review, { target: { value: "Updated review" } });
  fireEvent.click(screen.getByRole("button", { name: "Save rating" }));
  await waitFor(() => assert.deepEqual(savedRating, { stars: 5, review: "Updated review" }));
  assert.ok(await screen.findByText("Rating saved."));
  assert.ok(await screen.findByText("Updated review", { selector: "p" }));
});

test("SIG-1702: a returning student gets the compact bar and tabs; switching tabs updates the URL and keeps one primary continue", () => {
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  // Compact bar: title heading, fallback cover, exactly one Continuar.
  assert.equal(screen.getAllByRole("heading", { name: "London System" }).length, 1);
  assert.ok(container.querySelector('[data-testid="course-cover-fallback"]'));
  assert.equal(screen.getAllByRole("link", { name: "Continue" }).length, 1);
  assert.ok(container.querySelector('a[href="/courses/london-review/revisar"]'), "bar Revisar (N) links to the course review");
  // Chapters tab is the default: chapter cards show, the presentation does not.
  assert.equal(screen.getByRole("radio", { name: "Chapters" }).getAttribute("aria-checked"), "true");
  assert.ok(container.querySelector("a[data-chapter-open]"));
  assert.equal(screen.queryByText("Solid opening."), null);
  assert.equal(screen.queryByRole("link", { name: "Start course" }), null);

  // Switch to "Sobre o curso": URL gains ?aba=sobre, presentation appears,
  // and the info card does not add a second primary continue.
  fireEvent.click(screen.getByRole("radio", { name: "About the course" }));
  assert.deepEqual(pushedUrls, ["/courses/london-review?aba=sobre"]);
  assert.ok(screen.getByText("Solid opening."));
  assert.equal(screen.queryByText("Informational"), null, "zero rows hidden in the info table");
  assert.equal(screen.getAllByRole("link", { name: "Continue" }).length, 1);
  assert.equal(screen.queryByRole("link", { name: "Continue studying" }), null);
  assert.equal(screen.queryByRole("link", { name: "Start course" }), null);

  // Back to Capítulos straight away (local state), URL drops aba again.
  fireEvent.click(screen.getByRole("radio", { name: "Chapters" }));
  assert.equal(pushedUrls.at(-1), "/courses/london-review");
  assert.equal(screen.queryByText("Solid opening."), null);
  assert.ok(container.querySelector("a[data-chapter-open]"));
});

test("SIG-1702: ?aba=sobre deep link opens the presentation tab for a returning student", () => {
  setUrlSearch("?aba=sobre");
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  assert.equal(screen.getByRole("radio", { name: "About the course" }).getAttribute("aria-checked"), "true");
  assert.equal(screen.getAllByRole("heading", { name: "London System" }).length, 1, "only the compact bar carries the h1");
  assert.ok(screen.getByText("Solid opening."));
  assert.equal(container.querySelector("a[data-chapter-open]"), null);
  assert.equal(screen.getAllByRole("link", { name: "Continue" }).length, 1);
});

test("SIG-1702: a first-time visitor keeps the presentation page with no tabs and no unused study filter", () => {
  fakeCourseData = { ...fakeCourseData, progress: {} };
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  assert.ok(screen.getByText("Solid opening."));
  assert.equal(screen.queryByRole("radio", { name: "About the course" }), null);
  assert.equal(screen.queryByRole("radio", { name: "Chapters" }), null);
  assert.equal(screen.getByRole("link", { name: "Start course" }).getAttribute("href"), "/courses/london-review/v1");
  assert.equal(screen.queryByText("Informational"), null, "zero rows hidden");
  assert.equal(screen.queryByRole("combobox", { name: "Study lines" }), null, "no priority/quick-start lines → no filter");
  assert.ok(container.querySelector('[data-testid="course-cover-fallback"]'), "fallback cover in the hero");
  assert.ok(screen.getByRole("button", { name: /Add course to my repertoire/ }));
});

test("SIG-1702: a ?capitulo=N deep link puts even a student without progress in chapter mode", () => {
  fakeCourseData = { ...fakeCourseData, progress: {} };
  setUrlSearch("?capitulo=1");
  render(<CourseView course={{ ...COURSE, status: "published" }} />);
  assert.equal(screen.getByRole("radio", { name: "Chapters" }).getAttribute("aria-checked"), "true");
  assert.ok(screen.getByText(/^Chapters › Ch\. 1 · \S/));
  assert.equal(screen.getAllByRole("link", { name: "Continue" }).length, 1);
  assert.ok(screen.getByRole("link", { name: "All chapters" }));
  assert.equal(screen.queryByText("Solid opening."), null);
});

test("SIG-1712: the study filter is read from the URL on mount, follows the select writer, and re-reads on popstate", () => {
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    chapters: [{
      ...chapter,
      variations: [
        { ...chapter.variations[0], quickstart: true },
        { ...chapter.variations[1], priority: true },
      ],
    }],
  };
  fakeCourseData = { ...fakeCourseData, progress: {} };
  setUrlSearch("?linhas=quickstart");
  const { container } = render(<CourseView course={course} />);

  // Mount read: the deep-linked filter scopes the syllabus links.
  const filter = screen.getByRole("combobox", { name: "Study lines" }) as HTMLSelectElement;
  assert.equal(filter.value, "quickstart");
  assert.ok(container.querySelector('a[href="/courses/london-review/v1?linhas=quickstart"]'));
  assert.equal(container.querySelector('a[href="/courses/london-review/v2"]'), null, "unscoped v2 link is scoped out");

  // Changing the select writes the URL (router.push) and updates the page
  // in step, without waiting for a popstate that never fires for pushState.
  fireEvent.change(filter, { target: { value: "priority" } });
  assert.deepEqual(pushedUrls, ["/courses/london-review?linhas=priority"]);
  assert.equal(filter.value, "priority");
  assert.ok(container.querySelector('a[href="/courses/london-review/v2?linhas=priority"]'));

  // Back/forward: popstate re-reads the address.
  act(() => {
    setUrlSearch("?linhas=quickstart");
    window.dispatchEvent(new window.Event("popstate"));
  });
  assert.equal((screen.getByRole("combobox", { name: "Study lines" }) as HTMLSelectElement).value, "quickstart");
  assert.ok(container.querySelector('a[href="/courses/london-review/v1?linhas=quickstart"]'));
});

test("SIG-1721: a guest's sign-in link returns to this course page with its URL params", () => {
  fakeCourseData = {
    ...fakeCourseData,
    progress: {},
    signedIn: false,
    userId: null,
    admin: false,
    isAdmin: false,
    source: "browser",
  };
  setUrlSearch("?linhas=priority");
  render(<CourseView course={{ ...COURSE, status: "published" }} />);
  const link = screen.getByRole("link", { name: "Sign in" });
  assert.equal(
    link.getAttribute("href"),
    "/login?next=%2Fcourses%2Flondon-review%3Flinhas%3Dpriority",
  );
});

test("SIG-1712: public course content renders without client data ready (server pass included)", () => {
  fakeCourseData = {
    ...fakeCourseData,
    progress: {},
    ready: false,
    signedIn: false,
    userId: null,
    isAdmin: false,
    admin: false,
  };
  const course: Course = { ...COURSE, status: "published", authorName: "Ada Lovelace" };

  // The initial/server pass (no effects, ready=false) already carries the
  // title as h1, the summary, the author and the lesson links.
  const html = renderToString(<CourseView course={course} />);
  assert.match(html, /<h1[^>]*>London System<\/h1>/);
  assert.match(html, /Solid opening\./);
  assert.match(html, /Ada Lovelace/);
  assert.match(html, /href="\/courses\/london-review\/v1"/);
  assert.match(html, /href="\/courses\/london-review\/v2"/);
  assert.doesNotMatch(html, /BAILOUT_TO_CLIENT_SIDE_RENDERING/);

  const { container } = render(<CourseView course={course} />);
  const heading = screen.getByRole("heading", { name: "London System" });
  assert.equal(heading.tagName, "H1");
  assert.ok(screen.getByText("Solid opening."));
  assert.ok(container.querySelector('a[href="/courses/london-review/v1"]'));
  assert.ok(container.querySelector('a[href="/courses/london-review/v2"]'));
});

test("SIG-1789: a returning student gets the permanent study rail beside both tabs, with no collapsed details left", async () => {
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  const rail = container.querySelector("[data-course-study-rail]");
  assert.ok(rail, "study rail rendered for a returning student");
  assert.match(rail.className, /xl:sticky/);
  assert.match(container.querySelector("main")?.className ?? "", /max-w-7xl/, "returning layout widens for the rail");
  assert.equal(container.querySelector("details"), null, "no duplicated collapsed details remain");
  assert.ok(screen.getByText("Learning status"));
  assert.ok(screen.getByText("Study planner"));
  assert.ok(await screen.findByText("No one is on the leaderboard for this period yet."), "signed-in students see the leaderboard");
  assert.ok(container.querySelector('[data-study-rail-due-review][href="/courses/london-review/revisar"]'), "due-now links to the course review");

  // Permanent: it also shows on the Sobre o curso tab.
  fireEvent.click(screen.getByRole("radio", { name: "About the course" }));
  assert.ok(container.querySelector("[data-course-study-rail]"), "rail persists on the about tab");
  fireEvent.click(screen.getByRole("radio", { name: "Chapters" }));
  assert.ok(container.querySelector("[data-course-study-rail]"), "rail persists back on the chapters tab");
});

test("SIG-1789: a first-time visitor keeps the presentation page with no study rail", () => {
  fakeCourseData = { ...fakeCourseData, progress: {} };
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  assert.equal(container.querySelector("[data-course-study-rail]"), null);
  assert.ok(screen.getByText("Solid opening."));
  assert.ok(screen.getByRole("link", { name: "Start course" }));
});

test("SIG-1789: a guest with browser progress sees the rail but never the leaderboard", () => {
  fakeCourseData = {
    ...fakeCourseData,
    signedIn: false,
    userId: null,
    isAdmin: false,
    admin: false,
    source: "browser",
  };
  const { container } = render(<CourseView course={{ ...COURSE, status: "published" }} />);
  assert.ok(container.querySelector("[data-course-study-rail]"), "rail shows for browser progress");
  assert.equal(container.querySelector("[data-leaderboard]"), null, "leaderboard hidden from guests");
  assert.ok(!(container.textContent ?? "").includes("Leaderboard"));
});

test("SIG-1789: course-wide pause and delete use every trainable line id regardless of the selected filter", async () => {
  setUrlSearch("?linhas=quickstart");
  const chapter = COURSE.chapters[0];
  const course: Course = {
    ...COURSE,
    status: "published",
    chapters: [{
      ...chapter,
      variations: [
        { ...chapter.variations[0], quickstart: true },
        chapter.variations[1],
        { id: "reader", title: "Reader", pgn: "", kind: "informational" },
      ],
    }],
  };
  render(<CourseView course={course} />);

  fireEvent.click(screen.getByRole("button", { name: "Pause all chapters" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, pause all" }));
  // v2 is included although the quickstart filter hides it; informational lines are excluded.
  await waitFor(() => assert.deepEqual(pauseLinesCalls, [[["v1", "v2"], true]]));

  fireEvent.click(screen.getByRole("button", { name: "Delete my progress" }));
  fireEvent.click(screen.getByRole("button", { name: "Yes, delete my progress" }));
  await waitFor(() => assert.deepEqual(resetLinesCalls, [["v1", "v2"]]));
});

test("SIG-1789: a browser-only reset warning survives the switch to the presentation", async () => {
  let finish!: (result: string) => void;
  resetResult = new Promise<string>((resolve) => { finish = resolve; });
  try {
    const view = render(<CourseView course={COURSE} />);
    fireEvent.click(screen.getByRole("button", { name: "Delete my progress" }));
    fireEvent.click(screen.getByRole("button", { name: "Yes, delete my progress" }));
    fakeCourseData = { ...fakeCourseData, progress: {} };
    view.rerender(<CourseView course={COURSE} />);
    assert.equal(view.container.querySelector("[data-course-study-rail]"), null);
    await act(async () => finish(realStore.PROGRESS_BROWSER_ONLY));
    assert.ok(screen.getByText("Progress stayed in this browser."));
  } finally {
    resetResult = undefined;
  }
});
