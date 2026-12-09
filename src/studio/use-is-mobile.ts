"use client";

import { useEffect, useState } from "react";

// SIG-1043: single source for the mobile breakpoint — the studio renders
// its separate single-column layout below 768 px (matchMedia max-width).
export const MOBILE_MAX_WIDTH = 767;

// Pure query builder (unit-testable without a DOM or React).
export function mobileQuery(maxWidth: number = MOBILE_MAX_WIDTH): string {
  return `(max-width: ${maxWidth}px)`;
}

export type MobileMediaSetter = (isMobile: boolean) => void;

// The hooks' effect bodies, extracted so node --test (no DOM renderer) can
// exercise them: initial update from `matches`, change subscription, and
// cleanup are all covered here with a fake matchMedia. The hooks below stay
// thin wrappers, so these tests are faithful to their post-mount behavior.
function watchMediaQuery(query: string, setMatches: (matches: boolean) => void): () => void {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return () => {};
  }
  const media = window.matchMedia(query);
  if (!media) {
    return () => {};
  }
  const update = () => setMatches(media.matches);
  update();
  if (typeof media.addEventListener === "function") {
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }
  // Legacy MediaQueryList API (older Safari / test fakes). Some test fakes
  // provide neither listener API — subscribe to nothing then, rather than
  // crashing the first render that reads the query (SIG-1753).
  if (typeof media.addListener === "function") {
    media.addListener(update);
    return () => {
      if (typeof media.removeListener === "function") {
        media.removeListener(update);
      }
    };
  }
  return () => {};
}

export function watchMobileMedia(setIsMobile: MobileMediaSetter): () => void {
  return watchMediaQuery(mobileQuery(), setIsMobile);
}

export function useIsMobile(): boolean {
  // False on the server and on the first client render (SSR-safe: no
  // hydration mismatch when the server markup is desktop).
  const [isMobile, setIsMobile] = useState(false);

  useEffect(() => watchMobileMedia(setIsMobile), []);

  return isMobile;
}

// SIG-1753: single source for "the primary pointer is coarse" (touch) —
// keyboard shortcut hints are noise on such devices. Pure query builder
// (unit-testable without a DOM or React), mirroring `mobileQuery` above.
export function coarsePointerQuery(): string {
  return "(pointer: coarse)";
}

export function watchCoarsePointer(setIsCoarse: (isCoarse: boolean) => void): () => void {
  return watchMediaQuery(coarsePointerQuery(), setIsCoarse);
}

export function useCoarsePointer(): boolean {
  // False on the server and on the first client render (SSR-safe, same
  // contract as `useIsMobile`).
  const [isCoarse, setIsCoarse] = useState(false);

  useEffect(() => watchCoarsePointer(setIsCoarse), []);

  return isCoarse;
}
