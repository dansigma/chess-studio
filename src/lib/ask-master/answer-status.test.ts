import assert from "node:assert/strict";
import test from "node:test";
import { answerReplaceFrame, answerStatus, drainAnswerFrames } from "./answer-status.ts";

function collector() {
  const events: string[] = [];
  return {
    events,
    handlers: {
      onStatus: (status: "analyzing" | "checking") => events.push(`status:${status}`),
      onText: (text: string) => events.push(`text:${text}`),
      onReplace: () => events.push("replace"),
    },
  };
}

test("drains status frames, text and replace frames in order", () => {
  const { events, handlers } = collector();
  const rest = drainAnswerFrames(
    `${answerStatus.analyzing}Hello ${answerStatus.checking}${answerReplaceFrame}Final`,
    handlers,
  );
  assert.equal(rest, "");
  assert.deepEqual(events, ["status:analyzing", "text:Hello ", "status:checking", "replace", "text:Final"]);
});

test("holds a frame split across chunks until its newline arrives", () => {
  const { events, handlers } = collector();
  assert.equal(drainAnswerFrames("\0stat", handlers), "\0stat");
  assert.deepEqual(events, []);
  assert.equal(drainAnswerFrames("\0status:checking\nAnswer", handlers), "");
  assert.deepEqual(events, ["status:checking", "text:Answer"]);
});

test("reports text before a split frame and keeps the partial frame", () => {
  const { events, handlers } = collector();
  assert.equal(drainAnswerFrames("Draft\0rep", handlers), "\0rep");
  assert.deepEqual(events, ["text:Draft"]);
  assert.equal(drainAnswerFrames("\0rep" + "lace\nFinal", handlers), "");
  assert.deepEqual(events, ["text:Draft", "replace", "text:Final"]);
});

test("drops unknown frames instead of rendering them as answer text", () => {
  const { events, handlers } = collector();
  assert.equal(drainAnswerFrames("\0future-frame\nVisible", handlers), "");
  assert.deepEqual(events, ["text:Visible"]);
});
