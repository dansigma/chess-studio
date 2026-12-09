/**
 * Cookie options for the Supabase auth session cookie (`sb-…-auth-token`), shared by the
 * server, middleware/proxy, and browser clients so every write carries the same attributes
 * (SIG-1740).
 *
 * `Secure` is always on in production — regardless of the protocol the runtime reports —
 * and outside production it follows the protocol: on for https, off for plain http, so local
 * dev on http://localhost keeps working. `SameSite=Lax` is the `@supabase/ssr` default, restated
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
  // Production always sets Secure, whatever protocol the runtime reports for the
  // request (NODE_ENV is "production" in the deployed Worker). Outside production the
  // protocol decides: https is Secure, http (http://localhost dev) is not.
  const isProd = input.isProd ?? process.env.NODE_ENV === "production";
  if (isProd) {
    return true;
  }
  return input.protocol === "https:";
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
