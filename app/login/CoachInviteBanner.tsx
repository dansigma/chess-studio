"use client";

// SIG-1760: invite context on the login page. Detection goes through the
// validated `next` (`isCoachInviteNext` runs it through `safeAuthNext`
// first); only a boolean gates this banner and the raw invite token is
// never rendered. The copy is deliberately generic: resolving the inviting
// coach from the token would need a server lookup by token hash on this
// client page, and the invite row stores no coach display name to show.
// Kept separate from AuthLayout (like SignupConfirmHint) so it renders in
// isolation without pulling in the site header/footer.
import { tAuth } from "@/src/i18n/auth-strings";
import type { SiteLocale } from "@/src/i18n/locale";
import { isCoachInviteNext } from "@/src/lib/auth/redirect-path";

export function CoachInviteBanner({ locale, next }: { locale: SiteLocale; next: string }) {
  if (!isCoachInviteNext(next)) {
    return null;
  }
  return (
    <p
      role="status"
      className="mt-4 rounded-lg border border-studio-border-strong bg-studio-warning-bg px-3 py-2 text-dense text-studio-warning-fg"
    >
      {tAuth(locale, "auth.coachInvite.banner")}
    </p>
  );
}
