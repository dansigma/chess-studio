import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, render, screen } from "@testing-library/react";

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/courses",
    useSearchParams: () => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search),
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      rpc: async () => ({ data: [] }),
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
      auth: {
        getUser: async () => ({ data: { user: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
    }),
  },
});

mock.module("@/src/courses/publish.ts", {
  namedExports: {
    currentUserRole: async () => null,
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
      progress: {},
      moveProgress: {},
      admin: false,
      isAdmin: false,
      ready: true,
      signedIn: false,
      userId: null,
      source: "browser" as const,
      refreshProgress: () => {},
    }),
  },
});

const { CatalogView } = await import("./CatalogView.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

function setUrl(url: string) {
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(url);
}

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "en" },
    });
  });
});

test("SIG-1721: a guest's catalog sign-in link keeps the active filters", () => {
  setUrl("http://localhost/courses?q=london&color=white");
  render(<CatalogView courses={[]} />);
  const link = screen.getByRole("link", { name: "Sign in" });
  assert.equal(
    link.getAttribute("href"),
    "/login?next=%2Fcourses%3Fq%3Dlondon%26color%3Dwhite",
  );
});

test("SIG-1721: without filters the catalog sign-in link returns to /courses", () => {
  setUrl("http://localhost/courses");
  render(<CatalogView courses={[]} />);
  const link = screen.getByRole("link", { name: "Sign in" });
  assert.equal(link.getAttribute("href"), "/login?next=%2Fcourses");
});
