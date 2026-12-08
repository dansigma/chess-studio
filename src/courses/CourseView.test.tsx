import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Course, VariationProgress } from "./types.ts";

let query = "";
let pushedUrls: string[] = [];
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
        query = url.includes("?") ? url.slice(url.indexOf("?") + 1) : "";
      },
    }),
    usePathname: () => "/admin/courses/c1/preview",
    useSearchParams: () => new URLSearchParams(query),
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
        return { data: [{ course_id: COURSE.id, average: savedRating?.stars ?? null, count: savedRating ? 1 : 0 }] };
      },
      from: () => ({
        select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: savedRating, error: null }) }) }),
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
  query = "";
  pushedUrls = [];
  recordEnrollmentCalls = 0;
  checkCourseAccessCalls = 0;
  canRate = false;
  savedRating = null;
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
  query = "linhas=quickstart";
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
  query = "aba=sobre";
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
  query = "aba=sobre";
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
  query = "capitulo=1";
  render(<CourseView course={{ ...COURSE, status: "published" }} />);
  assert.equal(screen.getByRole("radio", { name: "Chapters" }).getAttribute("aria-checked"), "true");
  assert.ok(screen.getByText(/^Chapters › Ch\. 1 · \S/));
  assert.equal(screen.getAllByRole("link", { name: "Continue" }).length, 1);
  assert.ok(screen.getByRole("link", { name: "All chapters" }));
  assert.equal(screen.queryByText("Solid opening."), null);
});
