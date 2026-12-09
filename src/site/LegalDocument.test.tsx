// SIG-1745: legal pages must not skip heading levels (the PT-BR h1 was
// followed straight by h3 sections), must expose exactly one <main>
// (the skip-link target), and their nav links need 24px tap targets.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";

// Same chrome mocks as CatalogView.test: the real site header/footer
// render around the document without a Supabase session or router.
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/termos",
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

const { LegalDocument } = await import("./LegalDocument.tsx");
const { TERMS_EN, TERMS_PT } = await import("@/src/lib/legal/terms.ts");
const { PRIVACY_EN, PRIVACY_PT } = await import("@/src/lib/legal/privacy.ts");

before(() => setupDom());
after(async () => {
  await teardownDom();
});

function headingLevels(root: HTMLElement): number[] {
  return [...root.querySelectorAll("h1,h2,h3,h4,h5,h6")].map((el) =>
    Number(el.tagName[1]),
  );
}

function assertHeadingOrder(root: HTMLElement) {
  const levels = headingLevels(root);
  assert.ok(levels.length > 2, "legal document renders headings");
  assert.equal(levels[0], 1, "first heading is the h1");
  for (let i = 1; i < levels.length; i += 1) {
    assert.ok(
      levels[i]! <= levels[i - 1]! + 1,
      `heading level jumps from h${levels[i - 1]} to h${levels[i]} at index ${i}`,
    );
  }
}

test("terms: one main (the skip target) and no skipped heading levels", () => {
  try {
    const { container } = render(<LegalDocument pt={TERMS_PT} en={TERMS_EN} />);
    const mains = container.querySelectorAll("main");
    assert.equal(mains.length, 1);
    assert.equal(mains[0]?.getAttribute("id"), "main-content");
    assert.equal(mains[0]?.getAttribute("tabindex"), "-1");
    assertHeadingOrder(container);
    // PT-BR sections are h2 under the h1; English sections h3 under its h2.
    const levels = headingLevels(container);
    assert.ok(levels.includes(2) && levels.includes(3));
  } finally {
    cleanup();
  }
});

test("privacy: one main (the skip target) and no skipped heading levels", () => {
  try {
    const { container } = render(<LegalDocument pt={PRIVACY_PT} en={PRIVACY_EN} />);
    assert.equal(container.querySelectorAll("main").length, 1);
    assertHeadingOrder(container);
  } finally {
    cleanup();
  }
});

test("language/document nav links keep a 24px tap target", () => {
  try {
    const { container } = render(<LegalDocument pt={TERMS_PT} en={TERMS_EN} />);
    const nav = container.querySelector('nav[aria-label="Idioma / Language"]');
    assert.ok(nav);
    const links = [...nav.querySelectorAll("a")];
    assert.equal(links.length, 4);
    for (const link of links) {
      assert.match(link.className, /min-h-6/);
      assert.match(link.className, /min-w-6/);
    }
  } finally {
    cleanup();
  }
});

test("credit links keep a 24px tap target", () => {
  try {
    const { container } = render(<LegalDocument pt={TERMS_PT} en={TERMS_EN} />);
    const creditLinks = [...container.querySelectorAll("dd a")];
    assert.ok(creditLinks.length > 0, "credits section renders links");
    for (const link of creditLinks) {
      assert.match(link.className, /min-h-6/);
      assert.match(link.className, /underline/);
    }
  } finally {
    cleanup();
  }
});
