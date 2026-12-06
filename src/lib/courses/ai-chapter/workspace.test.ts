import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import {
  AI_CHAPTER_WORKSPACE_VERSION,
  clearWorkspace,
  deserializeWorkspace,
  loadLatestWorkspaceKey,
  loadWorkspace,
  saveWorkspace,
  serializeWorkspace,
  withPersistentEvalCache,
  workspaceStorageKey,
  type AiChapterWorkspace,
  type EvalCacheStore,
  type StorageLike,
} from "./workspace.ts";
import type { ChapterTreeDeps, ChapterXdPosition } from "./types.ts";

function memoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function throwingStorage(): StorageLike {
  return {
    getItem: () => {
      throw new Error("denied");
    },
    setItem: () => {
      throw new Error("quota exceeded");
    },
    removeItem: () => {
      throw new Error("denied");
    },
  };
}

function sampleWorkspace(): AiChapterWorkspace {
  const key = workspaceStorageKey({
    courseKey: "course-123",
    rootLine: "1. d4 f5",
    profile: "pratica",
    budget: "medium",
  });
  return {
    version: AI_CHAPTER_WORKSPACE_VERSION,
    key,
    updatedAt: "2026-12-05T12:00:00.000Z",
    course: {
      mode: "existing",
      courseId: "course-123",
      title: "Leningrad Dutch",
      color: "black",
      level: "intermediate",
      language: "pt-br",
    },
    rootLine: "1. d4 f5",
    profile: "pratica",
    budget: "medium",
    chapterTitle: "Leningrad Dutch Main",
    stage: "ready",
    tree: null,
    pack: null,
    parts: [],
    comments: { root: "Core setup for Black." },
    validationReport: null,
  };
}

test("workspaceStorageKey normalizes whitespace and distinguishes key parts", () => {
  const k1 = workspaceStorageKey({ courseKey: "c1", rootLine: "1.  d4   f5 ", profile: "solida", budget: "small" });
  const k2 = workspaceStorageKey({ courseKey: "c1", rootLine: "1. d4 f5", profile: "solida", budget: "small" });
  const k3 = workspaceStorageKey({ courseKey: "c1", rootLine: "1. d4 f5", profile: "armadilha", budget: "small" });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test("workspace serialization and storage round-trip cleanly", () => {
  const ws = sampleWorkspace();
  const raw = serializeWorkspace(ws);
  const restored = deserializeWorkspace(raw);
  assert.deepEqual(restored, ws);

  const storage = memoryStorage();
  assert.equal(saveWorkspace(ws, storage), true);
  assert.equal(loadLatestWorkspaceKey(storage), ws.key);
  assert.deepEqual(loadWorkspace(ws.key, storage), ws);

  clearWorkspace(ws.key, storage);
  assert.equal(loadWorkspace(ws.key, storage), null);
  assert.equal(loadLatestWorkspaceKey(storage), null);
});

test("deserializeWorkspace rejects corrupt or wrong-version payloads and storage errors never throw", () => {
  assert.equal(deserializeWorkspace(null), null);
  assert.equal(deserializeWorkspace("{not json"), null);
  assert.equal(deserializeWorkspace(JSON.stringify({ version: 99 })), null);

  const bad = throwingStorage();
  const ws = sampleWorkspace();
  assert.equal(saveWorkspace(ws, bad), false);
  assert.equal(loadWorkspace(ws.key, bad), null);
  assert.equal(loadLatestWorkspaceKey(bad), null);
  assert.doesNotThrow(() => clearWorkspace(ws.key, bad));
});

function memoryEvalStore(): EvalCacheStore {
  const map = new Map<string, unknown>();
  return {
    get: async <T>(key: string) => map.get(key) as T | undefined,
    set: async <T>(key: string, value: T) => {
      map.set(key, value);
    },
  };
}

test("withPersistentEvalCache serves cached Stockfish, Maia and XD results across calls", async () => {
  const storage = memoryEvalStore();
  const fen = new Chess().fen();
  const signal = new AbortController().signal;
  let xdCalls = 0;
  let xdGamesCalls = 0;
  let sfCalls = 0;
  let maiaCalls = 0;

  const baseDeps: ChapterTreeDeps = {
    xd: async (): Promise<ChapterXdPosition> => {
      xdCalls += 1;
      return { total: 100, white: 40, draws: 30, black: 30, moves: [] };
    },
    xdGames: async () => {
      xdGamesCalls += 1;
      return [];
    },
    stockfish: async () => {
      sfCalls += 1;
      return { depth: 18, lines: [{ whitePawns: 0.2, uci: "e2e4", pv: ["e2e4"] }] };
    },
    maia: async () => {
      maiaCalls += 1;
      return { moves: [{ uci: "e2e4", prob: 0.5 }], chances: { white: 0.35, draw: 0.35, black: 0.3 } };
    },
  };

  const first = withPersistentEvalCache(baseDeps, storage);
  await first.xd(fen, signal);
  await first.xdGames!(fen, signal);
  await first.stockfish(fen, { depth: 18, multiPv: 5, legalMoves: 20, signal });
  await first.maia([fen], { elo: 1800, oppoElo: 1800, lines: 5, signal });
  assert.equal(xdCalls, 1);
  assert.equal(sfCalls, 1);
  assert.equal(maiaCalls, 1);

  // Second instance simulating a page reload using the same storage: zero underlying calls.
  const reloaded = withPersistentEvalCache(baseDeps, storage);
  const xdHit = await reloaded.xd(fen, signal);
  assert.deepEqual(await reloaded.xdGames!(fen, signal), []);
  assert.equal(xdGamesCalls, 1);
  const sfHit = await reloaded.stockfish(fen, { depth: 18, multiPv: 5, legalMoves: 20, signal });
  const maiaHit = await reloaded.maia([fen], { elo: 1800, oppoElo: 1800, lines: 5, signal });
  assert.equal(xdHit.total, 100);
  assert.equal(sfHit?.depth, 18);
  assert.equal(maiaHit?.moves[0].uci, "e2e4");
  assert.equal(xdCalls, 1);
  assert.equal(sfCalls, 1);
  assert.equal(maiaCalls, 1);
});

test("withPersistentEvalCache keys Maia by move history and keeps working when the store fails", async () => {
  const fen = new Chess().fen();
  const after = new Chess();
  after.move("e4");
  const signal = new AbortController().signal;
  let maiaCalls = 0;
  const deps: ChapterTreeDeps = {
    xd: async () => ({ total: 1, white: 1, draws: 0, black: 0, moves: [] }),
    stockfish: async () => null,
    maia: async () => {
      maiaCalls += 1;
      return { moves: [{ uci: "e7e5", prob: 0.5 }], chances: { white: 0.4, draw: 0.3, black: 0.3 } };
    },
  };
  const cached = withPersistentEvalCache(deps, memoryEvalStore());
  await cached.maia([fen, after.fen()], { elo: 1800, oppoElo: 1800, lines: 5, signal });
  await cached.maia([after.fen()], { elo: 1800, oppoElo: 1800, lines: 5, signal });
  assert.equal(maiaCalls, 2);

  const broken: EvalCacheStore = {
    get: async () => {
      throw new Error("blocked");
    },
    set: async () => {
      throw new Error("quota");
    },
  };
  const resilient = withPersistentEvalCache(deps, broken);
  const result = await resilient.maia([fen], { elo: 1800, oppoElo: 1800, lines: 5, signal });
  assert.equal(result?.moves[0].uci, "e7e5");
});
