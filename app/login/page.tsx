"use client";

import { Suspense, useActionState, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { createBrowserSupabase } from "@/src/lib/supabase/client";
import { tAuth, type AuthMessage as AuthFormMessage, type AuthStringKey } from "@/src/i18n/auth-strings";
import { MIN_PASSWORD_LENGTH, passwordRequirementHint } from "@/src/lib/auth/password";
import { initialLoginMode, safeAuthNext } from "@/src/lib/auth/redirect-path";
import { HoverPrefetchLink } from "@/src/site/HoverPrefetchLink";
import { Button } from "@/src/studio/ui/Button";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { submitAuth, type AuthFormState } from "./actions";
import { GoogleIcon } from "./GoogleIcon";
import { AuthField, AuthLayout, AuthMessage, authInputClass } from "./AuthLayout";
import { SignupConfirmHint } from "./SignupConfirmHint";
import { CoachInviteBanner } from "./CoachInviteBanner";

type Mode = "signin" | "signup" | "reset";

const HEADING_KEYS: Record<Mode, { title: AuthStringKey; subtitle: AuthStringKey }> = {
  signin: { title: "auth.heading.signinTitle", subtitle: "auth.heading.signinSubtitle" },
  signup: { title: "auth.heading.signupTitle", subtitle: "auth.heading.signupSubtitle" },
  reset: { title: "auth.heading.resetTitle", subtitle: "auth.heading.resetSubtitle" },
};

const SUBMIT_KEYS: Record<Mode, AuthStringKey> = {
  reset: "auth.submit.reset",
  signup: "auth.submit.signup",
  signin: "auth.submit.signin",
};

function authText(
  locale: "en" | "pt-br",
  message: AuthFormMessage | undefined,
): string | null {
  if (!message) return null;
  return tAuth(locale, message.key, message.vars);
}

function LoginForm() {
  const locale = usePreferencesStore((state) => state.locale);
  const searchParams = useSearchParams();
  const next = searchParams.get("next") ?? "";
  const authError = searchParams.get("error") === "auth";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  // SIG-1721: guest sign-up invites link here with ?mode=signup.
  // SIG-1760: with no explicit mode, a validated coach-invite `next` also
  // opens on the sign-up tab (an explicit mode param still wins).
  const [mode, setMode] = useState<Mode>(() => initialLoginMode(next, searchParams.get("mode")));
  const [state, formAction, pending] = useActionState(submitAuth, {} as AuthFormState);
  const [oauthPending, setOauthPending] = useState(false);
  const supabase = createBrowserSupabase();

  function signInWithGoogle() {
    setOauthPending(true);
    const start = new URL("/auth/google/start", window.location.origin);
    start.searchParams.set("next", safeAuthNext(next));
    // Let the browser follow the route's cross-origin redirect to the OAuth provider.
    window.location.assign(start);
  }

  function switchMode(nextMode: Mode) {
    setMode(nextMode);
  }

  const heading = HEADING_KEYS[mode];
  const errorText = authText(locale, state.error);
  // SIG-1739: the sign-up confirmation (with its sign-in/reset/Google
  // hints) only belongs to the sign-up tab; once the visitor follows a
  // hint into another mode, the confirmation no longer applies.
  const isSignupConfirm = mode === "signup" && state.message?.key === "auth.message.signupConfirm";
  const messageText =
    state.message?.key === "auth.message.signupConfirm" && mode !== "signup"
      ? null
      : authText(locale, state.message);

  return (
    <AuthLayout>
      <h1 className="text-2xl font-semibold tracking-tight">{tAuth(locale, heading.title)}</h1>
      <p className="mt-1.5 text-body text-studio-muted">{tAuth(locale, heading.subtitle)}</p>

      {mode !== "reset" ? <CoachInviteBanner locale={locale} next={next} /> : null}

      {mode !== "reset" ? (
        <div role="tablist" className="mt-6 grid grid-cols-2 rounded-lg bg-studio-selected p-1">
          {(["signin", "signup"] as const).map((tab) => (
            <button
              key={tab}
              type="button"
              role="tab"
              aria-selected={mode === tab}
              onClick={() => switchMode(tab)}
              className={`h-8 rounded-md text-dense font-medium transition-colors ${
                mode === tab ? "bg-studio-tab text-studio-fg shadow-sm" : "text-studio-muted hover:text-studio-fg"
              }`}
            >
              {tab === "signin" ? tAuth(locale, "auth.tab.signin") : tAuth(locale, "auth.tab.signup")}
            </button>
          ))}
        </div>
      ) : null}

      {mode !== "reset" && supabase ? (
        <div className="mt-6">
          <Button
            type="button"
            variant="secondary"
            block
            className="h-9 gap-2.5"
            disabled={oauthPending}
            onClick={signInWithGoogle}
          >
            <GoogleIcon />
            {oauthPending
              ? tAuth(locale, "auth.google.redirecting")
              : tAuth(locale, "auth.google.continue")}
          </Button>
          <div className="mt-6 flex items-center gap-3 text-caption text-studio-faint" aria-hidden="true">
            <span className="h-px flex-1 bg-studio-border" />
            {tAuth(locale, "auth.divider.or")}
            <span className="h-px flex-1 bg-studio-border" />
          </div>
        </div>
      ) : null}

      <form action={formAction} className="mt-6 space-y-4">
        <input type="hidden" name="mode" value={mode} />
        <input type="hidden" name="next" value={safeAuthNext(next)} />
        {!supabase ? (
          <AuthMessage tone="info">{tAuth(locale, "auth.supabaseMissing")}</AuthMessage>
        ) : null}
        <AuthField id="email" label={tAuth(locale, "auth.field.email")}>
          <input
            id="email"
            name="email"
            type="email"
            required
            autoComplete="email"
            autoFocus
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder={tAuth(locale, "auth.field.emailPlaceholder")}
            className={authInputClass}
          />
        </AuthField>
        {mode !== "reset" ? (
          <AuthField
            id="password"
            label={tAuth(locale, "auth.field.password")}
            trailing={
              mode === "signin" ? (
                <button
                  type="button"
                  className="inline-flex min-h-6 items-center text-dense font-normal text-studio-accent-text hover:underline"
                  onClick={() => switchMode("reset")}
                >
                  {tAuth(locale, "auth.field.forgotPassword")}
                </button>
              ) : (
                <span className="text-caption font-normal text-studio-faint">
                  {tAuth(locale, passwordRequirementHint().key, passwordRequirementHint().vars)}
                </span>
              )
            }
          >
            <input
              id="password"
              name="password"
              type="password"
              required
              minLength={mode === "signup" ? MIN_PASSWORD_LENGTH : undefined}
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className={authInputClass}
            />
          </AuthField>
        ) : null}
        {authError ? (
          <AuthMessage tone="error">{tAuth(locale, "auth.error.confirmLink")}</AuthMessage>
        ) : null}
        {errorText ? <AuthMessage tone="error">{errorText}</AuthMessage> : null}
        {messageText ? <AuthMessage tone="success">{messageText}</AuthMessage> : null}
        {isSignupConfirm ? (
          <SignupConfirmHint
            locale={locale}
            onSignIn={() => switchMode("signin")}
            onResetPassword={() => switchMode("reset")}
          />
        ) : null}
        <Button type="submit" variant="primary" block disabled={pending || !supabase} className="h-9">
          {pending ? tAuth(locale, "auth.submit.pending") : tAuth(locale, SUBMIT_KEYS[mode])}
        </Button>
      </form>

      <p className="mt-4 text-caption text-studio-faint">
        {tAuth(locale, "auth.consent.prefix")}{" "}
        <Link href="/termos" className="inline-block min-h-6 min-w-6 text-studio-muted underline underline-offset-2 hover:text-studio-fg">
          {tAuth(locale, "auth.consent.terms")}
        </Link>{" "}
        {tAuth(locale, "auth.consent.middle")}{" "}
        <Link href="/privacidade" className="inline-block min-h-6 min-w-6 text-studio-muted underline underline-offset-2 hover:text-studio-fg">
          {tAuth(locale, "auth.consent.privacy")}
        </Link>
        .
      </p>

      <div className="mt-6 flex items-center justify-between text-dense">
        {mode === "reset" ? (
          <button type="button" className="inline-flex min-h-6 items-center text-studio-muted hover:text-studio-fg" onClick={() => switchMode("signin")}>
            {tAuth(locale, "auth.backToSignin")}
          </button>
        ) : (
          <span />
        )}
        {/* SIG-1728: the guest Studio link prefetches on intent only. */}
        <HoverPrefetchLink href="/studio" className="inline-flex min-h-6 items-center text-studio-muted hover:text-studio-fg">
          {tAuth(locale, "auth.guest")}
        </HoverPrefetchLink>
      </div>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginForm />
    </Suspense>
  );
}
