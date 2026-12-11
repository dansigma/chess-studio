"use client";

import { useRouter } from "next/navigation";
import { loginHref } from "@/src/lib/auth/redirect-path";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { accountInitials } from "@/src/lib/account-initials";
import { tSiteChrome } from "@/src/i18n/site-chrome-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { usePreferencesStore } from "@/src/store/preferences-store";
import type { UserInfo } from "@/src/store/slices/types";
import { Button } from "./ui/Button";
import { MenuDivider as Divider, MenuItem as Item, MenuSurface } from "./ui/Menu";

/**
 * Clears the local Library before ending the browser and server sessions.
 * SIG-1729: the Studio store is imported dynamically here so public pages
 * (SiteHeader) do not load it until the user actually signs out; on Studio
 * surfaces the chunk is already loaded and this resolves immediately. The
 * preferences user is cleared either way so decoupled chrome reacts at once.
 * SIG-1760: an optional validated `next` is forwarded to the shared server
 * sign-out so switch-account flows (coach invite) run this exact cleanup
 * and then land back on the login page for that return path; without one
 * the server action's plain `/login` redirect applies, as before.
 */
export async function signOutEverywhere(next?: string): Promise<void> {
  let clearSessionFiles: (() => Promise<void>) | undefined;
  let resetStudioUser: ((user: UserInfo | null) => unknown) | undefined;
  try {
    const studio = await import("@/src/store/studio-store");
    clearSessionFiles = studio.clearSessionFilesBeforeSignOut;
    resetStudioUser = (user) => studio.useStudioStore.getState().setUser(user);
  } catch {
    // No Studio chunk (public page, load failure): the browser/server
    // sign-out below and the preferences reset still run.
  }
  try {
    await clearSessionFiles?.();
  } catch {
    // A storage failure must not block the sign-out below.
  }
  try {
    await createBrowserSupabase()?.auth.signOut();
  } finally {
    // The reset clears the Library again; finish it before the redirect.
    // A reset failure must never skip the server sign-out below.
    try {
      await resetStudioUser?.(null);
    } catch {
      // Session reset failed (e.g. storage); sign out anyway.
    } finally {
      usePreferencesStore.getState().setUser(null);
    }
    const { signOut } = await import("@/app/login/actions");
    await signOut(next);
  }
}

/**
 * Name / e-mail lines for the signed-in user. The board sync line shows only
 * when `dirtyCount` is supplied (Studio surfaces).
 */
export function AccountIdentity({
  user,
  locale,
  dirtyCount,
}: {
  user: UserInfo | null;
  locale: SiteLocale;
  dirtyCount?: number;
}) {
  if (!user?.email) {
    return null;
  }
  return (
    <>
      {user.displayName ? (
        <>
          <div className="truncate font-medium text-studio-fg">{user.displayName}</div>
          <div className="truncate text-caption text-studio-muted">{user.email}</div>
        </>
      ) : (
        <div className="truncate font-medium text-studio-fg">{user.email}</div>
      )}
      {dirtyCount !== undefined ? (
        <div className="mt-0.5 flex items-center gap-1.5 text-caption text-studio-faint">
          <span className={`h-1.5 w-1.5 rounded-full ${dirtyCount ? "bg-studio-warning-fg" : "bg-studio-success"}`} />
          {dirtyCount
            ? tSiteChrome(
                locale,
                dirtyCount === 1 ? "site.account.waitingToSync.one" : "site.account.waitingToSync.other",
                { count: dirtyCount },
              )
            : tSiteChrome(locale, "site.account.allSynced")}
        </div>
      ) : null}
    </>
  );
}

/**
 * Shared account avatar / sign-in trigger and menu surface used by both the
 * Studio MenuBar and the site-wide SiteHeader. Studio-only board sync status
 * and the "My boards" shortcut appear only when `onOpenBoards` is supplied.
 * SIG-1729: `user`/`locale` are props (Studio callers pass the Studio store
 * values, SiteHeader passes the preferences store) so this module no longer
 * imports the Studio store.
 */
export function AccountMenu({
  user,
  locale,
  open,
  onToggle,
  onClose,
  onOpenSettings,
  onSignInClick,
  dirtyCount = 0,
  boardCount,
  onOpenBoards,
}: {
  user: UserInfo | null;
  locale: SiteLocale;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onOpenSettings: () => void;
  /** SIG-1785: landing-only sign-in funnel hook (see SiteHeader `landing`). */
  onSignInClick?: () => void;
  dirtyCount?: number;
  boardCount?: number;
  onOpenBoards?: () => void;
}) {
  const router = useRouter();
  const showStudioItems = Boolean(onOpenBoards);

  if (!user?.email) {
    return (
      <Button
        size="sm"
        variant="ghost"
        className="shrink-0 whitespace-nowrap border border-studio-border"
        onClick={() => {
          onSignInClick?.();
          // SIG-1721: read at click time so catalog/lesson query strings
          // (written via history.replaceState, not navigation) are kept.
          const current =
            typeof window === "undefined"
              ? null
              : `${window.location.pathname}${window.location.search}`;
          router.push(loginHref(current));
        }}
      >
        {tSiteChrome(locale, "site.account.signIn")}
      </Button>
    );
  }

  return (
    <>
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        // SIG-1215: initials only — the e-mail stays out of the bar (and
        // out of screenshots); it is in the tooltip and the menu header.
        // SIG-1216: with a display name the tooltip is "Name · email".
        aria-label={
          user.displayName
            ? tSiteChrome(locale, "site.account.labelNamed", { name: user.displayName, email: user.email })
            : tSiteChrome(locale, "site.account.label", { email: user.email })
        }
        title={user.displayName ? `${user.displayName} · ${user.email}` : user.email}
        onClick={onToggle}
        className={`grid h-[26px] w-[26px] shrink-0 place-items-center rounded-full ${
          open ? "ring-2 ring-studio-border-strong" : "hover:ring-2 hover:ring-studio-border"
        }`}
      >
        <span className="relative grid h-[26px] w-[26px] place-items-center rounded-full bg-studio-accent-soft text-[11px] font-bold text-studio-accent-text">
          {accountInitials(user.displayName, user.email)}
          {/* SIG-1198: no "Synced" label — synced is the normal state. Only
              pending changes get a signal: an amber dot on the avatar. */}
          {showStudioItems && dirtyCount ? (
            <span
              className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-studio-warning-fg ring-2 ring-studio-bg"
              title={tSiteChrome(
                locale,
                dirtyCount === 1 ? "site.account.waitingToSync.one" : "site.account.waitingToSync.other",
                { count: dirtyCount },
              )}
            />
          ) : null}
        </span>
      </button>
      {open ? (
        <MenuSurface
          className="absolute right-0 top-[calc(100%+5px)] min-w-60 max-w-[calc(100vw-1.5rem)]"
          onClose={onClose}
        >
          <div className="px-2 pb-1.5 pt-2">
            <AccountIdentity user={user} locale={locale} dirtyCount={showStudioItems ? dirtyCount : undefined} />
          </div>
          <Divider />
          {onOpenBoards ? (
            <Item
              label={tSiteChrome(locale, "site.account.myBoards")}
              shortcut={boardCount !== undefined ? String(boardCount) : undefined}
              onClick={() => {
                onOpenBoards();
                onClose();
              }}
            />
          ) : null}
          <Item
            label={tSiteChrome(locale, "site.account.settings")}
            onClick={() => {
              onOpenSettings();
              onClose();
            }}
          />
          <Divider />
          <Item
            label={tSiteChrome(locale, "site.account.signOut")}
            danger
            onClick={() => {
              onClose();
              void signOutEverywhere();
            }}
          />
        </MenuSurface>
      ) : null}
    </>
  );
}
