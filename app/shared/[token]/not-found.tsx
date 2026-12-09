"use client";

// SIG-1724: branded dead-end for unknown/revoked/expired shared links. The
// page calls notFound() on the server, so this renders with HTTP 404 inside
// the root layout; the header/footer live here because the page component
// (which normally renders them) is not mounted on this path.
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { buttonClasses } from "@/src/studio/ui/Button";

export default function SharedBoardNotFound() {
  const locale = useStudioStore((state) => state.settings.locale);
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader />
      <main className="mx-auto max-w-3xl px-6 py-10">
        <h1 className="text-2xl font-semibold">{tStudioChrome(locale, "chrome.shared.unavailable")}</h1>
        <p className="mt-2 text-body text-studio-muted">{tStudioChrome(locale, "chrome.shared.notFoundBody")}</p>
        <HoverPrefetchLink href="/studio" className={`${buttonClasses({ variant: "primary" })} mt-4`}>
          {tStudioChrome(locale, "chrome.shared.goToStudio")}
        </HoverPrefetchLink>
      </main>
      <SiteFooter />
    </div>
  );
}
