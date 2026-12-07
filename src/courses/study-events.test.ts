import assert from "node:assert/strict";
import { describe, it, mock } from "node:test";
import {
  STUDY_EVENT_MAX_MISTAKES,
  clampStudyEventMistakes,
  recordStudyEvents,
  studyEventRows,
  type StudyEventRow,
} from "./study-events.ts";

const USER_ID = "11111111-1111-4111-8111-111111111111";
const COURSE_ID = "22222222-2222-4222-8222-222222222222";

describe("studyEventRows", () => {
  it("builds one row per answered move, without id/created_at", () => {
    const rows = studyEventRows(USER_ID, COURSE_ID, "line-1", "train", {
      "fen-a|e2e4": 0,
      "fen-b|e7e5": 3,
    });

    assert.deepEqual(rows, [
      {
        user_id: USER_ID,
        course_id: COURSE_ID,
        variation_id: "line-1",
        move_key: "fen-a|e2e4",
        mode: "train",
        mistakes: 0,
      },
      {
        user_id: USER_ID,
        course_id: COURSE_ID,
        variation_id: "line-1",
        move_key: "fen-b|e7e5",
        mode: "train",
        mistakes: 3,
      },
    ]);
    for (const row of rows) {
      assert.ok(!("id" in row));
      assert.ok(!("created_at" in row));
    }
  });

  it("keeps the mode for learn, train and review", () => {
    for (const mode of ["learn", "train", "review"] as const) {
      const rows = studyEventRows(USER_ID, COURSE_ID, "v1", mode, { key: 1 });
      assert.equal(rows.length, 1);
      assert.equal(rows[0].mode, mode);
    }
  });

  it("returns no rows for no answers", () => {
    assert.deepEqual(studyEventRows(USER_ID, COURSE_ID, "v1", "learn", {}), []);
  });

  it("clamps mistakes to the non-negative smallint range", () => {
    assert.equal(clampStudyEventMistakes(0), 0);
    assert.equal(clampStudyEventMistakes(5), 5);
    assert.equal(clampStudyEventMistakes(-1), 0);
    assert.equal(clampStudyEventMistakes(-32768), 0);
    assert.equal(clampStudyEventMistakes(32767), STUDY_EVENT_MAX_MISTAKES);
    assert.equal(clampStudyEventMistakes(32768), STUDY_EVENT_MAX_MISTAKES);
    assert.equal(clampStudyEventMistakes(1_000_000), STUDY_EVENT_MAX_MISTAKES);
    assert.equal(clampStudyEventMistakes(2.9), 2);
    assert.equal(clampStudyEventMistakes(Number.NaN), 0);
    assert.equal(clampStudyEventMistakes(Number.POSITIVE_INFINITY), 0);

    const rows = studyEventRows(USER_ID, COURSE_ID, "v1", "review", { a: -3, b: 99999 });
    assert.deepEqual(rows.map((row) => row.mistakes), [0, STUDY_EVENT_MAX_MISTAKES]);
  });
});

describe("recordStudyEvents", () => {
  const rows: StudyEventRow[] = [
    { user_id: USER_ID, course_id: COURSE_ID, variation_id: "v1", move_key: "a", mode: "learn", mistakes: 1 },
    { user_id: USER_ID, course_id: COURSE_ID, variation_id: "v1", move_key: "b", mode: "learn", mistakes: 0 },
  ];

  function fakeClient(insertImpl: (rows: readonly StudyEventRow[]) => Promise<{ error: { message?: string } | null }>) {
    const calls: { table: string; rows: readonly StudyEventRow[] }[] = [];
    const client = {
      from(table: string) {
        return {
          insert: (inserted: readonly StudyEventRow[]) => {
            calls.push({ table, rows: inserted });
            return insertImpl(inserted);
          },
        };
      },
    };
    return { client, calls };
  }

  it("inserts all rows in one batched insert into course_study_events", async () => {
    const { client, calls } = fakeClient(async () => ({ error: null }));

    await recordStudyEvents(client, rows);

    assert.equal(calls.length, 1);
    assert.equal(calls[0].table, "course_study_events");
    assert.deepEqual(calls[0].rows, rows);
  });

  it("does not call insert when there are no rows", async () => {
    const { client, calls } = fakeClient(async () => ({ error: null }));

    await recordStudyEvents(client, []);

    assert.equal(calls.length, 0);
  });

  it("swallows an error result (warns, never throws)", async () => {
    const warn = mock.method(console, "warn", () => {});
    try {
      const { client, calls } = fakeClient(async () => ({ error: { message: "boom" } }));

      await recordStudyEvents(client, rows);

      assert.equal(calls.length, 1);
      assert.ok(warn.mock.calls.length >= 1);
    } finally {
      warn.mock.restore();
    }
  });

  it("swallows a rejected insert (warns, never throws)", async () => {
    const warn = mock.method(console, "warn", () => {});
    try {
      const { client } = fakeClient(async () => {
        throw new Error("network down");
      });

      await recordStudyEvents(client, rows);

      assert.ok(warn.mock.calls.length >= 1);
    } finally {
      warn.mock.restore();
    }
  });
});
