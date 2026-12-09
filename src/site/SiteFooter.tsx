"use client";

import Link from "next/link";
import { t } from "@/src/i18n/strings";
import { LEGAL_COMPANY } from "@/src/lib/legal/config";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { useStudioStore } from "@/src/store/studio-store";

/** Min 32 px tall click area; the footer padding shrinks to keep its resting height. */
const FOOTER_LINK =
  "inline-flex min-h-8 items-center hover:text-studio-fg hover:underline transition-colors duration-150";

/**
 * SIG-1743: the one footer on every public page — Courses, Puzzles, Studio,
 * Contact, Terms, Privacy, in that order. Studio/Puzzles are heavy routes,
 * so their footer links prefetch on intent only (SIG-1728). Contact reuses
 * the legal contact address (contato@xadrez.digital) instead of inventing
 * one — see LEGAL_COMPANY in src/lib/legal/config.ts.
 */
export function SiteFooter() {
  const locale = useStudioStore((state) => state.settings.locale);
  return (
    <footer className="flex flex-wrap justify-center gap-x-4 border-t border-studio-border px-4 py-2 text-caption text-studio-faint">
      <Link href="/courses" className={FOOTER_LINK}>
        {t(locale, "nav.courses")}
      </Link>
      <HoverPrefetchLink href="/puzzles" className={FOOTER_LINK}>
        {t(locale, "nav.puzzles")}
      </HoverPrefetchLink>
      <HoverPrefetchLink href="/studio" className={FOOTER_LINK}>
        {t(locale, "nav.studio")}
      </HoverPrefetchLink>
      <a href={`mailto:${LEGAL_COMPANY.contact}`} className={FOOTER_LINK}>
        {t(locale, "nav.contact")}
      </a>
      <Link href="/termos" className={FOOTER_LINK}>
        {t(locale, "nav.terms")}
      </Link>
      <Link href="/privacidade" className={FOOTER_LINK}>
        {t(locale, "nav.privacy")}
      </Link>
    </footer>
  );
}
