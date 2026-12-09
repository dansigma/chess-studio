// SIG-1713: `/` is an indexable pt-BR landing page (200, no redirect),
// rendered from the cookie-free public client so it stays static/ISR.
// Supabase unavailable/misconfigured degrades to the hero without the
// course section instead of failing the page.
import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";
import { createFakeSupabase, mockSupabaseModules, type FakeSupabaseState } from "@/src/test-utils/route-test.ts";
import { redirect } from "@/src/test-utils/stubs/next-navigation.ts";

const supabaseState: FakeSupabaseState = {};

mock.module("next/navigation", {
  namedExports: {
    redirect,
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/",
  },
});

mockSupabaseModules(supabaseState);

mock.module("@/src/lib/supabase/client.ts", {
  namedExports: {
    createBrowserSupabase: () => null,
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

const { default: Home, metadata, revalidate } = await import("./page.tsx");

function courseRow(overrides: Record<string, unknown> = {}) {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "aberturas-basicas",
    title: "Aberturas Básicas",
    summary: "<p>Os fundamentos das aberturas.</p>",
    cover_url: null,
    video_url: null,
    theme: "openings",
    color: "white",
    outline: [],
    published_at: "2026-01-01T00:00:00.000Z",
    status: "published",
    access_tier: "free",
    price_cents: null,
    currency: "BRL",
    author_display_name: "Ada Jogadora",
    review_note: null,
    level: "beginner",
    elo_min: null,
    elo_max: null,
    language: "pt-br",
    duration_minutes: 90,
    elo_best_min: null,
    elo_best_max: null,
    stats: null,
    author_title: null,
    author_rating: null,
    author_photo_url: null,
    ...overrides,
  };
}

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

test("metadata is pt-BR with a canonical root and the page ISR-revalidates", () => {
  assert.equal(revalidate, 300);
  assert.deepEqual(metadata.title, { absolute: "Xadrez Digital – análise de xadrez com engine" });
  assert.match(String(metadata.description ?? ""), /engine/);
  assert.deepEqual(metadata.alternates, { canonical: "https://xadrez.digital/" });
  const og = metadata.openGraph as Record<string, unknown>;
  assert.equal(og.url, "https://xadrez.digital/");
  assert.equal(og.locale, "pt_BR");
  assert.equal(Object.hasOwn(og, "images"), false);
});

test("renders the landing with published-course cards and no redirect (drafts filtered out)", async () => {
  // The fake ignores the `.eq("status", "published")` filter like the real
  // client would only after the server applies it; the page re-checks
  // `isPublishedCourse` itself (SIG-861), so the draft row must not card.
  supabaseState.public = createFakeSupabase({
    tables: {
      courses: {
        selectRows: [
          courseRow(),
          courseRow({
            id: "33333333-3333-4333-8333-333333333333",
            slug: "rascunho-secreto",
            title: "Rascunho Secreto",
            status: "draft",
            published_at: null,
          }),
        ],
      },
    },
  });
  try {
    const element = await Home();
    render(element);
    assert.ok(screen.getByRole("heading", { level: 1 }));
    assert.equal(screen.getByRole("link", { name: "Abrir o Studio" }).getAttribute("href"), "/studio");
    assert.equal(screen.getByRole("link", { name: "Ver cursos" }).getAttribute("href"), "/courses");
    assert.equal(screen.getByRole("link", { name: "Treinar exercícios" }).getAttribute("href"), "/puzzles");
    assert.equal(screen.getByRole("link", { name: "Aberturas Básicas" }).getAttribute("href"), "/courses/aberturas-basicas");
    assert.equal(screen.queryByRole("link", { name: "Rascunho Secreto" }), null);
    assert.equal(screen.getByRole("link", { name: "Privacidade" }).getAttribute("href"), "/privacidade");
    assert.equal(screen.getByRole("link", { name: "Termos" }).getAttribute("href"), "/termos");
  } finally {
    cleanup();
  }
});

test("renders the hero without the course section when Supabase is unavailable", async () => {
  supabaseState.public = null;
  try {
    const element = await Home();
    render(element);
    assert.ok(screen.getByRole("heading", { level: 1 }));
    assert.equal(screen.queryByRole("heading", { name: "Cursos publicados" }), null);
    assert.equal(screen.getByRole("link", { name: "Abrir o Studio" }).getAttribute("href"), "/studio");
  } finally {
    cleanup();
  }
});
