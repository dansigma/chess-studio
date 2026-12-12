// SIG-1375: dueQueue orders a review session and honours the chapter filter.
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  REVIEW_SEGMENT,
  dueMoveQueue,
  dueQueue,
  orderDueMoves,
  reviewDueLabel,
  reviewHref,
} from "./review-queue.ts";
import { prepareCourseMoves, projectMoveProgress } from "./move-progress.ts";
import { dueMoves } from "./progress.ts";
import type { Course, VariationProgress } from "./types.ts";

const NOW = new Date("2026-01-10T12:00:00Z");
const DAY = 86_400_000;

const course = {
  chapters: [
    {
      id: "ch1",
      title: "Chapter one",
      variations: [
        { id: "a", title: "A", pgn: "" },
        { id: "b", title: "B", pgn: "" },
      ],
    },
    { id: "empty", title: "Empty", variations: [] },
    {
      id: "ch2",
      title: "Chapter two",
      variations: [
        { id: "c", title: "C", pgn: "" },
        { id: "d", title: "D", pgn: "" },
      ],
    },
  ],
} as unknown as Course;

function learned(overrides: Partial<VariationProgress> = {}): VariationProgress {
  return { step: 8, learned: true, reviewLevel: 2, reviewDueAt: "2026-01-01T00:00:00Z", ...overrides };
}

describe("dueQueue", () => {
  it("lists only due lines, most overdue first", () => {
    const progress = {
      a: learned({ reviewDueAt: "2026-01-05T00:00:00Z" }),
      b: learned({ reviewDueAt: "2026-02-01T00:00:00Z" }),
      c: learned({ reviewDueAt: "2026-01-08T00:00:00Z" }),
      d: learned({ reviewDueAt: "2026-01-02T00:00:00Z" }),
    };
    assert.deepEqual(
      dueQueue(course, progress, NOW).map((line) => line.variation.id),
      ["d", "a", "c"],
    );
  });

  it("keeps course order when two lines are equally overdue", () => {
    const due = "2026-01-05T00:00:00Z";
    const progress = { c: learned({ reviewDueAt: due }), a: learned({ reviewDueAt: due }) };
    assert.deepEqual(
      dueQueue(course, progress, NOW).map((line) => line.variation.id),
      ["a", "c"],
    );
  });

  it("skips new lines and learned lines that are not due yet", () => {
    const progress = {
      a: { step: 2, learned: false },
      b: learned({ reviewDueAt: "2026-02-01T00:00:00Z" }),
      c: learned({ reviewDueAt: null }),
    };
    assert.deepEqual(dueQueue(course, progress, NOW), []);
  });

  it("limits the queue to one chapter", () => {
    const progress = {
      a: learned({ reviewDueAt: "2026-01-05T00:00:00Z" }),
      c: learned({ reviewDueAt: "2026-01-02T00:00:00Z" }),
      d: learned({ reviewDueAt: "2026-01-03T00:00:00Z" }),
    };
    const queue = dueQueue(course, progress, NOW, "ch2");
    assert.deepEqual(queue.map((line) => line.variation.id), ["c", "d"]);
    assert.ok(queue.every((line) => line.chapterId === "ch2" && line.chapterTitle === "Chapter two"));
  });

  it("keeps the line title and chapter for the summary", () => {
    const queue = dueQueue(course, { a: learned() }, NOW);
    assert.equal(queue[0].variation.title, "A");
    assert.equal(queue[0].chapterTitle, "Chapter one");
    assert.equal(queue[0].dueAt, "2026-01-01T00:00:00Z");
  });
});

describe("dueMoveQueue", () => {
  // White course: line a is 1.e4 e5 2.Nf3 Nc6 (e4, Nf3); b shares 1.e4 and goes 1...c5 2.Nc3 (e4, Nc3);
  // c is an empty-PGN outline.
  const moves = {
    id: "course",
    color: "white",
    chapters: [
      {
        id: "ch1",
        title: "One",
        variations: [
          { id: "a", title: "A", pgn: "1. e4 e5 2. Nf3 Nc6 *" },
          { id: "c", title: "C", pgn: "  " },
        ],
      },
      { id: "ch2", title: "Two", variations: [{ id: "b", title: "B", pgn: "1. e4 c5 2. Nc3 *" }] },
    ],
  } as unknown as Course;
  const keys = (id: string) => prepareCourseMoves(moves, {}).lines[id];
  const [e4, nf3] = keys("a");
  const nc3 = keys("b")[1];
  const DUE = "2026-01-05T00:00:00Z";
  const FUTURE = "2026-02-01T00:00:00Z";
  const data = (dueByKey: Record<string, string>, linePauses?: Record<string, { paused: boolean; changedAt: string }>) => {
    const base = prepareCourseMoves(moves, {});
    return {
      ...base,
      linePauses,
      moves: Object.fromEntries(
        Object.entries(dueByKey).map(([key, reviewDueAt]) => [
          key,
          { reviewLevel: 2, reviewDueAt, lastReviewedAt: "2026-01-01T00:00:00Z", mistakeCount: 0 },
        ]),
      ),
    };
  };
  const view = (value: ReturnType<typeof data>) => projectMoveProgress({}, value, "course");

  it("asks every due move once, in course order, from the position before it", () => {
    const queue = dueMoveQueue(moves, view(data({ [e4]: DUE, [nf3]: DUE, [nc3]: DUE })), NOW);
    assert.deepEqual(queue.map((move) => [move.variationId, move.step]), [["a", 0], ["a", 2], ["b", 2]]);
    assert.deepEqual(queue.map((move) => move.order), [0, 1, 2]);
    // e4 is shared by a and b and is asked only from the first line.
    assert.equal(queue.filter((move) => move.key === e4).length, 1);
    assert.equal(queue[1].frames[queue[1].step].move?.san, "Nf3");
  });

  it("skips moves that are not due and keeps the scope", () => {
    const progress = view(data({ [e4]: FUTURE, [nf3]: DUE, [nc3]: DUE }));
    assert.deepEqual(dueMoveQueue(moves, progress, NOW).map((move) => move.key), [nf3, nc3]);
    assert.deepEqual(dueMoveQueue(moves, progress, NOW, { chapterId: "ch2" }).map((move) => move.key), [nc3]);
    assert.deepEqual(dueMoveQueue(moves, progress, NOW, { variationId: "a" }).map((move) => move.key), [nf3]);
  });

  it("SIG-1757: a shared move is asked from the learned line, not a never-opened earlier one", () => {
    // Only b's moves (e4 shared, Nc3) have records: b is learned, a is not.
    const progress = view(data({ [e4]: DUE, [nc3]: DUE }));
    assert.deepEqual(dueMoveQueue(moves, progress, NOW).map((move) => move.variationId), ["b", "b"]);
    assert.deepEqual(dueMoveQueue(moves, progress, NOW, { chapterId: "ch1" }), []);
    assert.deepEqual(dueMoveQueue(moves, progress, NOW, { chapterId: "ch2" }).map((move) => move.key), [e4, nc3]);
  });

  it("SIG-1794: a position scope keeps only due moves reachable from that position", () => {
    const progress = view(data({ [e4]: DUE, [nf3]: DUE, [nc3]: DUE }));
    const afterE4 = nf3.slice(0, nf3.lastIndexOf(":"));
    // From the after-1.e4-e5 position only the Nf3 branch is reachable; the
    // Nc3 move belongs to the sibling 1...c5 position.
    assert.deepEqual(
      dueMoveQueue(moves, progress, NOW, { positionFenKey: afterE4 }).map((move) => move.key),
      [nf3],
    );
    const start = e4.slice(0, e4.lastIndexOf(":"));
    assert.deepEqual(
      dueMoveQueue(moves, progress, NOW, { positionFenKey: start }).map((move) => move.key),
      [e4, nf3, nc3],
    );
    assert.deepEqual(
      dueMoveQueue(moves, progress, NOW, { positionFenKey: "8/8/8/8/8/8/8/8 w - -" }),
      [],
    );
  });

  it("position reviews exclude Test lines without changing ordinary reviews", () => {
    const mixed = { ...moves, chapters: [moves.chapters[0], { ...moves.chapters[1], kind: "test" as const }] };
    const progress = view(data({ [e4]: DUE, [nf3]: DUE, [nc3]: DUE }));
    const positionFenKey = e4.slice(0, e4.lastIndexOf(":"));
    assert.deepEqual(dueMoveQueue(mixed, progress, NOW, { positionFenKey }).map(m => m.key), [e4, nf3]);
    assert.deepEqual(dueMoveQueue(mixed, progress, NOW).map(m => m.key), [e4, nf3, nc3]);
  });

  it("a line session keeps a move that an earlier line also has", () => {
    const progress = view(data({ [e4]: DUE, [nc3]: DUE }));
    assert.deepEqual(dueMoveQueue(moves, progress, NOW, { variationId: "b" }).map((move) => move.key), [e4, nc3]);
  });

  it("leaves out paused lines and counts the same moves as dueMoves", () => {
    const paused = { a: { paused: true, changedAt: "2026-01-02T00:00:00Z" } };
    const progress = view(data({ [e4]: DUE, [nf3]: DUE, [nc3]: DUE }, paused));
    assert.deepEqual(dueMoveQueue(moves, progress, NOW).map((move) => move.key), [e4, nc3]);
    assert.equal(dueMoves(["a", "b"], progress, NOW).size, 2);
    const all = view(data({ [e4]: DUE, [nf3]: DUE, [nc3]: DUE }));
    assert.equal(dueMoveQueue(moves, all, NOW).length, dueMoves(["a", "b", "c"], all, NOW).size);
  });

  it("orders by learned order or shuffles with an injected random", () => {
    const queue = dueMoveQueue(moves, view(data({ [e4]: DUE, [nf3]: DUE, [nc3]: DUE })), NOW);
    const mixed = orderDueMoves([...queue].reverse(), "learned");
    assert.deepEqual(mixed.map((move) => move.order), [0, 1, 2]);
    const random = orderDueMoves(queue, "random", () => 0);
    assert.deepEqual(random.map((move) => move.order).sort(), [0, 1, 2]);
    assert.notDeepEqual(random.map((move) => move.order), [0, 1, 2]);
    assert.deepEqual(queue.map((move) => move.order), [0, 1, 2]);
  });
});

describe("reviewHref", () => {
  it("points at the session, with the chapter when given", () => {
    assert.equal(REVIEW_SEGMENT, "revisar");
    assert.equal(reviewHref("caro"), "/courses/caro/revisar");
    assert.equal(reviewHref("caro", 1), "/courses/caro/revisar?capitulo=2");
    assert.equal(reviewHref("caro", undefined, "line 1"), "/courses/caro/revisar?linha=line%201");
    assert.equal(reviewHref("caro", 0, "a"), "/courses/caro/revisar?capitulo=1&linha=a");
    assert.equal(
      reviewHref("caro", undefined, undefined, "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq -"),
      "/courses/caro/revisar?posicao=rnbqkbnr%2Fpppppppp%2F8%2F8%2F8%2F8%2FPPPPPPPP%2FRNBQKBNR%20w%20KQkq%20-",
    );
  });
});

describe("reviewDueLabel", () => {
  it("reads the next due time in days", () => {
    const due = new Date(NOW.getTime() + 3 * DAY).toISOString();
    assert.equal(reviewDueLabel("pt-br", due, NOW), "em 3 dias");
    assert.equal(reviewDueLabel("en", due, NOW), "in 3 days");
    assert.equal(
      reviewDueLabel("pt-br", new Date(NOW.getTime() + DAY).toISOString(), NOW),
      "em 1 dia",
    );
  });

  it("uses hours under a day", () => {
    const due = new Date(NOW.getTime() + 4 * 3_600_000).toISOString();
    assert.equal(reviewDueLabel("pt-br", due, NOW), "em 4 horas");
    assert.equal(reviewDueLabel("en", due, NOW), "in 4 hours");
  });

  it("falls back to agora for a past or missing date", () => {
    assert.equal(reviewDueLabel("pt-br", "2026-01-01T00:00:00Z", NOW), "agora");
    assert.equal(reviewDueLabel("pt-br", null, NOW), "agora");
    assert.equal(reviewDueLabel("en", null, NOW), "now");
  });
});
