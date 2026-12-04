import { moderateDisplayName } from "@/src/courses/community/moderation";
import { cleanPublicDisplayName, suggestPublicDisplayName } from "@/src/courses/community/public-profile";
import { toUserInfo } from "@/src/lib/auth/user-info";
import { createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped } from "@/src/lib/read-capped";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createServerSupabase } from "@/src/lib/supabase/server";

const limiter = createRouteLimiter({ limit: 10, windowMs: 60_000, bindingName: "RL_AUTH" });
const MAX_BODY_BYTES = 4 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readDisplayNameInput(request: Request): Promise<string | null> {
  try {
    const parsed: unknown = JSON.parse(await readCapped(request, MAX_BODY_BYTES));
    if (!isRecord(parsed) || typeof parsed.displayName !== "string") return null;
    return parsed.displayName;
  } catch {
    return null;
  }
}

export async function GET(): Promise<Response> {
  const supabase = await createServerSupabase();
  if (!supabase) {
    return Response.json({ error: "unavailable" }, { status: 503 });
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    return Response.json({ error: "unauthorized" }, { status: 401 });
  }

  const { data, error } = await supabase
    .from("public_profiles")
    .select("display_name")
    .eq("user_id", authData.user.id)
    .maybeSingle();

  if (error) {
    return Response.json({ error: "error" }, { status: 500 });
  }

  const userInfo = toUserInfo(authData.user);
  return Response.json({
    displayName: data?.display_name ?? null,
    suggestion: suggestPublicDisplayName(userInfo?.displayName),
  });
}

export async function PUT(request: Request): Promise<Response> {
  const raw = await readDisplayNameInput(request);
  if (raw === null) {
    return Response.json({ ok: false, reason: "invalid" }, { status: 400 });
  }

  const displayName = cleanPublicDisplayName(raw);
  if (!displayName) {
    return Response.json({ ok: false, reason: "invalid" }, { status: 400 });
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
  const burst = await limiter.checkAsync(rateLimitKey("public-profile", userId));
  if (!burst.ok) {
    return Response.json(
      { ok: false, reason: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(burst.retryAfterSeconds) } },
    );
  }

  const moderation = await moderateDisplayName(displayName);
  if (!moderation.ok) {
    return Response.json({ ok: false, reason: "rejected" }, { status: 400 });
  }

  const service = createServiceSupabase();
  if (!service) {
    return Response.json({ ok: false, reason: "error" }, { status: 503 });
  }

  const { error: upsertError } = await service
    .from("public_profiles")
    .upsert(
      { user_id: userId, display_name: displayName, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );

  if (upsertError) {
    return Response.json({ ok: false, reason: "error" }, { status: 500 });
  }

  return Response.json({ ok: true, displayName });
}
