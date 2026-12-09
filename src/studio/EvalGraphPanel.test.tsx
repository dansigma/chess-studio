import assert from "node:assert/strict";
import { after, afterEach, before, test, mock } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render } from "@testing-library/react";

mock.module("@/src/engine/shared-engine", {
  namedExports: {
    acquire: () => ({
      analyze: () => undefined,
      stop: () => undefined,
      subscribe: () => () => undefined,
      release: () => undefined,
    }),
  },
});

const {
  EvalGraphPanel,
  EvalSparkline,
  formatGraphMoveLabel,
  computeAxisTicks,
  graphDisplayPawns,
} = await import("./EvalGraphPanel.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");
const { importPgn } = await import("@/src/chess/pgn.ts");
const { START_FEN, fenKey, moveNumberForPath, plyColor, variationPoints } = await import(
  "@/src/chess/tree.ts"
);

function seedLineWithMixedEvals(): void {
  const imported = importPgn(`[Event "MixedEval"]\n\n1. e4 e5 2. Nf3 *`);
  const points = variationPoints(imported.tree, imported.path);
  const evals = [0.2, 1.5, -1.2, 0.8];
  const evalByFen: Record<string, { pawns: number; label: string; depth: number }> = {};
  points.forEach((point, index) => {
    const pawns = evals[index] ?? 0;
    evalByFen[fenKey(point.fen)] = {
      pawns,
      label: pawns >= 0 ? `+${pawns.toFixed(1)}` : pawns.toFixed(1),
      depth: 12,
    };
  });

  useStudioStore.setState({
    boards: [
      {
        id: "eval-board",
        remoteId: null,
        title: imported.title,
        tree: imported.tree,
        path: imported.path,
        headers: imported.headers,
        orientation: "white" as const,
        repertoireColor: null,
        dirty: false,
        preview: false,
      },
    ],
    activeBoardId: "eval-board",
    settings: { ...DEFAULT_SETTINGS, locale: "en" },
    evalByFen,
    setupMode: false,
    workspaceView: "studio",
  });
}

before(() => {
  setupDom();
  (globalThis as Record<string, unknown>).ResizeObserver ??= class {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
});

after(() => {
  teardownDom();
});

afterEach(() => {
  cleanup();
});

test("SIG-1399: EvalGraphPanel splits area fills at zeroY with distinct clipPaths for White and Black advantage", () => {
  seedLineWithMixedEvals();
  const { container } = render(<EvalGraphPanel />);

  const clipPaths = Array.from(container.querySelectorAll("clipPath"));
  assert.equal(clipPaths.length, 2, "two clipPaths (above and below zeroY)");
  const clipIds = clipPaths.map((node) => node.getAttribute("id") ?? "");
  assert.notEqual(clipIds[0], clipIds[1], "clipPath ids are distinct");
  for (const id of clipIds) {
    assert.ok(id.length > 0 && !id.includes(":"), `clipPath id "${id}" is non-empty and colon-free`);
  }

  const paths = Array.from(container.querySelectorAll("svg > path"));
  const clippedAreas = paths.filter((node) => node.hasAttribute("clip-path"));
  assert.equal(clippedAreas.length, 2, "two clipped area paths");

  const fills = clippedAreas.map((node) => node.getAttribute("fill"));
  const clips = clippedAreas.map((node) => node.getAttribute("clip-path"));
  assert.notEqual(fills[0], fills[1], "area paths use distinct fills");
  assert.notEqual(clips[0], clips[1], "area paths reference distinct clipPaths");
  assert.deepEqual(fills, ["var(--studio-accent)", "var(--studio-muted)"]);
  assert.deepEqual(clips, [`url(#${clipIds[0]})`, `url(#${clipIds[1]})`]);

  const linePath = paths.find((node) => node.getAttribute("fill") === "none");
  assert.ok(linePath, "line path is preserved");
  assert.equal(linePath!.getAttribute("stroke"), "var(--studio-accent)");
});

test("SIG-1399: EvalGraphPanel and EvalSparkline generate distinct clipPath ids when mounted together", () => {
  seedLineWithMixedEvals();
  const { container } = render(
    <div>
      <EvalGraphPanel />
      <EvalSparkline walk={false} />
    </div>,
  );

  const clipPaths = Array.from(container.querySelectorAll("clipPath"));
  assert.equal(clipPaths.length, 4, "two clipPaths per chart");
  const uniqueIds = new Set(clipPaths.map((node) => node.getAttribute("id")));
  assert.equal(uniqueIds.size, 4, "all four clipPath ids are unique across mounted charts");
});

test("SIG-1749: graphDisplayPawns carries the nearest known eval instead of plotting missing points as 0", () => {
  const points = [{ fen: "A" }, { fen: "B" }, { fen: "C" }, { fen: "D" }, { fen: "E" }];
  const entry = (pawns: number) => ({ pawns, label: `${pawns}`, depth: 12 });
  // Leading unscored points (a review's book band) take the first known eval;
  // a later gap carries the previous one — the review chart's convention.
  assert.deepEqual(graphDisplayPawns(points, { C: entry(2), E: entry(-1) }), [2, 2, 2, 2, -1]);
  assert.deepEqual(graphDisplayPawns(points, { A: entry(0.5) }), [0.5, 0.5, 0.5, 0.5, 0.5]);
  assert.deepEqual(graphDisplayPawns(points, {}), [0, 0, 0, 0, 0]);
});

test("SIG-1749: EvalGraphPanel plots carried evals for unscored leading points, not a flat zero line", () => {
  const imported = importPgn(`[Event "PartialEval"]\n\n1. e4 e5 2. Nf3 *`);
  const points = variationPoints(imported.tree, imported.path);
  // Only the last two positions have evals (as after a review with a book
  // opening): the first points must ride on the first known value.
  const evalByFen: Record<string, { pawns: number; label: string; depth: number }> = {};
  evalByFen[fenKey(points[2].fen)] = { pawns: 1.5, label: "+1.5", depth: 12 };
  evalByFen[fenKey(points[3].fen)] = { pawns: -1.2, label: "-1.2", depth: 12 };
  useStudioStore.setState({
    boards: [
      {
        id: "eval-board-partial",
        remoteId: null,
        title: imported.title,
        tree: imported.tree,
        path: imported.path,
        headers: imported.headers,
        orientation: "white" as const,
        repertoireColor: null,
        dirty: false,
        preview: false,
      },
    ],
    activeBoardId: "eval-board-partial",
    settings: { ...DEFAULT_SETTINGS, locale: "en" },
    evalByFen,
    setupMode: false,
    workspaceView: "studio",
  });

  const { container } = render(<EvalGraphPanel />);
  const linePath = Array.from(container.querySelectorAll("svg > path")).find(
    (node) => node.getAttribute("fill") === "none",
  );
  assert.ok(linePath, "eval line is drawn");
  const ys = [...(linePath.getAttribute("d") ?? "").matchAll(/[\d.]+,([\d.]+)/g)].map((match) => match[1]);
  assert.equal(ys.length, points.length);
  // Points 0-2 share the first known eval's height; point 3 differs.
  assert.equal(ys[0], ys[1]);
  assert.equal(ys[1], ys[2]);
  assert.notEqual(ys[2], ys[3]);
});

test("SIG-1548: formatGraphMoveLabel formats start, White/Black moves, custom FEN, variations, and Black unicode glyphs", () => {
  assert.equal(
    formatGraphMoveLabel(START_FEN, { path: [], san: null }, "english", "en"),
    "Start",
  );
  assert.equal(
    formatGraphMoveLabel(START_FEN, { path: [], san: null }, "english", "pt-br"),
    "Início",
  );
  assert.equal(
    formatGraphMoveLabel(START_FEN, { path: [0], san: "e4" }, "english", "en"),
    "1. e4",
  );
  assert.equal(
    formatGraphMoveLabel(START_FEN, { path: [0, 0], san: "e5" }, "english", "en"),
    "1... e5",
  );

  // Black move in unicode figurine notation uses Black knight glyph (♞), not White (♘).
  assert.equal(
    formatGraphMoveLabel(START_FEN, { path: [0, 0, 0, 0], san: "Nf6" }, "unicode", "en"),
    "2... ♞f6",
  );

  // Custom FEN starting on Black's move 13.
  const customFen = "r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R b KQkq - 0 13";
  assert.equal(
    formatGraphMoveLabel(customFen, { path: [0], san: "O-O" }, "english", "en"),
    "13... O-O",
  );
  assert.equal(
    formatGraphMoveLabel(customFen, { path: [0, 0, 0, 0, 0], san: "Bxd5" }, "english", "en"),
    "15... Bxd5",
  );
  assert.equal(
    formatGraphMoveLabel(
      customFen,
      { path: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], san: "Qe2" },
      "english",
      "en",
    ),
    `${moveNumberForPath(customFen, 14)}${plyColor(customFen, 14) === "w" ? "." : "..."} Qe2`,
  );

  // Variation path after move 2 (e.g. [0, 0, 0, 1] is 2... Nc6 alternative).
  const varPath = [0, 0, 0, 1];
  assert.equal(
    formatGraphMoveLabel(START_FEN, { path: varPath, san: "Bc5" }, "english", "en"),
    `${moveNumberForPath(START_FEN, varPath.length)}${plyColor(START_FEN, varPath.length) === "w" ? "." : "..."} Bc5`,
  );
});

test("SIG-1548: computeAxisTicks places ticks every 5 moves and widens when spacing < 48px", () => {
  const customFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR b KQkq - 0 13";
  // 16 plies starting with Black at move 13: 13.., 14., 14.., 15., 15.., ...
  const points: Array<{ path: number[]; fen: string; san: string | null }> = [
    { path: [], fen: customFen, san: null },
  ];
  for (let ply = 1; ply <= 16; ply += 1) {
    points.push({ path: Array(ply).fill(0), fen: customFen, san: "e4" });
  }
  const wideXs = points.map((_, i) => 28 + i * 40);
  const wideTicks = computeAxisTicks(customFen, points, wideXs);
  assert.deepEqual(
    wideTicks.map((t) => t.move),
    [15, 20],
  );
  // ply 1 = 13..., 2 = 14., 3 = 14..., 4 = 15. -> move 15 starts at index 4.
  assert.equal(wideTicks[0].x, wideXs[4]);

  // Narrow width where 5-move ticks are < 48px apart -> widens to 10-move ticks.
  const narrowXs = points.map((_, i) => 28 + i * 2);
  const narrowTicks = computeAxisTicks(customFen, points, narrowXs);
  assert.deepEqual(
    narrowTicks.map((t) => t.move),
    [20],
  );
});

test("SIG-1548: computeAxisTicks keeps one tick on short lines without a multiple of 5", () => {
  const points: Array<{ path: number[]; fen: string; san: string | null }> = [
    { path: [], fen: START_FEN, san: null },
  ];
  for (let ply = 1; ply <= 6; ply += 1) {
    points.push({ path: Array(ply).fill(0), fen: START_FEN, san: "e4" });
  }
  const xs = points.map((_, i) => 28 + i * 40);
  assert.deepEqual(computeAxisTicks(START_FEN, points, xs), [{ move: 1, x: xs[1] }]);

  const lateFen = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 16";
  const latePoints = points.map((point) => ({ ...point, fen: lateFen }));
  assert.deepEqual(computeAxisTicks(lateFen, latePoints, xs), [{ move: 16, x: xs[1] }]);
  assert.deepEqual(computeAxisTicks(START_FEN, [points[0]], [28]), []);
});

test("SIG-1548: EvalGraphPanel and EvalSparkline show move number and side in tooltip, aria-valuetext, cursor label, and axis ticks", () => {
  const imported = importPgn(
    `[Event "Longer"]\n\n1. e4 e5 2. Nf3 Nc6 3. Bb5 a6 4. Ba4 Nf6 5. O-O Be7 *`,
  );
  const points = variationPoints(imported.tree, imported.path);
  const evalByFen: Record<string, { pawns: number; label: string; depth: number }> = {};
  points.forEach((point, index) => {
    const pawns = (index - 3) * 0.25;
    evalByFen[fenKey(point.fen)] = {
      pawns,
      label: pawns >= 0 ? `+${pawns.toFixed(2)}` : pawns.toFixed(2),
      depth: 12,
    };
  });
  // Place cursor on 2. Nf3 (path [0, 0, 0], index 3).
  useStudioStore.setState({
    boards: [
      {
        id: "eval-board-long",
        remoteId: null,
        title: imported.title,
        tree: imported.tree,
        path: [0, 0, 0],
        headers: imported.headers,
        orientation: "white" as const,
        repertoireColor: null,
        dirty: false,
        preview: false,
      },
    ],
    activeBoardId: "eval-board-long",
    settings: { ...DEFAULT_SETTINGS, locale: "en", moveNotation: "english" },
    evalByFen,
    setupMode: false,
    workspaceView: "studio",
  });

  const panel = render(<EvalGraphPanel />);
  const slider = panel.getByRole("slider");
  assert.equal(slider.getAttribute("aria-valuetext"), "2. Nf3, +0.00");

  // Persistent cursor label on full panel.
  const cursorLabel = panel.getByTestId("eval-graph-cursor-label");
  assert.equal(cursorLabel.textContent, "2. Nf3");

  // Axis ticks on full panel include move 5.
  const axisGroup = panel.getByTestId("eval-graph-axis-ticks");
  assert.equal(axisGroup.textContent, "5");

  // Keyboard navigation updates aria-valuetext and tooltip to 2... Nc6.
  fireEvent.focus(slider);
  fireEvent.keyDown(slider, { key: "ArrowRight" });
  assert.equal(slider.getAttribute("aria-valuetext"), "2... Nc6, +0.25");
  assert.equal(panel.getByTestId("eval-graph-tooltip").textContent?.trim(), "2... Nc6 +0.25");

  // Home goes to Start.
  fireEvent.keyDown(slider, { key: "Home" });
  assert.equal(slider.getAttribute("aria-valuetext"), "Start, -0.75");

  // Click navigates.
  fireEvent.keyDown(slider, { key: "End" });
  fireEvent.keyDown(slider, { key: "Enter" });
  assert.deepEqual(useStudioStore.getState().boards[0]?.path, points[points.length - 1]?.path);

  panel.unmount();

  // Sparkline: tooltip has move label, but no persistent cursor label and no axis ticks.
  const spark = render(<EvalSparkline walk={false} />);
  const sparkSlider = spark.getByRole("slider");
  fireEvent.focus(sparkSlider);
  fireEvent.keyDown(sparkSlider, { key: "Home" });
  fireEvent.keyDown(sparkSlider, { key: "ArrowRight" });
  assert.equal(spark.getByTestId("eval-graph-tooltip").textContent?.trim(), "1. e4 -0.50");
  assert.equal(spark.queryByTestId("eval-graph-cursor-label"), null);
  assert.equal(spark.queryByTestId("eval-graph-axis-ticks"), null);
});
