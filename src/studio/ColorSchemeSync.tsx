"use client";

import { useEffect, useLayoutEffect } from "react";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { applyColorScheme } from "./color-scheme";

// SIG-1729: syncs the colour scheme from the small preferences store instead
// of the full Studio store, so the root layout no longer pulls the Studio
// chunk (boards/files/engine slices + Supabase) onto every public route. The
// Studio store mirrors its colour scheme into the preferences store while it
// is loaded (see studio-store.ts), and both sides read the same persisted
// record, so behaviour on every page — Studio included — is unchanged.
export function ColorSchemeSync() {
  const colorScheme = usePreferencesStore((state) => state.colorScheme);

  useLayoutEffect(() => {
    usePreferencesStore.getState().hydratePreferences();
    applyColorScheme(usePreferencesStore.getState().colorScheme);
  }, [colorScheme]);

  useEffect(() => {
    if (colorScheme !== "auto") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => applyColorScheme("auto");
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, [colorScheme]);

  return null;
}
