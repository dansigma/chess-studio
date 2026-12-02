import { NextResponse } from "next/server";

export const GOOGLE_OAUTH_COOKIE = "google_oauth";
export const GOOGLE_CALLBACK_PATH = "/auth/google/callback";

export function googleOAuthCredentials() {
  const clientId = process.env.GOOGLE_OAUTH_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_OAUTH_CLIENT_SECRET;
  return clientId && clientSecret ? { clientId, clientSecret } : null;
}

export function googleOAuthCookieOptions(url: URL, maxAge: number) {
  return {
    httpOnly: true,
    secure: !(url.protocol === "http:" && url.hostname === "localhost"),
    sameSite: "lax" as const,
    path: "/auth/google",
    maxAge,
  };
}

export function authRedirect(url: URL) {
  return NextResponse.redirect(url, {
    status: 302,
    headers: { "Cache-Control": "no-store" },
  });
}

export function authFailure(origin: string) {
  return authRedirect(new URL("/login?error=auth", origin));
}
