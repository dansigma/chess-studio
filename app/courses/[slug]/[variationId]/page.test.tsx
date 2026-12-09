import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Course } from "@/src/courses/types.ts";
import type { CourseSlugLookup } from "@/src/courses/course-existence.ts";

// SIG-1727: the lesson route shares the archived fallback (and its soft
// 404) with the course route, so it gets the same existence check: a
// nonexistent slug throws notFound, an existing one still resolves in
// the browser. Assertions run on the returned element tree.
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
    usePathname: () => "/courses/london/v1",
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

const { default: LessonPage } = await import("./page.tsx");
const { ArchivedCourseFallback } = await import("@/src/courses/ArchivedCourseFallback.tsx");

const params = { params: Promise.resolve({ slug: "london", variationId: "v1" }) };

test("nonexistent slug throws notFound", async () => {
  loadCourseState.result = { course: null, notice: null };
  lookupState.result = "missing";
  await assert.rejects(() => LessonPage(params), new RegExp(NOT_FOUND_SENTINEL));
});

test("missing-schema notice renders the notice and the fallback instead of 404ing", async () => {
  lookupState.calls = 0;
  lookupState.result = "missing";
  loadCourseState.result = { course: null, notice: "Published courses are not available yet." };
  const element = await LessonPage(params);
  const children = (element.props as {
    children: Array<{ type: unknown; props: { children?: string } }>;
  }).children;
  assert.equal(children[0].type, "p");
  assert.equal(children[0].props.children, "Published courses are not available yet.");
  assert.equal(children[1].type, ArchivedCourseFallback);
  assert.deepEqual(children[1].props, { slug: "london", variationId: "v1" });
  assert.equal(lookupState.calls, 0, "the notice branch must not consult the existence lookup");
});

test("existing archived course renders the browser fallback", async () => {
  loadCourseState.result = { course: null, notice: null };
  lookupState.result = "exists";
  const element = await LessonPage(params);
  assert.equal(element.type, ArchivedCourseFallback);
  assert.deepEqual(element.props, { slug: "london", variationId: "v1" });
});
