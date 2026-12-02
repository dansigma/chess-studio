import assert from "node:assert/strict";
import { after, afterEach, before, test } from "node:test";
import { setupDom, teardownDom } from "../test-utils/dom.ts";
import { cleanup, render } from "@testing-library/react";
import { studyCta } from "./study-cta.ts";
import { variationMetadata } from "./variation-types.ts";
import type { Course, CourseChapter } from "./types.ts";

before(() => setupDom());
after(() => teardownDom());
afterEach(() => cleanup());

const { ChapterGrid } = await import("./ui/ChapterGrid.tsx");
const { ChapterDetail } = await import("./ui/ChapterDetail.tsx");
const { VariationReader } = await import("./lesson/VariationReader.tsx");

const chapters: CourseChapter[] = [
  { id: "c1", title: "One", variations: [{ id: "a", title: "A", pgn: "" }] },
  { id: "c2", title: "Two", variations: [{ id: "b", title: "B", pgn: "", priority: true }] },
  {
    id: "c3", title: "Three",
    variations: [
      { id: "c", title: "C", pgn: "" },
      { id: "d", title: "D", pgn: "", priority: true },
      { id: "r", title: "R", pgn: "", kind: "informational" },
    ],
  },
];
const course = { id: "x", slug: "x", title: "X", chapters } as unknown as Course;

test("filtered grid keeps chapter numbers and links of the unfiltered list", () => {
  const { container } = render(
    <ChapterGrid course={course} chapters={chapters} progress={{}} locale="en" filter="priority" />,
  );
  const links = [...container.querySelectorAll("a[data-chapter-open]")];
  assert.deepEqual(links.map((link) => link.getAttribute("href")), [
    "/courses/x?capitulo=2&linhas=priority",
    "/courses/x?capitulo=3&linhas=priority",
  ]);
  assert.match(links[0].textContent ?? "", /Chapter 2/);
  assert.match(links[1].textContent ?? "", /Chapter 3/);
});

test("filtered chapter detail numbers lines by their position in the chapter", () => {
  const { container } = render(
    <ChapterDetail course={course} chapter={chapters[2]} number={3} progress={{}} locale="en" filter="priority" />,
  );
  assert.match(container.querySelector("ul")?.textContent ?? "", /^2/);
});

test("informational lines drop priority and quickstart on save", () => {
  assert.deepEqual(
    variationMetadata({ kind: "informational", priority: true, quickstart: true }),
    { kind: "informational" },
  );
  assert.deepEqual(variationMetadata({ kind: "trainable", priority: true }), { kind: "trainable", priority: true });
});

test("study CTA reads progress over all lines but targets the filter, never informational", () => {
  const progress = { a: { step: 2, learned: false } };
  assert.deepEqual(studyCta(course, progress, true, "priority"), { kind: "line", lineId: "b", hasProgress: true });
  assert.deepEqual(studyCta(course, {}, true, "all"), { kind: "line", lineId: "a", hasProgress: false });
  assert.deepEqual(studyCta(course, {}, true, "quickstart"), { kind: "empty" });
  const onlyInfo = { chapters: [{ ...chapters[2], variations: [chapters[2].variations[2]] }] };
  assert.deepEqual(studyCta(onlyInfo, {}, true, "all"), { kind: "none" });
});

test("VariationReader survives empty frames", () => {
  const { container } = render(
    <VariationReader id="r" title="R" courseTitle="X" courseHref="/courses/x" color="white" frames={[]} locale="en" videoTitle="v" />,
  );
  assert.ok(container.querySelector("h1"));
});
