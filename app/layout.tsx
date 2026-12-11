import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import Script from "next/script";
import type { ReactNode } from "react";
import "./globals.css";
import { ColorSchemeSync } from "@/src/studio/ColorSchemeSync";
import { COLOR_SCHEME_BOOTSTRAP } from "@/src/studio/color-scheme";
import { LocaleSync } from "@/src/i18n/LocaleSync";
import { ClientErrorReporter } from "@/src/observability/ClientErrorReporter";
import { LANG_BOOTSTRAP } from "@/src/i18n/locale";
import {
  CLOUDFLARE_WEB_ANALYTICS_SRC,
  webAnalyticsBeaconConfig,
  webAnalyticsEnabled,
} from "@/src/lib/web-analytics";
import { SITE_NAME } from "@/src/site/sections";
import { SITE_URL } from "@/src/site/sitemap";
import { PAGE_LOCALE } from "@/src/site/page-metadata";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

// SIG-1710: `metadataBase` resolves every relative canonical/OG URL to
// the apex. No root `alternates.canonical` on purpose: vinext merges
// metadata per top-level key, so a root canonical would be inherited by
// every page without its own and point them all at "/". Public pages set
// their own via `buildPageMetadata` (src/site/page-metadata.ts); the
// root `openGraph` below carries no `url`/`images` for the same reason —
// pages without a social block (noindex branches) still inherit
// siteName/locale/type, and the default `app/opengraph-image.png`
// applies wherever a page omits `images`.
export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: {
    default: `${SITE_NAME} – análise de xadrez com engine`,
    template: `%s · ${SITE_NAME}`,
  },
  description:
    "Análise de xadrez com tabuleiro, engine, notação, explorador de aberturas, cursos e exercícios.",
  openGraph: {
    siteName: SITE_NAME,
    locale: PAGE_LOCALE,
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html
      lang="pt-BR"
      suppressHydrationWarning
      data-color-scheme="dark"
      className={`${geistSans.variable} ${geistMono.variable} h-full dark`}
    >
      <body
        suppressHydrationWarning
        className="min-h-full bg-studio-chrome font-sans text-studio-fg antialiased"
      >
        <Script id="color-scheme-bootstrap" strategy="beforeInteractive">
          {COLOR_SCHEME_BOOTSTRAP}
        </Script>
        <Script id="lang-bootstrap" strategy="beforeInteractive">
          {LANG_BOOTSTRAP}
        </Script>
        <ColorSchemeSync />
        <LocaleSync />
        {/* SIG-1735: global window error / unhandled-rejection reporting. */}
        <ClientErrorReporter />
        {children}
        {/* SIG-1736: cookieless Cloudflare Web Analytics (prod only). */}
        {webAnalyticsEnabled() ? (
          <script defer src={CLOUDFLARE_WEB_ANALYTICS_SRC} data-cf-beacon={webAnalyticsBeaconConfig()} />
        ) : null}
      </body>
    </html>
  );
}
