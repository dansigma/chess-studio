// SIG-1691: the reviewed-content fingerprint is deterministic, insensitive
// to object key order, and changes when anything a reviewer sees changes.
import assert from "node:assert/strict";
import test from "node:test";
import { courseContentHash } from "./review-hash.ts";

const CHAPTERS = [{ id: "c1", title: "Basics", variations: [{ id: "v1", title: "Main", pgn: "1. d4 d5 2. Bf4" }] }];

function content(overrides: Record<string, unknown> = {}) {
  return {
    title: "London System",
    summary: "A solid opening.",
    coverUrl: "https://images.unsplash.com/photo-1",
    color: "white",
    chapters: CHAPTERS,
    ...overrides,
  };
}

test("same content hashes the same, as 64-char sha256 hex", () => {
  const hash = courseContentHash(content());
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(courseContentHash(content()), hash);
});

test("key order does not matter, at any depth", () => {
  const shuffled = {
    chapters: [
      {
        variations: [{ pgn: "1. d4 d5 2. Bf4", title: "Main", id: "v1" }],
        title: "Basics",
        id: "c1",
      },
    ],
    color: "white",
    coverUrl: "https://images.unsplash.com/photo-1",
    summary: "A solid opening.",
    title: "London System",
  };
  assert.equal(courseContentHash(shuffled), courseContentHash(content()));
});

test("DB-row shape (cover_url) hashes like the app shape (coverUrl)", () => {
  const { coverUrl, ...rest } = content();
  assert.equal(courseContentHash({ ...rest, cover_url: coverUrl }), courseContentHash(content()));
});

test("changes when a line's PGN changes", () => {
  const changed = content({
    chapters: [{ id: "c1", title: "Basics", variations: [{ id: "v1", title: "Main", pgn: "1. d4 Nf6 2. Bf4" }] }],
  });
  assert.notEqual(courseContentHash(changed), courseContentHash(content()));
});

test("changes when a line's title changes", () => {
  const changed = content({
    chapters: [{ id: "c1", title: "Basics", variations: [{ id: "v1", title: "Other line", pgn: "1. d4 d5 2. Bf4" }] }],
  });
  assert.notEqual(courseContentHash(changed), courseContentHash(content()));
});

test("changes when the cover, course title, summary or colour changes", () => {
  const base = courseContentHash(content());
  assert.notEqual(courseContentHash(content({ coverUrl: "https://images.unsplash.com/photo-2" })), base);
  assert.notEqual(courseContentHash(content({ coverUrl: null })), base);
  assert.notEqual(courseContentHash(content({ title: "Jobava London" })), base);
  assert.notEqual(courseContentHash(content({ summary: "A sharper opening." })), base);
  assert.notEqual(courseContentHash(content({ color: "black" })), base);
});
