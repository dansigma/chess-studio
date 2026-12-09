// SIG-1745: the skip link is the first focusable element on pages using
// the site header, visually hidden until focused, and targets the page's
// single <main> by the shared MAIN_CONTENT_ID.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";

before(() => setupDom());
after(async () => {
  await teardownDom();
});

const { MAIN_CONTENT_ID, SkipLink } = await import("./SkipLink.tsx");

test("skip link targets #main-content and is hidden until focused", () => {
  try {
    render(<SkipLink label="Skip to content" />);
    const link = screen.getByRole("link", { name: "Skip to content" });
    assert.equal(link.getAttribute("href"), "#main-content");
    assert.equal(MAIN_CONTENT_ID, "main-content");
    // 1px clipped box at rest, expanded on focus.
    assert.match(link.className, /h-px/);
    assert.match(link.className, /w-px/);
    assert.match(link.className, /focus:h-auto/);
    assert.match(link.className, /focus:w-auto/);
    assert.match(link.className, /focus:min-h-11/);
  } finally {
    cleanup();
  }
});

test("skip link renders the localized label it is given", () => {
  try {
    render(<SkipLink label="Ir para o conteúdo" />);
    assert.ok(screen.getByRole("link", { name: "Ir para o conteúdo" }));
  } finally {
    cleanup();
  }
});
