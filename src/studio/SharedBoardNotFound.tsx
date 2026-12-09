"use client";

// SIG-1724: localized body of the shared-link dead-end. Split from
// `app/shared/[token]/not-found.tsx` so that boundary can be a Server
// Component exporting metadata (robots/referrer policy) while this part
// still follows the visitor's store locale like every other chrome string.
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { buttonClasses } from "@/src/studio/ui/Button";

export function SharedBoardNotFound() {
  const locale = useStudioStore((state) => state.settings.locale);
  return (
    <main className="mx-auto max-w-3xl px-6 py-10">
      <h1 className="text-2xl font-semibold">{tStudioChrome(locale, "chrome.shared.unavailable")}</h1>
      <p className="mt-2 text-body text-studio-muted">{tStudioChrome(locale, "chrome.shared.notFoundBody")}</p>
      <HoverPrefetchLink href="/studio" className={`${buttonClasses({ variant: "primary" })} mt-4`}>
        {tStudioChrome(locale, "chrome.shared.goToStudio")}
      </HoverPrefetchLink>
    </main>
  );
}
