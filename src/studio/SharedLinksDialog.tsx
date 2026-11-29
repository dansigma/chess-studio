"use client";

import { useEffect, useState } from "react";
import { htmlLangFor } from "@/src/i18n/locale";
import { tStudioChrome } from "@/src/i18n/studio-chrome-strings";
import { useStudioStore } from "@/src/store/studio-store";
import { showSharedBoardSignInHint } from "./shared-board-actions";
import { Button } from "./ui/Button";
import { Dialog } from "./ui/Dialog";

type Link = { id: string; title: string; expiresAt: string };

function closeDialog() {
  useStudioStore.setState({ sharedLinksDialog: null });
}

function SharedLinksList() {
  const locale = useStudioStore((state) => state.settings.locale);
  const [links, setLinks] = useState<Link[] | "failed" | null>(null);
  const [revoking, setRevoking] = useState<string | null>(null);
  const [revokeFailed, setRevokeFailed] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch("/api/shared-boards", { signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401) {
          closeDialog();
          showSharedBoardSignInHint();
          return;
        }
        if (!response.ok) throw new Error();
        const { links } = await response.json();
        if (!controller.signal.aborted) setLinks(links);
      } catch {
        if (!controller.signal.aborted) setLinks("failed");
      }
    }
    void load();
    return () => controller.abort();
  }, []);

  async function revoke(id: string) {
    setRevoking(id);
    setRevokeFailed(false);
    try {
      const response = await fetch(`/api/shared-boards/${encodeURIComponent(id)}`, { method: "DELETE" });
      if (response.status === 401) {
        closeDialog();
        showSharedBoardSignInHint();
        return;
      }
      if (!response.ok && response.status !== 404) throw new Error();
      setLinks((current) => Array.isArray(current) ? current.filter((link) => link.id !== id) : current);
    } catch {
      setRevokeFailed(true);
    } finally {
      setRevoking(null);
    }
  }

  const dateFormat = new Intl.DateTimeFormat(htmlLangFor(locale), { dateStyle: "medium" });
  return (
    <Dialog title={tStudioChrome(locale, "chrome.file.sharedLinks")} onClose={closeDialog}>
      {links === null ? <p role="status">{tStudioChrome(locale, "chrome.shared.loading")}</p> : null}
      {links === "failed" ? <p role="alert">{tStudioChrome(locale, "chrome.shared.loadFailed")}</p> : null}
      {revokeFailed ? <p role="alert" className="text-studio-danger">{tStudioChrome(locale, "chrome.shared.revokeFailed")}</p> : null}
      {Array.isArray(links) && (links.length === 0 ? (
        <p>{tStudioChrome(locale, "chrome.shared.empty")}</p>
      ) : (
        <ul className="divide-y divide-studio-border">
          {links.map(({ id, title, expiresAt }) => (
            <li key={id} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0 break-words">
                <div className="font-medium text-studio-fg">{title}</div>
                <time dateTime={expiresAt} className="text-caption">
                  {tStudioChrome(locale, "chrome.shared.expires", { date: dateFormat.format(new Date(expiresAt)) })}
                </time>
              </div>
              <Button variant="danger" size="sm" disabled={revoking !== null} onClick={() => void revoke(id)}>
                {tStudioChrome(locale, "chrome.shared.revoke")}
              </Button>
            </li>
          ))}
        </ul>
      ))}
    </Dialog>
  );
}

export function SharedLinksDialog() {
  const dialog = useStudioStore((state) => state.sharedLinksDialog);
  const locale = useStudioStore((state) => state.settings.locale);
  if (!dialog) return null;
  if (dialog.kind === "list") return <SharedLinksList />;

  return (
    <Dialog title={tStudioChrome(locale, "chrome.file.shareLink")} onClose={closeDialog}>
      <p className="mb-2">{tStudioChrome(locale, "chrome.shared.copyFailed")}</p>
      <input
        aria-label={tStudioChrome(locale, "chrome.share.copyLink")}
        readOnly
        value={dialog.url}
        onFocus={(event) => event.currentTarget.select()}
        className="w-full rounded border border-studio-border bg-studio-panel p-2 text-studio-fg"
      />
    </Dialog>
  );
}
