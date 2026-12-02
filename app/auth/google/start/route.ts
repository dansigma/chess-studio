import { cookies } from "next/headers";
import { oauthRedirectTo } from "@/src/lib/auth/oauth";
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

function randomValue() {
  return Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString("base64url");
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const next = safeAuthNext(url.searchParams.get("next"));
  const site = resolveSiteUrl({ origin: url.origin });
  if (!site.ok) return authFailure(url.origin);

  // The host that sets the OAuth or PKCE cookie must also receive the callback.
  if (new URL(site.url).origin !== url.origin) {
    const start = new URL(`${site.url}/auth/google/start`);
    start.searchParams.set("next", next);
    return authRedirect(start);
  }

  try {
    const credentials = googleOAuthCredentials();
    if (!credentials) {
      const supabase = await createServerSupabase();
      if (!supabase) return authFailure(url.origin);

      const { data, error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: oauthRedirectTo(site.url, next), skipBrowserRedirect: true },
      });
      return error || !data.url ? authFailure(url.origin) : authRedirect(new URL(data.url));
    }

    const state = randomValue();
    const rawNonce = randomValue();
    const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(rawNonce));
    const google = new URL("https://accounts.google.com/o/oauth2/v2/auth");
    google.search = new URLSearchParams({
      client_id: credentials.clientId,
      redirect_uri: `${site.url}${GOOGLE_CALLBACK_PATH}`,
      response_type: "code",
      scope: "openid email profile",
      state,
      nonce: Buffer.from(digest).toString("hex"),
      prompt: "select_account",
    }).toString();

    const cookieStore = await cookies();
    cookieStore.set(
      GOOGLE_OAUTH_COOKIE,
      JSON.stringify({ state, rawNonce, next }),
      googleOAuthCookieOptions(url, 600),
    );
    return authRedirect(google);
  } catch {
    return authFailure(url.origin);
  }
}
