/**
 * Cookie options for the Supabase auth session cookie (`sb-…-auth-token`), shared by the
 * server, middleware/proxy, and browser clients so every write carries the same attributes
 * (SIG-1740).
 *
 * `Secure` is on for https requests and in production, and off for plain http (local dev on
 * http://localhost keeps working). `SameSite=Lax` is the `@supabase/ssr` default, restated
 * here so the posture is explicit at every client site. `HttpOnly` stays off: the browser
 * client reads the session cookie via `document.cookie`, so `HttpOnly` would break it.
 *
 * Lifetime (open question, SIG-1740): the cookie lives 400 days — `@supabase/ssr`'s
 * `DEFAULT_COOKIE_OPTIONS.maxAge` is `400 * 24 * 60 * 60` seconds (the Chrome cookie
 * lifetime cap it cites), and the library forces that value on every write
 * (`{ ...DEFAULT_COOKIE_OPTIONS, ...cookieOptions, maxAge: DEFAULT_COOKIE_OPTIONS.maxAge }`),
 * so a `maxAge` passed here would be ignored. It is deliberately not passed; shortening the
 * lifetime needs an explicit decision plus a different write path.
 */
export function shouldUseSecureAuthCookie(
  input: { protocol?: string | null; isProd?: boolean } = {},
): boolean {
  // An explicit request/browser protocol wins: https is always Secure, http never is
  // (a Secure cookie set over http would be dropped by the browser off localhost).
  if (input.protocol === "https:") {
    return true;
  }
  if (input.protocol === "http:") {
    return false;
  }
  return input.isProd ?? process.env.NODE_ENV === "production";
}

export function supabaseAuthCookieOptions(secure: boolean) {
  return {
    secure,
    httpOnly: false,
    sameSite: "lax" as const,
    path: "/",
  };
}

export function authCookieOptions(
  input: { protocol?: string | null; isProd?: boolean } = {},
) {
  return supabaseAuthCookieOptions(shouldUseSecureAuthCookie(input));
}
