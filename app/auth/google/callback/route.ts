import { cookies } from "next/headers";
import { finishSignIn } from "@/src/lib/auth/access";
import { safeAuthNext } from "@/src/lib/auth/redirect-path";
import { resolveSiteUrl } from "@/src/lib/auth/site-url";
import { createServerSupabase } from "@/src/lib/supabase/server";
import {
  authFailure,
  authRedirect,
  GOOGLE_CALLBACK_PATH,
  GOOGLE_OAUTH_COOKIE,
  googleOAuthCookieOptions,
  googleOAuthCredentials,
} from "../shared";

export async function GET(request: Request) {
  const url = new URL(request.url);

  try {
    const cookieStore = await cookies();
    const attempt = cookieStore.get(GOOGLE_OAUTH_COOKIE)?.value;
    cookieStore.set(GOOGLE_OAUTH_COOKIE, "", googleOAuthCookieOptions(url, 0));

    const state = url.searchParams.get("state");
    const code = url.searchParams.get("code");
    if (url.searchParams.has("error") || !state || !code || !attempt) {
      return authFailure(url.origin);
    }

    const { state: expectedState, rawNonce, next } = JSON.parse(attempt);
    if (state !== expectedState || typeof rawNonce !== "string" || !rawNonce) {
      return authFailure(url.origin);
    }

    const site = resolveSiteUrl({ origin: url.origin });
    const credentials = googleOAuthCredentials();
    if (!site.ok || !credentials) return authFailure(url.origin);

    const tokenResponse = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      body: new URLSearchParams({
        code,
        client_id: credentials.clientId,
        client_secret: credentials.clientSecret,
        redirect_uri: `${site.url}${GOOGLE_CALLBACK_PATH}`,
        grant_type: "authorization_code",
      }),
    });
    if (!tokenResponse.ok) return authFailure(url.origin);
    const tokens = await tokenResponse.json();
    if (typeof tokens?.id_token !== "string" || !tokens.id_token) return authFailure(url.origin);

    const supabase = await createServerSupabase();
    if (!supabase) return authFailure(url.origin);

    const { data, error } = await supabase.auth.signInWithIdToken({
      provider: "google",
      token: tokens.id_token,
      nonce: rawNonce,
    });
    if (error || !data.user) return authFailure(url.origin);

    await finishSignIn(data.user.id, data.user.email, data.user.email_confirmed_at ?? null, data.user.app_metadata);
    return authRedirect(new URL(safeAuthNext(next), url.origin));
  } catch {
    return authFailure(url.origin);
  }
}
