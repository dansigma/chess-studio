const ALLOWED_PREFIXES = ["/studio", "/courses", "/puzzles", "/login/update-password", "/admin", "/coach-invite"];
const PROBE_ORIGIN = "http://auth-probe.invalid";

export function safeAuthNext(value: unknown, fallback = "/studio"): string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return fallback;
  if (value.includes("\\")) return fallback;
  let url: URL;
  try {
    url = new URL(value, PROBE_ORIGIN);
  } catch {
    return fallback;
  }
  if (url.origin !== PROBE_ORIGIN) return fallback;
  const path = url.pathname;
  // The parser leaves %2F encoded (it is a path delimiter); a downstream
  // server or proxy may decode it once more, so fail closed on escapes that
  // could still become traversal-significant (dot, slash, backslash, null).
  if (/%(?:2e|2f|5c|00)/i.test(path)) return fallback;
  if (!ALLOWED_PREFIXES.some((p) => path === p || path.startsWith(`${p}/`))) return fallback;
  return `${path}${url.search}`;
}

export type LoginMode = "signin" | "signup";

/** SIG-1721: `/login?mode=signup` opens the form on the sign-up tab. */
export function loginModeFromParam(value: unknown): LoginMode {
  return value === "signup" ? "signup" : "signin";
}

/**
 * SIG-1760: true only for a validated single-token coach-invite return path
 * (`/coach-invite/<token>`). The value still goes through `safeAuthNext`, so
 * off-allowlist lookalikes (`/coach-invitex`, `//evil/…`) never qualify, and
 * only the boolean leaves this helper — the raw token is never echoed into
 * the login page.
 */
export function isCoachInviteNext(value: unknown): boolean {
  const safe = safeAuthNext(value, "");
  if (!safe) return false;
  const path = safe.split("?")[0];
  return /^\/coach-invite\/[^/?#]+$/.test(path);
}

/**
 * SIG-1760: the login tab to open first. An explicit `mode` param wins
 * (`signup`/`signin`); with no explicit mode, a coach-invite `next` opens on
 * sign-up (a new invitee needs an account), and every other `next` keeps
 * the sign-in default.
 */
export function initialLoginMode(nextValue: unknown, modeValue: unknown): LoginMode {
  if (modeValue === "signup" || modeValue === "signin") return modeValue;
  if (isCoachInviteNext(nextValue)) return "signup";
  return loginModeFromParam(modeValue);
}

/**
 * SIG-1721: one shared builder for login/sign-up links. `next` is validated
 * through the same allowlist the login flow applies on submit, so a link
 * built from the current page can never smuggle an off-site target; a
 * missing or rejected `next` is omitted (the flow's default applies).
 */
export function loginHref(next?: string | null, mode?: LoginMode): string {
  const params = new URLSearchParams();
  const safe = next ? safeAuthNext(next, "") : "";
  if (safe) params.set("next", safe);
  if (mode === "signup") params.set("mode", "signup");
  const query = params.toString();
  return query ? `/login?${query}` : "/login";
}
