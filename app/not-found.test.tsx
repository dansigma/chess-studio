import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";
import { usePreferencesStore } from "@/src/store/preferences-store.ts";

// SIG-1727: the root 404 boundary carries explicit noindex metadata (the
// pt-BR site default — server metadata cannot follow the client locale),
// and composes the shared header, the localized body and the footer. The
// header renders for real under the same boundary mocks the shared-board
// page suite uses.
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/nao-existe-xyz",
    useSearchParams: () => new URLSearchParams(),
  },
});

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: { createBrowserSupabase: () => null },
});

mock.module("@/src/courses/publish.ts", {
  namedExports: { currentUserRole: async () => null },
});

mock.module("@/app/admin/courses/actions.ts", {
  namedExports: {
    reviewQueueCountAction: async () => ({ ok: true as const, data: { count: 0 } }),
  },
});

const { default: RootNotFound, metadata } = await import("./not-found.tsx");

before(() => {
  setupDom();
  usePreferencesStore.setState({ locale: "pt-br", localeExplicit: true });
});
after(() => teardownDom());
afterEach(() => cleanup());

test("root 404 metadata is the noindex pt-BR default", () => {
  assert.equal(metadata.title, "Página não encontrada");
  assert.deepEqual(metadata.robots, { index: false, follow: false });
});

test("renders the shared header, the branded body and the footer", () => {
  render(<RootNotFound />);
  assert.ok(screen.getByRole("banner"), "site header");
  assert.ok(screen.getByRole("heading", { name: "Página não encontrada" }));
  const main = screen.getByRole("main");
  assert.equal(main.querySelector('a[href="/"]')?.textContent, "Início");
  assert.equal(main.querySelector('a[href="/courses"]')?.textContent, "Cursos");
  assert.equal(main.querySelector('a[href="/puzzles"]')?.textContent, "Exercícios");
  assert.equal(main.querySelector('a[href="/studio"]')?.textContent, "Studio");
  assert.ok(screen.getByRole("contentinfo"), "site footer");
});
