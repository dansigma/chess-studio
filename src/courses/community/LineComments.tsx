"use client";

import { useCallback, useEffect, useState } from "react";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { tCommunity } from "@/src/i18n/course-community-strings";
import { formatInteger } from "@/src/i18n/format";
import type { SiteLocale } from "@/src/i18n/locale";
import { Button } from "@/src/studio/ui/Button";
import {
  cleanCommentBody, COMMENT_MAX_LENGTH, commentWho, deleteComment, loadComments, moderateComment,
  postComment, reportComment, type LineComment, type PostCommentFailureReason,
} from "./comments";
import {
  cleanPublicDisplayName, loadPublicProfile, PUBLIC_DISPLAY_NAME_MAX, savePublicProfile,
} from "./public-profile";

/**
 * SIG-1648: questions and notes under a line. Authors are highlighted, other
 * writers are only "Student"; a private note is visible to its writer alone.
 * Row-level security decides what is listed, so a student without course access
 * (or a hidden comment) simply never comes back from the database.
 */
export function LineComments({ courseId, variationId, locale, isAdmin, onCountChange }: {
  courseId: string;
  variationId: string;
  locale: SiteLocale;
  isAdmin: boolean;
  /** SIG-1700: loaded comment count, for the lesson panel's discussion tab. */
  onCountChange?: (count: number) => void;
}) {
  const [comments, setComments] = useState<LineComment[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [draft, setDraft] = useState("");
  const [isPrivate, setIsPrivate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [postError, setPostError] = useState<PostCommentFailureReason | null>(null);
  const [heldNotice, setHeldNotice] = useState(false);
  const [needsName, setNeedsName] = useState(false);
  const [nameDraft, setNameDraft] = useState("");
  const [nameError, setNameError] = useState<"invalid" | "rejected" | "error" | null>(null);

  const refresh = useCallback(async () => {
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    const next = await loadComments(supabase, courseId, variationId);
    setFailed(next === null);
    if (next) setComments(next);
  }, [courseId, variationId]);

  useEffect(() => {
    const supabase = createBrowserSupabase();
    if (!supabase) return;
    let cancel = false;
    void loadComments(supabase, courseId, variationId).then((next) => {
      if (cancel) return;
      setFailed(next === null);
      if (next) setComments(next);
    });
    return () => {
      cancel = true;
    };
  }, [courseId, variationId]);

  useEffect(() => {
    if (comments) {
      onCountChange?.(comments.length);
    }
  }, [comments, onCountChange]);

  async function submit() {
    const body = cleanCommentBody(draft);
    if (!body || busy) return;
    setBusy(true);
    setPostError(null);
    setNameError(null);

    if (needsName && !isPrivate) {
      const cleanedName = cleanPublicDisplayName(nameDraft);
      if (!cleanedName) {
        setBusy(false);
        setNameError("invalid");
        return;
      }
      const saved = await savePublicProfile(cleanedName);
      if (!saved.ok) {
        setBusy(false);
        setNameError(saved.reason === "rejected" ? "rejected" : saved.reason === "invalid" ? "invalid" : "error");
        return;
      }
      setNeedsName(false);
    }

    const result = await postComment(courseId, variationId, body, isPrivate);
    setBusy(false);
    if (!result.ok && result.reason === "needs_name") {
      setNeedsName(true);
      setHeldNotice(false);
      void loadPublicProfile().then((profile) => {
        if (profile?.suggestion) {
          setNameDraft((prev) => (prev ? prev : profile.suggestion));
        }
      });
      return;
    }

    setPostError(result.ok ? null : result.reason);
    setHeldNotice(result.ok && Boolean(result.held));
    if (result.ok) {
      setDraft("");
      setNameDraft("");
      await refresh();
    }
  }

  async function act(run: (client: NonNullable<ReturnType<typeof createBrowserSupabase>>) => Promise<boolean>) {
    const supabase = createBrowserSupabase();
    if (supabase && await run(supabase)) await refresh();
  }

  return (
    <section aria-labelledby="line-comments-title" data-line-comments className="space-y-3">
      <h3 id="line-comments-title" className="text-body font-semibold text-studio-fg">{tCommunity(locale, "community.comments.title")}</h3>
      <form
        className="space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <textarea
          aria-label={tCommunity(locale, "community.comments.label")}
          placeholder={tCommunity(locale, "community.comments.placeholder")}
          value={draft}
          maxLength={COMMENT_MAX_LENGTH}
          rows={3}
          onChange={(event) => setDraft(event.target.value)}
          className="w-full rounded-lg border border-studio-border bg-studio-bg px-3 py-2 text-body text-studio-fg"
        />
        {needsName && !isPrivate ? (
          <div className="space-y-1.5 rounded-lg border border-studio-border bg-studio-panel p-3">
            <label htmlFor="comment-display-name" className="block text-caption font-medium text-studio-fg">
              {tCommunity(locale, "community.comments.namePrompt")}
            </label>
            <input
              id="comment-display-name"
              value={nameDraft}
              maxLength={PUBLIC_DISPLAY_NAME_MAX}
              placeholder={tCommunity(locale, "community.comments.namePlaceholder")}
              onChange={(event) => {
                setNameDraft(event.target.value);
                setNameError(null);
              }}
              className="w-full rounded-lg border border-studio-border bg-studio-bg px-3 py-1.5 text-body text-studio-fg"
            />
            {nameError ? (
              <p role="alert" className="text-caption text-studio-warning-fg">
                {tCommunity(
                  locale,
                  nameError === "rejected"
                    ? "community.comments.nameRejected"
                    : nameError === "invalid"
                      ? "community.comments.nameInvalid"
                      : "community.comments.nameError",
                )}
              </p>
            ) : null}
          </div>
        ) : null}
        <div className="flex flex-wrap items-center gap-3">
          <label className="flex items-center gap-1.5 text-caption text-studio-muted">
            <input
              type="checkbox"
              checked={isPrivate}
              onChange={(event) => {
                setIsPrivate(event.target.checked);
                if (event.target.checked) {
                  setNeedsName(false);
                  setNameError(null);
                }
              }}
            />
            {tCommunity(locale, "community.comments.private")}
          </label>
          <Button type="submit" variant="primary" size="sm" disabled={busy || !cleanCommentBody(draft)} className="ml-auto">
            {tCommunity(locale, "community.comments.post")}
          </Button>
        </div>
        {postError ? (
          <p role="alert" className="text-caption text-studio-warning-fg">
            {tCommunity(
              locale,
              postError === "rate_limited"
                ? "community.comments.rateLimited"
                : postError === "links_not_allowed"
                  ? "community.comments.linksNotAllowed"
                  : "community.comments.postError",
            )}
          </p>
        ) : heldNotice ? (
          <p role="status" className="text-caption text-studio-warning-fg">
            {tCommunity(locale, "community.comments.heldNotice")}
          </p>
        ) : null}
      </form>
      {failed ? <p role="alert" className="text-caption text-studio-warning-fg">{tCommunity(locale, "community.comments.error")}</p> : null}
      {comments && comments.length === 0 && !failed ? (
        <p className="text-caption text-studio-muted">{tCommunity(locale, "community.comments.empty")}</p>
      ) : null}
      <ul className="space-y-2">
        {(comments ?? []).map((comment) => {
          const who = commentWho(comment);
          return (
            <li
              key={comment.id}
              data-comment-author={comment.isAuthor || undefined}
              className={`rounded-lg border px-3 py-2 ${comment.isAuthor ? "border-studio-accent bg-studio-accent-soft" : "border-studio-border bg-studio-bg"} ${comment.hidden ? "opacity-60" : ""}`}
            >
              <div className="flex flex-wrap items-center gap-x-2 text-caption text-studio-muted">
                <span className={comment.isAuthor ? "font-semibold text-studio-accent-text" : "font-medium text-studio-fg"}>
                  {comment.isPrivate
                    ? tCommunity(locale, "community.comments.who.me")
                    : comment.authorName
                      ? `${comment.authorName}${comment.mine ? ` (${tCommunity(locale, "community.leaderboard.you")})` : ""}`
                      : tCommunity(locale, `community.comments.who.${who}`)}
                </span>
                {!comment.isPrivate && comment.isAuthor && comment.authorName ? (
                  <span className="rounded bg-studio-accent-soft px-1.5 py-0.5 text-[11px] font-semibold text-studio-accent-text">
                    {tCommunity(locale, "community.comments.who.author")}
                  </span>
                ) : null}
                {comment.isPrivate ? <span>· {tCommunity(locale, "community.comments.privateBadge")}</span> : null}
                {comment.hidden ? <span>· {tCommunity(locale, "community.comments.hiddenBadge")}</span> : null}
                <time dateTime={comment.createdAt}>{new Date(comment.createdAt).toLocaleDateString(locale === "pt-br" ? "pt-BR" : "en-US")}</time>
                {isAdmin && comment.reportCount > 0 ? (
                  <span className="text-studio-warning-fg">
                    · {tCommunity(locale, comment.reportCount === 1 ? "community.comments.reports.one" : "community.comments.reports.other", {
                      count: formatInteger(locale, comment.reportCount),
                    })}
                  </span>
                ) : null}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words text-body text-studio-fg">{comment.body}</p>
              {comment.held ? (
                <p className="mt-1 text-caption text-studio-warning-fg">
                  {tCommunity(locale, "community.comments.heldNotice")}
                </p>
              ) : null}
              <div className="mt-1 flex gap-3 text-caption">
                {comment.mine ? (
                  <button type="button" className="text-studio-muted hover:text-studio-fg" onClick={() => void act((c) => deleteComment(c, comment.id))}>
                    {tCommunity(locale, "community.comments.delete")}
                  </button>
                ) : !comment.isPrivate ? (
                  <button type="button" disabled={comment.reported} className="text-studio-muted hover:text-studio-fg disabled:opacity-60" onClick={() => void act((c) => reportComment(c, comment.id))}>
                    {tCommunity(locale, comment.reported ? "community.comments.reported" : "community.comments.report")}
                  </button>
                ) : null}
                {isAdmin && !comment.isPrivate ? (
                  <button type="button" className="text-studio-muted hover:text-studio-fg" onClick={() => void act((c) => moderateComment(c, comment.id, !comment.hidden))}>
                    {tCommunity(locale, comment.hidden ? "community.comments.restore" : "community.comments.hide")}
                  </button>
                ) : null}
              </div>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
