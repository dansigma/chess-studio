import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { renderToString } from "react-dom/server";
import { importPgn } from "@/src/chess/pgn.ts";
import { lessonFrames } from "../lesson.ts";
import { LessonStaticText } from "./LessonStaticText.tsx";

// SIG-1714: the server-rendered lesson text (what crawlers get with no JS)
// carries the title as <h1>, the author's opening prose, and every move
// in notation with its comment.
describe("LessonStaticText (SIG-1714)", () => {
  it("renders h1, opening prose, numbered SAN moves and comments to string", () => {
    const pgn = "{Opening idea.} 1. e4 {Control the center.} e5 {Answers in kind.} 2. Nf3 {Develops the knight.}";
    const frames = lessonFrames(importPgn(pgn).tree, "white");
    const html = renderToString(
      <LessonStaticText courseTitle="Sicilian Defense" chapterTitle="Open Sicilian" title="Line One" frames={frames} />,
    );
    assert.match(html, /<h1[^>]*>Line One<\/h1>/);
    assert.ok(html.includes("Sicilian Defense · Open Sicilian"), html);
    assert.ok(html.includes("Opening idea."), html);
    assert.ok(html.includes("1."), html);
    assert.ok(html.includes("e4"), html);
    assert.ok(html.includes("Control the center."), html);
    assert.ok(html.includes("e5"), html);
    assert.ok(html.includes("Answers in kind."), html);
    assert.ok(html.includes("2."), html);
    assert.ok(html.includes("Nf3"), html);
    assert.ok(html.includes("Develops the knight."), html);
  });

  // SIG-1718: sideline commentary (opponent variation included) is part of
  // the server-rendered lesson text, with continuations and nesting.
  it("renders sideline variations with their comments", () => {
    const pgn = "1. e4 e5 (1... c5 {Sicilian sideline.}) 2. Nf3 (2. Bc4 {Italian sideline.} Bc5 {Nested in the sideline.}) Nc6";
    const frames = lessonFrames(importPgn(pgn).tree, "white");
    const html = renderToString(
      <LessonStaticText courseTitle="Course" chapterTitle="Chapter" title="Sidelines" frames={frames} />,
    );
    assert.ok(html.includes("c5"), html);
    assert.ok(html.includes("Sicilian sideline."), html);
    assert.ok(html.includes("Bc4"), html);
    assert.ok(html.includes("Italian sideline."), html);
    assert.ok(html.includes("Bc5"), html);
    assert.ok(html.includes("Nested in the sideline."), html);
  });

  // SIG-1758: the static lesson text localizes piece letters only when a
  // pt-BR locale is passed (LessonView does); the default keeps English SAN
  // and the frames' stored SAN is never rewritten.
  it("renders Portuguese piece letters in pt-BR and keeps stored SAN", () => {
    const pgn = "1. e4 e5 (1... c5) 2. Nf3 {Develops.} Nc6 3. Bb5 a6 4. O-O";
    const frames = lessonFrames(importPgn(pgn).tree, "white");
    const before = frames.map((frame) => frame.san);
    const pt = renderToString(
      <LessonStaticText courseTitle="Course" chapterTitle="Chapter" title="PT" frames={frames} locale="pt-br" />,
    );
    assert.ok(pt.includes("Cf3"), pt);
    assert.ok(pt.includes("Cc6"), pt);
    assert.ok(pt.includes("Bb5"), pt);
    assert.ok(pt.includes("O-O"), pt);
    assert.ok(!pt.includes("Nf3"), pt);
    const en = renderToString(
      <LessonStaticText courseTitle="Course" chapterTitle="Chapter" title="PT" frames={frames} locale="en" />,
    );
    assert.ok(en.includes("Nf3"), en);
    assert.deepEqual(frames.map((frame) => frame.san), before);
  });

  it("renders only the title when the line has no moves or comments", () => {
    const frames = lessonFrames(importPgn("").tree, "white");
    const html = renderToString(
      <LessonStaticText courseTitle="Course" chapterTitle="Chapter" title="Empty line" frames={frames} />,
    );
    assert.match(html, /<h1[^>]*>Empty line<\/h1>/);
  });
});
