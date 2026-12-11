import type { Metadata } from "next";
import { LandingPage } from "@/src/site/LandingPage";
import { buildPageMetadata } from "@/src/site/page-metadata";
import { SITE_NAME } from "@/src/site/sections";
import { SiteHeader } from "@/src/site/SiteHeader";

// SIG-1713: `/` is a real pt-BR landing page instead of a 307 to `/studio` —
// it is the only URL Google has indexed, and it now carries indexable
// content. No `cookies()` or session read in the render path (and no
// redirect for signed-in users), so the route stays statically renderable.
// SIG-1772: the published-courses block is deferred to SIG-1774, so `/` no
// longer fetches courses; `revalidate` is kept for the ISR window.
export const revalidate = 300;

const LANDING_TITLE = `${SITE_NAME} – análise de xadrez com engine`;

// Full canonical + Open Graph/Twitter block from the shared helper (SIG-1710);
// the title is absolute so the root template does not append the name again.
// SIG-1771: the home og:image is the Studio product screenshot
// (`npm run screenshots:landing` regenerates it), replacing the generic
// file-based `app/opengraph-image.png` fallback for `/` only.
export const metadata: Metadata = {
  ...buildPageMetadata({
    title: LANDING_TITLE,
    description:
      "Estúdio de análise de xadrez com engine e explorador de aberturas, além de cursos completos e exercícios de tática.",
    path: "/",
    images: [
      {
        url: "/landing/og-image.jpg",
        width: 1200,
        height: 630,
        type: "image/jpeg",
        alt: "Studio do Xadrez Digital analisando Sindarov contra Gukesh: tabuleiro, linhas do Stockfish, lances humanos, notação e a Base Xadrez Digital.",
      },
    ],
  }),
  title: { absolute: LANDING_TITLE },
};

export default function Home() {
  return (
    // SIG-1772: `/` is always dark — header, hero and footer included —
    // even when the user picked the light theme. The `.landing-shell`
    // scope in globals.css re-declares the dark `:root` tokens (plus the
    // landing-only canvas/glow tokens) on this wrapper, so `<html>` keeps
    // following the toggle for every other page and there is no light
    // flash on hydration (the scope is server-rendered).
    <div className="landing-shell" data-color-scheme="dark">
      {/* SIG-1743: the landing shows the full "Xadrez Digital" wordmark on
          mobile too, not just the icon. */}
      <SiteHeader showFullBrand />
      <LandingPage />
    </div>
  );
}
