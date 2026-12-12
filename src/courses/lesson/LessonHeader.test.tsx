// SIG-1370: the header shows "Variante X de Y" and one labelled link per line.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { LessonHeader } = await import("./LessonHeader.tsx");

test("LessonHeader renders variant counter and clickable segments", () => {
  const { container, getByText } = render(
    <LessonHeader
      locale="pt-br"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Avanço"
      lineTitle="Linha 2"
      mode="learn"
      segments={[
        { id: "a", index: 1, learned: true, current: false },
        { id: "b", index: 2, learned: false, current: true },
      ]}
      progress={{ a: { step: 3, learned: true } }}
    />,
  );
  getByText("Variante 2 de 2");
  getByText("Aprender");
  const links = [...container.querySelectorAll("a[data-segment]")];
  assert.deepEqual(
    links.map((a) => a.getAttribute("href")),
    ["/courses/caro/a", "/courses/caro/b"],
  );
  assert.equal(links[0].getAttribute("aria-label"), "Variante 1 de 2 — Aprendida");
  assert.equal(links[1].getAttribute("aria-current"), "step");
});

test("LessonHeader labels the Treinar mode", () => {
  render(
    <LessonHeader
      locale="pt-br"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Avanço"
      lineTitle="Linha 2"
      mode="train"
      segments={[{ id: "a", index: 1, learned: true, current: true }]}
      progress={{ a: { step: 3, learned: true } }}
    />,
  );
  assert.ok(screen.getByText("Treinar"));
  assert.equal(screen.queryByText("Aprender"), null);
});

// SIG-1699: one line — back link, title, badge, counter and a single "⋯" menu.
test("LessonHeader is one bar with a back link and a 3px segment track", () => {
  const { container } = render(
    <LessonHeader
      locale="en"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Advance"
      lineTitle="Line 2"
      mode="learn"
      segments={[
        { id: "a", index: 1, learned: true, current: false },
        { id: "b", index: 2, learned: false, current: true },
      ]}
      progress={{}}
    />,
  );
  const header = container.querySelector("[data-lesson-header]");
  assert.ok(header);
  const bar = header.firstElementChild;
  assert.ok(bar);
  assert.match(bar.className, /(^|\s)h-10(\s|$)/);
  assert.match(bar.className, /(^|\s)sm:h-11(\s|$)/);
  assert.equal(screen.getByRole("link", { name: "Back to Caro-Kann" }).getAttribute("href"), "/courses/caro");
  assert.ok(bar.contains(screen.getByRole("heading", { name: "Line 2" })));
  assert.ok(bar.contains(screen.getByText("Variant 2 of 2")));
  // Without actions there is nothing to put in the menu.
  assert.equal(container.querySelector("[data-lesson-menu]"), null);
  // The track is 3px; each segment link pads up to a 24px touch target.
  const segment = container.querySelector("a[data-segment]");
  assert.ok(segment);
  assert.match(segment.className, /pb-\[15px\] pt-1\.5/);
  assert.match(segment.querySelector("span")?.className ?? "", /(^|\s)h-\[3px\](\s|$)/);
});

test("LessonHeader puts every secondary action in one \u22ef menu", () => {
  const calls: string[] = [];
  render(
    <LessonHeader
      locale="en"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Advance"
      lineTitle="Line 2"
      mode="learn"
      segments={[{ id: "a", index: 1, learned: false, current: true }]}
      progress={{}}
      actions={[
        { id: "add-to-repertoire", label: "Add line to my repertoire", onSelect: () => calls.push("add") },
        { id: "play-from-here", label: "Play from here", onSelect: () => calls.push("play") },
        { id: "open-in-studio", label: "Open in Studio", onSelect: () => calls.push("studio") },
      ]}
      onPlayWholeLine={() => calls.push("whole")}
      onShortcuts={() => calls.push("shortcuts")}
    />,
  );
  assert.equal(screen.queryByRole("menu"), null);
  const trigger = screen.getByRole("button", { name: "More actions" });
  assert.equal(trigger.getAttribute("aria-haspopup"), "menu");
  fireEvent.click(trigger);
  const menu = screen.getByRole("menu", { name: "More actions" });
  assert.deepEqual(
    [...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent),
    ["Add line to my repertoire", "Play from here", "Open in Studio", "Play the whole line", "Keyboard shortcuts"],
  );
  fireEvent.click(screen.getByRole("menuitem", { name: "Play the whole line" }));
  assert.deepEqual(calls, ["whole"]);
  assert.equal(screen.queryByRole("menu"), null);
});

// SIG-1799: the header is fixed (sticky) by default, drops the pin when
// `fixed` is off, and hosts the display-controls slot before the ⋯ menu.
test("LessonHeader honours the fixed-header preference and renders the display slot", () => {
  const { container, rerender } = render(
    <LessonHeader
      locale="en"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Advance"
      lineTitle="Line 2"
      mode="learn"
      segments={[]}
      progress={{}}
      displayControls={<span data-testid="display-slot" />}
    />,
  );
  const header = container.querySelector("[data-lesson-header]");
  assert.ok(header);
  assert.match(header.className, /(^|\s)sticky(\s|$)/);
  assert.match(header.className, /(^|\s)top-0(\s|$)/);
  assert.equal(header.getAttribute("data-fixed-header"), "true");
  assert.ok(header.contains(container.querySelector("[data-testid=display-slot]")));

  rerender(
    <LessonHeader
      locale="en"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Advance"
      lineTitle="Line 2"
      mode="learn"
      segments={[]}
      progress={{}}
      fixed={false}
    />,
  );
  assert.match(header.className, /(^|\s)relative(\s|$)/);
  assert.equal(header.className.includes("sticky"), false);
  assert.equal(header.getAttribute("data-fixed-header"), null);
});

// SIG-1788: the book toggle in the panel header enters/exits Read Mode in
// both locales, presses down while reading, and swaps the mode badge.
test("LessonHeader renders the Read Mode book toggle in PT-BR and EN", () => {
  const calls: string[] = [];
  const base = {
    courseSlug: "caro",
    courseTitle: "Caro-Kann",
    chapterTitle: "Advance",
    lineTitle: "Line 2",
    mode: "train" as const,
    segments: [{ id: "a", index: 1, learned: false, current: true }],
    progress: {},
    onToggleReadMode: () => calls.push("toggle"),
  };
  const { container, rerender } = render(<LessonHeader locale="pt-br" {...base} />);
  const toggle = screen.getByRole("button", { name: "Modo leitura" });
  assert.equal(toggle.getAttribute("aria-pressed"), "false");
  assert.ok(container.querySelector("[data-lesson-read-toggle]"));
  fireEvent.click(toggle);
  assert.deepEqual(calls, ["toggle"]);

  rerender(<LessonHeader locale="pt-br" {...base} reading />);
  const active = screen.getByRole("button", { name: "Sair do modo leitura" });
  assert.equal(active.getAttribute("aria-pressed"), "true");
  assert.equal(container.querySelector("[data-lesson-mode]")?.textContent, "Modo leitura");
  cleanup();

  render(<LessonHeader locale="en" {...base} />);
  assert.ok(screen.getByRole("button", { name: "Read Mode" }));
  assert.equal(screen.queryByRole("button", { name: "Modo leitura" }), null);
});

// SIG-1787: the chapter-drawer trigger sits in the bar before the display
// settings, so narrow windows can reach the chapter list.
test("LessonHeader renders the sidebar button slot before the display controls", () => {
  const { container } = render(
    <LessonHeader
      locale="en"
      courseSlug="caro"
      courseTitle="Caro-Kann"
      chapterTitle="Advance"
      lineTitle="Line 2"
      mode="learn"
      segments={[]}
      progress={{}}
      sidebarButton={<button type="button" data-testid="sidebar-slot">Chapters</button>}
      displayControls={<span data-testid="display-slot" />}
    />,
  );
  const header = container.querySelector("[data-lesson-header]");
  assert.ok(header);
  const sidebar = container.querySelector("[data-testid=sidebar-slot]");
  const display = container.querySelector("[data-testid=display-slot]");
  assert.ok(sidebar && display);
  assert.ok(header.contains(sidebar));
  assert.equal(sidebar.compareDocumentPosition(display) & 4, 4);
});
