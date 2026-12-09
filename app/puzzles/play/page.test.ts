import assert from "node:assert/strict";
import { mock, test } from "node:test";

// The page imports the trainer (which transitively imports navigation
// hooks); stub the hooks so the module graph links without a runtime.
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    usePathname: () => "/puzzles/play",
    useSearchParams: () => new URLSearchParams(),
  },
});

const { metadata } = await import("./page.tsx");

// SIG-1711: /puzzles/play duplicates the /puzzles title and has thin
// content — noindex it, but keep following its links.
test("puzzles/play metadata is noindex, follow", () => {
  assert.deepEqual(metadata.robots, { index: false, follow: true });
});

test("puzzles/play metadata keeps its title and description", () => {
  assert.equal(metadata.title, "Exercícios");
  assert.equal(
    metadata.description,
    "Tática ranqueada, exercício do dia, sequências e rush de 3 minutos.",
  );
});
