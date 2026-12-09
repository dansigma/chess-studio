"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { SiteLocale } from "@/src/i18n/locale";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { useStudioStore } from "@/src/store/studio-store";
import { signOutEverywhere } from "./AccountMenu";
import { Button } from "./ui/Button";

// SIG-1741: "Your data" section of Settings — LGPD export download and
// self-service account deletion. Both controls render only for a signed-in
// user (the section is inside SettingsDialog, shared by the site header and
// the Studio). Deletion asks for re-authentication matched to the account
// type: a password for e-mail/password-only users, typed e-mail
// confirmation for Google/OAuth users (the server also requires a fresh
// sign-in there; see app/api/account/delete/route.ts), and BOTH options
// for mixed accounts — an e-mail identity may have no usable password
// (magic link), so the OAuth path must stay available. The auth kind is
// read from the browser session's identities; until that resolves
// (`unknown`) both inputs show and the server decides which one it needs.
type AuthKind = "password" | "oauth" | "both" | "unknown";
type DeleteError = "reauth" | "stale" | "contact" | "generic" | null;

export function AccountDataSection() {
  const user = useStudioStore((state) => state.user);
  const locale = useStudioStore((state) => state.settings.locale);
  if (!user) {
    return null;
  }
  return <AccountDataForm key={user.id} locale={locale} email={user.email} />;
}

function AccountDataForm({ locale, email }: { locale: SiteLocale; email: string | null }) {
  const [authKind, setAuthKind] = useState<AuthKind>("unknown");
  const [downloading, setDownloading] = useState(false);
  const [downloadFailed, setDownloadFailed] = useState(false);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmEmail, setConfirmEmail] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<DeleteError>(null);
  const deleteButtonRef = useRef<HTMLButtonElement>(null);
  const passwordInputRef = useRef<HTMLInputElement>(null);
  const confirmEmailInputRef = useRef<HTMLInputElement>(null);
  const wasConfirmingRef = useRef(false);

  useEffect(() => {
    let cancel = false;
    void createBrowserSupabase()
      ?.auth.getUser()
      .then(({ data }) => {
        if (cancel || !data.user) {
          return;
        }
        const user = data.user as unknown as {
          app_metadata?: Record<string, unknown> | null;
          identities?: ReadonlyArray<{ provider?: unknown }> | null;
        };
        const providers = new Set<string>();
        if (typeof user.app_metadata?.provider === "string") {
          providers.add(user.app_metadata.provider);
        }
        if (Array.isArray(user.app_metadata?.providers)) {
          for (const provider of user.app_metadata.providers) {
            if (typeof provider === "string") providers.add(provider);
          }
        }
        for (const identity of user.identities ?? []) {
          if (typeof identity?.provider === "string") providers.add(identity.provider);
        }
        const hasEmail = providers.has("email");
        const hasOAuth = [...providers].some((provider) => provider !== "email");
        // No provider detected at all: stay "unknown" (both fields shown,
        // server decides) instead of assuming an OAuth-only account.
        setAuthKind(
          !hasEmail && !hasOAuth ? "unknown" : hasEmail && hasOAuth ? "both" : hasEmail ? "password" : "oauth",
        );
      })
      .catch(() => {
        // Detection failed: stay "unknown" and let the server decide.
      });
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    if (confirmingDelete) {
      (passwordInputRef.current ?? confirmEmailInputRef.current)?.focus();
    } else if (wasConfirmingRef.current) {
      deleteButtonRef.current?.focus();
    }
    wasConfirmingRef.current = confirmingDelete;
  }, [confirmingDelete]);

  const downloadData = async () => {
    if (downloading) {
      return;
    }
    setDownloading(true);
    setDownloadFailed(false);
    try {
      const response = await fetch("/api/account/export", { method: "POST", credentials: "same-origin" });
      if (!response.ok) {
        throw new Error(`export failed: ${response.status}`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `chess-studio-data-${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      setDownloadFailed(true);
    } finally {
      setDownloading(false);
    }
  };

  const emailMatches = !!email && confirmEmail.trim().toLowerCase() === email.toLowerCase();
  const canSubmitDelete =
    authKind === "oauth" ? emailMatches : authKind === "password" ? password.length > 0 : password.length > 0 || emailMatches;

  const cancelDelete = () => {
    setConfirmingDelete(false);
    setDeleteError(null);
    setPassword("");
    setConfirmEmail("");
  };

  const submitDelete = async (event: FormEvent) => {
    event.preventDefault();
    if (deleting || !canSubmitDelete) {
      return;
    }
    setDeleting(true);
    setDeleteError(null);
    try {
      const response = await fetch("/api/account/delete", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          password: password || undefined,
          confirmEmail: confirmEmail || undefined,
        }),
      });
      if (response.ok) {
        // Reuse the shared sign-out path: clears local Studio data, ends
        // the browser/server sessions and redirects to /login.
        await signOutEverywhere();
        return;
      }
      const body = (await response.json().catch(() => null)) as { reason?: unknown } | null;
      if (response.status === 401) {
        setDeleteError("reauth");
      } else if (response.status === 403 && body?.reason === "stale_session") {
        setDeleteError("stale");
      } else if (response.status === 403 && body?.reason === "contact_support") {
        setDeleteError("contact");
      } else {
        setDeleteError("generic");
      }
    } catch {
      setDeleteError("generic");
    } finally {
      setDeleting(false);
    }
  };

  const signInAgainWithGoogle = () => {
    // Full-page navigation is the point: /auth/google/start redirects on to
    // Google (prompt=select_account) and back with a fresh session, which
    // is what the delete route's fresh-login check requires.
    // Keep the query string too, so the return lands on the same view.
    const next = `${window.location.pathname}${window.location.search}`;
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.href = `/auth/google/start?next=${encodeURIComponent(next)}`;
  };

  const deleteErrorText =
    deleteError === "reauth"
      ? tStudioChrome(locale, "chrome.settings.data.reauthFailed")
      : deleteError === "stale"
        ? tStudioChrome(locale, "chrome.settings.data.staleSession")
        : deleteError === "contact"
          ? tStudioChrome(locale, "chrome.settings.data.contactSupport")
          : deleteError === "generic"
            ? tStudioChrome(locale, "chrome.settings.data.deleteError")
            : null;

  const inputClassName =
    "h-7 min-w-0 flex-1 rounded-md border border-studio-border-strong bg-studio-panel px-2 text-dense text-studio-fg";

  return (
    <section className="border-t border-studio-border pt-2 first:border-t-0 first:pt-0">
      <h3 className="pb-1 text-caption uppercase tracking-wider text-studio-faint">
        {tStudioChrome(locale, "chrome.settings.data.title")}
      </h3>
      <div className="flex items-center justify-between gap-4 py-2">
        <span className="text-body text-studio-fg">{tStudioChrome(locale, "chrome.settings.data.download")}</span>
        <Button type="button" variant="secondary" size="sm" disabled={downloading} onClick={() => void downloadData()}>
          {downloading
            ? tStudioChrome(locale, "chrome.settings.data.downloading")
            : tStudioChrome(locale, "chrome.settings.data.download")}
        </Button>
      </div>
      <p className="text-caption text-studio-faint">{tStudioChrome(locale, "chrome.settings.data.downloadHint")}</p>
      {downloadFailed ? (
        <p role="alert" className="pt-1 text-dense text-studio-danger">
          {tStudioChrome(locale, "chrome.settings.data.downloadError")}
        </p>
      ) : null}
      <div className="flex items-center justify-between gap-4 py-2">
        <span className="text-body text-studio-fg">{tStudioChrome(locale, "chrome.settings.data.delete")}</span>
        {!confirmingDelete ? (
          <Button
            ref={deleteButtonRef}
            type="button"
            variant="danger"
            size="sm"
            onClick={() => {
              setDeleteError(null);
              setConfirmingDelete(true);
            }}
          >
            {tStudioChrome(locale, "chrome.settings.data.delete")}
          </Button>
        ) : null}
      </div>
      {confirmingDelete ? (
        <form className="grid gap-2 pb-2" onSubmit={(event) => void submitDelete(event)}>
          <p className="text-body text-studio-fg">{tStudioChrome(locale, "chrome.settings.data.deleteWarning")}</p>
          {authKind === "both" ? (
            <p className="text-caption text-studio-faint">{tStudioChrome(locale, "chrome.settings.data.oauthHint")}</p>
          ) : null}
          {authKind !== "oauth" ? (
            <div className="flex items-center justify-between gap-4 py-1">
              <label htmlFor="account-data-password" className="text-body text-studio-fg">
                {tStudioChrome(locale, "chrome.settings.data.passwordLabel")}
              </label>
              <div className="flex min-w-0 flex-1 items-center justify-end">
                <input
                  ref={passwordInputRef}
                  id="account-data-password"
                  type="password"
                  value={password}
                  onChange={(event) => setPassword(event.target.value)}
                  autoComplete="current-password"
                  disabled={deleting}
                  className={inputClassName}
                />
              </div>
            </div>
          ) : null}
          {authKind !== "password" ? (
            <div className="flex items-center justify-between gap-4 py-1">
              <label htmlFor="account-data-confirm-email" className="text-body text-studio-fg">
                {tStudioChrome(locale, "chrome.settings.data.confirmEmailLabel")}
              </label>
              <div className="flex min-w-0 flex-1 items-center justify-end">
                <input
                  ref={confirmEmailInputRef}
                  id="account-data-confirm-email"
                  type="text"
                  value={confirmEmail}
                  onChange={(event) => setConfirmEmail(event.target.value)}
                  autoComplete="email"
                  disabled={deleting}
                  className={inputClassName}
                />
              </div>
            </div>
          ) : null}
          {deleteErrorText ? (
            <p role="alert" className="text-dense text-studio-danger">
              {deleteErrorText}
            </p>
          ) : null}
          {deleteError === "stale" ? (
            <div>
              <Button type="button" variant="secondary" size="sm" disabled={deleting} onClick={signInAgainWithGoogle}>
                {tStudioChrome(locale, "chrome.settings.data.signInAgain")}
              </Button>
            </div>
          ) : null}
          <div className="flex items-center justify-end gap-2">
            <Button type="button" variant="ghost" size="sm" disabled={deleting} onClick={cancelDelete}>
              {tStudioChrome(locale, "chrome.settings.data.deleteCancel")}
            </Button>
            <Button type="submit" variant="danger" size="sm" disabled={deleting || !canSubmitDelete}>
              {deleting
                ? tStudioChrome(locale, "chrome.settings.data.deleting")
                : tStudioChrome(locale, "chrome.settings.data.deleteConfirm")}
            </Button>
          </div>
        </form>
      ) : null}
    </section>
  );
}
