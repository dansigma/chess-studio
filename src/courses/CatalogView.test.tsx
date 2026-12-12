import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/courses",
    useSearchParams: () => new URLSearchParams(typeof window === "undefined" ? "" : window.location.search),
  },
});

// SIG-1796: mutable wishlist seams so one file can cover guest and
// signed-in toggles. The signed-in user drives both the course-data mock
// and the wishlist table below.
let signedInUserId: string | null = null;
let wishlistRemote: string[] = [];
let wishlistInsertError: { code?: string; message?: string } | null = null;
let wishlistInserts: Array<Record<string, string>> = [];

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      rpc: async () => ({ data: [] }),
      from: (table: string) => {
        if (table === "course_wishlist") {
          return {
            select: () => ({
              eq: async () => ({
                data: wishlistRemote.map((course_id) => ({ course_id })),
                error: null,
              }),
            }),
            insert: async (row: Record<string, string>) => {
              wishlistInserts.push(row);
              return { error: wishlistInsertError };
            },
            delete: () => ({
              eq: () => ({ eq: async () => ({ error: null }) }),
            }),
          };
        }
        return {
          select: () => ({
            eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
          }),
        };
      },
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
      signedIn: signedInUserId !== null,
      userId: signedInUserId,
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
  signedInUserId = null;
  wishlistRemote = [];
  wishlistInsertError = null;
  wishlistInserts = [];
  window.localStorage.clear();
  act(() => {
    useStudioStore.setState({
      settings: { ...DEFAULT_SETTINGS, locale: "en" },
    });
  });
});

const COURSE_LONDON = {
  id: "11111111-1111-4111-8111-111111111111",
  slug: "london",
  title: "London System",
  summary: "<p>London.</p>",
  theme: "openings" as const,
  color: "white" as const,
  accessTier: "free" as const,
  priceCents: null,
  level: "beginner" as const,
  eloMin: null,
  eloMax: null,
  language: "pt-br" as const,
  durationMinutes: null,
  chapterCount: 1,
  moveCount: 1,
  variationIds: ["v1"],
  variationTitles: { v1: "Main" },
};
const COURSE_SICILIAN = {
  ...COURSE_LONDON,
  id: "22222222-2222-4222-8222-222222222222",
  slug: "sicilian",
  title: "Sicilian Defense",
  variationIds: ["v2"],
  variationTitles: { v2: "Main" },
};

test("SIG-1721: a guest's catalog sign-in link keeps the active filters", () => {
  setUrl("http://localhost/courses?q=london&color=white");
  render(<CatalogView courses={[]} />);
  const link = screen.getByRole("link", { name: "Sign in" });
  assert.equal(
    link.getAttribute("href"),
    "/login?next=%2Fcourses%3Fq%3Dlondon%26color%3Dwhite",
  );
});

test("SIG-1796: a guest save lands locally at once, then offers sign-in (query preserved) or staying", async () => {
  setUrl("http://localhost/courses?q=london");
  render(<CatalogView courses={[COURSE_LONDON]} />);
  const toggle = await screen.findByRole("button", { name: "Save course London System" });
  await waitFor(() => assert.equal(toggle.hasAttribute("disabled"), false));
  await act(async () => {
    toggle.click();
  });
  // Saved locally right away, no account write happened.
  assert.deepEqual(JSON.parse(window.localStorage.getItem("xd-course-wishlist") ?? "[]"), [COURSE_LONDON.id]);
  assert.deepEqual(wishlistInserts, []);
  const savedToggle = await screen.findByRole("button", { name: "Saved London System" });
  assert.equal(savedToggle.getAttribute("aria-pressed"), "true");
  // The offer: sign-in link returns here with the active query…
  assert.ok(screen.getByText(/Saved in this browser/));
  const offerLink = screen
    .getAllByRole("link", { name: "Sign in" })
    .find((link) => link.getAttribute("href")?.startsWith("/login?next="));
  assert.equal(offerLink?.getAttribute("href"), "/login?next=%2Fcourses%3Fq%3Dlondon");
  // …or stay as guest, which keeps the local save and dismisses the offer.
  await act(async () => {
    screen.getByRole("button", { name: "Stay as guest" }).click();
  });
  assert.equal(screen.queryByText(/Saved in this browser/), null);
  assert.equal(screen.getByRole("button", { name: "Saved London System" }).getAttribute("aria-pressed"), "true");
});

test("SIG-1796: the empty Saved filter explains how to add a course", async () => {
  setUrl("http://localhost/courses?salvos=1");
  render(<CatalogView courses={[COURSE_LONDON]} />);
  assert.ok(await screen.findByText("Save a course to find it here later."));
});

test("SIG-1796: ?salvos=1 shows only locally saved courses (guest)", async () => {
  window.localStorage.setItem("xd-course-wishlist", JSON.stringify([COURSE_SICILIAN.id]));
  setUrl("http://localhost/courses?salvos=1");
  render(<CatalogView courses={[COURSE_LONDON, COURSE_SICILIAN]} />);
  assert.ok(await screen.findByRole("button", { name: "Saved Sicilian Defense" }));
  assert.equal(screen.queryByRole("button", { name: /London System$/ }), null);
  assert.ok(screen.getByText("Sicilian Defense"));
  assert.equal(screen.queryByText("London System"), null);
});

test("SIG-1796: a failed account save rolls the toggle back and alerts", async () => {
  signedInUserId = "17960000-0000-4000-8000-000000000001";
  wishlistInsertError = { code: "42501", message: "rls" };
  setUrl("http://localhost/courses");
  render(<CatalogView courses={[COURSE_LONDON]} />);
  const toggle = await screen.findByRole("button", { name: "Save course London System" });
  await waitFor(() => assert.equal(toggle.hasAttribute("disabled"), false));
  await act(async () => {
    toggle.click();
  });
  assert.deepEqual(wishlistInserts, [{ user_id: signedInUserId, course_id: COURSE_LONDON.id }]);
  const alert = await screen.findByRole("alert");
  assert.match(alert.textContent ?? "", /previous saved list was restored/);
  assert.equal(screen.getByRole("button", { name: "Save course London System" }).getAttribute("aria-pressed"), "false");
  assert.deepEqual(JSON.parse(window.localStorage.getItem("xd-course-wishlist") ?? "[]"), []);
});

test("SIG-1721: without filters the catalog sign-in link returns to /courses", () => {
  setUrl("http://localhost/courses");
  render(<CatalogView courses={[]} />);
  const link = screen.getByRole("link", { name: "Sign in" });
  assert.equal(link.getAttribute("href"), "/login?next=%2Fcourses");
});
