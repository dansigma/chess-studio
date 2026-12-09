import type { Metadata } from "next";
import { SiteFooter } from "@/src/site/SiteFooter";
import { SiteHeader } from "@/src/site/SiteHeader";
import { SiteNotFound } from "@/src/site/SiteNotFound";

// SIG-1727: branded dead-end for unmatched URLs. This boundary is a Server
// Component so it can carry metadata explicitly (Next auto-injects
// `noindex` on 404s, but the title would fall back to the root default);
// server metadata cannot follow the client locale switch, so the title
// uses the site-default pt-BR fallback, like the shared-board boundary.
// The header/footer live here because no page component mounts on an
// unmatched route; the root layout already applies the current theme, so
// there is no white flash in dark mode.
export const metadata: Metadata = {
  title: "Página não encontrada",
  robots: { index: false, follow: false },
};

export default function RootNotFound() {
  return (
    <div className="min-h-full bg-studio-bg text-studio-fg">
      <SiteHeader />
      <SiteNotFound />
      <SiteFooter />
    </div>
  );
}
