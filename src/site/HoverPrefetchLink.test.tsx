// SIG-1728: heavy-route links must not prefetch on load; the first
// intent signal (hover, focus, or touch) re-enables prefetching. The
// next/link stub surfaces the prop as `data-prefetch`.
import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { HoverPrefetchLink } from "./HoverPrefetchLink.tsx";

before(() => {
  setupDom();
});

after(async () => {
  await teardownDom();
});

test("renders with prefetch disabled until hover, then enables it and calls the caller's handler", () => {
  let hovered = 0;
  try {
    render(
      <HoverPrefetchLink
        href="/studio"
        className="cta"
        onMouseEnter={() => {
          hovered += 1;
        }}
      >
        Studio
      </HoverPrefetchLink>,
    );
    const link = screen.getByRole("link", { name: "Studio" });
    assert.equal(link.getAttribute("href"), "/studio");
    assert.equal(link.className, "cta");
    assert.equal(link.getAttribute("data-prefetch"), "false");

    fireEvent.mouseEnter(link);
    assert.equal(hovered, 1);
    assert.equal(link.getAttribute("data-prefetch"), "null");
  } finally {
    cleanup();
  }
});

test("focus and touchstart also enable prefetching", () => {
  try {
    render(<HoverPrefetchLink href="/puzzles">Puzzles</HoverPrefetchLink>);
    const puzzles = screen.getByRole("link", { name: "Puzzles" });
    assert.equal(puzzles.getAttribute("data-prefetch"), "false");
    fireEvent.focus(puzzles);
    assert.equal(puzzles.getAttribute("data-prefetch"), "null");
  } finally {
    cleanup();
  }

  try {
    render(<HoverPrefetchLink href="/puzzles">Puzzles</HoverPrefetchLink>);
    const puzzles = screen.getByRole("link", { name: "Puzzles" });
    fireEvent.touchStart(puzzles);
    assert.equal(puzzles.getAttribute("data-prefetch"), "null");
  } finally {
    cleanup();
  }
});
