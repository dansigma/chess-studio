import assert from "node:assert/strict";
import test from "node:test";
import { COURSE_TAB_ABOUT, courseTab, withCourseTab } from "./course-tab-param.ts";

test("courseTab: only ?aba=sobre opens the about tab", () => {
  assert.equal(courseTab(COURSE_TAB_ABOUT), "sobre");
  for (const value of [null, undefined, "", "capitulos", "about", "SOBRE"]) {
    assert.equal(courseTab(value), "capitulos", String(value));
  }
});

test("withCourseTab: sets aba=sobre for about and drops it for the default tab", () => {
  assert.equal(withCourseTab("/courses/caro", "sobre"), "/courses/caro?aba=sobre");
  assert.equal(withCourseTab("/courses/caro?aba=sobre", "capitulos"), "/courses/caro");
  assert.equal(withCourseTab("/courses/caro?capitulo=2&aba=sobre", "capitulos"), "/courses/caro?capitulo=2");
});

test("withCourseTab: preserves chapter and study-filter params", () => {
  assert.equal(
    withCourseTab("/courses/caro?capitulo=2&linhas=priority", "sobre"),
    "/courses/caro?capitulo=2&linhas=priority&aba=sobre",
  );
  assert.equal(
    withCourseTab("/courses/caro?capitulo=2&linhas=priority&aba=sobre", "sobre"),
    "/courses/caro?capitulo=2&linhas=priority&aba=sobre",
  );
});
