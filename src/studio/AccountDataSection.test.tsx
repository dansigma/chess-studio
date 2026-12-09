// SIG-1741: Settings "Your data" section — export download and the
// re-authenticated delete confirmation (password for e-mail users, typed
// e-mail for Google/OAuth-only users), hidden when signed out.
import assert from "node:assert/strict";
import { after, afterEach, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";

let sessionUser: { identities: Array<{ provider: string }>; app_metadata: Record<string, unknown> } | null = null;
// The real signOutEverywhere (AccountMenu) runs on delete success; mock its
// boundaries like AccountMenu.test.tsx does and assert on the server sign-out.
const signOutCalls: string[] = [];
mock.module("@/src/lib/supabase/client", {
  namedExports: {
    createBrowserSupabase: () => ({
      auth: {
        getUser: async () => ({ data: { user: sessionUser }, error: null }),
        signOut: async () => ({ error: null }),
      },
    }),
  },
});
mock.module("next/navigation", { namedExports: { useRouter: () => ({ push: () => undefined }) } });
mock.module("@/app/login/actions", {
  namedExports: {
    signOut: async () => {
      signOutCalls.push("called");
    },
  },
});

const { AccountDataSection } = await import("./AccountDataSection.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

const fetchMock = mock.fn<(input: string, init?: RequestInit) => Promise<Response>>();
const originalFetch = globalThis.fetch;

before(() => {
  setupDom();
  (URL as { createObjectURL?: unknown }).createObjectURL = () => "blob:fake";
  (URL as { revokeObjectURL?: unknown }).revokeObjectURL = () => undefined;
});
after(async () => {
  globalThis.fetch = originalFetch;
  await teardownDom();
});

function seed(locale: "en" | "pt-br" = "en") {
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "user@example.com" },
      settings: { ...DEFAULT_SETTINGS, locale },
    });
  });
}

function seedSignedOut() {
  act(() => {
    useStudioStore.setState({ user: null, settings: { ...DEFAULT_SETTINGS, locale: "en" } });
  });
}

beforeEach(() => {
  cleanup();
  signOutCalls.length = 0;
  fetchMock.mock.resetCalls();
  globalThis.fetch = fetchMock as unknown as typeof fetch;
  sessionUser = { identities: [{ provider: "email" }], app_metadata: { providers: ["email"] } };
});

afterEach(() => {
  cleanup();
});

test("hidden when signed out", () => {
  seedSignedOut();
  render(<AccountDataSection />);
  assert.equal(screen.queryByRole("button", { name: "Download my data" }), null);
  assert.equal(screen.queryByRole("button", { name: "Delete my account" }), null);
});

test("download posts to the export route and saves the JSON blob", async () => {
  seed();
  fetchMock.mock.mockImplementation(async () => new Response(JSON.stringify({ boards: [] }), { status: 200 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Download my data" }));

  await waitFor(() => assert.equal(fetchMock.mock.callCount(), 1));
  const [url, init] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "/api/account/export");
  assert.equal(init?.method, "POST");
  assert.equal(init?.credentials, "same-origin");
  await waitFor(() => assert.equal(screen.queryByRole("alert"), null));
});

test("download failure shows the localized error and keeps the section usable", async () => {
  seed();
  fetchMock.mock.mockImplementation(async () => new Response("{}", { status: 429 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Download my data" }));
  await screen.findByText("Couldn't prepare your data file. Try again later.");
  assert.ok(screen.getByRole("button", { name: "Download my data" }));
});

test("e-mail user confirms deletion with a password; success runs the shared sign-out", async () => {
  seed();
  fetchMock.mock.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  // Password identity detected: password field only, confirm starts disabled.
  const passwordInput = await screen.findByLabelText("Enter your password to confirm");
  assert.equal(screen.queryByLabelText("Type your e-mail to confirm"), null);
  const confirmButton = screen.getByRole("button", { name: "Delete permanently" }) as HTMLButtonElement;
  assert.equal(confirmButton.disabled, true);

  fireEvent.change(passwordInput, { target: { value: "correct horse" } });
  assert.equal(confirmButton.disabled, false);
  fireEvent.click(confirmButton);

  await waitFor(() => assert.deepEqual(signOutCalls, ["called"]));
  const [url, init] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "/api/account/delete");
  assert.deepEqual(JSON.parse(String(init?.body)), { password: "correct horse" });
});

test("wrong password keeps the account and shows the re-auth error", async () => {
  seed();
  fetchMock.mock.mockImplementation(async () => new Response(JSON.stringify({ ok: false, reason: "reauth_failed" }), { status: 401 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  const passwordInput = await screen.findByLabelText("Enter your password to confirm");
  assert.equal(document.activeElement, passwordInput);
  fireEvent.change(passwordInput, { target: { value: "wrong" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));

  await screen.findByText("Incorrect password or confirmation. Your account was not deleted.");
  assert.deepEqual(signOutCalls, []);
  // Panel stays open for a retry.
  assert.equal((screen.getByLabelText("Enter your password to confirm") as HTMLInputElement).value, "wrong");
});

test("cancel closes the confirmation, clears the password and restores focus", async () => {
  seed();
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  const passwordInput = await screen.findByLabelText("Enter your password to confirm");
  fireEvent.change(passwordInput, { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));

  assert.equal(screen.queryByRole("button", { name: "Delete permanently" }), null);
  // Re-query: the trigger remounts when the panel closes (same pattern as
  // the clear-reviews test in SettingsDialog.test.tsx).
  assert.equal(document.activeElement, screen.getByRole("button", { name: "Delete my account" }));
  assert.deepEqual(signOutCalls, []);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  const reopened = await screen.findByLabelText("Enter your password to confirm");
  assert.equal((reopened as HTMLInputElement).value, "");
});

test("Google-only user confirms by typing the account e-mail; stale session offers Google sign-in again", async () => {
  seed();
  sessionUser = { identities: [{ provider: "google" }], app_metadata: { provider: "google" } };
  fetchMock.mock.mockImplementation(async () => new Response(JSON.stringify({ ok: false, reason: "stale_session" }), { status: 403 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  const emailInput = await screen.findByLabelText("Type your e-mail to confirm");
  assert.equal(screen.queryByLabelText("Enter your password to confirm"), null);
  const confirmButton = screen.getByRole("button", { name: "Delete permanently" }) as HTMLButtonElement;
  assert.equal(confirmButton.disabled, true);

  fireEvent.change(emailInput, { target: { value: " USER@example.com " } });
  assert.equal(confirmButton.disabled, false);
  fireEvent.click(confirmButton);

  await screen.findByText("For security, sign in again with Google and then try deleting your account.");
  assert.ok(screen.getByRole("button", { name: "Sign in again with Google" }));
  assert.deepEqual(signOutCalls, []);
  assert.deepEqual(JSON.parse(String(fetchMock.mock.calls[0].arguments[1]?.body)), { confirmEmail: " USER@example.com " });
});

test("mixed Google + e-mail account is offered both confirmation paths", async () => {
  seed();
  sessionUser = {
    identities: [{ provider: "email" }, { provider: "google" }],
    app_metadata: { providers: ["email", "google"] },
  };
  fetchMock.mock.mockImplementation(async () => new Response(JSON.stringify({ ok: true }), { status: 200 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  assert.ok(await screen.findByText("Use your password, or your e-mail if you signed in with Google recently."));
  const passwordInput = screen.getByLabelText("Enter your password to confirm");
  const emailInput = screen.getByLabelText("Type your e-mail to confirm");
  const confirmButton = screen.getByRole("button", { name: "Delete permanently" }) as HTMLButtonElement;
  assert.equal(confirmButton.disabled, true);

  // The OAuth path alone (typed e-mail, no password) enables and submits.
  fireEvent.change(emailInput, { target: { value: "user@example.com" } });
  assert.equal(confirmButton.disabled, false);
  fireEvent.click(confirmButton);

  await waitFor(() => assert.deepEqual(signOutCalls, ["called"]));
  const [url, init] = fetchMock.mock.calls[0].arguments;
  assert.equal(url, "/api/account/delete");
  const body = JSON.parse(String(init?.body)) as Record<string, unknown>;
  assert.equal(body.confirmEmail, "user@example.com");
  assert.equal("password" in body, false);
  assert.ok(passwordInput);
});

test("contact-support reason is explained instead of a generic failure", async () => {
  seed();
  fetchMock.mock.mockImplementation(async () => new Response(JSON.stringify({ ok: false, reason: "contact_support" }), { status: 403 }));
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  const passwordInput = await screen.findByLabelText("Enter your password to confirm");
  fireEvent.change(passwordInput, { target: { value: "secret" } });
  fireEvent.click(screen.getByRole("button", { name: "Delete permanently" }));

  await screen.findByText("Your account has no e-mail address, so it can't be deleted automatically here. Please contact support.");
  assert.deepEqual(signOutCalls, []);
});

test("undetected providers keep both confirmation fields visible", async () => {
  seed();
  sessionUser = { identities: [], app_metadata: {} };
  render(<AccountDataSection />);

  fireEvent.click(screen.getByRole("button", { name: "Delete my account" }));
  await screen.findByLabelText("Enter your password to confirm");
  // Let the detection effect settle: with no providers it must stay
  // "unknown" (both fields), not collapse to the OAuth-only form.
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  assert.ok(screen.getByLabelText("Enter your password to confirm"));
  assert.ok(screen.getByLabelText("Type your e-mail to confirm"));
  assert.equal(screen.queryByText("Use your password, or your e-mail if you signed in with Google recently."), null);
});

test("renders localized labels in PT-BR", async () => {
  seed("pt-br");
  render(<AccountDataSection />);
  assert.ok(screen.getByText("Seus dados"));
  assert.ok(screen.getByRole("button", { name: "Baixar meus dados" }));
  assert.ok(screen.getByRole("button", { name: "Excluir minha conta" }));
});
