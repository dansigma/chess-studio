import assert from "node:assert/strict";
import { after, afterEach, before, mock, test } from "node:test";
import { Chess } from "chess.js";
import { cleanup, fireEvent, render, waitFor } from "@testing-library/react";
import { setupDom, teardownDom } from "@/src/test-utils/dom";
import { DEFAULT_SETTINGS } from "@/src/store/slices/settings";
import { useStudioStore } from "@/src/store/studio-store";
import { DEFAULT_CATALOG_FIELDS } from "@/src/courses/catalog-fields";
import type { Course } from "@/src/courses/types";
import { keyHexOf } from "@/src/lib/courses/ai-chapter/chapter-tree";
import type { ChapterTree, ChapterTreeNode } from "@/src/lib/courses/ai-chapter/types";
import { AI_CHAPTER_WORKSPACE_VERSION, type AiChapterWorkspace } from "@/src/lib/courses/ai-chapter/workspace";
import {
  emptyChapterRunMetrics,
  recordLlmCall,
  recordStageMs,
} from "@/src/lib/courses/ai-chapter/run-metrics";

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({ push: () => {}, refresh: () => {} }),
    usePathname: () => "/courses/admin/ai-chapter",
    useSearchParams: () => new URLSearchParams(),
  },
});

const downloads: Array<{ filename: string; text: string }> = [];
mock.module("@/src/lib/download-file", {
  namedExports: {
    downloadTextFile: (filename: string, text: string) => {
      downloads.push({ filename, text });
    },
  },
});

before(() => {
  setupDom();
  useStudioStore.setState({ settings: { ...DEFAULT_SETTINGS, locale: "en" } });
});
after(() => teardownDom());
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const { AiChapterEntryButton } = await import("../AdminView.tsx");
const { AiChapterGeneratorView, styleExamplesByNode } = await import("./AiChapterGeneratorView.tsx");

function makeCourse(overrides: Partial<Course> = {}): Course {
  return {
    id: "11111111-1111-4111-8111-111111111111",
    slug: "test-course",
    title: "Sicilian Najdorf",
    summary: "Test course",
    theme: "openings",
    color: "black",
    chapters: [],
    status: "published",
    accessTier: "free",
    priceCents: null,
    ...DEFAULT_CATALOG_FIELDS,
    ...overrides,
  };
}

function makeReadyWorkspace(course: Course): AiChapterWorkspace {
  const board = new Chess();
  board.move("e4");
  board.move("c5");
  const rootFen = board.fen();
  const next = board.move("Nf3")!;
  const childFen = board.fen();

  const child: ChapterTreeNode = {
    id: "n1",
    role: "main",
    fen: childFen,
    key: keyHexOf(childFen),
    ply: 1,
    turn: "b",
    isOurTurn: true,
    move: { uci: next.lan, san: next.san, by: "opponent" },
    trap: null,
    games: 100,
    share: 1,
    rootShare: 1,
    results: { white: 40, draws: 30, black: 30 },
    stockfish: null,
    maia: null,
    practicalScore: null,
    transposesTo: null,
    transposesToKey: null,
    stopReason: "max_depth",
    children: [],
  };
  const root: ChapterTreeNode = {
    id: "n0",
    role: "main",
    fen: rootFen,
    key: keyHexOf(rootFen),
    ply: 0,
    turn: "w",
    isOurTurn: false,
    move: null,
    trap: null,
    games: 100,
    share: 1,
    rootShare: 1,
    results: { white: 40, draws: 30, black: 30 },
    stockfish: null,
    maia: null,
    practicalScore: null,
    transposesTo: null,
    transposesToKey: null,
    stopReason: null,
    children: [child],
  };
  const tree: ChapterTree = {
    kind: "ai-chapter-tree",
    version: 1,
    source: "xd",
    rootLine: "1. e4 c5",
    rootMoves: ["e4", "c5"],
    startFen: rootFen,
    rootKey: keyHexOf(rootFen),
    side: course.color,
    level: course.level,
    eloLabel: "1600-2000",
    maiaElo: 1800,
    profile: "pratica",
    concessionCp: 60,
    budget: { maxDepth: 12, maxNodes: 180 },
    minOpponentShare: 0.05,
    minGames: 20,
    minPracticalGames: 10,
    traps: {
      minMaiaProb: 0.05,
      minExpectedScoreLoss: 0.1,
      maxPerChapter: 8,
      maxPerPosition: 2,
      maxRefutationPlies: 6,
      maiaMinElo: 1800,
      maiaFloorApplied: true,
      maiaFloorNote: null,
    },
    stats: {
      nodes: 2,
      leaves: 1,
      transpositions: 0,
      traps: 0,
      popularTraps: 0,
      refutationNodes: 0,
      stockfishEvaluations: 2,
      maiaEvaluations: 2,
      xdPositions: 1,
    },
    root,
  };

  return {
    version: AI_CHAPTER_WORKSPACE_VERSION,
    key: "test-ws",
    updatedAt: "2026-12-05T12:00:00.000Z",
    course: {
      mode: "existing",
      courseId: course.id,
      title: course.title,
      color: course.color,
      level: course.level,
      language: course.language,
    },
    rootLine: "1. e4 c5",
    profile: "pratica",
    budget: "medium",
    chapterTitle: "Sicilian Open",
    stage: "ready",
    tree,
    pack: null,
    parts: [],
    comments: { root: "Main Sicilian position.", g1f3: "White develops the knight." },
    validationReport: null,
  };
}

test("AiChapterEntryButton is visible only to admins in both locales", () => {
  const coachView = render(
    <AiChapterEntryButton isAdmin={false} locale="en" onClick={() => {}} />,
  );
  assert.equal(coachView.queryByRole("button", { name: "Generate chapter with AI" }), null);
  coachView.unmount();

  let clicked = 0;
  const adminEn = render(
    <AiChapterEntryButton isAdmin locale="en" onClick={() => { clicked += 1; }} />,
  );
  const enBtn = adminEn.getByRole("button", { name: "Generate chapter with AI" });
  fireEvent.click(enBtn);
  assert.equal(clicked, 1);
  adminEn.unmount();

  const adminPt = render(
    <AiChapterEntryButton isAdmin locale="pt-br" onClick={() => {}} />,
  );
  assert.ok(adminPt.getByRole("button", { name: "Gerar capítulo com IA" }));
});

test("adding a chapter to a published course requires confirmation before saving", async () => {
  const published = makeCourse({ status: "published", title: "Published Najdorf" });
  const workspace = makeReadyWorkspace(published);
  const savedPayloads: Course[] = [];

  const view = render(
    <AiChapterGeneratorView
      initialCourses={[published]}
      initialCourseId={published.id}
      initialWorkspace={workspace}
      saveCourseDraftFn={async (payload) => {
        savedPayloads.push(payload);
        return { ok: true, course: payload };
      }}
    />,
  );

  fireEvent.click(view.getByRole("button", { name: "Add to course" }));

  // Confirmation dialog must appear and save must NOT have fired yet.
  const dialog = view.getByRole("dialog");
  assert.ok(dialog.textContent?.includes("Published Najdorf"));
  assert.ok(dialog.textContent?.includes("immediately"));
  assert.equal(savedPayloads.length, 0);

  fireEvent.click(view.getByRole("button", { name: "Add chapter now" }));
  await waitFor(() => {
    assert.equal(savedPayloads.length, 1);
  });
  assert.equal(savedPayloads[0].chapters.length, 1);
  assert.equal(savedPayloads[0].chapters[0].title, "Sicilian Open");
  assert.equal(savedPayloads[0].chapters[0].variations.length, 1);
});

test("adding a chapter to a draft course saves directly without publish confirmation", async () => {
  const draft = makeCourse({ status: "draft", title: "Draft Najdorf" });
  const workspace = makeReadyWorkspace(draft);
  const savedPayloads: Course[] = [];

  const view = render(
    <AiChapterGeneratorView
      initialCourses={[draft]}
      initialCourseId={draft.id}
      initialWorkspace={workspace}
      saveCourseDraftFn={async (payload) => {
        savedPayloads.push(payload);
        return { ok: true, course: payload };
      }}
    />,
  );

  fireEvent.click(view.getByRole("button", { name: "Add to course" }));
  assert.equal(view.queryByRole("dialog"), null);

  await waitFor(() => {
    assert.equal(savedPayloads.length, 1);
  });
  assert.equal(savedPayloads[0].chapters.length, 1);
});

test("styleExamplesByNode maps each written node to the examples its part was written with", () => {
  const base = { label: "x", part: {} as never };
  const byNode = styleExamplesByNode([
    { ...base, partId: "trunk", kind: "trunk", nodeIds: ["root", "a"], status: "ok", styleExamples: ["ex one"] },
    { ...base, partId: "b1", kind: "branch", nodeIds: ["b"], status: "ok", styleExamples: ["ex two"] },
    { ...base, partId: "b2", kind: "branch", nodeIds: ["c"], status: "ok" },
    { ...base, partId: "b3", kind: "branch", nodeIds: ["d"], status: "error", styleExamples: ["ex three"] },
  ]);
  assert.deepEqual(byNode, { root: ["ex one"], a: ["ex one"], b: ["ex two"] });
});

test("Export PGN downloads a .pgn file named after the chapter with the PGN as content", () => {
  downloads.length = 0;
  const course = makeCourse({ status: "draft" });
  const view = render(
    <AiChapterGeneratorView initialCourses={[course]} initialCourseId={course.id} initialWorkspace={makeReadyWorkspace(course)} />,
  );
  fireEvent.click(view.getByRole("button", { name: "Export PGN" }));
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /\.pgn$/);
  assert.match(downloads[0].text, /\[Event /);
});

test("Export report downloads the chapter JSON with context, lines, thresholds and metrics", () => {
  downloads.length = 0;
  const course = makeCourse({ status: "draft" });
  const metrics = recordStageMs(
    recordLlmCall(emptyChapterRunMetrics("2026-12-06T00:00:00.000Z"), {
      promptTokens: 1000,
      completionTokens: 500,
      totalTokens: 1500,
      cost: 0.0123,
    }),
    "writing",
    250,
    "set",
  );
  const workspace = { ...makeReadyWorkspace(course), runMetrics: metrics };
  const view = render(
    <AiChapterGeneratorView initialCourses={[course]} initialCourseId={course.id} initialWorkspace={workspace} />,
  );

  // Compact metrics summary is shown on screen.
  assert.ok(view.container.textContent?.includes("Run metrics"));
  assert.ok(view.container.textContent?.includes("LLM calls"));

  fireEvent.click(view.getByRole("button", { name: "Export report (JSON)" }));
  assert.equal(downloads.length, 1);
  assert.match(downloads[0].filename, /-report\.json$/);
  const report = JSON.parse(downloads[0].text) as {
    kind: string;
    context: { courseId: string | null; side: string; profile: string };
    thresholds: { minOpponentShare: number };
    lines: unknown[];
    metrics: { llmCalls: number; cost: number | null } | null;
  };
  assert.equal(report.kind, "ai-chapter-report-export");
  assert.equal(report.context.courseId, course.id);
  assert.equal(report.thresholds.minOpponentShare, 0.05);
  assert.ok(Array.isArray(report.lines) && report.lines.length >= 1);
  assert.equal(report.metrics?.llmCalls, 1);
  assert.equal(report.metrics?.cost, 0.0123);
});

test("a failing save shows an error instead of an unhandled rejection", async () => {
  const course = makeCourse({ status: "draft" });
  const view = render(
    <AiChapterGeneratorView
      initialCourses={[course]}
      initialCourseId={course.id}
      initialWorkspace={makeReadyWorkspace(course)}
      saveCourseDraftFn={async () => {
        throw new Error("network down");
      }}
    />,
  );
  fireEvent.click(view.getByRole("button", { name: "Add to course" }));
  await waitFor(() => {
    assert.ok(view.container.textContent?.includes("network down"));
  });
});
