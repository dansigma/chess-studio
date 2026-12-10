import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { usePreferencesStore } from "@/src/store/preferences-store.ts";

// SIG-1735: the root boundaries render the friendly localized page (retry +
// home) and report the error via the client reporter (captured here at the
// sendBeacon boundary). The courses boundary keeps its UI and also reports.
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/courses",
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

const { default: RootError } = await import("./error.tsx");
const { default: GlobalError } = await import("./global-error.tsx");
const { default: CoursesError } = await import("./courses/error.tsx");

const sent: Array<{ url: string; body: Record<string, unknown> }> = [];

before(() => {
  setupDom();
  usePreferencesStore.setState({ locale: "pt-br", localeExplicit: true });
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, data: string) => {
      sent.push({ url, body: JSON.parse(data) as Record<string, unknown> });
      return true;
    },
  });
});
after(() => teardownDom());
afterEach(() => {
  cleanup();
  sent.length = 0;
});

test("root error boundary shows the friendly page, retries via reset and reports kind=boundary", () => {
  let retried = false;
  render(<RootError error={new Error("root boom test")} reset={() => { retried = true; }} />);
  assert.ok(screen.getByRole("heading", { name: "Algo deu errado" }));
  const retry = screen.getByRole("button", { name: "Tentar novamente" });
  fireEvent.click(retry);
  assert.equal(retried, true);
  assert.equal(screen.getByRole("link", { name: "Início" }).getAttribute("href"), "/");
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.url, "/api/client-error");
  assert.equal(sent[0]?.body.kind, "boundary");
  assert.equal(sent[0]?.body.message, "root boom test");
});

test("global error boundary renders its own document, retries and reports kind=global-error", () => {
  let retried = false;
  render(<GlobalError error={new Error("global boom test")} reset={() => { retried = true; }} />);
  assert.ok(screen.getByRole("heading", { name: "Algo deu errado" }));
  fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
  assert.equal(retried, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.body.kind, "global-error");
  assert.equal(sent[0]?.body.message, "global boom test");
});

test("courses error boundary keeps its UI and reports kind=boundary", () => {
  let retried = false;
  render(
    <CoursesError
      error={new Error("courses boom test")}
      reset={() => { retried = true; }}
    />,
  );
  assert.ok(screen.getByRole("heading", { name: "Não foi possível carregar os cursos." }));
  fireEvent.click(screen.getByRole("button", { name: "Tentar novamente" }));
  assert.equal(retried, true);
  assert.equal(sent.length, 1);
  assert.equal(sent[0]?.body.kind, "boundary");
  assert.equal(sent[0]?.body.message, "courses boom test");
});
