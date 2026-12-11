import { PUZZLE_CATALOG } from "./catalog";
import { compilePuzzle, type CompiledPuzzle } from "./engine";
import type { PuzzleTheme } from "./types";

export interface LoadPuzzleOptions {
  theme?: PuzzleTheme;
  minRating?: number;
  maxRating?: number;
  limit?: number;
  offset?: number;
  exclude?: string[];
  seed?: number;
  sample?: boolean;
  // SIG-1780 (OCR r6): threaded into fetch so a caller can abort a request
  // whose result it no longer needs (an unawaited stage sibling). An aborted
  // signal rethrows the AbortError instead of falling back to the starter
  // catalog — aborting means "discard", never "serve the seed instead".
  signal?: AbortSignal;
}

let fallbackCatalogCache: CompiledPuzzle[] | null = null;

export function getFallbackCatalog(): CompiledPuzzle[] {
  if (!fallbackCatalogCache) {
    fallbackCatalogCache = PUZZLE_CATALOG.map(compilePuzzle);
  }
  return fallbackCatalogCache;
}

// Client-side loader for the compiled puzzle seed. The seed itself lives in
// the server-only `puzzle-data.ts` module; browsers fetch it from
// /api/puzzles so the catalog never ships in a client chunk.
// In offline/guest network failure modes, falls back gracefully to PUZZLE_CATALOG.
export async function loadPuzzleCatalog(
  options?: LoadPuzzleOptions
): Promise<CompiledPuzzle[]> {
  if (options?.signal?.aborted) {
    throw options.signal.reason ?? new DOMException("Aborted", "AbortError");
  }
  const query = new URLSearchParams();
  if (options?.theme) query.set("theme", options.theme);
  if (options?.minRating !== undefined) query.set("minRating", String(options.minRating));
  if (options?.maxRating !== undefined) query.set("maxRating", String(options.maxRating));
  if (options?.limit !== undefined) query.set("limit", String(options.limit));
  if (options?.offset !== undefined) query.set("offset", String(options.offset));
  if (options?.seed !== undefined) query.set("seed", String(options.seed));
  if (options?.sample) query.set("sample", "true");
  if (options?.exclude && options.exclude.length > 0) {
    query.set("exclude", options.exclude.join(","));
  }

  const qs = query.toString();
  const url = qs ? `/api/puzzles?${qs}` : "/api/puzzles";

  try {
    const response = await fetch(url, { cache: "force-cache", signal: options?.signal });
    if (!response.ok) {
      throw new Error(`puzzles API ${response.status}`);
    }
    const payload: unknown = await response.json();
    if (!Array.isArray(payload)) {
      throw new Error("puzzles API shape");
    }
    return payload as CompiledPuzzle[];
  } catch (error) {
    // Caller aborted: propagate the AbortError, never the starter fallback.
    // Abort propagation is restricted to the caller signal: every abort
    // source in the staged loader is an AbortController whose signal is
    // passed into fetch, so `signal.aborted` covers them. A rejection named
    // AbortError without the caller signal aborted falls through to the
    // starter-catalog fallback below, preserving graceful degradation for
    // non-stage callers such as the daily full-catalog load.
    if (options?.signal?.aborted) {
      throw error;
    }
    // If request failed (offline / network error), provide fallback
    // Filter fallback according to options if specified
    const fallback = getFallbackCatalog();
    if (!options) {
      return fallback;
    }
    return fallback.filter((puzzle) => {
      if (options.theme && !puzzle.themes.includes(options.theme)) return false;
      if (options.minRating !== undefined && puzzle.rating < options.minRating) return false;
      if (options.maxRating !== undefined && puzzle.rating > options.maxRating) return false;
      if (options.exclude && options.exclude.includes(puzzle.id)) return false;
      return true;
    });
  }
}

function isCompiledPuzzle(value: unknown): value is CompiledPuzzle {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }
  const item = value as Record<string, unknown>;
  return (
    typeof item.id === "string" &&
    typeof item.fen === "string" &&
    Array.isArray(item.sans) &&
    Array.isArray(item.uci) &&
    typeof item.rating === "number"
  );
}

export const PUZZLE_LOOKUP_TIMEOUT_MS = 10_000;

export interface LoadPuzzleByIdOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

/**
 * Fetch a single compiled puzzle by id from `/api/puzzles?id=...`.
 * Returns `null` only on an authoritative not-found/invalid-id response (404/400)
 * when the id is not in the built-in starter catalog. Transient network, timeout,
 * rate-limit, 5xx, and malformed-payload errors fall back to the starter catalog
 * if present and otherwise rethrow so callers can offer a retry instead of
 * reporting the puzzle as permanently removed.
 */
export async function loadPuzzleById(
  id: string,
  options?: LoadPuzzleByIdOptions,
): Promise<CompiledPuzzle | null> {
  if (!id) {
    return null;
  }
  const externalSignal = options?.signal;
  if (externalSignal?.aborted) {
    throw externalSignal.reason ?? new DOMException("Aborted", "AbortError");
  }
  const fallbackMatch = () => getFallbackCatalog().find((puzzle) => puzzle.id === id) ?? null;
  const controller = new AbortController();
  let callerAborted = false;
  let timedOut = false;
  const onExternalAbort = () => {
    callerAborted = true;
    controller.abort(externalSignal?.reason);
  };
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });
  const timeoutMs = options?.timeoutMs ?? PUZZLE_LOOKUP_TIMEOUT_MS;
  const timer =
    timeoutMs > 0 && Number.isFinite(timeoutMs)
      ? setTimeout(() => {
          timedOut = true;
          controller.abort(new Error("puzzles API timeout"));
        }, timeoutMs)
      : null;

  try {
    const response = await fetch(`/api/puzzles?id=${encodeURIComponent(id)}`, {
      cache: "force-cache",
      signal: controller.signal,
    });
    if (response.status === 404 || response.status === 400) {
      return fallbackMatch();
    }
    if (!response.ok) {
      throw new Error(`puzzles API ${response.status}`);
    }
    const payload: unknown = await response.json();
    if (!isCompiledPuzzle(payload)) {
      throw new Error("puzzles API shape");
    }
    return payload;
  } catch (error) {
    if (callerAborted || externalSignal?.aborted) {
      throw error;
    }
    const fallback = fallbackMatch();
    if (fallback) {
      return fallback;
    }
    if (timedOut) {
      throw new Error("puzzles API timeout");
    }
    throw error;
  } finally {
    if (timer !== null) {
      clearTimeout(timer);
    }
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }
}

