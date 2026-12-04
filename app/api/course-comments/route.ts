import { cleanCommentBody, postCommentErrorReason } from "@/src/courses/community/comments";
import { moderateComment, type ModerationOutcome } from "@/src/courses/community/moderation";
import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped } from "@/src/lib/read-capped";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";

const limiter = createRouteLimiter({ limit: 10, windowMs: 60_000, bindingName: "RL_AUTH" });
const MAX_BODY_BYTES = 16 * 1024;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CommentInput = {
  courseId: string;
  variationId: string;
  body: string;
  isPrivate: boolean;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readInput(request: Request): Promise<CommentInput | null> {
  try {
    const parsed: unknown = JSON.parse(await readCapped(request, MAX_BODY_BYTES));
    if (!isRecord(parsed)) return null;

    const { courseId, variationId, body, isPrivate } = parsed;
    if (typeof courseId !== "string" || !UUID_RE.test(courseId)) return null;
    if (typeof variationId !== "string" || variationId.length < 1 || variationId.length > 128) return null;
    if (typeof body !== "string" || typeof isPrivate !== "boolean") return null;

    const cleaned = cleanCommentBody(body);
    if (!cleaned) return null;

    return { courseId, variationId, body: cleaned, isPrivate };
  } catch {
    return null;
  }
}

function findLineTitle(outline: unknown, variationId: string): string {
  if (!Array.isArray(outline)) return "";
  for (const chapter of outline) {
    if (!isRecord(chapter) || !Array.isArray(chapter.variations)) continue;
    for (const variation of chapter.variations) {
      if (isRecord(variation) && variation.id === variationId && typeof variation.title === "string") {
        return variation.title;
      }
    }
  }
  return "";
}

export async function POST(request: Request): Promise<Response> {
  const input = await readInput(request);
  if (!input) {
    return Response.json({ ok: false, reason: "error" }, { status: 400 });
  }

  const supabase = await createServerSupabase();
  if (!supabase) {
    return Response.json({ ok: false, reason: "error" }, { status: 503 });
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    return Response.json({ ok: false, reason: "error" }, { status: 401 });
  }

  const userId = authData.user.id;
  const burst = await limiter.checkAsync(rateLimitKey("course-comments", userId));
  if (!burst.ok) {
    return Response.json(
      { ok: false, reason: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(burst.retryAfterSeconds) } },
    );
  }

  const { data: canAccess, error: accessError } = await supabase.rpc("can_access_course", {
    p_course_id: input.courseId,
  });
  if (accessError) {
    return Response.json({ ok: false, reason: "error" }, { status: 503 });
  }
  if (!canAccess) {
    return Response.json({ ok: false, reason: "error" }, { status: 403 });
  }

  const { data: hasLine, error: lineError } = await supabase.rpc("course_has_line", {
    p_course_id: input.courseId,
    p_variation_id: input.variationId,
  });
  if (lineError) {
    return Response.json({ ok: false, reason: "error" }, { status: 503 });
  }
  if (!hasLine) {
    return Response.json({ ok: false, reason: "error" }, { status: 404 });
  }

  const service = createServiceSupabase();
  if (!service) {
    return Response.json({ ok: false, reason: "error" }, { status: 503 });
  }

  let moderation: ModerationOutcome | null = null;
  if (!input.isPrivate) {
    const { data: profile, error: profileError } = await service
      .from("public_profiles")
      .select("display_name")
      .eq("user_id", userId)
      .maybeSingle();
    if (profileError) {
      return Response.json({ ok: false, reason: "error" }, { status: 503 });
    }
    if (!profile?.display_name) {
      return Response.json({ ok: false, reason: "needs_name" }, { status: 400 });
    }

    const { data: course } = await service
      .from("courses")
      .select("title, outline")
      .eq("id", input.courseId)
      .maybeSingle();

    const courseTitle = typeof course?.title === "string" ? course.title : "";
    const lineTitle = findLineTitle(course?.outline, input.variationId);
    moderation = await moderateComment(input.body, {
      course: courseTitle,
      line: lineTitle,
    });
  }

  const held = !input.isPrivate && moderation?.status === "hidden";
  const needsReview = !input.isPrivate && moderation?.status === "review";

  const { error: insertError } = await service.from("course_comments").insert({
    course_id: input.courseId,
    variation_id: input.variationId,
    user_id: userId,
    body: input.body,
    is_private: input.isPrivate,
    hidden: held,
    hidden_at: held ? new Date().toISOString() : null,
    hidden_reason: held ? "model" : null,
    needs_review: needsReview,
    moderation_label: moderation?.label ?? null,
    moderation_score: moderation?.score ?? null,
    moderation_model: moderation?.model ?? null,
  });

  if (insertError) {
    const reason = postCommentErrorReason(insertError);
    return Response.json(
      { ok: false, reason },
      { status: reason === "error" ? 500 : 400 },
    );
  }

  return Response.json({ ok: true, held });
}
