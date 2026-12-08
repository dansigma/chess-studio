import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";
import type { Course, VariationProgress } from "../types.ts";
import { courseProgressSummary } from "../progress-summary.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { CourseProgressHeader } = await import("./CourseProgressHeader.tsx");

const NOW = new Date("2026-01-10T12:00:00Z");
const PAST = "2026-01-09T00:00:00Z";
const FUTURE = "2026-01-20T00:00:00Z";

const course = {
  id: "c1",
  slug: "caro",
  title: "Caro",
  theme: "openings",
  color: "black",
  chapters: [
    { id: "ch1", title: "One", variations: [{ id: "a", title: "A", pgn: "" }, { id: "b", title: "B", pgn: "" }] },
    { id: "ch2", title: "Empty", variations: [] },
    { id: "ch3", title: "Two", variations: [{ id: "c", title: "C", pgn: "" }, { id: "d", title: "D", pgn: "" }] },
  ],
} as unknown as Course;

const learned = (due: string): VariationProgress => ({ step: 3, learned: true, reviewLevel: 1, reviewDueAt: due });

function view(
  progress: Record<string, VariationProgress>,
  ready = true,
  overrides: { chapterNumber?: number | null; course?: Course } = {},
) {
  return render(
    <CourseProgressHeader
      course={overrides.course ?? course}
      progress={progress}
      ready={ready}
      locale="pt-br"
      now={NOW}
      chapterNumber={overrides.chapterNumber}
    />,
  ).container;
}

test("summary: none, partial, some due, all learned", () => {
  const none = courseProgressSummary(course, {}, NOW);
  assert.deepEqual(
    [none.learned, none.total, none.due, none.nextLineId, none.complete, none.hasProgress],
    [0, 4, 0, "a", false, false],
  );

  const partial = courseProgressSummary(course, { a: learned(FUTURE), b: { step: 2, learned: false } }, NOW);
  assert.deepEqual(
    [partial.learned, partial.percent, partial.due, partial.nextLineId, partial.firstDueLineId, partial.complete, partial.hasProgress],
    [1, 25, 0, "b", null, false, true],
  );

  const due = courseProgressSummary(course, { a: learned(FUTURE), b: learned(PAST), c: learned(PAST) }, NOW);
  assert.deepEqual([due.due, due.firstDueLineId, due.nextLineId], [2, "b", "d"]);

  const all = courseProgressSummary(
    course,
    { a: learned(FUTURE), b: learned(FUTURE), c: learned(FUTURE), d: learned(FUTURE) },
    NOW,
  );
  assert.deepEqual([all.complete, all.percent, all.nextLineId, all.firstLineId], [true, 100, null, "a"]);
});

test("SIG-1685: no progress renders no panel at all; hidden while progress loads", () => {
  const empty = view({});
  assert.equal(empty.textContent, "");
  assert.equal(empty.querySelector("section"), null);
  assert.ok(!empty.textContent?.includes("Estado do aprendizado"));
  assert.ok(!empty.textContent?.includes("Planejador de estudos"));
  assert.equal(view({ a: learned(FUTURE) }, false).textContent, "");
});

test("SIG-1685: with progress, status/planner sit inside a closed Study details <details>", () => {
  const c = view({ a: learned(FUTURE) });
  const text = c.textContent ?? "";
  assert.ok(text.includes("Continuar"), text);
  assert.ok(c.querySelector('[role="progressbar"]'), "progress bar present");
  const details = c.querySelector("details");
  assert.ok(details, "status/planner wrapped in a <details>");
  assert.equal(details.hasAttribute("open"), false, "details starts collapsed");
  assert.equal(details.querySelector("summary")?.textContent, "Detalhes do estudo");
  assert.match(details.textContent ?? "", /Estado do aprendizado/);
  assert.match(details.textContent ?? "", /Planejador de estudos/);
  assert.ok(!(details.textContent ?? "").includes("Continuar"), "bar/actions stay outside the details");
});

test("partial progress with due lines: Continuar and Revisar (N)", () => {
  const c = view({ a: learned(PAST), b: learned(PAST) });
  const text = c.textContent ?? "";
  assert.ok(text.includes("2 de 4 linhas aprendidas"), text);
  assert.ok(text.includes("50%"));
  const links = [...c.querySelectorAll("a")];
  assert.deepEqual(
    links.map((l) => [l.textContent, l.getAttribute("href")]),
    [
      ["Continuar", "/courses/caro/c"],
      ["Revisar (2)", "/courses/caro/revisar"],
    ],
  );
  assert.ok(!text.includes("Nenhuma revisão pendente"));
});

test("no lines due: Revisar hidden and message shown", () => {
  const text = view({ a: learned(FUTURE) }).textContent ?? "";
  assert.ok(text.includes("Nenhuma revisão pendente"));
  assert.ok(!text.includes("Revisar ("));
});

test("complete course: Revisar curso and Curso concluído", () => {
  const c = view({ a: learned(FUTURE), b: learned(FUTURE), c: learned(FUTURE), d: learned(FUTURE) });
  assert.ok((c.textContent ?? "").includes("Curso concluído"));
  const link = c.querySelector("a");
  assert.equal(link?.textContent, "Revisar curso");
  assert.equal(link?.getAttribute("href"), "/courses/caro/revisar");
  assert.ok(!(c.textContent ?? "").includes("Continuar"));
});

test("SIG-1702: compact bar shows cover fallback, title, breadcrumb and the panel surface, sticky on desktop", () => {
  const c = view({ a: learned(FUTURE) }, true, { chapterNumber: 2 });
  const text = c.textContent ?? "";
  assert.ok(text.includes("Caro"), text);
  assert.ok(text.includes("Capítulos › Cap. 2"), text);
  assert.ok(c.querySelector('[data-testid="course-cover-fallback"]'), "fallback cover without a cover image");
  const bar = c.querySelector("section");
  assert.ok(bar, "compact bar section");
  assert.match(bar.className, /bg-studio-panel/);
  assert.match(bar.className, /sm:sticky/);
  assert.ok(bar.querySelector("h1")?.textContent === "Caro", "course title is the bar heading");
});

test("SIG-1702: a real cover replaces the fallback in the compact bar", () => {
  const covered = { ...course, coverUrl: "https://example.com/cover.jpg" } as unknown as Course;
  const c = view({ a: learned(FUTURE) }, true, { course: covered });
  assert.equal(c.querySelector('[data-testid="course-cover-fallback"]'), null);
  assert.equal(c.querySelector('img[src="https://example.com/cover.jpg"]')?.getAttribute("alt"), "");
});

test("SIG-1702: a chapterNumber renders the bar before any progress (deep link)", () => {
  const c = view({}, true, { chapterNumber: 1 });
  const text = c.textContent ?? "";
  assert.ok(text.includes("0 de 4 linhas aprendidas"), text);
  assert.ok(text.includes("Capítulos › Cap. 1"), text);
  assert.equal(c.querySelector("a")?.textContent, "Continuar");
  assert.equal(c.querySelector("a")?.getAttribute("href"), "/courses/caro/a");
});

const HOUR_MS = 3_600_000;
const DAY_MS = 24 * HOUR_MS;
const offsetIso = (ms: number) => new Date(NOW.getTime() + ms).toISOString();

test("planner shows all four buckets and the weekly workload", () => {
  const text =
    view({
      a: learned(PAST),
      b: learned(offsetIso(4 * HOUR_MS)),
      c: learned(offsetIso(DAY_MS)),
      d: learned(offsetIso(3 * DAY_MS)),
    }).textContent ?? "";
  assert.ok(text.includes("Revisar (1)"), text);
  assert.match(text, /Carga baixaPróximas 4 h1.*Dias 2–31Dias 4–70/);
});

test("planner shows zero future reviews when nothing is scheduled", () => {
  const text = view({ a: learned(FUTURE) }).textContent ?? "";
  assert.match(text, /Próximas 4 h04–24 h0Dias 2–30Dias 4–70/);
});
