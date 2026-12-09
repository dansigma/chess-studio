import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Course } from "@/src/courses/types.ts";
import type { SessionCourseAccess } from "@/src/courses/session-course.ts";

// SIG-1727: the lesson route shares the archived fallback (and its soft
// 404) with the course route, so it gets the same session check: an
// unreadable slug throws notFound, a readable one still resolves in the
// browser. Assertions run on the returned element tree.
const NOT_FOUND_SENTINEL = "NEXT_NOT_FOUND";

const loadCourseState: {
  result: { course: Course | null; notice: string | null } | Error;
} = { result: { course: null, notice: null } };
const sessionState: { result: SessionCourseAccess } = { result: "missing" };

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

mock.module("@/src/courses/session-course.ts", {
  namedExports: {
    sessionCourseAccess: async () => sessionState.result,
  },
});

const { default: LessonPage } = await import("./page.tsx");
const { ArchivedCourseFallback } = await import("@/src/courses/ArchivedCourseFallback.tsx");

const params = { params: Promise.resolve({ slug: "london", variationId: "v1" }) };

test("unknown slug (session reads nothing) throws notFound", async () => {
  loadCourseState.result = { course: null, notice: null };
  sessionState.result = "missing";
  await assert.rejects(() => LessonPage(params), new RegExp(NOT_FOUND_SENTINEL));
});

test("archived course readable with the session renders the browser fallback", async () => {
  loadCourseState.result = { course: null, notice: null };
  sessionState.result = "readable";
  const element = await LessonPage(params);
  assert.equal(element.type, ArchivedCourseFallback);
  assert.deepEqual(element.props, { slug: "london", variationId: "v1" });
});
