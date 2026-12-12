// SIG-1387: below `lg` the study panel caps its height, its body scrolls and
// the action row (the `footer` slot) stays outside that scroll area. Phones
// also start with the chapter video collapsed.
import assert from "node:assert/strict";
import { after, afterEach, beforeEach, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render } from "@testing-library/react";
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

const { StudyLayout, VIDEO_COLLAPSED_KEY, STUDY_PANEL_WIDTH_KEY, STUDY_PANEL_DEFAULT_WIDTH } =
  await import("./StudyLayout.tsx");
const { BOARD_SIZE_KEY } = await import("./lesson-display.ts");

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

// SIG-1720: the pinned wrapper caps and clips (flex column) instead of
// scrolling, so the pinned root scrolls only its comments area and a
// guidance line outside that area is never clipped behind the strip.
test("the pinned wrapper is a capped flex column that clips instead of scrolling", () => {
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
  const pinned = container.querySelector("[data-testid=pinned]");
  assert.ok(pinned);
  const wrapper = pinned.parentElement;
  assert.ok(wrapper);
  assert.match(wrapper.className, /(^|\s)flex(\s|$)/);
  assert.match(wrapper.className, /(^|\s)flex-col(\s|$)/);
  assert.match(wrapper.className, /(^|\s)overflow-hidden(\s|$)/);
  assert.match(wrapper.className, /(^|\s)max-h-\[22dvh\](\s|$)/);
  assert.match(wrapper.className, /(^|\s)lg:max-h-\[40dvh\](\s|$)/);
  assert.equal(wrapper.className.includes("overflow-y-auto"), false);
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
  assert.match(boardWrapper.className, /(^|\s)lg:size-\[min\(100cqw,calc\(100cqh-3rem\),var\(--study-board-size,780px\)\)\](\s|$)/);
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
  assert.match(boardWrapper.className, /(^|\s)lg:size-\[min\(100cqw,100cqh,var\(--study-board-size,780px\)\)\](\s|$)/);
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
  // SIG-1704: the panel track is the `--study-panel-w` variable (420px default
  // at this viewport) instead of the old fixed `xl`/`2xl` widths.
  assert.match(grid.className, /(^|\s)lg:grid-cols-\[minmax\(0,1fr\)_auto_min\(var\(--study-panel-w,420px\),45vw\)\](\s|$)/);
  assert.equal(grid.className.includes("xl:grid-cols"), false);
  assert.equal(grid.className.includes("2xl:grid-cols"), false);
  assert.equal((grid as HTMLElement).style.getPropertyValue("--study-panel-w"), "420px");
  assert.match(grid.className, /(^|\s)px-3(\s|$)/);
  // Desktop: the board column measures itself (cq units) and never scrolls.
  const column = container.querySelector("[data-board-column]");
  assert.ok(column && column.contains(boardWrapper));
  assert.match(column.className, /lg:\[container-type:size\]/);
  assert.match(grid.className, /(^|\s)lg:overflow-hidden(\s|$)/);
  // The panel is top-aligned with the board.
  assert.match(panel(container).section.className, /(^|\s)lg:self-start(\s|$)/);
});

// SIG-1704: the divider between the board and the panel.
function separator(container: HTMLElement) {
  const handle = container.querySelector('[role="separator"]');
  assert.ok(handle, "the resize separator renders");
  return handle as HTMLElement;
}

test("the divider is a labelled separator between the board and the panel, hidden below lg", () => {
  const { container } = renderLayout();
  const handle = separator(container);
  assert.equal(handle.getAttribute("aria-label"), "Redimensionar painel da lição");
  assert.equal(handle.getAttribute("aria-orientation"), "vertical");
  assert.equal(handle.getAttribute("aria-valuemin"), "340");
  assert.equal(handle.getAttribute("aria-valuemax"), "620");
  // The wrapper (the grid item) only shows on desktop.
  const wrapper = handle.parentElement;
  assert.ok(wrapper);
  assert.match(wrapper.className, /(^|\s)hidden(\s|$)/);
  assert.match(wrapper.className, /(^|\s)lg:flex(\s|$)/);
  // Board column, wrapper, panel section — in that order.
  const boardColumn = container.querySelector("[data-board-column]");
  const { section } = panel(container);
  assert.ok(boardColumn);
  assert.equal(boardColumn.compareDocumentPosition(wrapper) & 4, 4);
  assert.equal(wrapper.compareDocumentPosition(section) & 4, 4);
});

test("a stored panel width is applied on mount", () => {
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "500");
  const { container } = renderLayout();
  assert.equal(separator(container).getAttribute("aria-valuenow"), "500");
  const grid = container.firstElementChild as HTMLElement;
  assert.equal(grid.style.getPropertyValue("--study-panel-w"), "500px");
  assert.match(grid.className, /var\(--study-panel-w,420px\)/);
});

test("a stored panel width is clamped to 340–620px", () => {
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "9999");
  const wide = renderLayout();
  assert.equal(separator(wide.container).getAttribute("aria-valuenow"), "620");
  cleanup();
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "10");
  const narrow = renderLayout();
  assert.equal(separator(narrow.container).getAttribute("aria-valuenow"), "340");
});

test("an absent or unparsable stored width falls back to the default", () => {
  const absent = renderLayout();
  assert.equal(separator(absent.container).getAttribute("aria-valuenow"), String(STUDY_PANEL_DEFAULT_WIDTH));
  cleanup();
  window.localStorage.setItem(STUDY_PANEL_WIDTH_KEY, "not-a-number");
  const broken = renderLayout();
  assert.equal(separator(broken.container).getAttribute("aria-valuenow"), String(STUDY_PANEL_DEFAULT_WIDTH));
});

test("storage that throws on read falls back to the default", () => {
  const realStorage = window.localStorage;
  Object.defineProperty(window, "localStorage", {
    configurable: true,
    value: {
      getItem: () => {
        throw new Error("storage unavailable");
      },
      setItem: () => {},
      removeItem: () => {},
      clear: () => {},
      key: () => null,
      length: 0,
    },
  });
  try {
    const { container } = renderLayout();
    assert.equal(separator(container).getAttribute("aria-valuenow"), String(STUDY_PANEL_DEFAULT_WIDTH));
  } finally {
    Object.defineProperty(window, "localStorage", { configurable: true, writable: true, value: realStorage });
  }
});

test("arrow keys resize in 16px steps, persist, and a double-click resets and clears storage", () => {
  const { container } = renderLayout();
  const handle = separator(container);
  // The panel is on the right: ArrowLeft moves the divider left and widens it.
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  assert.equal(handle.getAttribute("aria-valuenow"), String(STUDY_PANEL_DEFAULT_WIDTH + 16));
  assert.equal(window.localStorage.getItem(STUDY_PANEL_WIDTH_KEY), String(STUDY_PANEL_DEFAULT_WIDTH + 16));
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  assert.equal(handle.getAttribute("aria-valuenow"), String(STUDY_PANEL_DEFAULT_WIDTH));
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  fireEvent.doubleClick(handle);
  assert.equal(handle.getAttribute("aria-valuenow"), String(STUDY_PANEL_DEFAULT_WIDTH));
  assert.equal(window.localStorage.getItem(STUDY_PANEL_WIDTH_KEY), null);
});

// SIG-1799: the preferred board size caps the board through the CSS variable
// (automatic = no variable, so the 780px fallback in the `lg:size-[min(...)]`
// class applies); the phone size class is untouched by the preference.
test("a stored board size sets --study-board-size; automatic leaves it unset", () => {
  const automatic = renderLayout();
  const autoGrid = automatic.container.firstElementChild as HTMLElement;
  assert.equal(autoGrid.style.getPropertyValue("--study-board-size"), "");
  const autoBoard = automatic.container.querySelector("[data-study-board]");
  assert.equal(autoBoard?.getAttribute("data-board-size"), "auto");
  cleanup();

  window.localStorage.setItem(BOARD_SIZE_KEY, "560");
  const manual = renderLayout();
  const grid = manual.container.firstElementChild as HTMLElement;
  assert.equal(grid.style.getPropertyValue("--study-board-size"), "560px");
  const board = manual.container.querySelector("[data-study-board]");
  assert.equal(board?.getAttribute("data-board-size"), "560");
  assert.match(board?.className ?? "", /var\(--study-board-size,780px\)/);
  // Phones keep the stacked size regardless of the desktop preference.
  assert.match(board?.className ?? "", /(^|\s)size-\[min\(calc\(100vw-24px\),46dvh\)\](\s|$)/);
});

test("an invalid stored board size falls back to automatic; out-of-range clamps", () => {
  window.localStorage.setItem(BOARD_SIZE_KEY, "not-a-size");
  const broken = renderLayout();
  assert.equal((broken.container.firstElementChild as HTMLElement).style.getPropertyValue("--study-board-size"), "");
  cleanup();
  window.localStorage.setItem(BOARD_SIZE_KEY, "9999");
  const wide = renderLayout();
  assert.equal((wide.container.firstElementChild as HTMLElement).style.getPropertyValue("--study-board-size"), "780px");
});

// SIG-1799 seam, wired by SIG-1787: the sidebar slot adds its column only
// from `xl` (below that a 220px column would squeeze the board, so narrow
// windows use the drawer); without it the two-column track is unchanged.
test("the sidebar slot renders a third xl column only when present and expanded", () => {
  const collapsed = render(
    <StudyLayout
      locale="en"
      board={<div data-testid="board" />}
      sidebar={<p data-testid="sidebar">Chapters</p>}
      sidebarCollapsed
      videoUrl={undefined}
      videoTitle="Chapter"
    >
      <p>Body</p>
    </StudyLayout>,
  );
  assert.equal(collapsed.container.querySelector("[data-testid=sidebar]"), null);
  assert.match((collapsed.container.firstElementChild as HTMLElement).className, /lg:grid-cols-\[minmax\(0,1fr\)_auto_min\(var\(--study-panel-w,420px\),45vw\)\]/);
  cleanup();

  const expanded = render(
    <StudyLayout
      locale="en"
      board={<div data-testid="board" />}
      sidebar={<p data-testid="sidebar">Chapters</p>}
      videoUrl={undefined}
      videoTitle="Chapter"
    >
      <p>Body</p>
    </StudyLayout>,
  );
  assert.ok(expanded.container.querySelector("[data-testid=sidebar]"), "the sidebar renders");
  const gridClass = (expanded.container.firstElementChild as HTMLElement).className;
  assert.match(gridClass, /xl:grid-cols-\[minmax\(0,220px\)_minmax\(0,1fr\)_auto_min\(var\(--study-panel-w,420px\),45vw\)\]/);
  // Below `xl` the plain lg two-column track still applies.
  assert.match(gridClass, /lg:grid-cols-\[minmax\(0,1fr\)_auto_min\(var\(--study-panel-w,420px\),45vw\)\]/);
  const sidebarWrapper = expanded.container.querySelector("[data-testid=sidebar]")?.parentElement;
  assert.ok(sidebarWrapper);
  assert.match(sidebarWrapper.className, /(^|\s)hidden(\s|$)/);
  assert.match(sidebarWrapper.className, /(^|\s)xl:block(\s|$)/);
  assert.equal(/(^|\s)lg:block(\s|$)/.test(sidebarWrapper.className), false);
});
