import type { EmailOtpType } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { finishSignIn } from "@/src/lib/auth/access";
import { safeAuthNext } from "@/src/lib/auth/redirect-path";
import { createServerSupabase } from "@/src/lib/supabase/server";

const emailOtpTypes: ReadonlySet<string> = new Set<EmailOtpType>([
  "signup",
  "email",
  "recovery",
  "email_change",
  "magiclink",
  "invite",
]);

function isEmailOtpType(type: string | null): type is EmailOtpType {
  return type !== null && emailOtpTypes.has(type);
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const tokenHash = url.searchParams.get("token_hash");
  const type = url.searchParams.get("type");
  // Links from Supabase's default templates (`{{ .ConfirmationURL }}`) land here with a PKCE
  // `code` instead of a token_hash, e.g. before the versioned templates are applied in production.
  const code = tokenHash ? null : url.searchParams.get("code");
  const errorUrl = new URL("/login?error=auth", url.origin);

  if (!code && (!tokenHash || !isEmailOtpType(type))) {
    return NextResponse.redirect(errorUrl);
  }

  const supabase = await createServerSupabase();
  if (!supabase) {
    return NextResponse.redirect(errorUrl);
  }

  const { data, error } = code
    ? await supabase.auth.exchangeCodeForSession(code)
    : await supabase.auth.verifyOtp({ type: type as EmailOtpType, token_hash: tokenHash! });
  if (error) {
    return NextResponse.redirect(errorUrl);
  }

  if (data.user) {
    await finishSignIn(data.user.id, data.user.email, data.user.email_confirmed_at ?? null, data.user.app_metadata);
  }

  return NextResponse.redirect(new URL(safeAuthNext(url.searchParams.get("next")), url.origin));
}
