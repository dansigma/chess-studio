// SIG-1745: on /login the side-panel tagline rendered as an <h2> before
// the form's <h1>. It is now a paragraph; the page keeps exactly one
// <main> (the skip-link target) and the form heading is the first heading.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";

// Same chrome mocks as CatalogView.test so the real site header/footer
// render around the layout without a Supabase session or router.
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/login",
    useSearchParams: () => new URLSearchParams(),
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => ({
      auth: {
        getUser: async () => ({ data: { user: null }, error: null }),
        onAuthStateChange: () => ({ data: { subscription: { unsubscribe() {} } } }),
      },
      from: () => ({
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      }),
    }),
  },
});

mock.module("@/src/courses/publish.ts", {
  namedExports: {
    currentUserRole: async () => null,
  },
});

const { AuthLayout } = await import("./AuthLayout.tsx");

before(() => setupDom());
after(async () => {
  await teardownDom();
});

test("tagline is not a heading before the form h1; main is the skip target", () => {
  try {
    const { container } = render(
      <AuthLayout>
        <h1>Sign in</h1>
        <p>Form</p>
      </AuthLayout>,
    );
    const headings = [...container.querySelectorAll("h1,h2,h3,h4,h5,h6")];
    assert.deepEqual(
      headings.map((h) => h.tagName.toLowerCase()),
      ["h1"],
      "only the form heading renders (the tagline is a paragraph)",
    );
    const mains = container.querySelectorAll("main");
    assert.equal(mains.length, 1);
    assert.equal(mains[0]?.getAttribute("id"), "main-content");
    assert.equal(mains[0]?.getAttribute("tabindex"), "-1");
    assert.ok(screen.getByRole("heading", { level: 1, name: "Sign in" }));
  } finally {
    cleanup();
  }
});
