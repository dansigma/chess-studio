// SIG-1672 (epic SIG-1666, step 6/7): browser-only workspace persistence and
// position evaluation cache for the AI chapter generator. No database tables.

import { bookKey } from "@/src/chess/opening-book";
import type { CourseColor, CourseLanguage, CourseLevel } from "@/src/courses/types";
import type { ChapterBudgetPresetId } from "./chapter-lines";
import type { ChapterPack, ChapterPackPart } from "./chapter-pack";
import type { ChapterValidationReport } from "./comments-checker";
import type { ChapterRunMetrics } from "./run-metrics";
import type { ChapterProfile, ChapterTree, ChapterTreeDeps } from "./types";

export const AI_CHAPTER_WORKSPACE_VERSION = 1 as const;
const WORKSPACE_PREFIX = "chess-studio:ai-chapter:ws:v1:";
const LATEST_KEY_STORAGE = "chess-studio:ai-chapter:ws:latest";

export type AiChapterPipelineStage =
  | "idle"
  | "tree"
  | "traps"
  | "writing"
  | "validation"
  | "regeneration"
  | "ready"
  | "cancelled"
  | "error";

export type AiChapterPartStatus = "pending" | "running" | "ok" | "error";

export type AiChapterPartState = {
  partId: string;
  kind: "trunk" | "branch";
  label: string;
  nodeIds: string[];
  part: ChapterPackPart;
  status: AiChapterPartStatus;
  error?: string;
  comments?: Record<string, string>;
  /** Style examples the route sent when writing this part (copy check input). */
  styleExamples?: string[];
};

export type AiChapterCourseConfig =
  | {
      mode: "existing";
      courseId: string;
      title: string;
      color: CourseColor;
      level: CourseLevel;
      language: CourseLanguage;
    }
  | {
      mode: "new";
      title: string;
      color: CourseColor;
      level: CourseLevel;
      language: CourseLanguage;
    };

export type AiChapterWorkspace = {
  version: typeof AI_CHAPTER_WORKSPACE_VERSION;
  key: string;
  updatedAt: string;
  course: AiChapterCourseConfig;
  rootLine: string;
  profile: ChapterProfile;
  budget: ChapterBudgetPresetId;
  chapterTitle: string;
  stage: AiChapterPipelineStage;
  tree: ChapterTree | null;
  pack: ChapterPack | null;
  parts: AiChapterPartState[];
  comments: Record<string, string>;
  validationReport: ChapterValidationReport | null;
  /** SIG-1673 run metrics; optional so workspaces saved before it existed still load. */
  runMetrics?: ChapterRunMetrics | null;
};

export type WorkspaceKeyInput = {
  courseKey: string;
  rootLine: string;
  profile: ChapterProfile;
  budget: ChapterBudgetPresetId;
};

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window !== "undefined" && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    // Ignore restricted/private storage environments.
  }
  return null;
}

/** Deterministic cache key per course + root line + profile + budget. */
export function workspaceStorageKey(input: WorkspaceKeyInput): string {
  const normalizedRoot = input.rootLine.trim().replace(/\s+/g, " ");
  const normalizedCourse = input.courseKey.trim() || "new";
  return `${WORKSPACE_PREFIX}${normalizedCourse}|${normalizedRoot}|${input.profile}|${input.budget}`;
}

export function serializeWorkspace(workspace: AiChapterWorkspace): string {
  return JSON.stringify(workspace);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function deserializeWorkspace(raw: string | null | undefined): AiChapterWorkspace | null {
  if (!raw) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isRecord(parsed)) return null;
  if (parsed.version !== AI_CHAPTER_WORKSPACE_VERSION) return null;
  if (typeof parsed.key !== "string" || !parsed.key) return null;
  if (typeof parsed.rootLine !== "string") return null;
  if (parsed.profile !== "solida" && parsed.profile !== "pratica" && parsed.profile !== "armadilha") return null;
  if (parsed.budget !== "small" && parsed.budget !== "medium" && parsed.budget !== "large") return null;
  if (!isRecord(parsed.course)) return null;
  if (parsed.course.mode !== "existing" && parsed.course.mode !== "new") return null;
  if (parsed.course.color !== "white" && parsed.course.color !== "black") return null;
  if (parsed.course.level !== "beginner" && parsed.course.level !== "intermediate" && parsed.course.level !== "advanced") {
    return null;
  }
  if (parsed.course.language !== "pt-br" && parsed.course.language !== "en") return null;
  if (!Array.isArray(parsed.parts)) return null;
  if (!isRecord(parsed.comments)) return null;

  return parsed as unknown as AiChapterWorkspace;
}

export function saveWorkspace(workspace: AiChapterWorkspace, storage: StorageLike | null = defaultStorage()): boolean {
  if (!storage) return false;
  try {
    storage.setItem(workspace.key, serializeWorkspace(workspace));
    storage.setItem(LATEST_KEY_STORAGE, workspace.key);
    return true;
  } catch {
    return false;
  }
}

export function loadWorkspace(key: string, storage: StorageLike | null = defaultStorage()): AiChapterWorkspace | null {
  if (!storage || !key) return null;
  try {
    return deserializeWorkspace(storage.getItem(key));
  } catch {
    return null;
  }
}

export function loadLatestWorkspaceKey(storage: StorageLike | null = defaultStorage()): string | null {
  if (!storage) return null;
  try {
    return storage.getItem(LATEST_KEY_STORAGE);
  } catch {
    return null;
  }
}

export function clearWorkspace(key: string, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.removeItem(key);
    if (storage.getItem(LATEST_KEY_STORAGE) === key) {
      storage.removeItem(LATEST_KEY_STORAGE);
    }
  } catch {
    // Ignore storage errors.
  }
}

// ---------------------------------------------------------------------------
// Persistent browser evaluation cache (Stockfish, Maia, Base XD)
// ---------------------------------------------------------------------------

/**
 * Async key-value store for engine and database results. The browser default
 * is IndexedDB: unlike localStorage it has room for every position of a large
 * tree and writes one record per result instead of rewriting a single blob.
 */
export type EvalCacheStore = {
  get<T>(key: string): Promise<T | undefined>;
  set<T>(key: string, value: T): Promise<void>;
};

const EVAL_CACHE_DB = "chess-studio-ai-chapter";
const EVAL_CACHE_DB_STORE = "evaluations";

/** IndexedDB-backed store; null when IndexedDB is unavailable. Every failure reads as a miss. */
export function indexedDbEvalCacheStore(): EvalCacheStore | null {
  if (typeof indexedDB === "undefined") return null;
  let connection: Promise<IDBDatabase> | undefined;
  const open = () => {
    connection ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(EVAL_CACHE_DB, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(EVAL_CACHE_DB_STORE);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    // A failed open is retried on the next call instead of staying cached.
    connection.catch(() => {
      connection = undefined;
    });
    return connection;
  };
  const run = async <T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest): Promise<T | undefined> => {
    try {
      const db = await open();
      return await new Promise<T | undefined>((resolve, reject) => {
        const transaction = db.transaction(EVAL_CACHE_DB_STORE, mode);
        const request = action(transaction.objectStore(EVAL_CACHE_DB_STORE));
        transaction.oncomplete = () => resolve(request.result as T | undefined);
        transaction.onabort = () => reject(transaction.error);
        transaction.onerror = () => reject(transaction.error);
      });
    } catch {
      return undefined;
    }
  };
  return {
    get: <T>(key: string) => run<T>("readonly", (store) => store.get(key)),
    set: async <T>(key: string, value: T) => {
      await run("readwrite", (store) => store.put(value, key));
    },
  };
}

function fenBookKeyHex(fen: string): string {
  return bookKey(fen).toString(16).padStart(16, "0");
}

/**
 * Wraps `ChapterTreeDeps` with a best-effort persistent browser cache so
 * reloading mid-tree-build reuses previously computed Stockfish, Maia, and XD
 * evaluations. Maia keys include the move history and both ratings, because
 * the model reads the history. A failing store never breaks tree building.
 */
export function withPersistentEvalCache(
  deps: ChapterTreeDeps,
  store: EvalCacheStore | null = indexedDbEvalCacheStore(),
): ChapterTreeDeps {
  if (!store) return deps;
  const cached = async <T>(key: string, load: () => Promise<T>): Promise<T> => {
    const hit = await store.get<T>(key).catch(() => undefined);
    if (hit !== undefined && hit !== null) return hit;
    const result = await load();
    // Best-effort write, off the evaluation path.
    if (result !== null && result !== undefined) void store.set(key, result).catch(() => undefined);
    return result;
  };
  const { xdGames } = deps;
  return {
    xd: (fen, signal) => cached(`v1:xd:${fenBookKeyHex(fen)}`, () => deps.xd(fen, signal)),
    ...(xdGames && {
      xdGames: (fen, signal) => cached(`v1:xdgames:${fenBookKeyHex(fen)}`, () => xdGames(fen, signal)),
    }),
    stockfish: (fen, request) =>
      cached(`v1:sf:${fenBookKeyHex(fen)}:d${request.depth}:m${request.multiPv}`, () => deps.stockfish(fen, request)),
    maia: (fens, request) =>
      cached(
        `v1:maia:${fens.map(fenBookKeyHex).join(",")}:e${request.elo}:o${request.oppoElo}:l${request.lines}`,
        () => deps.maia(fens, request),
      ),
  };
}
