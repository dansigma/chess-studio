import assert from "node:assert/strict";
import test from "node:test";
import { Chess } from "chess.js";
import {
  assessmentFromEngineEval,
  assessmentFromWhitePawns,
  checkEvalSentence,
  engineEvalAssessment,
  inferClaimedFavor,
  inferClaimedFavorColour,
  legalMovesHint,
} from "./eval-check.ts";

test("bands engine evals from White's point of view at the prompt thresholds", () => {
  assert.deepEqual(assessmentFromWhitePawns(0), { bucket: "equal", favor: "equal" });
  assert.deepEqual(assessmentFromWhitePawns(0.3), { bucket: "equal", favor: "equal" });
  assert.deepEqual(assessmentFromWhitePawns(-0.3), { bucket: "equal", favor: "equal" });
  assert.deepEqual(assessmentFromWhitePawns(0.31), { bucket: "small_advantage", favor: "white" });
  assert.deepEqual(assessmentFromWhitePawns(-1), { bucket: "small_advantage", favor: "black" });
  assert.deepEqual(assessmentFromWhitePawns(1.01), { bucket: "clear_advantage", favor: "white" });
  assert.deepEqual(assessmentFromWhitePawns(-2.5), { bucket: "clear_advantage", favor: "black" });
  assert.deepEqual(assessmentFromWhitePawns(2.51), { bucket: "winning", favor: "white" });
  assert.deepEqual(assessmentFromWhitePawns(-3.2), { bucket: "winning", favor: "black" });
});

test("parses pack engine eval strings, including mates, and rejects junk", () => {
  assert.equal(assessmentFromEngineEval("+0.42")?.bucket, "small_advantage");
  assert.equal(assessmentFromEngineEval("-1.20")?.favor, "black");
  assert.deepEqual(assessmentFromEngineEval("#2"), { bucket: "winning", favor: "white", eval: "#2", pawns: null, mate: 2 });
  assert.deepEqual(assessmentFromEngineEval("-#3"), { bucket: "winning", favor: "black", eval: "-#3", pawns: null, mate: -3 });
  assert.equal(assessmentFromEngineEval("M1")?.favor, "white");
  for (const value of [undefined, null, "", "ready", {}, []]) {
    assert.equal(assessmentFromEngineEval(value), null, String(value));
  }
  assert.equal(engineEvalAssessment({ engine: [{ san: ["e4"], eval: "+3.10" }] })?.bucket, "winning");
  assert.equal(engineEvalAssessment({ engine: [] }), null);
  assert.equal(engineEvalAssessment({}), null);
  assert.equal(engineEvalAssessment(undefined), null);
});

test("infers the claimed favour from colours, subjects, and relative words", () => {
  // Explicit colours name themselves, whatever the reference side is.
  assert.equal(inferClaimedFavorColour("White is winning.", "black"), "white");
  assert.equal(inferClaimedFavorColour("Black is slightly better.", "white"), "black");
  assert.equal(inferClaimedFavorColour("As pretas têm vantagem clara.", "white"), "black");
  assert.equal(inferClaimedFavorColour("ganhando para as brancas", "black"), "white");
  // Relative words resolve to the reference side (repertoire side for
  // chapters, side to move for Ask the Master).
  assert.equal(inferClaimedFavorColour("Black is winning for us.", "black"), "black");
  assert.equal(inferClaimedFavorColour("estamos ganhando", "black"), "black");
  assert.equal(inferClaimedFavorColour("gives the opponent a small advantage", "white"), "black");
  assert.equal(inferClaimedFavor("winning for the opponent", "white"), "opponent");
  assert.equal(inferClaimedFavor("winning for us", "white"), "us");
  // No colour and no clear subject: no favour is inferred.
  assert.equal(inferClaimedFavorColour("The position is winning.", "white"), null);
  assert.equal(inferClaimedFavorColour("There is a small advantage.", "white"), null);
  assert.equal(inferClaimedFavorColour("we are winning", null), null);
  assert.equal(inferClaimedFavorColour("White is winning.", null), "white");
});

test("a lost claim favours the other side, and a colourless claim is not failed for its side", () => {
  const winningWhite = { bucket: "winning", favor: "white" } as const;
  assert.equal(checkEvalSentence("Black is completely lost.", winningWhite, { referenceSide: "white" }), null);
  assert.equal(checkEvalSentence("White is completely lost.", winningWhite, { referenceSide: "white" })?.code, "winning_wrong_side");
  assert.equal(checkEvalSentence("As pretas estão perdidas.", winningWhite, { referenceSide: "white" }), null);
  assert.equal(checkEvalSentence("The position is winning.", winningWhite, { referenceSide: "white" }), null);
  assert.equal(checkEvalSentence("The position is winning.", { bucket: "equal", favor: "equal" }, { referenceSide: "white" })?.code, "winning");
});

test("legal moves hint lists the position's moves, capped at 40", () => {
  assert.match(legalMovesHint("rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"), /^; legal moves here: .*e4/);
  const manyFen = "4k3/8/8/8/3QQ3/8/8/4K3 w - - 0 1";
  assert.ok(new Chess(manyFen).moves().length > 40, "fixture has more than 40 legal moves");
  const hint = legalMovesHint(manyFen);
  assert.ok(hint.endsWith(", ..."), hint);
  const listed = hint.replace(/^; legal moves here: /, "").replace(/, \.\.\.$/, "").split(", ");
  assert.equal(listed.length, 40);
  assert.equal(legalMovesHint(""), "");
  assert.equal(legalMovesHint(null), "");
  assert.equal(legalMovesHint("not a fen"), "");
});
