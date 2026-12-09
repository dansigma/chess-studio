// SIG-1727: the branded root 404 body — pt-BR by default (the site
// default), English from the preferences store, with the four way-back
// links. Locale comes from usePreferencesStore, never the Studio store.
// SIG-1744: the rendered 404 also localizes its own tab title (the
// pathname-based helper deliberately never infers a 404).
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { act, cleanup, render, screen } from "@testing-library/react";
import { SiteNotFound } from "./SiteNotFound.tsx";
import { usePreferencesStore } from "../store/preferences-store.ts";

before(() => {
  setupDom();
  act(() => {
    usePreferencesStore.setState({ locale: "pt-br", localeExplicit: true });
  });
});

after(() => {
  teardownDom();
});

function wayBackLinks(): HTMLAnchorElement[] {
  return Array.from(screen.getByRole("main").querySelectorAll("a"));
}

test("renders the pt-BR default with Início / Cursos / Exercícios / Studio links", () => {
  try {
    render(<SiteNotFound />);
    assert.equal(document.title, "Página não encontrada · Xadrez Digital");
    assert.ok(screen.getByRole("heading", { name: "Página não encontrada" }));
    assert.ok(screen.getByText("A página que você procura não existe ou foi movida."));
    const links = wayBackLinks();
    assert.deepEqual(
      links.map((a) => a.textContent),
      ["Início", "Cursos", "Exercícios", "Studio"],
    );
    assert.deepEqual(
      links.map((a) => a.getAttribute("href")),
      ["/", "/courses", "/puzzles", "/studio"],
    );
    // SIG-1728: the heavy Studio/Puzzles routes prefetch on intent only.
    assert.equal(links[2].getAttribute("data-prefetch"), "false");
    assert.equal(links[3].getAttribute("data-prefetch"), "false");
  } finally {
    cleanup();
  }
});

test("follows the preferences-store locale switch to English", () => {
  try {
    render(<SiteNotFound />);
    act(() => {
      usePreferencesStore.getState().setLocale("en");
    });
    assert.ok(screen.getByRole("heading", { name: "Page not found" }));
    assert.equal(document.title, "Page not found · Xadrez Digital");
    const links = wayBackLinks();
    assert.deepEqual(
      links.map((a) => a.textContent),
      ["Home", "Courses", "Puzzles", "Studio"],
    );
  } finally {
    act(() => {
      usePreferencesStore.getState().setLocale("pt-br");
    });
    cleanup();
  }
});
