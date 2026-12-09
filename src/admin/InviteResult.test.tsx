import assert from "node:assert/strict";
import { after, before, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { usePreferencesStore } from "../store/preferences-store.ts";
import type { AcceptInviteActionState } from "@/app/coach-invite/[token]/actions.ts";

const actionCtl: {
  calls: string[];
  handler?: (token: string) => Promise<AcceptInviteActionState>;
} = { calls: [] };

const switchCtl: {
  calls: Array<string | undefined>;
  browserCalls: number;
  handler?: (next?: string) => Promise<void>;
} = { calls: [], browserCalls: 0 };

mock.module("@/app/coach-invite/[token]/actions.ts", {
  namedExports: {
    acceptCoachInviteAction: async (token: string): Promise<AcceptInviteActionState> => {
      actionCtl.calls.push(token);
      if (actionCtl.handler) {
        return actionCtl.handler(token);
      }
      return { status: "done", code: "accepted" };
    },
  },
});

// SIG-1760: switch-account dynamically imports the real normal sign-out
// flow (`signOutEverywhere` in AccountMenu.tsx — mocking a .tsx module does
// not intercept under node's mock loader, and the real flow is the point:
// Library/session cleanup, browser sign-out, server sign-out). Mock only
// its infra edges and record the browser + server calls it makes.
mock.module("@/src/lib/supabase/client", {
  namedExports: {
    createBrowserSupabase: () => ({
      auth: {
        signOut: async () => {
          switchCtl.browserCalls += 1;
          return { error: null };
        },
      },
    }),
  },
});
mock.module("@/app/login/actions", {
  namedExports: {
    signOut: async (next?: string) => {
      switchCtl.calls.push(next);
      if (switchCtl.handler) {
        return switchCtl.handler(next);
      }
    },
  },
});

const { InviteResult } = await import("./InviteResult.tsx");

const OriginalFormData = globalThis.FormData;

before(() => {
  const happyWindow = setupDom();
  Object.defineProperty(globalThis, "FormData", {
    value: happyWindow.FormData,
    configurable: true,
    writable: true,
    enumerable: true,
  });
});

after(async () => {
  Object.defineProperty(globalThis, "FormData", {
    value: OriginalFormData,
    configurable: true,
    writable: true,
    enumerable: true,
  });
  await teardownDom();
});

test("idle renders confirmation card in EN and PT-BR without calling the action on render", () => {
  actionCtl.calls = [];
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });
  try {
    render(<InviteResult token="tok-1" userEmail="coach@example.com" />);
    assert.ok(screen.getByRole("heading", { name: "Coach invite" }));
    assert.ok(screen.getByText(/coach@example\.com/));
    assert.ok(screen.getByRole("button", { name: "Accept coach invite" }));
    assert.equal(actionCtl.calls.length, 0);
  } finally {
    cleanup();
  }

  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });
  try {
    render(<InviteResult token="tok-1" userEmail="coach@example.com" />);
    assert.ok(screen.getByRole("heading", { name: "Convite de treinador" }));
    assert.ok(screen.getByText(/coach@example\.com/));
    assert.ok(screen.getByRole("button", { name: "Aceitar convite de treinador" }));
    assert.equal(actionCtl.calls.length, 0);
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    cleanup();
  }
});

test("submitting form transitions to accepted state with /courses/admin link", async () => {
  actionCtl.calls = [];
  actionCtl.handler = async () => ({ status: "done", code: "accepted" });
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });

  try {
    const { container } = render(<InviteResult token="tok-accept" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form, "confirmation card must render a form");
    fireEvent.submit(form);

    await waitFor(() => {
      assert.ok(screen.getByText("You are now a coach. Continue to the course admin."));
    });
    const link = screen.getByRole("link", { name: "Go to course admin" });
    assert.equal(link.getAttribute("href"), "/courses/admin");
    assert.deepEqual(actionCtl.calls, ["tok-accept"]);
  } finally {
    cleanup();
  }
});

test("submitting form renders error codes with role='alert'", async () => {
  actionCtl.calls = [];
  actionCtl.handler = async () => ({ status: "done", code: "rate_limited" });
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });

  try {
    const { container } = render(<InviteResult token="tok-err" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /Too many attempts/);
    assert.deepEqual(actionCtl.calls, ["tok-err"]);
    // SIG-1760: a transient failure still offers the way home, but no
    // switch-account button and no login dead-end link.
    const home = screen.getByRole("link", { name: "Back to home" });
    assert.equal(home.getAttribute("href"), "/");
    assert.equal(screen.queryByRole("button", { name: "Sign out and sign in with another email" }), null);
    assert.equal(screen.queryByRole("link", { name: "Sign in" }), null);
  } finally {
    cleanup();
  }
});

test("SIG-1760: email_mismatch offers switch-account that signs out back to the same invite (EN)", async () => {
  actionCtl.calls = [];
  switchCtl.calls = [];
  switchCtl.browserCalls = 0;
  actionCtl.handler = async () => ({ status: "done", code: "email_mismatch" });
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });

  try {
    const { container } = render(<InviteResult token="tok-mismatch" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /different email/);
    const home = screen.getByRole("link", { name: "Back to home" });
    assert.equal(home.getAttribute("href"), "/");

    // The real `signOutEverywhere` flow runs: browser sign-out, preferences
    // user cleared, then the server sign-out with the invite `next`.
    usePreferencesStore.getState().setUser({ id: "previous-account", email: "previous@example.com" });
    fireEvent.click(screen.getByRole("button", { name: "Sign out and sign in with another email" }));
    await waitFor(() => {
      assert.deepEqual(switchCtl.calls, ["/coach-invite/tok-mismatch"]);
    });
    assert.equal(switchCtl.browserCalls, 1);
    assert.equal(usePreferencesStore.getState().user, null);
  } finally {
    cleanup();
  }
});

test("SIG-1760: email_mismatch switch-account label in PT-BR", async () => {
  actionCtl.calls = [];
  switchCtl.calls = [];
  switchCtl.browserCalls = 0;
  actionCtl.handler = async () => ({ status: "done", code: "email_mismatch" });
  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });

  try {
    const { container } = render(<InviteResult token="tok-mismatch-pt" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    await screen.findByRole("alert");
    assert.ok(screen.getByRole("button", { name: "Sair e entrar com outro e-mail" }));
    const home = screen.getByRole("link", { name: "Voltar ao início" });
    assert.equal(home.getAttribute("href"), "/");
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    cleanup();
  }
});

test("SIG-1760: invalid invite links home and to login in EN, expired invite in PT-BR", async () => {
  actionCtl.calls = [];
  switchCtl.calls = [];
  switchCtl.browserCalls = 0;
  actionCtl.handler = async () => ({ status: "done", code: "invalid" });
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });

  try {
    const { container } = render(<InviteResult token="tok-invalid" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /invalid/);
    const home = screen.getByRole("link", { name: "Back to home" });
    assert.equal(home.getAttribute("href"), "/");
    const login = screen.getByRole("link", { name: "Sign in" });
    assert.equal(login.getAttribute("href"), "/login");
    assert.equal(screen.queryByRole("button", { name: "Sign out and sign in with another email" }), null);
    assert.deepEqual(switchCtl.calls, []);
  } finally {
    cleanup();
  }

  actionCtl.calls = [];
  actionCtl.handler = async () => ({ status: "done", code: "expired" });
  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });

  try {
    const { container } = render(<InviteResult token="tok-expired" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    const alert = await screen.findByRole("alert");
    assert.match(alert.textContent ?? "", /expirou/);
    const home = screen.getByRole("link", { name: "Voltar ao início" });
    assert.equal(home.getAttribute("href"), "/");
    const login = screen.getByRole("link", { name: "Entrar" });
    assert.equal(login.getAttribute("href"), "/login");
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    cleanup();
  }
});

test("SIG-1760: a failed switch-account sign-out shows the localized error and re-enables the button (EN + PT-BR)", async () => {
  actionCtl.calls = [];
  switchCtl.calls = [];
  switchCtl.browserCalls = 0;
  switchCtl.handler = async () => {
    throw new Error("sign-out failed");
  };
  actionCtl.handler = async () => ({ status: "done", code: "email_mismatch" });
  act(() => {
    usePreferencesStore.getState().setLocale("en");
  });

  try {
    const { container } = render(<InviteResult token="tok-switch-fail" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Sign out and sign in with another email" }));

    assert.ok(await screen.findByText("Could not sign out. Try again."));
    const button = screen.getByRole("button", { name: "Sign out and sign in with another email" });
    assert.equal((button as HTMLButtonElement).disabled, false);
    assert.equal(switchCtl.browserCalls, 1);
    assert.deepEqual(switchCtl.calls, ["/coach-invite/tok-switch-fail"]);
  } finally {
    cleanup();
  }

  switchCtl.calls = [];
  switchCtl.browserCalls = 0;
  act(() => {
    usePreferencesStore.getState().setLocale("pt-br");
  });

  try {
    const { container } = render(<InviteResult token="tok-switch-fail-pt" userEmail="coach@example.com" />);
    const form = container.querySelector("form");
    assert.ok(form);
    fireEvent.submit(form);

    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("button", { name: "Sair e entrar com outro e-mail" }));

    assert.ok(await screen.findByText("Não foi possível sair. Tente novamente."));
    const button = screen.getByRole("button", { name: "Sair e entrar com outro e-mail" });
    assert.equal((button as HTMLButtonElement).disabled, false);
    assert.deepEqual(switchCtl.calls, ["/coach-invite/tok-switch-fail-pt"]);
  } finally {
    switchCtl.handler = undefined;
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    cleanup();
  }
});
