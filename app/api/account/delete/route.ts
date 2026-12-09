import { isSameOriginRequest } from "@/src/lib/auth/same-origin";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped } from "@/src/lib/read-capped";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createPublicServerSupabase, createServerSupabase } from "@/src/lib/supabase/server";

// SIG-1741: self-service account deletion ("Excluir minha conta").
//
// Re-authentication, by identity type (from the session user's identities):
// - e-mail/password accounts must re-enter their password, verified with a
//   throwaway cookie-free client so the caller's session is never replaced;
// - Google/OAuth-only accounts have no password to re-enter, so they must
//   type their account e-mail AND have signed in within the last 15
//   minutes. A stale session gets `stale_session`; the UI then sends the
//   user through /auth/google/start (prompt=select_account), which forces
//   a fresh Google sign-in and makes last_sign_in_at current again.
//
// Deletion itself is `auth.admin.deleteUser` with the service role: every
// FK to auth.users cascades or sets null (supabase/tests/
// account_delete_cascades.sql locks that in). The two e-mail-keyed tables
// it cannot reach — the course_admins allowlist and coach_invites — are
// deleted first, still scoped to the caller's own e-mail.
const limiter = createRouteLimiter({ limit: 10, windowMs: 10 * 60 * 1000, bindingName: "RL_AUTH" });

const MAX_BODY_BYTES = 4 * 1024;
const FRESH_LOGIN_WINDOW_MS = 15 * 60 * 1000;

type AuthUserLike = {
  id: string;
  email?: string | null;
  last_sign_in_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
  identities?: ReadonlyArray<{ provider?: unknown }> | null;
};

function hasEmailIdentity(user: AuthUserLike): boolean {
  if (typeof user.app_metadata?.provider === "string" && user.app_metadata.provider === "email") {
    return true;
  }
  const providers = user.app_metadata?.providers;
  if (Array.isArray(providers) && providers.includes("email")) {
    return true;
  }
  return (user.identities ?? []).some((identity) => identity?.provider === "email");
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function readDeleteInput(request: Request): Promise<{ password?: string; confirmEmail?: string } | null> {
  try {
    const parsed: unknown = JSON.parse(await readCapped(request, MAX_BODY_BYTES));
    if (!isRecord(parsed)) return null;
    const { password, confirmEmail } = parsed;
    if (password !== undefined && typeof password !== "string") return null;
    if (confirmEmail !== undefined && typeof confirmEmail !== "string") return null;
    return { password, confirmEmail };
  } catch {
    return null;
  }
}

export async function POST(request: Request): Promise<Response> {
  if (!isSameOriginRequest(request)) {
    return Response.json({ ok: false, reason: "forbidden" }, { status: 403 });
  }

  // Shape-validate before rate-limiting (typos must not burn quota); every
  // well-formed attempt below counts, pass or fail.
  const input = await readDeleteInput(request);
  if (!input) {
    return Response.json({ ok: false, reason: "invalid" }, { status: 400 });
  }

  const supabase = await createServerSupabase();
  if (!supabase) {
    return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
  }

  const { data: authData, error: authError } = await supabase.auth.getUser();
  if (authError || !authData?.user) {
    return Response.json({ ok: false, reason: "unauthorized" }, { status: 401 });
  }
  const user = authData.user as unknown as AuthUserLike;
  const email = user.email?.trim().toLowerCase() || null;

  const ip = clientIp(request.headers);
  const userVerdict = await limiter.checkAsync(rateLimitKey("account-delete", user.id));
  const ipVerdict = await limiter.checkAsync(rateLimitKey("account-delete-ip", ip));
  if (!userVerdict.ok || !ipVerdict.ok) {
    const retryAfter = Math.max(
      userVerdict.ok ? 0 : userVerdict.retryAfterSeconds,
      ipVerdict.ok ? 0 : ipVerdict.retryAfterSeconds,
    );
    return Response.json(
      { ok: false, reason: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(retryAfter) } },
    );
  }

  // Re-authentication. Failures never reveal which check failed beyond the
  // stale-session recovery path the UI needs.
  if (hasEmailIdentity(user)) {
    if (!email || !input.password) {
      return Response.json({ ok: false, reason: "reauth_failed" }, { status: 401 });
    }
    const publicClient = createPublicServerSupabase();
    if (!publicClient) {
      return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
    }
    const { data, error } = await publicClient.auth.signInWithPassword({ email: user.email!, password: input.password });
    if (error || data.user?.id !== user.id) {
      return Response.json({ ok: false, reason: "reauth_failed" }, { status: 401 });
    }
  } else {
    const confirmed = input.confirmEmail?.trim().toLowerCase() ?? "";
    if (!email || confirmed !== email) {
      return Response.json({ ok: false, reason: "reauth_failed" }, { status: 401 });
    }
    const lastSignIn = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : Number.NaN;
    if (!Number.isFinite(lastSignIn) || Date.now() - lastSignIn > FRESH_LOGIN_WINDOW_MS) {
      return Response.json({ ok: false, reason: "stale_session" }, { status: 403 });
    }
  }

  const service = createServiceSupabase();
  if (!service) {
    return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
  }

  // Rows keyed by e-mail (no auth.users FK) that deleteUser cannot cascade.
  // Abort before deleting the account if cleanup fails: a leftover
  // course_admins row would silently re-grant admin on a future sign-up
  // with the same e-mail.
  if (email) {
    for (const table of ["course_admins", "coach_invites"] as const) {
      const { error } = await service.from(table).delete().eq("email", email);
      if (error) {
        console.error(`[account-delete] cleanup failed for ${table}`, error);
        return Response.json({ ok: false, reason: "error" }, { status: 500 });
      }
    }
  }

  const { error: deleteError } = await service.auth.admin.deleteUser(user.id);
  if (deleteError) {
    console.error("[account-delete] deleteUser failed", deleteError);
    return Response.json({ ok: false, reason: "error" }, { status: 500 });
  }

  // Best-effort: clear the caller's cookies here; the client also runs the
  // shared sign-out path (local Studio data + server sign-out) on success.
  try {
    await supabase.auth.signOut();
  } catch {
    // The account is already gone; a stale cookie must not fail the reply.
  }

  return Response.json({ ok: true });
}
