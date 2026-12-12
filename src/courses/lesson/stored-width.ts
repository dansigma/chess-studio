"use client";

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
// A quota error can leave old values readable. Prefer the session's choice
// until a write succeeds, including a failed reset (null).
const overrides = new Map<string, string | null>();

function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function useDisplayPreference(key: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      if (overrides.has(key)) return overrides.get(key) ?? null;
      try {
        return window.localStorage.getItem(key);
      } catch {
        return null;
      }
    },
    () => null,
  );
  function write(value: string | null) {
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
      if (window.localStorage.getItem(key) === value) overrides.delete(key);
      else overrides.set(key, value);
    } catch {
      overrides.set(key, value);
    }
    listeners.forEach((notify) => notify());
  }
  return [raw, write] as const;
}

export function useStoredNumber(key: string, normalize: (value: number) => number) {
  const [raw, write] = useDisplayPreference(key);
  const number = raw?.trim() ? Number(raw) : NaN;
  return [
    Number.isFinite(number) ? normalize(number) : null,
    (next: number) => write(String(normalize(next))),
    () => write(null),
  ] as const;
}
