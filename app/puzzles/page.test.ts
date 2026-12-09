import assert from "node:assert/strict";
import { mock, test } from "node:test";

// The page imports the dashboard (which transitively imports navigation
// hooks); stub the hooks so the module graph links without a runtime.
mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    usePathname: () => "/puzzles",
    useSearchParams: () => new URLSearchParams(),
  },
});

const { metadata } = await import("./page.tsx");

// SIG-1731: the server (pt-BR) title/description name the feature
// "Exercícios", mirroring the /puzzles/play metadata test.
test("puzzles metadata keeps its title and description", () => {
  assert.equal(metadata.title, "Exercícios");
  assert.equal(
    metadata.description,
    "Tática ranqueada, exercício do dia, sequências e rush de 3 minutos.",
  );
});
