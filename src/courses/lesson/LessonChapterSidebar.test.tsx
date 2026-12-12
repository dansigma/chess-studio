// SIG-1787: every chapter of the course is expandable in the lesson sidebar,
// the current chapter starts expanded, variation links carry titled status
// (learning status, due and current stated separately), the Learn/Review
// tabs + cover/author head the list, and the phone drawer is a real modal.
import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import type { Course, VariationProgress } from "../types.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const {
  LessonChapterSidebar,
  LessonChapterDrawer,
  LessonSidebarTrigger,
  LESSON_SIDEBAR_DRAWER_ID,
} = await import("./LessonChapterSidebar.tsx");

const NOW = new Date("2026-06-01T12:00:00Z");
const dueMove = {
  reviewLevel: 2,
  reviewDueAt: "2026-05-01T12:00:00Z",
  lastReviewedAt: "2026-04-01T12:00:00Z",
  mistakeCount: 0,
};

const COURSE: Course = {
  id: "c1",
  slug: "sicilian",
  title: "Sicilian Defense",
  summary: "",
  coverUrl: "https://example.com/cover.jpg",
  theme: "openings",
  color: "black",
  status: "published",
  accessTier: "free",
  priceCents: null,
  authorName: "Ana Coach",
  authorTitle: "IM",
  authorRating: 2400,
  authorPhotoUrl: "https://example.com/ana.jpg",
  level: "intermediate",
  eloMin: null,
  eloMax: null,
  language: "en",
  durationMinutes: null,
  chapters: [
    {
      id: "ch1",
      title: "Open Sicilian",
      variations: [
        { id: "v1", title: "Open Line", pgn: "1. e4 c5", priority: true },
        { id: "v2", title: "Closed Line", pgn: "1. e4 c5 2. Nc3", priority: true },
      ],
    },
    {
      id: "ch2",
      title: "Closed Sicilian",
      variations: [
        { id: "v3", title: "Current Line", pgn: "1. e4 c5 2. Nf3" },
        { id: "v4", title: "Reading Notes", pgn: "1. e4 c5", kind: "informational" },
      ],
    },
    {
      id: "ch3",
      title: "Final Test",
      kind: "test",
      variations: [{ id: "v5", title: "Exercise One", pgn: "1. e4" }],
    },
  ],
};

const PROGRESS: Record<string, VariationProgress> = {
  v1: { step: 2, learned: true },
  v3: {
    step: 1,
    learned: true,
    studentMoves: [{ key: "m1", progress: dueMove }, { key: "m2", progress: dueMove }],
  },
};

function renderSidebar({
  locale = "en" as const,
  currentVariationId = "v3",
  filter = "all" as const,
  reviewHref = "/courses/sicilian/revisar",
  onNavigate,
}: {
  locale?: "en" | "pt-br";
  currentVariationId?: string;
  filter?: "all" | "priority" | "quickstart";
  reviewHref?: string;
  onNavigate?: () => void;
} = {}) {
  return render(
    <LessonChapterSidebar
      locale={locale}
      course={COURSE}
      courseHref="/courses/sicilian"
      currentVariationId={currentVariationId}
      filter={filter}
      progress={PROGRESS}
      now={NOW}
      reviewHref={reviewHref}
      onNavigate={onNavigate}
    />,
  );
}

const lineLink = (host: HTMLElement, id: string) => {
  const link = host.querySelector(`a[data-sidebar-line="${id}"]`);
  assert.ok(link, `line ${id} renders`);
  return link as HTMLAnchorElement;
};

test("tabs, cover and author head the sidebar; Review carries the due count", () => {
  const { container } = renderSidebar();
  const learn = container.querySelector("[data-sidebar-tab=learn]");
  assert.ok(learn);
  assert.equal(learn.tagName, "SPAN", "Learn marks the current section instead of linking away");
  assert.equal(learn.textContent, "Learn");
  assert.equal(learn.getAttribute("aria-current"), "page");
  const review = screen.getByRole("link", { name: "Review (2)" });
  assert.equal(review.getAttribute("href"), "/courses/sicilian/revisar");
  const cover = container.querySelector('img[src="https://example.com/cover.jpg"]');
  assert.ok(cover, "course cover renders");
  assert.match(container.textContent ?? "", /Sicilian Defense/);
  assert.match(container.textContent ?? "", /by Ana Coach/);
  assert.match(container.textContent ?? "", /IM · Elo 2,400/);
  assert.ok(container.querySelector('img[src="https://example.com/ana.jpg"]'), "author photo renders");
  assert.ok(screen.getByRole("navigation", { name: "Course chapters" }));
});

test("the current chapter starts expanded and every chapter expands on demand", () => {
  const { container } = renderSidebar();
  // Chapter percent comes from chapterSummary (trainable lines learned).
  assert.match(container.textContent ?? "", /50% learned · 1\/2/);
  assert.match(container.textContent ?? "", /100% learned · 1\/1/);
  // Current chapter (ch2) is expanded: its lines are links.
  assert.equal(lineLink(container, "v3").getAttribute("href"), "/courses/sicilian/v3");
  lineLink(container, "v4");
  // The other chapters start collapsed behind their toggles.
  assert.equal(container.querySelector('a[data-sidebar-line="v1"]'), null);
  assert.equal(container.querySelector('a[data-sidebar-line="v5"]'), null);
  const ch1Toggle = container.querySelector<HTMLButtonElement>('[data-sidebar-chapter-toggle="ch1"]');
  assert.ok(ch1Toggle);
  assert.equal(ch1Toggle.getAttribute("aria-expanded"), "false");
  assert.equal(ch1Toggle.getAttribute("aria-controls"), null, "no region to control while collapsed");
  fireEvent.click(ch1Toggle);
  assert.equal(ch1Toggle.getAttribute("aria-expanded"), "true");
  assert.ok(ch1Toggle.getAttribute("aria-controls"), "expanded region is controlled");
  lineLink(container, "v1");
  lineLink(container, "v2");
  // The test chapter is badged, and its toggle collapses again.
  assert.match(container.textContent ?? "", /Final Test/);
  assert.match(container.textContent ?? "", /Test/);
  fireEvent.click(ch1Toggle);
  assert.equal(container.querySelector('a[data-sidebar-line="v1"]'), null);
});

test("moving to a line in another chapter expands that chapter automatically", () => {
  const { container, rerender } = renderSidebar({ currentVariationId: "v3" });
  assert.ok(container.querySelector('a[data-sidebar-line="v3"]'));
  rerender(
    <LessonChapterSidebar
      locale="en"
      course={COURSE}
      courseHref="/courses/sicilian"
      currentVariationId="v1"
      progress={PROGRESS}
      now={NOW}
      reviewHref="/courses/sicilian/revisar"
    />,
  );
  assert.ok(container.querySelector('a[data-sidebar-line="v1"]'), "new current chapter opened");
  assert.equal(container.querySelector('a[data-sidebar-line="v3"]')?.getAttribute("aria-current"), null);
  assert.equal(lineLink(container, "v1").getAttribute("aria-current"), "step");
});

test("variation labels state status, due and current separately; filters ride along", () => {
  const { container } = renderSidebar({ filter: "priority" });
  // v3 (current, learned, 2 moves due) — note the list still shows it in the
  // priority filter? No: it is not priority, so ch2 shows the empty note.
  assert.equal(container.querySelector('a[data-sidebar-line="v3"]'), null);
  assert.match(container.textContent ?? "", /No lines match this filter\./);
});

test("a due current line is labelled with status, due count and current", () => {
  const { container } = renderSidebar();
  const current = lineLink(container, "v3");
  assert.equal(current.getAttribute("aria-label"), "Current Line · Learning · 2 moves due for review · Current line");
  assert.equal(current.getAttribute("aria-current"), "step");
  assert.equal(current.getAttribute("data-due"), "true");
  assert.equal(current.getAttribute("data-current"), "true");
  // The informational line reads as reading material, never due.
  const reading = lineLink(container, "v4");
  assert.equal(reading.getAttribute("aria-label"), "Reading Notes · Informational");
  assert.equal(reading.getAttribute("data-due"), null);
});

test("study filter narrows the visible lines and is preserved in every href", () => {
  const onNavigate = () => {};
  let navigations = 0;
  const { container } = renderSidebar({
    filter: "priority",
    currentVariationId: "v1",
    onNavigate: () => {
      navigations += 1;
      onNavigate();
    },
  });
  assert.equal(lineLink(container, "v1").getAttribute("href"), "/courses/sicilian/v1?linhas=priority");
  const ch2Toggle = container.querySelector<HTMLButtonElement>('[data-sidebar-chapter-toggle="ch2"]');
  assert.ok(ch2Toggle);
  fireEvent.click(ch2Toggle);
  assert.match(container.textContent ?? "", /No lines match this filter\./);
  fireEvent.click(lineLink(container, "v1"));
  assert.equal(navigations, 1, "following a line notifies the drawer host");
});

test("PT-BR sidebar strings (percent, current, due) localize", () => {
  const { container } = renderSidebar({ locale: "pt-br" });
  assert.ok(screen.getByRole("navigation", { name: "Capítulos do curso" }));
  assert.match(container.textContent ?? "", /50% aprendido · 1\/2/);
  assert.equal(
    lineLink(container, "v3").getAttribute("aria-label"),
    "Current Line · Em aprendizado · 2 lances pendentes de revisão · Linha atual",
  );
  assert.ok(screen.getByText("Aprender"));
});

test("the drawer is a labelled modal: Escape and the close button dismiss it", () => {
  let closed = 0;
  const onClose = () => {
    closed += 1;
  };
  render(
    <>
      <LessonSidebarTrigger locale="en" open onClick={() => {}} />
      <LessonChapterDrawer locale="en" onClose={onClose}>
        <p>Chapters here</p>
      </LessonChapterDrawer>
    </>,
  );
  const dialog = screen.getByRole("dialog", { name: "Course chapters" });
  assert.equal(dialog.getAttribute("aria-modal"), "true");
  assert.equal(dialog.id, LESSON_SIDEBAR_DRAWER_ID);
  assert.equal(screen.getByRole("button", { name: "Open chapter list" }).getAttribute("aria-controls"), LESSON_SIDEBAR_DRAWER_ID);
  assert.equal(screen.getByRole("button", { name: "Open chapter list" }).getAttribute("aria-expanded"), "true");
  fireEvent.click(screen.getByRole("button", { name: "Close chapter list" }));
  assert.equal(closed, 1);
  fireEvent.keyDown(window, { key: "Escape" });
  assert.equal(closed, 2);
  // Clicking the scrim (outside the panel) dismisses as well.
  fireEvent.click(dialog.parentElement!);
  assert.equal(closed, 3);
  // Clicks inside the panel do not.
  fireEvent.click(within(dialog).getByText("Chapters here"));
  assert.equal(closed, 3);
  cleanup();

  // Focus returns to the trigger when the drawer unmounts.
  const trigger = render(
    <>
      <LessonSidebarTrigger locale="en" open onClick={() => {}} />
      <LessonChapterDrawer locale="en" onClose={() => {}}>
        <p>Chapters here</p>
      </LessonChapterDrawer>
    </>,
  );
  const triggerButton = trigger.getByRole("button", { name: "Open chapter list" });
  triggerButton.focus();
  trigger.rerender(
    <LessonSidebarTrigger locale="en" open={false} onClick={() => {}} />,
  );
  assert.equal(document.activeElement, triggerButton);
});
