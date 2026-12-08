import assert from "node:assert/strict";
import { mock, test } from "node:test";
import { redirect } from "@/src/test-utils/stubs/next-navigation.ts";

mock.module("next/navigation", {
  namedExports: {
    redirect,
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    usePathname: () => "/courses/admin",
    useSearchParams: () => new URLSearchParams(),
    useParams: () => ({}),
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => null,
  },
});

const realPublish = await import("@/src/courses/publish.ts");
mock.module("@/src/courses/publish.ts", {
  namedExports: {
    ...realPublish,
    currentUserCanAuthor: async () => false,
  },
});

mock.module("@/app/admin/courses/actions.ts", {
  namedExports: {
    getReviewCourseAction: async () => ({ ok: false as const, code: "forbidden" as const }),
  },
});

const { metadata } = await import("./page.tsx");

// SIG-1711: author-only route, kept out of the index like app/admin/**.
test("courses/admin metadata is noindex, nofollow", () => {
  assert.deepEqual(metadata.robots, { index: false, follow: false });
});
