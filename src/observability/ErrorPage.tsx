"use client";

// SIG-1735: shared friendly body for the root error boundaries
// (`app/error.tsx`, `app/global-error.tsx`). Locale follows the light
// preferences store like `app/courses/error.tsx` (pt-BR default until the
// stored preference hydrates). Reporting stays with the boundary files,
// which know their own `kind`.
import Link from "next/link";
import { useLayoutEffect } from "react";
import { tError } from "@/src/i18n/error-strings";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { buttonClasses } from "@/src/studio/ui/Button";

export function ErrorPage({ onRetry }: { onRetry?: () => void }) {
  const locale = usePreferencesStore((state) => state.locale);

  useLayoutEffect(() => {
    usePreferencesStore.getState().hydratePreferences();
  }, []);

  return (
    <main
      id={MAIN_CONTENT_ID}
      tabIndex={-1}
      className="mx-auto max-w-3xl px-6 py-10 outline-none"
    >
      <h1 className="text-2xl font-semibold text-studio-fg">{tError(locale, "error.title")}</h1>
      <p className="mt-2 text-body text-studio-muted">{tError(locale, "error.body")}</p>
      <div className="mt-6 flex flex-wrap gap-2">
        <button
          type="button"
          onClick={() => onRetry?.()}
          className={buttonClasses({ variant: "primary" })}
        >
          {tError(locale, "error.retry")}
        </button>
        <Link href="/" className={buttonClasses({ variant: "secondary" })}>
          {tError(locale, "error.home")}
        </Link>
      </div>
    </main>
  );
}
