// SIG-1045 smoke test: proves happy-dom + Testing Library render a
// store-connected component under `node --test`.
// SIG-1743: the footer carries Courses, Puzzles, Studio, Contact, Terms
// and Privacy on every public page, in that order.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, fireEvent, render, screen, cleanup } from "@testing-library/react";
import { SiteFooter } from "./SiteFooter.tsx";
import { LEGAL_COMPANY } from "@/src/lib/legal/config";
import { useStudioStore } from "../store/studio-store.ts";

before(() => {
  setupDom();
});

after(() => {
  teardownDom();
});

function footerLinks(): HTMLAnchorElement[] {
  return Array.from(screen.getByRole("contentinfo").querySelectorAll("a"));
}

test("SiteFooter renders the six links in English, in order, with the legal contact address", () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  try {
    render(<SiteFooter />);
    const links = footerLinks();
    assert.deepEqual(
      links.map((a) => a.textContent),
      ["Courses", "Puzzles", "Studio", "Contact", "Terms", "Privacy"],
    );
    assert.deepEqual(
      links.map((a) => a.getAttribute("href")),
      ["/courses", "/puzzles", "/studio", `mailto:${LEGAL_COMPANY.contact}`, "/termos", "/privacidade"],
    );
    // SIG-1728: the heavy Studio/Puzzles routes prefetch on intent only.
    assert.equal(links[1].getAttribute("data-prefetch"), "false");
    assert.equal(links[2].getAttribute("data-prefetch"), "false");
    assert.equal(links[0].getAttribute("data-prefetch"), null);
  } finally {
    cleanup();
  }
});

test("SiteFooter hideBelowLg renders hidden below lg and flex from lg up; the default shows at every width", () => {
  try {
    const { rerender } = render(<SiteFooter />);
    const plain = screen.getByRole("contentinfo");
    assert.ok(plain.className.includes("flex"));
    assert.ok(!plain.className.includes("hidden"));
    assert.ok(!plain.className.includes("lg:flex"));

    rerender(<SiteFooter hideBelowLg />);
    const shell = screen.getByRole("contentinfo");
    assert.ok(shell.className.includes("hidden"));
    assert.ok(shell.className.includes("lg:flex"));
    // The links themselves are unchanged — only the shell display differs.
    assert.equal(footerLinks().length, 6);
  } finally {
    cleanup();
  }
});

// SIG-1772: the landing variant renders the mockup footer — brand and
// tagline left, Courses/Puzzles/Studio/Contact/Privacy/Terms right
// (SIG-1783: aligned to SITE_SECTIONS order).
test("SiteFooter landing variant renders brand, tagline and mockup link order", () => {
  act(() => {
    useStudioStore.getState().setLocale("pt-br");
  });
  try {
    render(<SiteFooter variant="landing" />);
    assert.ok(screen.getByText(/Feito para quem estuda xadrez no Brasil/));
    const brand = screen.getByRole("link", { name: /Xadrez Digital/ });
    assert.equal(brand.getAttribute("href"), "/");
    const links = footerLinks().filter((a) => a !== brand);
    assert.deepEqual(
      links.map((a) => a.textContent),
      ["Cursos", "Exercícios", "Studio", "Contato", "Privacidade", "Termos"],
    );
    assert.deepEqual(
      links.map((a) => a.getAttribute("href")),
      ["/courses", "/puzzles", "/studio", `mailto:${LEGAL_COMPANY.contact}`, "/privacidade", "/termos"],
    );
    // SIG-1728: heavy Studio/Puzzles routes prefetch on intent only.
    assert.equal(links[1].getAttribute("data-prefetch"), "false");
    assert.equal(links[2].getAttribute("data-prefetch"), "false");
    assert.equal(links[0].getAttribute("data-prefetch"), null);
    assert.ok(screen.getByRole("navigation", { name: "Rodapé" }));
  } finally {
    cleanup();
  }
});

// SIG-1785: landing-variant footer funnel CTAs fire only on `/`.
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
    events: () => sent.map((s) => JSON.parse(s.body) as Record<string, unknown>),
    restore() {
      Object.defineProperty(navigator, "sendBeacon", { configurable: true, value: originalBeacon });
      Object.defineProperty(window, "location", { configurable: true, value: originalLocation });
    },
  };
}

test("SIG-1785: landing footer fires footer_courses/footer_puzzles/footer_studio", () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  const beacon = stubBeacon();
  try {
    render(<SiteFooter variant="landing" />);
    fireEvent.click(screen.getByRole("link", { name: "Courses" }));
    fireEvent.click(screen.getByRole("link", { name: "Puzzles" }));
    fireEvent.click(screen.getByRole("link", { name: "Studio" }));
    assert.deepEqual(
      beacon.events().map((e) => [e.event, e.cta ?? "", e.path]),
      [
        ["cta_click", "footer_courses", "/"],
        ["cta_click", "footer_puzzles", "/"],
        ["cta_click", "footer_studio", "/"],
      ],
    );
  } finally {
    beacon.restore();
    cleanup();
  }
});

test("SIG-1785: default footer does NOT fire landing funnel events", () => {
  act(() => {
    useStudioStore.getState().setLocale("en");
  });
  const beacon = stubBeacon();
  try {
    render(<SiteFooter />);
    fireEvent.click(screen.getByRole("link", { name: "Courses" }));
    fireEvent.click(screen.getByRole("link", { name: "Puzzles" }));
    fireEvent.click(screen.getByRole("link", { name: "Studio" }));
    assert.deepEqual(beacon.events(), []);
  } finally {
    beacon.restore();
    cleanup();
  }
});

test("SiteFooter labels the links in Portuguese after a locale switch", () => {
  useStudioStore.getState().setLocale("pt-br");
  try {
    const { rerender } = render(<SiteFooter />);
    act(() => {
      useStudioStore.getState().setLocale("pt-br");
    });
    rerender(<SiteFooter />);
    const links = footerLinks();
    assert.deepEqual(
      links.map((a) => a.textContent),
      ["Cursos", "Exercícios", "Studio", "Contato", "Termos", "Privacidade"],
    );
    assert.equal(links[5].getAttribute("href"), "/privacidade");
    assert.equal(links[4].getAttribute("href"), "/termos");
    assert.equal(links[3].getAttribute("href"), `mailto:${LEGAL_COMPANY.contact}`);
  } finally {
    act(() => {
      useStudioStore.getState().setLocale("en");
    });
    cleanup();
  }
});
