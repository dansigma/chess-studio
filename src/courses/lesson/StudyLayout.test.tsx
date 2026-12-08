// SIG-1387: below `lg` the study panel caps its height, its body scrolls and
// the action row (the `footer` slot) stays outside that scroll area. Phones
// also start with the chapter video collapsed.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";

// The component reads `window.matchMedia` (happy-dom's own), which
// `setupDom({ matchMediaMatches })` does not replace, so fake it here.
const realMatchMedia = window.matchMedia;
function setPhone(matches: boolean) {
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: (query: string) => ({ ...realMatchMedia.call(window, query), matches, media: query }),
  });
}

after(() => teardownDom());
afterEach(() => {
  cleanup();
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    writable: true,
    value: realMatchMedia,
  });
});
beforeEach(() => {
  setupDom();
  window.localStorage.clear();
});

const { StudyLayout, VIDEO_COLLAPSED_KEY } = await import("./StudyLayout.tsx");

const VIDEO_URL = "https://www.youtube.com/watch?v=dQw4w9WgXcQ";

function renderLayout({
  footer,
  videoUrl = undefined,
}: {
  footer?: ReactNode;
  videoUrl?: string;
} = {}) {
  return render(
    <StudyLayout
      locale="pt-br"
      board={<div data-testid="board" />}
      controls={<div data-testid="controls" />}
      videoUrl={videoUrl}
      videoTitle="Capítulo um"
      footer={footer}
    >
      <p data-testid="body">Conteúdo da linha</p>
    </StudyLayout>,
  );
}

/** The panel `<section>` and the scrolling body inside it. */
function panel(container: HTMLElement) {
  const section = container.querySelector("section");
  assert.ok(section, "the panel section renders");
  const scrolling = section.querySelector(".flex-1.overflow-y-auto");
  assert.ok(scrolling, "the panel body scrolls");
  return { section, scrolling };
}

test("the footer renders outside the scrolling body, below it", () => {
  const { container } = renderLayout({
    footer: <button data-testid="footer-action">Avançar</button>,
  });
  const { section, scrolling } = panel(container);
  const action = container.querySelector("[data-testid=footer-action]");
  assert.ok(action, "the footer action renders");
  assert.equal(scrolling.contains(action), false);
  assert.equal(section.contains(action), true);
  const wrapper = action.parentElement;
  assert.ok(wrapper);
  assert.equal(wrapper.className, "shrink-0 border-t border-studio-border p-3");
  // The body keeps scrolling; the footer sits after it inside the section.
  assert.equal(wrapper.parentElement, section);
  assert.equal(scrolling.compareDocumentPosition(action) & 4, 4);
  assert.equal(container.querySelector("[data-testid=body]")?.parentElement, scrolling);
});

test("the panel is height-capped below lg so only its body scrolls", () => {
  const { container } = renderLayout();
  const { section } = panel(container);
  assert.match(section.className, /(^|\s)max-lg:max-h-\[45dvh\](\s|$)/);
  assert.match(section.className, /(^|\s)min-h-36(\s|$)/);
  // SIG-1699: desktop fills its grid row (the layout owns the height).
  assert.match(section.className, /(^|\s)lg:max-h-full(\s|$)/);
});

// SIG-1700: the pinned block sits between the header and the scrolling body.
test("the pinned block renders outside the scrolling body, under the header", () => {
  const { container } = render(
    <StudyLayout
      locale="en"
      board={<div data-testid="board" />}
      controls={<div data-testid="controls" />}
      pinned={<p data-testid="pinned">Pinned comment</p>}
      videoUrl={undefined}
      videoTitle="Chapter"
    >
      <p data-testid="body">Body</p>
    </StudyLayout>,
  );
  const { section, scrolling } = panel(container);
  const pinned = container.querySelector("[data-testid=pinned]");
  assert.ok(pinned, "the pinned block renders");
  assert.equal(scrolling.contains(pinned), false);
  assert.equal(section.contains(pinned), true);
  const header = container.querySelector("[data-panel-header]");
  assert.ok(header);
  assert.equal(header.compareDocumentPosition(pinned) & 4, 4);
  const firstInScroll = scrolling.firstElementChild;
  assert.ok(firstInScroll);
  assert.equal(pinned.compareDocumentPosition(firstInScroll) & 4, 4);
});

test("without a footer no footer wrapper is rendered", () => {
  const { container } = renderLayout();
  const { section } = panel(container);
  // controls + scrolling body, nothing else.
  assert.equal(section.children.length, 2);
});

test("the video starts collapsed on a phone when nothing is stored", () => {
  setPhone(true);
  const { container } = renderLayout({ videoUrl: VIDEO_URL });
  assert.equal(container.querySelector("iframe") === null, true);
  const toggle = container.querySelector("button[aria-expanded]");
  assert.ok(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
  assert.equal(window.localStorage.getItem(VIDEO_COLLAPSED_KEY), null);
});

test("the video starts expanded on desktop when nothing is stored", () => {
  setPhone(false);
  const { container } = renderLayout({ videoUrl: VIDEO_URL });
  assert.ok(container.querySelector("iframe"));
  const toggle = container.querySelector("button[aria-expanded]");
  assert.ok(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
});

test("a stored expanded choice wins over the phone default", () => {
  setPhone(true);
  window.localStorage.setItem(VIDEO_COLLAPSED_KEY, "0");
  const { container } = renderLayout({ videoUrl: VIDEO_URL });
  assert.ok(container.querySelector("iframe"));
  const toggle = container.querySelector("button[aria-expanded]");
  assert.ok(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "true");
});

test("a stored collapsed choice wins on desktop too", () => {
  setPhone(false);
  window.localStorage.setItem(VIDEO_COLLAPSED_KEY, "1");
  const { container } = renderLayout({ videoUrl: VIDEO_URL });
  assert.equal(container.querySelector("iframe") === null, true);
  const toggle = container.querySelector("button[aria-expanded]");
  assert.ok(toggle);
  assert.equal(toggle.getAttribute("aria-expanded"), "false");
});

// SIG-1698: the move bar sits centered right under the board, outside the panel.
test("boardControls render right under the board, outside the panel", () => {
  const { container } = render(
    <StudyLayout
      locale="en"
      board={<div data-testid="board" />}
      boardControls={<button type="button">Forward</button>}
      controls={<span data-testid="counter">1 / 3</span>}
      videoUrl={undefined}
      videoTitle="Chapter"
    >
      <p>Body</p>
    </StudyLayout>,
  );
  const { section } = panel(container);
  const row = container.querySelector("[data-board-controls]");
  assert.ok(row, "the board controls row renders");
  const forward = row.querySelector("button");
  assert.equal(forward?.textContent, "Forward");
  assert.equal(section.contains(row), false);
  // Board wrapper, then the controls row, inside the board column.
  const boardWrapper = container.querySelector("[data-testid=board]")?.parentElement;
  assert.ok(boardWrapper);
  assert.equal(boardWrapper.nextElementSibling, row);
  assert.match(boardWrapper.className, /(^|\s)lg:size-\[min\(100cqw,calc\(100cqh-3rem\),780px\)\](\s|$)/);
  assert.match(row.className, /(^|\s)justify-center(\s|$)/);
  // Phones: bigger touch targets and 16px icons.
  assert.match(row.className, /max-sm:\[&_button\]:size-9/);
  assert.match(row.className, /max-sm:\[&_svg\]:size-4/);
  // The panel header keeps its own content (the step counter).
  assert.ok(section.contains(container.querySelector("[data-testid=counter]")));
});

test("without boardControls the board keeps its full size and no row renders", () => {
  const { container } = renderLayout();
  assert.equal(container.querySelector("[data-board-controls]"), null);
  const boardWrapper = container.querySelector("[data-testid=board]")?.parentElement;
  assert.ok(boardWrapper);
  assert.match(boardWrapper.className, /(^|\s)lg:size-\[min\(100cqw,100cqh,780px\)\](\s|$)/);
});

test("without controls the panel has no header row", () => {
  const { container } = render(
    <StudyLayout locale="en" board={<div data-testid="board" />} videoUrl={undefined} videoTitle="Chapter">
      <p>Body</p>
    </StudyLayout>,
  );
  assert.equal(container.querySelector("[data-panel-header]"), null);
  assert.ok(container.querySelector("section"));
});

test("with controls the panel header row renders them", () => {
  const { container } = renderLayout();
  const header = container.querySelector("[data-panel-header]");
  assert.ok(header?.contains(container.querySelector("[data-testid=controls]")));
});

// SIG-1699: the board is the main element — up to 780px on desktop, full
// width (minus the 12px gutters) on phones; the grid gives the panel a reading
// column and the layout fills the shell.
test("the board is capped at 780px on desktop and fills a phone's width", () => {
  const { container } = renderLayout();
  const boardWrapper = container.querySelector("[data-testid=board]")?.parentElement;
  assert.ok(boardWrapper);
  assert.match(boardWrapper.className, /(^|\s)size-\[min\(calc\(100vw-24px\),46dvh\)\](\s|$)/);
  const grid = container.firstElementChild;
  assert.ok(grid);
  assert.match(grid.className, /(^|\s)max-w-\[1480px\](\s|$)/);
  assert.match(grid.className, /(^|\s)flex-1(\s|$)/);
  assert.match(grid.className, /(^|\s)lg:grid-cols-\[minmax\(0,1fr\)_420px\](\s|$)/);
  assert.match(grid.className, /(^|\s)xl:grid-cols-\[minmax\(0,1fr\)_460px\](\s|$)/);
  assert.match(grid.className, /(^|\s)2xl:grid-cols-\[minmax\(0,1fr\)_520px\](\s|$)/);
  assert.match(grid.className, /(^|\s)px-3(\s|$)/);
  // Desktop: the board column measures itself (cq units) and never scrolls.
  const column = container.querySelector("[data-board-column]");
  assert.ok(column && column.contains(boardWrapper));
  assert.match(column.className, /lg:\[container-type:size\]/);
  assert.match(grid.className, /(^|\s)lg:overflow-hidden(\s|$)/);
  // The panel is top-aligned with the board.
  assert.match(panel(container).section.className, /(^|\s)lg:self-start(\s|$)/);
});
