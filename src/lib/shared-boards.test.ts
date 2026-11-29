import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import test from "node:test";
import {
  generateSharedBoardToken,
  hashSharedBoardToken,
  isSharedBoardToken,
  SHARED_BOARD_PGN_MAX_BYTES,
  validateSharedBoardSnapshot,
} from "./shared-boards.ts";

test("generates distinct URL-safe tokens and hashes the exact token with SHA-256", async () => {
  const token = generateSharedBoardToken();
  assert.match(token, /^[0-9a-f]{64}$/);
  assert.notEqual(token, generateSharedBoardToken());
  assert.ok(isSharedBoardToken(token));
  assert.ok(!isSharedBoardToken(token + "\n"));
  assert.ok(!isSharedBoardToken("g".repeat(64)));
  assert.equal(await hashSharedBoardToken(token), createHash("sha256").update(token).digest("hex"));
});

test("validates snapshot fields and counts PGN bytes without changing the snapshot", () => {
  const snapshot = { title: " Opponent prep ", orientation: "black", pgn: "é".repeat(SHARED_BOARD_PGN_MAX_BYTES / 2) };
  assert.deepEqual(validateSharedBoardSnapshot(snapshot), { snapshot });
  assert.deepEqual(validateSharedBoardSnapshot({ ...snapshot, pgn: snapshot.pgn + "a" }), { error: "pgn_too_large" });
  assert.ok(validateSharedBoardSnapshot({ title: "", orientation: "white", pgn: "" }).snapshot);

  for (const body of [null, 0, {}, { ...snapshot, title: 42 }, { ...snapshot, pgn: null },
    { ...snapshot, pgn: "\0" }, { ...snapshot, orientation: "sideways" }]) {
    assert.deepEqual(validateSharedBoardSnapshot(body), { error: "invalid_body" });
  }
});
