"use client";

import Link from "next/link";
import { useEffect, useState, type ComponentType } from "react";
import { usePathname } from "next/navigation";
import { Settings } from "lucide-react";
import { siteSections } from "@/src/site/sections";
import { BrandLockup } from "@/src/studio/ui/BrandLockup";
import { DueReviewBadge } from "@/src/site/DueReviewBadge";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { SkipLink } from "@/src/site/SkipLink";
import { StreakBadge } from "@/src/site/StreakBadge";
import { AccountMenu } from "@/src/studio/AccountMenu";
import { tSiteChrome } from "@/src/i18n/site-chrome-strings";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { toUserInfo } from "@/src/lib/auth/user-info";
import { canAuthorCourses, isAdmin as isAdminRole, type Role } from "@/src/lib/auth/roles";
import { trackFunnelEvent } from "@/src/lib/analytics-reporter";
import type { CtaId } from "@/src/lib/analytics-events";
import {
  applyRemoteSettings,
  mergeStoredSettings,
  usePreferencesStore,
} from "@/src/store/preferences-store";

// SIG-1729: the Settings dialog (and with it the whole Studio store) loads
// only when the visitor first opens Settings from the header — a plain
// public-page visit never downloads it. The dialog's persistence moved to
// the lazy host (SiteHeaderSettings) with it. Loaded with a plain dynamic
// `import()` on first open (the Next.js lazy-loading guide's on-demand
// pattern) rather than `next/dynamic`, which the node:test stub renders as
// nothing — the manual import is testable end-to-end.
type SiteHeaderSettingsProps = { open: boolean; onClose: () => void };

// Single in-flight/resolved load shared by every header instance: double
// clicks or several headers on one page cannot start duplicate chunk loads
// (or resolve twice and remount the host). Cleared on failure so a later
// click retries.
let settingsHostPromise: Promise<ComponentType<SiteHeaderSettingsProps>> | null = null;

function loadSettingsHost(): Promise<ComponentType<SiteHeaderSettingsProps>> {
  settingsHostPromise ??= import("./SiteHeaderSettings").then((mod) => mod.SiteHeaderSettings);
  return settingsHostPromise;
}

const ADMIN_LINK =
  "shrink-0 rounded-md px-2 py-1 text-studio-accent-text hover:bg-studio-hover-strong transition-colors duration-150";

// SIG-1785: landing-only header funnel CTAs (`/` chrome only — a
// non-landing header must never emit landing funnel events).
const HEADER_CTA_BY_HREF: Partial<Record<string, Extract<CtaId, `header_${string}`>>> = {
  "/courses": "header_courses",
  "/puzzles": "header_puzzles",
  "/studio": "header_studio",
};

export function SiteHeader({
  admin: adminProp,
  isAdmin: isAdminProp,
  reviewCount: reviewCountProp,
  showFullBrand = false,
  landing = false,
}: {
  admin?: boolean;
  isAdmin?: boolean;
  /** Admin-only count badge. When omitted, admins fetch it client-side. */
  reviewCount?: number;
  /**
   * SIG-1743: keep the "Xadrez Digital" wordmark visible on small screens
   * too (the compact lockup hides it below `sm`). The landing (and the
   * login shell, via AuthLayout) opt in; other pages keep icon-only.
   */
  showFullBrand?: boolean;
  /**
   * SIG-1783: on the always-dark landing (`/`), signed-out visitors get a
   * lightweight language toggle instead of the Settings gear (which eagerly
   * loads the Studio store and offers a non-functional Light/Dark choice on
   * the forced-dark page).
   */
  landing?: boolean;
}) {
  const pathname = usePathname();
  // SIG-1729: locale/user come from the small preferences store (mirrored
  // with the Studio store while it is loaded), not the Studio store itself.
  const locale = usePreferencesStore((state) => state.locale);
  const user = usePreferencesStore((state) => state.user);
  const setUser = usePreferencesStore((state) => state.setUser);
  const [reviewCount, setReviewCount] = useState(reviewCountProp ?? 0);
  const [resolvedRole, setResolvedRole] = useState<{ userId: string; role: Role | null } | null>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [SettingsHost, setSettingsHost] = useState<ComponentType<SiteHeaderSettingsProps> | null>(null);

  const activeRole = user?.id && resolvedRole?.userId === user.id ? resolvedRole.role : null;
  const effectiveAdmin = adminProp ?? canAuthorCourses(activeRole);
  const effectiveIsAdmin = isAdminProp ?? isAdminRole(activeRole);

  function openSettings() {
    setSettingsOpen(true);
    if (!SettingsHost) {
      void loadSettingsHost()
        .then((Host) => setSettingsHost(() => Host))
        .catch(() => {
          settingsHostPromise = null;
          setSettingsOpen(false);
        });
    }
  }

  useEffect(() => {
    const supabase = createBrowserSupabase();
    if (!supabase) {
      return;
    }
    let cancel = false;
    const syncSession = async (current: Parameters<typeof toUserInfo>[0] | null) => {
      if (cancel) {
        return;
      }
      setUser(current ? toUserInfo(current) : null);
      if (current && typeof supabase.from === "function") {
        // SIG-1729: remote settings load lazily (signed-in visits only).
        // They merge into the persisted record (read back via
        // hydrateLocalSettings when the Studio store later loads) and into
        // preferences (locale/colour scheme — `mergeStoredSettings` syncs
        // both in-memory), and — when the Studio store is already loaded on
        // this page — into its in-memory settings via the
        // preferences-store registry, so a later persist from Studio cannot
        // write stale values back over the remote ones.
        try {
          const { loadRemoteSettingsForUser } = await import("@/src/lib/studio-persistence");
          const remote = await loadRemoteSettingsForUser(current.id).catch(() => null);
          if (!cancel && remote) {
            mergeStoredSettings(remote as unknown as Record<string, unknown>);
            applyRemoteSettings(remote);
          }
        } catch {
          // Remote settings are best-effort on public chrome.
        }
      }
    };
    void supabase.auth.getUser().then(
      ({ data }) => syncSession(data.user ?? null),
      () => {},
    );
    const authSub = supabase.auth.onAuthStateChange?.((_event, session) => {
      void syncSession(session?.user ?? null);
    });
    return () => {
      cancel = true;
      authSub?.data?.subscription?.unsubscribe();
    };
  }, [setUser]);

  useEffect(() => {
    if ((adminProp !== undefined && isAdminProp !== undefined) || !user?.id) {
      return;
    }
    // SIG-1782: anonymous visitors have no role to resolve — avoid the
    // `currentUserRole()` server-action POST entirely. Signed-in visits
    // fetch once per user id (including partial SSR hints where only one
    // of `admin`/`isAdmin` was passed), and `activeRole` ignores stale
    // state when signing out or switching users.
    const targetUserId = user.id;
    let cancel = false;
    void (async () => {
      try {
        const { currentUserRole } = await import("@/src/courses/publish");
        const role = await currentUserRole();
        if (!cancel) {
          setResolvedRole({ userId: targetUserId, role });
        }
      } catch {
        if (!cancel) {
          setResolvedRole({ userId: targetUserId, role: null });
        }
      }
    })();
    return () => {
      cancel = true;
    };
  }, [adminProp, isAdminProp, user?.id]);

  useEffect(() => {
    if (reviewCountProp !== undefined || !effectiveIsAdmin) {
      return;
    }
    let cancel = false;
    void (async () => {
      try {
        // Client-side fetch keeps the count out of every public page payload:
        // the action is admin-gated and returns forbidden for anyone else.
        const { reviewQueueCountAction } = await import("@/app/admin/courses/actions");
        const result = await reviewQueueCountAction();
        if (!cancel && result.ok) {
          setReviewCount(result.data.count);
        }
      } catch {
        // Fail closed: leave the badge hidden if the count request fails.
      }
    })();
    return () => {
      cancel = true;
    };
  }, [effectiveIsAdmin, reviewCountProp]);

  useEffect(() => {
    if (!accountOpen) {
      return;
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") {
        return;
      }
      event.stopPropagation();
      setAccountOpen(false);
    }
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [accountOpen]);

  // SIG-1783: the visible "EN"/"PT" text stays part of the accessible name
  // (axe label-content-name-mismatch), with the localized action after it.
  const languageToggleText = locale === "pt-br" ? "EN" : "PT";
  const languageToggleLabel = `${languageToggleText} — ${tSiteChrome(
    locale,
    locale === "pt-br" ? "site.header.languageToggleToEn" : "site.header.languageToggleToPt",
  )}`;

  return (
    <header className="relative z-30 flex h-12 min-w-0 items-center gap-2 border-b border-studio-border bg-studio-chrome px-3 sm:gap-4 sm:px-4">
      {/* SIG-1745: first focusable element on every page using this header. */}
      <SkipLink label={tSiteChrome(locale, "site.header.skipToContent")} />
      {accountOpen ? (
        <button
          type="button"
          className="fixed inset-0 z-10 cursor-default"
          onClick={() => setAccountOpen(false)}
          aria-label={tSiteChrome(locale, "site.header.closeMenu")}
        />
      ) : null}
      <Link
        href="/"
        className="relative z-20 -ml-1.5 shrink-0 rounded-md px-1.5 py-1 transition-colors duration-150 hover:bg-studio-hover-strong hover:text-studio-fg"
      >
        <BrandLockup compact={!showFullBrand} />
      </Link>
      <nav className="relative z-20 flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto sm:gap-1 whitespace-nowrap text-body [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
        {siteSections(locale).map((section) => {
          const active = pathname === section.href || pathname.startsWith(`${section.href}/`);
          // SIG-1728: Studio/Puzzles are heavy routes — defer their
          // prefetch to link intent so public pages stay light.
          const NavLink =
            section.href === "/studio" || section.href === "/puzzles" ? HoverPrefetchLink : Link;
          const headerCta = landing ? HEADER_CTA_BY_HREF[section.href] : undefined;
          return (
            <NavLink
              key={section.href}
              href={section.href}
              onClick={
                headerCta
                  ? () => trackFunnelEvent({ event: "cta_click", cta: headerCta, path: "/", locale })
                  : undefined
              }
              aria-current={active ? "page" : undefined}
              className={`shrink-0 rounded-md px-1.5 py-1 transition-colors sm:px-2 duration-150 ${
                active
                  ? "bg-studio-accent-soft text-studio-fg"
                  : "text-studio-muted hover:bg-studio-hover-strong hover:text-studio-fg"
              }`}
            >
              {section.label}
            </NavLink>
          );
        })}
        {effectiveIsAdmin ? (
          <>
            <Link href="/admin/users" className={ADMIN_LINK}>
              {tSiteChrome(locale, "site.header.adminUsers")}
            </Link>
            <Link href="/admin/courses" className={ADMIN_LINK}>
              {tSiteChrome(locale, "site.header.reviewCourses")}
              {reviewCount > 0 ? (
                <span
                  className="ml-1 inline-flex min-w-5 items-center justify-center rounded-full bg-studio-accent-solid px-1 text-caption text-studio-accent-fg"
                  aria-label={tSiteChrome(locale, "site.header.reviewCountAria", { count: reviewCount })}
                >
                  {reviewCount}
                </span>
              ) : null}
            </Link>
          </>
        ) : null}
        {effectiveAdmin ? (
          <Link href="/courses/admin" className={ADMIN_LINK}>
            {tSiteChrome(locale, "site.header.createCourse")}
          </Link>
        ) : null}
      </nav>
      <div className="relative z-20 ml-auto flex shrink-0 items-center gap-1.5 sm:gap-2">
        <StreakBadge locale={locale} userId={user?.id ?? null} />
        <DueReviewBadge locale={locale} userId={user?.id ?? null} />
        {!user?.email && landing ? (
          // SIG-1783: on `/` the Settings gear loads the whole Studio store
          // and its Light/Dark selector does nothing on the forced-dark
          // landing, so signed-out visitors get a lightweight language
          // toggle instead (mergeStoredSettings persists without importing
          // studio-store). Signed-in visitors keep Settings in the avatar menu.
          <button
            type="button"
            aria-label={languageToggleLabel}
            title={languageToggleLabel}
            onClick={() => {
              mergeStoredSettings({ locale: locale === "pt-br" ? "en" : "pt-br" });
            }}
            className="flex min-h-8 min-w-8 shrink-0 items-center justify-center rounded-md px-2 text-xs font-semibold text-studio-muted transition-colors duration-150 hover:bg-studio-hover-strong hover:text-studio-fg focus-visible:ring-2 focus-visible:ring-studio-accent"
          >
            {languageToggleText}
          </button>
        ) : !user?.email ? (
          // SIG-1693: signed-in users already have Settings in the avatar menu;
          // keep the gear only for visitors who see just "Sign in".
          <button
            type="button"
            aria-label={tSiteChrome(locale, "site.header.settings")}
            title={tSiteChrome(locale, "site.header.settings")}
            onClick={() => {
              setAccountOpen(false);
              openSettings();
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-studio-muted transition-colors duration-150 hover:bg-studio-hover-strong hover:text-studio-fg"
          >
            <Settings size={16} aria-hidden />
          </button>
        ) : null}
        <AccountMenu
          user={user}
          locale={locale}
          open={accountOpen}
          onToggle={() => setAccountOpen((prev) => !prev)}
          onClose={() => setAccountOpen(false)}
          onOpenSettings={openSettings}
          onSignInClick={
            landing
              ? () => trackFunnelEvent({ event: "cta_click", cta: "header_signin", path: "/", locale })
              : undefined
          }
        />
      </div>
      {SettingsHost ? (
        <SettingsHost open={settingsOpen} onClose={() => setSettingsOpen(false)} />
      ) : null}
    </header>
  );
}
