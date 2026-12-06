// SIG-1672 (epic SIG-1666, step 6/7): browser-only workspace persistence and
// position evaluation cache for the AI chapter generator. No database tables.

import { bookKey } from "@/src/chess/opening-book";
import type { PositionEval } from "@/src/chess/review-engine";
import type { CourseColor, CourseLanguage, CourseLevel } from "@/src/courses/types";
import type { MaiaResult } from "@/src/engine/maia/protocol";
import type { ChapterBudgetPresetId } from "./chapter-lines";
import type { ChapterPack, ChapterPackPart } from "./chapter-pack";
import type { ChapterValidationReport } from "./comments-checker";
import type { ChapterProfile, ChapterTree, ChapterTreeDeps, ChapterXdPosition } from "./types";

export const AI_CHAPTER_WORKSPACE_VERSION = 1 as const;
const WORKSPACE_PREFIX = "chess-studio:ai-chapter:ws:v1:";
const LATEST_KEY_STORAGE = "chess-studio:ai-chapter:ws:latest";
const EVAL_CACHE_STORAGE = "chess-studio:ai-chapter:eval-cache:v1";
const MAX_EVAL_CACHE_ENTRIES = 250;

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

type EvalCachePayload = {
  version: 1;
  xd: Record<string, ChapterXdPosition>;
  stockfish: Record<string, PositionEval>;
  maia: Record<string, MaiaResult>;
};

function emptyEvalCache(): EvalCachePayload {
  return { version: 1, xd: {}, stockfish: {}, maia: {} };
}

function readEvalCache(storage: StorageLike | null): EvalCachePayload {
  if (!storage) return emptyEvalCache();
  try {
    const raw = storage.getItem(EVAL_CACHE_STORAGE);
    if (!raw) return emptyEvalCache();
    const parsed = JSON.parse(raw) as unknown;
    if (!isRecord(parsed) || parsed.version !== 1) return emptyEvalCache();
    return {
      version: 1,
      xd: isRecord(parsed.xd) ? (parsed.xd as Record<string, ChapterXdPosition>) : {},
      stockfish: isRecord(parsed.stockfish) ? (parsed.stockfish as Record<string, PositionEval>) : {},
      maia: isRecord(parsed.maia) ? (parsed.maia as Record<string, MaiaResult>) : {},
    };
  } catch {
    return emptyEvalCache();
  }
}

function trimBucket<T>(bucket: Record<string, T>, maxEntries: number): Record<string, T> {
  const keys = Object.keys(bucket);
  if (keys.length <= maxEntries) return bucket;
  const keep = keys.slice(keys.length - maxEntries);
  const next: Record<string, T> = {};
  for (const k of keep) next[k] = bucket[k];
  return next;
}

function writeEvalCache(storage: StorageLike | null, payload: EvalCachePayload): void {
  if (!storage) return;
  try {
    const bounded: EvalCachePayload = {
      version: 1,
      xd: trimBucket(payload.xd, MAX_EVAL_CACHE_ENTRIES),
      stockfish: trimBucket(payload.stockfish, MAX_EVAL_CACHE_ENTRIES),
      maia: trimBucket(payload.maia, MAX_EVAL_CACHE_ENTRIES),
    };
    storage.setItem(EVAL_CACHE_STORAGE, JSON.stringify(bounded));
  } catch {
    // Quota exceeded or private mode: ignore so tree building continues normally.
  }
}

function fenBookKeyHex(fen: string): string {
  return bookKey(fen).toString(16).padStart(16, "0");
}

/**
 * Wraps `ChapterTreeDeps` with a best-effort persistent browser cache so
 * reloading mid-tree-build reuses previously computed Stockfish, Maia, and XD
 * evaluations.
 */
export function withPersistentEvalCache(
  deps: ChapterTreeDeps,
  storage: StorageLike | null = defaultStorage(),
): ChapterTreeDeps {
  const cache = readEvalCache(storage);

  return {
    xd: async (fen, signal) => {
      const k = fenBookKeyHex(fen);
      const hit = cache.xd[k];
      if (hit) return hit;
      const result = await deps.xd(fen, signal);
      cache.xd[k] = result;
      writeEvalCache(storage, cache);
      return result;
    },
    stockfish: async (fen, request) => {
      const k = `${fenBookKeyHex(fen)}:d${request.depth}:m${request.multiPv}`;
      const hit = cache.stockfish[k];
      if (hit) return hit;
      const result = await deps.stockfish(fen, request);
      if (result) {
        cache.stockfish[k] = result;
        writeEvalCache(storage, cache);
      }
      return result;
    },
    maia: async (fens, request) => {
      const fen = fens[fens.length - 1];
      const k = `${fenBookKeyHex(fen)}:e${request.elo}:l${request.lines}`;
      const hit = cache.maia[k];
      if (hit) return hit;
      const result = await deps.maia(fens, request);
      if (result) {
        cache.maia[k] = result;
        writeEvalCache(storage, cache);
      }
      return result;
    },
  };
}
