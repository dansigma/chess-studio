"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { acceptCoachInviteAction, type AcceptInviteActionState } from "@/app/coach-invite/[token]/actions";
import { usePreferencesStore } from "@/src/store/preferences-store";
import { Button } from "@/src/studio/ui/Button";
import { Panel } from "@/src/studio/ui/Panel";
import { coachInviteAcceptKey, isCoachInviteDeadEndCode } from "./rules";
import { tAdminUsers } from "./strings";

const INITIAL_STATE: AcceptInviteActionState = { status: "idle" };

// SIG-1064 / SIG-1396: coach invite confirmation and accept result. GET only
// renders the confirmation card; acceptance runs through the Server Action on
// form submit so link scanners cannot consume the single-use token.
// SIG-1760: this is a public page, so the locale comes from the light
// preferences store (the Studio store mirrors into it while loaded) instead
// of pulling the full Studio store in just to translate.
export function InviteResult({ token, userEmail }: { token: string; userEmail: string }) {
  const locale = usePreferencesStore((state) => state.locale);
  const [state, formAction, pending] = useActionState(acceptCoachInviteAction.bind(null, token), INITIAL_STATE);
  const [switching, setSwitching] = useState(false);
  const [switchFailed, setSwitchFailed] = useState(false);

  // SIG-1760: `email_mismatch` means the signed-in account is not the
  // invited one. Switch account through the exact normal sign-out flow
  // (`signOutEverywhere`: Library/session cleanup, browser + server
  // sign-out, preferences reset), extended with the invite `next` so the
  // visitor lands back on login for this same invite. Imported lazily so
  // this public page does not load the Studio chunk until sign-out.
  async function switchAccount() {
    if (switching) return;
    setSwitching(true);
    setSwitchFailed(false);
    try {
      const { signOutEverywhere } = await import("@/src/studio/AccountMenu");
      await signOutEverywhere(`/coach-invite/${token}`);
    } catch {
      // A failed sign-out must not strand the visitor: say so and
      // re-enable the button so they can retry (a successful redirect
      // navigates away instead).
      setSwitching(false);
      setSwitchFailed(true);
    }
  }

  if (state.status === "done") {
    if (state.code === "accepted") {
      return (
        <Panel as="section" className="border border-studio-border p-6">
          <h1 className="text-xl font-semibold tracking-tight text-studio-fg">
            {tAdminUsers(locale, "coach.invite.title")}
          </h1>
          <p className="mt-2 text-body text-studio-success">
            {tAdminUsers(locale, coachInviteAcceptKey(state.code))}
          </p>
          <Link
            href="/courses/admin"
            className="mt-5 inline-flex h-8 items-center justify-center rounded-lg bg-studio-accent-solid px-3.5 text-body font-medium text-studio-accent-fg hover:bg-studio-accent-hover"
          >
            {tAdminUsers(locale, "coach.invite.continue")}
          </Link>
        </Panel>
      );
    }
    return (
      <Panel as="section" className="border border-studio-border p-6">
        <h1 className="text-xl font-semibold tracking-tight text-studio-fg">
          {tAdminUsers(locale, "coach.invite.title")}
        </h1>
        <p
          role="alert"
          className="mt-4 rounded-lg border border-studio-danger/30 bg-studio-danger/10 px-3 py-2 text-body text-studio-danger"
        >
          {tAdminUsers(locale, coachInviteAcceptKey(state.code))}
        </p>
        {state.code === "email_mismatch" ? (
          <>
            {switchFailed ? (
              <p
                role="alert"
                className="mt-4 rounded-lg border border-studio-danger/30 bg-studio-danger/10 px-3 py-2 text-body text-studio-danger"
              >
                {tAdminUsers(locale, "coach.invite.switchAccountFailed")}
              </p>
            ) : null}
            <div className="mt-5 flex flex-wrap items-center gap-4">
              <Button type="button" variant="primary" disabled={switching} onClick={() => void switchAccount()}>
                {switching
                  ? tAdminUsers(locale, "coach.invite.signingOut")
                  : tAdminUsers(locale, "coach.invite.switchAccount")}
              </Button>
              <Link href="/" className="text-body text-studio-accent-text hover:underline">
                {tAdminUsers(locale, "coach.invite.home")}
              </Link>
            </div>
          </>
        ) : (
          <div className="mt-5 flex flex-wrap items-center gap-4">
            <Link href="/" className="text-body text-studio-accent-text hover:underline">
              {tAdminUsers(locale, "coach.invite.home")}
            </Link>
            {isCoachInviteDeadEndCode(state.code) ? (
              <Link href="/login" className="text-body text-studio-accent-text hover:underline">
                {tAdminUsers(locale, "coach.invite.login")}
              </Link>
            ) : null}
          </div>
        )}
      </Panel>
    );
  }

  return (
    <Panel as="section" className="border border-studio-border p-6">
      <h1 className="text-xl font-semibold tracking-tight text-studio-fg">
        {tAdminUsers(locale, "coach.invite.title")}
      </h1>
      <p className="mt-2 text-body text-studio-muted">
        {userEmail
          ? tAdminUsers(locale, "coach.invite.confirmBody", { email: userEmail })
          : tAdminUsers(locale, "coach.invite.confirmBodyNoEmail")}
      </p>
      <form action={formAction} className="mt-5">
        <Button type="submit" variant="primary" disabled={pending}>
          {pending ? tAdminUsers(locale, "coach.invite.accepting") : tAdminUsers(locale, "coach.invite.accept")}
        </Button>
      </form>
    </Panel>
  );
}
