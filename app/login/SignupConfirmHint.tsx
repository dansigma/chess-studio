"use client";

// SIG-1739: shown under the neutral sign-up confirmation. Offers the two
// next steps for someone whose email already has an account (no
// confirmation email was sent then) plus the Google hint. Rendered as
// mode-switch buttons (like "Forgot password?") so the typed email and
// the validated `next` survive the switch. Kept separate from
// AuthLayout so it renders in isolation (AuthLayout pulls in the site
// header/footer).
import { tAuth } from "@/src/i18n/auth-strings";
import type { SiteLocale } from "@/src/i18n/locale";

export function SignupConfirmHint({
  locale,
  onSignIn,
  onResetPassword,
}: {
  locale: SiteLocale;
  onSignIn: () => void;
  onResetPassword: () => void;
}) {
  const linkClass = "font-medium text-studio-accent-text hover:underline";
  return (
    <div className="space-y-1.5">
      <p className="text-dense text-studio-muted">
        <button type="button" onClick={onSignIn} className={linkClass}>
          {tAuth(locale, "auth.signupConfirm.signin")}
        </button>
        {" · "}
        <button type="button" onClick={onResetPassword} className={linkClass}>
          {tAuth(locale, "auth.signupConfirm.forgotPassword")}
        </button>
      </p>
      <p className="text-caption text-studio-faint">{tAuth(locale, "auth.message.signupGoogleHint")}</p>
    </div>
  );
}
