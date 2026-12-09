import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../../test-utils/dom.ts";
import { cleanup, render, screen } from "@testing-library/react";
import type { Course, CourseChapter } from "../types.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { ChapterDetail } = await import("./ChapterDetail.tsx");

const NOW = new Date("2026-01-10T12:00:00Z");

const chapter: CourseChapter = {
  id: "ch2",
  title: "Defesa Siciliana",
  videoUrl: "https://youtu.be/dQw4w9WgXcQ",
  description: "Plano do capítulo.",
  variations: [
    { id: "a", title: "Variante Najdorf", pgn: "" },
    { id: "b", title: "Variante Dragão", pgn: "" },
  ],
};

const course = { id: "c1", slug: "caro", title: "Caro", chapters: [chapter] } as unknown as Course;

function view({
  locale = "pt-br",
  value = chapter,
}: {
  locale?: "en" | "pt-br";
  value?: CourseChapter;
} = {}) {
  return render(
    <ChapterDetail course={course} chapter={value} number={2} progress={{}} locale={locale} now={NOW} />,
  ).container;
}

test("chapter view leads with the video, the description and the video → lines track", () => {
  const c = view();
  const text = c.textContent ?? "";
  assert.match(text, /Capítulo 2/);
  assert.match(text, /Defesa Siciliana/);
  assert.match(text, /Plano do capítulo\./);
  assert.equal(c.querySelector("iframe")?.getAttribute("src"), "https://www.youtube-nocookie.com/embed/dQw4w9WgXcQ");
  assert.ok(text.indexOf("Aula em vídeo") < text.indexOf("Linhas práticas"), text);
  assert.match(text, /Aula em vídeo/);
  assert.match(text, /Linhas práticas/);
  assert.match(text, /Não aprendida/);
});

test("Todos os capítulos returns to the grid", () => {
  const c = view();
  const back = [...c.querySelectorAll("a")].find((link) => link.textContent === "Todos os capítulos");
  assert.equal(back?.getAttribute("href"), "/courses/caro");
});

test("one line card per line, in chapter order, opening the lesson", () => {
  const c = view();
  const lineLinks = [...c.querySelectorAll("ul[aria-label='Linhas práticas'] li a[data-line-open]")];
  assert.deepEqual(
    lineLinks.map((link) => link.getAttribute("href")),
    ["/courses/caro/a", "/courses/caro/b"],
  );
  const texts = lineLinks.map((link) => link.textContent ?? "");
  assert.match(texts[0], /Linha 1/);
  assert.match(texts[0], /Variante Najdorf/);
  assert.match(texts[1], /Linha 2/);
  assert.match(texts[1], /Variante Dragão/);
});

test("SIG-1702: a chapter without a video hides the track and renders no embed", () => {
  const c = view({ value: { ...chapter, videoUrl: undefined, description: undefined, hasVideo: false } });
  assert.equal(c.querySelector("iframe"), null);
  assert.equal(c.querySelector("video"), null);
  assert.equal(c.querySelector("ol[aria-label='Etapas do capítulo']"), null);
  assert.ok(!(c.textContent ?? "").includes("Aula em vídeo"));
  assert.ok(!(c.textContent ?? "").includes("Plano do capítulo."));
  // The lines themselves still render.
  assert.match(c.textContent ?? "", /Variante Najdorf/);
});

test("chapter view labels render in English too", () => {
  const text = view({ locale: "en" }).textContent ?? "";
  assert.match(text, /Chapter 2/);
  assert.match(text, /All chapters/);
  assert.match(text, /Video lesson/);
  assert.match(text, /Practice lines/);
  assert.match(text, /Not learned/);
});

// SIG-1640: a line with moves due carries its own Revisar link, limited to that line.
test("a line with due moves links to a review session limited to it, with the due count", () => {
  const moveProgress = (reviewDueAt: string) => ({ reviewLevel: 2, reviewDueAt, lastReviewedAt: null, mistakeCount: 0 });
  const progress = {
    a: {
      step: 0,
      learned: true,
      studentMoves: [
        { key: "k1", progress: moveProgress("2026-01-01T00:00:00Z") },
        { key: "k2", progress: moveProgress("2026-01-02T00:00:00Z") },
        { key: "k3", progress: moveProgress("2099-01-01T00:00:00Z") },
      ],
    },
    b: { step: 0, learned: true, studentMoves: [{ key: "k4", progress: moveProgress("2099-01-01T00:00:00Z") }] },
  };
  const c = render(
    <ChapterDetail course={course} chapter={chapter} number={2} progress={progress} locale="pt-br" now={NOW} />,
  ).container;
  const links = [...c.querySelectorAll("a[data-line-review]")];
  assert.deepEqual(
    links.map((link) => [link.textContent, link.getAttribute("href")]),
    [["Revisar 2", "/courses/caro/revisar?linha=a"]],
  );
});

test("previous and next chapter navigation keeps the filter and stops at the ends", () => {
  const nav = (number: number, filter?: "priority") => render(
    <ChapterDetail course={course} chapter={chapter} number={number} chapterCount={3} progress={{}} locale="en" now={NOW} filter={filter} />,
  ).container;
  let c = nav(2);
  assert.equal(c.querySelector("a[data-chapter-prev]")?.getAttribute("href"), "/courses/caro?capitulo=1");
  assert.equal(c.querySelector("a[data-chapter-next]")?.getAttribute("href"), "/courses/caro?capitulo=3");
  // SIG-1702: the same links also sit at the top, before the chapter heading.
  assert.equal(c.querySelectorAll("a[data-chapter-prev]").length, 2);
  assert.equal(c.querySelectorAll("a[data-chapter-next]").length, 2);
  assert.ok(c.innerHTML.indexOf("data-chapter-prev") < c.innerHTML.indexOf("<h2"), "top prev link precedes the heading");
  cleanup();
  c = nav(1);
  assert.equal(c.querySelector("a[data-chapter-prev]"), null);
  assert.ok(c.querySelector("a[data-chapter-next]"));
  cleanup();
  c = nav(3, "priority");
  assert.equal(c.querySelector("a[data-chapter-next]"), null);
  assert.equal(c.querySelector("a[data-chapter-prev]")?.getAttribute("href"), "/courses/caro?capitulo=2&linhas=priority");
});

test("chapter Learn goes to the first line with new moves and Review to the chapter session", () => {
  const due = { reviewLevel: 2, reviewDueAt: "2026-01-01T00:00:00Z", lastReviewedAt: null, mistakeCount: 0 };
  const progress = { b: { step: 0, learned: true, studentMoves: [{ key: "k", progress: due }] } };
  const c = render(
    <ChapterDetail course={course} chapter={chapter} number={2} progress={progress} newMoveCounts={{ a: 0, b: 4 }} locale="en" now={NOW} />,
  ).container;
  const learn = c.querySelector("a[data-chapter-learn]");
  assert.equal(learn?.getAttribute("href"), "/courses/caro/b");
  assert.equal(learn?.textContent, "Learn 4 new moves");
  // SIG-1702: chapter actions are secondary (h-8, h-10 below sm), never a second primary.
  assert.match(learn?.className ?? "", /bg-studio-hover-strong/);
  assert.ok(!(learn?.className ?? "").includes("bg-studio-accent-solid"));
  assert.match(learn?.className ?? "", /max-sm:h-10/);
  const review = c.querySelector("a[data-chapter-review-all]");
  assert.equal(review?.getAttribute("href"), "/courses/caro/revisar?capitulo=2");
  assert.equal(review?.textContent, "Review 1 due moves");
});

test("chapter menu pauses every line and asks before resetting", async () => {
  const { fireEvent } = await import("@testing-library/react");
  const calls: string[] = [];
  const c = render(
    <ChapterDetail
      course={course} chapter={chapter} number={2} progress={{}} locale="en" now={NOW}
      onPauseLines={async (ids, paused) => { calls.push(`pause ${ids.join(",")} ${paused}`); return null; }}
      onResetLines={async (ids) => { calls.push(`reset ${ids.join(",")}`); return null; }}
    />,
  ).container;
  fireEvent.click(screen.getByRole("button", { name: "Chapter options" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Pause chapter" }));
  fireEvent.click(screen.getByRole("menuitem", { name: "Reset chapter progress" }));
  assert.deepEqual(calls, ["pause a,b true"]);
  fireEvent.click(c.querySelector("[data-chapter-reset-confirm]")!);
  assert.deepEqual(calls, ["pause a,b true", "reset a,b"]);
});
