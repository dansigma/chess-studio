import assert from "node:assert/strict";
import { test } from "node:test";
import { flipPlacement, type BoardScanResult } from "@scoriiu/fenshot";
import { scanToPosition } from "./image-to-fen.ts";

const placement = "r3k2r/ppp2ppp/8/8/8/8/PPP2PPP/R3K2R";
const scan: BoardScanResult = {
  placement,
  confidences: Array<number>(64).fill(0.9),
  minConfidence: 0.9,
  meanConfidence: 0.9,
  corners: { x0: 0, y0: 0, x1: 256, y1: 256 },
  reliable: true,
  plausible: true,
};

test("a reliable scan yields a normalized White-to-move FEN with inferred castling", () => {
  assert.deepEqual(scanToPosition(scan), {
    fen: `${placement} w KQkq - 0 1`,
    confidence: 0.9,
    reliable: true,
    plausible: true,
    orientation: "white",
  });
});

test("doubtful scans still yield an editable FEN", () => {
  const result = scanToPosition({ ...scan, reliable: false, minConfidence: 0.6 });
  assert.equal(result.fen, `${placement} w KQkq - 0 1`);
  assert.equal(result.reliable, false);
  assert.equal(result.confidence, 0.6);
});

test("a scan from Black's side is rotated before inferring castling", () => {
  const result = scanToPosition({ ...scan, placement: flipPlacement(placement) });
  assert.equal(result.fen, `${placement} w KQkq - 0 1`);
  assert.equal(result.orientation, "black");
});

test("implausible king counts remain editable and require review", () => {
  for (const board of ["8/8/8/8/8/8/8/8", "4k3/8/8/8/8/8/8/4K2K"]) {
    const result = scanToPosition({ ...scan, placement: board, plausible: false });
    assert.equal(result.fen, `${board} w - - 0 1`);
    assert.equal(result.plausible, false);
    assert.equal(result.reliable, false);
  }
});
