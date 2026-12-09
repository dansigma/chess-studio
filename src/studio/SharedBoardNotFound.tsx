"use client";

// SIG-1724: localized body of the shared-link dead-end. Split from
// `app/shared/[token]/not-found.tsx` so that boundary can be a Server
// Component exporting metadata (robots/referrer policy) while this part
// still follows the visitor's locale like every other chrome string.
// SIG-1729: locale comes from the light preferences store, so the 404 page
// never pulls the full Studio store (same as courses/not-found.tsx); the
// board/notation components keep their Studio-store reads.
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { buttonClasses } from "@/src/studio/ui/Button";
import { MAIN_CONTENT_ID } from "@/src/site/SkipLink";

export function SharedBoardNotFound() {
  const locale = usePreferencesStore((state) => state.locale);
  return (
    <main id={MAIN_CONTENT_ID} tabIndex={-1} className="mx-auto max-w-3xl px-6 py-10 outline-none">
      <h1 className="text-2xl font-semibold">{tStudioChrome(locale, "chrome.shared.unavailable")}</h1>
      <p className="mt-2 text-body text-studio-muted">{tStudioChrome(locale, "chrome.shared.notFoundBody")}</p>
      <HoverPrefetchLink href="/studio" className={`${buttonClasses({ variant: "primary" })} mt-4`}>
        {tStudioChrome(locale, "chrome.shared.goToStudio")}
      </HoverPrefetchLink>
    </main>
  );
}
