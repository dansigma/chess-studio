import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";
import type { SharedBoardLoad } from "@/src/lib/shared-board-server.ts";
import type { SharedBoardSnapshot } from "@/src/lib/shared-board-snapshot.ts";

// The page resolves the snapshot through the (mocked) server loader; the
// chrome/viewer render for real, with the same boundary mocks the
// coach-invite page suite uses for SiteHeader.
const holder: { result: SharedBoardLoad } = { result: { status: "unavailable" } };

mock.module("next/navigation", {
  namedExports: {
    notFound: (): never => {
      throw new Error("NEXT_NOT_FOUND");
    },
    useRouter: () => ({ push: () => {} }),
    usePathname: () => "/shared/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    useSearchParams: () => new URLSearchParams(),
  },
});

mock.module("@/src/lib/shared-board-server", {
  namedExports: {
    loadSharedBoardSnapshot: async () => holder.result,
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

mock.module("react-chessboard", {
  namedExports: {
    Chessboard: () => <span data-testid="board" />,
    // piece-sets.tsx imports this at module load; the stub board ignores it.
    defaultPieces: {},
  },
});

const { default: SharedBoardPage, generateMetadata } = await import("./page.tsx");
const { metadata: notFoundMetadata } = await import("./not-found.tsx");

const originalFetch = globalThis.fetch;
before(() => setupDom());
after(() => {
  globalThis.fetch = originalFetch;
  teardownDom();
});
afterEach(() => cleanup());

const TOKEN = "a".repeat(64);
const SNAPSHOT: SharedBoardSnapshot = {
  title: "Opening prep",
  pgn: '[White "Alice Silva"]\n[Black "Bob Reis"]\n\n1. e4 e5 *\n',
  orientation: "black",
};
const params = { params: Promise.resolve({ token: TOKEN }) };

test("generateMetadata titles a live link with the players and stays noindex", async () => {
  holder.result = { status: "ok", snapshot: SNAPSHOT };
  const metadata = await generateMetadata(params);
  assert.equal(metadata.title, "Alice Silva vs Bob Reis");
  assert.deepEqual(metadata.robots, { index: false, follow: false });
  assert.equal(metadata.referrer, "no-referrer");
});

test("generateMetadata for a dead token is the noindex fallback", async () => {
  holder.result = { status: "not_found" };
  const metadata = await generateMetadata(params);
  assert.equal(metadata.title, "Tabuleiro compartilhado indisponível");
  assert.equal(metadata.openGraph, undefined);
});

// OCR (SIG-1724): the 404 boundary must carry the shared page's policy —
// Next auto-injects `noindex` on 404s, but `no-referrer`/`nofollow` and
// the title only survive if the boundary exports them itself.
test("not-found boundary metadata keeps noindex + no-referrer policy", () => {
  assert.equal(notFoundMetadata.title, "Tabuleiro compartilhado indisponível");
  assert.deepEqual(notFoundMetadata.robots, { index: false, follow: false });
  assert.equal(notFoundMetadata.referrer, "no-referrer");
});

test("dead token: the page throws notFound (404 boundary)", async () => {
  holder.result = { status: "not_found" };
  await assert.rejects(() => SharedBoardPage(params), /NEXT_NOT_FOUND/);
});

test("live token: the viewer renders the server-resolved snapshot (pt-BR default)", async () => {
  holder.result = { status: "ok", snapshot: SNAPSHOT };
  render(await SharedBoardPage(params));
  assert.ok(screen.getByRole("heading", { name: "Opening prep" }));
  assert.ok(screen.getByText("Alice Silva vs Bob Reis"));
  assert.ok(screen.getByRole("button", { name: "Abrir no Studio grátis" }));
});

test("lookup failure: the viewer falls back to its client fetch and dead-ends branded", async () => {
  holder.result = { status: "unavailable" };
  let fetchCalls = 0;
  globalThis.fetch = (async () => {
    fetchCalls += 1;
    return new Response(JSON.stringify({ error: "not_found" }), { status: 404 });
  }) as typeof fetch;
  render(await SharedBoardPage(params));
  assert.ok(await screen.findByText("Este link não está mais disponível"));
  assert.equal(fetchCalls, 1, "the fallback fetch must not retry after a 404");
  assert.ok(screen.getByRole("link", { name: "Abrir o Studio" }));
});
