import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Course } from "@/src/courses/types.ts";
import type { CourseSlugLookup } from "@/src/courses/course-existence.ts";

// SIG-1727: a slug the public read misses 404s for real when it does not
// exist; an existing (archived/beta/…) course still resolves through the
// browser fallback, and a published course never consults the existence
// lookup. Assertions run on the returned element tree (the real
// CourseView/ArchivedCourseFallback components, by identity).
const NOT_FOUND_SENTINEL = "NEXT_NOT_FOUND";

const loadCourseState: {
  result: { course: Course | null; notice: string | null } | Error;
} = { result: { course: null, notice: null } };
const lookupState: { result: CourseSlugLookup; calls: number } = { result: "missing", calls: 0 };

mock.module("next/navigation", {
  namedExports: {
    notFound: (): never => {
      throw new Error(NOT_FOUND_SENTINEL);
    },
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/courses/london",
    useSearchParams: () => new URLSearchParams(),
  },
});

mock.module("@/src/courses/load-course.ts", {
  namedExports: {
    loadCourse: async () => {
      if (loadCourseState.result instanceof Error) {
        throw loadCourseState.result;
      }
      return loadCourseState.result;
    },
  },
});

mock.module("@/src/courses/course-existence.ts", {
  namedExports: {
    courseSlugLookup: async () => {
      lookupState.calls += 1;
      return lookupState.result;
    },
  },
});

const { default: CoursePage } = await import("./page.tsx");
const { CourseView } = await import("@/src/courses/CourseView.tsx");
const { ArchivedCourseFallback } = await import("@/src/courses/ArchivedCourseFallback.tsx");

const COURSE: Course = {
  id: "course-1",
  slug: "london",
  title: "London System",
  summary: "Solid setups.",
  theme: "openings",
  color: "white",
  chapters: [],
  status: "published",
  accessTier: "free",
  priceCents: null,
  level: "beginner",
  eloMin: null,
  eloMax: null,
  language: "pt-br",
  durationMinutes: null,
};

const params = { params: Promise.resolve({ slug: "london" }) };

test("published course renders the course view without the existence lookup", async () => {
  lookupState.calls = 0;
  loadCourseState.result = { course: COURSE, notice: null };
  const element = await CoursePage(params);
  // No notice: the fragment's rendered child is the CourseView element
  // (the notice ternary contributes a null sibling).
  const children = (element.props as { children: Array<{ type: unknown; props: { course: Course } } | null> }).children;
  const child = children.find((c) => c !== null);
  assert.equal(child?.type, CourseView);
  assert.equal(child?.props.course, COURSE);
  assert.equal(lookupState.calls, 0);
});

test("nonexistent slug throws notFound", async () => {
  loadCourseState.result = { course: null, notice: null };
  lookupState.result = "missing";
  lookupState.calls = 0;
  await assert.rejects(() => CoursePage(params), new RegExp(NOT_FOUND_SENTINEL));
  assert.equal(lookupState.calls, 1);
});

test("existing archived course renders the browser fallback", async () => {
  loadCourseState.result = { course: null, notice: null };
  lookupState.result = "exists";
  const element = await CoursePage(params);
  assert.equal(element.type, ArchivedCourseFallback);
  assert.deepEqual(element.props, { slug: "london" });
});

test("missing-schema notice renders the notice and the fallback instead of 404ing", async () => {
  lookupState.calls = 0;
  lookupState.result = "missing";
  loadCourseState.result = { course: null, notice: "Published courses are not available yet." };
  const element = await CoursePage(params);
  const children = (element.props as {
    children: Array<{ type: unknown; props: { children?: string } }>;
  }).children;
  assert.equal(children[0].type, "p");
  assert.equal(children[0].props.children, "Published courses are not available yet.");
  assert.equal(children[1].type, ArchivedCourseFallback);
  assert.equal(lookupState.calls, 0, "the notice branch must not consult the existence lookup");
});

test("a failed existence lookup still renders the browser fallback", async () => {
  loadCourseState.result = { course: null, notice: null };
  lookupState.result = "unavailable";
  const element = await CoursePage(params);
  assert.equal(element.type, ArchivedCourseFallback);
});

test("a load failure propagates instead of 404ing", async () => {
  loadCourseState.result = new Error("Course could not be loaded.");
  await assert.rejects(() => CoursePage(params), /Course could not be loaded/);
});
