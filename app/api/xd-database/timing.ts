import { AsyncLocalStorage } from "node:async_hooks";
import { getRequestExecutionContext } from "vinext/shims/request-context";

/**
 * Per-request timing of one Base XD API call (SIG-1471). The reader and its
 * source closure are shared by every request of an isolate, so the collector
 * travels in AsyncLocalStorage instead of living in the closure.
 */
export type XdOriginTiming = { reads: number; ms: number; fallbacks: number };
export type XdTiming = { r2Reads: number; r2Ms: number; origin?: XdOriginTiming; forceOrigin?: boolean; skipOrigin?: boolean; details?: { bytes: number; ranges: number; rangeMs: number; decodeMs: number }; cacheHits: number; cacheMisses: number };

const store = new AsyncLocalStorage<XdTiming>();

export function newTiming(extended = false): XdTiming {
  return { r2Reads: 0, r2Ms: 0, cacheHits: 0, cacheMisses: 0, details: extended ? { bytes: 0, ranges: 0, rangeMs: 0, decodeMs: 0 } : undefined };
}

export function withTiming<T>(timing: XdTiming, fn: () => Promise<T>): Promise<T> {
  return store.run(timing, fn);
}

/** The benchmark's `__xd_origin` choice for this request; undefined = normal. */
export function forcedOrigin(): boolean | undefined {
  return store.getStore()?.forceOrigin;
}

/** True when this request reached a PoP outside South America, where the São Paulo origin is slower than R2. */
export function originSkipped(): boolean {
  return store.getStore()?.skipOrigin === true;
}

/** An origin read. A failed one is also a fallback: the caller then reads R2. */
export async function timedOrigin(read: () => Promise<Uint8Array>): Promise<Uint8Array> {
  const origin = store.getStore()?.origin;
  const started = performance.now();
  let ok = false;
  try {
    const bytes = await read();
    ok = true;
    return bytes;
  } finally {
    if (origin) {
      origin.reads++;
      origin.ms += performance.now() - started;
      if (!ok) origin.fallbacks++;
    }
  }
}

export function recordCache(hit: boolean) {
  const timing = store.getStore();
  if (!timing) return;
  if (hit) timing.cacheHits++;
  else timing.cacheMisses++;
}

export async function timedR2(read: () => Promise<Uint8Array>, ranged: boolean): Promise<Uint8Array> {
  const timing = store.getStore();
  const started = performance.now();
  try {
    const bytes = await read();
    if (timing?.details) timing.details.bytes += bytes.byteLength;
    return bytes;
  } finally {
    if (timing) {
      timing.r2Reads++;
      // Parallel reads add up, so this is read time, not wall time.
      const elapsed = performance.now() - started;
      timing.r2Ms += elapsed;
      if (ranged && timing.details) {
        timing.details.ranges++;
        timing.details.rangeMs += elapsed;
      }
    }
  }
}

export async function timedDecode<T>(decode: () => T | Promise<T>): Promise<T> {
  const details = store.getStore()?.details;
  if (!details) return decode();
  const started = performance.now();
  try {
    return await decode();
  } finally {
    details.decodeMs += performance.now() - started;
  }
}

export function serverTiming(timing: XdTiming | undefined, totalMs: number, edge: "hit" | "miss" | "off"): string {
  const parts = [`total;dur=${Math.round(totalMs)}`];
  if (timing) {
    parts.push(`r2;dur=${Math.round(timing.r2Ms)};desc="${timing.r2Reads} reads"`);
    if (timing.origin) {
      parts.push(`origin;dur=${Math.round(timing.origin.ms)};desc="${timing.origin.reads} reads"`, `fallback;desc="${timing.origin.fallbacks}"`);
    }
    if (timing.details) {
      parts.push(`r2-bytes;desc="${timing.details.bytes}"`, `r2-ranges;dur=${Math.round(timing.details.rangeMs)};desc="${timing.details.ranges}"`,
        `decode;dur=${Math.round(timing.details.decodeMs)}`);
    }
    parts.push(`cache;desc="${timing.cacheHits} hit ${timing.cacheMisses} miss"`);
  }
  parts.push(`edge;desc=${edge}`);
  return parts.join(", ");
}

/**
 * Runs an edge-cache write without delaying the response when the request has
 * an execution context; awaits it otherwise (unit tests, Node). Never throws.
 */
export async function deferCacheWrite(write: () => Promise<unknown>): Promise<void> {
  const task = Promise.resolve().then(write).then(() => undefined, (cause) => {
    console.warn("[xd-database] cache write failed", cause);
  });
  const ctx = getRequestExecutionContext();
  if (ctx) {
    try {
      ctx.waitUntil(task);
      return;
    } catch {
      // No usable context: wait for the write instead.
    }
  }
  await task;
}
