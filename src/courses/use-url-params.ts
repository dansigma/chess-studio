"use client";

// SIG-1714: URL params in state, read on mount — following CourseView
// (SIG-1712) and CatalogView (SIG-1356) instead of useSearchParams, which
// suspended the lesson tree into a client-side-render bailout and left the
// ISR prerender with only chrome + skeleton. Initial state is empty so the
// server render and the first client render agree; the effect then syncs
// from the address. popstate covers Back/Forward; the document click
// listener covers same-page <Link> navigations (Next soft-navigates via
// history.pushState without firing popstate).
import { useEffect, useState } from "react";

export function useUrlSearchParams(): URLSearchParams {
  const [params, setParams] = useState<URLSearchParams>(() => new URLSearchParams());
  useEffect(() => {
    const readUrl = () => setParams(new URLSearchParams(window.location.search));
    const onClick = (event: MouseEvent) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
        return;
      }
      const anchor = (event.target as Element | null)?.closest?.("a[href]") as HTMLAnchorElement | null;
      if (!anchor || anchor.target === "_blank" || anchor.hasAttribute("download")) {
        return;
      }
      const href = new URL(anchor.href, window.location.href);
      if (
        href.origin === window.location.origin &&
        href.pathname === window.location.pathname &&
        href.search !== window.location.search
      ) {
        setParams(new URLSearchParams(href.search));
      }
    };
    readUrl();
    window.addEventListener("popstate", readUrl);
    document.addEventListener("click", onClick);
    return () => {
      window.removeEventListener("popstate", readUrl);
      document.removeEventListener("click", onClick);
    };
  }, []);
  return params;
}
