"use client";

import { useSyncExternalStore } from "react";

const listeners = new Set<() => void>();
// Keep successful writes for intermittent read failures. Only unconfirmed
// writes take precedence over a readable but stale value.
const session = new Map<string, { value: string | null; pending: boolean }>();

function onStorage(event: StorageEvent) {
  try {
    if (event.storageArea && event.storageArea !== window.localStorage) return;
  } catch {
    return;
  }
  if (event.key === null) session.clear();
  else if (session.has(event.key)) session.set(event.key, { value: event.newValue, pending: false });
  listeners.forEach((notify) => notify());
}

function subscribe(notify: () => void) {
  if (!listeners.size) window.addEventListener("storage", onStorage);
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
    if (!listeners.size) window.removeEventListener("storage", onStorage);
  };
}

/** All mounted controls share notifications. Each snapshot reads its own display key. */
export function useDisplayPreference(key: string) {
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      const saved = session.get(key);
      if (saved?.pending) return saved.value;
      try {
        return window.localStorage.getItem(key);
      } catch {
        return saved?.value ?? null;
      }
    },
    () => null,
  );
  function write(value: string | null) {
    let pending = true;
    try {
      if (value === null) window.localStorage.removeItem(key);
      else window.localStorage.setItem(key, value);
      pending = window.localStorage.getItem(key) !== value;
    } catch {
      // The preference remains usable for the current session.
    }
    session.set(key, { value, pending });
    listeners.forEach((notify) => notify());
  }
  return [raw, write] as const;
}

/** Return a normalized finite number or null, a normalized setter and a reset. */
export function useStoredNumber(key: string, normalize: (value: number) => number) {
  const [raw, write] = useDisplayPreference(key);
  const number = raw?.trim() ? Number(raw) : NaN;
  return [
    Number.isFinite(number) ? normalize(number) : null,
    (next: number) => write(String(normalize(next))),
    () => write(null),
  ] as const;
}
