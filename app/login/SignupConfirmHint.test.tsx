// SIG-1739: the hints under the neutral sign-up confirmation offer the
// sign-in and password-reset next steps plus the Google hint, in both
// locales.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "@/src/test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});
afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

const { SignupConfirmHint } = await import("./SignupConfirmHint.tsx");

test("SIG-1739: pt-br hint shows Entrar, Esqueceu a senha and the Google hint; clicks switch mode", () => {
  let signInClicks = 0;
  let resetClicks = 0;
  render(
    <SignupConfirmHint
      locale="pt-br"
      onSignIn={() => {
        signInClicks += 1;
      }}
      onResetPassword={() => {
        resetClicks += 1;
      }}
    />,
  );
  fireEvent.click(screen.getByRole("button", { name: "Entrar" }));
  fireEvent.click(screen.getByRole("button", { name: "Esqueceu a senha" }));
  assert.equal(signInClicks, 1);
  assert.equal(resetClicks, 1);
  assert.ok(screen.getByText("Se você criou a conta com o Google, use Entrar com Google."));
});

test("SIG-1739: en hint shows Sign in, Forgot password and the Google hint", () => {
  render(<SignupConfirmHint locale="en" onSignIn={() => {}} onResetPassword={() => {}} />);
  assert.ok(screen.getByRole("button", { name: "Sign in" }));
  assert.ok(screen.getByRole("button", { name: "Forgot password" }));
  assert.ok(screen.getByText("If you created your account with Google, use Sign in with Google."));
});
