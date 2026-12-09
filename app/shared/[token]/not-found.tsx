import type { Metadata } from "next";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { SharedBoardNotFound } from "@/src/studio/SharedBoardNotFound";

// SIG-1724: branded dead-end for unknown/revoked/expired shared links. The
// page calls notFound() on the server, so this renders with HTTP 404 inside
// the root layout; the header/footer live here because the page component
// (which normally renders them) is not mounted on this path.
//
// This boundary is a Server Component so it can carry the shared page's
// metadata policy explicitly: Next auto-injects `noindex` on 404s, but it
// does not inherit this segment's `no-referrer` (the token must not leak
// via Referer) or `nofollow`, and the title would fall back to the root
// default. Server metadata cannot follow the client locale switch, so the
// title uses the site-default pt-BR fallback, like the courses metadata.
export const metadata: Metadata = {
  title: "Tabuleiro compartilhado indisponível",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

export default function SharedBoardNotFoundPage() {
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader />
      <SharedBoardNotFound />
      <SiteFooter />
    </div>
  );
}
