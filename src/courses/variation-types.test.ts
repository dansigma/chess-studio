import assert from "node:assert/strict";
import { test } from "node:test";
import { outlineChapters, toCatalogCourse } from "./catalog.ts";
import { DEFAULT_CATALOG_FIELDS } from "./catalog-fields.ts";
import { nextLineHref } from "./next-line.ts";
import { courseProgressSummary } from "./progress-summary.ts";
import { dueQueue } from "./review-queue.ts";
import type { Course } from "./types.ts";
import { studyScope, withStudyFilter } from "./variation-types.ts";

const chapters = outlineChapters([{
  id: "chapter",
  title: "Chapter",
  variations: [
    { id: "legacy", title: "Legacy" },
    { id: "reader", title: "Reader", kind: "informational" },
    { id: "priority", title: "Priority", priority: true },
    { id: "quickstart", title: "Quickstart", priority: true, quickstart: true },
  ],
}]);

const course: Course = {
  ...DEFAULT_CATALOG_FIELDS,
  id: "course", slug: "course", title: "Course", summary: "",
  theme: "openings", color: "white", accessTier: "free", priceCents: null, status: "published",
  chapters,
};

test("outlines preserve study metadata and count legacy lines as trainable", () => {
  assert.deepEqual(chapters[0].variations[1], { id: "reader", title: "Reader", pgn: "", kind: "informational" });
  assert.equal(chapters[0].variations[3].quickstart, true);
  assert.equal(toCatalogCourse(course).moveCount, 3);
});

test("reader progress never counts towards completion or review, even when saved before a kind change", () => {
  const due = { step: 2, learned: true, reviewDueAt: "2026-01-01T00:00:00Z" };
  const progress = { reader: due, legacy: due, priority: due, quickstart: due };
  const now = new Date("2026-02-01");
  const summary = courseProgressSummary(course, progress, now);
  assert.deepEqual([summary.learned, summary.total, summary.complete, summary.due], [3, 3, true, 3]);
  assert.deepEqual(dueQueue(studyScope(course, "priority"), progress, now).map(({ variation }) => variation.id), ["priority", "quickstart"]);
  assert.deepEqual(dueQueue(studyScope(course, "quickstart"), progress, now).map(({ variation }) => variation.id), ["quickstart"]);
  assert.equal(nextLineHref(course, "legacy"), "/courses/course/priority");
  assert.equal(nextLineHref(course, "legacy", undefined, "quickstart"), "/courses/course/quickstart?linhas=quickstart");
  assert.equal(withStudyFilter("/courses/course/revisar?capitulo=1", "priority"), "/courses/course/revisar?capitulo=1&linhas=priority");
});
