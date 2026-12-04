// SIG-1648: comments per line — data access and display rules. Authors are
// highlighted, everyone else is just "Student": the API never returns user ids,
// names or e-mails (profiles have no public display name).
import type { createBrowserSupabase } from "@/src/lib/supabase/client";

type Client = NonNullable<ReturnType<typeof createBrowserSupabase>>;

export const COMMENT_MAX_LENGTH = 2000;

export type LineComment = {
  id: string;
  body: string;
  isPrivate: boolean;
  hidden: boolean;
  createdAt: string;
  mine: boolean;
  isAuthor: boolean;
  reported: boolean;
  reportCount: number;
};

export type CommentWho = "me" | "author" | "student";

export function commentWho(comment: Pick<LineComment, "mine" | "isAuthor">): CommentWho {
  return comment.isAuthor ? "author" : comment.mine ? "me" : "student";
}

export function cleanCommentBody(value: string): string | null {
  const body = value.trim();
  return body.length >= 1 && body.length <= COMMENT_MAX_LENGTH ? body : null;
}

export async function loadComments(client: Client, courseId: string, variationId: string): Promise<LineComment[] | null> {
  const { data, error } = await client.rpc("course_comments_list", {
    p_course_id: courseId, p_variation_id: variationId,
  });
  if (error) return null;
  return (data ?? []).map((row) => ({
    id: row.id,
    body: row.body,
    isPrivate: row.is_private,
    hidden: row.hidden,
    createdAt: row.created_at,
    mine: row.mine,
    isAuthor: row.is_author,
    reported: row.reported,
    reportCount: Number(row.report_count),
  }));
}

export type PostCommentFailureReason = "rate_limited" | "links_not_allowed" | "error";

export type PostCommentResult =
  | { ok: true }
  | { ok: false; reason: PostCommentFailureReason };

export function postCommentErrorReason(error: { code?: string | null; message?: string | null }): PostCommentFailureReason {
  const message = error.message ?? "";
  if (message.includes("rate_limited")) return "rate_limited";
  if (message.includes("links_not_allowed")) return "links_not_allowed";
  return "error";
}

export async function postComment(
  client: Client, courseId: string, variationId: string, body: string, isPrivate: boolean,
): Promise<PostCommentResult> {
  const { error } = await client.from("course_comments").insert({
    course_id: courseId, variation_id: variationId, body, is_private: isPrivate,
  });
  if (!error) return { ok: true };
  return { ok: false, reason: postCommentErrorReason(error) };
}

export async function deleteComment(client: Client, id: string): Promise<boolean> {
  const { error } = await client.from("course_comments").delete().eq("id", id);
  return !error;
}

export async function reportComment(client: Client, id: string): Promise<boolean> {
  const { error } = await client.rpc("report_course_comment", { p_comment_id: id });
  return !error;
}

export async function moderateComment(client: Client, id: string, hidden: boolean): Promise<boolean> {
  const { error } = await client.rpc("moderate_course_comment", { p_comment_id: id, p_hidden: hidden });
  return !error;
}
