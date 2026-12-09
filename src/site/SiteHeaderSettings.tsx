"use client";

import { useEffect, useRef } from "react";
import { SettingsDialog } from "@/src/studio/SettingsDialog";
import { useHydrateLocalSettingsOnce } from "@/src/store/hooks";
import { persistSettings, useStudioStore } from "@/src/store/studio-store";

/**
 * SIG-1729: lazily loaded by `SiteHeader` the first time the visitor opens
 * Settings (never on a plain public-page visit, so the Studio store chunk
 * stays out of first-visit JS). It owns the persistence the old header did
 * inline: hydrate the saved settings once, then debounce-persist every
 * change to localStorage + the remote `user_settings` row. The host stays
 * mounted after the first open (the dialog itself unmounts on close), so a
 * change made just before closing still flushes, exactly as the old
 * always-mounted header effect did.
 */
export function SiteHeaderSettings({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  useHydrateLocalSettingsOnce();
  const settingsSignature = useStudioStore((state) => JSON.stringify(state.settings));
  const settingsBaseline = useRef<string | null>(null);

  useEffect(() => {
    if (settingsBaseline.current === null) {
      settingsBaseline.current = settingsSignature;
      return;
    }
    if (settingsBaseline.current === settingsSignature) {
      return;
    }
    settingsBaseline.current = settingsSignature;
    const handle = window.setTimeout(() => {
      void persistSettings(useStudioStore.getState().settings).catch(() => undefined);
    }, 400);
    return () => window.clearTimeout(handle);
  }, [settingsSignature]);

  return open ? <SettingsDialog onClose={onClose} /> : null;
}
