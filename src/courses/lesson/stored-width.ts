"use client";

import { useSyncExternalStore } from "react";

// SIG-1704: a number remembered in localStorage (every access guarded), the
// numeric sibling of `stored-flag.ts`. The snapshot reads storage on every
// call, so a directly-written key is picked up on mount; `getServerSnapshot`
// is `null`, which keeps hydration mismatch-free (the stored value applies
// right after hydration, as with `useStoredFlag`).
const listeners = new Set<() => void>();
const memory = new Map<string, number | null>();

function read(key: string, normalize: (value: number) => number): number | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (raw !== null) {
      const parsed = Number(raw);
      return Number.isFinite(parsed) ? normalize(parsed) : null;
    }
  } catch {
    // fall through to the in-memory value
  }
  return memory.get(key) ?? null;
}

/**
 * The stored number (clamped by `normalize`), or `null` when nothing usable
 * is stored. The setter keeps an in-memory copy so the choice still applies
 * for the session when storage is unavailable; the clearer removes both.
 */
export function useStoredNumber(
  key: string,
  normalize: (value: number) => number,
): [number | null, (value: number) => void, () => void] {
  const value = useSyncExternalStore(
    (notify) => {
      listeners.add(notify);
      return () => listeners.delete(notify);
    },
    () => read(key, normalize),
    () => null,
  );
  function set(next: number) {
    const normalized = normalize(next);
    memory.set(key, normalized);
    try {
      window.localStorage.setItem(key, String(normalized));
    } catch {
      // storage unavailable: the choice just does not persist
    }
    listeners.forEach((notify) => notify());
  }
  function clear() {
    memory.set(key, null);
    try {
      window.localStorage.removeItem(key);
    } catch {
      // storage unavailable: nothing to clear
    }
    listeners.forEach((notify) => notify());
  }
  return [value, set, clear];
}
