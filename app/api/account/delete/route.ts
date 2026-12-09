import { isSameOriginRequest } from "@/src/lib/auth/same-origin";
import { clientIp, createRouteLimiter, rateLimitKey } from "@/src/lib/rate-limit";
import { readCapped } from "@/src/lib/read-capped";
import { createServiceSupabase } from "@/src/lib/supabase/admin";
import { createPublicServerSupabase, createServerSupabase } from "@/src/lib/supabase/server";

// SIG-1741: self-service account deletion ("Excluir minha conta").
//
// Re-authentication, by identity type (from the session user's identities):
// - e-mail/password-only accounts must re-enter their password, verified
//   with a throwaway cookie-free client so the caller's session is never
//   replaced;
// - accounts with an OAuth identity (Google-only, or mixed e-mail + OAuth —
//   an e-mail identity may be a magic-link address with no usable password)
//   may instead type their account e-mail AND have signed in within the
//   last 15 minutes. A stale session gets `stale_session`; the UI then
//   sends the user through /auth/google/start (prompt=select_account),
//   which forces a fresh Google sign-in and makes last_sign_in_at current
//   again. Mixed accounts pass on EITHER path.
// - accounts with no e-mail at all can run neither check and get
//   `contact_support` (the UI points them at support instead of looping
//   on a generic failure).
//
// Rate limiting: the per-user quota counts every attempt. The per-IP quota
// is generous (30 failures / 10 min) and counts FAILED re-authentication
// only, so one caller guessing passwords cannot exhaust a shared NAT IP
// for other signed-in users behind it — a correct re-auth from that IP
// still goes through.
//
// Deletion itself is `auth.admin.deleteUser` with the service role: every
// FK to auth.users cascades or sets null (supabase/tests/
// account_delete_cascades.sql locks that in). The two e-mail-keyed tables
// it cannot reach — the course_admins allowlist and coach_invites — are
// deleted first, still scoped to the caller's own e-mail.
const userLimiter = createRouteLimiter({ limit: 10, windowMs: 10 * 60 * 1000, bindingName: "RL_AUTH" });
const ipFailureLimiter = createRouteLimiter({ limit: 30, windowMs: 10 * 60 * 1000, bindingName: "RL_AUTH" });

const MAX_BODY_BYTES = 4 * 1024;
const FRESH_LOGIN_WINDOW_MS = 15 * 60 * 1000;

type AuthUserLike = {
  id: string;
  email?: string | null;
  last_sign_in_at?: string | null;
  app_metadata?: Record<string, unknown> | null;
  identities?: ReadonlyArray<{ provider?: unknown }> | null;
};

function providersOf(user: AuthUserLike): Set<string> {
  const providers = new Set<string>();
  if (typeof user.app_metadata?.provider === "string") {
    providers.add(user.app_metadata.provider);
  }
  const listed = user.app_metadata?.providers;
  if (Array.isArray(listed)) {
    for (const provider of listed) {
      if (typeof provider === "string") providers.add(provider);
    }
  }
  for (const identity of user.identities ?? []) {
    if (typeof identity?.provider === "string") providers.add(identity.provider);
  }
  return providers;
}

/** Password check via a throwaway client; null when no client is configured. */
async function checkPassword(user: AuthUserLike, password: string): Promise<boolean | null> {
  const publicClient = createPublicServerSupabase();
  if (!publicClient) {
    return null;
  }
  const { data, error } = await publicClient.auth.signInWithPassword({ email: user.email!, password });
  return !error && data.user?.id === user.id;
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
  if (!email) {
    // No e-mail on the account: neither re-auth path can run (the password
    // check needs the address; typed confirmation needs something to
    // type). Say so plainly instead of a generic failure to retry forever.
    return Response.json({ ok: false, reason: "contact_support" }, { status: 403 });
  }

  const userVerdict = await userLimiter.checkAsync(rateLimitKey("account-delete", user.id));
  if (!userVerdict.ok) {
    return Response.json(
      { ok: false, reason: "rate_limited" },
      { status: 429, headers: { "Retry-After": String(userVerdict.retryAfterSeconds) } },
    );
  }

  // Re-authentication. Failures never reveal which check failed beyond the
  // stale-session recovery path the UI needs. Password-only accounts (an
  // e-mail identity and nothing else) must pass the password check; every
  // other account — OAuth-only or mixed — passes on the password (when an
  // e-mail identity exists) OR on typed e-mail + fresh sign-in.
  const providers = providersOf(user);
  const hasEmailIdentity = providers.has("email");
  const hasOAuthIdentity = [...providers].some((provider) => provider !== "email");
  const passwordOnly = hasEmailIdentity && !hasOAuthIdentity;

  let authed = false;
  let stale = false;
  if (passwordOnly) {
    if (input.password) {
      const checked = await checkPassword(user, input.password);
      if (checked === null) {
        return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
      }
      authed = checked;
    }
  } else {
    if (hasEmailIdentity && input.password) {
      const checked = await checkPassword(user, input.password);
      if (checked === null) {
        return Response.json({ ok: false, reason: "unavailable" }, { status: 503 });
      }
      authed = checked;
    }
    if (!authed) {
      const confirmed = input.confirmEmail?.trim().toLowerCase() ?? "";
      if (confirmed === email) {
        const lastSignIn = user.last_sign_in_at ? Date.parse(user.last_sign_in_at) : Number.NaN;
        if (Number.isFinite(lastSignIn) && Date.now() - lastSignIn <= FRESH_LOGIN_WINDOW_MS) {
          authed = true;
        } else {
          stale = true;
        }
      }
    }
  }

  if (stale && !authed) {
    return Response.json({ ok: false, reason: "stale_session" }, { status: 403 });
  }
  if (!authed) {
    // Only failed attempts count against the shared-IP quota, so a victim
    // of someone else's guessing run can still delete with the right
    // credentials from the same NAT address.
    const ipVerdict = await ipFailureLimiter.checkAsync(rateLimitKey("account-delete-ip", clientIp(request.headers)));
    if (!ipVerdict.ok) {
      return Response.json(
        { ok: false, reason: "rate_limited" },
        { status: 429, headers: { "Retry-After": String(ipVerdict.retryAfterSeconds) } },
      );
    }
    return Response.json({ ok: false, reason: "reauth_failed" }, { status: 401 });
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
