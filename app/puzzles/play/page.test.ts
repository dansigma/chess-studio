import assert from "node:assert/strict";
import { Suspense, type ReactElement } from "react";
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

const { default: PuzzlePlayPage, metadata } = await import("./page.tsx");
const { TrainerShell, TrainerSkeleton } = await import("@/src/puzzles/TrainerSkeleton");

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

// SIG-1779: Suspense fallback paints the shared TrainerShell + neutral
// TrainerSkeleton instead of a blank screen, so 100cqh on lg+ matches
// the hydrated trainer with no layout jump.
test("puzzles/play Suspense fallback renders TrainerShell with neutral TrainerSkeleton", () => {
  const tree = PuzzlePlayPage() as ReactElement<{
    fallback: ReactElement<{ children: ReactElement<{ boardTheme?: unknown }> }>;
  }>;
  assert.equal(tree.type, Suspense);
  const fallback = tree.props.fallback;
  assert.equal(fallback.type, TrainerShell);
  const skeleton = fallback.props.children;
  assert.equal(skeleton.type, TrainerSkeleton);
  assert.equal(skeleton.props.boardTheme, undefined);
});
