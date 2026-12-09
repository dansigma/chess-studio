import assert from "node:assert/strict";
import { mock, test } from "node:test";
import type { Course } from "@/src/courses/types.ts";

const loadCourseState: {
  result: { course: Course | null; notice: string | null } | Error;
} = { result: { course: null, notice: null } };

mock.module("next/navigation", {
  namedExports: {
    notFound: (): never => {
      throw new Error("NEXT_NOT_FOUND");
    },
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    usePathname: () => "/courses/london/revisar",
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

const { generateMetadata } = await import("./page.tsx");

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

// SIG-1711: review sessions are per-student progress — both metadata
// branches must be noindex, nofollow.
test("found course: generateMetadata is noindex, nofollow with the course title", async () => {
  loadCourseState.result = { course: COURSE, notice: null };
  const metadata = await generateMetadata({ params: Promise.resolve({ slug: "london" }) });
  assert.deepEqual(metadata, {
    title: "Revisar · London System",
    robots: { index: false, follow: false },
  });
});

test("missing course: generateMetadata is noindex, nofollow", async () => {
  loadCourseState.result = { course: null, notice: null };
  const metadata = await generateMetadata({ params: Promise.resolve({ slug: "missing" }) });
  assert.deepEqual(metadata, {
    title: "Revisão não encontrada",
    robots: { index: false, follow: false },
  });
});

test("load failure: generateMetadata falls into the noindex not-found branch", async () => {
  loadCourseState.result = new Error("Course could not be loaded.");
  const metadata = await generateMetadata({ params: Promise.resolve({ slug: "broken" }) });
  assert.deepEqual(metadata, {
    title: "Revisão não encontrada",
    robots: { index: false, follow: false },
  });
});
