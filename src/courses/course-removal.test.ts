import assert from "node:assert/strict";
import test from "node:test";
import { courseRemovalAction } from "./course-removal.ts";

test("only courses without enrollments or purchases offer permanent deletion", () => {
  for (const archived of [false, true]) {
    assert.equal(courseRemovalAction({ students: 0, purchases: 0 }, archived), "delete");
    for (const usage of [
      { students: 2, purchases: 0 },
      { students: 0, purchases: 3 },
      { students: 2, purchases: 3 },
    ]) {
      assert.equal(courseRemovalAction(usage, archived), archived ? null : "archive");
    }
  }
});
