import assert from "node:assert/strict";
import { after, before, beforeEach, mock, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Role } from "../lib/auth/roles.ts";

type AuthUserStub = {
  id: string;
  email: string;
  user_metadata?: { display_name?: string | null };
};

const ctl = {
  pushed: [] as string[],
  signOutCalls: 0,
  clientSignOutCalls: 0,
  roleCalls: 0,
  role: null as Role | null,
  roleRejects: false,
  reviewCount: 0,
  supabaseAvailable: false,
  authUser: null as AuthUserStub | null,
  remoteRow: null as Record<string, unknown> | null,
};

mock.module("next/navigation", {
  namedExports: {
    useRouter: () => ({
      push(href: string) {
        ctl.pushed.push(href);
      },
    }),
    usePathname: () => "/puzzles",
  },
});

mock.module("@/app/login/actions", {
  namedExports: {
    signOut: async () => {
      ctl.signOutCalls += 1;
    },
  },
});

mock.module("@/src/lib/supabase/client", {
  namedExports: {
    createBrowserSupabase: () => {
      if (!ctl.supabaseAvailable) {
        return null;
      }
      return {
        auth: {
          getUser: async () => ({ data: { user: ctl.authUser } }),
          signOut: async () => {
            ctl.clientSignOutCalls += 1;
            return { error: null };
          },
          onAuthStateChange: () => ({
            data: { subscription: { unsubscribe() {} } },
          }),
        },
        from: () => ({
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: ctl.remoteRow, error: null }),
            }),
            order: async () => ({ data: [], error: null }),
          }),
          upsert: async () => ({ error: null }),
        }),
      };
    },
  },
});

mock.module("@/src/courses/publish", {
  namedExports: {
    currentUserRole: async () => {
      ctl.roleCalls += 1;
      if (ctl.roleRejects) {
        throw new Error("role check failed");
      }
      return ctl.role;
    },
  },
});

mock.module("@/app/admin/courses/actions", {
  namedExports: {
    reviewQueueCountAction: async () => ({ ok: true as const, data: { count: ctl.reviewCount } }),
  },
});

const { SiteHeader } = await import("./SiteHeader.tsx");
const { useStudioStore } = await import("@/src/store/studio-store.ts");
const { usePreferencesStore } = await import("@/src/store/preferences-store.ts");
const { DEFAULT_SETTINGS } = await import("@/src/store/slices/settings.ts");

before(() => setupDom());
after(async () => {
  await teardownDom();
});

beforeEach(() => {
  cleanup();
  window.localStorage.clear();
  ctl.pushed.length = 0;
  ctl.signOutCalls = 0;
  ctl.clientSignOutCalls = 0;
  ctl.roleCalls = 0;
  ctl.role = null;
  ctl.roleRejects = false;
  ctl.reviewCount = 0;
  ctl.supabaseAvailable = false;
  ctl.authUser = null;
  ctl.remoteRow = null;
  act(() => {
    useStudioStore.setState({
      user: null,
      settings: { ...DEFAULT_SETTINGS, locale: "en" },
    });
  });
});

function selectInDialogRow(dialog: HTMLElement, label: string): HTMLSelectElement {
  const labelNode = Array.from(dialog.querySelectorAll("label, span")).find((el) => el.textContent === label);
  assert.ok(labelNode, `expected row label ${label}`);
  const select = labelNode.parentElement?.querySelector("select");
  assert.ok(select, `expected select next to ${label}`);
  return select;
}

test("signed out: renders section links, Settings button and Sign in trigger in both locales", async () => {
  render(<SiteHeader admin={false} isAdmin={false} />);

  const links = screen.getByRole("navigation").querySelectorAll("a");
  assert.deepEqual(
    Array.from(links).map((a) => a.textContent),
    ["Courses", "Puzzles", "Studio"],
  );
  assert.equal(screen.getByRole("link", { name: "Puzzles" }).getAttribute("aria-current"), "page");

  const settingsBtn = screen.getByRole("button", { name: "Settings" });
  assert.ok(settingsBtn);

  const signInBtn = screen.getByRole("button", { name: "Sign in" });
  // SIG-1721: the header sign-in keeps the current page and query.
  (window as unknown as { happyDOM: { setURL(url: string): void } }).happyDOM.setURL(
    "http://localhost/puzzles?from=nav",
  );
  fireEvent.click(signInBtn);
  assert.deepEqual(ctl.pushed, ["/login?next=%2Fpuzzles%3Ffrom%3Dnav"]);

  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });

  await screen.findByRole("link", { name: "Exercícios" });
  assert.ok(screen.getByRole("link", { name: "Cursos" }));
  assert.ok(screen.getByRole("button", { name: "Configurações" }));
  assert.ok(screen.getByRole("button", { name: "Entrar" }));
});

// SIG-1745: the skip link is the header's first link, targeting
// #main-content, in the current locale (en from the synced settings).
test("renders the skip-to-content link first, targeting #main-content", async () => {
  const { container } = render(<SiteHeader admin={false} isAdmin={false} />);
  const skip = await screen.findByRole("link", { name: "Skip to content" });
  assert.equal(skip.getAttribute("href"), "#main-content");
  const header = container.querySelector("header");
  assert.equal(header?.querySelector("a"), skip, "skip link is the first link in the header");
  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });
  assert.ok(await screen.findByRole("link", { name: "Ir para o conteúdo" }));
});

test("defers prefetch for Studio/Puzzles nav links until intent (SIG-1728)", () => {
  render(<SiteHeader admin={false} isAdmin={false} />);

  const courses = screen.getByRole("link", { name: "Courses" });
  const puzzles = screen.getByRole("link", { name: "Puzzles" });
  const studio = screen.getByRole("link", { name: "Studio" });
  assert.equal(courses.getAttribute("data-prefetch"), null);
  assert.equal(puzzles.getAttribute("data-prefetch"), "false");
  assert.equal(studio.getAttribute("data-prefetch"), "false");

  fireEvent.mouseEnter(studio);
  assert.equal(studio.getAttribute("data-prefetch"), "null");
  // Untouched links keep their initial convention.
  assert.equal(puzzles.getAttribute("data-prefetch"), "false");
});

test("Settings button opens SettingsDialog on demand and updates store immediately", async () => {
  render(<SiteHeader admin={false} isAdmin={false} />);
  assert.equal(screen.queryByRole("dialog"), null);

  fireEvent.click(screen.getByRole("button", { name: "Settings" }));
  // SIG-1729: the dialog chunk loads lazily on first open.
  const dialog = await screen.findByRole("dialog");
  assert.ok(screen.getByRole("heading", { name: "Settings" }));

  fireEvent.change(selectInDialogRow(dialog, "Color scheme"), { target: { value: "light" } });
  assert.equal(useStudioStore.getState().settings.colorScheme, "light");

  fireEvent.change(selectInDialogRow(dialog, "Board theme"), { target: { value: "green" } });
  assert.equal(useStudioStore.getState().settings.boardTheme, "green");

  fireEvent.change(selectInDialogRow(dialog, "Piece set"), { target: { value: "staunty" } });
  assert.equal(useStudioStore.getState().settings.pieceSet, "staunty");

  fireEvent.click(screen.getByRole("switch", { name: "Move sound" }));
  assert.equal(useStudioStore.getState().settings.moveSound, true);

  fireEvent.change(selectInDialogRow(dialog, "Site language"), { target: { value: "pt-br" } });
  assert.equal(useStudioStore.getState().settings.locale, "pt-br");
  assert.ok(screen.getByRole("link", { name: "Exercícios" }));
  assert.ok(screen.getByRole("button", { name: "Entrar" }));

  fireEvent.click(screen.getByRole("button", { name: "Concluir" }));
  assert.equal(screen.queryByRole("dialog"), null);
});

test("signed in: shows initials avatar, opens account menu without Studio-only items, opens Settings, and signs out", async () => {
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });

  render(<SiteHeader admin={false} isAdmin={false} />);
  // SIG-1693: signed in, the header gear is hidden; Settings lives in the avatar menu.
  assert.equal(screen.queryByRole("button", { name: "Settings" }), null);
  const chip = screen.getByRole("button", { name: "Account: Danilo Alves (danvalves@example.com)" });
  assert.equal(chip.getAttribute("title"), "Danilo Alves · danvalves@example.com");
  assert.equal(chip.textContent, "DA");

  fireEvent.click(chip);
  assert.ok(screen.getByText("Danilo Alves", { selector: "div" }));
  assert.ok(screen.getByText("danvalves@example.com", { selector: "div" }));
  assert.equal(screen.queryByRole("menuitem", { name: /My boards/ }), null);
  assert.equal(screen.queryByText(/All boards synced|waiting to sync/), null);

  fireEvent.click(screen.getByRole("menuitem", { name: "Settings…" }));
  assert.ok(await screen.findByRole("dialog"));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  assert.equal(screen.queryByRole("dialog"), null);

  fireEvent.click(chip);
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(screen.queryByRole("menu"), null);

  fireEvent.click(chip);
  fireEvent.click(screen.getByRole("menuitem", { name: "Sign out" }));
  await waitFor(() => assert.equal(ctl.signOutCalls, 1));
  assert.equal(useStudioStore.getState().user, null);
});

test("signed-in header hides the Settings gear; signing out (and a user without e-mail) brings it back without remounting", async () => {
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });

  render(<SiteHeader admin={false} isAdmin={false} />);
  assert.equal(screen.queryByRole("button", { name: "Settings" }), null);
  assert.ok(screen.getByRole("button", { name: "Account: Danilo Alves (danvalves@example.com)" }));

  // Signing out updates the same mounted header: the gear reappears next to "Sign in".
  act(() => {
    useStudioStore.setState({ user: null });
  });
  const gear = screen.getByRole("button", { name: "Settings" });
  assert.ok(screen.getByRole("button", { name: "Sign in" }));
  fireEvent.click(gear);
  assert.ok(await screen.findByRole("dialog"));
  fireEvent.click(screen.getByRole("button", { name: "Done" }));
  assert.equal(screen.queryByRole("dialog"), null);

  // A user without an e-mail gets no avatar menu (AccountMenu shows "Sign in"),
  // so the gear must stay for them too.
  act(() => {
    useStudioStore.setState({ user: { id: "u-no-email", email: null } });
  });
  assert.ok(screen.getByRole("button", { name: "Settings" }));
  assert.ok(screen.getByRole("button", { name: "Sign in" }));

  // Signing back in hides the gear again.
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });
  assert.equal(screen.queryByRole("button", { name: "Settings" }), null);
});

test("hydrates signed-in user from browser supabase session on pages outside Studio", async () => {
  ctl.supabaseAvailable = true;
  ctl.authUser = {
    id: "u2",
    email: "ana@example.com",
    user_metadata: { display_name: "Ana Lima" },
  };
  ctl.role = "student";

  render(<SiteHeader />);
  const chip = await screen.findByRole("button", { name: "Account: Ana Lima (ana@example.com)" });
  assert.equal(chip.textContent, "AL");
  assert.equal(useStudioStore.getState().user?.id, "u2");
});

test("signed-in: remote settings row reaches the already-loaded Studio store, preferences and storage", async () => {
  ctl.supabaseAvailable = true;
  ctl.authUser = {
    id: "u3",
    email: "bia@example.com",
    user_metadata: { display_name: "Bia" },
  };
  ctl.role = "student";
  ctl.remoteRow = {
    show_coordinates: false,
    board_theme: "green",
    piece_theme: "staunty",
    engine_depth: 20,
    multi_pv: 3,
    locale: "pt-br",
  };

  render(<SiteHeader admin={false} isAdmin={false} />);
  // The Studio store is loaded in this suite, so the remote row must land in
  // its in-memory settings (not just localStorage), or a later Studio-side
  // persist would write the stale values back over the merged record.
  await waitFor(() => {
    assert.equal(useStudioStore.getState().settings.boardTheme, "green");
  });
  const settings = useStudioStore.getState().settings;
  assert.equal(settings.pieceSet, "staunty");
  assert.equal(settings.showCoordinates, false);
  assert.equal(settings.engineDepth, 20);
  assert.equal(settings.multiPv, 3);
  assert.equal(settings.locale, "pt-br");
  assert.equal(usePreferencesStore.getState().locale, "pt-br");
  const stored = JSON.parse(window.localStorage.getItem("studio-clone-settings") ?? "{}") as Record<string, unknown>;
  assert.equal(stored.boardTheme, "green");
  assert.equal(stored.locale, "pt-br");
});

test("uses SSR admin hints directly when provided without running client role lookup", () => {
  render(<SiteHeader admin isAdmin reviewCount={4} />);
  assert.equal(ctl.roleCalls, 0);
  assert.ok(screen.getByRole("link", { name: "Admin" }));
  assert.ok(screen.getByRole("link", { name: /Course review/ }));
  assert.ok(screen.getByLabelText("4 courses waiting for review"));
  assert.ok(screen.getByRole("link", { name: "Manage courses" }));
});

test("prop-less SiteHeader hydrates admin links and review badge for admins", async () => {
  ctl.role = "admin";
  ctl.reviewCount = 2;
  // SIG-1782: role lookup only runs for a signed-in user.
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });

  render(<SiteHeader />);
  await screen.findByRole("link", { name: "Admin" });
  assert.ok(screen.getByRole("link", { name: /Course review/ }));
  assert.ok(await screen.findByLabelText("2 courses waiting for review"));
  assert.ok(screen.getByRole("link", { name: "Manage courses" }));
});

test("prop-less SiteHeader hydrates Manage courses only for coaches", async () => {
  ctl.role = "coach";
  // SIG-1782: role lookup only runs for a signed-in user.
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });

  render(<SiteHeader />);
  await screen.findByRole("link", { name: "Manage courses" });
  assert.equal(screen.queryByRole("link", { name: "Admin" }), null);
  assert.equal(screen.queryByRole("link", { name: /Course review/ }), null);
});

test("partial admin prop still hydrates isAdmin client-side", async () => {
  ctl.role = "admin";
  ctl.reviewCount = 3;
  // SIG-1782: role lookup only runs for a signed-in user.
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });

  render(<SiteHeader admin />);
  assert.ok(screen.getByRole("link", { name: "Manage courses" }));
  await screen.findByRole("link", { name: "Admin" });
  assert.ok(await screen.findByLabelText("3 courses waiting for review"));
});

test("signed out: prop-less SiteHeader does not call currentUserRole (SIG-1782)", async () => {
  ctl.role = "admin";
  render(<SiteHeader />);
  // Give any (incorrect) async role lookup a chance to run.
  await act(async () => {});
  assert.equal(ctl.roleCalls, 0);
  assert.equal(screen.queryByRole("link", { name: "Admin" }), null);
});

test("signing out clears the resolved role without another role lookup (SIG-1782)", async () => {
  ctl.role = "admin";
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });
  render(<SiteHeader />);
  await screen.findByRole("link", { name: "Admin" });
  const callsAfterSignIn = ctl.roleCalls;
  assert.ok(callsAfterSignIn > 0);

  act(() => {
    useStudioStore.setState({ user: null });
  });
  await waitFor(() => assert.equal(screen.queryByRole("link", { name: "Admin" }), null));
  assert.equal(ctl.roleCalls, callsAfterSignIn);
});

test("brand wordmark is icon-only on mobile by default, but stays visible with showFullBrand (SIG-1743)", () => {
  const { rerender } = render(<SiteHeader admin={false} isAdmin={false} />);
  const brand = () => {
    const logo = screen.getByRole("link", { name: /Xadrez Digital/ });
    // The wordmark span (the outer lockup span also contains its text).
    return Array.from(logo.querySelectorAll("span")).find((span) => span.className.includes("font-semibold"));
  };
  assert.ok(brand()?.className.includes("max-sm:sr-only"));

  rerender(<SiteHeader admin={false} isAdmin={false} showFullBrand />);
  assert.ok(brand());
  assert.ok(!brand()?.className.includes("sr-only"));
});

// SIG-1783: on the landing the signed-out Settings gear is replaced by a
// lightweight language toggle that persists via mergeStoredSettings
// (preferences store + localStorage) without the Studio Settings dialog.
test("landing signed out: shows language toggle instead of Settings gear and toggles locale on click", async () => {
  render(<SiteHeader admin={false} isAdmin={false} landing showFullBrand />);
  assert.equal(screen.queryByRole("button", { name: "Settings" }), null);
  assert.equal(screen.queryByRole("button", { name: "Configurações" }), null);
  const toggleEn = screen.getByRole("button", { name: "PT — Switch language to Portuguese" });
  assert.equal(toggleEn.textContent, "PT");
  assert.equal(toggleEn.getAttribute("title"), "PT — Switch language to Portuguese");
  assert.ok(toggleEn.className.includes("min-h-8"));
  assert.ok(toggleEn.className.includes("min-w-8"));
  assert.ok(toggleEn.className.includes("focus-visible:ring-2"));

  fireEvent.click(toggleEn);
  assert.equal(usePreferencesStore.getState().locale, "pt-br");
  const stored = JSON.parse(window.localStorage.getItem("studio-clone-settings") ?? "{}") as Record<string, unknown>;
  assert.equal(stored.locale, "pt-br");
  assert.equal(screen.queryByRole("dialog"), null);

  const togglePt = await screen.findByRole("button", { name: "EN — Mudar idioma para inglês" });
  assert.equal(togglePt.textContent, "EN");
  assert.equal(togglePt.getAttribute("title"), "EN — Mudar idioma para inglês");

  fireEvent.click(togglePt);
  assert.equal(usePreferencesStore.getState().locale, "en");
  const storedEn = JSON.parse(window.localStorage.getItem("studio-clone-settings") ?? "{}") as Record<string, unknown>;
  assert.equal(storedEn.locale, "en");
});

test("landing signed in: hides both the Settings gear and the language toggle", () => {
  act(() => {
    useStudioStore.setState({
      user: { id: "u1", email: "danvalves@example.com", displayName: "Danilo Alves" },
    });
  });
  render(<SiteHeader admin={false} isAdmin={false} landing />);
  assert.equal(screen.queryByRole("button", { name: "Settings" }), null);
  assert.equal(screen.queryByRole("button", { name: /Switch language|Mudar idioma/ }), null);
  assert.ok(screen.getByRole("button", { name: "Account: Danilo Alves (danvalves@example.com)" }));
});

test("non-landing signed out keeps the Settings gear and shows no language toggle (SIG-1783)", () => {
  render(<SiteHeader admin={false} isAdmin={false} />);
  assert.ok(screen.getByRole("button", { name: "Settings" }));
  assert.equal(screen.queryByRole("button", { name: /Switch language|Mudar idioma/ }), null);
  assert.equal(screen.queryByText("PT"), null);
});

// SIG-1785: header nav/sign-in funnel CTAs fire only on the landing.
function stubBeacon() {
  const sent: Array<{ url: string; body: string }> = [];
  const originalBeacon = navigator.sendBeacon;
  const originalLocation = window.location;
  Object.defineProperty(window, "location", {
    configurable: true,
    value: {
      protocol: "https:",
      pathname: "/",
      href: "https://xadrez.digital/",
      origin: "https://xadrez.digital",
    },
  });
  Object.defineProperty(navigator, "sendBeacon", {
    configurable: true,
    value: (url: string, data: string) => {
      sent.push({ url, body: String(data) });
      return true;
    },
  });
  return {
    sent,
    events: () =>
      sent.map((s) => JSON.parse(s.body) as Record<string, unknown>),
    restore() {
      Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: originalBeacon });
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    },
  };
}

test("SIG-1785: landing header fires header_courses/header_puzzles/header_studio/header_signin", () => {
  const beacon = stubBeacon();
  try {
    render(<SiteHeader admin={false} isAdmin={false} landing showFullBrand />);
    // Default test locale is en (studio settings in beforeEach).
    fireEvent.click(screen.getByRole("link", { name: "Courses" }));
    fireEvent.click(screen.getByRole("link", { name: "Puzzles" }));
    fireEvent.click(screen.getByRole("link", { name: "Studio" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    assert.deepEqual(
      beacon.events().map((e) => [e.event, e.cta ?? "", e.path]),
      [
        ["cta_click", "header_courses", "/"],
        ["cta_click", "header_puzzles", "/"],
        ["cta_click", "header_studio", "/"],
        ["cta_click", "header_signin", "/"],
      ],
    );
    assert.ok(beacon.sent.every((s) => s.url === "/api/events"));
  } finally {
    beacon.restore();
  }
});

test("SIG-1785: non-landing header does NOT fire landing funnel events", () => {
  const beacon = stubBeacon();
  try {
    render(<SiteHeader admin={false} isAdmin={false} />);
    fireEvent.click(screen.getByRole("link", { name: "Courses" }));
    fireEvent.click(screen.getByRole("link", { name: "Puzzles" }));
    fireEvent.click(screen.getByRole("link", { name: "Studio" }));
    fireEvent.click(screen.getByRole("button", { name: "Sign in" }));
    assert.deepEqual(beacon.events(), []);
  } finally {
    beacon.restore();
  }
});

test("header keeps a single 48px non-wrapping row with internal nav scrolling for 390px viewports", () => {
  render(<SiteHeader admin isAdmin reviewCount={2} />);
  const header = screen.getByRole("banner");
  const nav = screen.getByRole("navigation");
  const rightControls = screen.getByRole("button", { name: "Settings" }).parentElement;

  assert.ok(header.className.includes("h-12"));
  assert.ok(!header.className.includes("flex-wrap"));
  assert.ok(nav.className.includes("min-w-0"));
  assert.ok(nav.className.includes("flex-1"));
  assert.ok(nav.className.includes("overflow-x-auto"));
  assert.ok(nav.className.includes("whitespace-nowrap"));
  assert.ok(rightControls?.className.includes("ml-auto"));
  assert.ok(rightControls?.className.includes("shrink-0"));
});
